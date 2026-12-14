/**
 * Chapter-town garden dressing for the `HOMES` plots.
 *
 * Every house in `src/shared/neighbourhood.ts` gets a small, individually
 * varied front garden: soil beds, a picket / post-and-rail / hedge / stone
 * boundary, flower beds, window boxes, potted plants and the occasional wall
 * vine or hanging basket. The plots sit between the facade (local z = 2) and
 * the shared collision front (local z = 2.4), so a dressed garden never spills
 * into the street, a footpath or the courier's walking corridor.
 *
 * The layer is presentation only and static. It is built through
 * `PrimitiveFactory`, so every geometry and material joins the scene's normal
 * `DisposableBag` teardown; repeated trinkets (flowers, leaves, stems) use
 * instanced meshes to keep the draw-call cost low. Integration: call
 * `buildGardens` once after the chapter terraces are installed (it samples the
 * terraced ground with `groundAt`), which is what `buildChapterTown` does.
 */

import * as THREE from 'three';
import { HOMES } from '../shared/neighbourhood';
import { groundAt } from './chapter-layout';
import type { PrimitiveFactory } from './primitives';

type GardenStyle = 'picket' | 'rail' | 'hedge' | 'stone';

const STYLES: readonly GardenStyle[] = ['picket', 'rail', 'hedge', 'stone'];
const FLOWER_PALETTES: readonly (readonly number[])[] = [
  [0xe46c6c, 0xf2ba5c, 0xf3e07a, 0xf7f0dc],
  [0xd78ae0, 0xf0a6c0, 0xf7f0dc, 0xf2ba5c],
  [0x7fc4e8, 0xa9d978, 0xf7f0dc, 0xb59ce8],
  [0xf08a5d, 0xffd166, 0xe46c6c, 0xf3e07a],
];
const LEAF_TONES = [0x4f7a46, 0x5e8a4f, 0x44683f] as const;
const FENCE_TONES: Readonly<Record<GardenStyle, number>> = {
  picket: 0xe5ddc8,
  rail: 0x7d6444,
  hedge: 0x527a4b,
  stone: 0x9a9081,
};
const HEDGE_CROWN = 0x628a55;
const STONE_CAP = 0xa9a091;
const SOIL_TONE = 0x5e4630;
const PLANTER_TONES = [0x6f4a32, 0xd9c9a8, 0x8a5044, 0x5d7370] as const;
const STEM_TONE = 0x4c6b3f;

/** Facade plane of the house body, in plot-local coordinates. */
const FACADE_Z = 2;
/** Centre of the flower beds / front garden strip. */
const BED_Z = 2.2;
/** Front fence line; still 7 cm inside the shared collision front (z = 2.4). */
const FENCE_Z = 2.33;

/** Mirrors the window spacing used by `buildHomes` in chapter-town.ts. */
const WINDOW_X = 1.36;

interface Placement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly scaleZ?: number;
  readonly color?: number;
}

