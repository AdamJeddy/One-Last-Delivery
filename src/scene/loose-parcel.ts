/**
 * One Last Delivery — loose parcel stack presentation.
 *
 * Whenever a load is dropped in the world, the parcel chapter leaves a small,
 * tidy pile of parcels behind. This module builds the reusable presentation for
 * one such pile: a timber pallet that follows the local hill slope, a soft
 * contact shadow, up to six individually styled parcel bodies with tape, paper
 * labels and a floating shipping-address label.
 *
 * The whole layer is created once and driven by one imperative updater:
 *
 *   const showLooseParcel = buildLooseParcel(scene, factory);
 *   // once per frame (or only when the loose load changes):
 *   showLooseParcel(x, z, count, kind, address);
 *
 *   x, z      world position of the stack centre. The pile is grounded with
 *             `terrainHeight` and the pallet is tilted onto the local slope so
 *             nothing floats above the hillside.
 *   count     number of loose parcels. 0 hides the entire stack (pallet, label
 *             and shadow); the render is capped at six parcels so a large load
 *             still reads as one neat, small pile.
 *   kind      parcel type name (`Standard`, `Express`, `Fragile`, `Golden`,
 *             `Heavy`, `Mystery`, `Oversized`, `Last parcel`). Each type has its
 *             own palette, material feel and proportions; unknown names fall
 *             back to the standard parcel.
 *   address   shipping label text. An empty address hides only the label, so a
 *             pile can still be shown before its address is known.
 *
 * Caching and allocation rules
 *   Geometries, materials, the pallet, the shadow and the parcel pool are built
 *   exactly once. Shipping labels are generated with the shared
 *   `createLabelTexture` helper and cached per address + kind in a small bounded
 *   FIFO (evicted canvases are disposed). The updater only mutates transforms
 *   and material pointers, so a steady calling pattern allocates nothing at all
 *   and produces no per-frame garbage. Parcel dimensions are varied
 *   deterministically from an address + kind seed, which keeps the pile
 *   silhouette identical from frame to frame without `Math.random()`.
 *
 * Integration: build after the terrain/terraces exist (the pallet and parcels
 * sample `terrainHeight`) and call the returned updater with the current loose
 * load. The layer is presentation only: it has no clock and never reads
 * simulation state, so the same arguments always render the same frame.
 */

import * as THREE from 'three';
import type { PrimitiveFactory, StandardMaterialOptions } from './primitives';
import { terrainHeight } from './terrain';
import { createBlobShadowTexture, createLabelTexture } from './textures';

/** Imperative updater returned by `buildLooseParcel`. */
export type LooseParcelUpdater = (
  x: number,
  z: number,
  count: number,
  kind: string,
  address: string,
  retro?: boolean,
) => void;

interface KindStyle {
  readonly name: string;
  /** Body colour before per-slot tone variation. */
  readonly body: number;
  readonly tape: number;
  readonly stamp: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly emissive?: number;
  readonly emissiveIntensity?: number;
  /** Short kicker line under the address on the floating label. */
  readonly kicker: string;
}

interface KindVisual {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** Three body tones so neighbouring parcels do not look identical. */
  readonly bodies: readonly THREE.MeshStandardMaterial[];
  readonly tape: THREE.MeshStandardMaterial;
  readonly stamp: THREE.MeshStandardMaterial;
  readonly labelAccent: string;
  readonly labelKicker: string;
}

interface StackParcel {
  readonly group: THREE.Group;
  readonly body: THREE.Mesh;
  readonly strapA: THREE.Mesh;
  readonly strapB: THREE.Mesh;
  readonly stamp: THREE.Mesh;
}

interface LabelEntry {
  readonly texture: THREE.CanvasTexture;
  readonly material: THREE.SpriteMaterial;
  readonly aspect: number;
}

/**
 * Parcel body proportions per type. Widths stay inside the pallet so the pile
 * never outgrows a single small pallet; `Oversized` is wide and flat, `Heavy`
 * is tall and dense, `Golden` is a small valuable box.
 */
