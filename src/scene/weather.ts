/**
 * Weather layer: a 48 s dry -> shower -> dry loop with gusting wind, roadside
 * puddles that fill and linger through and after the rain, and two flocks of
 * birds — gulls wheeling while the sky is dry, swallows hunting over the wet
 * town during and just after a shower.
 *
 * Presentation only: no simulation state is read and no light is touched (the
 * day/night rig owns lighting). The updater is pure in `(seconds, x, z)` and
 * allocates nothing per frame; `x`/`z` is the viewer position, so the rain
 * volume and bird flocks stay centred on the player.
 *
 * Puddles and their ripple rings are generated only where their full halo
 * stays clear of every signed avenue (`inRoad`), so the carriageway is never
 * obstructed or covered. They live flat on the ground, well below every raised
 * road ribbon, and all wildlife stays airborne.
 *
 * Integration: `buildWeather(scene, factory)`, then each frame
 * `updateWeather(elapsedSeconds, camera.position.x, camera.position.z)`.
 */

import * as THREE from 'three';
import { inRoad, roads } from './avenues';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { shortestAngle, smoothstep, TAU } from './utils';

/** Loop length, with an angular frequency that is exactly periodic over it. */
const CYCLE_SECONDS = 48;
const RAIN_COUNT = 480;
const RAIN_RADIUS = 24;
const RAIN_TOP = 26;
const RAIN_BOTTOM = 0.35;
const GULL_COUNT = 7;
const SWALLOW_COUNT = 12;

/** Puddle layout: jittered roadside samples spread around the whole network. */
const PUDDLE_STEP = 12.5;
/** Local half-size of a puddle quad; also the halo footprint multiplier. */
const PUDDLE_QUAD = 1.62;
/** Extra clearance kept between a puddle's halo and the nearest carriageway. */
const PUDDLE_CLEARANCE = 0.12;
const PUDDLE_SEPARATION = 2.7;
const PUDDLE_LIFT = 0.064;
const RIPPLE_LIFT = 0.016;

const RAIN_DAY = new THREE.Color(0xd8e6ef);
const RAIN_NIGHT = new THREE.Color(0x9fb7d6);
const RIPPLE_WHITE = new THREE.Color(0xfff7ea);
const RIPPLE_WARM = new THREE.Color(0xffb45c);
const DEFAULT_HORIZON = new THREE.Color(0xf1e4c9);
const DEFAULT_HAZE = new THREE.Color(0xe2e5d3);

/** Reused per-frame wind sample so the updater never allocates. */
interface Wind { x: number; z: number; strength: number }

/** 0..1 shower amount: dry at the loop seam and smooth at both shoulders. */
function showerAt(fraction: number): number {
  return smoothstep(0.31, 0.42, fraction) * (1 - smoothstep(0.64, 0.76, fraction));
}

/**
 * 0..1 puddle wetness: the shower itself plus a trailing tail so water lingers
 * for a few seconds after the rain stops. Evaluated over the loop so the
 * updater stays pure in time.
 */
function wetnessAt(fraction: number): number {
  let wet = showerAt(fraction);
  const taps = 9;
  const lagSeconds = 9;
  for (let tap = 1; tap <= taps; tap += 1) {
    const lag = (lagSeconds * tap) / (taps * CYCLE_SECONDS);
    const tail = showerAt(wrap(fraction - lag, 1)) * (1 - tap / (taps + 1));
    if (tail > wet) wet = tail;
  }
  return wet;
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

function clampValue(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function addPart(parent: THREE.Object3D, mesh: THREE.Mesh, x: number, y: number, z: number): void {
  mesh.position.set(x, y, z);
  parent.add(mesh);
}

/* ------------------------------------------------------------------------- */
/* Roadside puddles and rain ripples                                          */
/* ------------------------------------------------------------------------- */

interface PuddleSeed {
  readonly x: number;
  readonly z: number;
  /** Unit tangent along the road, used to stretch the puddle with the gutter. */
  readonly tx: number;
  readonly tz: number;
  readonly along: number;
  readonly across: number;
  readonly seed: number;
  readonly shade: number;
}

interface Puddle extends PuddleSeed {
  readonly y: number;
  readonly nx: number;
  readonly nz: number;
}

/**
 * A few daylight-friendly hero pools on open shoulders near the depot, the
 * west quay and the east frontage. The road-sampled pass fills in the rest of
 * the town, so these guarantee reflections are visible from the opening walk.
 */
const HERO_PUDDLES: readonly PuddleSeed[] = [
  { x: 2.0, z: 2.1, tx: 1, tz: 0, along: 1.45, across: 0.58, seed: 0.17, shade: 1.04 },
  { x: -8.2, z: 1.75, tx: 1, tz: 0, along: 1.35, across: 0.55, seed: 0.53, shade: 0.96 },
  { x: 23.5, z: 2.15, tx: 1, tz: 0, along: 1.45, across: 0.56, seed: 0.81, shade: 1 },
];

/**
 * True only when the puddle's entire halo (the irregular body plus its damp
 * fringe) stays on land and clear of every carriageway. The halo's maximum
 * extent is `PUDDLE_QUAD` times the along/across radii, so checking the
 * footprint ellipse against `inRoad` leaves a safe margin even at curves and
 * junctions.
 */
function footprintClear(
  x: number,
  z: number,
  tx: number,
  tz: number,
  along: number,
  across: number,
): boolean {
  if (x < -82 || x > 82 || z < -72 || z > 10.2) return false;
  if (inRoad(x, z, 0.25)) return false;
  const nx = -tz;
  const nz = tx;
  for (let ring = 2; ring >= 1; ring -= 1) {
    const scale = ring === 2 ? 1 : 0.6;
    for (let point = 0; point < 16; point += 1) {
      const angle = (point / 16) * TAU;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const px = x + (tx * cos * along + nx * sin * across) * PUDDLE_QUAD * scale;
      const pz = z + (tz * cos * along + nz * sin * across) * PUDDLE_QUAD * scale;
      if (px < -84 || px > 84 || pz < -74 || pz > 10.55) return false;
      if (inRoad(px, pz, PUDDLE_CLEARANCE)) return false;
    }
  }
  return true;
}

/** Deterministic roadside layout: every puddle is clear of the signed roads. */
function buildPuddleLayout(): Puddle[] {
  const puddles: Puddle[] = [];
  const spaced = (x: number, z: number): boolean => {
    for (const other of puddles) {
      if (Math.hypot(other.x - x, other.z - z) < PUDDLE_SEPARATION) return false;
    }
    return true;
  };
  const add = (
    x: number,
    z: number,
    tx: number,
    tz: number,
    along: number,
    across: number,
    seed: number,
    shade: number,
  ): boolean => {
    if (!footprintClear(x, z, tx, tz, along, across)) return false;
    if (!spaced(x, z)) return false;
    puddles.push({
      x,
      z,
      y: terrainHeight(x, z) + PUDDLE_LIFT,
      tx,
      tz,
      nx: -tz,
      nz: tx,
      along,
      across,
      seed,
      shade,
    });
    return true;
  };

  for (const hero of HERO_PUDDLES) {
    add(hero.x, hero.z, hero.tx, hero.tz, hero.along, hero.across, hero.seed, hero.shade);
  }

  const random = createRandom(0x9e4d);
  for (let roadIndex = 0; roadIndex < roads.length; roadIndex += 1) {
    const [width, path] = roads[roadIndex]!;
    let side = roadIndex % 2 === 0 ? 1 : -1;
    for (let segment = 1; segment < path.length; segment += 1) {
      const [ax, az] = path[segment - 1]!;
      const [bx, bz] = path[segment]!;
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz);
      if (length < 0.001) continue;
      const tx = dx / length;
      const tz = dz / length;
      const nx = -tz;
      const nz = tx;
      for (let distance = PUDDLE_STEP * 0.5; distance < length; distance += PUDDLE_STEP) {
        const cx = ax + tx * distance;
        const cz = az + tz * distance;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const attemptSide = attempt === 0 ? side : -side;
          const along = 0.85 + random() * 0.95;
          const across = 0.42 + random() * 0.34;
          const gap = 0.16 + random() * 0.48;
          const seed = random();
          const shade = 0.82 + random() * 0.34;
          const offset = width / 2 + across * PUDDLE_QUAD + gap;
          const x = cx + nx * attemptSide * offset;
          const z = cz + nz * attemptSide * offset;
          if (add(x, z, tx, tz, along, across, seed, shade)) break;
        }
        side = -side;
      }
    }
  }
  return puddles;
}

