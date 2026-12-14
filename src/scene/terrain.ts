import * as THREE from 'three';
import type { WorldLayout } from '../shared/contract';
import type { PrimitiveFactory } from './primitives';
import { createGlowTexture } from './textures';
import {
  clamp01,
  createRibbonGeometry,
  DisposableBag,
  findAnchor,
  smoothstep,
} from './utils';

/** Sea level. The harbour quay sits roughly one metre above it. */
export const WATER_LEVEL = -0.85;
/** World-z of the quay line; south of it is open water. */
export const COAST_Z = 12;

const HILL_CAP = 19;
const TERRAIN_MIN_X = -95;
const TERRAIN_MAX_X = 95;
const TERRAIN_MIN_Z = -138;
const TERRAIN_MAX_Z = COAST_Z;

function baseSlopeHeight(z: number): number {
  const inland = Math.max(0, -z - 3);
  return 0.2 + 0.1868 * inland + 0.005965 * inland * inland;
}

function wobbleAt(x: number, z: number): number {
  const inland = Math.max(0, -z - 3);
  if (inland <= 0) return 0;
  return 0.22 * Math.sin(x * 0.085 + 0.4) * smoothstep(2, 12, inland);
}

function applyPlateau(
  height: number,
  x: number,
  z: number,
  centerX: number,
  centerZ: number,
  target: number,
  flatRadius: number,
  blendRadius: number,
): number {
  const distance = Math.hypot(x - centerX, z - centerZ);
  const weight = 1 - smoothstep(flatRadius, blendRadius, distance);
  return height + (target - height) * weight;
}

/**
 * A flattened town terrace authored by the chapter layer (market square, upper
 * terrace). Terrain shape is shared by the renderer, the cart shadow and the
 * authored roads, so terraces are installed once when the chapter scene is
 * built and removed on dispose.
 */
export interface TownTerrace {
  readonly x: number;
  readonly z: number;
  readonly height: number;
  /** Radius that is fully flattened. */
  readonly flatRadius: number;
  /** Outer radius where the terrace blends back into the hillside. */
  readonly blendRadius: number;
}

let townTerraces: readonly TownTerrace[] = [];

/**
 * Installs the chapter town's flattened terraces. The milestone-1 demo never
 * calls this, so `terrainHeight` behaves byte-for-byte as it did before and the
 * fallback demo keeps its original ground.
 */
let levelTown = false;
export function isCourierTown() { return levelTown; }

export function setTownTerraces(terraces: readonly TownTerrace[], courier = false): void {
  levelTown = courier;
  townTerraces = terraces;
}

/** Removes any installed chapter terraces (called when the chapter scene dies). */
export function clearTownTerraces(): void {
  levelTown = false;
  townTerraces = [];
}

/**
 * Height of the stylised hillside at a world position. Designed so the authored
 * anchors from `WORLD_ANCHORS` sit almost exactly on the ground: the depot yard
 * is flat, the fish market has a low harbour shelf and the lighthouse stands on
 * a plateau above the town.
 */
export function terrainHeight(x: number, z: number): number {
  // Extend the level building pad beyond the driveable boundary. Only the
  // distant backdrop rises. Avoid a seam under large warehouses and villas.
  if (levelTown && z >= -77) return .2;
  const raw = baseSlopeHeight(z) + wobbleAt(x, z);
  let height = HILL_CAP * Math.tanh(raw / HILL_CAP);

  height = applyPlateau(height, x, z, 0, 1.5, 0.2, 5, 8);
  height = applyPlateau(height, x, z, -25, 9, 0.42, 3.4, 7);
  height = applyPlateau(height, x, z, 19, -20, 5.2, 4.2, 9);

  // Chapter-2 town terraces are cut into the slope on top of the base terrain.
  // The demo's layout leaves this list empty, so its ground does not move.
  for (let index = 0; index < townTerraces.length; index += 1) {
    const terrace = townTerraces[index]!;
    height = applyPlateau(
      height,
      x,
      z,
      terrace.x,
      terrace.z,
      terrace.height,
      terrace.flatRadius,
      terrace.blendRadius,
    );
  }

  // The chapter quay has a vertical seawall and a level walking surface.
  if (townTerraces.length && z >= 0) return .2;
  if (z > COAST_Z - 1.5) {
    const drowned = smoothstep(COAST_Z - 1.5, COAST_Z + 1.5, z);
    height += (WATER_LEVEL - 1.4 - height) * drowned;
  }
  if (!levelTown) return height;
  const ridge = .77 + .18*Math.sin(x*.076) + .08*Math.cos(x*.19+z*.06);
  return .2 + (height - .2) * ridge * smoothstep(77, 113, -z);
}

