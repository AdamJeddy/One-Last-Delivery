/**
 * Weather layer: a 48 s dry -> shower -> dry loop with gusting wind, plus three
 * low-poly gulls that wheel overhead while the sky is dry.
 * Presentation only: no simulation state is read and no light is touched (the
 * day/night rig owns lighting). The updater is pure in `(seconds, x, z)` and
 * allocates nothing per frame; `x`/`z` is the viewer position, so the rain
 * volume and gull orbit stay centred on the player.
 *
 * Integration: `buildWeather(scene, factory)`, then each frame
 * `updateWeather(elapsedSeconds, camera.position.x, camera.position.z)`.
 */

import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { smoothstep, TAU } from './utils';

/** Loop length, with an angular frequency that is exactly periodic over it. */
const CYCLE_SECONDS = 48;
const BEAT = TAU / CYCLE_SECONDS;
const RAIN_COUNT = 420;
const RAIN_RADIUS = 24;
const RAIN_TOP = 26;
const RAIN_BOTTOM = 0.35;
const GULL_COUNT = 3;

/** Reused per-frame wind sample so the updater never allocates. */
interface Wind { x: number; z: number; strength: number }

/** 0..1 shower amount: dry at the loop seam and smooth at both shoulders. */
function showerAt(fraction: number): number {
  return smoothstep(0.31, 0.42, fraction) * (1 - smoothstep(0.64, 0.76, fraction));
}

/** Slowly swinging wind that gusts in with each shower. */
function sampleWind(fraction: number, shower: number, wind: Wind): void {
  const angle = -0.55 + Math.sin(fraction * TAU) * 0.5;
  wind.strength = 0.8 + shower * 1.1 + Math.sin(fraction * TAU * 2 + 1.1) * 0.3;
  wind.x = Math.cos(angle) * wind.strength;
  wind.z = Math.sin(angle) * wind.strength;
}

/** Positive remainder, safe for negative and very large times. */
function wrap(value: number, period: number): number {
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

/** Deterministic 0..1 source, so every build produces the same weather. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

interface RainRig {
  readonly lines: THREE.LineSegments; readonly material: THREE.LineBasicMaterial;
  readonly attribute: THREE.BufferAttribute; readonly positions: Float32Array;
  /** Per-drop packed [baseX, baseZ, fallPhase, fallSpeed]. */
  readonly drops: Float32Array;
}

/** Every drop shares one `LineSegments` draw call: two vertices per streak. */
function buildRain(): RainRig {
  const random = createRandom(0x5eed);
  const positions = new Float32Array(RAIN_COUNT * 6);
  const drops = new Float32Array(RAIN_COUNT * 4);
  for (let index = 0; index < RAIN_COUNT; index += 1) {
    const offset = index * 4;
    drops[offset] = (random() * 2 - 1) * RAIN_RADIUS;
    drops[offset + 1] = (random() * 2 - 1) * RAIN_RADIUS;
    drops[offset + 2] = random() * RAIN_TOP;
    drops[offset + 3] = 11 + random() * 8;
  }
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', attribute);
  const material = new THREE.LineBasicMaterial({ color: 0xd8e6ef, transparent: true, opacity: 0.3, depthWrite: false });
  const lines = new THREE.LineSegments(geometry, material);
  lines.name = 'weather-rain';
  lines.frustumCulled = false; lines.visible = false;
  return { lines, material, attribute, positions, drops };
}

/** One wind-slanted streak per drop, in the rain object's local space. */
function updateRain(rain: RainRig, time: number, shower: number, wind: Wind): void {
  const { positions, drops } = rain;
  const span = RAIN_TOP - RAIN_BOTTOM;
  const streak = 0.7 + shower * 0.5;
  const slant = streak * 0.38;
  for (let index = 0; index < RAIN_COUNT; index += 1) {
    const drop = index * 4;
    const vertex = index * 6;
    const headY = RAIN_TOP - wrap(time * drops[drop + 3]! + drops[drop + 2]!, span);
    const headX = drops[drop]! + Math.sin(time * 0.6 + index) * 0.35;
    const headZ = drops[drop + 1]!;
    positions[vertex] = headX;
    positions[vertex + 1] = headY;
    positions[vertex + 2] = headZ;
    positions[vertex + 3] = headX - wind.x * slant;
    positions[vertex + 4] = headY + streak;
    positions[vertex + 5] = headZ - wind.z * slant;
  }
  rain.attribute.needsUpdate = true;
}

