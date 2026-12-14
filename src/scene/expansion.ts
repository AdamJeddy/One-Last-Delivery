/**
 * One Last Delivery — campaign map expansion (task 3A + 5B).
 *
 * Adds six delivery districts to the existing seaside town and connects every
 * one of them to the depot junction at (5, 7):
 *
 *   3A — the five land districts (suburb, downtown, industrial, highlands and
 *        airport) with terrain-following roads and one authored delivery front
 *        each. The building for every land district sits one lot behind its
 *        delivery front (z - 3) with a 5 x 4 m footprint.
 *   5B — the sea-level island district and the straight bridge at x = 0 that
 *        runs from the quay (z = 11) to the island (z = 40). The island is a
 *        radius-9 disc with its walkable surface at y = 0.2 and the bridge
 *        deck shares that height, width 5.
 *
 * The layer is authored for the shared chapter terrain: call it after the
 * chapter terraces have been installed, because every land surface height is
 * sampled with `terrainHeight`. Land roads, stoops and pads hug the hillside
 * per vertex; the island and bridge use the fixed sea-surface height instead.
 *
 * Everything is built from `PrimitiveFactory` primitives plus the existing
 * canvas label helper, so the expansion needs no new assets or dependencies.
 * District names are exported below and are also rendered as in-world sign
 * boards. Paths stay clear: no prop or building detail is placed inside a road
 * corridor, on a delivery pad or inside a building footprint.
 *
 * Integration: Codex owns wiring this layer into the chapter scene. The single
 * entry point is `buildExpansion(scene, factory)`; it returns nothing so the
 * host keeps control of the update loop.
 */

import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { createLabelTexture } from './textures';
import { createRibbonGeometry } from './utils';

export interface ExpansionPoint {
  readonly x: number;
  readonly z: number;
}

export interface ExpansionDistrict {
  readonly id: string;
  readonly name: string;
  /** Short district label used in kickers and sign plates. */
  readonly label: string;
  readonly accent: number;
  readonly accentHex: string;
  readonly kicker: string;
  /** Exact delivery-front position (world x/z); never offset by the builder. */
  readonly front: ExpansionPoint;
  /** Island district: surface fixed at sea level and approached over water. */
  readonly water: boolean;
}

/** The expansion depot junction all new roads start from. */
export const EXPANSION_DEPOT = { x: 5, z: 7 } as const;

/** Sea-level island at the end of the bridge. */
export const EXPANSION_ISLAND = { x: 0, z: 40, radius: 9, surfaceY: 0.2 } as const;

/** Straight footbridge from the quay to the island district. */
export const EXPANSION_BRIDGE = {
  x: 0,
  startZ: 11,
  endZ: 40,
  width: 5,
  deckY: 0.2,
} as const;

/** Delivery-front coordinates are exact and are asserted by the scene layout. */
export const EXPANSION_DISTRICTS: readonly ExpansionDistrict[] = [
  {
    id: 'suburb',
    name: 'Garden Row',
    label: 'Suburb',
    accent: 0x8fd17a,
    accentHex: '#8fd17a',
    kicker: 'Suburb · parcel front',
    front: { x: -37, z: -22 },
    water: false,
  },
  {
    id: 'downtown',
    name: 'City Apartments',
    label: 'Downtown',
    accent: 0x7fb7ff,
    accentHex: '#7fb7ff',
    kicker: 'Downtown · parcel front',
    front: { x: -21, z: -36 },
    water: false,
  },
  {
    id: 'industrial',
    name: 'Freight Works',
    label: 'Industrial',
    accent: 0xf2b14d,
    accentHex: '#f2b14d',
    kicker: 'Industrial · parcel front',
    front: { x: 36, z: -12 },
    water: false,
  },
  {
    id: 'highlands',
    name: 'Hilltop Villas',
    label: 'Highlands',
    accent: 0xc99bff,
    accentHex: '#c99bff',
    kicker: 'Highlands · parcel front',
    front: { x: 4, z: -44 },
    water: false,
  },
  {
    id: 'airport',
    name: 'Air Cargo',
    label: 'Airport',
    accent: 0x75d8ff,
    accentHex: '#75d8ff',
    kicker: 'Airport · parcel front',
    front: { x: 55, z: -28 },
    water: false,
  },
  {
    id: 'island',
    name: 'Island Light',
    label: 'Island',
    accent: 0xffb14d,
    accentHex: '#ffb14d',
    kicker: 'Island · bridge delivery',
    front: { x: 0, z: 40 },
    water: true,
  },
];

/* ------------------------------------------------------------------------- */
/* Authored road network                                                     */
/* ------------------------------------------------------------------------- */

interface RoadSpec {
  readonly id: string;
  /** District whose delivery front this road ends at (drives the gateway sign). */
  readonly district: string | null;
  readonly points: readonly ExpansionPoint[];
  readonly width: number;
  readonly color: number;
  /** Polyline control points are sampled onto the terrain, then lifted. */
  readonly lift: number;
  readonly dashes: boolean;
}

const ROADS: readonly RoadSpec[] = [
  {
    id: 'island-approach',
    district: null,
    points: [
      { x: 5, z: 7 },
      { x: 3.4, z: 8.8 },
      { x: 1.6, z: 10.4 },
      { x: 0, z: 11 },
    ],
    width: 3.2,
    color: 0xc8b28c,
    lift: 0.075,
    dashes: false,
  },
  {
    id: 'north-avenue',
    district: 'highlands',
    points: [
      { x: 5, z: 7 },
      { x: 4.6, z: 3 },
      { x: 4, z: -1 },
      { x: 3.4, z: -6 },
      { x: 2.8, z: -12 },
      { x: 2.6, z: -19 },
      { x: 3, z: -27 },
      { x: 3.4, z: -34 },
      { x: 3.8, z: -39 },
      { x: 4, z: -44 },
    ],
    width: 3.6,
    color: 0xcbb691,
    lift: 0.08,
    dashes: true,
  },
  {
    id: 'garden-row-avenue',
    district: 'suburb',
    points: [
      { x: 4, z: -1 },
      { x: -2, z: -3 },
      { x: -8, z: -6 },
      { x: -14, z: -9 },
      { x: -20, z: -12 },
      { x: -26, z: -15 },
      { x: -31, z: -17.5 },
      { x: -34, z: -19.5 },
      { x: -37, z: -22 },
    ],
    width: 2.8,
    color: 0xc6b18a,
    lift: 0.075,
    dashes: false,
  },
  {
    id: 'city-avenue',
    district: 'downtown',
    points: [
      { x: -14, z: -9 },
      { x: -16, z: -14 },
      { x: -18, z: -19 },
      { x: -19, z: -24 },
      { x: -20, z: -29 },
      { x: -20.5, z: -32.5 },
      { x: -21, z: -36 },
    ],
    width: 2.6,
    color: 0xbfa882,
    lift: 0.075,
    dashes: false,
  },
  {
    id: 'freight-avenue',
    district: 'industrial',
    points: [
      { x: 5, z: 7 },
      { x: 7.5, z: 5.2 },
      { x: 11, z: 3.2 },
      { x: 15, z: 1.2 },
      { x: 19.5, z: -1 },
      { x: 24, z: -3.5 },
      { x: 28.5, z: -6.2 },
      { x: 32, z: -8.6 },
      { x: 34.5, z: -10.5 },
      { x: 36, z: -12 },
    ],
    width: 3,
    color: 0xc3ad8a,
    lift: 0.08,
    dashes: false,
  },
  {
    id: 'air-cargo-avenue',
    district: 'airport',
    points: [
      { x: 24, z: -3.5 },
      { x: 29, z: -5.5 },
      { x: 34, z: -8 },
      { x: 39, z: -10.5 },
      { x: 44, z: -13.5 },
      { x: 48.5, z: -17 },
      { x: 52, z: -21 },
      { x: 54, z: -24.5 },
      { x: 55, z: -28 },
    ],
    width: 2.9,
    color: 0xc7b38e,
    lift: 0.08,
    dashes: true,
  },
];

/* ------------------------------------------------------------------------- */
/* Build context and shared helpers                                          */
/* ------------------------------------------------------------------------- */

interface FootprintBox {
  readonly x: number;
  readonly z: number;
  readonly halfW: number;
  readonly halfD: number;
}

interface Corridor {
  readonly samples: readonly THREE.Vector3[];
  readonly halfWidth: number;
}

interface SignArt {
  readonly texture: THREE.CanvasTexture;
  readonly aspect: number;
  readonly material: THREE.MeshBasicMaterial;
  readonly accent: number;
}

interface BuiltRoad {
  readonly spec: RoadSpec;
  readonly samples: THREE.Vector3[];
}

interface ExpansionContext {
  readonly scene: THREE.Scene;
  readonly factory: PrimitiveFactory;
  readonly corridors: Corridor[];
  readonly buildings: FootprintBox[];
  readonly fronts: ExpansionPoint[];
  readonly signs: Map<string, SignArt>;
}

const TWO_PI = Math.PI * 2;

function findDistrict(id: string): ExpansionDistrict {
  for (const district of EXPANSION_DISTRICTS) {
    if (district.id === id) return district;
  }
  throw new Error(`Expansion scene references unknown district "${id}".`);
}

/**
 * Ground height for expansion content. The island walkable surface is fixed at
 * sea level (y = 0.2) while the bridge and the shoreline keep their authored
 * heights; everything on land samples the shared chapter terrain.
 */
function surfaceY(x: number, z: number): number {
  if (
    z > 20 &&
    Math.hypot(x - EXPANSION_ISLAND.x, z - EXPANSION_ISLAND.z) <=
      EXPANSION_ISLAND.radius + 1.4
  ) {
    return EXPANSION_ISLAND.surfaceY;
  }
  return terrainHeight(x, z);
}

function distanceToSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-8) return Math.hypot(x - ax, z - az);
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

function distanceToPath(x: number, z: number, path: readonly THREE.Vector3[]): number {
  let best = Infinity;
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1]!;
    const to = path[index]!;
    const distance = distanceToSegment(x, z, from.x, from.z, to.x, to.z);
    if (distance < best) best = distance;
  }
  return best;
}

/** True when a prop at (x, z) leaves the authored paths and lots free. */
function propClear(ctx: ExpansionContext, x: number, z: number, radius: number): boolean {
  for (const corridor of ctx.corridors) {
    if (distanceToPath(x, z, corridor.samples) < corridor.halfWidth + 0.45 + radius) {
      return false;
    }
  }
  for (const building of ctx.buildings) {
    if (
      Math.abs(x - building.x) < building.halfW + 0.35 + radius &&
      Math.abs(z - building.z) < building.halfD + 0.35 + radius
    ) {
      return false;
    }
  }
  for (const front of ctx.fronts) {
    if (Math.hypot(x - front.x, z - front.z) < 2.1 + radius) return false;
  }
  return Math.hypot(x - EXPANSION_DEPOT.x, z - EXPANSION_DEPOT.z) > 4.3 + radius;
}

function terrainDiscGeometry(
  radius: number,
  segments: number,
  centerX: number,
  centerZ: number,
  lift: number,
): THREE.BufferGeometry {
  const geometry = new THREE.CircleGeometry(radius, segments);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index) + centerX;
    const z = position.getZ(index) + centerZ;
    position.setY(index, surfaceY(x, z) + lift);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Terrain-hugging paving disc. The mesh stays at y = 0; vertices carry world y. */
function addTerrainDisc(
  ctx: ExpansionContext,
  centerX: number,
  centerZ: number,
  radius: number,
  color: number,
  lift = 0.05,
  segments = 30,
): THREE.Mesh {
  const geometry = terrainDiscGeometry(radius, segments, centerX, centerZ, lift);
  const material = ctx.factory.standard(color, { roughness: 0.97 });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(centerX, 0, centerZ);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  ctx.scene.add(mesh);
  return mesh;
}

/* ------------------------------------------------------------------------- */
/* Sign art and sign boards                                                  */
/* ------------------------------------------------------------------------- */