const KIND_STYLES: readonly KindStyle[] = [
  {
    name: 'Standard',
    body: 0xb47744,
    tape: 0xe6c089,
    stamp: 0xd99a55,
    width: 0.5,
    height: 0.34,
    depth: 0.46,
    roughness: 0.92,
    metalness: 0,
    kicker: 'STANDARD PARCEL',
  },
  {
    name: 'Express',
    body: 0xd0563f,
    tape: 0xf4e6c8,
    stamp: 0xffa14d,
    width: 0.44,
    height: 0.28,
    depth: 0.38,
    roughness: 0.8,
    metalness: 0,
    kicker: 'EXPRESS PARCEL',
  },
  {
    name: 'Fragile',
    body: 0xacc8d6,
    tape: 0xf6ecd8,
    stamp: 0xdf5a4c,
    width: 0.52,
    height: 0.3,
    depth: 0.44,
    roughness: 0.75,
    metalness: 0,
    kicker: 'FRAGILE · HANDLE WITH CARE',
  },
  {
    name: 'Golden',
    body: 0xd8a83c,
    tape: 0x7a5018,
    stamp: 0xffe08a,
    width: 0.34,
    height: 0.26,
    depth: 0.34,
    roughness: 0.35,
    metalness: 0.5,
    emissive: 0x3a2a06,
    emissiveIntensity: 0.5,
    kicker: 'GOLDEN PARCEL',
  },
  {
    name: 'Heavy',
    body: 0x7d5a3a,
    tape: 0xc98f3f,
    stamp: 0xd97a3a,
    width: 0.56,
    height: 0.44,
    depth: 0.5,
    roughness: 0.95,
    metalness: 0,
    kicker: 'HEAVY · LIFT WITH CARE',
  },
  {
    name: 'Mystery',
    body: 0x5d5478,
    tape: 0xb9a7e8,
    stamp: 0x9cf0e0,
    width: 0.42,
    height: 0.38,
    depth: 0.42,
    roughness: 0.7,
    metalness: 0.2,
    emissive: 0x140f26,
    emissiveIntensity: 0.7,
    kicker: 'MYSTERY PARCEL',
  },
  {
    name: 'Oversized',
    body: 0xa96e41,
    tape: 0xe6c089,
    stamp: 0xf0b36b,
    width: 0.68,
    height: 0.36,
    depth: 0.56,
    roughness: 0.9,
    metalness: 0,
    kicker: 'OVERSIZED PARCEL',
  },
  {
    name: 'Last parcel',
    body: 0xf1e6cf,
    tape: 0xd9b264,
    stamp: 0xfff0c0,
    width: 0.4,
    height: 0.3,
    depth: 0.4,
    roughness: 0.8,
    metalness: 0.1,
    emissive: 0x2a2008,
    emissiveIntensity: 0.35,
    kicker: 'THE LAST PARCEL',
  },
];

export function parcelPaint(kind: string) {
  const style = KIND_STYLES.find(s => s.name === kind) ?? KIND_STYLES[0];
  switch (kind) {
    case 'Fragile': return {...style, body:0xb87946, tape:0xc53226};
    case 'Express': return {...style, body:0xca9359, tape:0x2955a5};
    case 'Heavy': return {...style, tape:0x494443};
    case 'Mystery': return {...style, body:0x763e88, tape:0xc69358};
    case 'Last parcel': return {...style, tape:0xb32923};
    default: return style;
  }
}

const DEFAULT_KIND = 'Standard';
/** Visible parcels per pile; larger loads stay a small, readable stack. */
const STACK_CAPACITY = 6;
/** Maximum number of address labels kept on the GPU at once. */
const LABEL_CACHE_LIMIT = 8;
/** Height of the floating address plate, in world units. */
const LABEL_HEIGHT = .22;
const PALLET_BASE_WIDTH = 1.6;
const PALLET_BASE_DEPTH = 1.0;
const PALLET_LIFT = 0.02;
/** Local y of the pallet deck's top surface, relative to the stack root. */
const PALLET_TOP = PALLET_LIFT + 0.16;
const BODY_TONES: readonly number[] = [1, 1.07, 0.93];

