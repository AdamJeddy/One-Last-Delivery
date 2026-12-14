/**
 * Ten-minute day/night cycle for the waterfront town.
 *
 * `buildDaylight(scene)` binds to the sky dome, fog, clouds, sun sprite and the
 * key/fill/ambient lights that already exist in the scene, then returns an
 * updater that takes the scene's elapsed time in seconds:
 *
 * ```ts
 * const daylight = buildDaylight(scene);
 * // ... every frame, before renderer.render(scene, camera):
 * daylight(elapsedSeconds);
 * ```
 *
 * One full cycle takes 600 s and starts at a warm morning. Sky, fog, cloud and
 * light values come from a small keyframe palette and are blended with a
 * smoothstep, so the loop is seamless and every frame is a pure function of the
 * elapsed time (no integration state, no allocation, no scene traversal after
 * the first call).
 *
 * The sun's *direction* never moves: the existing cast-shadow key light keeps
 * its position and target and only its colour/intensity animate. That keeps a
 * baked shadow map valid for the whole cycle.
 *
 * Night is a deep but readable blue hour. The ambient/key colours bottom out
 * around 60% of their daylight intensity, a warm line of harbour lamps fades
 * in along the quay, and a moon plus a star field lift the sky. The lamps use
 * instanced geometry and one `Points` halo draw call; the updater only writes
 * colours, intensities and visibility flags.
 *
 * Binding is lazy: the scene is inspected on the first `update(seconds)` call,
 * so the cycle adapts to lights and sky that are built after this module is
 * constructed. Repeated `buildDaylight(scene)` calls return the same updater.
 */

import * as THREE from 'three';
import { terrainHeight } from './terrain';
import { createGlowTexture } from './textures';

/** Length of one full day plus night. The cycle starts at the morning key. */
const CYCLE_SECONDS = 600;

// ---------------------------------------------------------------------------
// Keyframe palette
// ---------------------------------------------------------------------------

/**
 * One palette stop. Colours are sRGB hex; intensities are in the renderer's
 * light units. `lamps`, `stars` and `moon` are 0..1 presence factors so the
 * night dressing can fade in at its own pace instead of following the sun.
 */
interface PaletteStop {
  /** Fraction of the 600 s cycle; 0 is warm morning and the stops wrap. */
  readonly t: number;
  /** `scene.background` / the horizon end of the sky dome. */
  readonly horizon: number;
  readonly fog: number;
  /** Multiplied into the baked vertex-coloured sky dome. */
  readonly skyTint: number;
  readonly cloud: number;
  readonly hemisphereSky: number;
  readonly hemisphereGround: number;
  readonly hemisphereIntensity: number;
  readonly key: number;
  readonly keyIntensity: number;
  readonly fill: number;
  readonly fillIntensity: number;
  /** Colour and opacity of the baked sun glow sprite. */
  readonly sun: number;
  readonly sunAmount: number;
  readonly lamps: number;
  readonly stars: number;
  readonly moon: number;
}

/**
 * Warm morning (the start point) -> clear midday -> golden afternoon, the
 * original scene look -> sunset -> blue hour -> deep night -> pre-dawn ->
 * dawn -> back to morning.
 */