function makeSignArt(
  ctx: ExpansionContext,
  key: string,
  name: string,
  accentHex: string,
  kicker: string,
  accent: number,
): SignArt {
  const existing = ctx.signs.get(key);
  if (existing) return existing;
  const label = createLabelTexture(name, accentHex, kicker, 4);
  const material = new THREE.MeshBasicMaterial({
    map: label.texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const art: SignArt = {
    texture: label.texture,
    aspect: label.aspect,
    material,
    accent,
  };
  ctx.signs.set(key, art);
  return art;
}

function districtArt(ctx: ExpansionContext, district: ExpansionDistrict): SignArt {
  return makeSignArt(
    ctx,
    `district:${district.id}`,
    district.name,
    district.accentHex,
    district.kicker,
    district.accent,
  );
}

/**
 * A physical sign panel with two printed faces, so the same board reads from
 * both approach directions. `width` is world width; height follows the texture.
 */
function buildSignBoard(
  factory: PrimitiveFactory,
  art: SignArt,
  width: number,
): THREE.Group {
  const height = width / art.aspect;
  const group = new THREE.Group();
  group.name = 'expansion:sign-board';
  const backing = factory.box(width + 0.18, height + 0.18, 0.09, 0x1d2b31, {
    roughness: 0.8,
    metalness: 0.05,
  });
  group.add(backing);
  const front = factory.plane(width, height, art.material, {
    castShadow: false,
    receiveShadow: false,
  });
  front.position.z = 0.052;
  group.add(front);
  const back = factory.plane(width, height, art.material, {
    castShadow: false,
    receiveShadow: false,
  });
  back.position.z = -0.052;
  back.rotation.y = Math.PI;
  group.add(back);
  return group;
}

/** Freestanding roadside sign: post, foot and a double-sided name board. */
function buildPostSign(
  ctx: ExpansionContext,
  art: SignArt,
  x: number,
  z: number,
  rotationY: number,
  width = 2.1,
): void {
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const group = new THREE.Group();
  group.name = 'expansion:name-sign';
  group.position.set(x, ground, z);
  group.rotation.y = rotationY;

  const postHeight = 2.3;
  const board = buildSignBoard(factory, art, width);
  const boardHeight = width / art.aspect;
  board.position.y = postHeight + 0.22 + boardHeight / 2;
  group.add(board);

  const post = factory.cylinder(0.09, 0.12, postHeight + 0.3, 8, 0x5c4733, {
    roughness: 0.9,
  });
  post.position.y = (postHeight + 0.3) / 2;
  group.add(post);

  const foot = factory.cylinder(0.2, 0.27, 0.2, 10, 0x91897a, { roughness: 0.95 });
  foot.position.y = 0.1;
  group.add(foot);

  const band = factory.box(width * 0.86, 0.05, 0.14, art.accent, {
    roughness: 0.55,
    emissive: art.accent,
    emissiveIntensity: 0.45,
  });
  band.position.y = postHeight + 0.22 - 0.03;
  group.add(band);

  scene.add(group);
}

/* ------------------------------------------------------------------------- */
/* Roads                                                                     */
/* ------------------------------------------------------------------------- */

function offsetPath(
  samples: readonly THREE.Vector3[],
  offset: number,
): THREE.Vector3[] {
  const result: THREE.Vector3[] = [];
  for (let index = 0; index < samples.length; index += 1) {
    const current = samples[index]!;
    const previous = samples[Math.max(0, index - 1)]!;
    const next = samples[Math.min(samples.length - 1, index + 1)]!;
    let dx = next.x - previous.x;
    let dz = next.z - previous.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) {
      dx = 0;
      dz = 1;
    } else {
      dx /= length;
      dz /= length;
    }
    result.push(
      new THREE.Vector3(
        current.x - dz * offset,
        current.y + 0.05,
        current.z + dx * offset,
      ),
    );
  }
  return result;
}

function buildRoadRibbon(
  ctx: ExpansionContext,
  spec: RoadSpec,
  samples: readonly THREE.Vector3[],
  width: number,
  color: number,
  lift: number,
): void {
  const geometry = createRibbonGeometry(samples, width, 1);
  if (geometry === null) return;
  // Roads (and only roads) own these sandy material colours, so enabling the
  // polygon offset on the cached material cannot leak onto another layer.
  const material = ctx.factory.standard(color, { roughness: 0.97 });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -1;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `expansion:road:${spec.id}:${lift}`;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  ctx.scene.add(mesh);

  const edgeMaterial = ctx.factory.standard(0xb3a78f, { roughness: 0.95 });
  edgeMaterial.polygonOffset = true;
  edgeMaterial.polygonOffsetFactor = -1;
  edgeMaterial.polygonOffsetUnits = -1;
  for (const side of [-1, 1]) {
    const edge = createRibbonGeometry(
      offsetPath(samples, (width / 2 + 0.18) * side),
      0.28,
      1,
    );
    if (edge === null) continue;
    const edgeMesh = new THREE.Mesh(edge, edgeMaterial);
    edgeMesh.name = `expansion:road-edge:${spec.id}`;
    edgeMesh.castShadow = false;
    edgeMesh.receiveShadow = true;
    ctx.scene.add(edgeMesh);
  }
}

function buildRoadDashes(
  ctx: ExpansionContext,
  spec: RoadSpec,
  samples: readonly THREE.Vector3[],
): void {
  const dashGeometry = ctx.factory.boxGeometry(0.16, 0.03, 0.85);
  const dashMaterial = ctx.factory.standard(0xe7dcc0, { roughness: 0.9 });
  let travelled = 0;
  let sinceDash = 10;
  for (let index = 1; index < samples.length; index += 1) {
    const from = samples[index - 1]!;
    const to = samples[index]!;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    travelled += length;
    sinceDash += length;
    if (sinceDash < 3.2 || index === samples.length - 1) continue;
    sinceDash = 0;
    if (travelled < 6) continue;
    const dash = new THREE.Mesh(dashGeometry, dashMaterial);
    dash.position.set(to.x, surfaceY(to.x, to.z) + spec.lift + 0.065, to.z);
    dash.rotation.y = Math.atan2(dx, dz);
    dash.castShadow = false;
    dash.receiveShadow = false;
    dash.name = `expansion:dash:${spec.id}`;
    ctx.scene.add(dash);
  }
}

function buildRoadNetwork(ctx: ExpansionContext): BuiltRoad[] {
  const built: BuiltRoad[] = [];
  for (const spec of ROADS) {
    const control: THREE.Vector3[] = [];
    for (const point of spec.points) {
      control.push(new THREE.Vector3(point.x, terrainHeight(point.x, point.z), point.z));
    }
    const curve = new THREE.CatmullRomCurve3(control, false, 'centripetal');
    const samples = curve.getPoints(Math.max(26, spec.points.length * 14));
    for (const sample of samples) sample.y = terrainHeight(sample.x, sample.z) + spec.lift;

    buildRoadRibbon(ctx, spec, samples, spec.width, spec.color, spec.lift);
    if (spec.dashes) buildRoadDashes(ctx, spec, samples);
    ctx.corridors.push({ samples, halfWidth: spec.width / 2 });
    built.push({ spec, samples });
  }

  // Paved junction aprons hide the seams where branch ribbons overlap.
  addTerrainDisc(ctx, 4, -1, 2.6, 0xc4b08d, 0.095, 24);
  addTerrainDisc(ctx, -14, -9, 2.5, 0xbeaa87, 0.095, 24);
  addTerrainDisc(ctx, 24, -3.5, 2.5, 0xc1ad8a, 0.095, 24);
  addTerrainDisc(ctx, 0, 10.7, 2.8, 0xb9ab92, 0.09, 24);
  return built;
}

/* ------------------------------------------------------------------------- */
/* Bridge (task 5B)                                                          */
/* ------------------------------------------------------------------------- */

function buildBridge(ctx: ExpansionContext): void {
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:bridge';
  group.userData = { ...EXPANSION_BRIDGE };
  scene.add(group);

  const length = EXPANSION_BRIDGE.endZ - EXPANSION_BRIDGE.startZ;
  const middleZ = (EXPANSION_BRIDGE.startZ + EXPANSION_BRIDGE.endZ) / 2;
  const deckY = EXPANSION_BRIDGE.deckY;
  const halfWidth = EXPANSION_BRIDGE.width / 2;

  // Deck slab: top face sits exactly on y = 0.2.
  const deckMaterial = factory.standard(0x9b8c74, { roughness: 0.95 });
  deckMaterial.polygonOffset = true;
  deckMaterial.polygonOffsetFactor = -3;
  deckMaterial.polygonOffsetUnits = -3;
  const deck = factory.box(EXPANSION_BRIDGE.width, 0.3, length, 0x9b8c74);
  deck.position.set(EXPANSION_BRIDGE.x, deckY - 0.15, middleZ);
  deck.receiveShadow = true;
  deck.castShadow = true;
  group.add(deck);

  // Plank grooves and side kerbs.
  for (let z = EXPANSION_BRIDGE.startZ + 0.7; z < EXPANSION_BRIDGE.endZ; z += 2.4) {
    const groove = factory.box(EXPANSION_BRIDGE.width - 0.2, 0.02, 0.05, 0x766a58);
    groove.position.set(EXPANSION_BRIDGE.x, deckY + 0.005, z);
    groove.castShadow = false;
    groove.receiveShadow = false;
    group.add(groove);
  }

  const kerbMaterial = factory.standard(0xb2a58d, { roughness: 0.95 });
  for (const side of [-1, 1]) {
    const kerb = new THREE.Mesh(
      factory.boxGeometry(0.35, 0.24, length),
      kerbMaterial,
    );
    kerb.position.set(EXPANSION_BRIDGE.x + side * (halfWidth - 0.175), 0.18, middleZ);
    kerb.castShadow = true;
    kerb.receiveShadow = true;
    group.add(kerb);
  }

  // Railings: posts every ~2.9 m plus a top and mid rail on each side.
  const railingMaterial = factory.standard(0x5d4a37, { roughness: 0.9 });
  const postGeometry = factory.cylinderGeometry(0.055, 0.075, 0.98, 6);
  for (const side of [-1, 1]) {
    for (let z = EXPANSION_BRIDGE.startZ + 0.35; z <= EXPANSION_BRIDGE.endZ - 0.2; z += 2.9) {
      const post = new THREE.Mesh(postGeometry, railingMaterial);
      post.position.set(EXPANSION_BRIDGE.x + side * (halfWidth - 0.18), 0.8, z);
      post.castShadow = true;
      post.receiveShadow = true;
      group.add(post);
    }
    const topRail = new THREE.Mesh(
      factory.boxGeometry(0.09, 0.09, length - 0.2),
      railingMaterial,
    );
    topRail.position.set(EXPANSION_BRIDGE.x + side * (halfWidth - 0.18), 1.26, middleZ);
    group.add(topRail);
    const midRail = new THREE.Mesh(
      factory.boxGeometry(0.055, 0.055, length - 0.2),
      railingMaterial,
    );
    midRail.position.set(EXPANSION_BRIDGE.x + side * (halfWidth - 0.18), 0.82, middleZ);
    group.add(midRail);
  }

  // Lantern pillars at both bridge heads.
  const lanternWarm = factory.standard(0xffdcaa, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.25,
  });
  for (const z of [EXPANSION_BRIDGE.startZ + 0.4, EXPANSION_BRIDGE.endZ - 0.5]) {
    for (const side of [-1, 1]) {
      const pillar = factory.box(0.26, 1.15, 0.26, 0x8e8578, { roughness: 0.95 });
      pillar.position.set(EXPANSION_BRIDGE.x + side * (halfWidth - 0.05), 0.78, z);
      group.add(pillar);
      const lamp = new THREE.Mesh(factory.boxGeometry(0.2, 0.28, 0.2), lanternWarm);
      lamp.position.set(
        EXPANSION_BRIDGE.x + side * (halfWidth - 0.05),
        1.48,
        z,
      );
      group.add(lamp);
      const cap = factory.cone(0.2, 0.18, 4, 0x4b4036, { roughness: 0.9 });
      cap.position.set(EXPANSION_BRIDGE.x + side * (halfWidth - 0.05), 1.7, z);
      cap.rotation.y = Math.PI / 4;
      group.add(cap);
    }
  }

  // Piers and cross beams over the water (the last one meets the island bank).
  const stoneMaterial = factory.standard(0x847d70, { roughness: 0.98 });
  const beamMaterial = factory.standard(0x6f6657, { roughness: 0.95 });
  for (const z of [14.5, 19.5, 24.5, 30.0]) {
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(
        factory.cylinderGeometry(0.3, 0.36, 2.0, 8),
        stoneMaterial,
      );
      pier.position.set(EXPANSION_BRIDGE.x + side * 1.75, -0.92, z);
      pier.castShadow = true;
      pier.receiveShadow = true;
      group.add(pier);
      const footing = new THREE.Mesh(
        factory.cylinderGeometry(0.46, 0.52, 0.5, 8),
        stoneMaterial,
      );
      footing.position.set(EXPANSION_BRIDGE.x + side * 1.75, -1.65, z);
      group.add(footing);
    }
    const beam = new THREE.Mesh(factory.boxGeometry(4.4, 0.28, 0.42), beamMaterial);
    beam.position.set(EXPANSION_BRIDGE.x, -0.2, z);
    group.add(beam);
  }

  ctx.corridors.push({
    samples: [
      new THREE.Vector3(EXPANSION_BRIDGE.x, deckY, EXPANSION_BRIDGE.startZ),
      new THREE.Vector3(EXPANSION_BRIDGE.x, deckY, EXPANSION_BRIDGE.endZ),
    ],
    halfWidth: halfWidth,
  });
}

