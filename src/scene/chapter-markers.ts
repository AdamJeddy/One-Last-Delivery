/**
 * Six chapter destinations as distinct low-poly buildings plus the shared
 * marker furniture (label, beacon, selection ring, raycast target).
 *
 * The scene never reads simulation internals: it maps the immutable
 * `ChapterSnapshot` orders onto store ids and shows waiting / selected /
 * delivering / delivered state. Clicking a marker only reports the intent
 * through `SceneCallbacks.onDestinationSelect`.
 */

import * as THREE from 'three';
import type { ChapterSnapshot } from '../shared/first-lift';
import type { PrimitiveFactory } from './primitives';
import { buildLighthouse } from './markers';
import { createGlowTexture, createLabelTexture } from './textures';
import {
  STORE_LAYOUTS,
  groundAt,
  requireChapterAnchor,
  type StoreKind,
  type StoreLayout,
} from './chapter-layout';
import { damp, type DisposableBag } from './utils';

type MarkerSnapshot = Pick<ChapterSnapshot, 'orders' | 'selected' | 'stage'>;

export interface ChapterMarkerState {
  selectable: boolean;
  selected: boolean;
  delivering: boolean;
  delivered: boolean;
  hovered: boolean;
}

export interface ChapterMarker {
  readonly storeId: string;
  readonly name: string;
  readonly accentHex: string;
  readonly state: ChapterMarkerState;
}

export interface ChapterMarkerLayer {
  readonly markers: readonly ChapterMarker[];
  readonly hitTargets: readonly THREE.Object3D[];
  update(snapshot: MarkerSnapshot, elapsedSeconds: number, deltaSeconds: number): void;
  setHovered(marker: ChapterMarker | null): void;
  markerForObject(object: THREE.Object3D): ChapterMarker | null;
}

interface SmokePuff {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  readonly baseY: number;
  readonly drift: number;
  readonly phase: number;
}

interface BuildingVisual {
  readonly group: THREE.Group;
  /** Height of the roof peak above the building base, used to lift the beacon. */
  readonly roofHeight: number;
  readonly lanternMaterial: THREE.MeshStandardMaterial | null;
  readonly smoke: readonly SmokePuff[];
}

/** Terrain height at a local offset, expressed relative to the marker anchor. */
type GroundSampler = (localX: number, localZ: number) => number;

interface StoreMarkerInternal extends ChapterMarker {
  readonly root: THREE.Group;
  readonly hitMesh: THREE.Mesh;
  readonly head: THREE.Mesh;
  readonly headMaterial: THREE.MeshStandardMaterial;
  readonly headBaseY: number;
  readonly ring: THREE.Mesh;
  readonly ringBaseY: number;
  readonly glow: THREE.Sprite;
  readonly glowMaterial: THREE.SpriteMaterial;
  readonly glowBaseScale: number;
  readonly glowPhase: number;
  readonly label: THREE.Sprite;
  readonly labelMaterial: THREE.SpriteMaterial;
  readonly labelBaseWidth: number;
  readonly labelBaseHeight: number;
  readonly baseRing: THREE.Mesh;
  readonly baseRingMaterial: THREE.MeshBasicMaterial;
  readonly baseRingPhase: number;
  readonly accent: THREE.Color;
  readonly lanternMaterial: THREE.MeshStandardMaterial | null;
  readonly smoke: readonly SmokePuff[];
  scale: number;
  labelOpacity: number;
}

const WHITE = new THREE.Color(0xffffff);
const WARM_WINDOW = 0xffd9a0;