const PALETTE: readonly PaletteStop[] = [
  {
    // 0:00 - warm morning, low golden light over a hazy calm sea.
    t: 0,
    horizon: 0xf6ddb9, fog: 0xe4d8c0, skyTint: 0xffdcae, cloud: 0xffe7cc,
    hemisphereSky: 0xcfe1f7, hemisphereGround: 0x6a6047, hemisphereIntensity: 0.92,
    key: 0xffd6a1, keyIntensity: 2.05,
    fill: 0xa9c6f2, fillIntensity: 0.5,
    sun: 0xffd09a, sunAmount: 0.9,
    lamps: 0, stars: 0, moon: 0,
  },
  {
    // 1:00 - mid morning: the haze burns off and the light turns crisp.
    t: 0.1,
    horizon: 0xf2ecd8, fog: 0xe0e5d6, skyTint: 0xfff2dc, cloud: 0xfff8ec,
    hemisphereSky: 0xc2e2ff, hemisphereGround: 0x5f6547, hemisphereIntensity: 1.0,
    key: 0xffe8c4, keyIntensity: 2.38,
    fill: 0x9cc8ff, fillIntensity: 0.58,
    sun: 0xfff1d4, sunAmount: 0.62,
    lamps: 0, stars: 0, moon: 0,
  },
  {
    // 2:00 - clear midday: highest key light, palest sky and fog.
    t: 0.2,
    horizon: 0xedf1e4, fog: 0xdde7dc, skyTint: 0xffffff, cloud: 0xffffff,
    hemisphereSky: 0xbfe4ff, hemisphereGround: 0x596640, hemisphereIntensity: 1.02,
    key: 0xfff6e8, keyIntensity: 2.55,
    fill: 0x9cc8ff, fillIntensity: 0.6,
    sun: 0xfffbea, sunAmount: 0.45,
    lamps: 0, stars: 0, moon: 0,
  },
  {
    // 3:36 - golden afternoon: the palette the town was originally lit for.
    t: 0.36,
    horizon: 0xf1e4c9, fog: 0xe2e5d3, skyTint: 0xfff4e2, cloud: 0xfff7ea,
    hemisphereSky: 0xbfe4ff, hemisphereGround: 0x5a5a3c, hemisphereIntensity: 0.95,
    key: 0xffe2b0, keyIntensity: 2.3,
    fill: 0x9cc8ff, fillIntensity: 0.55,
    sun: 0xffe6b0, sunAmount: 0.85,
    lamps: 0, stars: 0, moon: 0,
  },
  {
    // 4:42 - sunset: a low orange key, peach haze and a fat warm sun.
    t: 0.47,
    horizon: 0xf3b98a, fog: 0xe4b99f, skyTint: 0xffa974, cloud: 0xffc8a0,
    hemisphereSky: 0xeac2a6, hemisphereGround: 0x4f4338, hemisphereIntensity: 0.84,
    key: 0xff9d5c, keyIntensity: 1.68,
    fill: 0x92a0e0, fillIntensity: 0.46,
    sun: 0xff9850, sunAmount: 1.0,
    lamps: 0.3, stars: 0.05, moon: 0,
  },
  {
    // 5:30 - blue hour: the first lamps come on while the sky drains to mauve.
    t: 0.55,
    horizon: 0x6f6a86, fog: 0x706e85, skyTint: 0x9c86a2, cloud: 0x9d90a8,
    hemisphereSky: 0x9094c5, hemisphereGround: 0x34344a, hemisphereIntensity: 0.72,
    key: 0xcda3a8, keyIntensity: 1.08,
    fill: 0x8496dd, fillIntensity: 0.43,
    sun: 0xda8a62, sunAmount: 0.22,
    lamps: 0.85, stars: 0.4, moon: 0.25,
  },
  {
    // 6:18 - early night: cool moonlight, warm lamps, stars fully out.
    t: 0.63,
    horizon: 0x1a2740, fog: 0x1c2842, skyTint: 0x27385e, cloud: 0x46556f,
    hemisphereSky: 0x5b7cb6, hemisphereGround: 0x1a2031, hemisphereIntensity: 0.66,
    key: 0xaac4ff, keyIntensity: 0.88,
    fill: 0x718dcc, fillIntensity: 0.37,
    sun: 0x000000, sunAmount: 0,
    lamps: 1, stars: 1, moon: 1,
  },
  {
    // 7:54 - deep night: the darkest stop, still lit enough to deliver parcels.
    t: 0.79,
    horizon: 0x0d1626, fog: 0x121c30, skyTint: 0x1a2947, cloud: 0x33415c,
    hemisphereSky: 0x678acc, hemisphereGround: 0x26344b, hemisphereIntensity: 0.76,
    key: 0x9db8ff, keyIntensity: 0.72,
    fill: 0x6782c4, fillIntensity: 0.32,
    sun: 0x000000, sunAmount: 0,
    lamps: 1, stars: 1, moon: 1,
  },
  {
    // 9:00 - pre-dawn: the sky lifts to indigo and the lamps start to dim.
    t: 0.9,
    horizon: 0x28344f, fog: 0x28344b, skyTint: 0x3e4f74, cloud: 0x59627d,
    hemisphereSky: 0x637fba, hemisphereGround: 0x232738, hemisphereIntensity: 0.63,
    key: 0xaabdff, keyIntensity: 0.78,
    fill: 0x788dcc, fillIntensity: 0.35,
    sun: 0x000000, sunAmount: 0,
    lamps: 0.7, stars: 0.65, moon: 0.55,
  },
  {
    // 9:30 - dawn: pink horizon, a soft first key and the lamps going out.
    t: 0.95,
    horizon: 0xefc1a4, fog: 0xdabda9, skyTint: 0xffb195, cloud: 0xffc4ae,
    hemisphereSky: 0xd6c3dc, hemisphereGround: 0x4a4138, hemisphereIntensity: 0.82,
    key: 0xffb488, keyIntensity: 1.45,
    fill: 0x94a5e0, fillIntensity: 0.43,
    sun: 0xffa878, sunAmount: 0.8,
    lamps: 0.22, stars: 0.18, moon: 0.05,
  },
];