/* ------------------------------------------------------------------------- */
/* Island terrain (task 5B)                                                  */
/* ------------------------------------------------------------------------- */

function buildIslandTerrain(ctx: ExpansionContext): void {
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:island';
  group.userData = { ...EXPANSION_ISLAND };
  scene.add(group);

  // Tapered sand/rock base with its walkable top at sea level.
  const baseMaterial = factory.standard(0xcbb98e, { roughness: 0.98, flatShading: true });
  const baseGeometry = factory.cylinderGeometry(
    EXPANSION_ISLAND.radius,
    EXPANSION_ISLAND.radius + 1.1,
    1.7,
    36,
  );
  const base = new THREE.Mesh(baseGeometry, baseMaterial);
  base.position.set(EXPANSION_ISLAND.x, EXPANSION_ISLAND.surfaceY - 0.86, EXPANSION_ISLAND.z);
  base.receiveShadow = true;
  base.castShadow = true;
  group.add(base);

  // Grass top exactly on the sea-surface height; the sand rim sits below it.
  const grassGeometry = new THREE.CircleGeometry(EXPANSION_ISLAND.radius - 1.3, 40);
  grassGeometry.rotateX(-Math.PI / 2);
  const grassMaterial = factory.standard(0x819c59, { roughness: 0.98 });
  grassMaterial.polygonOffset = true;
  grassMaterial.polygonOffsetFactor = -1;
  grassMaterial.polygonOffsetUnits = -1;
  const grass = new THREE.Mesh(grassGeometry, grassMaterial);
  grass.position.set(EXPANSION_ISLAND.x, EXPANSION_ISLAND.surfaceY, EXPANSION_ISLAND.z);
  grass.receiveShadow = true;
  group.add(grass);

  // Shallow beach lip around the island, just under the grass.
  const lipGeometry = new THREE.RingGeometry(
    EXPANSION_ISLAND.radius - 1.45,
    EXPANSION_ISLAND.radius + 0.15,
    40,
  );
  lipGeometry.rotateX(-Math.PI / 2);
  const lipMaterial = factory.standard(0xddcaa0, { roughness: 1 });
  lipMaterial.polygonOffset = true;
  lipMaterial.polygonOffsetFactor = -1;
  lipMaterial.polygonOffsetUnits = -1;
  const lip = new THREE.Mesh(lipGeometry, lipMaterial);
  lip.position.set(EXPANSION_ISLAND.x, EXPANSION_ISLAND.surfaceY - 0.01, EXPANSION_ISLAND.z);
  lip.receiveShadow = true;
  group.add(lip);

}

/* ------------------------------------------------------------------------- */
/* Shared building parts                                                     */
/* ------------------------------------------------------------------------- */

const FLOOR_Y = 0.22;

function buildFoundation(
  root: THREE.Group,
  factory: PrimitiveFactory,
  stone: number,
  sink: number,
): void {
  const depth = Math.max(0.65, sink + 0.65);
  const foundation = factory.box(5, depth, 4, stone, { roughness: 0.96 });
  foundation.position.y = -depth / 2;
  foundation.name = 'expansion:foundation';
  root.add(foundation);
  const cap = factory.box(5, 0.22, 4, stone, { roughness: 0.94 });
  cap.position.y = 0.11;
  root.add(cap);
}

function makeWindow(factory: PrimitiveFactory, width: number, height: number): THREE.Group {
  const group = new THREE.Group();
  const frame = factory.box(width + 0.18, height + 0.18, 0.09, 0x4b3a2b, {
    roughness: 0.92,
  });
  frame.position.z = -0.02;
  group.add(frame);
  const pane = factory.mesh(
    factory.boxGeometry(width, height, 0.05),
    factory.standard(0xffd9a0, {
      roughness: 0.35,
      emissive: 0xffb45c,
      emissiveIntensity: 1.15,
    }),
  );
  pane.position.z = 0.035;
  group.add(pane);
  const mullion = factory.box(0.045, height, 0.02, 0x4b3a2b, { roughness: 0.9 });
  mullion.position.z = 0.065;
  group.add(mullion);
  const transom = factory.box(width, 0.045, 0.02, 0x4b3a2b, { roughness: 0.9 });
  transom.position.z = 0.065;
  group.add(transom);
  return group;
}

function addFrontWindow(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const window = makeWindow(factory, width, height);
  window.position.set(x, y, 1.96);
  parent.add(window);
}

function addSideWindow(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  side: -1 | 1,
  z: number,
  y: number,
  width: number,
  height: number,
): void {
  const window = makeWindow(factory, width, height);
  window.position.set(side * 1.96, y, z);
  window.rotation.y = (side * Math.PI) / 2;
  parent.add(window);
}

function makeDoor(
  factory: PrimitiveFactory,
  width: number,
  height: number,
  color: number,
  frameColor = 0x4d3c2c,
): THREE.Group {
  const group = new THREE.Group();
  const frame = factory.box(width + 0.2, height + 0.18, 0.09, frameColor, {
    roughness: 0.92,
  });
  frame.position.y = (height + 0.18) / 2;
  group.add(frame);
  const panel = factory.box(width, height, 0.08, color, { roughness: 0.9 });
  panel.position.set(0, height / 2, 0.06);
  group.add(panel);
  const knob = factory.mesh(
    factory.sphereGeometry(0.055, 8, 6),
    factory.standard(0xd7b168, { metalness: 0.6, roughness: 0.35 }),
  );
  knob.position.set(width * 0.32, height * 0.52, 0.12);
  group.add(knob);
  const sill = factory.box(width + 0.26, 0.1, 0.24, frameColor, { roughness: 0.92 });
  sill.position.set(0, 0.05, 0.16);
  group.add(sill);
  return group;
}

/**
 * Gabled roof whose ridge runs front-to-back: the triangular gable faces the
 * delivery front. Returns the roof rise so facade signs can be mounted on it.
 */
function addGableRoof(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  spanX: number,
  depthZ: number,
  top: number,
  angle: number,
  color: number,
): number {
  const halfSpan = spanX / 2;
  const slabLength = halfSpan / Math.cos(angle);
  const rise = halfSpan * Math.tan(angle);
  for (const side of [-1, 1] as const) {
    const slab = new THREE.Mesh(
      factory.boxGeometry(slabLength, 0.15, depthZ),
      factory.standard(color, { roughness: 0.88 }),
    );
    slab.rotation.z = -side * angle;
    slab.position.set(side * (halfSpan / 2), top + rise / 2 + 0.06, 0);
    slab.castShadow = true;
    slab.receiveShadow = true;
    parent.add(slab);
  }
  const ridge = factory.box(0.18, 0.16, depthZ, color, { roughness: 0.85 });
  ridge.position.y = top + rise + 0.1;
  parent.add(ridge);
  return rise;
}

function addGableSteps(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  spanX: number,
  top: number,
  rise: number,
  color: number,
): void {
  const steps = 3;
  for (let step = 0; step < steps; step += 1) {
    const heightRatio = (step + 1) / (steps + 1);
    const width = spanX * (1 - heightRatio) * 0.92;
    const panel = factory.box(width, rise / (steps + 1), 0.18, color, {
      roughness: 0.9,
    });
    panel.position.set(0, top + rise * ((step + 0.5) / (steps + 1)), 1.93);
    parent.add(panel);
  }
}

/* ------------------------------------------------------------------------- */
/* District buildings                                                        */
/* ------------------------------------------------------------------------- */

function buildSuburbHouse(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  art: SignArt,
): void {
  const cream = 0xe9dfc4;
  const timber = 0x6b4a30;
  const sage = 0x6f8a68;
  const bodyHeight = 3;
  const top = FLOOR_Y + bodyHeight;

  const body = factory.box(4.9, bodyHeight, 3.9, cream, { roughness: 0.93 });
  body.position.y = FLOOR_Y + bodyHeight / 2;
  parent.add(body);

  for (const x of [-2.38, 2.38]) {
    for (const z of [-1.88, 1.88]) {
      const post = factory.box(0.14, bodyHeight, 0.14, timber, { roughness: 0.92 });
      post.position.set(x, FLOOR_Y + bodyHeight / 2, z);
      parent.add(post);
    }
  }
  const sillBand = factory.box(4.94, 0.16, 3.94, timber, { roughness: 0.92 });
  sillBand.position.y = FLOOR_Y + 0.08;
  parent.add(sillBand);

  const rise = addGableRoof(parent, factory, 5, 4, top, 0.55, sage);
  addGableSteps(parent, factory, 5, top, rise, cream);
  const fascia = factory.box(5, 0.14, 0.14, timber, { roughness: 0.9 });
  fascia.position.set(0, top + 0.04, 2.03);
  parent.add(fascia);

  const door = makeDoor(factory, 0.98, 1.92, 0x8a6339);
  door.position.set(0, FLOOR_Y, 1.97);
  parent.add(door);

  const canopy = factory.box(2.1, 0.1, 0.62, sage, { roughness: 0.9 });
  canopy.position.set(0, FLOOR_Y + 2.2, 2.26);
  canopy.rotation.x = 0.12;
  parent.add(canopy);
  for (const side of [-1, 1] as const) {
    const bracket = factory.box(0.07, 0.07, 0.5, timber, { roughness: 0.9 });
    bracket.position.set(side * 0.88, FLOOR_Y + 2.15, 2.22);
    bracket.rotation.x = 0.55;
    parent.add(bracket);
  }

  for (const x of [-1.65, 1.65]) {
    addFrontWindow(parent, factory, x, FLOOR_Y + 1.42, 0.82, 0.82);
    for (const side of [-1, 1] as const) {
      const shutter = factory.box(0.28, 0.92, 0.06, sage, { roughness: 0.9 });
      shutter.position.set(x + side * 0.62, FLOOR_Y + 1.42, 2.02);
      parent.add(shutter);
    }
    const box = factory.box(0.98, 0.16, 0.22, timber, { roughness: 0.92 });
    box.position.set(x, FLOOR_Y + 0.92, 2.1);
    parent.add(box);
    const colors = [0xe46c6c, 0xf2ba5c, 0xd9e36a];
    for (let flower = 0; flower < 3; flower += 1) {
      const bloom = factory.sphere(0.075, 6, 4, colors[flower]!, { roughness: 0.8 });
      bloom.position.set(x - 0.3 + flower * 0.3, FLOOR_Y + 1.03, 2.12);
      parent.add(bloom);
    }
  }

  addSideWindow(parent, factory, -1, 0.5, FLOOR_Y + 1.45, 0.72, 0.82);
  addSideWindow(parent, factory, 1, -0.2, FLOOR_Y + 1.45, 0.72, 0.82);

  const chimney = factory.box(0.5, 1.3, 0.55, 0x9a6a4e, { roughness: 0.96 });
  chimney.position.set(-1.4, top + 0.85, -0.7);
  parent.add(chimney);

  for (const side of [-1, 1] as const) {
    const lampArm = factory.box(0.06, 0.06, 0.3, timber, { roughness: 0.9 });
    lampArm.position.set(side * 1.15, FLOOR_Y + 2.05, 2.1);
    parent.add(lampArm);
    const lamp = factory.box(0.18, 0.24, 0.18, 0xffdcaa, {
      roughness: 0.4,
      emissive: 0xffc46b,
      emissiveIntensity: 1.2,
    });
    lamp.position.set(side * 1.15, FLOOR_Y + 1.86, 2.28);
    parent.add(lamp);
  }

  const sign = buildSignBoard(factory, art, 2.4);
  sign.position.set(0, FLOOR_Y + 2.56, 2.08);
  parent.add(sign);
}