function place<T extends THREE.Object3D>(
  parent: THREE.Object3D,
  object: T,
  x: number,
  y: number,
  z: number,
): T {
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

/**
 * Bespoke quay market hall: timber-framed plaster walls, a slate gable, an
 * iced fish counter under a striped awning, and trestle tables spilling onto
 * the quay. The central delivery corridor is left clear.
 */
function buildFishMarketHall(
  factory: PrimitiveFactory,
  ground: GroundSampler,
): BuildingVisual {
  const group = new THREE.Group();
  const timber = 0x6f5236;
  const slate = 0x3f6670;
  const teal = 0x2f8f8a;

  // Stone footing, plastered hall and exposed corner posts.
  place(group, factory.box(4.9, 0.34, 3.9, 0x9a9384, { roughness: 0.95 }), 0, 0.17, 0);
  place(group, factory.box(4.4, 2.45, 3.3, 0xd8cebb, { roughness: 0.92 }), 0, 1.56, -0.1);
  for (const side of [-1, 1]) {
    place(group, factory.box(0.22, 2.45, 0.22, timber, { roughness: 0.9 }), side * 2.02, 1.56, 1.49);
  }
  place(group, factory.box(4.3, 0.2, 0.26, timber, { roughness: 0.9 }), 0, 2.66, 1.49);

  // Gabled slate roof.
  const roofMaterial = factory.standard(slate, { roughness: 0.85 });
  for (const side of [-1, 1]) {
    const slab = new THREE.Mesh(factory.boxGeometry(5.05, 0.16, 2.0), roofMaterial);
    slab.position.set(0, 3.3, side * 0.85);
    slab.rotation.x = side * 0.55;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
  }
  place(group, factory.box(5.1, 0.16, 0.2, 0x2c4b53, { roughness: 0.8 }), 0, 3.87, 0);

  // Delivery door, warm window and the striped awning above both.
  place(group, factory.box(1.3, 2.15, 0.14, 0x5a4128, { roughness: 0.9 }), 0.4, 1.33, 1.5);
  place(group, factory.box(1.04, 1.88, 0.1, 0x7c5a39, { roughness: 0.9 }), 0.4, 1.27, 1.56);
  place(group, factory.box(0.07, 0.07, 0.06, 0xd8b06a, { metalness: 0.4, roughness: 0.5 }), 0.84, 1.28, 1.62);
  place(group, factory.box(0.6, 0.8, 0.12, WARM_WINDOW, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.2,
  }), 1.55, 1.78, 1.5);
  for (let stripe = 0; stripe < 6; stripe += 1) {
    place(
      group,
      factory.box(0.74, 0.08, 1.15, stripe % 2 === 0 ? teal : 0xf0e2bf, { roughness: 0.85 }),
      -1.85 + stripe * 0.74,
      2.55,
      1.78,
    ).rotation.x = -0.28;
  }

  // Iced fish counter, plus the morning's catch strung under the awning.
  const fishMaterial = factory.standard(0xa9bcc2, { roughness: 0.6, metalness: 0.15 });
  const salmonMaterial = factory.standard(0xd98a6a, { roughness: 0.65 });
  for (const x of [-1.95, -1.55, -1.15]) {
    place(group, factory.cylinder(0.015, 0.015, 0.28, 4, 0xd8c7a2, { roughness: 0.95 }), x, 2.48, 2.05);
    place(group, new THREE.Mesh(factory.sphereGeometry(0.09, 6, 4), fishMaterial), x, 2.24, 2.05).scale.set(0.6, 1.7, 0.7);
  }
  place(group, factory.box(1.4, 0.82, 0.72, 0x8a6844, { roughness: 0.9 }), -1.35, 0.75, 1.9);
  place(group, factory.box(1.52, 0.12, 0.84, 0xd8c7a2, { roughness: 0.85 }), -1.35, 1.22, 1.9);
  place(group, factory.box(1.2, 0.14, 0.56, 0xcfe8ea, { roughness: 0.35 }), -1.35, 1.35, 1.9);
  for (let index = 0; index < 4; index += 1) {
    const fish = new THREE.Mesh(
      factory.sphereGeometry(0.11, 6, 4),
      index === 3 ? salmonMaterial : fishMaterial,
    );
    fish.scale.set(1.7, 0.5, 0.75);
    fish.position.set(-1.9 + index * 0.36, 1.46, 1.9);
    fish.rotation.y = 0.2 - index * 0.12;
    fish.castShadow = true;
    group.add(fish);
  }

  // Iced crates and a barrel of the catch beside the shopfront.
  place(group, factory.box(0.62, 0.4, 0.54, 0x9fc9cf, { roughness: 0.9 }), 1.72, 0.54, 1.82);
  place(group, factory.box(0.56, 0.36, 0.5, 0xa9793f, { roughness: 0.9 }), 1.74, 0.92, 1.78);
  place(group, factory.cylinder(0.28, 0.3, 0.66, 9, 0x7a5433, { roughness: 0.92 }), 2.8, ground(2.8, 1.3) + 0.33, 1.3);

  // Trestle tables settle on the sampled quay height either side of the door.
  for (const side of [-1, 1]) {
    const tableX = side * 3;
    const baseY = ground(tableX, 2.2);
    place(group, factory.box(1.05, 0.08, 0.62, 0xa9764a, { roughness: 0.9 }), tableX, baseY + 0.74, 2.2);
    for (const legX of [-0.38, 0.38]) {
      place(group, factory.cylinder(0.04, 0.05, 0.7, 4, timber, { roughness: 0.9 }), tableX + legX, baseY + 0.35, 2.2);
    }
    place(group, factory.box(0.46, 0.26, 0.42, 0x9fc9cf, { roughness: 0.9 }), tableX - 0.24, baseY + 0.91, 2.2);
    place(group, factory.box(0.4, 0.24, 0.38, 0xa9793f, { roughness: 0.9 }), tableX + 0.26, baseY + 0.9, 2.2);
  }

  return { group, roofHeight: 4.2, lanternMaterial: null, smoke: [] };
}