/** A palette stop with its colours converted once for cheap blending. */
interface DaylightKey {
  readonly t: number;
  readonly horizon: THREE.Color;
  readonly fog: THREE.Color;
  readonly skyTint: THREE.Color;
  readonly cloud: THREE.Color;
  readonly hemisphereSky: THREE.Color;
  readonly hemisphereGround: THREE.Color;
  readonly key: THREE.Color;
  readonly fill: THREE.Color;
  readonly sun: THREE.Color;
  readonly hemisphereIntensity: number;
  readonly keyIntensity: number;
  readonly fillIntensity: number;
  readonly sunAmount: number;
  readonly lamps: number;
  readonly stars: number;
  readonly moon: number;
}

function colour(hex: number): THREE.Color {
  return new THREE.Color(hex);
}

function toDaylightKey(stop: PaletteStop): DaylightKey {
  return {
    t: stop.t,
    horizon: colour(stop.horizon),
    fog: colour(stop.fog),
    skyTint: colour(stop.skyTint),
    cloud: colour(stop.cloud),
    hemisphereSky: colour(stop.hemisphereSky),
    hemisphereGround: colour(stop.hemisphereGround),
    key: colour(stop.key),
    fill: colour(stop.fill),
    sun: colour(stop.sun),
    hemisphereIntensity: stop.hemisphereIntensity,
    keyIntensity: stop.keyIntensity,
    fillIntensity: stop.fillIntensity,
    sunAmount: stop.sunAmount,
    lamps: stop.lamps,
    stars: stop.stars,
    moon: stop.moon,
  };
}

/** Interpolation targets; reused every frame so the updater never allocates. */
interface DaylightState {
  readonly horizon: THREE.Color;
  readonly fog: THREE.Color;
  readonly skyTint: THREE.Color;
  readonly cloud: THREE.Color;
  readonly hemisphereSky: THREE.Color;
  readonly hemisphereGround: THREE.Color;
  readonly key: THREE.Color;
  readonly fill: THREE.Color;
  readonly sun: THREE.Color;
  hemisphereIntensity: number;
  keyIntensity: number;
  fillIntensity: number;
  sunAmount: number;
  lamps: number;
  stars: number;
  moon: number;
}

const KEYS: readonly DaylightKey[] = PALETTE.map(toDaylightKey);

function createDaylightState(): DaylightState {
  return {
    horizon: new THREE.Color(),
    fog: new THREE.Color(),
    skyTint: new THREE.Color(),
    cloud: new THREE.Color(),
    hemisphereSky: new THREE.Color(),
    hemisphereGround: new THREE.Color(),
    key: new THREE.Color(),
    fill: new THREE.Color(),
    sun: new THREE.Color(),
    hemisphereIntensity: 0,
    keyIntensity: 0,
    fillIntensity: 0,
    sunAmount: 0,
    lamps: 0,
    stars: 0,
    moon: 0,
  };
}

function mix(from: number, to: number, blend: number): number {
  return from + (to - from) * blend;
}

/** Position of `seconds` inside the 600 s loop, as a 0..1 fraction. */
function cycleFraction(seconds: number): number {
  const wrapped = seconds % CYCLE_SECONDS;
  return (wrapped < 0 ? wrapped + CYCLE_SECONDS : wrapped) / CYCLE_SECONDS;
}