function buildDowntownBlock(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  art: SignArt,
): void {
  const brick = 0xb4786b;
  const trim = 0xd8c7a8;
  const bodyHeight = 5.6;
  const top = FLOOR_Y + bodyHeight;

  const body = factory.box(4.9, bodyHeight, 3.9, brick, { roughness: 0.94 });
  body.position.y = FLOOR_Y + bodyHeight / 2;
  parent.add(body);

  for (const y of [FLOOR_Y + 1.9, FLOOR_Y + 3.85]) {
    const band = factory.box(4.94, 0.14, 3.94, trim, { roughness: 0.92 });
    band.position.y = y;
    parent.add(band);
  }

  const door = makeDoor(factory, 1.15, 2.25, 0x37474f, 0x2f3a40);
  door.position.set(0, FLOOR_Y, 1.97);
  parent.add(door);
  for (const x of [-1.75, 1.75]) {
    addFrontWindow(parent, factory, x, FLOOR_Y + 1.5, 1.15, 1.25);
    const sill = factory.box(1.3, 0.1, 0.24, trim, { roughness: 0.9 });
    sill.position.set(x, FLOOR_Y + 0.82, 2.06);
    parent.add(sill);
  }

  const awning = factory.box(4.6, 0.12, 0.9, 0x3f6f70, { roughness: 0.9 });
  awning.position.set(0, FLOOR_Y + 2.68, 2.42);
  awning.rotation.x = 0.14;
  parent.add(awning);
  const awningEdge = factory.box(4.65, 0.16, 0.08, 0xf0e2bf, { roughness: 0.9 });
  awningEdge.position.set(0, FLOOR_Y + 2.58, 2.85);
  parent.add(awningEdge);

  for (const x of [-1.45, 0, 1.45]) {
    addFrontWindow(parent, factory, x, FLOOR_Y + 4.62, 0.82, 1.0);
    const railing = factory.box(1.1, 0.05, 0.06, 0x2f3a40, { roughness: 0.8 });
    railing.position.set(x, FLOOR_Y + 4.0, 2.02);
    parent.add(railing);
    const balusterGeometry = factory.boxGeometry(0.04, 0.34, 0.04);
    const balusterMaterial = factory.standard(0x2f3a40, { roughness: 0.8 });
    for (let index = 0; index < 4; index += 1) {
      const baluster = new THREE.Mesh(balusterGeometry, balusterMaterial);
      baluster.position.set(x - 0.42 + index * 0.28, FLOOR_Y + 4.18, 2.02);
      parent.add(baluster);
    }
  }

  // Roof deck, parapet and a small services cluster.
  const roof = factory.box(5, 0.22, 4, 0x8e8274, { roughness: 0.96 });
  roof.position.y = top + 0.1;
  parent.add(roof);
  for (const z of [-1.91, 1.91]) {
    const parapet = factory.box(5, 0.55, 0.18, trim, { roughness: 0.94 });
    parapet.position.set(0, top + 0.36, z);
    parent.add(parapet);
  }
  for (const x of [-2.41, 2.41]) {
    const parapet = factory.box(0.18, 0.55, 3.82, trim, { roughness: 0.94 });
    parapet.position.set(x, top + 0.36, 0);
    parent.add(parapet);
  }
  const stairHut = factory.box(1.7, 1.1, 1.5, 0x9d9081, { roughness: 0.94 });
  stairHut.position.set(-1.15, top + 0.76, -0.7);
  parent.add(stairHut);
  const stairRoof = factory.box(1.85, 0.12, 1.65, 0x6c6357, { roughness: 0.9 });
  stairRoof.position.set(-1.15, top + 1.36, -0.7);
  parent.add(stairRoof);
  const unit = factory.box(0.95, 0.55, 0.75, 0x8d9498, { roughness: 0.8, metalness: 0.2 });
  unit.position.set(1.15, top + 0.48, -0.6);
  parent.add(unit);
  const vent = factory.cylinder(0.14, 0.18, 0.8, 8, 0x767d80, { roughness: 0.85 });
  vent.position.set(1.15, top + 1.0, -0.6);
  parent.add(vent);

  // Vertical neon blade sign on the east corner.
  const blade = factory.box(0.34, 2.0, 0.45, 0x1f3550, { roughness: 0.6 });
  blade.position.set(2.28, FLOOR_Y + 2.9, 2.16);
  parent.add(blade);
  for (let index = 0; index < 4; index += 1) {
    const light = factory.box(0.24, 0.3, 0.5, 0x7fb7ff, {
      roughness: 0.35,
      emissive: 0x5b9dff,
      emissiveIntensity: 1.5,
    });
    light.position.set(2.28, FLOOR_Y + 2.16 + index * 0.46, 2.16);
    parent.add(light);
  }

  addSideWindow(parent, factory, -1, -0.7, FLOOR_Y + 2.9, 0.8, 1.0);
  addSideWindow(parent, factory, 1, 0.6, FLOOR_Y + 2.9, 0.8, 1.0);

  const sign = buildSignBoard(factory, art, 3.1);
  sign.position.set(0, FLOOR_Y + 3.35, 2.06);
  parent.add(sign);
}

function buildIndustrialWarehouse(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  art: SignArt,
): void {
  const steel = 0x9aa0a0;
  const dark = 0x5a6167;
  const bodyHeight = 3.9;
  const top = FLOOR_Y + bodyHeight;

  const body = factory.box(4.9, bodyHeight, 3.9, steel, { roughness: 0.9, metalness: 0.08 });
  body.position.y = FLOOR_Y + bodyHeight / 2;
  parent.add(body);

  // Corrugated ribs on the front and the two visible sides.
  const ribGeometry = factory.boxGeometry(0.06, bodyHeight - 0.3, 0.07);
  const ribMaterial = factory.standard(0x878d8d, { roughness: 0.88, metalness: 0.1 });
  for (let index = 0; index < 12; index += 1) {
    const rib = new THREE.Mesh(ribGeometry, ribMaterial);
    rib.position.set(-2.15 + index * 0.39, FLOOR_Y + bodyHeight / 2, 1.98);
    parent.add(rib);
  }
  for (const side of [-1, 1] as const) {
    for (let index = 0; index < 8; index += 1) {
      const rib = new THREE.Mesh(ribGeometry, ribMaterial);
      rib.position.set(side * 1.98, FLOOR_Y + bodyHeight / 2, -1.65 + index * 0.46);
      rib.rotation.y = Math.PI / 2;
      parent.add(rib);
    }
  }

  // Roll-up cargo door with horizontal slats.
  const doorPanel = factory.box(3.2, 2.9, 0.12, dark, { roughness: 0.85, metalness: 0.15 });
  doorPanel.position.set(0, FLOOR_Y + 1.47, 2.0);
  parent.add(doorPanel);
  const slatMaterial = factory.standard(0x454c51, { roughness: 0.8, metalness: 0.2 });
  for (let index = 0; index < 7; index += 1) {
    const slat = new THREE.Mesh(factory.boxGeometry(3.1, 0.03, 0.03), slatMaterial);
    slat.position.set(0, FLOOR_Y + 0.22 + index * 0.4, 2.07);
    parent.add(slat);
  }
  const header = factory.box(3.5, 0.28, 0.3, 0x6c7377, { roughness: 0.85, metalness: 0.2 });
  header.position.set(0, FLOOR_Y + 3.0, 2.06);
  parent.add(header);

  // Loading dock in the one-metre front apron.
  const dock = factory.box(4.2, 0.42, 1.0, 0x8f8779, { roughness: 0.96 });
  dock.position.set(0, 0.21, 2.46);
  parent.add(dock);
  const dockStripe = factory.box(4.2, 0.06, 0.1, 0xe2b33c, { roughness: 0.8 });
  dockStripe.position.set(0, 0.45, 2.92);
  parent.add(dockStripe);
  for (let index = 0; index < 6; index += 1) {
    const stripe = factory.box(0.36, 0.05, 0.1, index % 2 === 0 ? 0x2e2e2e : 0xe2b33c, {
      roughness: 0.8,
    });
    stripe.position.set(-1.8 + index * 0.72, 0.45, 2.98);
    parent.add(stripe);
  }

  // Roof deck, vents and a flue stack.
  const roof = factory.box(5, 0.22, 4, 0x7c8282, { roughness: 0.9, metalness: 0.1 });
  roof.position.y = top + 0.1;
  parent.add(roof);
  const ventBox = factory.box(1.0, 0.7, 0.85, 0x8b9191, { roughness: 0.85, metalness: 0.1 });
  ventBox.position.set(-1.3, top + 0.55, 0.4);
  parent.add(ventBox);
  const flue = factory.cylinder(0.26, 0.3, 2.1, 10, 0x9b9383, { roughness: 0.9 });
  flue.position.set(1.75, top + 1.15, -0.75);
  parent.add(flue);
  const flueBand = factory.cylinder(0.32, 0.32, 0.22, 10, 0xb5523f, { roughness: 0.8 });
  flueBand.position.set(1.75, top + 1.85, -0.75);
  parent.add(flueBand);

  addFrontWindow(parent, factory, -1.75, FLOOR_Y + 3.45, 0.7, 0.45);
  addFrontWindow(parent, factory, 1.75, FLOOR_Y + 3.45, 0.7, 0.45);
  addSideWindow(parent, factory, -1, 0.8, FLOOR_Y + 2.9, 0.7, 0.55);
  addSideWindow(parent, factory, 1, -0.6, FLOOR_Y + 2.9, 0.7, 0.55);

  const sign = buildSignBoard(factory, art, 3.6);
  sign.position.set(0, FLOOR_Y + 3.42, 2.08);
  parent.add(sign);
}

function buildHighlandsVilla(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  art: SignArt,
): void {
  const stone = 0xa79a82;
  const plaster = 0xf1e7d3;
  const timber = 0x7c5a3c;
  const roofColor = 0x5c4a3f;
  const lowerHeight = 1.05;
  const upperHeight = 2.65;
  const top = FLOOR_Y + lowerHeight + upperHeight;

  const base = factory.box(4.9, lowerHeight, 3.9, stone, { roughness: 0.97 });
  base.position.y = FLOOR_Y + lowerHeight / 2;
  parent.add(base);

  const upper = factory.box(4.9, upperHeight, 3.9, plaster, { roughness: 0.93 });
  upper.position.y = FLOOR_Y + lowerHeight + upperHeight / 2;
  parent.add(upper);

  const beamMaterial = factory.standard(timber, { roughness: 0.92 });
  for (const z of [-1.91, 1.91]) {
    const beam = new THREE.Mesh(factory.boxGeometry(4.94, 0.16, 0.1), beamMaterial);
    beam.position.set(0, FLOOR_Y + lowerHeight + 0.06, z);
    parent.add(beam);
    const upperBeam = new THREE.Mesh(factory.boxGeometry(4.94, 0.12, 0.1), beamMaterial);
    upperBeam.position.set(0, top - 0.1, z);
    parent.add(upperBeam);
  }
  for (const x of [-2.38, 2.38]) {
    for (const z of [-1.88, 1.88]) {
      const post = new THREE.Mesh(factory.boxGeometry(0.14, upperHeight, 0.14), beamMaterial);
      post.position.set(x, FLOOR_Y + lowerHeight + upperHeight / 2, z);
      parent.add(post);
    }
  }

  const rise = addGableRoof(parent, factory, 5, 4, top, 0.62, roofColor);
  addGableSteps(parent, factory, 5, top, rise, plaster);

  const door = makeDoor(factory, 1.0, 2.1, 0x6f4f33);
  door.position.set(0, FLOOR_Y, 1.97);
  parent.add(door);

  // Balcony above the door, inside the front apron.
  const balcony = factory.box(4.2, 0.14, 0.66, timber, { roughness: 0.92 });
  balcony.position.set(0, FLOOR_Y + 2.4, 2.28);
  parent.add(balcony);
  const railTop = factory.box(4.2, 0.08, 0.08, timber, { roughness: 0.9 });
  railTop.position.set(0, FLOOR_Y + 3.2, 2.58);
  parent.add(railTop);
  const balusterGeometry = factory.boxGeometry(0.06, 0.76, 0.06);
  for (let index = 0; index < 11; index += 1) {
    const baluster = new THREE.Mesh(balusterGeometry, beamMaterial);
    baluster.position.set(-1.9 + index * 0.38, FLOOR_Y + 2.82, 2.58);
    parent.add(baluster);
  }
  const balconyDoor = makeDoor(factory, 0.85, 1.9, 0x6f4f33);
  balconyDoor.position.set(0.4, FLOOR_Y + 1.05, 1.9);
  parent.add(balconyDoor);

  for (const x of [-1.5, 1.5]) {
    addFrontWindow(parent, factory, x, FLOOR_Y + 1.65, 0.85, 0.8);
    const shutter = factory.box(0.3, 0.9, 0.06, timber, { roughness: 0.9 });
    shutter.position.set(x, FLOOR_Y + 1.65, 2.0);
    parent.add(shutter);
  }
  addSideWindow(parent, factory, -1, 0.4, FLOOR_Y + 2.2, 0.8, 0.9);
  addSideWindow(parent, factory, 1, -0.5, FLOOR_Y + 2.2, 0.8, 0.9);

  const chimney = factory.box(0.6, 1.6, 0.62, stone, { roughness: 0.97 });
  chimney.position.set(-1.75, top + 0.75, -1.1);
  parent.add(chimney);
  const chimneyCap = factory.box(0.72, 0.12, 0.74, 0x8a7561, { roughness: 0.94 });
  chimneyCap.position.set(-1.75, top + 1.59, -1.1);
  parent.add(chimneyCap);

  // Chalet name board mounted on the gable, clear of the balcony below.
  const sign = buildSignBoard(factory, art, 2.6);
  sign.position.set(0, top + rise * 0.42, 2.06);
  parent.add(sign);
}

