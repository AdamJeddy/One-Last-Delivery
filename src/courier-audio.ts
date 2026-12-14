/**
 * One Last Delivery — procedural courier audio.
 *
 * Everything is synthesized with the Web Audio API: there are no sample files,
 * network requests or third-party assets. The graph stays inert until
 * `start()` is called from a user gesture, and every public method is safe to
 * call in any order.
 *
 * `gear` follows the equipment index used by the courier shift
 * (0 on foot, 1 backpack, 2 trolley, 3 cargo bike, 4 scooter, 5 van,
 * 6 box truck). Gears 0–2 use footsteps (and trolley wheels for gear 2);
 * gears 3–6 add a synthesized engine and rolling tyres.
 */

export type CueKind = 'pickup' | 'delivery' | 'upgrade' | 'finish';

export interface CourierAudio {
  /** Create and resume the audio context. Call once from a click/key gesture. */
  start(): void;
  /** Feed the current movement speed (m/s), equipment index and master volume (0–1). */
  update(speed: number, gear: number, volume: number, music?: boolean): void;
  /** Play a one-shot gameplay cue. */
  cue(kind: CueKind): void;
}

const TOP_SPEEDS = [4.3, 4.9, 5.7, 9, 12, 15, 17] as const;
const MOTOR_BASE = [55, 58, 62, 82, 116, 72, 54] as const;
const MOTOR_LEVEL = [0, 0, 0, 0.06, 0.085, 0.12, 0.14] as const;
const WHEEL_LEVEL = [0, 0, 0.055, 0.035, 0.045, 0.055, 0.07] as const;
const MAX_GEAR = TOP_SPEEDS.length - 1;

interface Engine {
  readonly oscA: OscillatorNode;
  readonly oscB: OscillatorNode;
  readonly sub: OscillatorNode;
  readonly filter: BiquadFilterNode;
  readonly gain: GainNode;
  readonly lfo: OscillatorNode;
  readonly lfoDepth: GainNode;
  readonly wheelFilter: BiquadFilterNode;
  readonly wheelGain: GainNode;
}

interface PannerResult {
  readonly panner: StereoPannerNode | null;
  readonly destination: AudioNode;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function randomBetween(minimum: number, maximum: number): number {
  return minimum + Math.random() * (maximum - minimum);
}

function gainForVolume(volume: number): number {
  return Math.pow(clamp(volume, 0, 1), 1.35) * 0.9;
}

function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const legacy = window as unknown as { webkitAudioContext?: new () => AudioContext };
  const constructors = [window.AudioContext, legacy.webkitAudioContext];
  for (const AudioContextClass of constructors) {
    if (typeof AudioContextClass !== 'function') continue;
    try {
      return new AudioContextClass();
    } catch {
      // Safari or a privacy mode can reject a constructor; try the next one.
    }
  }
  return null;
}