/** Samples the keyframe palette into `state`; no allocation per call. */
function sampleDaylight(fraction: number, state: DaylightState): void {
  let index = 0;
  for (let next = 1; next < KEYS.length; next += 1) {
    if (KEYS[next]!.t > fraction) break;
    index = next;
  }

  const from = KEYS[index]!;
  const toIndex = (index + 1) % KEYS.length;
  const to = KEYS[toIndex]!;
  const start = from.t;
  const end = toIndex === 0 ? to.t + 1 : to.t;
  const raw = end > start ? (fraction - start) / (end - start) : 0;
  const clamped = raw < 0 ? 0 : raw > 1 ? 1 : raw;
  const blend = clamped * clamped * (3 - 2 * clamped);

  state.horizon.copy(from.horizon).lerp(to.horizon, blend);
  state.fog.copy(from.fog).lerp(to.fog, blend);
  state.skyTint.copy(from.skyTint).lerp(to.skyTint, blend);
  state.cloud.copy(from.cloud).lerp(to.cloud, blend);
  state.hemisphereSky.copy(from.hemisphereSky).lerp(to.hemisphereSky, blend);
  state.hemisphereGround.copy(from.hemisphereGround).lerp(to.hemisphereGround, blend);
  state.key.copy(from.key).lerp(to.key, blend);
  state.fill.copy(from.fill).lerp(to.fill, blend);
  state.sun.copy(from.sun).lerp(to.sun, blend);
  state.hemisphereIntensity = mix(from.hemisphereIntensity, to.hemisphereIntensity, blend);
  state.keyIntensity = mix(from.keyIntensity, to.keyIntensity, blend);
  state.fillIntensity = mix(from.fillIntensity, to.fillIntensity, blend);
  state.sunAmount = mix(from.sunAmount, to.sunAmount, blend);
  state.lamps = mix(from.lamps, to.lamps, blend);
  state.stars = mix(from.stars, to.stars, blend);
  state.moon = mix(from.moon, to.moon, blend);
}

// ---------------------------------------------------------------------------
// Scene binding
// ---------------------------------------------------------------------------

/**
 * The scene pieces the cycle drives. Everything except the fallback lights is
 * owned by the scene; the fallbacks only exist for bare scenes that have no
 * rig of their own.
 */
interface SceneBindings {
  readonly background: THREE.Color | null;
  readonly fog: THREE.Fog | THREE.FogExp2 | null;
  readonly skyMaterial: THREE.MeshBasicMaterial | null;
  readonly cloudMaterial: THREE.MeshBasicMaterial | null;
  readonly sunSprite: THREE.Sprite | null;
  /** The sun's baked glow map, reused by the moon and lamp halos when present. */
  readonly glowTexture: THREE.Texture | null;
  readonly hemisphere: THREE.HemisphereLight | null;
  readonly ambient: THREE.AmbientLight | null;
  readonly keyLight: THREE.DirectionalLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly pointLightCount: number;
}

/** Big SpriteMaterials below this scale are labels/beacons, not the sun. */
const SUN_SPRITE_MIN_SCALE = 40;

function createFallbackKeyLight(scene: THREE.Scene): THREE.DirectionalLight {
  // Fixed direction; no shadow map is added for a scene that has no key light.
  const light = new THREE.DirectionalLight(0xffe2b0, 2.3);
  light.name = 'daylight-key';
  light.position.set(-34, 46, 38);
  scene.add(light);
  scene.add(light.target);
  return light;
}

function createFallbackFillLight(scene: THREE.Scene): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight(0x9cc8ff, 0.55);
  light.name = 'daylight-fill';
  light.position.set(44, 30, -24);
  scene.add(light);
  scene.add(light.target);
  return light;
}

function createFallbackHemisphere(scene: THREE.Scene): THREE.HemisphereLight {
  const light = new THREE.HemisphereLight(0xbfe4ff, 0x5a5a3c, 0.95);
  light.name = 'daylight-ambient';
  scene.add(light);
  return light;
}

/**
 * Finds the existing lighting/sky rig once. The key light is the shadow caster
 * (or the brightest directional); its position and target are left untouched
 * so the shadow direction never changes.
 */