function buildAirportTerminal(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  art: SignArt,
): void {
  const wall = 0xdde3e6;
  const glass = 0x8ec8db;
  const bodyHeight = 3.8;
  const top = FLOOR_Y + bodyHeight;

  const body = factory.box(4.9, bodyHeight, 3.9, wall, { roughness: 0.88, metalness: 0.05 });
  body.position.y = FLOOR_Y + bodyHeight / 2;
  parent.add(body);

  // Glazed strip around the front and sides.
  const glassMaterial = factory.standard(glass, {
    roughness: 0.25,
    metalness: 0.15,
    emissive: 0x4fa8c8,
    emissiveIntensity: 0.55,
  });
  const frontGlass = new THREE.Mesh(factory.boxGeometry(4.6, 1.0, 0.06), glassMaterial);
  frontGlass.position.set(0, FLOOR_Y + 1.7, 1.98);
  parent.add(frontGlass);
  for (const side of [-1, 1] as const) {
    const sideGlass = new THREE.Mesh(factory.boxGeometry(0.06, 1.0, 3.5), glassMaterial);
    sideGlass.position.set(side * 1.98, FLOOR_Y + 1.7, 0);
    parent.add(sideGlass);
  }
  const mullionMaterial = factory.standard(0x8fa6b0, { roughness: 0.5, metalness: 0.3 });
  for (let index = 0; index < 6; index += 1) {
    const mullion = new THREE.Mesh(factory.boxGeometry(0.05, 1.05, 0.07), mullionMaterial);
    mullion.position.set(-2.0 + index * 0.8, FLOOR_Y + 1.7, 2.02);
    parent.add(mullion);
  }

  const cargoDoor = factory.box(2.9, 2.4, 0.14, 0x7b8a92, { roughness: 0.75, metalness: 0.2 });
  cargoDoor.position.set(-0.4, FLOOR_Y + 1.22, 2.0);
  parent.add(cargoDoor);
  const cargoFrame = factory.box(3.15, 2.65, 0.09, 0x5a6a72, { roughness: 0.7, metalness: 0.25 });
  cargoFrame.position.set(-0.4, FLOOR_Y + 1.33, 1.96);
  parent.add(cargoFrame);
  const door = makeDoor(factory, 0.95, 2.1, 0x495a63, 0x3a474e);
  door.position.set(1.85, FLOOR_Y, 1.97);
  parent.add(door);

  const canopy = factory.box(4.4, 0.12, 1.05, 0x6f8792, { roughness: 0.85, metalness: 0.15 });
  canopy.position.set(0, FLOOR_Y + 2.8, 2.42);
  canopy.rotation.x = 0.1;
  parent.add(canopy);
  const canopyEdge = factory.box(4.5, 0.18, 0.09, 0x9fb2ba, { roughness: 0.8, metalness: 0.2 });
  canopyEdge.position.set(0, FLOOR_Y + 2.72, 2.92);
  parent.add(canopyEdge);

  const roof = factory.box(5, 0.2, 4, 0x9aa3a8, { roughness: 0.9, metalness: 0.1 });
  roof.position.y = top + 0.1;
  parent.add(roof);

  // Rooftop control cab.
  const towerBase = factory.box(1.8, 1.2, 1.8, 0xd3dbdf, { roughness: 0.85 });
  towerBase.position.set(1.15, top + 0.7, -0.65);
  parent.add(towerBase);
  const cab = factory.box(1.5, 0.85, 1.5, 0x8ec8db, {
    roughness: 0.3,
    metalness: 0.2,
    emissive: 0x4fa8c8,
    emissiveIntensity: 0.4,
  });
  cab.position.set(1.15, top + 1.72, -0.65);
  parent.add(cab);
  const cabRoof = factory.box(1.62, 0.12, 1.62, 0x6a757b, { roughness: 0.85 });
  cabRoof.position.set(1.15, top + 2.2, -0.65);
  parent.add(cabRoof);
  const antenna = factory.cylinder(0.04, 0.05, 0.9, 6, 0x59646a, { roughness: 0.7 });
  antenna.position.set(1.15, top + 2.7, -0.65);
  parent.add(antenna);
  const beacon = factory.sphere(0.09, 6, 4, 0xffb14d, {
    roughness: 0.3,
    emissive: 0xff9b2d,
    emissiveIntensity: 1.8,
  });
  beacon.position.set(1.15, top + 3.16, -0.65);
  parent.add(beacon);

  addSideWindow(parent, factory, -1, 0.9, FLOOR_Y + 2.95, 0.75, 0.6);
  addSideWindow(parent, factory, 1, -0.3, FLOOR_Y + 2.95, 0.75, 0.6);

  const sign = buildSignBoard(factory, art, 3.4);
  sign.position.set(0, FLOOR_Y + 3.24, 2.08);
  parent.add(sign);
}

function buildIslandCottage(
  parent: THREE.Group,
  factory: PrimitiveFactory,
  art: SignArt,
): void {
  const white = 0xf2ead9;
  const red = 0xb5523f;
  const stone = 0x9a9184;
  const bodyHeight = 2.7;
  const top = FLOOR_Y + bodyHeight;

  const body = factory.box(4.9, bodyHeight, 3.9, white, { roughness: 0.93 });
  body.position.y = FLOOR_Y + bodyHeight / 2;
  parent.add(body);

  const baseBand = factory.box(4.94, 0.5, 3.94, stone, { roughness: 0.97 });
  baseBand.position.y = FLOOR_Y + 0.25;
  parent.add(baseBand);

  const rise = addGableRoof(parent, factory, 5, 4, top, 0.58, red);
  addGableSteps(parent, factory, 5, top, rise, white);

  // Door faces the bridge: the cottage is south of its delivery front.
  const door = makeDoor(factory, 0.98, 2.05, 0x5f7180);
  door.position.set(0, FLOOR_Y, 1.97);
  parent.add(door);
  for (const x of [-1.65, 1.65]) {
    addFrontWindow(parent, factory, x, FLOOR_Y + 1.5, 0.72, 0.78);
    const shutter = factory.box(0.26, 0.86, 0.06, 0x4f6b78, { roughness: 0.9 });
    shutter.position.set(x, FLOOR_Y + 1.5, 2.0);
    parent.add(shutter);
  }
  addSideWindow(parent, factory, -1, 0.4, FLOOR_Y + 1.55, 0.7, 0.8);

  // Attached lighthouse tower, kept inside the 5 x 4 footprint.
  const tower = new THREE.Group();
  tower.name = 'expansion:island-tower';
  parent.add(tower);
  const lowerTower = factory.cylinder(0.82, 0.98, 2.58, 14, white, { roughness: 0.85 });
  lowerTower.position.set(1.45, FLOOR_Y + 1.29, -0.35);
  tower.add(lowerTower);
  const band = factory.cylinder(0.86, 0.9, 0.42, 14, red, { roughness: 0.8 });
  band.position.set(1.45, FLOOR_Y + 2.79, -0.35);
  tower.add(band);
  const upperTower = factory.cylinder(0.66, 0.82, 2.2, 14, white, { roughness: 0.85 });
  upperTower.position.set(1.45, FLOOR_Y + 4.1, -0.35);
  tower.add(upperTower);
  const gallery = factory.cylinder(1.0, 1.0, 0.2, 14, 0x3c4650, {
    roughness: 0.6,
    metalness: 0.3,
  });
  gallery.position.set(1.45, FLOOR_Y + 5.26, -0.35);
  tower.add(gallery);
  const lantern = factory.cylinder(0.6, 0.6, 0.85, 12, 0xffd68a, {
    roughness: 0.35,
    emissive: 0xffb347,
    emissiveIntensity: 1.8,
  });
  lantern.position.set(1.45, FLOOR_Y + 5.8, -0.35);
  tower.add(lantern);
  const lanternRoof = factory.cone(0.78, 0.75, 12, red, { roughness: 0.82 });
  lanternRoof.position.set(1.45, FLOOR_Y + 6.6, -0.35);
  tower.add(lanternRoof);
  const finial = factory.sphere(0.12, 8, 6, 0x3c4650, { metalness: 0.4, roughness: 0.5 });
  finial.position.set(1.45, FLOOR_Y + 7.05, -0.35);
  tower.add(finial);
  const warmLight = new THREE.PointLight(0xffc46b, 9, 17, 1.8);
  warmLight.position.set(1.45, FLOOR_Y + 5.8, -0.35);
  tower.add(warmLight);

  // Chimney and life rings.
  const chimney = factory.box(0.45, 0.7, 0.5, stone, { roughness: 0.97 });
  chimney.position.set(-1.65, top + 0.55, -1.0);
  parent.add(chimney);
  const ringWhite = factory.torus(0.34, 0.09, 0xf3efe3, {});
  ringWhite.rotation.y = Math.PI / 2;
  ringWhite.position.set(2.36, FLOOR_Y + 1.5, 0.9);
  parent.add(ringWhite);
  const ringRed = factory.torus(0.34, 0.09, 0xb5523f, {});
  ringRed.rotation.y = Math.PI / 2;
  ringRed.position.set(2.36, FLOOR_Y + 1.5, 0.3);
  parent.add(ringRed);

  // Front name board (faces the bridge) and a second board on the seaward wall
  // so the district is legible from the town-side camera as well.
  const frontSign = buildSignBoard(factory, art, 2.7);
  frontSign.position.set(0, FLOOR_Y + 2.38, 2.07);
  parent.add(frontSign);
  const backSign = buildSignBoard(factory, art, 3.2);
  backSign.position.set(0, FLOOR_Y + 2.05, -2.06);
  parent.add(backSign);
}

/* ------------------------------------------------------------------------- */
/* Delivery fronts and gateways                                              */
/* ------------------------------------------------------------------------- */