function createNoiseBuffer(context: AudioContext): AudioBuffer {
  // Pink-ish noise reads as water, tyres and wind much better than white noise.
  const seconds = 4;
  const frames = Math.max(1, Math.floor(context.sampleRate * seconds));
  const buffer = context.createBuffer(1, frames, context.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let index = 0; index < frames; index++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[index] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return buffer;
}

function randomOffset(buffer: AudioBuffer, windowSeconds: number): number {
  return Math.random() * Math.max(0, buffer.duration - windowSeconds);
}

export function createCourierAudio(): CourierAudio {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let ambienceBus: GainNode | null = null;
  let effectsBus: GainNode | null = null;
  let engineBus: GainNode | null = null;
  let engine: Engine | null = null;
  let noise: AudioBuffer | null = null;
  let started = false;
  let failed = false;
  let currentVolume = 0.7;
  let appliedVolume = -1;
  let nextStepAt = 0;
  let stepSide = 0;
  let critterTimer: number | null = null;
  let gestureUnlockArmed = false;
  let visibilityArmed = false;
  const smoothedTargets = new WeakMap<AudioParam, number>();
  // Looping ambience and engine nodes live for as long as the context does.
  const persistentNodes: AudioNode[] = [];

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  function start(): void {
    if (started || failed) return;
    const next = createAudioContext();
    if (!next) return;

    context = next;
    try {
      buildGraph(next);
    } catch {
      failed = true;
      context = null;
      try {
        void next.close().catch(() => undefined);
      } catch {
        // The context is already unusable.
      }
      return;
    }

    started = true;
    resumeContext();
    armGestureUnlock();
    listenForVisibility();
    scheduleCritters();
  }

  let nextBeat = 0;
  let beat = 0;
  const chords = [[48,55,59,64],[45,52,55,60],[41,48,52,57],[43,50,55,59]];
  const melody = [72,76,79,83,81,76,72,69,69,72,76,81,79,74,71,67];
  function update(speed: number, gear: number, volume: number, music = false): void {
    if (Number.isFinite(volume)) currentVolume = clamp(volume, 0, 1);
    setMasterVolume();

    const audio = context;
    if (!started || !audio || audio.state !== 'running') return;

    const safeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const safeGear = Number.isFinite(gear)
      ? clamp(Math.round(gear), 0, MAX_GEAR)
      : 0;
    const now = audio.currentTime;
    if (music && now >= nextBeat && volume > 0) {
      nextBeat = now + .32;
      const chord = chords[Math.floor(beat / 8) % chords.length];
      const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
      if (beat % 8 === 0) for (const n of chord) oscillatorNote(hz(n), now, 2.4, .018, 'sine', -.15, .13);
      if (beat % 2 === 0) oscillatorNote(hz(melody[(beat / 2) % melody.length]), now, .59, .021, 'triangle', .17, .024);
      beat++;
    }
    updateEngine(safeSpeed, safeGear, now);
    updateFootsteps(safeSpeed, safeGear, now);
  }

  function cue(kind: CueKind): void {
    const audio = context;
    if (!started || !audio || !effectsBus || audio.state !== 'running' || currentVolume <= 0.001) return;
    const at = audio.currentTime + 0.02;
    try {
      if (kind === 'pickup') playPickup(at);
      else if (kind === 'delivery') playDelivery(at);
      else if (kind === 'upgrade') playUpgrade(at);
      else playFinish(at);
    } catch {
      // Game audio must never take the game down.
    }
  }

  // -------------------------------------------------------------------------
  // Graph construction
  // -------------------------------------------------------------------------

  function buildGraph(audio: AudioContext): void {
    noise = createNoiseBuffer(audio);

    master = audio.createGain();
    master.gain.value = gainForVolume(currentVolume);
    const compressor = audio.createDynamicsCompressor();
    compressor.threshold.value = -20;
    compressor.knee.value = 22;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.25;
    master.connect(compressor);
    compressor.connect(audio.destination);

    ambienceBus = audio.createGain();
    ambienceBus.gain.value = 0.9;
    ambienceBus.connect(master);

    effectsBus = audio.createGain();
    effectsBus.gain.value = 0.9;
    effectsBus.connect(master);

    engineBus = audio.createGain();
    engineBus.gain.value = 0.8;
    engineBus.connect(master);

    appliedVolume = currentVolume;
    startAmbience(audio);
    engine = createEngine(audio);
  }

  function startAmbience(audio: AudioContext): void {
    const bus = ambienceBus;
    const buffer = noise;
    if (!bus || !buffer) throw new Error('The harbour audio graph is incomplete.');

    // Long, slow surf swell.
    const surf = audio.createBufferSource();
    surf.buffer = buffer;
    surf.loop = true;
    const surfFilter = audio.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 520;
    surfFilter.Q.value = 0.55;
    const surfGain = audio.createGain();
    surfGain.gain.value = 0.22;
    surf.connect(surfFilter);
    surfFilter.connect(surfGain);
    surfGain.connect(bus);
    surf.start(0, randomOffset(buffer, 1));
    const swell = audio.createOscillator();
    swell.type = 'sine';
    swell.frequency.value = 0.07;
    const swellDepth = audio.createGain();
    swellDepth.gain.value = 0.09;
    swell.connect(swellDepth);
    swellDepth.connect(surfGain.gain);
    swell.start();

    // Brighter foam washing over the quay.
    const foam = audio.createBufferSource();
    foam.buffer = buffer;
    foam.loop = true;
    const foamFilter = audio.createBiquadFilter();
    foamFilter.type = 'bandpass';
    foamFilter.frequency.value = 1500;
    foamFilter.Q.value = 0.5;
    const foamGain = audio.createGain();
    foamGain.gain.value = 0.028;
    foam.connect(foamFilter);
    foamFilter.connect(foamGain);
    foamGain.connect(bus);
    foam.start(0, randomOffset(buffer, 1));
    const foamLfo = audio.createOscillator();
    foamLfo.type = 'sine';
    foamLfo.frequency.value = 0.13;
    const foamDepth = audio.createGain();
    foamDepth.gain.value = 0.013;
    foamLfo.connect(foamDepth);
    foamDepth.connect(foamGain.gain);
    foamLfo.start();

    // A low, almost subliminal swell beneath the water.
    const horizon = audio.createOscillator();
    horizon.type = 'sine';
    horizon.frequency.value = 54;
    const horizonGain = audio.createGain();
    horizonGain.gain.value = 0.008;
    horizon.connect(horizonGain);
    horizonGain.connect(bus);
    horizon.start();
    persistentNodes.push(
      surf, surfFilter, surfGain, swell, swellDepth,
      foam, foamFilter, foamGain, foamLfo, foamDepth,
      horizon, horizonGain,
    );
  }

  function createEngine(audio: AudioContext): Engine {
    const bus = engineBus;
    const buffer = noise;
    if (!bus || !buffer) throw new Error('The engine audio graph is incomplete.');

    const oscA = audio.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 55;
    const oscB = audio.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.value = 55;
    oscB.detune.value = 9;
    const sub = audio.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = 27.5;

    const levelA = audio.createGain();
    levelA.gain.value = 0.5;
    const levelB = audio.createGain();
    levelB.gain.value = 0.34;
    const levelSub = audio.createGain();
    levelSub.gain.value = 0.46;
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 480;
    filter.Q.value = 2.4;
    const gain = audio.createGain();
    gain.gain.value = 0;

    oscA.connect(levelA);
    oscB.connect(levelB);
    sub.connect(levelSub);
    levelA.connect(filter);
    levelB.connect(filter);
    levelSub.connect(filter);
    filter.connect(gain);
    gain.connect(bus);

    const lfo = audio.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 9;
    const lfoDepth = audio.createGain();
    lfoDepth.gain.value = 0;
    lfo.connect(lfoDepth);
    lfoDepth.connect(gain.gain);

    const wheel = audio.createBufferSource();
    wheel.buffer = buffer;
    wheel.loop = true;
    const wheelFilter = audio.createBiquadFilter();
    wheelFilter.type = 'bandpass';
    wheelFilter.frequency.value = 520;
    wheelFilter.Q.value = 0.9;
    const wheelGain = audio.createGain();
    wheelGain.gain.value = 0;
    wheel.connect(wheelFilter);
    wheelFilter.connect(wheelGain);
    wheelGain.connect(bus);
    persistentNodes.push(levelA, levelB, levelSub, filter, gain, lfo, lfoDepth, wheelFilter, wheelGain);

    oscA.start();
    oscB.start();
    sub.start();
    lfo.start();
    wheel.start(0, randomOffset(buffer, 1));

    return { oscA, oscB, sub, filter, gain, lfo, lfoDepth, wheelFilter, wheelGain };
  }

  // -------------------------------------------------------------------------
  // Continuous movement audio
  // -------------------------------------------------------------------------

  function smoothParam(param: AudioParam, value: number, now: number, timeConstant = 0.08): void {
    const previous = smoothedTargets.get(param);
    if (previous !== undefined && Math.abs(previous - value) < Math.max(0.0005, Math.abs(value) * 0.01)) return;
    smoothedTargets.set(param, value);
    param.setTargetAtTime(value, now, timeConstant);
  }

  function updateEngine(speed: number, gear: number, now: number): void {
    const nodes = engine;
    if (!nodes) return;

    const topSpeed = TOP_SPEEDS[gear] ?? TOP_SPEEDS[0];
    const movement = clamp(speed / topSpeed, 0, 1.3);
    const rolling = Math.min(1, movement);
    const motor = MOTOR_LEVEL[gear] * (0.65 + 0.35 * rolling);
    const motorPitch = Math.max(24, MOTOR_BASE[gear] * (0.78 + 0.34 * Math.min(1.15, movement)));
    const pulseRate = gear >= 5
      ? 6.2 + rolling * 4.5
      : gear === 4
        ? 10 + rolling * 6
        : 15 + rolling * 7;

    smoothParam(nodes.oscA.frequency, motorPitch, now, 0.07);
    smoothParam(nodes.oscB.frequency, motorPitch, now, 0.07);
    smoothParam(nodes.sub.frequency, motorPitch * 0.5, now, 0.07);
    smoothParam(nodes.filter.frequency, 240 + rolling * 760 + gear * 15, now, 0.08);
    smoothParam(nodes.gain.gain, motor, now, 0.12);
    smoothParam(nodes.lfo.frequency, pulseRate, now, 0.15);
    smoothParam(nodes.lfoDepth.gain, motor * (gear === 4 ? 0.35 : 0.25), now, 0.12);

    const wheelLevel = WHEEL_LEVEL[gear] * Math.min(1.25, movement);
    smoothParam(nodes.wheelFilter.frequency, 420 + rolling * (gear >= 4 ? 700 : 380), now, 0.1);
    smoothParam(nodes.wheelGain.gain, wheelLevel, now, 0.12);
  }

  function updateFootsteps(speed: number, gear: number, now: number): void {
    if (gear > 2 || speed < 0.4) {
      nextStepAt = 0;
      return;
    }

    const cadence = clamp(1.1 + speed * 0.34, 1.2, 4.4);
    const interval = 1 / cadence;
    if (nextStepAt === 0) {
      nextStepAt = now + 0.08;
      return;
    }
    if (now + 0.015 < nextStepAt) return;
    if (nextStepAt < now - 0.18) nextStepAt = now + 0.02;

    const strength = Math.min(1.25, 0.5 + speed * 0.07);
    playFootstep(now + 0.015, stepSide === 0 ? -0.16 : 0.16, strength);
    stepSide ^= 1;
    nextStepAt += interval;
  }

  function playFootstep(at: number, pan: number, strength: number): void {
    thump(at, 0.085 * strength, randomBetween(105, 145), pan);
    noiseBurst(at + 0.004, 0.09, randomBetween(1000, 1600), 0.8, 0.14 * strength, 'bandpass', pan);
  }

  // -------------------------------------------------------------------------
  // One-shot cues
  // -------------------------------------------------------------------------

  function playPickup(at: number): void {
    thump(at, 0.105, 158, -0.04);
    noiseBurst(at + 0.012, 0.13, 1250, 0.85, 0.075, 'bandpass', 0.08);
    bell(523.25, at + 0.05, 0.22, 0.036, -0.14);
    bell(659.25, at + 0.13, 0.26, 0.032, 0.14);
  }

  function playDelivery(at: number): void {
    bell(261.63, at + 0.015, 0.55, 0.038, 0);
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      bell(frequency, at + 0.06 + index * 0.085, 0.5, 0.062, -0.34 + index * 0.22);
    });
    noiseBurst(at + 0.28, 0.42, 4200, 0.6, 0.052, 'highpass', 0);
    bell(1318.51, at + 0.4, 0.35, 0.025, 0.28);
  }

  function playUpgrade(at: number): void {
    const fanfare = [392, 523.25, 659.25, 783.99];
    fanfare.forEach((frequency, index) => {
      oscillatorNote(frequency, at + index * 0.1, 0.34, 0.05, 'triangle', -0.24 + index * 0.16, 0.012);
      bell(frequency, at + index * 0.1, 0.38, 0.03, -0.24 + index * 0.16);
    });
    bell(1046.5, at + 0.43, 1.15, 0.075, 0.24);
    [523.25, 659.25, 783.99].forEach((frequency) => {
      bell(frequency, at + 0.43, 0.95, 0.022, 0);
    });
    noiseBurst(at + 0.02, 0.82, 2400, 0.55, 0.05, 'bandpass', 0);
  }

  function playFinish(at: number): void {
    const rising = [261.63, 329.63, 392, 523.25, 659.25, 783.99, 1046.5];
    rising.forEach((frequency, index) => {
      bell(frequency, at + index * 0.07, 0.7, 0.058, -0.4 + index * 0.14);
    });

    const chord = [261.63, 329.63, 392, 523.25, 659.25, 783.99];
    chord.forEach((frequency) => {
      oscillatorNote(frequency, at + 0.56, 1.7, 0.03, 'triangle', 0, 0.05);
      oscillatorNote(frequency * 2, at + 0.56, 1.2, 0.011, 'sine', 0, 0.04);
    });
    oscillatorNote(130.81, at + 0.56, 2, 0.052, 'sine', 0, 0.04);

    bell(1046.5, at + 0.58, 1.8, 0.07, 0.2);
    bell(1318.51, at + 0.72, 1.5, 0.045, -0.2);
    bell(1567.98, at + 0.9, 1.2, 0.032, 0.3);
    [2093, 2637, 3136].forEach((frequency, index) => {
      bell(frequency, at + 1.05 + index * 0.16, 0.7, 0.024, index % 2 === 0 ? -0.4 : 0.4);
    });
    noiseBurst(at + 0.54, 1.35, 5200, 0.45, 0.09, 'highpass', 0);
  }

  // -------------------------------------------------------------------------
  // Synth voices
  // -------------------------------------------------------------------------

  function effectOutput(pan: number): PannerResult {
    const bus = effectsBus;
    const audio = context;
    if (!bus) throw new Error('The effects bus is not available.');
    if (!audio || Math.abs(pan) < 0.02 || typeof audio.createStereoPanner !== 'function') {
      return { panner: null, destination: bus };
    }
    const panner = audio.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    panner.connect(bus);
    return { panner, destination: panner };
  }

  function oscillatorNote(
    frequency: number,
    at: number,
    duration: number,
    level: number,
    type: OscillatorType,
    pan = 0,
    attack = 0.01,
  ): void {
    const audio = context;
    if (!audio || !(frequency > 0) || !(level > 0)) return;
    const output = effectOutput(pan);
    const oscillator = audio.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    const envelope = audio.createGain();
    const end = at + Math.max(duration, attack + 0.02);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + Math.max(0.004, attack));
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(envelope);
    envelope.connect(output.destination);
    oscillator.start(at);
    oscillator.stop(end + 0.03);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
      output.panner?.disconnect();
    };
  }

  function bell(frequency: number, at: number, duration: number, level: number, pan = 0): void {
    oscillatorNote(frequency, at, duration, level, 'sine', pan, 0.006);
    oscillatorNote(frequency * 2.01, at, duration * 0.72, level * 0.22, 'sine', pan, 0.006);
    oscillatorNote(frequency * 3.02, at, duration * 0.4, level * 0.07, 'triangle', pan, 0.005);
  }

  function thump(at: number, level: number, pitch: number, pan: number): void {
    const audio = context;
    if (!audio || !(level > 0)) return;
    const output = effectOutput(pan);
    const oscillator = audio.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(pitch, at);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(38, pitch * 0.55), at + 0.12);
    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + 0.01);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
    oscillator.connect(envelope);
    envelope.connect(output.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.17);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
      output.panner?.disconnect();
    };
  }

  function noiseBurst(
    at: number,
    duration: number,
    frequency: number,
    q: number,
    level: number,
    type: BiquadFilterType,
    pan: number,
  ): void {
    const audio = context;
    const buffer = noise;
    if (!audio || !buffer || !(level > 0) || !(duration > 0)) return;
    const output = effectOutput(pan);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const filter = audio.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    filter.Q.value = q;
    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + Math.min(0.018, duration * 0.3));
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(output.destination);
    source.start(at, randomOffset(buffer, duration + 0.1));
    source.stop(at + duration + 0.02);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      envelope.disconnect();
      output.panner?.disconnect();
    };
  }

  // -------------------------------------------------------------------------
  // Harbour life
  // -------------------------------------------------------------------------

  function playGulls(): void {
    const audio = context;
    if (!audio || !effectsBus) return;
    const panic = randomBetween(-0.75, 0.75);
    const base = randomBetween(1050, 1500);
    const count = 2 + Math.floor(Math.random() * 3);
    const first = audio.currentTime + 0.05;
    for (let index = 0; index < count; index++) {
      const output = effectOutput(panic + randomBetween(-0.08, 0.08));
      const oscillator = audio.createOscillator();
      oscillator.type = 'triangle';
      const start = first + index * randomBetween(0.16, 0.24);
      const pitch = base * randomBetween(0.9, 1.08);
      oscillator.frequency.setValueAtTime(pitch, start);
      oscillator.frequency.exponentialRampToValueAtTime(pitch * 1.5, start + 0.055);
      oscillator.frequency.exponentialRampToValueAtTime(pitch * 0.72, start + 0.18);
      const filter = audio.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1600;
      filter.Q.value = 0.8;
      const envelope = audio.createGain();
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.exponentialRampToValueAtTime(0.026, start + 0.018);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      oscillator.connect(filter);
      filter.connect(envelope);
      envelope.connect(output.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.25);
      oscillator.onended = () => {
        oscillator.disconnect();
        filter.disconnect();
        envelope.disconnect();
        output.panner?.disconnect();
      };
    }
  }

  function playBuoy(): void {
    const audio = context;
    if (!audio || !effectsBus) return;
    const first = audio.currentTime + 0.06;
    const pan = randomBetween(-0.55, 0.55);
    for (let strike = 0; strike < 2; strike++) {
      const at = first + strike * 1.35;
      oscillatorNote(196, at, 2.2, 0.013, 'sine', pan, 0.01);
      oscillatorNote(470.4, at, 1.5, 0.006, 'sine', pan, 0.01);
      oscillatorNote(764.4, at, 0.9, 0.0035, 'triangle', pan, 0.01);
    }
  }

  function scheduleCritters(): void {
    if (critterTimer !== null || typeof window === 'undefined') return;
    critterTimer = window.setTimeout(() => {
      critterTimer = null;
      const audio = context;
      const visible = typeof document === 'undefined' || !document.hidden;
      if (started && audio && audio.state === 'running' && currentVolume > 0.001 && visible) {
        if (Math.random() < 0.22) playBuoy();
        else playGulls();
      }
      scheduleCritters();
    }, randomBetween(3500, 9000));
  }

  // -------------------------------------------------------------------------
  // Lifecycle helpers
  // -------------------------------------------------------------------------

  function resumeContext(): void {
    const audio = context;
    if (!audio || audio.state === 'running' || audio.state === 'closed') return;
    void audio.resume().catch(() => undefined);
  }

  function setMasterVolume(): void {
    const audio = context;
    const output = master;
    if (!audio || !output || !started) return;
    if (Math.abs(currentVolume - appliedVolume) < 0.001) return;
    appliedVolume = currentVolume;
    output.gain.setTargetAtTime(gainForVolume(currentVolume), audio.currentTime, 0.08);
  }

  function armGestureUnlock(): void {
    if (gestureUnlockArmed || typeof window === 'undefined') return;
    gestureUnlockArmed = true;
    const unlock = (): void => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      resumeContext();
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  function listenForVisibility(): void {
    if (visibilityArmed || typeof document === 'undefined' || typeof window === 'undefined') return;
    visibilityArmed = true;
    document.addEventListener('visibilitychange', () => {
      const audio = context;
      if (!audio || !started) return;
      if (document.hidden) {
        void audio.suspend().catch(() => undefined);
      } else {
        void audio.resume().catch(() => undefined);
      }
    });
    window.addEventListener('pagehide', () => {
      const audio = context;
      if (audio) void audio.suspend().catch(() => undefined);
    });
    window.addEventListener('pageshow', () => {
      resumeContext();
    });
  }

  return { start, update, cue };
}