function bindScene(scene: THREE.Scene): SceneBindings {
  const directionals: THREE.DirectionalLight[] = [];
  let hemisphere: THREE.HemisphereLight | null = null;
  let ambient: THREE.AmbientLight | null = null;
  let pointLightCount = 0;
  let skyMaterial: THREE.MeshBasicMaterial | null = null;
  let cloudMaterial: THREE.MeshBasicMaterial | null = null;
  let sunSprite: THREE.Sprite | null = null;
  let glowTexture: THREE.Texture | null = null;

  scene.traverse((object) => {
    if (object instanceof THREE.HemisphereLight) {
      hemisphere ??= object;
    } else if (object instanceof THREE.AmbientLight) {
      ambient ??= object;
    } else if (object instanceof THREE.DirectionalLight) {
      directionals.push(object);
    } else if (object instanceof THREE.PointLight) {
      pointLightCount += 1;
    } else if (object instanceof THREE.Sprite) {
      if (!sunSprite && object.scale.x >= SUN_SPRITE_MIN_SCALE) {
        sunSprite = object;
        glowTexture = object.material.map ?? null;
      }
    } else if (object instanceof THREE.Mesh) {
      const material = object.material;
      if (material instanceof THREE.MeshBasicMaterial) {
        if (material.vertexColors && material.side === THREE.BackSide) {
          // The vertex-coloured sky dome: tint it multiplicatively.
          skyMaterial ??= material;
        } else if (material.transparent && material.fog === false && !material.map) {
          // The shared low-poly cloud material.
          cloudMaterial ??= material;
        }
      }
    }
  });

  const keyLight = directionals.find((light) => light.castShadow)
    ?? directionals[0]
    ?? createFallbackKeyLight(scene);
  const fillLight = directionals.find((light) => light !== keyLight)
    ?? createFallbackFillLight(scene);

  let resolvedHemisphere: THREE.HemisphereLight | null = hemisphere;
  let resolvedAmbient: THREE.AmbientLight | null = null;
  if (!resolvedHemisphere) {
    if (ambient) {
      resolvedAmbient = ambient;
    } else {
      resolvedHemisphere = createFallbackHemisphere(scene);
    }
  }

  let background: THREE.Color | null = null;
  if (scene.background instanceof THREE.Color) {
    background = scene.background;
  } else if (!scene.background) {
    background = colour(PALETTE[0]!.horizon);
    scene.background = background;
  }

  let fog = scene.fog;
  if (!fog) {
    fog = new THREE.Fog(PALETTE[0]!.fog, 90, 280);
    scene.fog = fog;
  }

  return {
    background,
    fog,
    skyMaterial,
    cloudMaterial,
    sunSprite,
    glowTexture,
    hemisphere: resolvedHemisphere,
    ambient: resolvedAmbient,
    keyLight,
    fillLight,
    pointLightCount,
  };
}

/** Writes the sampled palette onto the scene. Only cheap property writes. */
function applyDaylight(bindings: SceneBindings, state: DaylightState): void {
  if (bindings.background) bindings.background.copy(state.horizon);
  if (bindings.fog) bindings.fog.color.copy(state.fog);
  if (bindings.skyMaterial) bindings.skyMaterial.color.copy(state.skyTint);
  if (bindings.cloudMaterial) bindings.cloudMaterial.color.copy(state.cloud);

  if (bindings.hemisphere) {
    bindings.hemisphere.color.copy(state.hemisphereSky);
    bindings.hemisphere.groundColor.copy(state.hemisphereGround);
    bindings.hemisphere.intensity = state.hemisphereIntensity;
  } else if (bindings.ambient) {
    bindings.ambient.color.copy(state.hemisphereSky);
    bindings.ambient.intensity = state.hemisphereIntensity;
  }

  bindings.keyLight.color.copy(state.key);
  bindings.keyLight.intensity = state.keyIntensity;
  bindings.fillLight.color.copy(state.fill);
  bindings.fillLight.intensity = state.fillIntensity;

  const sun = bindings.sunSprite;
  if (sun) {
    sun.material.color.copy(state.sun);
    sun.material.opacity = state.sunAmount;
    sun.visible = state.sunAmount > 0.02;
  }
}

// ---------------------------------------------------------------------------
// Night dressing: quay lamps, moon and stars
// ---------------------------------------------------------------------------

/** Lamp posts along the promenade, seaward of the waterfront road. */
const LAMP_XS: readonly number[] = [-40, -30, -18, -8, 6, 12, 22, 32, 42];
const LAMP_Z = 11.32;
const LAMP_HEIGHT = 3.05;
const LAMP_HALO_SIZE = 2.4;

/** Two central lamps get a real warm light pool when the scene is light-poor. */
const POOL_LIGHT_LAMP_INDICES: readonly number[] = [3, 5];
const POOL_LIGHT_BASE_INTENSITY = 6;
/** Scenes that already use this many point lights do not need our pools. */
const POOL_LIGHT_MAX_EXISTING = 3;

const STAR_COUNT = 170;
const STAR_RADIUS = 300;
const STAR_SIZE = 1.9;
const MOON_POSITION = { x: 118, y: 196, z: -236 };
const MOON_SCALE = 22;