function buildDeliveryFront(
  ctx: ExpansionContext,
  district: ExpansionDistrict,
  baseY: number,
): void {
  const { factory, scene } = ctx;
  const front = district.front;
  const approach = district.water ? 1 : -1;
  const ground = surfaceY(front.x, front.z);

  addTerrainDisc(
    ctx,
    front.x,
    front.z,
    district.water ? 1.5 : 1.45,
    0xcdbfa3,
    district.water ? 0.035 : 0.1,
    24,
  );

  const dropPad = factory.cylinder(
    0.55,
    0.62,
    0.1,
    16,
    district.accent,
    { roughness: 0.55, emissive: district.accent, emissiveIntensity: 0.32 },
  );
  dropPad.name = `expansion:delivery-front:${district.id}`;
  dropPad.position.set(front.x, ground + (district.water ? 0.1 : 0.16), front.z);
  scene.add(dropPad);

  const stoopTop = FLOOR_Y + baseY;
  const stoopHeight = Math.max(0.24, stoopTop - (ground - 0.35));
  const stoop = factory.box(2.5, stoopHeight, 1.05, 0x9c9486, { roughness: 0.96 });
  stoop.position.set(
    front.x,
    stoopTop - stoopHeight / 2,
    front.z + approach * 0.5,
  );
  stoop.receiveShadow = true;
  stoop.castShadow = true;
  scene.add(stoop);
  const stoopEdge = factory.box(2.5, 0.06, 0.12, district.accent, {
    roughness: 0.6,
    emissive: district.accent,
    emissiveIntensity: 0.25,
  });
  stoopEdge.position.set(
    front.x,
    stoopTop + 0.01,
    front.z + approach * 0.53,
  );
  scene.add(stoopEdge);

  // Two lantern posts flank the delivery front without entering the roadway.
  for (const side of [-1, 1] as const) {
    const x = front.x + side * 2.75;
    const z = front.z + approach * 0.3;
    const postGround = surfaceY(x, z);
    const post = factory.cylinder(0.055, 0.075, 2.0, 6, 0x5b4632, { roughness: 0.9 });
    post.position.set(x, postGround + 1.0, z);
    scene.add(post);
    const arm = factory.box(0.05, 0.05, 0.28, 0x5b4632, { roughness: 0.9 });
    arm.position.set(x, postGround + 2.02, z + approach * 0.12);
    scene.add(arm);
    const lantern = factory.box(0.22, 0.3, 0.22, 0xffdcaa, {
      roughness: 0.35,
      emissive: 0xffc46b,
      emissiveIntensity: 1.3,
    });
    lantern.position.set(x, postGround + 1.86, z + approach * 0.26);
    scene.add(lantern);
    const cap = factory.cone(0.2, 0.16, 4, 0x4b4036, { roughness: 0.9 });
    cap.position.set(x, postGround + 2.06, z + approach * 0.26);
    cap.rotation.y = Math.PI / 4;
    scene.add(cap);
  }

  buildPostSign(
    ctx,
    districtArt(ctx, district),
    front.x + (district.water ? 4.2 : 4.3),
    front.z + approach * -0.2,
    district.water ? Math.PI : 0,
    2.1,
  );
  ctx.fronts.push(front);
}

/** Samples a built road a fixed distance back from its district end. */
function pointBeforeRoadEnd(
  samples: readonly THREE.Vector3[],
  distanceFromEnd: number,
): { x: number; z: number; tx: number; tz: number } | null {
  if (samples.length < 2) return null;
  let total = 0;
  for (let index = 1; index < samples.length; index += 1) {
    const from = samples[index - 1]!;
    const to = samples[index]!;
    total += Math.hypot(to.x - from.x, to.z - from.z);
  }
  let remaining = Math.max(0, total - distanceFromEnd);
  for (let index = 1; index < samples.length; index += 1) {
    const from = samples[index - 1]!;
    const to = samples[index]!;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    if (remaining <= length) {
      const t = remaining / length;
      return {
        x: from.x + dx * t,
        z: from.z + dz * t,
        tx: dx / length,
        tz: dz / length,
      };
    }
    remaining -= length;
  }
  const last = samples[samples.length - 1]!;
  const previous = samples[samples.length - 2]!;
  const dx = last.x - previous.x;
  const dz = last.z - previous.z;
  const length = Math.hypot(dx, dz) || 1;
  return { x: last.x, z: last.z, tx: dx / length, tz: dz / length };
}

function buildGatewaySign(
  ctx: ExpansionContext,
  district: ExpansionDistrict,
  road: BuiltRoad,
): void {
  const { factory, scene } = ctx;
  const info = pointBeforeRoadEnd(road.samples, 8.5);
  if (info === null) return;
  const yaw = Math.atan2(info.tx, info.tz);
  const perpendicularX = -info.tz;
  const perpendicularZ = info.tx;
  const art = districtArt(ctx, district);
  const boardWidth = road.spec.width + 1.5;
  const postOffset = boardWidth / 2 - 0.1;

  const leftX = info.x + perpendicularX * postOffset;
  const leftZ = info.z + perpendicularZ * postOffset;
  const rightX = info.x - perpendicularX * postOffset;
  const rightZ = info.z - perpendicularZ * postOffset;
  const leftGround = surfaceY(leftX, leftZ);
  const rightGround = surfaceY(rightX, rightZ);
  const crossbarY = Math.max(leftGround, rightGround) + 3.35;
  const boardHeight = boardWidth / art.aspect;

  const board = buildSignBoard(factory, art, boardWidth);
  board.position.set(info.x, crossbarY + 0.1 + boardHeight / 2, info.z);
  board.rotation.y = yaw;
  scene.add(board);

  const beam = factory.box(boardWidth + 0.12, 0.18, 0.18, 0x5b4632, { roughness: 0.9 });
  beam.position.set(info.x, crossbarY, info.z);
  beam.rotation.y = yaw;
  scene.add(beam);

  const posts: Array<{ x: number; z: number; ground: number }> = [
    { x: leftX, z: leftZ, ground: leftGround },
    { x: rightX, z: rightZ, ground: rightGround },
  ];
  for (const post of posts) {
    const height = Math.max(0.4, crossbarY - post.ground + 0.1);
    const mesh = factory.cylinder(0.11, 0.15, height, 8, 0x5b4632, { roughness: 0.9 });
    mesh.position.set(post.x, post.ground + height / 2, post.z);
    scene.add(mesh);
    const cap = factory.cylinder(0.17, 0.12, 0.14, 8, 0x3f3225, { roughness: 0.9 });
    cap.position.set(post.x, post.ground + height + 0.05, post.z);
    scene.add(cap);
  }
}

/* ------------------------------------------------------------------------- */
/* Depot junction and wayfinding                                             */
/* ------------------------------------------------------------------------- */

function buildDepotJunction(ctx: ExpansionContext): void {
  const { factory, scene } = ctx;
  addTerrainDisc(ctx, EXPANSION_DEPOT.x, EXPANSION_DEPOT.z, 3.4, 0xc2b59b, 0.06, 32);

  // Low bollard ring marks the junction without narrowing the road mouths.
  for (let index = 0; index < 6; index += 1) {
    const angle = (index / 6) * TWO_PI + Math.PI / 6;
    const x = EXPANSION_DEPOT.x + Math.cos(angle) * 3.15;
    const z = EXPANSION_DEPOT.z + Math.sin(angle) * 3.15;
    if (!propClear(ctx, x, z, 0.4)) continue;
    const ground = surfaceY(x, z);
    const bollard = factory.cylinder(0.14, 0.17, 0.8, 8, 0x4a5054, {
      roughness: 0.6,
      metalness: 0.25,
    });
    bollard.position.set(x, ground + 0.4, z);
    scene.add(bollard);
    const ring = factory.cylinder(0.15, 0.15, 0.07, 8, 0xd9c49a, { roughness: 0.7 });
    ring.position.set(x, ground + 0.72, z);
    scene.add(ring);
  }

  const art = makeSignArt(
    ctx,
    'depot-junction',
    'Depot Junction',
    '#ffd479',
    'Districts · island bridge',
    0xffd479,
  );
  buildPostSign(ctx, art, EXPANSION_DEPOT.x + 4.8, EXPANSION_DEPOT.z + 1.5, 0, 2.7);
}

function buildWayfinding(ctx: ExpansionContext): void {
  const island = findDistrict('island');
  buildPostSign(ctx, districtArt(ctx, island), 5.6, 10.6, 0, 2.2);
}

/* ------------------------------------------------------------------------- */
/* Props and district dressing                                               */
/* ------------------------------------------------------------------------- */

function addTree(
  ctx: ExpansionContext,
  x: number,
  z: number,
  scale = 1,
  tone = 0x5e7f4b,
): void {
  if (!propClear(ctx, x, z, 0.8 * scale)) return;
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:tree';
  group.position.set(x, surfaceY(x, z), z);
  group.scale.setScalar(scale);
  const trunk = factory.cylinder(0.15, 0.24, 1.7, 7, 0x6b4a30, { roughness: 0.96 });
  trunk.position.y = 0.85;
  group.add(trunk);
  const crown = factory.icosahedron(1.0, tone, { flatShading: true, roughness: 1 });
  crown.scale.set(1, 0.8, 1);
  crown.position.y = 2.15;
  group.add(crown);
  const crownSmall = factory.icosahedron(0.72, tone, { flatShading: true, roughness: 1 });
  crownSmall.scale.set(1, 0.82, 1);
  crownSmall.position.set(0.5, 2.75, 0.25);
  group.add(crownSmall);
  scene.add(group);
}

function addPine(ctx: ExpansionContext, x: number, z: number, scale = 1): void {
  if (!propClear(ctx, x, z, 0.7 * scale)) return;
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:pine';
  group.position.set(x, surfaceY(x, z), z);
  group.scale.setScalar(scale);
  const trunk = factory.cylinder(0.13, 0.2, 1.5, 6, 0x5a3e29, { roughness: 0.97 });
  trunk.position.y = 0.75;
  group.add(trunk);
  const tones = [0x3f6044, 0x48704c, 0x537c53];
  for (let index = 0; index < 3; index += 1) {
    const cone = factory.cone(1.15 - index * 0.26, 1.25, 8, tones[index]!, {
      flatShading: true,
      roughness: 1,
    });
    cone.position.y = 1.5 + index * 0.72;
    group.add(cone);
  }
  scene.add(group);
}

function addBush(
  ctx: ExpansionContext,
  x: number,
  z: number,
  scale = 1,
  tone = 0x557a46,
): void {
  if (!propClear(ctx, x, z, 0.6 * scale)) return;
  const { factory, scene } = ctx;
  const bush = factory.icosahedron(0.62, tone, { flatShading: true, roughness: 1 });
  bush.scale.set(scale, scale * 0.76, scale);
  bush.position.set(x, surfaceY(x, z) + 0.34 * scale, z);
  bush.name = 'expansion:bush';
  scene.add(bush);
}

function addFlowerBed(ctx: ExpansionContext, x: number, z: number, rotation: number): void {
  if (!propClear(ctx, x, z, 0.8)) return;
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:flower-bed';
  group.position.set(x, surfaceY(x, z), z);
  group.rotation.y = rotation;
  const border = factory.box(1.6, 0.24, 1.0, 0x8d7a5d, { roughness: 0.96 });
  border.position.y = 0.12;
  group.add(border);
  const soil = factory.box(1.4, 0.1, 0.8, 0x5e4630, { roughness: 1 });
  soil.position.y = 0.24;
  group.add(soil);
  const colors = [0xe46c6c, 0xf2ba5c, 0xd9e36a, 0xd78ae0];
  for (let index = 0; index < 5; index += 1) {
    const bloom = factory.sphere(0.09, 6, 4, colors[index % colors.length]!, {
      roughness: 0.75,
    });
    bloom.position.set(-0.52 + (index % 3) * 0.5, 0.36, index < 3 ? -0.18 : 0.2);
    group.add(bloom);
  }
  scene.add(group);
}

function addBench(ctx: ExpansionContext, x: number, z: number, rotation: number): void {
  if (!propClear(ctx, x, z, 0.6)) return;
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:bench';
  group.position.set(x, surfaceY(x, z), z);
  group.rotation.y = rotation;
  const seat = factory.box(1.7, 0.1, 0.48, 0x8a6a45, { roughness: 0.92 });
  seat.position.y = 0.46;
  group.add(seat);
  const back = factory.box(1.7, 0.42, 0.08, 0x8a6a45, { roughness: 0.92 });
  back.position.set(0, 0.78, -0.21);
  group.add(back);
  for (const side of [-1, 1] as const) {
    const leg = factory.box(0.1, 0.46, 0.42, 0x4c4a46, { roughness: 0.6, metalness: 0.3 });
    leg.position.set(side * 0.68, 0.23, 0);
    group.add(leg);
  }
  scene.add(group);
}