export interface EnvironmentLayer {
  update(elapsedSeconds: number, deltaSeconds: number): void;
}

export interface EnvironmentOptions {
  scene: THREE.Scene;
  world: WorldLayout;
  bag: DisposableBag;
  factory: PrimitiveFactory;
  anisotropy: number;
  useLegacyHillRoad?: boolean;
}

interface WaterAnimation {
  readonly position: THREE.BufferAttribute;
  readonly baseX: Float32Array;
  readonly baseZ: Float32Array;
}

interface FoamAnimation {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  readonly baseOpacity: number;
  readonly phase: number;
}

interface CloudAnimation {
  readonly group: THREE.Group;
  readonly drift: number;
}

function createTerrain(options: EnvironmentOptions): void {
  const { scene, bag } = options;
  const geometry = new THREE.PlaneGeometry(190, 150, 190, 150);
  geometry.rotateX(-Math.PI / 2);

  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);

  const sand = new THREE.Color(0xd6c397);
  const stone = new THREE.Color(0xaba391);
  const grass = new THREE.Color(0x7d9455);
  const dryGrass = new THREE.Color(0xa89d63);
  const rock = new THREE.Color(0x8c8272);
  const color = new THREE.Color();
  const scratch = new THREE.Color();

  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const localZ = position.getZ(i);
    const z = localZ + (TERRAIN_MIN_Z + TERRAIN_MAX_Z) / 2;
    const height = terrainHeight(x, z);
    position.setXYZ(i, x, height, z);

    const patch = Math.sin(x * 0.42 + Math.cos(z * 0.37) * 1.7) * Math.cos(z * 0.31 + Math.sin(x * 0.23) * 1.3);

    if (levelTown && z < 0) {
      color.copy(grass).lerp(dryGrass, clamp01(.22 + patch * .16));
      color.lerp(sand, smoothstep(-6, 0, z));
    } else if (height < 0.9) {
      const pavement = smoothstep(3, COAST_Z - 2, z);
      color.copy(sand).lerp(stone, pavement);
      color.lerp(dryGrass, 0.18 + patch * 0.08);
    } else {
      color.copy(grass).lerp(dryGrass, clamp01(0.45 + patch * 0.32));
      const rocky = smoothstep(2.4, 8.5, height);
      color.lerp(rock, clamp01(rocky + patch * 0.1));
    }
    scratch.setRGB(color.r * (0.94 + patch * 0.05), color.g * (0.94 + patch * 0.05), color.b * (0.94 + patch * 0.05));
    colors[i * 3] = scratch.r;
    colors[i * 3 + 1] = scratch.g;
    colors[i * 3 + 2] = scratch.b;
  }

  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0,
    flatShading: true,
  });
  bag.add(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  scene.add(mesh);
}