function buildChandlery(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const timber = 0x8a7660;
  const slate = 0x496b78;

  place(group, factory.box(4.8, 0.4, 3.8, 0x8f887c, { roughness: 0.95 }), 0, 0.2, 0);
  place(group, factory.box(4.3, 2.7, 3.3, timber, { roughness: 0.92 }), 0, 1.75, 0);

  // Gable roof made of two sloped slabs with a ridge beam.
  for (const side of [-1, 1]) {
    const slab = new THREE.Mesh(factory.boxGeometry(4.85, 0.16, 2.15), factory.standard(slate, { roughness: 0.85 }));
    slab.position.set(0, 3.45, side * 0.86);
    slab.rotation.x = side * 0.62;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
  }
  place(group, factory.box(4.9, 0.16, 0.2, 0x39515c, { roughness: 0.8 }), 0, 4.06, 0);
  place(group, factory.box(4.35, 0.2, 0.22, 0x5e4a35, { roughness: 0.9 }), 0, 3.1, 1.7);

  // Double doors, warm office window, hanging sign.
  place(group, factory.box(0.24, 2.0, 0.16, 0x4d3c2c, { roughness: 0.9 }), 0.86, 1.32, 1.68);
  place(group, factory.box(1.24, 1.86, 0.14, 0x6b4a2f, { roughness: 0.9 }), 0.86, 1.24, 1.74);
  const windowMaterial = factory.standard(WARM_WINDOW, {
    roughness: 0.4,
    emissive: 0xffb45c,
    emissiveIntensity: 1.1,
  });
  place(group, new THREE.Mesh(factory.boxGeometry(1.0, 0.85, 0.16), windowMaterial), -1.1, 1.9, 1.7);

  const sign = place(group, factory.box(1.45, 0.46, 0.1, 0x5e4a35, { roughness: 0.9 }), -1.05, 2.5, 1.82);
  sign.rotation.z = 0.02;
  place(group, factory.box(1.15, 0.3, 0.12, 0x6fb6e8, {
    roughness: 0.6,
    emissive: 0x6fb6e8,
    emissiveIntensity: 0.35,
  }), -1.05, 2.5, 1.88);

  // Pulley beam with a hanging crate of rope coils.
  place(group, factory.box(0.16, 0.16, 1.5, 0x5e4a35, { roughness: 0.9 }), -1.9, 3.0, 1.8);
  place(group, factory.cylinder(0.025, 0.025, 0.9, 4, 0x4a4036, { roughness: 0.8 }), -1.9, 2.55, 2.42);
  const crate = place(group, factory.box(0.6, 0.48, 0.52, 0xa9793f, { roughness: 0.92 }), -1.9, 1.9, 2.42);
  crate.rotation.y = 0.3;
  const ropeMaterial = factory.standard(0xd8c7a2, { roughness: 0.95 });
  for (let coil = 0; coil < 2; coil += 1) {
    const rope = new THREE.Mesh(factory.torusGeometry(0.26, 0.07), ropeMaterial);
    rope.rotation.x = -Math.PI / 2;
    rope.position.set(-1.9, 2.16 + coil * 0.09, 2.42);
    group.add(rope);
  }

  // Barrels and crates beside the door.
  const barrel = place(group, factory.cylinder(0.34, 0.36, 0.72, 9, 0x7a5433, { roughness: 0.92 }), -2.0, 0.76, 1.35);
  barrel.rotation.y = 0.4;
  place(group, factory.box(0.62, 0.5, 0.56, 0x9fc9cf, { roughness: 0.85 }), 1.9, 0.65, 1.5);
  place(group, factory.box(0.5, 0.4, 0.48, 0xa9b8a2, { roughness: 0.88 }), 2.35, 1.12, 1.42);

  // A salvage anchor propped against the shopfront corner.
  const anchor = new THREE.Group();
  anchor.position.set(-2.15, ground(-2.15, 2.1) + 0.1, 2.1);
  anchor.rotation.set(0.08, 0.5, 0.34);
  group.add(anchor);
  const ironMaterial = factory.standard(0x59626a, { roughness: 0.6, metalness: 0.35 });
  const anchorShaft = new THREE.Mesh(factory.cylinderGeometry(0.05, 0.06, 1.3, 6), ironMaterial);
  anchorShaft.position.y = 0.65;
  anchorShaft.castShadow = true;
  anchor.add(anchorShaft);
  const anchorStock = new THREE.Mesh(factory.boxGeometry(0.78, 0.07, 0.07), ironMaterial);
  anchorStock.position.y = 1;
  anchorStock.castShadow = true;
  anchor.add(anchorStock);
  for (const side of [-1, 1]) {
    const anchorArm = new THREE.Mesh(factory.boxGeometry(0.07, 0.5, 0.07), ironMaterial);
    anchorArm.position.set(side * 0.22, 0.12, 0);
    anchorArm.rotation.z = side * 0.55;
    anchor.add(anchorArm);
  }

  return { group, roofHeight: 4.25, lanternMaterial: null, smoke: [] };
}