function addLampPost(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.4)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const group = new THREE.Group();
  group.name = 'expansion:lamp';
  group.position.set(x, ground, z);
  const base = factory.cylinder(0.16, 0.22, 0.2, 8, 0x4f4f4d, {
    roughness: 0.7,
    metalness: 0.2,
  });
  base.position.y = 0.1;
  group.add(base);
  const post = factory.cylinder(0.06, 0.08, 2.5, 8, 0x565a5c, {
    roughness: 0.6,
    metalness: 0.2,
  });
  post.position.y = 1.35;
  group.add(post);
  const housing = factory.box(0.26, 0.36, 0.26, 0x3f4447, { roughness: 0.6, metalness: 0.2 });
  housing.position.y = 2.62;
  group.add(housing);
  const glow = factory.box(0.2, 0.26, 0.2, 0xffe1a8, {
    roughness: 0.35,
    emissive: 0xffc46b,
    emissiveIntensity: 1.5,
  });
  glow.position.y = 2.6;
  group.add(glow);
  const cap = factory.cone(0.2, 0.14, 4, 0x2f3437, { roughness: 0.7 });
  cap.position.y = 2.78;
  cap.rotation.y = Math.PI / 4;
  group.add(cap);
  scene.add(group);
}

function addFence(
  ctx: ExpansionContext,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  style: 'picket' | 'stone' | 'timber',
): void {
  const samples = [
    { x: fromX, z: fromZ },
    { x: (fromX + toX) / 2, z: (fromZ + toZ) / 2 },
    { x: toX, z: toZ },
  ];
  for (const sample of samples) {
    if (!propClear(ctx, sample.x, sample.z, 0.35)) return;
  }
  const { factory, scene } = ctx;
  const distance = Math.hypot(toX - fromX, toZ - fromZ);
  if (distance < 0.5) return;
  const yaw = Math.atan2(toX - fromX, toZ - fromZ);
  const middleX = (fromX + toX) / 2;
  const middleZ = (fromZ + toZ) / 2;
  const ground = surfaceY(middleX, middleZ);
  const group = new THREE.Group();
  group.name = 'expansion:fence';
  group.position.set(middleX, ground, middleZ);
  group.rotation.y = yaw;

  if (style === 'stone') {
    const wall = factory.box(0.34, 0.72, distance, 0x8d8679, { roughness: 0.98 });
    wall.position.y = 0.36;
    group.add(wall);
    const cap = factory.box(0.42, 0.1, distance, 0x9d9688, { roughness: 0.96 });
    cap.position.y = 0.77;
    group.add(cap);
  } else {
    const material = factory.standard(style === 'picket' ? 0xd9d2c1 : 0x7b6242, {
      roughness: 0.92,
    });
    const postCount = Math.max(2, Math.round(distance / 1.2));
    for (let index = 0; index <= postCount; index += 1) {
      const t = index / postCount;
      const post = new THREE.Mesh(factory.boxGeometry(0.1, 1.0, 0.1), material);
      post.position.set(0, 0.5, -distance / 2 + t * distance);
      group.add(post);
    }
    for (const y of [0.48, 0.86]) {
      const rail = new THREE.Mesh(factory.boxGeometry(0.06, 0.08, distance), material);
      rail.position.set(0, y, 0);
      group.add(rail);
    }
    if (style === 'picket') {
      const picketCount = Math.max(2, Math.round(distance / 0.42));
      const picketGeometry = factory.boxGeometry(0.055, 0.82, 0.05);
      for (let index = 0; index <= picketCount; index += 1) {
        const t = index / picketCount;
        const picket = new THREE.Mesh(picketGeometry, material);
        picket.position.set(0, 0.43, -distance / 2 + t * distance);
        group.add(picket);
      }
    }
  }
  scene.add(group);
}

function addCrateStack(
  ctx: ExpansionContext,
  x: number,
  z: number,
  count: number,
  seed: number,
): void {
  const { factory, scene } = ctx;
  let placed = 0;
  for (let index = 0; index < count; index += 1) {
    const angle = seed * 1.7 + index * 2.1;
    const offsetX = Math.cos(angle) * (0.55 + (index % 2) * 0.35);
    const offsetZ = Math.sin(angle) * (0.55 + (index % 2) * 0.35);
    const px = x + offsetX;
    const pz = z + offsetZ;
    if (!propClear(ctx, px, pz, 0.5)) continue;
    const size = 0.62 + ((seed + index * 7) % 5) * 0.07;
    const ground = surfaceY(px, pz);
    const crate = factory.box(size, size * 0.82, size, 0xa9793f, { roughness: 0.93 });
    crate.name = 'expansion:crate';
    crate.position.set(px, ground + size * 0.41 + (index % 3) * 0.0, pz);
    crate.rotation.y = angle * 0.5;
    scene.add(crate);
    const band = factory.box(size * 1.04, size * 0.07, size * 1.04, 0x6f4f2d, {
      roughness: 0.9,
    });
    band.position.y = size * 0.14;
    crate.add(band);
    placed += 1;
  }
  if (placed === 0) return;
}

function addBarrels(
  ctx: ExpansionContext,
  x: number,
  z: number,
  count: number,
  seed: number,
): void {
  const { factory, scene } = ctx;
  for (let index = 0; index < count; index += 1) {
    const angle = seed + index * 2.3;
    const px = x + Math.cos(angle) * (index === 0 ? 0 : 0.72);
    const pz = z + Math.sin(angle) * (index === 0 ? 0 : 0.72);
    if (!propClear(ctx, px, pz, 0.4)) continue;
    const ground = surfaceY(px, pz);
    const barrel = factory.cylinder(0.34, 0.38, 0.82, 10, 0x7a5433, { roughness: 0.92 });
    barrel.name = 'expansion:barrel';
    barrel.position.set(px, ground + 0.41, pz);
    scene.add(barrel);
    const top = factory.cylinder(0.3, 0.3, 0.06, 10, 0x5c3c24, { roughness: 0.9 });
    top.position.set(px, ground + 0.84, pz);
    scene.add(top);
  }
}

function addTrafficCone(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.3)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const base = factory.box(0.4, 0.06, 0.4, 0x2f2f2f, { roughness: 0.9 });
  base.position.set(x, ground + 0.03, z);
  scene.add(base);
  const cone = factory.cone(0.18, 0.62, 8, 0xe27a35, { roughness: 0.85 });
  cone.position.set(x, ground + 0.35, z);
  cone.name = 'expansion:cone';
  scene.add(cone);
  const stripe = factory.cylinder(0.12, 0.15, 0.1, 8, 0xf2efe4, { roughness: 0.8 });
  stripe.position.set(x, ground + 0.36, z);
  scene.add(stripe);
}

function addPlanter(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.6)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const pot = factory.box(0.9, 0.55, 0.9, 0x9a8d77, { roughness: 0.96 });
  pot.position.set(x, ground + 0.275, z);
  scene.add(pot);
  const bush = factory.icosahedron(0.42, 0x5c7f4a, { flatShading: true, roughness: 1 });
  bush.position.set(x, ground + 0.72, z);
  scene.add(bush);
  for (let index = 0; index < 3; index += 1) {
    const bloom = factory.sphere(0.07, 6, 4, index % 2 === 0 ? 0xe46c6c : 0xf2ba5c, {
      roughness: 0.8,
    });
    const angle = (index / 3) * TWO_PI;
    bloom.position.set(x + Math.cos(angle) * 0.22, ground + 0.9, z + Math.sin(angle) * 0.22);
    scene.add(bloom);
  }
}

function addMailbox(ctx: ExpansionContext, x: number, z: number, rotation: number): void {
  if (!propClear(ctx, x, z, 0.3)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const group = new THREE.Group();
  group.name = 'expansion:mailbox';
  group.position.set(x, ground, z);
  group.rotation.y = rotation;
  const post = factory.box(0.1, 1.1, 0.1, 0x6b4a30, { roughness: 0.92 });
  post.position.y = 0.55;
  group.add(post);
  const box = factory.box(0.36, 0.3, 0.46, 0x3e6d7c, { roughness: 0.7, metalness: 0.1 });
  box.position.y = 1.25;
  group.add(box);
  const flag = factory.box(0.03, 0.22, 0.12, 0xd9c49a, { roughness: 0.8 });
  flag.position.set(0.2, 1.34, 0.1);
  group.add(flag);
  scene.add(group);
}

function addForklift(ctx: ExpansionContext, x: number, z: number, rotation: number): void {
  if (!propClear(ctx, x, z, 1.0)) return;
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:forklift';
  group.position.set(x, surfaceY(x, z), z);
  group.rotation.y = rotation;
  const body = factory.box(1.1, 0.6, 1.7, 0xd7a52f, { roughness: 0.78, metalness: 0.15 });
  body.position.y = 0.55;
  group.add(body);
  const counterweight = factory.box(1.1, 0.55, 0.5, 0x9a7a25, { roughness: 0.85 });
  counterweight.position.set(0, 0.62, -0.75);
  group.add(counterweight);
  const seat = factory.box(0.55, 0.18, 0.5, 0x33383a, { roughness: 0.9 });
  seat.position.set(0, 0.92, -0.15);
  group.add(seat);
  const mast = factory.box(0.12, 1.8, 0.12, 0x4a4f52, { roughness: 0.6, metalness: 0.3 });
  mast.position.set(-0.42, 1.35, 0.85);
  group.add(mast);
  const mastSecond = factory.box(0.12, 1.8, 0.12, 0x4a4f52, { roughness: 0.6, metalness: 0.3 });
  mastSecond.position.set(0.42, 1.35, 0.85);
  group.add(mastSecond);
  for (const side of [-1, 1] as const) {
    const fork = factory.box(0.16, 0.05, 1.1, 0x5c6164, { roughness: 0.7, metalness: 0.3 });
    fork.position.set(side * 0.26, 0.16, 1.32);
    group.add(fork);
  }
  for (const side of [-1, 1] as const) {
    const wheel = factory.cylinder(0.24, 0.24, 0.16, 10, 0x24282a, { roughness: 0.95 });
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(side * 0.56, 0.24, 0.55);
    group.add(wheel);
    const rearWheel = factory.cylinder(0.2, 0.2, 0.14, 10, 0x24282a, { roughness: 0.95 });
    rearWheel.rotation.z = Math.PI / 2;
    rearWheel.position.set(side * 0.56, 0.2, -0.62);
    group.add(rearWheel);
  }
  scene.add(group);
}

function addWindsock(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.8)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const group = new THREE.Group();
  group.name = 'expansion:windsock';
  group.position.set(x, ground, z);
  const pole = factory.cylinder(0.06, 0.08, 3.4, 8, 0xd6d2c4, { roughness: 0.6, metalness: 0.2 });
  pole.position.y = 1.7;
  group.add(pole);
  const base = factory.cylinder(0.24, 0.3, 0.25, 10, 0x8b8477, { roughness: 0.95 });
  base.position.y = 0.12;
  group.add(base);
  const sockOrange = factory.cone(0.24, 0.85, 8, 0xe27a35, { roughness: 0.85 });
  sockOrange.rotation.z = -Math.PI / 2;
  sockOrange.position.set(0.58, 3.3, 0);
  group.add(sockOrange);
  const sockWhite = factory.cone(0.18, 0.6, 8, 0xf2efe4, { roughness: 0.85 });
  sockWhite.rotation.z = -Math.PI / 2;
  sockWhite.position.set(1.18, 3.3, 0);
  group.add(sockWhite);
  const collar = factory.cylinder(0.26, 0.26, 0.1, 8, 0x3f4447, { roughness: 0.7 });
  collar.rotation.z = -Math.PI / 2;
  collar.position.set(0.2, 3.3, 0);
  group.add(collar);
  scene.add(group);
}

function addRunwayLight(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.25)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const post = factory.cylinder(0.05, 0.06, 0.35, 6, 0x565c60, { roughness: 0.7 });
  post.position.set(x, ground + 0.17, z);
  scene.add(post);
  const light = factory.sphere(0.1, 6, 4, 0x9fe6ff, {
    roughness: 0.3,
    emissive: 0x57c9ff,
    emissiveIntensity: 1.6,
  });
  light.position.set(x, ground + 0.38, z);
  scene.add(light);
}