interface Gull {
  readonly root: THREE.Group; readonly leftWing: THREE.Group; readonly rightWing: THREE.Group;
  readonly radius: number; readonly height: number; readonly orbits: number; readonly phase: number;
}

function buildGulls(factory: PrimitiveFactory, parent: THREE.Group): Gull[] {
  const random = createRandom(0x9001);
  const flags = { roughness: 0.82, flatShading: true, castShadow: false, receiveShadow: false } as const;
  const gulls: Gull[] = [];
  for (let index = 0; index < GULL_COUNT; index += 1) {
    const root = new THREE.Group();
    root.name = 'weather-gull';
    root.add(factory.box(0.2, 0.15, 0.7, 0xf2efe4, flags));
    const makeWing = (side: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.07, 0.04, 0.02);
      const wing = factory.box(0.82, 0.045, 0.3, 0xe9e7dc, flags);
      wing.position.x = side * 0.41;
      pivot.add(wing);
      root.add(pivot);
      return pivot;
    };
    const leftWing = makeWing(-1); const rightWing = makeWing(1);
    parent.add(root);
    gulls.push({ root, leftWing, rightWing, radius: 16 + random() * 9, height: 13 + random() * 6, orbits: 2 + index, phase: random() * TAU });
  }
  return gulls;
}

/** Circles and flaps the flock; every rate is a whole multiple of `BEAT`. */
function updateGulls(gulls: readonly Gull[], time: number, x: number, z: number, ground: number, wind: Wind): void {
  for (const gull of gulls) {
    const orbit = time * BEAT * gull.orbits + gull.phase;
    gull.root.position.set(
      x + Math.cos(orbit) * gull.radius,
      ground + gull.height + Math.sin(time * BEAT * 3 + gull.phase) * 1.2,
      z + Math.sin(orbit) * gull.radius,
    );
    gull.root.rotation.y = -orbit;
    gull.root.rotation.z = -0.16 - wind.strength * 0.14;
    const flap = Math.sin(time * BEAT * 36 + gull.phase) * (0.5 + wind.strength * 0.08);
    gull.leftWing.rotation.z = flap;
    gull.rightWing.rotation.z = -flap;
  }
}

type WeatherUpdater = (seconds: number, x: number, z: number) => void;
interface WeatherSceneData { weatherUpdater?: WeatherUpdater }

/**
 * Builds the weather layer for `scene` and returns its frame function. A scene
 * only ever gets one layer; repeated calls share the same updater.
 */
export function buildWeather(scene: THREE.Scene, factory: PrimitiveFactory): WeatherUpdater {
  const data = scene.userData as WeatherSceneData;
  if (data.weatherUpdater) return data.weatherUpdater;

  const root = new THREE.Group(); root.name = 'weather';
  scene.add(root);
  const gullParent = new THREE.Group(); gullParent.name = 'weather-gulls';
  root.add(gullParent);
  const gulls = buildGulls(factory, gullParent);
  const rain = buildRain();
  root.add(rain.lines);
  const wind: Wind = { x: 0, z: 0, strength: 0 };

  const update: WeatherUpdater = (seconds, x, z) => {
    const time = wrap(Number.isFinite(seconds) ? seconds : 0, CYCLE_SECONDS);
    const fraction = time / CYCLE_SECONDS;
    const shower = showerAt(fraction);
    const anchorX = Number.isFinite(x) ? x : 0;
    const anchorZ = Number.isFinite(z) ? z : 0;
    sampleWind(fraction, shower, wind);
    const ground = terrainHeight(anchorX, anchorZ);

    const raining = shower > 0.02;
    rain.lines.visible = raining;
    if (raining) {
      rain.lines.position.set(anchorX, ground, anchorZ);
      rain.material.opacity = 0.16 + shower * 0.4;
      updateRain(rain, time, shower, wind);
    }
    const gullsOut = shower < 0.3;
    gullParent.visible = gullsOut;
    if (gullsOut) updateGulls(gulls, time, anchorX, anchorZ, ground, wind);
  };

  update(0, 0, 0); // land the flock on a dry frame before the first render
  data.weatherUpdater = update;
  return update;
}