function buildBakery(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const cream = 0xead2a4;
  const rose = 0x9a4b3a;

  place(group, factory.box(3.7, 0.35, 3.3, 0x8f887c, { roughness: 0.95 }), 0, 0.17, 0);
  place(group, factory.box(3.4, 2.85, 3.0, cream, { roughness: 0.93 }), 0, 1.78, 0);

  for (const side of [-1, 1]) {
    const slab = new THREE.Mesh(factory.boxGeometry(3.75, 0.16, 2.0), factory.standard(rose, { roughness: 0.85 }));
    slab.position.set(0, 3.8, side * 0.79);
    slab.rotation.x = side * 0.78;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
  }
  place(group, factory.box(3.8, 0.16, 0.2, 0x7c3a2d, { roughness: 0.82 }), 0, 4.32, 0);

  // Crooked brick chimney with drifting smoke puffs.
  place(group, factory.cylinder(0.26, 0.32, 1.5, 8, 0x8a5a45, { roughness: 0.95 }), 1.05, 4.65, -0.7);
  place(group, factory.box(0.52, 0.18, 0.52, 0x6e4536, { roughness: 0.9 }), 1.05, 5.44, -0.7);

  const smoke: SmokePuff[] = [];
  const smokeGeometry = factory.sphereGeometry(0.16, 6, 4);
  for (let index = 0; index < 5; index += 1) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xf4ecdf,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(smokeGeometry, material);
    mesh.position.set(1.05, 5.6, -0.7);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    smoke.push({
      mesh,
      material,
      baseY: 5.6,
      drift: 0.22 + index * 0.04,
      phase: index * 1.27,
    });
  }

  // Shopfront: door, bow window, striped awning and a bread board.
  place(group, factory.box(1.05, 1.95, 0.14, 0x6b4a2f, { roughness: 0.9 }), 0.55, 1.32, 1.53);
  const glassMaterial = factory.standard(WARM_WINDOW, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.3,
  });
  place(group, new THREE.Mesh(factory.boxGeometry(1.15, 1.0, 0.16), glassMaterial), -0.9, 1.85, 1.53);
  place(group, factory.box(1.35, 0.12, 1.2, 0x6b4a2f, { roughness: 0.9 }), -0.9, 1.28, 1.62);

  for (let stripe = 0; stripe < 5; stripe += 1) {
    place(
      group,
      factory.box(0.72, 0.08, 1.15, stripe % 2 === 0 ? rose : 0xf0e2bf, { roughness: 0.85 }),
      -1.5 + stripe * 0.75,
      2.62,
      1.7,
    ).rotation.x = -0.24;
  }
  place(group, factory.box(1.5, 0.44, 0.1, 0x6b4a2f, { roughness: 0.9 }), 1.15, 2.55, 1.62);
  const breadBoard = place(group, factory.box(1.3, 0.34, 0.12, 0xe8d3a3, { roughness: 0.9 }), 1.15, 2.55, 1.68);
  breadBoard.rotation.z = -0.03;

  // Loaves in the display board.
  const loafMaterial = factory.standard(0xc98a4b, { roughness: 0.9 });
  for (const offset of [-0.34, 0, 0.34]) {
    const loaf = new THREE.Mesh(factory.sphereGeometry(0.13, 7, 5), loafMaterial);
    loaf.scale.set(1.5, 0.8, 1);
    loaf.position.set(1.15 + offset, 2.56, 1.76);
    group.add(loaf);
  }

  place(group, factory.box(1.4, 0.1, 0.9, 0x7c3a2d, { roughness: 0.9 }), 0.55, 0.42, 1.9);

  // Sidewalk bread tray and flour sacks flanking the delivery approach.
  const trayGround = ground(-1.35, 1.9);
  place(group, factory.box(0.8, 0.34, 0.5, 0x9a7448, { roughness: 0.9 }), -1.35, trayGround + 0.2, 1.9);
  for (const [x, angle] of [[-1.5, 0.25], [-1.35, 0.45], [-1.2, 0.65]] as const) {
    place(group, factory.cylinder(0.05, 0.05, 0.56, 6, 0xc98a4b, { roughness: 0.9 }), x, trayGround + 0.41, 1.9)
      .rotation.set(Math.PI / 2, angle, 0);
  }
  for (const [x, z, lean] of [[1.68, 1.85, 0.16], [1.88, 1.9, -0.22]] as const) {
    place(group, factory.cylinder(0.16, 0.22, 0.5, 7, 0xe8dec8, { roughness: 0.95 }), x, ground(x, z) + 0.25, z).rotation.z = lean;
  }

  return { group, roofHeight: 4.5, lanternMaterial: null, smoke };
}