const PUDDLE_VERTEX = /* glsl */ `
attribute vec2 aBlob;
attribute vec4 aPuddle;
attribute vec4 aBasis;

varying vec2 vBlob;
varying vec3 vWorld;
varying vec4 vPuddle;
varying vec4 vBasis;
varying float vFogDepth;

void main() {
  vBlob = aBlob;
  vPuddle = aPuddle;
  vBasis = aBasis;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  vFogDepth = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const PUDDLE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uWetness;
uniform float uShower;
uniform float uNight;
uniform float uRetro;
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uHorizon;
uniform vec3 uHaze;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uRippleColor;

varying vec2 vBlob;
varying vec3 vWorld;
varying vec4 vPuddle;
varying vec4 vBasis;
varying float vFogDepth;

float ripplePulse(vec2 point, vec2 center, float phase, float rate, out vec2 direction) {
  vec2 delta = point - center;
  float distanceToCenter = length(delta);
  float cycle = fract(uTime * rate + phase);
  float radius = mix(0.06, 0.92, cycle);
  float width = mix(0.035, 0.085, cycle);
  float band = (distanceToCenter - radius) / width;
  float pulse = exp(-band * band);
  float fade = smoothstep(0.0, 0.10, cycle) * (1.0 - cycle) * (1.0 - cycle);
  direction = delta / max(distanceToCenter, 0.0001);
  return pulse * fade;
}

void main() {
  float seed = vPuddle.x;
  float along = max(vPuddle.y, 0.05);
  float across = max(vPuddle.z, 0.05);
  float shade = vPuddle.w;

  float angle = atan(vBlob.y, vBlob.x);
  float edgeShape = 1.0
    + 0.15 * sin(angle * 3.0 + seed * 17.0)
    + 0.08 * sin(angle * 5.0 - seed * 27.0 + 1.7)
    + 0.04 * sin(angle * 8.0 + seed * 41.0);
  float q = length(vBlob) / edgeShape;
  float body = 1.0 - smoothstep(0.78, 1.0, q);
  float halo = (1.0 - smoothstep(1.04, 1.24, q)) * (1.0 - body);
  if (body + halo < 0.004) discard;

  // Two raindrop pulses inside each puddle: they distort the reflection and
  // add a soft ring of light. The matching ripple cards draw crisp rings.
  vec2 rippleA;
  vec2 rippleB;
  vec2 siteA = vec2(cos(seed * 11.3), sin(seed * 7.9)) * 0.26;
  vec2 siteB = vec2(cos(seed * 5.7 + 2.1), sin(seed * 9.1 + 0.7)) * 0.24;
  float pulseA = ripplePulse(vBlob, siteA, seed * 0.61, 0.82, rippleA);
  float pulseB = ripplePulse(vBlob, siteB, seed * 0.37 + 0.43, 1.05, rippleB);
  float rain = clamp(uShower, 0.0, 1.0);
  float rippleLight = (pulseA + pulseB) * rain;
  vec2 localSlope = (rippleA * pulseA + rippleB * pulseB) * rain;

  // Low-amplitude wind cat's-paws keep the mirror alive between drops.
  float windA = sin(dot(vWorld.xz, vec2(0.83, 0.55)) * 1.9 + uTime * 1.7 + seed * 19.0);
  float windB = sin(dot(vWorld.xz, vec2(-0.48, 0.88)) * 3.7 - uTime * 2.3 + seed * 11.0);
  vec2 worldSlope = vec2(
    (vBasis.x * localSlope.x) / along + (vBasis.z * localSlope.y) / across,
    (vBasis.y * localSlope.x) / along + (vBasis.w * localSlope.y) / across
  ) + vec2(windA, windB) * 0.045;

  vec3 normal = normalize(vec3(-worldSlope.x * 0.85, 1.0, -worldSlope.y * 0.85));
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 reflected = reflect(-viewDir, normal);
  reflected.y = max(reflected.y, 0.02);

  // Reflect the live horizon: warm at sunset, pale at midday, ink-blue at
  // night. This automatically follows the day/night rig without touching it.
  float horizonLuma = dot(uHorizon, vec3(0.2126, 0.7152, 0.0722));
  float dayness = smoothstep(0.06, 0.42, horizonLuma);
  vec3 skyTop = mix(uHorizon, vec3(0.22, 0.34, 0.55), 0.58 * dayness);
  vec3 sky = mix(uHorizon, skyTop, smoothstep(0.0, 0.72, reflected.y));
  sky = mix(sky, uHaze, 0.2);

  float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 5.0);
  vec3 reflection = sky * (0.92 + 0.18 * fresnel);
  float sunGlint = pow(max(dot(reflected, uSunDir), 0.0), 48.0);
  reflection += uSunColor * sunGlint * 0.9;
  float horizonGlow = pow(1.0 - clamp(reflected.y, 0.0, 1.0), 4.0);
  reflection += vec3(1.0, 0.62, 0.32) * horizonGlow * (0.08 + 0.46 * uNight);

  // Retro finish: gently band the reflected sky so the puddle belongs to the
  // poster-painted harbour instead of reading as a smooth modern mirror.
  vec3 banded = floor(reflection * 6.0 + 0.5) / 6.0;
  reflection = mix(reflection, banded, 0.34 * uRetro);

  float ring = clamp(pulseA + pulseB, 0.0, 1.0);
  reflection += uRippleColor * ring * (0.22 + 0.34 * fresnel) * rain;

  vec3 deep = vec3(0.026, 0.042, 0.054) * (0.72 + 0.36 * shade);
  deep = mix(deep, uHorizon * 0.14, 0.34);
  float mirror = clamp(0.34 + 0.56 * fresnel + 0.1 * uWetness, 0.0, 1.0);
  vec3 water = mix(deep, reflection, mirror);
  water += uRippleColor * rippleLight * (0.16 + 0.26 * fresnel);

  float alpha = body * mix(0.3, 0.86, uWetness) + halo * mix(0.1, 0.24, uWetness);
  alpha *= 0.86 + 0.14 * fresnel;
  alpha *= 1.0 - smoothstep(uFogNear, uFogFar, vFogDepth);
  if (alpha < 0.004) discard;

  vec3 haloColor = vec3(0.038, 0.034, 0.03) * (0.7 + 0.4 * shade);
  vec3 color = mix(haloColor, water, body);
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const RIPPLE_VERTEX = /* glsl */ `
attribute vec2 aCorner;
attribute vec4 aRipple;