function addFlagpole(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.5)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const pole = factory.cylinder(0.05, 0.07, 4.6, 8, 0xd6d2c4, { roughness: 0.55, metalness: 0.2 });
  pole.position.set(x, ground + 2.3, z);
  scene.add(pole);
  const finial = factory.sphere(0.09, 6, 4, 0xd9c49a, { metalness: 0.4, roughness: 0.5 });
  finial.position.set(x, ground + 4.62, z);
  scene.add(finial);
  const flag = factory.box(1.3, 0.78, 0.04, 0xb84a44, { roughness: 0.85 });
  flag.position.set(x + 0.7, ground + 4.05, z);
  scene.add(flag);
  const stripe = factory.box(1.3, 0.16, 0.045, 0xf2efe4, { roughness: 0.85 });
  stripe.position.set(x + 0.7, ground + 4.05, z);
  scene.add(stripe);
}

function addRock(
  ctx: ExpansionContext,
  x: number,
  z: number,
  scale: number,
  rotation: number,
): void {
  const { factory, scene } = ctx;
  const rock = factory.icosahedron(1, 0x8b8274, { roughness: 1, flatShading: true });
  rock.name = 'expansion:rock';
  rock.scale.set(scale * 1.25, scale * 0.7, scale);
  rock.position.set(x, surfaceY(x, z) + scale * 0.25, z);
  rock.rotation.set(rotation * 0.2, rotation, rotation * 0.1);
  scene.add(rock);
}

function addRowboat(ctx: ExpansionContext, x: number, z: number, rotation: number): void {
  if (!propClear(ctx, x, z, 1.3)) return;
  const { factory, scene } = ctx;
  const group = new THREE.Group();
  group.name = 'expansion:rowboat';
  group.position.set(x, surfaceY(x, z), z);
  group.rotation.y = rotation;
  const hull = factory.box(1.5, 0.42, 3.1, 0x3f6f7a, { roughness: 0.88 });
  hull.position.y = 0.22;
  group.add(hull);
  const rim = factory.box(1.66, 0.12, 3.24, 0xc9b891, { roughness: 0.92 });
  rim.position.y = 0.46;
  group.add(rim);
  const interior = factory.box(1.16, 0.1, 2.8, 0x2e3436, { roughness: 0.95 });
  interior.position.y = 0.47;
  group.add(interior);
  const seat = factory.box(1.3, 0.1, 0.4, 0x8a6a45, { roughness: 0.92 });
  seat.position.set(0, 0.56, -0.5);
  group.add(seat);
  const oar = factory.box(0.08, 0.08, 2.0, 0x8a6a45, { roughness: 0.92 });
  oar.position.set(0.5, 0.54, 0.3);
  oar.rotation.y = 0.28;
  group.add(oar);
  scene.add(group);
}

/* ------------------------------------------------------------------------- */
/* District yards                                                            */
/* ------------------------------------------------------------------------- */

function buildSuburbYard(ctx: ExpansionContext): void {
  addFence(ctx, -42.6, -20.6, -42.6, -28.6, 'picket');
  addFence(ctx, -42.6, -28.6, -33.2, -28.6, 'picket');
  addFence(ctx, -33.2, -28.6, -33.2, -24.4, 'picket');
  addBush(ctx, -40.7, -21.4, 1.1, 0x5c7f4a);
  addBush(ctx, -33.6, -27.6, 0.95, 0x668a52);
  addBush(ctx, -41.4, -27.3, 0.8, 0x4f7444);
  addFlowerBed(ctx, -41.0, -21.6, 0);
  addTree(ctx, -44.4, -23.4, 1.15);
  addTree(ctx, -44.8, -27.9, 0.9);
  addBench(ctx, -41.5, -25.0, Math.PI / 2);
  addLampPost(ctx, -40.9, -19.8);
  addMailbox(ctx, -41.8, -20.9, 0);
}

function buildDowntownYard(ctx: ExpansionContext): void {
  const front = findDistrict('downtown').front;
  addPlanter(ctx, front.x - 4.1, front.z - 0.2);
  addPlanter(ctx, front.x + 4.1, front.z - 0.2);
  addBench(ctx, front.x - 5.6, front.z - 2.6, 0.3);
  addLampPost(ctx, front.x - 4.7, front.z + 2.6);
  addLampPost(ctx, front.x + 4.5, front.z + 2.3);
  addTree(ctx, front.x + 5.4, front.z - 3.9, 0.85);
  addBush(ctx, front.x - 5.1, front.z + 1.4, 0.75, 0x4f7444);
  addFlowerBed(ctx, front.x - 4.9, front.z - 3.6, Math.PI / 2);
  addBollard(ctx, front.x - 3.2, front.z + 1.0);
  addBollard(ctx, front.x + 3.2, front.z + 1.0);
}

function addBollard(ctx: ExpansionContext, x: number, z: number): void {
  if (!propClear(ctx, x, z, 0.28)) return;
  const { factory, scene } = ctx;
  const ground = surfaceY(x, z);
  const bollard = factory.cylinder(0.12, 0.15, 0.85, 8, 0x3f4649, {
    roughness: 0.6,
    metalness: 0.25,
  });
  bollard.position.set(x, ground + 0.42, z);
  scene.add(bollard);
  const band = factory.cylinder(0.13, 0.13, 0.08, 8, 0xd9c49a, { roughness: 0.7 });
  band.position.set(x, ground + 0.7, z);
  scene.add(band);
}

function buildIndustrialYard(ctx: ExpansionContext): void {
  addCrateStack(ctx, 41.2, -17.2, 4, 11);
  addCrateStack(ctx, 31.4, -17.6, 3, 23);
  addBarrels(ctx, 41.6, -12.8, 3, 31);
  addBarrels(ctx, 31.6, -11.3, 2, 37);
  addTrafficCone(ctx, 40.4, -14.6);
  addTrafficCone(ctx, 41.1, -15.6);
  addTrafficCone(ctx, 40.8, -13.7);
  addForklift(ctx, 40.4, -20.4, -0.45);
  addLampPost(ctx, 31.0, -14.2);
  addLampPost(ctx, 41.8, -11.0);
}

function buildHighlandsYard(ctx: ExpansionContext): void {
  addPine(ctx, -1.9, -48.0, 1.2);
  addPine(ctx, 9.2, -49.4, 1.0);
  addPine(ctx, 9.9, -43.2, 0.85);
  addTree(ctx, -2.6, -42.8, 0.8);
  addFence(ctx, -1.5, -41.4, -1.5, -46.2, 'stone');
  addFence(ctx, 9.0, -45.9, 9.0, -49.2, 'stone');
  addFlagpole(ctx, 8.1, -45.6);
  addBench(ctx, 10.0, -44.6, -1.2);
  addLampPost(ctx, -1.1, -45.0);
  addBush(ctx, 8.6, -47.4, 0.8, 0x4f7444);
}

function buildAirportYard(ctx: ExpansionContext): void {
  addWindsock(ctx, 60.6, -30.4);
  addCrateStack(ctx, 59.2, -26.1, 2, 51);
  addCrateStack(ctx, 59.7, -33.0, 2, 53);
  addBarrels(ctx, 50.5, -32.6, 3, 59);
  addTrafficCone(ctx, 57.7, -24.3);
  addTrafficCone(ctx, 58.5, -24.9);
  addRunwayLight(ctx, 61.4, -24.0);
  addRunwayLight(ctx, 61.4, -27.0);
  addRunwayLight(ctx, 61.4, -30.0);
  addRunwayLight(ctx, 61.4, -33.0);
  addLampPost(ctx, 50.2, -24.0);
}

function buildIslandYard(ctx: ExpansionContext): void {
  addTree(ctx, -4.9, 43.7, 1.05);
  addTree(ctx, -5.9, 46.9, 0.85);
  addTree(ctx, 4.9, 45.7, 0.95);
  addBench(ctx, 3.9, 36.3, Math.PI);
  addRowboat(ctx, -5.0, 36.6, 0.55);
  addLampPost(ctx, 3.5, 42.6);
  addLampPost(ctx, -3.5, 42.5);
  addBush(ctx, 2.8, 34.2, 0.8, 0x5c7f4a);
  addBush(ctx, -3.0, 33.8, 0.7, 0x4f7444);

  // Boulders down the exposed shore, kept clear of the bridge corridor.
  addRock(ctx, -7.2, 35.2, 1.1, 0.4);
  addRock(ctx, -7.8, 44.0, 0.9, 1.2);
  addRock(ctx, -5.2, 46.8, 1.3, 2.1);
  addRock(ctx, 4.4, 47.2, 1.0, 0.8);
  addRock(ctx, 7.8, 42.8, 1.2, 1.7);
  addRock(ctx, 7.0, 35.0, 0.8, 2.6);
}

/* ------------------------------------------------------------------------- */
/* District assembly                                                         */
/* ------------------------------------------------------------------------- */

function buildDistrict(
  ctx: ExpansionContext,
  district: ExpansionDistrict,
  roads: readonly BuiltRoad[],
): void {
  const { factory, scene } = ctx;
  const approach = district.water ? 1 : -1;
  const center = {
    x: district.front.x,
    z: district.front.z + approach * 3,
  };

  // Sample the four corners and the centre; the foundation is sunk from the
  // highest corner so no part of the building can float on the hillside.
  let minimum = Infinity;
  let maximum = -Infinity;
  for (let ix = 0; ix < 3; ix += 1) {
    for (let iz = 0; iz < 3; iz += 1) {
      const x = center.x + (ix - 1) * 2.5;
      const z = center.z + (iz - 1) * 2;
      const height = district.water ? EXPANSION_ISLAND.surfaceY : terrainHeight(x, z);
      minimum = Math.min(minimum, height);
      maximum = Math.max(maximum, height);
    }
  }
  const baseY = maximum;

  const root = new THREE.Group();
  root.name = `expansion:district:${district.id}`;
  root.position.set(center.x, baseY, center.z);
  // The island cottage faces the bridge: the bridge approach is +Z there, so
  // its building sits south of the front (front.z + 3) and stays off the deck.
  if (district.water) root.rotation.y = Math.PI;
  root.userData = {
    district: district.id,
    name: district.name,
    front: { x: district.front.x, z: district.front.z },
    footprint: { width: 5, depth: 4 },
  };
  scene.add(root);
  buildFoundation(root, factory, district.water ? 0x9a9184 : 0x8f887c, maximum - minimum);

  const art = districtArt(ctx, district);
  switch (district.id) {
    case 'suburb':
      buildSuburbHouse(root, factory, art);
      break;
    case 'downtown':
      buildDowntownBlock(root, factory, art);
      break;
    case 'industrial':
      buildIndustrialWarehouse(root, factory, art);
      break;
    case 'highlands':
      buildHighlandsVilla(root, factory, art);
      break;
    case 'airport':
      buildAirportTerminal(root, factory, art);
      break;
    case 'island':
      buildIslandCottage(root, factory, art);
      break;
    default:
      break;
  }

  ctx.buildings.push({ x: center.x, z: center.z, halfW: 2.5, halfD: 2 });
  buildDeliveryFront(ctx, district, baseY);

  const road = roads.find((candidate) => candidate.spec.district === district.id);
  if (road !== undefined) buildGatewaySign(ctx, district, road);
}

/* ------------------------------------------------------------------------- */
/* Entry point                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Builds the campaign expansion map into `scene`. The scene layer is static:
 * all motion (vehicles, lift, water) stays with the existing scene modules.
 * Call once after the chapter terraces are installed and dispose the scene as
 * usual; geometry and materials are created through the shared factory.
 */
export function buildExpansion(scene: THREE.Scene, factory: PrimitiveFactory): void {
  const ctx: ExpansionContext = {
    scene,
    factory,
    corridors: [],
    buildings: [],
    fronts: [],
    signs: new Map(),
  };

  const roads = buildRoadNetwork(ctx);
  buildDepotJunction(ctx);
  buildBridge(ctx);
  buildIslandTerrain(ctx);
  for (const district of EXPANSION_DISTRICTS) {
    buildDistrict(ctx, district, roads);
  }
  buildWayfinding(ctx);

  buildSuburbYard(ctx);
  buildDowntownYard(ctx);
  buildIndustrialYard(ctx);
  buildHighlandsYard(ctx);
  buildAirportYard(ctx);
  buildIslandYard(ctx);
}