function buildGeneralStore(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const plaster = 0xcbb083;
  const roofColor = 0x5e6b52;

  place(group, factory.box(4.4, 0.32, 3.6, 0x8f887c, { roughness: 0.95 }), 0, 0.16, 0);
  place(group, factory.box(4.0, 2.6, 3.15, plaster, { roughness: 0.93 }), 0, 1.6, 0);
  place(group, factory.box(4.2, 0.28, 3.35, roofColor, { roughness: 0.85 }), 0, 3.0, 0);
  place(group, factory.box(4.3, 0.16, 0.18, 0x44503c, { roughness: 0.8 }), 0, 3.2, 1.62);

  // Deep porch over the shopfront with two timber posts.
  place(group, factory.box(4.3, 0.14, 1.5, 0x6b4a2f, { roughness: 0.9 }), 0, 2.55, 2.05).rotation.x = -0.16;
  for (const side of [-1, 1]) {
    place(group, factory.cylinder(0.1, 0.12, 2.5, 6, 0x6b4a2f, { roughness: 0.9 }), side * 1.75, 1.32, 2.62);
  }

  // Green-and-cream striped awning.
  for (let stripe = 0; stripe < 6; stripe += 1) {
    place(
      group,
      factory.box(0.68, 0.07, 1.15, stripe % 2 === 0 ? 0x4b8c6d : 0xf0e2bf, { roughness: 0.85 }),
      -1.7 + stripe * 0.68,
      2.72,
      2.05,
    ).rotation.x = -0.3;
  }

  place(group, factory.box(1.1, 1.9, 0.14, 0x4d3c2c, { roughness: 0.9 }), 0.55, 1.25, 1.58);
  const glassMaterial = factory.standard(WARM_WINDOW, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.15,
  });
  place(group, new THREE.Mesh(factory.boxGeometry(1.5, 1.0, 0.16), glassMaterial), -0.9, 1.8, 1.58);

  const sign = place(group, factory.box(1.6, 0.42, 0.1, 0x5e4a35, { roughness: 0.9 }), -0.15, 2.28, 2.9);
  sign.rotation.z = 0.02;
  place(group, factory.box(1.3, 0.24, 0.12, 0x8fd17a, {
    roughness: 0.6,
    emissive: 0x8fd17a,
    emissiveIntensity: 0.3,
  }), -0.15, 2.28, 2.96);

  // Produce crates and a barrel out on the pavement.
  const crateColors = [0x9fc9cf, 0xa9793f, 0xb08a5c];
  for (let index = 0; index < 3; index += 1) {
    place(group, factory.box(0.66, 0.4, 0.54, crateColors[index]!, { roughness: 0.9 }), -1.85, 0.46 + index * 0.4, 2.35);
  }
  place(group, factory.cylinder(0.32, 0.34, 0.68, 9, 0x7a5433, { roughness: 0.92 }), 1.75, 0.72, 2.3);
  const appleMaterial = factory.standard(0xc75b45, { roughness: 0.8 });
  for (const offset of [-0.18, 0.18]) {
    const apple = new THREE.Mesh(factory.sphereGeometry(0.1, 6, 4), appleMaterial);
    apple.position.set(1.75 + offset, 1.11, 2.3);
    group.add(apple);
  }

  // Tiered produce stand tucked between the porch post and the delivery door.
  const standX = -1;
  const standGround = ground(standX, 2.55);
  place(group, factory.box(1.2, 0.1, 0.72, 0x9a7448, { roughness: 0.9 }), standX, standGround + 0.78, 2.55);
  for (const legX of [-0.46, 0.46]) {
    place(group, factory.box(0.08, 0.76, 0.08, 0x6b4a2f, { roughness: 0.9 }), standX + legX, standGround + 0.38, 2.55);
  }
  for (let tray = 0; tray < 3; tray += 1) {
    const trayX = standX - 0.38 + tray * 0.38;
    place(group, factory.box(0.36, 0.16, 0.62, 0x8a6844, { roughness: 0.9 }), trayX, standGround + 0.9, 2.55);
    const produceMaterial = factory.standard([0xc75b45, 0x7fa84f, 0xb08a5c][tray]!, { roughness: 0.8 });
    for (let piece = 0; piece < 4; piece += 1) {
      const produce = new THREE.Mesh(factory.sphereGeometry(0.085, 6, 4), produceMaterial);
      produce.position.set(trayX - 0.08 + (piece % 2) * 0.16, standGround + 1.06, 2.44 + Math.floor(piece / 2) * 0.2);
      group.add(produce);
    }
  }
  const porchLamp = factory.standard(0xffd9a0, {
    roughness: 0.4,
    emissive: 0xffb45c,
    emissiveIntensity: 1.25,
  });
  place(group, factory.cylinder(0.015, 0.015, 0.34, 4, 0x4a4036, { roughness: 0.8 }), -1.3, 2.42, 2.2);
  place(group, new THREE.Mesh(factory.boxGeometry(0.17, 0.2, 0.17), porchLamp), -1.3, 2.22, 2.2);

  return { group, roofHeight: 3.45, lanternMaterial: null, smoke: [] };
}

function buildPostOffice(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const stone = 0xd9d2c2;

  place(group, factory.box(4.2, 0.4, 3.7, 0x8f887c, { roughness: 0.95 }), 0, 0.2, 0);
  place(group, factory.box(3.7, 3.0, 3.15, stone, { roughness: 0.92 }), 0, 1.9, 0);
  place(group, factory.box(3.95, 0.2, 3.35, 0xb9b1a0, { roughness: 0.9 }), 0, 3.5, 0);

  // Shallow pyramid roof.
  const roof = new THREE.Mesh(factory.coneGeometry(2.85, 1.15, 4), factory.standard(0x54606b, { roughness: 0.82 }));
  roof.rotation.y = Math.PI / 4;
  roof.position.set(0, 4.1, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);
  place(group, factory.cylinder(0.07, 0.07, 0.9, 4, 0x3d4145, { metalness: 0.3, roughness: 0.6 }), 0, 4.9, 0);

  // Three steps up to the portico.
  for (let step = 0; step < 3; step += 1) {
    place(group, factory.box(3.0 - step * 0.3, 0.16, 0.4, 0xb4ada0, { roughness: 0.94 }), 0, 0.08 + step * 0.16, 2.65 - step * 0.3);
  }
  for (const side of [-1, 1]) {
    place(group, factory.cylinder(0.14, 0.16, 2.2, 8, 0xe6dfd0, { roughness: 0.85 }), side * 0.95, 1.68, 2.05);
  }
  place(group, factory.box(2.5, 0.36, 0.36, 0xcfc7b6, { roughness: 0.88 }), 0, 2.95, 2.05);
  place(group, factory.box(1.2, 1.95, 0.16, 0x4d3c2c, { roughness: 0.9 }), 0, 1.33, 1.58);

  // Clock face and hands above the door.
  const faceMaterial = factory.basic(0xf6efdc, { toneMapped: false });
  const face = new THREE.Mesh(factory.circleGeometry(0.55, 22), faceMaterial);
  face.position.set(0, 2.62, 1.6);
  group.add(face);
  const rim = new THREE.Mesh(factory.torusGeometry(0.57, 0.06), factory.standard(0x3d4145, { metalness: 0.3, roughness: 0.6 }));
  rim.position.set(0, 2.62, 1.63);
  group.add(rim);
  const handMaterial = factory.basic(0x2c3436, { toneMapped: false });
  const hourHand = new THREE.Mesh(factory.boxGeometry(0.06, 0.3, 0.03), handMaterial);
  hourHand.position.set(0, 2.74, 1.65);
  group.add(hourHand);
  const minuteHand = new THREE.Mesh(factory.boxGeometry(0.05, 0.42, 0.03), handMaterial);
  minuteHand.position.set(0.06, 2.63, 1.66);
  minuteHand.rotation.z = -0.9;
  group.add(minuteHand);

  // Red pillar box beside the steps.
  place(group, factory.box(0.55, 0.85, 0.5, 0xb33a2c, { roughness: 0.75 }), 1.9, 0.6, 2.2);
  place(group, factory.cylinder(0.28, 0.28, 0.18, 10, 0xa83226, { roughness: 0.7 }), 1.9, 1.1, 2.2);
  place(group, factory.box(0.4, 0.07, 0.02, 0x2c1a16, { roughness: 0.6 }), 1.9, 0.92, 2.46);

  // Flagpole with a small pennant.
  place(group, factory.cylinder(0.05, 0.05, 2.4, 6, 0x4a4036, { roughness: 0.6 }), -2.15, 2.1, 1.6);
  place(group, factory.box(0.7, 0.34, 0.03, 0xe8705f, { roughness: 0.7 }), -1.8, 3.05, 1.6);

  // Mail sacks waiting beside the steps.
  const parcelMaterial = factory.standard(0xd8c7a2, { roughness: 0.95 });
  for (const [x, z, scale] of [[-2.35, 2.35, 1], [-2.75, 2, 0.8]] as const) {
    const sack = new THREE.Mesh(factory.sphereGeometry(0.26, 7, 5), parcelMaterial);
    sack.scale.set(scale, scale * 1.15, scale);
    sack.position.set(x, ground(x, z) + 0.26 * scale * 1.15, z);
    sack.castShadow = true;
    group.add(sack);
  }
  return { group, roofHeight: 4.6, lanternMaterial: null, smoke: [] };
}