varying vec2 vCorner;
varying vec4 vRipple;
varying float vFogDepth;

void main() {
  vCorner = aCorner;
  vRipple = aRipple;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 mvPosition = viewMatrix * world;
  vFogDepth = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const RIPPLE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uRipple;
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uRippleColor;

varying vec2 vCorner;
varying vec4 vRipple;
varying float vFogDepth;

void main() {
  float d = length(vCorner);
  float cycle = fract(uTime * vRipple.y + vRipple.x);
  float radius = mix(0.10, 0.92, cycle);
  float width = mix(0.035, 0.075, cycle);
  float ring = 1.0 - smoothstep(0.0, width, abs(d - radius));

  float secondCycle = fract(cycle + 0.55);
  float secondRadius = mix(0.08, 0.85, secondCycle);
  float secondWidth = mix(0.028, 0.058, secondCycle);
  float secondRing = 1.0 - smoothstep(0.0, secondWidth, abs(d - secondRadius));
  secondRing *= smoothstep(0.0, 0.10, secondCycle) * (1.0 - secondCycle) * (1.0 - secondCycle) * 0.38;

  float fade = smoothstep(0.0, 0.09, cycle) * pow(1.0 - cycle, 1.35);
  float splash = (1.0 - smoothstep(0.0, 0.12, d)) * (1.0 - smoothstep(0.0, 0.18, cycle));
  float intensity = ring * fade + secondRing + splash * 0.55;

  float fogFade = 1.0 - smoothstep(uFogNear, uFogFar, vFogDepth);
  float alpha = clamp(intensity * vRipple.w * uRipple * 0.9 * fogFade, 0.0, 0.92);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(uRippleColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function createWeatherUniforms() {
  return {
    uTime: { value: 0 },
    uWetness: { value: 0 },
    uShower: { value: 0 },
    uRipple: { value: 0 },
    uNight: { value: 0 },
    uRetro: { value: 0 },
    uFogNear: { value: 28 },
    uFogFar: { value: 180 },
    uHorizon: { value: new THREE.Color(0xf1e4c9) },
    uHaze: { value: new THREE.Color(0xe2e5d3) },
    uSunDir: { value: new THREE.Vector3(-0.49, 0.67, 0.55).normalize() },
    uSunColor: { value: new THREE.Color(1, 0.86, 0.68) },
    uRippleColor: { value: new THREE.Color(1, 0.94, 0.82) },
  };
}
type WeatherUniforms = ReturnType<typeof createWeatherUniforms>;

function buildPuddles(puddles: readonly Puddle[], uniforms: WeatherUniforms): THREE.Mesh {
  const vertexCount = puddles.length * 4;
  const positions = new Float32Array(vertexCount * 3);
  const blobs = new Float32Array(vertexCount * 2);
  const meta = new Float32Array(vertexCount * 4);
  const basis = new Float32Array(vertexCount * 4);
  const indices = new Uint16Array(puddles.length * 6);
  const corners: readonly (readonly [number, number])[] = [
    [-PUDDLE_QUAD, -PUDDLE_QUAD],
    [PUDDLE_QUAD, -PUDDLE_QUAD],
    [-PUDDLE_QUAD, PUDDLE_QUAD],
    [PUDDLE_QUAD, PUDDLE_QUAD],
  ];

  for (let index = 0; index < puddles.length; index += 1) {
    const puddle = puddles[index]!;
    const vertexBase = index * 4;
    for (let corner = 0; corner < 4; corner += 1) {
      const [bx, by] = corners[corner]!;
      const vertex = vertexBase + corner;
      positions[vertex * 3] = puddle.x + puddle.tx * bx * puddle.along + puddle.nx * by * puddle.across;
      positions[vertex * 3 + 1] = puddle.y;
      positions[vertex * 3 + 2] = puddle.z + puddle.tz * bx * puddle.along + puddle.nz * by * puddle.across;
      blobs[vertex * 2] = bx;
      blobs[vertex * 2 + 1] = by;
      meta[vertex * 4] = puddle.seed;
      meta[vertex * 4 + 1] = puddle.along;
      meta[vertex * 4 + 2] = puddle.across;
      meta[vertex * 4 + 3] = puddle.shade;
      basis[vertex * 4] = puddle.tx;
      basis[vertex * 4 + 1] = puddle.tz;
      basis[vertex * 4 + 2] = puddle.nx;
      basis[vertex * 4 + 3] = puddle.nz;
    }
    const indexBase = index * 6;
    indices[indexBase] = vertexBase;
    indices[indexBase + 1] = vertexBase + 2;
    indices[indexBase + 2] = vertexBase + 1;
    indices[indexBase + 3] = vertexBase + 2;
    indices[indexBase + 4] = vertexBase + 3;
    indices[indexBase + 5] = vertexBase + 1;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aBlob', new THREE.BufferAttribute(blobs, 2));
  geometry.setAttribute('aPuddle', new THREE.BufferAttribute(meta, 4));
  geometry.setAttribute('aBasis', new THREE.BufferAttribute(basis, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: PUDDLE_VERTEX,
    fragmentShader: PUDDLE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'weather-puddles';
  mesh.renderOrder = 1;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

function buildRipples(puddles: readonly Puddle[], uniforms: WeatherUniforms): THREE.Mesh {
  const sitesPerPuddle = 3;
  const vertexCount = puddles.length * sitesPerPuddle * 4;
  const positions = new Float32Array(vertexCount * 3);
  const corners2d = new Float32Array(vertexCount * 2);
  const ripples = new Float32Array(vertexCount * 4);
  const indices = new Uint16Array(puddles.length * sitesPerPuddle * 6);
  const corners: readonly (readonly [number, number])[] = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  let quad = 0;
  for (const puddle of puddles) {
    const seed = puddle.seed;
    const size = Math.max(0.3, Math.min(puddle.across * 0.78, puddle.along * 0.72));
    const sites: readonly (readonly [number, number, number, number, number])[] = [
      [Math.cos(seed * 11.3) * 0.26, Math.sin(seed * 7.9) * 0.26, seed * 0.61, 0.82, 0.82],
      [
        Math.cos(seed * 5.7 + 2.1) * 0.24,
        Math.sin(seed * 9.1 + 0.7) * 0.24,
        seed * 0.37 + 0.43,
        1.05,
        0.68,
      ],
      [
        Math.cos(seed * 13.1 + 0.4) * 0.3,
        Math.sin(seed * 4.3 + 1.2) * 0.22,
        seed * 0.83 + 0.17,
        0.68,
        0.55,
      ],
    ];
    for (const [lx, ly, phase, rate, strength] of sites) {
      const siteX = puddle.x + puddle.tx * lx * puddle.along + puddle.nx * ly * puddle.across;
      const siteZ = puddle.z + puddle.tz * lx * puddle.along + puddle.nz * ly * puddle.across;
      const y = puddle.y + RIPPLE_LIFT;
      const vertexBase = quad * 4;
      for (let corner = 0; corner < 4; corner += 1) {
        const [cx, cy] = corners[corner]!;
        const vertex = vertexBase + corner;
        positions[vertex * 3] = siteX + cx * size;
        positions[vertex * 3 + 1] = y;
        positions[vertex * 3 + 2] = siteZ + cy * size;
        corners2d[vertex * 2] = cx;
        corners2d[vertex * 2 + 1] = cy;
        ripples[vertex * 4] = phase;
        ripples[vertex * 4 + 1] = rate;
        ripples[vertex * 4 + 2] = size;
        ripples[vertex * 4 + 3] = strength * puddle.shade;
      }
      const indexBase = quad * 6;
      indices[indexBase] = vertexBase;
      indices[indexBase + 1] = vertexBase + 2;
      indices[indexBase + 2] = vertexBase + 1;
      indices[indexBase + 3] = vertexBase + 2;
      indices[indexBase + 4] = vertexBase + 3;
      indices[indexBase + 5] = vertexBase + 1;
      quad += 1;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aCorner', new THREE.BufferAttribute(corners2d, 2));
  geometry.setAttribute('aRipple', new THREE.BufferAttribute(ripples, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: RIPPLE_VERTEX,
    fragmentShader: RIPPLE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'weather-ripples';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------------- */
/* Rain                                                                        */
/* ------------------------------------------------------------------------- */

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
  lines.frustumCulled = false;
  lines.visible = false;
  lines.renderOrder = 3;
  return { lines, material, attribute, positions, drops };
}

/** One wind-slanted streak per drop, in the rain object's local space. */
function updateRain(rain: RainRig, time: number, shower: number, wind: Wind): void {
  const { positions, drops } = rain;
  const span = RAIN_TOP - RAIN_BOTTOM;
  const streak = 0.62 + shower * 0.52;
  const slant = streak * 0.38;
  for (let index = 0; index < RAIN_COUNT; index += 1) {
    const drop = index * 4;
    const vertex = index * 6;
    const fallen = wrap(time * drops[drop + 3]! + drops[drop + 2]!, span);
    const headY = RAIN_TOP - fallen;
    // Drops drift downwind as they fall, so gusts bend the whole curtain.
    const drift = fallen * 0.045;
    const headX = drops[drop]! + Math.sin(time * 0.6 + index) * 0.35 + wind.x * drift;
    const headZ = drops[drop + 1]! + wind.z * drift;
    positions[vertex] = headX;
    positions[vertex + 1] = headY;
    positions[vertex + 2] = headZ;
    positions[vertex + 3] = headX - wind.x * slant;
    positions[vertex + 4] = headY + streak;
    positions[vertex + 5] = headZ - wind.z * slant;
  }
  rain.attribute.needsUpdate = true;
}

/* ------------------------------------------------------------------------- */
/* Gulls: loose, gliding flock while the sky is dry                           */
/* ------------------------------------------------------------------------- */

const BIRD_FLAGS = { roughness: 0.84, flatShading: true, castShadow: false, receiveShadow: false } as const;

interface GullPlumage {
  readonly body: number;
  readonly mantle: number;
  readonly wing: number;
  readonly tip: number;
  readonly tail: number;
}

const GULL_ADULT: GullPlumage = {
  body: 0xf4f0e3, mantle: 0xb5bfc5, wing: 0xdcdfd9, tip: 0x3e484e, tail: 0xe7e4d8,
};
const GULL_JUVENILE: GullPlumage = {
  body: 0xdfd3bd, mantle: 0x989183, wing: 0xb9b09d, tip: 0x4c463e, tail: 0xd4cab7,
};

interface Gull {
  readonly root: THREE.Group;
  readonly innerLeft: THREE.Group;
  readonly innerRight: THREE.Group;
  readonly outerLeft: THREE.Group;
  readonly outerRight: THREE.Group;
  readonly head: THREE.Group;
  readonly tail: THREE.Group;
  readonly side: number;
  readonly trail: number;
  readonly lift: number;
  readonly phase: number;
  readonly flapRate: number;
}

/** One articulated gull: pale body, grey mantle, two-piece wings, dark tips. */
function buildGulls(factory: PrimitiveFactory, parent: THREE.Group): Gull[] {
  const random = createRandom(0x9001);
  const gulls: Gull[] = [];
  for (let index = 0; index < GULL_COUNT; index += 1) {
    const root = new THREE.Group();
    root.name = 'weather-gull';
    root.rotation.order = 'YXZ';
    const plumage = index === 3 || index === 5 ? GULL_JUVENILE : GULL_ADULT;

    addPart(root, factory.box(0.22, 0.16, 0.62, plumage.body, BIRD_FLAGS), 0, 0, 0.03);
    addPart(root, factory.box(0.235, 0.065, 0.48, plumage.mantle, BIRD_FLAGS), 0, 0.075, -0.02);

    const head = new THREE.Group();
    head.position.set(0, 0.065, 0.33);
    root.add(head);
    addPart(head, factory.box(0.17, 0.15, 0.2, plumage.body, BIRD_FLAGS), 0, 0.02, 0.03);
    addPart(head, factory.box(0.065, 0.05, 0.15, 0xf0ae51, BIRD_FLAGS), 0, -0.005, 0.16);

    const tail = new THREE.Group();
    tail.position.set(0, 0.01, -0.31);
    root.add(tail);
    addPart(tail, factory.box(0.24, 0.032, 0.28, plumage.tail, BIRD_FLAGS), 0, 0, -0.11);

    const makeWing = (side: number): { inner: THREE.Group; outer: THREE.Group } => {
      const inner = new THREE.Group();
      inner.position.set(side * 0.095, 0.045, 0.04);
      root.add(inner);
      addPart(inner, factory.box(0.52, 0.038, 0.27, plumage.wing, BIRD_FLAGS), side * 0.26, 0, 0);

      const outer = new THREE.Group();
      outer.position.set(side * 0.52, 0, 0);
      inner.add(outer);
      addPart(outer, factory.box(0.56, 0.032, 0.21, plumage.wing, BIRD_FLAGS), side * 0.28, 0, -0.02);
      addPart(outer, factory.box(0.16, 0.034, 0.17, plumage.tip, BIRD_FLAGS), side * 0.57, 0, -0.035);
      return { inner, outer };
    };
    const left = makeWing(-1);
    const right = makeWing(1);

    const slot = index === 0 ? 0 : Math.ceil(index / 2);
    const flank = index === 0 ? 1 : index % 2 === 1 ? -1 : 1;
    const side = index === 0 ? 0.7 : flank * (1.7 + slot * 1.1) + (random() - 0.5) * 0.8;
    const trail = index === 0 ? 0 : -slot * 2.85 + (index % 2 === 0 ? 0.55 : -0.1) + (random() - 0.5) * 0.9;
    const lift = index === 0 ? 1.35 : 0.35 + random() * 1.25;
    const phase = random() * TAU;
    const flapRate = random() * 0.8;
    const scale = 0.92 + random() * 0.2;
    root.scale.setScalar(scale);
    parent.add(root);
    gulls.push({
      root,
      innerLeft: left.inner,
      innerRight: right.inner,
      outerLeft: left.outer,
      outerRight: right.outer,
      head,
      tail,
      side,
      trail,
      lift,
      phase,
      flapRate,
    });
  }
  return gulls;
}

interface BirdPose { x: number; y: number; z: number }
const poseA: BirdPose = { x: 0, y: 0, z: 0 };
const poseB: BirdPose = { x: 0, y: 0, z: 0 };
const poseC: BirdPose = { x: 0, y: 0, z: 0 };

/**
 * A follower's position in the flock: an offset in the shared flight frame
 * (trailing and flanking the leader) plus a slow individual wander. The shared
 * centre gives the flock cohesion; the wander keeps it from looking drilled.
 */
function sampleGullPosition(
  gull: Gull,
  time: number,
  x: number,
  z: number,
  ground: number,
  out: BirdPose,
): void {
  const orbit = time * 0.082 + 0.8;
  const radiusX = 23.5 + Math.sin(time * 0.11 + 0.4) * 4.2;
  const radiusZ = 18.5 + Math.cos(time * 0.093 + 0.2) * 3.2;
  const centerX = x + Math.cos(orbit) * radiusX + Math.sin(time * 0.17 + 1.2) * 2.2;
  const centerZ = z + Math.sin(orbit) * radiusZ + Math.cos(time * 0.13 + 0.4) * 2.0;

  let tx = -Math.sin(orbit) * radiusX;
  let tz = Math.cos(orbit) * radiusZ;
  const tangentLength = Math.hypot(tx, tz) || 1;
  tx /= tangentLength;
  tz /= tangentLength;

  const sway = Math.sin(time * 0.31 + gull.phase);
  const drift = Math.cos(time * 0.24 + gull.phase * 1.7);
  const side = gull.side + sway * 1.05;
  const trail = gull.trail + drift * 1.35;
  const altitude = 15.4
    + gull.lift
    + Math.sin(time * 0.37 + gull.phase * 2.3) * 1.05
    + Math.sin(time * 0.19 + gull.phase) * 0.55;

  out.x = centerX + tx * trail - tz * side;
  out.y = ground + altitude;
  out.z = centerZ + tz * trail + tx * side;
}

/** Flies, banks and flaps each gull; the wingbeat relaxes into long glides. */
function updateGulls(
  gulls: readonly Gull[],
  time: number,
  x: number,
  z: number,
  ground: number,
  wind: Wind,
): void {
  for (const gull of gulls) {
    sampleGullPosition(gull, time, x, z, ground, poseA);
    sampleGullPosition(gull, time + 0.16, x, z, ground, poseB);
    sampleGullPosition(gull, time + 0.32, x, z, ground, poseC);
    const vx = poseB.x - poseA.x;
    const vz = poseB.z - poseA.z;
    const vy = poseB.y - poseA.y;
    const horizontal = Math.hypot(vx, vz) || 0.0001;
    const heading = Math.atan2(vx, vz);
    const nextHeading = Math.atan2(poseC.x - poseB.x, poseC.z - poseB.z);
    const turnRate = shortestAngle(heading, nextHeading) / 0.16;

    const pitch = clampValue(-Math.atan2(vy, horizontal) * 0.8, -0.34, 0.34);
    const bank = clampValue(-turnRate * 3.2 - wind.x * 0.018, -0.65, 0.65);
    gull.root.position.set(poseA.x, poseA.y, poseA.z);
    gull.root.rotation.set(pitch, heading, bank);

    // A slow flap/glide gate: wings beat during the climb and lock into a
    // shallow soar while circling. Outer wings lag and sweep back on the beat.
    const flapPower = smoothstep(-0.2, 0.5, Math.sin(time * 0.44 + gull.phase * 1.2));
    const beat = time * (5.6 + gull.flapRate) + gull.phase * 2.7;
    const innerUp = 0.14 + 0.06 * (1 - flapPower) + Math.sin(beat) * (0.13 + 0.45 * flapPower);
    const outerUp = 0.22 + 0.12 * (1 - flapPower) + Math.sin(beat - 0.75) * (0.1 + 0.34 * flapPower);
    const sweep = 0.11 + 0.1 * flapPower + 0.05 * Math.sin(beat - 0.35);
    gull.innerLeft.rotation.z = -innerUp;
    gull.innerRight.rotation.z = innerUp;
    gull.outerLeft.rotation.z = -outerUp;
    gull.outerRight.rotation.z = outerUp;
    gull.outerLeft.rotation.y = -sweep;
    gull.outerRight.rotation.y = sweep;

    gull.head.rotation.set(-pitch * 0.55, Math.sin(time * 0.43 + gull.phase) * 0.16, -bank * 0.3);
    gull.tail.rotation.set(-pitch * 0.35 + 0.04, 0, -bank * 0.45);
  }
}

/* ------------------------------------------------------------------------- */
/* Swallows: fast, swirling flock during and just after the shower            */
/* ------------------------------------------------------------------------- */

interface Swallow {
  readonly root: THREE.Group;
  readonly innerLeft: THREE.Group;
  readonly innerRight: THREE.Group;
  readonly outerLeft: THREE.Group;
  readonly outerRight: THREE.Group;
  readonly tail: THREE.Group;
  readonly radiusX: number;
  readonly radiusZ: number;
  readonly lift: number;
  readonly swirl: number;
  readonly phase: number;
  readonly flapRate: number;
  readonly bob: number;
}

const SWALLOW_BACK = 0x26384a;
const SWALLOW_WING = 0x2d4052;
const SWALLOW_BELLY = 0xf2e3c4;
const SWALLOW_THROAT = 0xb85f3a;
const SWALLOW_BEAK = 0x2a2622;

/** A small barn swallow with a forked tail and swept, two-piece wings. */
function buildSwallows(factory: PrimitiveFactory, parent: THREE.Group): Swallow[] {
  const random = createRandom(0x5a11);
  const swallows: Swallow[] = [];
  for (let index = 0; index < SWALLOW_COUNT; index += 1) {
    const root = new THREE.Group();
    root.name = 'weather-swallow';
    root.rotation.order = 'YXZ';

    addPart(root, factory.box(0.095, 0.08, 0.28, SWALLOW_BACK, BIRD_FLAGS), 0, 0, 0.02);
    addPart(root, factory.box(0.08, 0.055, 0.21, SWALLOW_BELLY, BIRD_FLAGS), 0, -0.045, 0.035);
    addPart(root, factory.box(0.07, 0.05, 0.075, SWALLOW_THROAT, BIRD_FLAGS), 0, -0.018, 0.145);
    addPart(root, factory.box(0.026, 0.022, 0.065, SWALLOW_BEAK, BIRD_FLAGS), 0, 0.005, 0.215);

    const tail = new THREE.Group();
    tail.position.set(0, 0.01, -0.14);
    root.add(tail);
    for (const side of [-1, 1]) {
      const feather = factory.box(0.045, 0.014, 0.22, SWALLOW_BACK, BIRD_FLAGS);
      feather.position.set(side * 0.038, 0, -0.105);
      feather.rotation.y = side * 0.34;
      tail.add(feather);
    }

    const makeWing = (side: number): { inner: THREE.Group; outer: THREE.Group } => {
      const inner = new THREE.Group();
      inner.position.set(side * 0.045, 0.03, 0.04);
      root.add(inner);
      addPart(inner, factory.box(0.27, 0.024, 0.15, SWALLOW_WING, BIRD_FLAGS), side * 0.135, 0, -0.005);

      const outer = new THREE.Group();
      outer.position.set(side * 0.27, 0, 0);
      inner.add(outer);
      addPart(outer, factory.box(0.29, 0.02, 0.105, SWALLOW_WING, BIRD_FLAGS), side * 0.145, 0, -0.025);
      return { inner, outer };
    };
    const left = makeWing(-1);
    const right = makeWing(1);

    const phase = (index / SWALLOW_COUNT) * TAU + random() * 0.8;
    const radiusX = 2.2 + (index % 4) * 0.85 + random() * 0.7;
    const radiusZ = 1.8 + ((index + 2) % 4) * 0.75 + random() * 0.65;
    const swirl = 1.08 + (index % 3) * 0.14 + random() * 0.3;
    const lift = 0.2 + (index % 3) * 0.45 + random() * 0.6;
    const bob = 0.65 + random() * 0.55;
    const flapRate = random() * 4.5;
    const scale = 0.82 + random() * 0.2;
    root.scale.setScalar(scale);
    parent.add(root);
    swallows.push({
      root,
      innerLeft: left.inner,
      innerRight: right.inner,
      outerLeft: left.outer,
      outerRight: right.outer,
      tail,
      radiusX,
      radiusZ,
      lift,
      swirl,
      phase,
      flapRate,
      bob,
    });
  }
  return swallows;
}

/**
 * Swallows swirl around a drifting flock centre, each on its own slightly
 * different ellipse. Shared centre + shared clockwise swirl read as a flock;
 * the spread radii, phases and rises keep it loose and natural.
 */
function sampleSwallowPosition(
  swallow: Swallow,
  time: number,
  x: number,
  z: number,
  ground: number,
  out: BirdPose,
): void {
  const centerX = x + Math.sin(time * 0.19 + 0.7) * 11 + Math.sin(time * 0.47 + 2.1) * 3.6;
  const centerZ = z + Math.cos(time * 0.15 + 0.2) * 8.5 + Math.sin(time * 0.33 + 0.9) * 2.8;
  const centerY = ground + 13.2 + Math.sin(time * 0.27 + 0.3) * 1.3;
  const swirl = time * swallow.swirl + swallow.phase;
  const localX = Math.cos(swirl) * swallow.radiusX + Math.sin(time * 1.7 + swallow.phase * 3.1) * 0.6;
  const localZ = Math.sin(swirl) * swallow.radiusZ + Math.cos(time * 1.3 + swallow.phase * 2.3) * 0.55;
  const localY = Math.sin(swirl + swallow.phase * 0.7) * swallow.bob + Math.sin(time * 2.1 + swallow.phase) * 0.35;

  out.x = centerX + localX;
  out.y = centerY + swallow.lift + localY;
  out.z = centerZ + localZ;
}

/** Fast fluttering flight with quick banking turns and the odd short glide. */
function updateSwallows(
  swallows: readonly Swallow[],
  time: number,
  x: number,
  z: number,
  ground: number,
  wind: Wind,
): void {
  for (const swallow of swallows) {
    sampleSwallowPosition(swallow, time, x, z, ground, poseA);
    sampleSwallowPosition(swallow, time + 0.11, x, z, ground, poseB);
    sampleSwallowPosition(swallow, time + 0.22, x, z, ground, poseC);
    const vx = poseB.x - poseA.x;
    const vz = poseB.z - poseA.z;
    const vy = poseB.y - poseA.y;
    const horizontal = Math.hypot(vx, vz) || 0.0001;
    const heading = Math.atan2(vx, vz);
    const nextHeading = Math.atan2(poseC.x - poseB.x, poseC.z - poseB.z);
    const turnRate = shortestAngle(heading, nextHeading) / 0.11;

    const pitch = clampValue(-Math.atan2(vy, horizontal) * 0.65, -0.55, 0.55);
    const bank = clampValue(-turnRate * 0.62 - wind.x * 0.014, -0.9, 0.9);
    swallow.root.position.set(poseA.x, poseA.y, poseA.z);
    swallow.root.rotation.set(pitch, heading, bank);

    const glide = smoothstep(0.55, 0.95, Math.sin(time * 0.7 + swallow.phase * 2.3));
    const beat = time * (17.5 + swallow.flapRate) + swallow.phase * 4.6;
    const innerUp = 0.24 + Math.sin(beat) * (0.66 - 0.42 * glide);
    const outerUp = 0.14 + Math.sin(beat - 0.7) * (0.52 - 0.36 * glide);
    const sweep = 0.24 + 0.1 * Math.sin(beat - 0.35) - 0.08 * glide;
    swallow.innerLeft.rotation.z = -innerUp;
    swallow.innerRight.rotation.z = innerUp;
    swallow.outerLeft.rotation.z = -outerUp;
    swallow.outerRight.rotation.z = outerUp;
    swallow.outerLeft.rotation.y = -sweep;
    swallow.outerRight.rotation.y = sweep;
    swallow.tail.rotation.set(-pitch * 0.5 + 0.05, 0, bank * 0.35);
  }
}

/* ------------------------------------------------------------------------- */
/* Public entry point                                                         */
/* ------------------------------------------------------------------------- */

type WeatherUpdater = (seconds: number, x: number, z: number) => void;
interface WeatherSceneData { weatherUpdater?: WeatherUpdater }

/** The shadow-casting key light, or the first directional light available. */
function findKeyLight(scene: THREE.Scene): THREE.DirectionalLight | null {
  let fallback: THREE.DirectionalLight | null = null;
  let key: THREE.DirectionalLight | null = null;
  scene.traverse((object) => {
    if (!(object instanceof THREE.DirectionalLight)) return;
    fallback ??= object;
    if (key === null && object.castShadow) key = object;
  });
  return key ?? fallback;
}

/**
 * Builds the weather layer for `scene` and returns its frame function. A scene
 * only ever gets one layer; repeated calls share the same updater.
 */
export function buildWeather(scene: THREE.Scene, factory: PrimitiveFactory): WeatherUpdater {
  const data = scene.userData as WeatherSceneData;
  if (data.weatherUpdater) return data.weatherUpdater;

  const root = new THREE.Group();
  root.name = 'weather';
  scene.add(root);

  const uniforms = createWeatherUniforms();
  const puddles = buildPuddleLayout();
  const puddleMesh = buildPuddles(puddles, uniforms);
  const rippleMesh = buildRipples(puddles, uniforms);
  root.add(puddleMesh, rippleMesh);

  const rain = buildRain();
  root.add(rain.lines);

  const gullParent = new THREE.Group();
  gullParent.name = 'weather-gulls';
  root.add(gullParent);
  const gulls = buildGulls(factory, gullParent);

  const swallowParent = new THREE.Group();
  swallowParent.name = 'weather-swallows';
  root.add(swallowParent);
  const swallows = buildSwallows(factory, swallowParent);

  const wind: Wind = { x: 0, z: 0, strength: 0 };
  const sunLight = findKeyLight(scene);
  if (sunLight) {
    uniforms.uSunDir.value.copy(sunLight.position).sub(sunLight.target.position).normalize();
  }

  const horizonColor = uniforms.uHorizon.value;
  const hazeColor = uniforms.uHaze.value;
  const rippleColor = uniforms.uRippleColor.value;
  const sunColor = uniforms.uSunColor.value;

  const update: WeatherUpdater = (seconds, x, z) => {
    const safeSeconds = Number.isFinite(seconds) ? seconds : 0;
    const cycleTime = wrap(safeSeconds, CYCLE_SECONDS);
    const fraction = cycleTime / CYCLE_SECONDS;
    const shower = showerAt(fraction);
    const wetness = wetnessAt(fraction);
    const anchorX = Number.isFinite(x) ? x : 0;
    const anchorZ = Number.isFinite(z) ? z : 0;
    sampleWind(fraction, shower, wind);
    const ground = terrainHeight(anchorX, anchorZ);

    // Sample the day/night rig's live horizon and haze without modifying it.
    const background = scene.background instanceof THREE.Color ? scene.background : null;
    const fog = scene.fog;
    const fogColor = fog?.color ?? null;
    if (background) horizonColor.copy(background);
    else if (fogColor) horizonColor.copy(fogColor);
    else horizonColor.copy(DEFAULT_HORIZON);
    if (fogColor) hazeColor.copy(fogColor);
    else hazeColor.copy(DEFAULT_HAZE);

    const horizonLuma = horizonColor.r * 0.2126 + horizonColor.g * 0.7152 + horizonColor.b * 0.0722;
    const night = 1 - smoothstep(0.08, 0.42, horizonLuma);
    const retro = fog instanceof THREE.Fog && fog.near < 60 ? 1 : 0;
    uniforms.uTime.value = safeSeconds;
    uniforms.uWetness.value = wetness;
    uniforms.uShower.value = shower;
    uniforms.uRipple.value = smoothstep(0.02, 0.36, shower) * (0.7 + 0.3 * wetness);
    uniforms.uNight.value = night;
    uniforms.uRetro.value = retro;
    uniforms.uFogNear.value = fog instanceof THREE.Fog ? fog.near : 28;
    uniforms.uFogFar.value = fog instanceof THREE.Fog ? fog.far : 180;
    rippleColor.copy(horizonColor).lerp(RIPPLE_WHITE, 0.5).lerp(RIPPLE_WARM, night * 0.65);
    if (sunLight) {
      sunColor.copy(sunLight.color).multiplyScalar(sunLight.intensity * 0.42);
    } else {
      sunColor.setRGB(0, 0, 0);
    }

    const raining = shower > 0.02;
    rain.lines.visible = raining;
    if (raining) {
      rain.lines.position.set(anchorX, ground, anchorZ);
      rain.material.opacity = 0.14 + shower * 0.42;
      rain.material.color.copy(RAIN_DAY).lerp(horizonColor, 0.35).lerp(RAIN_NIGHT, night * 0.65);
      updateRain(rain, cycleTime, shower, wind);
    }

    rippleMesh.visible = uniforms.uRipple.value > 0.01;

    const gullsOut = shower < 0.3 && wetness < 0.55;
    gullParent.visible = gullsOut;
    if (gullsOut) updateGulls(gulls, safeSeconds, anchorX, anchorZ, ground, wind);

    const swallowsOut = shower > 0.14 || wetness > 0.32;
    swallowParent.visible = swallowsOut;
    if (swallowsOut) updateSwallows(swallows, safeSeconds, anchorX, anchorZ, ground, wind);
  };

  update(0, 0, 0); // dry frame: flock visible, puddles damp, swallows tucked away
  data.weatherUpdater = update;
  return update;
}