/** Deterministic 0..1 jitter so every garden differs but never moves per build. */
function noise(index: number, salt: number): number {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function plotGround(baseX: number, baseZ: number, base: number, x: number, z: number): number {
  return groundAt(baseX + x, baseZ + z) - base;
}

/** Lowest ground across a bed/fence run, sunk slightly so nothing floats. */
function runGround(
  baseX: number,
  baseZ: number,
  base: number,
  fromX: number,
  toX: number,
  z: number,
): number {
  let ground = Number.POSITIVE_INFINITY;
  for (let step = 0; step <= 4; step += 1) {
    const x = fromX + ((toX - fromX) * step) / 4;
    ground = Math.min(ground, plotGround(baseX, baseZ, base, x, z));
  }
  return ground - 0.02;
}

/**
 * Adds one instanced mesh for a repeated trinket. Placements may carry a colour
 * (blooms/leaves) which is applied per instance on top of a white material.
 */
function addInstances(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  placements: readonly Placement[],
  castShadow: boolean,
): void {
  if (placements.length === 0) return;
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const color = new THREE.Color();
  for (let index = 0; index < placements.length; index += 1) {
    const placement = placements[index]!;
    position.set(placement.x, placement.y, placement.z);
    scale.set(placement.scaleX ?? 1, placement.scaleY ?? 1, placement.scaleZ ?? 1);
    matrix.compose(position, rotation, scale);
    mesh.setMatrixAt(index, matrix);
    if (placement.color !== undefined) mesh.setColorAt(index, color.set(placement.color));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

/** Boundary for one half of the front garden, hugging the sampled ground. */
function buildFenceRun(
  garden: THREE.Group,
  factory: PrimitiveFactory,
  style: GardenStyle,
  fromX: number,
  toX: number,
  ground: number,
): void {
  const length = toX - fromX;
  const centerX = (fromX + toX) / 2;
  const tone = FENCE_TONES[style];

  if (style === 'hedge') {
    const hedge = factory.box(length, 0.34, 0.26, tone, { roughness: 0.98, flatShading: true });
    hedge.position.set(centerX, ground + 0.2, BED_Z + 0.02);
    garden.add(hedge);
    const crown = factory.box(length * 0.92, 0.07, 0.2, HEDGE_CROWN, {
      roughness: 1,
      flatShading: true,
    });
    crown.position.set(centerX, ground + 0.405, BED_Z + 0.02);
    garden.add(crown);
    return;
  }

  if (style === 'stone') {
    const border = factory.box(length, 0.16, 0.3, tone, { roughness: 0.97 });
    border.position.set(centerX, ground + 0.09, BED_Z + 0.02);
    garden.add(border);
    const cap = factory.box(length, 0.05, 0.34, STONE_CAP, { roughness: 0.95 });
    cap.position.set(centerX, ground + 0.195, BED_Z + 0.02);
    garden.add(cap);
    return;
  }

  const postHeight = style === 'picket' ? 0.74 : 0.64;
  const material = factory.standard(tone, { roughness: 0.92 });
  for (let post = 0; post < 3; post += 1) {
    const mesh = new THREE.Mesh(factory.boxGeometry(0.08, postHeight, 0.08), material);
    mesh.position.set(fromX + (length * post) / 2, ground + postHeight / 2, FENCE_Z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    garden.add(mesh);
  }

  if (style === 'picket') {
    const picketCount = 6;
    const picketGeometry = factory.boxGeometry(0.05, 0.62, 0.045);
    for (let picket = 0; picket < picketCount; picket += 1) {
      const mesh = new THREE.Mesh(picketGeometry, material);
      mesh.position.set(fromX + (length * (picket + 0.5)) / picketCount, ground + 0.33, FENCE_Z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      garden.add(mesh);
    }
    for (const railY of [0.22, 0.52]) {
      const rail = factory.box(length, 0.05, 0.04, tone, { roughness: 0.92 });
      rail.position.set(centerX, ground + railY, FENCE_Z);
      rail.castShadow = true;
      garden.add(rail);
    }
    return;
  }

  for (const railY of [0.32, 0.58]) {
    const rail = factory.box(length, 0.07, 0.05, tone, { roughness: 0.92 });
    rail.position.set(centerX, ground + railY, FENCE_Z);
    rail.castShadow = true;
    garden.add(rail);
  }
}

/** Records one flower: leaf rosette always, stem + blossom for taller stems. */
function addFlower(
  leaves: Placement[],
  blossoms: Placement[],
  stems: Placement[],
  ground: (x: number, z: number) => number,
  x: number,
  z: number,
  palette: readonly number[],
  seed: number,
): void {
  const baseY = ground(x, z);
  const tall = seed % 4 === 0;
  const leafTone = LEAF_TONES[seed % LEAF_TONES.length]!;
  const bloomTone = palette[seed % palette.length]!;
  const size = 0.82 + ((seed * 7) % 5) * 0.08;

  leaves.push({
    x,
    y: baseY + 0.05,
    z,
    scaleX: 1.15,
    scaleY: 0.75,
    scaleZ: 1.15,
    color: leafTone,
  });
  if (tall) stems.push({ x, y: baseY + 0.08, z, scaleY: 1.15 });
  blossoms.push({
    x,
    y: baseY + (tall ? 0.2 : 0.13),
    z,
    scaleX: size,
    scaleY: size * 0.85,
    scaleZ: size,
    color: bloomTone,
  });
}

function buildHomeGarden(root: THREE.Group, factory: PrimitiveFactory, index: number): void {
  const home = HOMES[index]!;
  const base = groundAt(home.x, home.z + FACADE_Z);
  const garden = new THREE.Group();
  garden.name = `chapter-garden:${index + 1}`;
  garden.position.set(home.x, base, home.z);
  root.add(garden);

  const style = STYLES[index % STYLES.length]!;
  const palette = FLOWER_PALETTES[index % FLOWER_PALETTES.length]!;
  const ground = (x: number, z: number): number => plotGround(home.x, home.z, base, x, z);
  const leaves: Placement[] = [];
  const blossoms: Placement[] = [];
  const stems: Placement[] = [];
  const bedCenters = [-1.66, 1.66];

  // Soil beds and the garden boundary, one half on either side of the path.
  for (const centerX of bedCenters) {
    const soilY = runGround(home.x, home.z, base, centerX - 0.66, centerX + 0.66, BED_Z);
    const soil = factory.box(1.32, 0.09, 0.3, SOIL_TONE, { roughness: 1 });
    soil.position.set(centerX, soilY + 0.05, BED_Z);
    garden.add(soil);
    buildFenceRun(
      garden,
      factory,
      style,
      centerX - 0.66,
      centerX + 0.66,
      runGround(home.x, home.z, base, centerX - 0.66, centerX + 0.66, FENCE_Z),
    );
  }

  // Flower beds: 4-6 blooms per half, deterministic but individually placed.
  for (const centerX of bedCenters) {
    const count = 4 + ((index + (centerX > 0 ? 1 : 0)) % 3);
    for (let flower = 0; flower < count; flower += 1) {
      const t = (flower + 0.5) / count;
      const localX = centerX - 0.55 + t * 1.1 + (noise(index, flower + 3) - 0.5) * 0.1;
      const localZ = BED_Z + (noise(index, flower * 2 + 11) - 0.5) * 0.14;
      addFlower(
        leaves,
        blossoms,
        stems,
        ground,
        localX,
        localZ,
        palette,
        index * 13 + flower + (centerX > 0 ? 5 : 0),
      );
    }
  }

  // A pair of clipped shrubs anchors the outer corners of the plot.
  for (const side of [-1, 1]) {
    const shrubX = side * 2.18;
    const shrubY = ground(shrubX, 2.16);
    const tone = LEAF_TONES[(index + (side > 0 ? 1 : 0)) % LEAF_TONES.length]!;
    leaves.push({
      x: shrubX,
      y: shrubY + 0.13,
      z: 2.16,
      scaleX: 1.9,
      scaleY: 1.35,
      scaleZ: 1.9,
      color: tone,
    });
    leaves.push({
      x: shrubX,
      y: shrubY + 0.27,
      z: 2.16,
      scaleX: 1.45,
      scaleY: 1.1,
      scaleZ: 1.45,
      color: tone,
    });
  }

  // Wall vines on every third plot, glued flat to the facade.
  if (index % 3 === 2) {
    for (const side of [-1, 1]) {
      for (let step = 0; step < 3; step += 1) {
        leaves.push({
          x: side * 2.28,
          y: 0.62 + step * 0.55,
          z: FACADE_Z + 0.02,
          scaleX: 0.8,
          scaleY: 1.6,
          scaleZ: 0.45,
          color: LEAF_TONES[(index + step) % LEAF_TONES.length]!,
        });
      }
    }
  }

  // Window boxes under the ground-floor windows, plus the upper floor on the
  // taller houses. The y positions mirror `buildHomes`.
  const height = home.x % 2 ? 5.5 : 4.6;
  const windowRows = height > 5 ? [1.55, height - 1.15] : [1.55];
  const planterTone = PLANTER_TONES[index % PLANTER_TONES.length]!;
  for (const rowY of windowRows) {
    for (const windowSide of [-1, 1]) {
      const windowX = windowSide * WINDOW_X;
      const planter = factory.box(0.84, 0.16, 0.21, planterTone, { roughness: 0.9 });
      planter.position.set(windowX, rowY - 0.625, FACADE_Z + 0.105);
      planter.castShadow = true;
      garden.add(planter);
      for (let bloom = 0; bloom < 3; bloom += 1) {
        blossoms.push({
          x: windowX + (bloom - 1) * 0.26,
          y: rowY - 0.5,
          z: FACADE_Z + 0.13,
          scaleX: 0.9,
          scaleY: 0.8,
          scaleZ: 0.9,
          color: palette[(index + bloom + 4) % palette.length]!,
        });
      }
    }
  }

  // Potted plants flank the front path inside the beds.
  for (const side of [-1, 1]) {
    const potX = side * 1.12;
    const potY = ground(potX, BED_Z);
    const pot = factory.cylinder(0.13, 0.1, 0.22, 7, 0x8a5a3e, { roughness: 0.95 });
    pot.position.set(potX, potY + 0.11, BED_Z);
    pot.castShadow = true;
    garden.add(pot);
    blossoms.push({
      x: potX,
      y: potY + 0.27,
      z: BED_Z,
      scaleX: 1.05,
      scaleY: 0.9,
      scaleZ: 1.05,
      color: palette[(index + (side > 0 ? 2 : 1)) % palette.length]!,
    });
  }

  // A hanging basket on the porch wall for a few plots.
  if (index % 3 === 0) {
    const basketX = (index % 2 === 0 ? -1 : 1) * 1.18;
    const bracket = factory.box(0.05, 0.05, 0.26, 0x3d4145, {
      metalness: 0.3,
      roughness: 0.6,
    });
    bracket.position.set(basketX, 2.52, FACADE_Z + 0.12);
    garden.add(bracket);
    const hook = factory.box(0.02, 0.2, 0.02, 0x3d4145, { metalness: 0.3, roughness: 0.6 });
    hook.position.set(basketX, 2.44, FACADE_Z + 0.23);
    garden.add(hook);
    const basket = factory.cone(0.15, 0.18, 7, 0x6b4a2f, { roughness: 0.95 });
    basket.rotation.x = Math.PI;
    basket.position.set(basketX, 2.33, FACADE_Z + 0.23);
    garden.add(basket);
    for (let bloom = 0; bloom < 3; bloom += 1) {
      blossoms.push({
        x: basketX + (bloom - 1) * 0.08,
        y: 2.4 + (bloom % 2) * 0.05,
        z: FACADE_Z + 0.23,
        scaleX: 0.85,
        scaleY: 0.75,
        scaleZ: 0.85,
        color: palette[(index + bloom) % palette.length]!,
      });
    }
  }

  const leafMaterial = factory.standard(0xffffff, { roughness: 0.92, flatShading: true });
  const bloomMaterial = factory.standard(0xffffff, { roughness: 0.78, flatShading: true });
  addInstances(garden, factory.icosahedronGeometry(0.08), leafMaterial, leaves, true);
  addInstances(garden, factory.icosahedronGeometry(0.055), bloomMaterial, blossoms, false);
  addInstances(
    garden,
    factory.boxGeometry(0.02, 0.14, 0.02),
    factory.standard(STEM_TONE, { roughness: 0.95 }),
    stems,
    false,
  );
}

/**
 * Builds the front-garden layer for every `HOMES` plot. Call once after the
 * chapter terraces are installed; the layer is static and needs no updater.
 */
export function buildGardens(scene: THREE.Scene, factory: PrimitiveFactory): void {
  const root = new THREE.Group();
  root.name = 'chapter-gardens';
  scene.add(root);
  for (let index = 0; index < HOMES.length; index += 1) {
    buildHomeGarden(root, factory, index);
  }
}