const ORB_BASE_COLOR = colour(0xffd79a);

interface NightLightRig {
  /** `lamps`, `stars`, `moon` are the sampled 0..1 presence factors. */
  update(lamps: number, stars: number, moon: number, seconds: number): void;
}

/** Deterministic star field on the upper half of a far sky sphere. */
function createStarGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array(STAR_COUNT * 3);
  let seed = 8741;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let index = 0; index < STAR_COUNT; index += 1) {
    const azimuth = random() * Math.PI * 2;
    const elevation = 0.08 + random() * 0.88;
    const ring = Math.sqrt(Math.max(0, 1 - elevation * elevation));
    positions[index * 3] = Math.cos(azimuth) * ring * STAR_RADIUS;
    positions[index * 3 + 1] = elevation * STAR_RADIUS;
    positions[index * 3 + 2] = Math.sin(azimuth) * ring * STAR_RADIUS;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geometry;
}

/**
 * Builds the night-only dressing: instanced lamp posts with emissive orbs and
 * one additive halo `Points` draw call, plus a moon glow and star field.
 * Everything is created once; `update` only writes colours/opacities/
 * visibility and never touches scene graphs or matrices.
 */
function createNightLightRig(
  scene: THREE.Scene,
  pointLightCount: number,
  sharedGlowTexture: THREE.Texture | null,
): NightLightRig {
  const lampCount = LAMP_XS.length;

  const root = new THREE.Group();
  root.name = 'daylight-night-lights';
  scene.add(root);

  const postGeometry = new THREE.CylinderGeometry(0.085, 0.13, LAMP_HEIGHT, 6);
  postGeometry.translate(0, LAMP_HEIGHT * 0.5, 0);
  const postMaterial = new THREE.MeshStandardMaterial({
    color: 0x39414a,
    metalness: 0.28,
    roughness: 0.7,
  });
  const posts = new THREE.InstancedMesh(postGeometry, postMaterial, lampCount);
  posts.name = 'daylight-lamp-posts';
  posts.castShadow = true;
  posts.receiveShadow = true;

  const orbGeometry = new THREE.BoxGeometry(.32,.42,.32);
  const cap = new THREE.InstancedMesh(new THREE.CylinderGeometry(.07,.36,.21,4),postMaterial,lampCount);
  const base = new THREE.InstancedMesh(new THREE.BoxGeometry(.42,.09,.42),postMaterial,lampCount);
  const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(.035,.46,.035),postMaterial,lampCount*4);
  root.add(cap,base,ribs);
  const orbMaterial = new THREE.MeshBasicMaterial({ color: 0xffd79a, toneMapped: false });
  const orbs = new THREE.InstancedMesh(orbGeometry, orbMaterial, lampCount);
  orbs.name = 'daylight-lamp-orbs';

  const haloPositions = new Float32Array(lampCount * 3);
  const groundHeights = new Float32Array(lampCount);
  const matrix = new THREE.Matrix4();
  for (let index = 0; index < lampCount; index += 1) {
    const x = LAMP_XS[index]!;
    const ground = terrainHeight(x, LAMP_Z);
    groundHeights[index] = ground;

    matrix.makeTranslation(x, ground, LAMP_Z);
    posts.setMatrixAt(index, matrix);

    const headY = ground + LAMP_HEIGHT - 0.03;
    matrix.makeTranslation(x, headY, LAMP_Z);
    orbs.setMatrixAt(index, matrix);
    cap.setMatrixAt(index,matrix.makeRotationY(Math.PI/4).setPosition(x,headY+.31,LAMP_Z));
    base.setMatrixAt(index,matrix.makeTranslation(x,headY-.24,LAMP_Z));
    for(let i=0;i<4;i++) ribs.setMatrixAt(index*4+i,matrix.makeTranslation(
      x+(i%2 ? .16 : -.16),headY,LAMP_Z+(i<2 ? .16 : -.16)));

    haloPositions[index * 3] = x;
    haloPositions[index * 3 + 1] = headY;
    haloPositions[index * 3 + 2] = LAMP_Z;
  }
  posts.instanceMatrix.needsUpdate = true;
  orbs.instanceMatrix.needsUpdate = true;
  root.add(posts);

  // Everything that should not exist while the lamps are off lives here.
  const glowGroup = new THREE.Group();
  glowGroup.name = 'daylight-night-glow';
  glowGroup.visible = false;
  root.add(glowGroup);

  const glowTexture = sharedGlowTexture ?? createGlowTexture();
  const haloGeometry = new THREE.BufferGeometry();
  haloGeometry.setAttribute('position', new THREE.BufferAttribute(haloPositions, 3));
  const haloMaterial = new THREE.PointsMaterial({
    map: glowTexture,
    color: 0xffbd74,
    size: LAMP_HALO_SIZE,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const halos = new THREE.Points(haloGeometry, haloMaterial);
  halos.name = 'daylight-lamp-halos';
  halos.frustumCulled = false;
  root.add(orbs);
  glowGroup.add(halos);

  // One or two real pools of light, but only when the scene is not already
  // paying for a lot of point lights.
  const poolLights: THREE.PointLight[] = [];
  if (pointLightCount < POOL_LIGHT_MAX_EXISTING) {
    for (const lampIndex of POOL_LIGHT_LAMP_INDICES) {
      const x = LAMP_XS[lampIndex]!;
      const light = new THREE.PointLight(0xffc27c, 0, 15, 1.8);
      light.name = 'daylight-pool-light';
      light.position.set(x, groundHeights[lampIndex] + LAMP_HEIGHT - 0.2, LAMP_Z);
      light.castShadow = false;
      glowGroup.add(light);
      poolLights.push(light);
    }
  }

  const skyGroup = new THREE.Group();
  skyGroup.name = 'daylight-night-sky';
  skyGroup.visible = false;
  scene.add(skyGroup);

  const starMaterial = new THREE.PointsMaterial({
    color: 0xe7efff,
    size: STAR_SIZE,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const stars = new THREE.Points(createStarGeometry(), starMaterial);
  stars.name = 'daylight-stars';
  stars.frustumCulled = false;
  skyGroup.add(stars);

  const moonMaterial = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xd9e5ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  });
  const moon = new THREE.Sprite(moonMaterial);
  moon.name = 'daylight-moon';
  moon.position.set(MOON_POSITION.x, MOON_POSITION.y, MOON_POSITION.z);
  moon.scale.set(MOON_SCALE, MOON_SCALE, 1);
  skyGroup.add(moon);

  return {
    update(lamps: number, stars: number, moon: number, seconds: number): void {
      const lightsOn = lamps > 0.02;
      glowGroup.visible = lightsOn;
      if (lightsOn) {
        // A shared, subtle breathing pulse; one sine for all lamps.
        const shimmer = 1 + Math.sin(seconds * 2.35) * 0.045;
        haloMaterial.opacity = lamps * 0.72 * shimmer;
        orbMaterial.color.copy(ORB_BASE_COLOR).multiplyScalar(0.76 + 0.44 * lamps);
        for (const light of poolLights) {
          light.intensity = POOL_LIGHT_BASE_INTENSITY * lamps * shimmer;
        }
      }

      const skyVisible = stars > 0.015 || moon > 0.02;
      skyGroup.visible = skyVisible;
      if (skyVisible) {
        starMaterial.opacity = stars * 0.9;
        moonMaterial.opacity = moon * 0.9;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

interface DaylightRuntime {
  readonly bindings: SceneBindings;
  readonly night: NightLightRig;
}

/** Reused as the scene's `userData` key so repeat builds share one updater. */
interface DaylightSceneData {
  daylightUpdater?: (seconds: number) => void;
}

/**
 * Builds the day/night cycle for `scene` and returns the per-frame updater.
 *
 * Both the light/sky binding and the night dressing are created on the first
 * call, so the returned function is safe to build before the scene is fully
 * assembled: the first frame it is called with will see the finished rig.
 */
export function buildDaylight(scene: THREE.Scene): (seconds: number) => void {
  const data = scene.userData as DaylightSceneData;
  if (data.daylightUpdater) return data.daylightUpdater;

  const state = createDaylightState();
  let runtime: DaylightRuntime | null = null;

  const update = (seconds: number): void => {
    if (!runtime) {
      const bindings = bindScene(scene);
      runtime = {
        bindings,
        night: createNightLightRig(scene, bindings.pointLightCount, bindings.glowTexture),
      };
    }
    const safeSeconds = Number.isFinite(seconds) ? seconds : 0;
    sampleDaylight(cycleFraction(safeSeconds), state);
    applyDaylight(runtime.bindings, state);
    runtime.night.update(state.lamps, state.stars, state.moon, safeSeconds);
  };

  data.daylightUpdater = update;
  return update;
}