/**
 * Parcel slots, bottom row first: left / centre / right, then the two parcels
 * bridging the bottom seams, then the single capstone parcel.
 */
const SLOT_MIN_COUNT: readonly number[] = [2, 1, 3, 4, 5, 6];
const SLOT_YAW: readonly number[] = [0.1, -0.05, 0.08, -0.1, 0.07, 0.03];
const SLOT_Z: readonly number[] = [0.02, -0.03, 0.01, 0, 0.03, -0.01];
const SLOT_TONE: readonly number[] = [1, 0, 2, 2, 1, 0];
const SLOT_SEED_STEP = 0x9e3779b1;

function shadeColor(color: number, factor: number): number {
  const red = Math.max(0, Math.min(255, Math.round(((color >> 16) & 0xff) * factor)));
  const green = Math.max(0, Math.min(255, Math.round(((color >> 8) & 0xff) * factor)));
  const blue = Math.max(0, Math.min(255, Math.round((color & 0xff) * factor)));
  return (red << 16) | (green << 8) | blue;
}

function accentCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** FNV-1a; used once per label/layout change, never in the hot path. */
function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Cheap deterministic hash for per-slot dimension variation. Allocation-free. */
function hash32(value: number): number {
  let hash = value >>> 0;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/** Local y offset of the tilted pallet surface at a local (x, z) position. */
function slopeLift(x: number, z: number, sinTiltX: number, sinTiltZ: number): number {
  return x * sinTiltZ - z * sinTiltX;
}

function createKindVisual(factory: PrimitiveFactory, style: KindStyle): KindVisual {
  const options: StandardMaterialOptions = {
    roughness: style.roughness,
    metalness: style.metalness,
    emissive: style.emissive,
    emissiveIntensity: style.emissiveIntensity,
  };
  const bodies: THREE.MeshStandardMaterial[] = [];
  for (let index = 0; index < BODY_TONES.length; index += 1) {
    bodies.push(factory.standard(shadeColor(style.body, BODY_TONES[index]!), options));
  }
  return {
    width: style.width,
    height: style.height,
    depth: style.depth,
    bodies,
    tape: factory.standard(style.tape, { roughness: 0.9 }),
    stamp: factory.standard(style.stamp, { roughness: 0.55, metalness: 0.12 }),
    labelAccent: accentCss(style.stamp),
    labelKicker: style.kicker,
  };
}

/**
 * Builds the reusable loose parcel stack and returns its updater. The stack
 * starts hidden; the first call with `count > 0` reveals it.
 */
export function buildLooseParcel(scene: THREE.Scene, factory: PrimitiveFactory): LooseParcelUpdater {
  const visuals = new Map<string, KindVisual>();
  for (let index = 0; index < KIND_STYLES.length; index += 1) {
    const style = KIND_STYLES[index]!;
    visuals.set(style.name, createKindVisual(factory, style));
  }
  const retroVisuals = new Map(KIND_STYLES.map(s => [s.name,createKindVisual(factory,parcelPaint(s.name))]));
  const defaultVisual = visuals.get(DEFAULT_KIND)!;
  const paperMaterial = factory.standard(0xf6ecd8, { roughness: 0.92 });

  const root = new THREE.Group();
  root.name = 'loose-parcel';
  root.visible = false;
  scene.add(root);

  // Soft contact shadow keeps the pile visibly planted on the hillside.
  const shadowTexture = createBlobShadowTexture();
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: shadowTexture,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    toneMapped: false,
  });
  const shadow = new THREE.Mesh(factory.circleGeometry(1, 20), shadowMaterial);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  shadow.castShadow = false;
  shadow.receiveShadow = false;
  shadow.renderOrder = 2;
  root.add(shadow);

  // Timber pallet: five deck boards over three runners. It is stretched to the
  // visible footprint every update, so one pile of any type still looks stacked
  // on a right-sized pallet.
  const pallet = new THREE.Group();
  pallet.name = 'loose-parcel:pallet';
  pallet.position.y = PALLET_LIFT;
  for (let index = 0; index < 5; index += 1) {
    const board = factory.box(1.55, 0.06, 0.16, index % 2 === 0 ? 0x9a7445 : 0x8f6a3d, {
      roughness: 0.95,
    });
    board.position.set(0, 0.13, -0.4 + index * 0.2);
    board.castShadow = false;
    pallet.add(board);
  }
  for (let index = 0; index < 3; index += 1) {
    const runner = factory.box(1.45, 0.1, 0.14, 0x6f5334, { roughness: 0.95 });
    runner.position.set(0, 0.05, -0.38 + index * 0.38);
    runner.castShadow = false;
    pallet.add(runner);
  }
  root.add(pallet);

  // Parcel pool. Bodies are unit boxes scaled per update; straps and labels are
  // authored in the same unit space so a single scale keeps every detail flush.
  const bodyGeometry = factory.boxGeometry(1, 1, 1);
  const strapGeometryA = factory.boxGeometry(0.18, 1.035, 1.035);
  const strapGeometryB = factory.boxGeometry(1.035, 1.035, 0.18);
  const paperGeometry = factory.boxGeometry(0.56, 0.03, 0.34);
  const stampGeometry = factory.boxGeometry(0.14, 0.034, 0.14);
  const parcels: StackParcel[] = [];
  for (let index = 0; index < STACK_CAPACITY; index += 1) {
    const group = new THREE.Group();
    group.name = `loose-parcel:${index}`;
    group.visible = false;

    const body = factory.mesh(bodyGeometry, defaultVisual.bodies[0]!);
    group.add(body);

    const strapA = factory.mesh(strapGeometryA, defaultVisual.tape);
    group.add(strapA);

    const strapB = factory.mesh(strapGeometryB, defaultVisual.tape);
    strapB.visible = index % 2 === 0;
    group.add(strapB);

    const paper = factory.mesh(paperGeometry, paperMaterial);
    paper.position.set(0, 0.515, 0);
    paper.castShadow = false;
    group.add(paper);

    const stamp = factory.mesh(stampGeometry, defaultVisual.stamp);
    stamp.position.set(0.3, 0.52, 0.22);
    stamp.castShadow = false;
    group.add(stamp);

    root.add(group);
    parcels.push({ group, body, strapA, strapB, stamp });
  }

  // Floating shipping label; the material is swapped to a cached canvas texture
  // only when the address or parcel kind changes.
  const labelSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  labelSprite.visible = false;
  root.add(labelSprite);
  const labelCache = new Map<string, LabelEntry>();

  // Scratch state reused by every update: no arrays, vectors or objects are
  // created inside the updater.
  const widths = new Float32Array(STACK_CAPACITY);
  const heights = new Float32Array(STACK_CAPACITY);
  const depths = new Float32Array(STACK_CAPACITY);
  const slotX = new Float32Array(STACK_CAPACITY);
  const slotY = new Float32Array(STACK_CAPACITY);
  const slotZ = new Float32Array(STACK_CAPACITY);
  const slotYaw = new Float32Array(STACK_CAPACITY);
  let lastAddress = '\u0000';
  let lastKind = '\u0000';
  let layoutSeed = 0;

  const update: LooseParcelUpdater = (x, z, count, kind, address, retro) => {
    if (!(count > 0)) {
      root.visible = false;
      return;
    }
    root.visible = true;

    const visual = (retro ? retroVisuals : visuals).get(kind) ?? defaultVisual;

    if (address !== lastAddress || kind !== lastKind) {
      lastAddress = address;
      lastKind = kind;
      layoutSeed = hashString(address) ^ hashString(kind);

      if (address.length > 0) {
        const cacheKey = `${address}\u0000${kind}`;
        let entry = labelCache.get(cacheKey);
        if (entry === undefined) {
          const label = createLabelTexture(address, visual.labelAccent, visual.labelKicker);
          entry = {
            texture: label.texture,
            material: new THREE.SpriteMaterial({
              map: label.texture,
              transparent: true,
              depthWrite: false,
              fog: false,
              toneMapped: false,
            }),
            aspect: label.aspect,
          };
          labelCache.set(cacheKey, entry);
          // Bounded FIFO: drop the oldest canvas once the cache overflows. The
          // newest entry (and therefore the sprite's current map) is never the
          // oldest, so evicting here cannot dispose the visible label.
          if (labelCache.size > LABEL_CACHE_LIMIT) {
            const oldestKey = labelCache.keys().next().value;
            if (oldestKey !== undefined) {
              const oldest = labelCache.get(oldestKey);
              labelCache.delete(oldestKey);
              if (oldest !== undefined) {
                oldest.material.dispose();
                oldest.texture.dispose();
              }
            }
          }
        }
        labelSprite.material = entry.material;
        labelSprite.scale.set(LABEL_HEIGHT * entry.aspect, LABEL_HEIGHT, 1);
        labelSprite.visible = true;
      } else {
        labelSprite.visible = false;
      }
    }

    // --- Parcel dimensions ---------------------------------------------------
    // Deterministic per-slot variation keeps the pile stable between frames
    // while making every address/kind combination look slightly different.
    const styleWidth = visual.width;
    const styleHeight = visual.height;
    const styleDepth = visual.depth;
    for (let index = 0; index < STACK_CAPACITY; index += 1) {
      const hash = hash32(layoutSeed + index * SLOT_SEED_STEP);
      const yawHash = hash32(hash ^ 0x85ebca6b);
      widths[index] = styleWidth * (0.92 + ((hash & 0xff) / 255) * 0.16);
      heights[index] = styleHeight * (0.92 + (((hash >>> 8) & 0xff) / 255) * 0.16);
      depths[index] = styleDepth * (0.92 + (((hash >>> 16) & 0xff) / 255) * 0.16);
      slotZ[index] = SLOT_Z[index]! + (((hash >>> 24) & 0xff) / 255 - 0.5) * 0.06;
      slotYaw[index] = SLOT_YAW[index]! + ((yawHash & 0xff) / 255 - 0.5) * 0.16;
    }

    // Bottom row of three with the upper two parcels bridging the seams, then a
    // single capstone — a classic, readable little pile.
    const baseMaxWidth = Math.max(widths[0]!, widths[1]!, widths[2]!);
    const rowSpan = baseMaxWidth + 0.03;
    slotX[0] = -rowSpan;
    slotX[1] = 0;
    slotX[2] = rowSpan;
    slotX[3] = -rowSpan * 0.5;
    slotX[4] = rowSpan * 0.5;
    slotX[5] = 0;

    let shown = Math.floor(count);
    if (shown > STACK_CAPACITY) shown = STACK_CAPACITY;
    if (shown < 1) shown = 1;

    // --- Visible footprint ---------------------------------------------------
    let minX = 0;
    let maxX = 0;
    let minZ = 0;
    let maxZ = 0;
    let hasBounds = false;
    for (let index = 0; index < STACK_CAPACITY; index += 1) {
      if (shown < SLOT_MIN_COUNT[index]!) continue;
      const halfWidth = widths[index]! * 0.5;
      const halfDepth = depths[index]! * 0.5;
      const left = slotX[index]! - halfWidth;
      const right = slotX[index]! + halfWidth;
      const front = slotZ[index]! - halfDepth;
      const back = slotZ[index]! + halfDepth;
      if (!hasBounds) {
        minX = left;
        maxX = right;
        minZ = front;
        maxZ = back;
        hasBounds = true;
      } else {
        if (left < minX) minX = left;
        if (right > maxX) maxX = right;
        if (front < minZ) minZ = front;
        if (back > maxZ) maxZ = back;
      }
    }
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    // Centre the visible pile on the requested position: the pallet stays under
    // it and the stack never drifts sideways as parcels are picked up.
    const offsetX = (minX + maxX) * 0.5;
    const offsetZ = (minZ + maxZ) * 0.5;

    // --- Grounding -----------------------------------------------------------
    const palletScaleX = Math.max(0.55, (spanX + 0.3) / PALLET_BASE_WIDTH);
    const palletScaleZ = Math.max(0.55, (spanZ + 0.26) / PALLET_BASE_DEPTH);
    pallet.scale.set(palletScaleX, 1, palletScaleZ);
    pallet.position.set(0, PALLET_LIFT, 0);

    const sampleHalfX = palletScaleX * PALLET_BASE_WIDTH * 0.5;
    const sampleHalfZ = palletScaleZ * PALLET_BASE_DEPTH * 0.5;
    const groundY = terrainHeight(x, z);
    const frontGround = terrainHeight(x, z + sampleHalfZ);
    const backGround = terrainHeight(x, z - sampleHalfZ);
    const leftGround = terrainHeight(x - sampleHalfX, z);
    const rightGround = terrainHeight(x + sampleHalfX, z);
    const tiltX = Math.atan2(backGround - frontGround, sampleHalfZ * 2);
    const tiltZ = Math.atan2(rightGround - leftGround, sampleHalfX * 2);
    const sinTiltX = Math.sin(tiltX);
    const sinTiltZ = Math.sin(tiltZ);

    root.position.set(x, groundY, z);
    pallet.rotation.x = tiltX;
    pallet.rotation.z = tiltZ;
    shadow.scale.set(spanX * 0.9 + 0.4, spanZ * 0.9 + 0.4, 1);
    shadow.position.x = 0;
    shadow.position.z = 0;

    // --- Height chain --------------------------------------------------------
    // Each layer rests on the highest parcel below it, so varied dimensions
    // never leave a visible gap or interpenetration.
    let layer0Top = PALLET_TOP;
    for (let index = 0; index < 3; index += 1) {
      if (shown < SLOT_MIN_COUNT[index]!) continue;
      const localX = slotX[index]! - offsetX;
      const localZ = slotZ[index]! - offsetZ;
      const height = heights[index]!;
      const base = PALLET_TOP + slopeLift(localX, localZ, sinTiltX, sinTiltZ);
      slotY[index] = base + height * 0.5;
      const top = base + height;
      if (top > layer0Top) layer0Top = top;
    }

    let layer1Top = layer0Top;
    for (let index = 3; index < 5; index += 1) {
      if (shown < SLOT_MIN_COUNT[index]!) continue;
      const localX = slotX[index]! - offsetX;
      const localZ = slotZ[index]! - offsetZ;
      const height = heights[index]!;
      const base = layer0Top + 0.004 + slopeLift(localX, localZ, sinTiltX, sinTiltZ);
      slotY[index] = base + height * 0.5;
      const top = base + height;
      if (top > layer1Top) layer1Top = top;
    }

    let stackTop = layer1Top;
    if (shown >= SLOT_MIN_COUNT[5]!) {
      const localX = slotX[5]! - offsetX;
      const localZ = slotZ[5]! - offsetZ;
      const height = heights[5]!;
      slotY[5] = layer1Top + 0.004 + slopeLift(localX, localZ, sinTiltX, sinTiltZ) + height * 0.5;
      stackTop = slotY[5]! + height * 0.5;
    }

    // --- Apply transforms and kind materials ---------------------------------
    for (let index = 0; index < STACK_CAPACITY; index += 1) {
      const parcel = parcels[index]!;
      if (shown < SLOT_MIN_COUNT[index]!) {
        parcel.group.visible = false;
        continue;
      }
      const width = widths[index]!;
      const height = heights[index]!;
      const depth = depths[index]!;
      parcel.group.visible = true;
      parcel.group.position.set(slotX[index]! - offsetX, slotY[index]!, slotZ[index]! - offsetZ);
      parcel.group.rotation.y = slotYaw[index]!;
      parcel.group.scale.set(width, height, depth);
      parcel.body.material = visual.bodies[SLOT_TONE[index]!]!;
      parcel.strapA.material = visual.tape;
      parcel.strapB.material = visual.tape;
      parcel.stamp.material = visual.stamp;
    }

    labelSprite.position.set(0, stackTop + 0.12 + LABEL_HEIGHT * 0.5, 0);
  };

  return update;
}