function buildStoreKind(
  factory: PrimitiveFactory,
  layout: StoreLayout,
  ground: GroundSampler,
): BuildingVisual {
  switch (layout.kind) {
    case 'fish-market':
      return buildFishMarketHall(factory, ground);
    case 'chandlery':
      return buildChandlery(factory, ground);
    case 'bakery':
      return buildBakery(factory, ground);
    case 'general-store':
      return buildGeneralStore(factory, ground);
    case 'post-office':
      return buildPostOffice(factory, ground);
    case 'lighthouse': {
      const built = buildLighthouse(factory);
      return {
        group: built.structure,
        roofHeight: 7.05,
        lanternMaterial: built.lanternMaterial,
        smoke: [],
      };
    }
  }
}

/** Small rotation per store kind so the six buildings do not read as clones. */
const STORE_ROTATION: Record<StoreKind, number> = {
  'fish-market': 0.12,
  chandlery: 0.24,
  bakery: -0.14,
  'general-store': 0.08,
  'post-office': -0.05,
  lighthouse: -0.35,
};

export function deliveryDoor(id: string): { x: number; z: number } {
  const layout = STORE_LAYOUTS.find((store) => store.id === id);
  if (!layout) throw new Error(`Unknown delivery door: ${id}`);
  const { x, z } = requireChapterAnchor(id).position;
  const { x: doorX, z: doorZ } = layout.doorOffset;
  const rotation = STORE_ROTATION[layout.kind];
  return {
    x: x + doorX * Math.cos(rotation) + doorZ * Math.sin(rotation),
    z: z - doorX * Math.sin(rotation) + doorZ * Math.cos(rotation),
  };
}