function createWater(options: EnvironmentOptions): WaterAnimation {
  const { scene, bag } = options;
  const width = 560;
  const depth = 220;
  const geometry = new THREE.PlaneGeometry(width, depth, 56, 26);
  geometry.rotateX(-Math.PI / 2);

  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const baseX = new Float32Array(position.count);
  const baseZ = new Float32Array(position.count);
  for (let i = 0; i < position.count; i += 1) {
    baseX[i] = position.getX(i);
    baseZ[i] = position.getZ(i);
  }

  const material = new THREE.MeshStandardMaterial({
    color: 0x2c7482,
    roughness: 0.38,
    metalness: 0.08,
    flatShading: true,
  });
  bag.add(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'harbour-sea';
  mesh.position.set(0, WATER_LEVEL, COAST_Z + depth / 2 - 2);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  scene.add(mesh);

  return { position, baseX, baseZ };
}

function animateWater(water: WaterAnimation, elapsed: number): void {
  const { position, baseX, baseZ } = water;
  for (let i = 0; i < position.count; i += 1) {
    const x = baseX[i]!;
    const z = baseZ[i]!;
    const height =
      Math.sin(x * 0.09 + elapsed * 0.9) * 0.22 +
      Math.sin(z * 0.13 - elapsed * 1.25) * 0.16 +
      Math.sin((x + z) * 0.045 + elapsed * 0.65) * 0.12;
    position.setY(i, height);
  }
  position.needsUpdate = true;
}

function createSeaSparkle(options: EnvironmentOptions): THREE.Points {
  const { scene, bag } = options;
  let seed = 1337;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const count = 160;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = -180 + random() * 360;
    positions[i * 3 + 1] = WATER_LEVEL + 0.25 + random() * 0.3;
    positions[i * 3 + 2] = COAST_Z + 3 + random() * 150;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  bag.add(geometry);

  const material = new THREE.PointsMaterial({
    color: 0xe8fbff,
    size: 0.55,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    toneMapped: false,
  });
  bag.add(material);

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  return points;
}

function createFoamStrip(
  options: EnvironmentOptions,
  z: number,
  width: number,
  opacity: number,
  phase: number,
): FoamAnimation {
  const { scene, bag } = options;
  const points: THREE.Vector3[] = [];
  for (let x = TERRAIN_MIN_X; x <= TERRAIN_MAX_X; x += 6) {
    points.push(new THREE.Vector3(x, WATER_LEVEL + 0.5, z + Math.sin(x * 0.21) * 0.35));
  }
  const geometry = createRibbonGeometry(points, width, 1);
  if (!geometry) throw new Error('Unable to build the shoreline foam ribbon.');
  bag.add(geometry);

  const material = new THREE.MeshBasicMaterial({
    color: 0xe4fbf8,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
  });
  bag.add(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  scene.add(mesh);
  return { mesh, material, baseOpacity: opacity, phase };
}

function createQuay(options: EnvironmentOptions): void {
  const { scene, factory } = options;

  const wall = factory.box(TERRAIN_MAX_X - TERRAIN_MIN_X + 2, 2.8, 1.7, 0x8b877d, { roughness: 0.95 });
  wall.position.set(0, 0.18 - 1.4, COAST_Z - 0.35);
  scene.add(wall);

  const cap = factory.box(TERRAIN_MAX_X - TERRAIN_MIN_X + 2, 0.22, 2.05, 0xb4aea2, { roughness: 0.92 });
  cap.position.set(0, 0.1, COAST_Z - 0.3);
  scene.add(cap);

  const bollardGeometry = factory.cylinderGeometry(0.16, 0.2, 0.95, 8);
  const bollardMaterial = factory.standard(0x3d4145, { metalness: 0.35, roughness: 0.55 });
  for (let x = -54; x <= 54; x += 7.2) {
    const bollard = new THREE.Mesh(bollardGeometry, bollardMaterial);
    bollard.position.set(x, 0.685, COAST_Z + .12);
    bollard.rotation.y = x * 0.37;
    bollard.castShadow = true;
    bollard.receiveShadow = true;
    scene.add(bollard);
  }

  // A short stone stair down to the water beside the depot pier.
  for (let step = 0; step < 4; step += 1) {
    const stair = factory.box(3.2, 0.26, 0.7, 0xa39c8e, { roughness: 0.95 });
    stair.position.set(-5.5, 0.05 - step * 0.28, COAST_Z + 1.05 + step * 0.7);
    scene.add(stair);
  }

}

function sampleStreet(
  controlPoints: THREE.Vector3[],
  lift: number,
): THREE.Vector3[] {
  const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'centripetal');
  const samples = curve.getPoints(Math.max(18, controlPoints.length * 16));
  for (const sample of samples) {
    sample.y = terrainHeight(sample.x, sample.z) + lift;
  }
  return samples;
}

function addStreetRibbon(
  options: EnvironmentOptions,
  points: readonly THREE.Vector3[],
  width: number,
  color: number,
  lift: number,
): void {
  const { scene, bag } = options;
  const lifted = points.map((point) => new THREE.Vector3(point.x, terrainHeight(point.x, point.z) + lift, point.z));
  const geometry = createRibbonGeometry(lifted, width, 1);
  if (!geometry) return;
  bag.add(geometry);

  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.98,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  bag.add(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  scene.add(mesh);
}

function createStreets(options: EnvironmentOptions): void {
  const { world } = options;

  const anchorPoints = (ids: readonly string[]): THREE.Vector3[] | null => {
    const points: THREE.Vector3[] = [];
    for (const id of ids) {
      const anchor = findAnchor(world, id);
      if (!anchor) return null;
      points.push(
        new THREE.Vector3(
          anchor.position.x,
          terrainHeight(anchor.position.x, anchor.position.z),
          anchor.position.z,
        ),
      );
    }
    return points.length >= 2 ? points : null;
  };

  const marketLane = anchorPoints(['depot', 'quay-bend', 'fish-market']);
  if (marketLane) addStreetRibbon(options, sampleStreet(marketLane, 0), 2.7, 0xc9b58e, 0.075);

  const hillRoad = anchorPoints(options.useLegacyHillRoad === false
    ? ['depot', 'promenade']
    : ['depot', 'promenade', 'hill-path', 'lighthouse']);
  if (hillRoad) addStreetRibbon(options, sampleStreet(hillRoad, 0), 2.9, 0xbba987, 0.06);

  const waterfrontControl: THREE.Vector3[] = [];
  const waterfrontLine: Array<[number, number]> = [
    [-78, 7.6],
    [-48, 7.4],
    [-24, 6.9],
    [-8, 6.4],
    [6, 5.7],
    [22, 4.7],
    [44, 3.7],
    [72, 3.4],
  ];
  for (const [x, z] of waterfrontLine) {
    waterfrontControl.push(new THREE.Vector3(x, terrainHeight(x, z), z));
  }
  addStreetRibbon(options, sampleStreet(waterfrontControl, 0), 3.3, 0xaba392, 0.045);
}

function createShoreRocks(options: EnvironmentOptions): void {
  const { scene, factory } = options;
  const geometry = factory.icosahedronGeometry(1);
  const material = factory.standard(0x8b8274, { roughness: 1, flatShading: true });
  const rocks: Array<[number, number, number, number]> = [
    [-40, 10.4, 1.1, 0.4],
    [-34, 11.2, 0.8, 1.3],
    [-48, 10.9, 1.4, 2.1],
    [-42, 14.6, 1.7, 0.8],
    [-30, 15.2, 1.2, 2.7],
    [-55, 12.8, 2.0, 1.1],
    [28, 10.6, 1.0, 0.6],
    [23, -17.5, 1.1, 1.8],
    [15.5, -19.5, 0.9, 0.4],
    [24, -22, 1.2, 2.4],
    [12, -21.8, 0.9, 1.5],
    [-8, -25, 0.7, 0.9],
    [4, -28, 0.8, 2.2],
  ];
  for (const [x, z, scale, rotation] of rocks) {
    const rock = new THREE.Mesh(geometry, material);
    rock.position.set(x, terrainHeight(x, z) + scale * 0.3, z);
    rock.scale.set(scale * 1.2, scale * 0.75, scale);
    rock.rotation.set(rotation * 0.2, rotation, rotation * 0.1);
    rock.castShadow = true;
    rock.receiveShadow = true;
    scene.add(rock);
  }
}

function createDistantHills(options: EnvironmentOptions): void {
  const { scene, factory } = options;
  const hills: Array<{ x: number; z: number; radius: number; height: number; color: number }> = [
    { x: -170, z: -150, radius: 78, height: 46, color: 0x7fa3a0 },
    { x: 40, z: -205, radius: 96, height: 58, color: 0x6d918f },
    { x: 185, z: -150, radius: 66, height: 40, color: 0x8fb0a8 },
    { x: -70, z: -196, radius: 84, height: 52, color: 0x78a09b },
  ];
  for (const hill of hills) {
    const cone = factory.cone(hill.radius, hill.height, 6, hill.color, {
      flatShading: true,
      roughness: 1,
      castShadow: false,
      receiveShadow: false,
    });
    cone.position.set(hill.x, hill.height / 2 - 8, hill.z);
    cone.rotation.y = hill.x * 0.013;
    scene.add(cone);
  }
}

function createSky(options: EnvironmentOptions): { clouds: CloudAnimation[]; skyDome: THREE.Mesh } {
  const { scene, bag } = options;

  const skyGeometry = new THREE.SphereGeometry(340, 28, 18);
  const position = skyGeometry.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  const zenith = new THREE.Color(0x4f92b8);
  const horizon = new THREE.Color(0xf3e3c6);
  const below = new THREE.Color(0xcabf9f);
  const color = new THREE.Color();

  for (let i = 0; i < position.count; i += 1) {
    const normalizedY = position.getY(i) / 340;
    if (normalizedY >= 0) {
      color.copy(horizon).lerp(zenith, smoothstep(0, 0.52, normalizedY));
    } else {
      color.copy(horizon).lerp(below, clamp01(-normalizedY / 0.4));
    }
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  skyGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  bag.add(skyGeometry);

  const skyMaterial = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    toneMapped: false,
  });
  bag.add(skyMaterial);

  const skyDome = new THREE.Mesh(skyGeometry, skyMaterial);
  skyDome.name = 'harbour-sky';
  skyDome.renderOrder = -10;
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  const glowTexture = bag.add(createGlowTexture());
  const sunMaterial = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xffe6b0,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  bag.add(sunMaterial);
  const sun = new THREE.Sprite(sunMaterial);
  sun.position.set(-152, 205, 170);
  sun.scale.set(110, 110, 1);
  scene.add(sun);

  // Low-poly cloud puffs drifting behind the hills.
  const cloudMaterial = new THREE.MeshBasicMaterial({
    color: 0xfff7ea,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  bag.add(cloudMaterial);
  const puffGeometry = options.factory.sphereGeometry(1, 8, 6);

  const clouds: CloudAnimation[] = [];
  const cloudLayouts: Array<Array<[number, number, number, number]>> = [
    [
      [-132, 54, -190, 15],
      [-112, 58, -196, 10],
      [-150, 50, -196, 9],
    ],
    [
      [64, 46, -236, 18],
      [88, 50, -240, 12],
      [46, 42, -238, 10],
    ],
    [
      [196, 58, -186, 16],
      [174, 62, -190, 11],
      [216, 54, -190, 9],
    ],
  ];
  const cloudDrifts = [0.55, 0.4, 0.62];

  for (let index = 0; index < cloudLayouts.length; index += 1) {
    const group = new THREE.Group();
    for (const [x, y, z, scale] of cloudLayouts[index]!) {
      const puff = new THREE.Mesh(puffGeometry, cloudMaterial);
      puff.position.set(x, y, z);
      puff.scale.set(scale * 1.9, scale * 0.62, scale);
      group.add(puff);
    }
    group.renderOrder = 5;
    scene.add(group);
    clouds.push({ group, drift: cloudDrifts[index] ?? 0.5 });
  }

  return { clouds, skyDome };
}

export function buildEnvironment(options: EnvironmentOptions): EnvironmentLayer {
  createTerrain(options);
  const water = createWater(options);
  const sparkle = createSeaSparkle(options);
  const foamA = createFoamStrip(options, COAST_Z + 1.1, 1.15, 0.34, 0);
  const foamB = createFoamStrip(options, COAST_Z + 2.3, 0.8, 0.22, 1.9);
  createQuay(options);
  if (!levelTown) createStreets(options);
  createShoreRocks(options);
  createDistantHills(options);
  const { clouds } = createSky(options);

  return {
    update(elapsedSeconds: number, _deltaSeconds: number): void {
      animateWater(water, elapsedSeconds);

      const sparkleMaterial = sparkle.material as THREE.PointsMaterial;
      sparkleMaterial.opacity = 0.18 + Math.sin(elapsedSeconds * 0.8) * 0.09;

      for (const foam of [foamA, foamB]) {
        const wave = Math.sin(elapsedSeconds * 0.9 + foam.phase);
        foam.mesh.position.y = wave * 0.09;
        foam.mesh.position.z = Math.sin(elapsedSeconds * 0.45 + foam.phase) * 0.35;
        foam.material.opacity = foam.baseOpacity + wave * 0.08;
      }

      for (const cloud of clouds) {
        cloud.group.position.x += cloud.drift * _deltaSeconds;
        if (cloud.group.position.x > 80) cloud.group.position.x = -80;
      }
    },
  };
}