function createStoreMarker(
  factory: PrimitiveFactory,
  bag: DisposableBag,
  layout: StoreLayout,
  index: number,
  glowTexture: THREE.Texture,
  anisotropy: number,
): StoreMarkerInternal {
  const anchor = requireChapterAnchor(layout.id);
  const x = anchor.position.x;
  const z = anchor.position.z;
  const groundY = groundAt(x, z);

  const root = new THREE.Group();
  root.name = `chapter-marker:${layout.id}`;
  root.position.set(x, groundY, z);
  const rotationY = STORE_ROTATION[layout.kind];
  root.rotation.y = rotationY;

  // Local terrain sampler: pavement props follow the real terraced slope
  // instead of hovering at the building's anchor height.
  const ground: GroundSampler = (localX, localZ) => {
    const worldX = x + localX * Math.cos(rotationY) + localZ * Math.sin(rotationY);
    const worldZ = z - localX * Math.sin(rotationY) + localZ * Math.cos(rotationY);
    return groundAt(worldX, worldZ) - groundY;
  };

  const building = buildStoreKind(factory, layout, ground);
  root.add(building.group);

  // Door apron + parcel drop ring, placed on the real ground height at the door.
  const doorX = layout.doorOffset.x;
  const doorZ = layout.doorOffset.z;
  const door = deliveryDoor(layout.id);
  const doorGround = groundAt(door.x, door.z);
  const apron = new THREE.Mesh(
    factory.boxGeometry(1.8, 0.14, 1.3),
    factory.standard(0x234c51, { roughness: 0.95 }),
  );
  apron.position.set(doorX, doorGround - groundY + 0.06, doorZ);
  apron.castShadow = false;
  apron.receiveShadow = true;
  if (layout.id === 'fish-market') apron.position.y += .3;
  root.add(apron);
  if (layout.id === 'lighthouse') {
    const locker = factory.box(1.12, 1.25, .65, 0x23515a);
    locker.position.set(0, apron.position.y + .6, doorZ - 1);
    const slot = factory.box(.78, .13, .06, 0xf4c36e);
    slot.position.set(0, .25, .34);
    locker.add(slot);
    root.add(locker);
  }
  for (const side of [-1, 1]) {
    const stripe = factory.box(.09, .015, 1.25, 0xffc05c);
    stripe.position.set(doorX + side * .79, apron.position.y + .078, doorZ);
    root.add(stripe);
  }

  const doorGlowMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: layout.accent,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const doorRing = new THREE.Mesh(factory.torusGeometry(0.52, 0.06), doorGlowMaterial);
  doorRing.rotation.x = -Math.PI / 2;
  doorRing.position.set(doorX, apron.position.y + .09, doorZ);
  root.add(doorRing);

  // Floating marker furniture above the roof.
  const beaconBaseY = building.roofHeight + 0.55;
  const beacon = new THREE.Group();
  beacon.position.y = beaconBaseY;
  root.add(beacon);

  const pole = factory.cylinder(0.06, 0.09, 1.45, 6, 0xe8ddc8, {
    roughness: 0.5,
    metalness: 0.2,
  });
  pole.position.y = 0.72;
  beacon.add(pole);

  const accentColor = new THREE.Color(layout.accent);
  const headMaterial = bag.add(
    factory
      .standard(layout.accent, {
        roughness: 0.35,
        metalness: 0.15,
        emissive: layout.accent,
        emissiveIntensity: 1.0,
      })
      .clone(),
  );
  const headGeometry =
    layout.kind === 'lighthouse'
      ? factory.sphereGeometry(0.52, 14, 10)
      : factory.octahedronGeometry(0.56);
  const head = new THREE.Mesh(headGeometry, headMaterial);
  head.position.y = 1.58;
  head.castShadow = true;
  beacon.add(head);

  const ringMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: layout.accent,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const ring = new THREE.Mesh(factory.torusGeometry(0.95, 0.065), ringMaterial);
  ring.position.y = 1.58;
  ring.castShadow = false;
  beacon.add(ring);

  const glowMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: layout.accent,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const glow = new THREE.Sprite(glowMaterial);
  glow.position.y = 1.58;
  glow.scale.set(4.0, 4.0, 1);
  beacon.add(glow);

  const label = createLabelTexture(layout.name, layout.accentHex, layout.labelKicker, anisotropy);
  bag.add(label.texture);
  const labelMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: label.texture,
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const labelSprite = new THREE.Sprite(labelMaterial);
  const labelHeight = 2.75;
  const labelWidth = labelHeight * label.aspect;
  labelSprite.scale.set(labelWidth, labelHeight, 1);
  labelSprite.position.y = beaconBaseY + 3.6;
  root.add(labelSprite);

  const baseRingMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: layout.accent,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const baseRing = new THREE.Mesh(factory.torusGeometry(2.55, 0.1), baseRingMaterial);
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.y = 0.16;
  baseRing.castShadow = false;
  root.add(baseRing);

  // Generous invisible pick target spanning the building and its label.
  const hitMaterial = bag.add(new THREE.MeshBasicMaterial({ visible: false }));
  const hitHeight = beaconBaseY + 4.6;
  const hitMesh = new THREE.Mesh(factory.cylinderGeometry(2.7, 2.7, hitHeight, 8), hitMaterial);
  hitMesh.position.y = hitHeight / 2;
  hitMesh.castShadow = false;
  hitMesh.receiveShadow = false;
  root.add(hitMesh);

  return {
    storeId: layout.id,
    name: layout.name,
    accentHex: layout.accentHex,
    accent: accentColor,
    state: { selectable: false, selected: false, delivering: false, delivered: false, hovered: false },
    root,
    hitMesh,
    head,
    headMaterial,
    headBaseY: 1.58,
    ring,
    ringBaseY: 1.58,
    glow,
    glowMaterial,
    glowBaseScale: 4.0,
    glowPhase: index * 1.7,
    label: labelSprite,
    labelMaterial,
    labelBaseWidth: labelWidth,
    labelBaseHeight: labelHeight,
    baseRing,
    baseRingMaterial,
    baseRingPhase: index * 1.1,
    lanternMaterial: building.lanternMaterial,
    smoke: building.smoke,
    scale: 1,
    labelOpacity: 1,
  };
}

/** Maps orders onto the six markers; unknown store ids are ignored defensively. */
function applyOrderState(marker: StoreMarkerInternal, snapshot: MarkerSnapshot): void {
  const orders = snapshot.orders ?? [];
  const selectedIds = new Set(snapshot.selected ?? []);
  let waiting = 0;
  let selected = 0;
  let delivered = 0;
  let delivering = false;
  let total = 0;
  for (const order of orders) {
    if (order.stopId !== marker.storeId) continue;
    total += 1;
    if (order.status === 'waiting') waiting += 1;
    if (order.status === 'selected' || selectedIds.has(order.id)) selected += 1;
    if (order.status === 'delivered') delivered += 1;
    if (order.status === 'in-transit' || order.status === 'at-landing') delivering = true;
  }

  marker.state.selectable =
    snapshot.stage !== 'complete' && !delivering && (waiting > 0 || selected > 0);
  marker.state.selected = selected > 0;
  marker.state.delivering = delivering;
  marker.state.delivered = total > 0 && delivered === total;
}

function animateMarker(
  marker: StoreMarkerInternal,
  elapsedSeconds: number,
  deltaSeconds: number,
  showNameplate: boolean,
): void {
  const { state } = marker;
  const active = state.selected || state.delivering;
  const hovered = state.hovered;
  const selectable = state.selectable;
  const quiet = state.delivered && !active;

  const targetScale = active ? 1.13 : hovered ? 1.06 : 1;
  marker.scale = damp(marker.scale, targetScale, 10, deltaSeconds);
  marker.head.scale.setScalar(marker.scale);
  marker.ring.scale.setScalar(marker.scale * (active ? 1.15 : 1));

  const bob = active ? Math.sin(elapsedSeconds * 2.8 + marker.glowPhase) * 0.1 : 0;
  marker.head.position.y = marker.headBaseY + bob;
  marker.ring.position.y = marker.ringBaseY + bob * 0.7;
  marker.glow.position.y = marker.ringBaseY + bob * 0.6;
  marker.ring.rotation.y += deltaSeconds * (active ? 3.2 : hovered ? 1.8 : 0.55);

  const targetEmissive = quiet ? 0.2 : !selectable && !active ? 0.45 : active ? 2.4 : hovered ? 1.7 : 1.1;
  marker.headMaterial.emissiveIntensity = damp(
    marker.headMaterial.emissiveIntensity,
    targetEmissive,
    9,
    deltaSeconds,
  );

  const targetGlow = quiet ? 0.08 : active ? 0.8 : hovered ? 0.55 : selectable ? 0.34 : 0.18;
  marker.glowMaterial.opacity = damp(marker.glowMaterial.opacity, targetGlow, 9, deltaSeconds);
  const pulse = 1 + Math.sin(elapsedSeconds * 2.4 + marker.glowPhase) * (active ? 0.15 : 0.05);
  const glowScale = marker.glowBaseScale * marker.scale * pulse;
  marker.glow.scale.set(glowScale, glowScale, 1);

  const showLabel = showNameplate && (selectable || active || hovered);
  const targetLabelOpacity = showLabel ? 1 : 0;
  marker.label.visible = showNameplate && (showLabel || marker.labelOpacity > 0.02);
  marker.labelOpacity = damp(marker.labelOpacity, targetLabelOpacity, 8, deltaSeconds);
  marker.labelMaterial.opacity = marker.labelOpacity;
  marker.labelMaterial.color.copy(active ? marker.accent : WHITE);
  const hoverBoost = hovered && selectable ? 1.05 : 1;
  marker.label.scale.set(
    marker.labelBaseWidth * hoverBoost,
    marker.labelBaseHeight * hoverBoost,
    1,
  );

  const targetBaseRing = quiet ? 0.05 : active ? 0.85 : hovered ? 0.5 : selectable ? 0.24 : 0.1;
  marker.baseRingMaterial.opacity = damp(
    marker.baseRingMaterial.opacity,
    targetBaseRing,
    8,
    deltaSeconds,
  );
  const basePulse = active ? 1 + Math.sin(elapsedSeconds * 3.4 + marker.baseRingPhase) * 0.05 : 1;
  marker.baseRing.scale.setScalar(basePulse);

  if (marker.lanternMaterial !== null) {
    marker.lanternMaterial.emissiveIntensity = 1.6 + Math.sin(elapsedSeconds * 2.1) * 0.35;
  }

  for (const puff of marker.smoke) {
    const life = ((elapsedSeconds * puff.drift + puff.phase) % 2.4) / 2.4;
    puff.mesh.position.y = puff.baseY + life * 1.9;
    puff.mesh.position.x = 1.05 + Math.sin(life * 6 + puff.phase) * 0.16;
    puff.mesh.position.z = -0.7 + Math.cos(life * 5 + puff.phase) * 0.14;
    const size = 0.5 + life * 1.5;
    puff.mesh.scale.setScalar(size);
    puff.material.opacity = 0.22 * (1 - life) * (1 - life);
  }
}

export function buildChapterMarkers(
  scene: THREE.Scene,
  bag: DisposableBag,
  factory: PrimitiveFactory,
  anisotropy: number,
  stops?: ReadonlySet<string>,
): ChapterMarkerLayer {
  const glowTexture = bag.add(createGlowTexture());
  const markers: StoreMarkerInternal[] = [];
  const markerByObject = new Map<THREE.Object3D, StoreMarkerInternal>();

  for (let index = 0; index < STORE_LAYOUTS.length; index += 1) {
    const layout = STORE_LAYOUTS[index];
    if (stops && !stops.has(layout.id)) continue;
    const marker = createStoreMarker(factory, bag, layout, index, glowTexture, anisotropy);
    for (const puff of marker.smoke) bag.add(puff.material);
    markers.push(marker);
    scene.add(marker.root);
    markerByObject.set(marker.label, marker);
    markerByObject.set(marker.hitMesh, marker);
  }

  const hitTargets: THREE.Object3D[] = [];
  for (const marker of markers) {
    hitTargets.push(marker.label, marker.hitMesh);
  }

  return {
    markers,
    hitTargets,

    update(snapshot: MarkerSnapshot, elapsedSeconds: number, deltaSeconds: number): void {
      for (const marker of markers) {
        applyOrderState(marker, snapshot);
        animateMarker(marker, elapsedSeconds, deltaSeconds, !stops);
      }
    },

    setHovered(marker: ChapterMarker | null): void {
      for (const internal of markers) {
        internal.state.hovered = marker !== null && internal === marker;
      }
    },

    markerForObject(object: THREE.Object3D): ChapterMarker | null {
      return markerByObject.get(object) ?? null;
    },
  };
}
