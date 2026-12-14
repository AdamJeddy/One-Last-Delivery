/**
 * One Last Delivery — task 4C: the coastal sorting warehouse.
 *
 * A detailed, level-driven transit shed on the hillside above the quay. The
 * open front faces the harbour at (14, -6); the walkable interior covers
 * x = 10..29, z = -16..-7 and the ground inside stays on `terrainHeight`, so the
 * first-person courier walks in and up the hill exactly like the rest of town.
 * A ramp of terrain-following concrete panels marks the entrance aisle instead
 * of a raised floor, which keeps the courier's eye height honest.
 *
 * The warehouse is presentation only. It reads four values once per frame:
 *
 *   buildWarehouse(scene, factory) -> (timeSeconds, level, stockFraction, manual?) => void
 *
 *   timeSeconds    absolute scene time; every motion is a pure function of it,
 *                  so the same time always renders the same frame.
 *   level          0..3, matching `sorting` in `src/simulation/campaign.ts`:
 *                  0 Manual shelves · 1 Conveyor · 2 Automatic sorter ·
 *                  3 Distribution centre. Each step reveals its own equipment
 *                  group; the shell and the manual storage always stay.
 *   stockFraction  0..1 share of the parcel stock left. It empties the rack
 *                  shelves, staging piles, sorter bins and belt riders, and
 *                  fills the loading gauge on the front sign.
 *   manual         optional forklift minigame state. `progress` drives the truck
 *                  along the dock lane and `raised` drives the mast, hydraulic
 *                  ram, fork carriage and pallet stack. Near the dock the shutter
 *                  rolls up, a roller tongue extends under the pallet, a picker
 *                  gantry lowers onto the stack and top cartons are physically
 *                  drawn through the loading portal. When omitted the forklift
 *                  runs its own continuous demo shuttle.
 *
 * Level content
 *   0  open shed, timber post-and-panel shell, west/east manual shelving,
 *      sorting table, staging piles, pallet truck and manual staging.
 *   1  slat conveyor with exposed rollers, drive motor, feed conveyor, scanner
 *      arch, control cabinet, outfeed tote and animated belt packages.
 *   2  automatic scanner gantry, three pushers, gravity chutes and colour-coded
 *      destination bins, an elevated mezzanine feed chute into the line, a
 *      destination board and the automated forklift loading a pallet into the
 *      east dispatch hood with a live roll-up door, roller tongue and picker.
 *   3  distribution hub: dispatch booth, ceiling transfer crane, rooftop plant,
 *      hub sign crown with chaser beacons, flags and a delivery van outside.
 *
 * Road safety
 *   The expanded map's `freight-avenue` curves past the south-east corner.
 *   That corner is therefore left intentionally open (the east wall starts at
 *   z = -9.2 and the header is carried by a high bracket), and no apron, prop or
 *   building mass is placed in the avenue's corridor. Nothing here extends west
 *   of the promenade corner either.
 *
 * Integration
 *   Call after the chapter terraces have been installed (the shell samples
 *   `terrainHeight`), once, and then call the returned updater inside the
 *   frame loop. All geometry and materials come from the shared
 *   `PrimitiveFactory`, so the scene's `DisposableBag` releases this layer with
 *   the rest of the world; the pendant and dock point lights are plain lights.
 */

import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { clamp01, smoothstep } from './utils';

/** Walkable interior bounds. The open front is at `maxZ`. */
export const WAREHOUSE_BOUNDS = {
  minX: 10,
  maxX: 29,
  minZ: -16,
  maxZ: -7,
} as const;

/** Where the courier stands to trade at the warehouse (in front of the open door). */
export const WAREHOUSE_FRONT = { x: 14, z: -6 } as const;

/** Per-frame presentation updater returned by `buildWarehouse`. */
export type WarehouseUpdate = (
  timeSeconds: number,
  level: number,
  stockFraction: number,
  manual?: {progress:number; raised:boolean},
) => void;

type PartOptions = NonNullable<Parameters<PrimitiveFactory['box']>[4]>;

const WALL_THICKNESS = 0.36;
const INTERIOR_FRONT_Z = WAREHOUSE_BOUNDS.maxZ;
const INTERIOR_BACK_Z = WAREHOUSE_BOUNDS.minZ;
const WEST_WALL_X = WAREHOUSE_BOUNDS.minX - WALL_THICKNESS / 2;
const EAST_WALL_X = WAREHOUSE_BOUNDS.maxX + WALL_THICKNESS / 2;
const BACK_WALL_Z = INTERIOR_BACK_Z - 0.2;
/**
 * The east wall stops short of the front line so the authored freight avenue
 * keeps a clear corner under the roof. The header is cantilevered from here.
 */
const EAST_WALL_FRONT_Z = -9.2;
const WALK_MIN_X = 12.5;
const WALK_MAX_X = 15.9;
const EAST_RACK_Z = -10.0;
const CONVEYOR = {
  x0: 16.85,
  x1: 28.25,
  z: -11.55,
  width: 1.1,
  lane: 0.24,
} as const;
const TABLE = { x: 18.8, z: -9.1, width: 3.2, depth: 1.4 } as const;
const HALL_LEVELS = [0, 1, 2, 3] as const;
const BELT_SPEED = [0, 0.82, 1.24, 1.58] as const;
/** Main conveyor riders visible per level. */
const BELT_RIDER_COUNT = [0, 6, 8, 10] as const;
const BELT_SLAT_COUNT = 26;
const FEED_CLEAT_COUNT = 7;
const PENDANT_COUNT = [1, 2, 3, 3] as const;
const SORTER_X = 23.3;
const DIVERT_X = [24.6, 25.8, 27.0] as const;
const DIVERT_PERIOD = [0, 0, 3.8, 3.15] as const;
const UPPER_FEED = { x: 22.0, backZ: -15.3, frontZ: -12.35 } as const;
const STAGING = { x: 23.85, z: -7.28 } as const;
const DOCK = {
  shutterX: 28.74,
  curtainX: 28.77,
  portalX: 28.8,
  transferX: 29.04,
  tongueX: 27.68,
  tongueY: 0.62,
  stackX: 1.04,
} as const;

/** Automated pallet forklift shuttling between the staging bay and the hood. */
const FORKLIFT = {
  parkX: 24.0,
  dockX: 27.2,
  z: -8.4,
  lift: 0.56,
  cycle: 12,
} as const;

const COLOR = {
  concrete: 0xa8a193,
  concreteDark: 0x898377,
  wall: [0x7e9189, 0x8ea39b, 0x6f837b] as const,
  timber: 0x6b4a2f,
  timberDark: 0x4f3726,
  roof: 0x415752,
  roofRib: 0x32443f,
  roofEdge: 0x2b3a36,
  steel: 0x4c5a5e,
  steelDark: 0x333f43,
  belt: 0x2e393c,
  beltRail: 0x59676b,
  steelLight: 0x7c888a,
  rubber: 0x20272a,
  hazard: 0xf0b23e,
  label: 0xf2ecdb,
  labelInk: 0x314049,
  screenDim: 0x133a40,
  warmGlow: 0xffb763,
  greenGlow: 0x6df0a2,
  redGlow: 0xff6c5c,
  blueGlow: 0x6bd8ff,
  accent: 0x35d8c8,
  warm: 0xe0b04a,
  orange: 0xd98344,
  red: 0xd95548,
  green: 0x74c27a,
  blue: 0x5b9bd5,
  screen: 0x8fd7dc,
  lamp: 0xffe6b0,
  parcel: [0xb47744, 0xa96e41, 0xc68a55, 0xb9905f] as const,
  tape: 0xe6c089,
  wood: 0x8a6a45,
  woodDark: 0x6f5334,
  sign: 0x18262e,
  signPanel: 0x233842,
  off: 0x2a3a40,
} as const;

const NO_SHADOW: PartOptions = { castShadow: false, receiveShadow: true };
const NO_SHADOW_AT_ALL: PartOptions = { castShadow: false, receiveShadow: false };

// ---------------------------------------------------------------------------
// Site metrics
// ---------------------------------------------------------------------------

interface SiteMetrics {
  /** Absolute height of the roof line above the open front. */
  readonly frontEave: number;
  readonly backEave: number;
  readonly slope: number;
  readonly roofAngle: number;
  readonly roofCenterY: number;
  readonly roofCenterZ: number;
  readonly roofDepth: number;
  readonly roofHalfThickness: number;
  readonly beltY: number;
  readonly tableTop: number;
  readonly frontGround: number;
}

interface WarehouseContext {
  readonly factory: PrimitiveFactory;
  readonly root: THREE.Group;
  readonly metrics: SiteMetrics;
  readonly stock: THREE.Object3D[];
  readonly random: () => number;
  /** Centre plane of the roof slab at a world z. */
  readonly roofAt: (z: number) => number;
  /** Walkable top surface of the roof slab at a world z. */
  readonly roofSurfaceAt: (z: number) => number;
}

function measureSite(): SiteMetrics {
  const frontGround = terrainHeight(WAREHOUSE_FRONT.x, WAREHOUSE_FRONT.z);

  let highGround = -Infinity;
  for (let x = WAREHOUSE_BOUNDS.minX; x <= WAREHOUSE_BOUNDS.maxX; x += 1) {
    for (let z = WAREHOUSE_BOUNDS.minZ; z <= WAREHOUSE_BOUNDS.maxZ; z += 0.5) {
      highGround = Math.max(highGround, terrainHeight(x, z));
    }
  }

  // The shed is cut into the slope: enough headroom over the front door and at
  // least a low storage clearance over the highest interior ground.
  const frontEave = Math.max(frontGround + 4.3, highGround + 0.4);
  const backEave = frontEave + 3;
  const slope = (backEave - frontEave) / (INTERIOR_FRONT_Z - INTERIOR_BACK_Z);
  const roofAngle = Math.atan(slope);
  const roofOverFront = 0.65;
  const roofOverBack = 0.45;
  const roofRun = INTERIOR_FRONT_Z - INTERIOR_BACK_Z + roofOverFront + roofOverBack;
  const roofDepth = roofRun / Math.cos(roofAngle);
  const roofCenterZ = (INTERIOR_FRONT_Z + roofOverFront + INTERIOR_BACK_Z - roofOverBack) / 2;
  const roofCenterY = frontEave + (INTERIOR_FRONT_Z - roofCenterZ) * slope;
  const roofHalfThickness = 0.1475;

  const beltGround = Math.max(
    terrainHeight(CONVEYOR.x0, CONVEYOR.z),
    terrainHeight((CONVEYOR.x0 + CONVEYOR.x1) / 2, CONVEYOR.z),
    terrainHeight(CONVEYOR.x1, CONVEYOR.z),
  );

  return {
    frontEave,
    backEave,
    slope,
    roofAngle,
    roofCenterY,
    roofCenterZ,
    roofDepth,
    roofHalfThickness,
    beltY: beltGround + 0.72,
    tableTop: terrainHeight(TABLE.x, TABLE.z) + 0.92,
    frontGround,
  };
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function addBox(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  width: number,
  height: number,
  depth: number,
  color: number,
  x: number,
  y: number,
  z: number,
  rotationX = 0,
  rotationY = 0,
  options: PartOptions = {},
): THREE.Mesh {
  const mesh = ctx.factory.box(width, height, depth, color, options);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rotationX;
  mesh.rotation.y = rotationY;
  parent.add(mesh);
  return mesh;
}

/**
 * A concrete panel that lies on the slope: the box is tilted to the local
 * terrain gradient so its top stays flush with the hill instead of floating.
 */
function addGroundSlab(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  width: number,
  depth: number,
  color: number,
  lift = 0.04,
  thickness = 0.22,
): THREE.Mesh {
  const halfDepth = depth / 2;
  const frontHeight = terrainHeight(x, z + halfDepth);
  const backHeight = terrainHeight(x, z - halfDepth);
  const angle = Math.atan((backHeight - frontHeight) / depth);
  const mesh = ctx.factory.box(width, thickness, depth / Math.cos(angle), color, {
    roughness: 0.96,
  });
  mesh.position.set(x, (frontHeight + backHeight) / 2 - thickness / 2 + lift, z);
  mesh.rotation.x = angle;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addParcel(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  rotationY: number,
  tape: boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:parcel';
  const body = ctx.factory.box(width, height, depth, COLOR.parcel[Math.floor(ctx.random() * COLOR.parcel.length)], {
    roughness: 0.93,
    ...NO_SHADOW,
  });
  group.add(body);
  if (tape) {
    const strip = ctx.factory.box(width * 0.16, height * 1.01, depth * 1.01, COLOR.tape, {
      roughness: 0.9,
      ...NO_SHADOW,
    });
    group.add(strip);
  }
  group.position.set(x, y, z);
  group.rotation.y = rotationY;
  group.rotation.z = 0;
  parent.add(group);
  ctx.stock.push(group);
  return group;
}

function setNoShadow(mesh: THREE.Mesh, castShadow = false): void {
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
}

interface CartonSpec {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly tone: number;
  readonly tape?: boolean;
  readonly label?: boolean;
  readonly strap?: boolean;
  readonly fragile?: boolean;
}

/**
 * A non-stock carton with shipping tape, a top label and optional strap or
 * fragile marker. Origin is the carton's centre so it can be parented to a
 * belt, pallet, fork carriage or picker path without guessing offsets.
 */
function createCarton(ctx: WarehouseContext, spec: CartonSpec): THREE.Group {
  const { width, height, depth, tone } = spec;
  const group = new THREE.Group();
  group.name = 'warehouse:carton';
  const body = ctx.factory.box(width, height, depth, COLOR.parcel[tone % COLOR.parcel.length], {
    roughness: 0.93,
    ...NO_SHADOW,
  });
  group.add(body);
  if (spec.tape !== false) {
    const strip = ctx.factory.box(width * 0.14, height * 1.012, depth * 1.012, COLOR.tape, {
      roughness: 0.9,
      ...NO_SHADOW_AT_ALL,
    });
    group.add(strip);
  }
  if (spec.strap) {
    const band = ctx.factory.box(width * 1.014, height * 0.15, depth * 1.016, 0x2d3739, {
      roughness: 0.82,
      ...NO_SHADOW_AT_ALL,
    });
    group.add(band);
  }
  if (spec.label !== false) {
    const label = ctx.factory.box(width * 0.36, 0.012, depth * 0.38, COLOR.label, {
      roughness: 0.86,
      ...NO_SHADOW_AT_ALL,
    });
    label.position.set(width * 0.18, height / 2 + 0.008, depth * 0.12);
    group.add(label);
    const ink = ctx.factory.box(width * 0.16, 0.014, depth * 0.1, COLOR.labelInk, {
      roughness: 0.9,
      ...NO_SHADOW_AT_ALL,
    });
    ink.position.set(width * 0.18, height / 2 + 0.015, depth * 0.12);
    group.add(ink);
  }
  if (spec.fragile) {
    const mark = ctx.factory.box(width * 0.24, 0.015, depth * 0.12, COLOR.red, {
      roughness: 0.86,
      ...NO_SHADOW_AT_ALL,
    });
    mark.position.set(-width * 0.22, height / 2 + 0.01, -depth * 0.22);
    group.add(mark);
  }
  return group;
}

/** Slatted timber pallet, origin at the bottom centre. */
function createPalletBase(ctx: WarehouseContext, parent: THREE.Object3D, width: number, depth: number): void {
  for (const z of [-depth * 0.36, 0, depth * 0.36]) {
    addBox(ctx, parent, width, 0.075, 0.11, COLOR.woodDark, 0, 0.038, z, 0, 0, NO_SHADOW);
  }
  for (const x of [-width / 2 + 0.035, width / 2 - 0.035]) {
    addBox(ctx, parent, 0.055, 0.085, depth, COLOR.woodDark, x, 0.075, 0, 0, 0, NO_SHADOW);
  }
  for (let index = 0; index < 5; index += 1) {
    addBox(
      ctx,
      parent,
      width,
      0.05,
      depth * 0.14,
      index % 2 === 0 ? COLOR.wood : 0x95764e,
      0,
      0.115,
      -depth * 0.38 + index * (depth * 0.76 / 4),
      0,
      0,
      NO_SHADOW,
    );
  }
}

/** Three-carton pallet load used at the staging bay and the loading dock. */
function createPalletLoad(ctx: WarehouseContext, tone: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:pallet-load';
  createPalletBase(ctx, group, 0.88, 0.72);
  const top = createCarton(ctx, { width: 0.4, height: 0.28, depth: 0.48, tone: tone + 2, strap: true });
  top.position.set(0, 0.6, 0);
  top.rotation.y = 0.08;
  group.add(top);
  for (const [index, z] of [-0.18, 0.18].entries()) {
    const carton = createCarton(ctx, {
      width: 0.42,
      height: 0.32,
      depth: 0.34,
      tone: tone + index,
      fragile: index === 1,
    });
    carton.position.set(index === 0 ? -0.02 : 0.02, 0.3, z);
    carton.rotation.y = index === 0 ? 0.035 : -0.05;
    group.add(carton);
  }
  // Plastic strap over the crown and down the front edge.
  addBox(ctx, group, 0.92, 0.03, 0.055, 0x2b3538, 0, 0.73, -0.17, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.92, 0.03, 0.055, 0x2b3538, 0, 0.73, 0.17, 0, 0, NO_SHADOW_AT_ALL);
  return group;
}

/** Tired wheel on a two-axis mount; the returned spinner rotates around its axle. */
function addWheelAssembly(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  hubTone = 0x8b9795,
): ForkliftWheel {
  const mount = new THREE.Group();
  mount.position.set(x, y, z);
  mount.rotation.x = Math.PI / 2;
  parent.add(mount);
  const spinner = new THREE.Group();
  mount.add(spinner);
  const tire = ctx.factory.cylinder(radius, radius, width, 14, 0x22282b, {
    roughness: 0.96,
    ...NO_SHADOW,
  });
  spinner.add(tire);
  const hub = ctx.factory.cylinder(radius * 0.52, radius * 0.52, width * 1.05, 10, hubTone, {
    roughness: 0.55,
    metalness: 0.34,
    ...NO_SHADOW_AT_ALL,
  });
  spinner.add(hub);
  for (let index = 0; index < 4; index += 1) {
    const angle = index * (Math.PI / 2) + 0.4;
    const lug = ctx.factory.box(radius * 0.17, width * 1.09, radius * 0.17, COLOR.steelDark, {
      roughness: 0.7,
      ...NO_SHADOW_AT_ALL,
    });
    const lugX = Math.cos(angle) * radius * 0.64;
    const lugZ = Math.sin(angle) * radius * 0.64;
    lug.position.set(lugX, 0, lugZ);
    spinner.add(lug);
  }
  return { spinner, radius };
}

/** Exposed conveyor roller. The returned spinner rotates around its axle. */
function addRoller(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  axis: 'x' | 'z',
  tone = 0x566367,
): THREE.Group {
  const mount = new THREE.Group();
  mount.position.set(x, y, z);
  if (axis === 'z') mount.rotation.x = Math.PI / 2;
  else mount.rotation.z = Math.PI / 2;
  parent.add(mount);
  const spinner = new THREE.Group();
  mount.add(spinner);
  spinner.add(
    ctx.factory.cylinder(radius, radius, width, 10, tone, {
      roughness: 0.5,
      metalness: 0.38,
      ...NO_SHADOW,
    }),
  );
  for (const side of [-1, 1]) {
    const collar = ctx.factory.cylinder(radius * 1.13, radius * 1.13, width * 0.09, 10, 0x2c3538, {
      roughness: 0.7,
      metalness: 0.2,
      ...NO_SHADOW_AT_ALL,
    });
    collar.position.y = side * width * 0.5;
    spinner.add(collar);
  }
  return spinner;
}

/** Moves a parcel along a straight or two-stage gravity path with a small tilt. */
function placePathRider(rider: PathRider, t: number, seconds: number, index: number): void {
  const progress = clamp01(t);
  const { from, to, via } = rider;
  let x: number;
  let y: number;
  let z: number;
  let tiltFactor = 1;
  if (via) {
    const split = 0.62;
    if (progress <= split) {
      const u = progress / split;
      x = from.x + (via.x - from.x) * u;
      y = from.y + (via.y - from.y) * u;
      z = from.z + (via.z - from.z) * u;
      tiltFactor = smoothstep(0.08, 0.4, progress);
    } else {
      const u = (progress - split) / (1 - split);
      x = via.x + (to.x - via.x) * u;
      y = via.y + (to.y - via.y) * u + Math.sin(u * Math.PI) * 0.035;
      z = via.z + (to.z - via.z) * u;
    }
  } else {
    x = from.x + (to.x - from.x) * progress;
    y = from.y + (to.y - from.y) * progress;
    z = from.z + (to.z - from.z) * progress;
  }
  rider.mesh.position.set(x, y, z);
  rider.mesh.rotation.x = (rider.tilt ?? 0) * tiltFactor;
  rider.mesh.rotation.y = (rider.spin ?? 0) * progress + Math.sin(seconds * 2.4 + index * 1.7) * 0.035;
  rider.mesh.rotation.z = Math.sin(seconds * 3.1 + index * 0.8) * 0.02;
}

/**
 * Low open-tote destination bin at the foot of a gravity chute. The chute
 * drops parcels over the north rim and the label faces the front aisle.
 */
function addBin(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  accent: number,
): void {
  const ground = terrainHeight(x, z);
  for (const dx of [-0.42, 0.42]) {
    for (const dz of [-0.36, 0.36]) {
      addBox(ctx, parent, 0.09, 0.12, 0.09, COLOR.steelDark, x + dx, ground + 0.06, z + dz, 0, 0, NO_SHADOW);
      addBox(ctx, parent, 0.15, 0.035, 0.15, COLOR.rubber, x + dx, ground + 0.02, z + dz, 0, 0, NO_SHADOW_AT_ALL);
    }
  }
  addBox(ctx, parent, 1.02, 0.07, 0.92, COLOR.steel, x, ground + 0.135, z, 0, 0, NO_SHADOW);
  const wallY = ground + 0.33;
  addBox(ctx, parent, 1.02, 0.32, 0.07, COLOR.wall[2], x, wallY, z + 0.43, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.07, 0.32, 0.84, COLOR.wall[2], x - 0.47, wallY, z, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.07, 0.32, 0.84, COLOR.wall[2], x + 0.47, wallY, z, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 1.02, 0.14, 0.06, COLOR.wall[2], x, ground + 0.25, z - 0.43, 0, 0, NO_SHADOW);
  const rim = addBox(ctx, parent, 1.04, 0.08, 0.94, accent, x, ground + 0.51, z, 0, 0, NO_SHADOW);
  rim.receiveShadow = false;
  addBox(ctx, parent, 0.7, 0.24, 0.05, COLOR.sign, x, ground + 0.35, z + 0.47, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.32, 0.09, 0.06, accent, x - 0.12, ground + 0.35, z + 0.5, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.07, 0.3, 0.07, accent, x + 0.43, ground + 0.68, z + 0.38, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.13, 0.13, 0.07, accent, x + 0.43, ground + 0.86, z + 0.38, 0, 0, NO_SHADOW_AT_ALL);
}

interface Pendant {
  readonly group: THREE.Group;
  readonly light: THREE.PointLight | null;
  readonly phase: number;
  readonly baseIntensity: number;
}

interface Blinker {
  readonly object: THREE.Object3D;
  readonly phase: number;
  readonly rate: number;
}

interface Spinner {
  readonly object: THREE.Object3D;
  readonly rate: number;
}

interface Flag {
  readonly object: THREE.Object3D;
  readonly baseYaw: number;
  readonly phase: number;
}

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface BeltRider {
  readonly mesh: THREE.Object3D;
  readonly offset: number;
  readonly lane: number;
  readonly height: number;
  readonly yaw: number;
  readonly phase: number;
}

interface PathRider {
  readonly mesh: THREE.Object3D;
  readonly offset: number;
  readonly from: Vec3;
  readonly to: Vec3;
  /** Optional waypoint for gravity drops at the end of a chute. */
  readonly via?: Vec3;
  readonly tilt?: number;
  readonly spin?: number;
}

interface FeedCleat {
  readonly mesh: THREE.Object3D;
  readonly offset: number;
}

interface RollerSpin {
  readonly object: THREE.Object3D;
  readonly radius: number;
  readonly mode: 'belt' | 'feed';
  readonly phase: number;
}

interface PusherArm {
  readonly head: THREE.Group;
  readonly rod: THREE.Mesh;
  readonly indicator: THREE.Object3D;
  readonly phase: number;
  readonly retractedZ: number;
  readonly rodStartZ: number;
}

interface Crane {
  readonly trolley: THREE.Object3D;
  readonly cable: THREE.Mesh;
  readonly parcel: THREE.Object3D;
  readonly centreX: number;
  readonly travel: number;
}

interface ForkliftWheel {
  readonly spinner: THREE.Group;
  readonly radius: number;
}

interface ForkliftDemo {
  readonly body: THREE.Group;
  readonly forks: THREE.Group;
  readonly cargo: THREE.Group;
  readonly wheels: ForkliftWheel[];
  readonly steerWheel: THREE.Object3D;
  readonly liftRod: THREE.Mesh;
}

interface ShutterSlat {
  readonly object: THREE.Object3D;
  readonly closedY: number;
  readonly openY: number;
}

interface CurtainStrip {
  readonly object: THREE.Object3D;
  readonly phase: number;
}

interface TransferCarton {
  readonly mesh: THREE.Group;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly offsetZ: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
  readonly delay: number;
  readonly yaw: number;
  readonly spin: number;
  readonly tilt: number;
}

interface DockGantry {
  readonly trolley: THREE.Group;
  readonly rod: THREE.Mesh;
  readonly grip: THREE.Group;
  readonly restX: number;
}

interface DockRoller {
  readonly object: THREE.Object3D;
  readonly radius: number;
  readonly phase: number;
}

interface WarehouseMotion {
  readonly beltSlats: THREE.Object3D[];
  readonly beltRiders: BeltRider[];
  readonly beltRollers: RollerSpin[];
  readonly feedRiders: PathRider[];
  readonly feedCleats: FeedCleat[];
  readonly chuteRiders: PathRider[];
  readonly inclineRiders: PathRider[];
  readonly pushers: PusherArm[];
  readonly blinkers: Blinker[];
  readonly spinners: Spinner[];
  readonly flags: Flag[];
  readonly chaser: THREE.Object3D[];
  readonly shutterSlats: ShutterSlat[];
  readonly curtainStrips: CurtainStrip[];
  readonly guideLeds: THREE.Object3D[];
  readonly dockFlowLeds: THREE.Object3D[];
  readonly dockBar: THREE.Object3D[];
  dockSignalRed: THREE.Object3D;
  dockSignalAmber: THREE.Object3D;
  dockSignalGreen: THREE.Object3D;
  dockReadyStrip: THREE.Object3D;
  readonly transferCartons: TransferCarton[];
  gantry: DockGantry;
  tongue: THREE.Group;
  readonly tongueRollers: DockRoller[];
  dockLight: THREE.PointLight;
  forklift: ForkliftDemo | null;
  crane: Crane | null;
}

interface WarehouseDynamic {
  readonly conveyor: THREE.Group;
  readonly sorter: THREE.Group;
  readonly hub: THREE.Group;
  readonly bulk: THREE.Group;
  readonly pendants: Pendant[];
  readonly levelPips: THREE.Object3D[];
  readonly stockPips: THREE.Object3D[];
  readonly loading: THREE.Group;
  readonly motion: WarehouseMotion;
}

// ---------------------------------------------------------------------------
// Ground works
// ---------------------------------------------------------------------------

function buildGroundWorks(ctx: WarehouseContext): void {
  const ground = new THREE.Group();
  ground.name = 'warehouse:ground';
  addGroundSlab(ctx, ground, 25.6, -6.2, 7, 1.6, COLOR.concreteDark, .022, .12);
  addGroundSlab(ctx, ground, 19.5, -11.5, 19, 9, COLOR.concrete, .018, .15);
  for (const x of [12,16,20,24,28]) {
    addGroundSlab(ctx, ground, x, -11.5, .032, 9, COLOR.concreteDark, .021, .04);
  }
  ctx.root.add(ground);

  // Front apron. The deep part is safely west of the freight avenue junction;
  // the eastern tail tapers so the road corridor stays clear.
  // The deep apron runs from the promenade corner to the freight junction; the
  // eastern tail is a thin kerb that follows the avenue's clearance.
  addGroundSlab(ctx, ground, 15.95, -6.2, 12.1, 1.6, COLOR.concrete, 0.05, 0.3);
  addGroundSlab(ctx, ground, 23.5, -6.68, 3.0, 0.65, COLOR.concrete, 0.05, 0.3);
  addGroundSlab(ctx, ground, 25.5, -6.93, 1.0, 0.15, COLOR.concreteDark, 0.045, 0.24);
  addGroundSlab(ctx, ground, 14.55, -5.95, 4.0, 1.3, COLOR.concrete, 0.055, 0.3);

  // Terrain-following entrance ramp from the apron to the back of the hall.
  const rampSegments = 9;
  const rampDepth = (INTERIOR_FRONT_Z - INTERIOR_BACK_Z) / rampSegments;
  for (let index = 0; index < rampSegments; index += 1) {
    const z = INTERIOR_FRONT_Z - rampDepth * (index + 0.5);
    addGroundSlab(ctx, ground, (WALK_MIN_X + WALK_MAX_X) / 2, z, WALK_MAX_X - WALK_MIN_X, rampDepth + 0.06, COLOR.concrete, 0.035, 0.26);
  }

  // Painted chevrons lead the eye from the interaction point into the hall.
  for (let index = 0; index < 3; index += 1) {
    const z = -7.55 - index * 1.05;
    const y = terrainHeight(14, z) + 0.08;
    addBox(ctx, ground, 0.62, 0.035, 0.13, COLOR.warm, 13.8, y, z, 0, 0.62, NO_SHADOW_AT_ALL);
    addBox(ctx, ground, 0.62, 0.035, 0.13, COLOR.warm, 14.2, y, z, 0, -0.62, NO_SHADOW_AT_ALL);
  }

  // Equipment pads.
  addGroundSlab(ctx, ground, TABLE.x, TABLE.z, TABLE.width + 0.4, TABLE.depth + 0.4, COLOR.concreteDark, 0.045, 0.2);
  addGroundSlab(ctx, ground, 11.6, -7.85, 1.7, 1.3, COLOR.concreteDark, 0.05, 0.2);
  addGroundSlab(ctx, ground, 22.5, -8.0, 2.7, 1.5, COLOR.concreteDark, 0.05, 0.2);
  addGroundSlab(ctx, ground, 28.4, EAST_RACK_Z, 1.4, 2.6, COLOR.concreteDark, 0.045, 0.2);

  // Two traffic cones frame the entrance without narrowing the approach.
  for (const [x, z, tilt] of [
    [11.55, -5.6, -0.06],
    [16.45, -5.45, 0.05],
  ] as const) {
    const y = terrainHeight(x, z);
    addBox(ctx, ground, 0.34, 0.05, 0.34, COLOR.orange, x, y + 0.03, z, 0, 0, NO_SHADOW);
    const cone = ctx.factory.cone(0.16, 0.55, 8, COLOR.orange, { roughness: 0.85, ...NO_SHADOW });
    cone.position.set(x, y + 0.32, z);
    cone.rotation.z = tilt;
    ground.add(cone);
    const band = ctx.factory.cylinder(0.115, 0.135, 0.1, 8, 0xf3ecdc, { roughness: 0.8, ...NO_SHADOW });
    band.position.set(x, y + 0.24, z);
    ground.add(band);
  }

  // Drainage grate in the apron, tucked beside the entrance.
  addBox(ctx, ground, 1.1, 0.06, 0.5, COLOR.steelDark, 17.4, terrainHeight(17.4, -6.0) + 0.055, -6.0, 0, 0, NO_SHADOW);
  for (let index = 0; index < 5; index += 1) {
    addBox(ctx, ground, 0.1, 0.035, 0.42, 0xa9a294, 16.97 + index * 0.215, terrainHeight(17.4, -6.0) + 0.09, -6.0, 0, 0, NO_SHADOW_AT_ALL);
  }
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

/** Segmented side wall whose top tucks into the sloped roof slab. */
function addSideWall(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  wallX: number,
  frontZ: number,
  backZ: number,
  toneOffset: number,
): void {
  const total = frontZ - backZ;
  if (total <= 0.2) return;
  const segments = Math.max(1, Math.round(total / 0.7));
  const segment = total / segments;
  for (let index = 0; index < segments; index += 1) {
    const zFront = frontZ - segment * index;
    const zBack = zFront - segment;
    // The roof underside rises by segment*slope; keep the panel top inside the
    // slab so the stepped top edge can never show sky through the eave.
    const top = ctx.roofAt(zFront) + ctx.metrics.roofHalfThickness - 0.01;
    const bottom =
      Math.min(terrainHeight(wallX, zFront), terrainHeight(wallX, zBack)) - 0.55;
    const panel = addBox(
      ctx,
      parent,
      WALL_THICKNESS,
      top - bottom,
      segment + 0.006,
      COLOR.wall[(index + toneOffset) % COLOR.wall.length],
      wallX,
      (top + bottom) / 2,
      (zFront + zBack) / 2,
      0,
      0,
      { roughness: 0.9, metalness: 0.06, ...NO_SHADOW },
    );
    setNoShadow(panel);
  }
}

function addTimberPost(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  width: number,
  top: number,
  tone = COLOR.timber,
): void {
  const bottom = terrainHeight(x, z) - 0.55;
  addBox(ctx, parent, width, top - bottom, width, tone, x, (top + bottom) / 2, z, 0, 0, {
    roughness: 0.92,
    ...NO_SHADOW,
  });
}

function buildShell(ctx: WarehouseContext): {
  pendants: Pendant[];
  levelPips: THREE.Object3D[];
  stockPips: THREE.Object3D[];
} {
  const shell = new THREE.Group();
  shell.name = 'warehouse:shell';
  ctx.root.add(shell);

  // -- Side walls --------------------------------------------------------
  addSideWall(ctx, shell, WEST_WALL_X, INTERIOR_FRONT_Z, INTERIOR_BACK_Z, 0);
  addSideWall(ctx, shell, EAST_WALL_X, EAST_WALL_FRONT_Z, INTERIOR_BACK_Z, 1);

  // -- Back wall ---------------------------------------------------------
  const backBottom =
    Math.min(
      terrainHeight(WAREHOUSE_BOUNDS.minX, BACK_WALL_Z),
      terrainHeight(WAREHOUSE_BOUNDS.maxX, BACK_WALL_Z),
      terrainHeight((WAREHOUSE_BOUNDS.minX + WAREHOUSE_BOUNDS.maxX) / 2, BACK_WALL_Z),
    ) - 0.6;
  const backTop = ctx.metrics.backEave;
  addBox(ctx, shell, WAREHOUSE_BOUNDS.maxX - WAREHOUSE_BOUNDS.minX + WALL_THICKNESS * 2, backTop - backBottom, 0.42, COLOR.wall[2], (WAREHOUSE_BOUNDS.minX + WAREHOUSE_BOUNDS.maxX) / 2, (backTop + backBottom) / 2, BACK_WALL_Z, 0, 0, {
    roughness: 0.9,
    metalness: 0.06,
    ...NO_SHADOW,
  });
  // Interior girts and a concrete wainscot on the hill-facing wall.
  for (const y of [6.1, 7.1]) {
    addBox(ctx, shell, 18.8, 0.14, 0.12, COLOR.timberDark, 19.5, y, BACK_WALL_Z + 0.24, 0, 0, NO_SHADOW);
  }
  addBox(ctx, shell, 18.8, 0.9, 0.1, COLOR.concreteDark, 19.5, 5.35, BACK_WALL_Z + 0.24, 0, 0, NO_SHADOW);

  // -- Posts, header and open front -------------------------------------
  addTimberPost(ctx, shell, 9.78, -7.05, 0.44, ctx.roofAt(-7.05) - 0.2);
  addTimberPost(ctx, shell, 29.22, EAST_WALL_FRONT_Z, 0.44, ctx.roofAt(EAST_WALL_FRONT_Z) - 0.2);
  addTimberPost(ctx, shell, 9.78, -11.55, 0.34, ctx.roofAt(-11.55) - 0.22);
  addTimberPost(ctx, shell, 9.78, -15.75, 0.38, ctx.roofAt(-15.75) - 0.2);
  addTimberPost(ctx, shell, 29.22, -12.7, 0.34, ctx.roofAt(-12.7) - 0.22);
  addTimberPost(ctx, shell, 29.22, -15.75, 0.38, ctx.roofAt(-15.75) - 0.2);

  const headerY = ctx.metrics.frontEave - 0.28;
  addBox(ctx, shell, 20.4, 0.48, 0.44, COLOR.timberDark, 19.5, headerY, -7.12, 0, 0, {
    roughness: 0.9,
    ...NO_SHADOW,
  });
  addBox(ctx, shell, 20.4, 0.07, 0.46, COLOR.warm, 19.5, headerY - 0.31, -7.12, 0, 0, NO_SHADOW_AT_ALL);
  // High bracket carrying the header across the road-side open corner.
  addBox(ctx, shell, 0.2, 0.2, 2.45, COLOR.steelDark, 29.22, headerY + 0.58, (EAST_WALL_FRONT_Z - 7.12) / 2, 0, 0, NO_SHADOW);
  addBox(ctx, shell, 0.22, 0.55, 0.22, COLOR.steelDark, 29.05, headerY + 0.3, -7.12, 0, 0, NO_SHADOW);

  // Rolled-up shutter barrel under the header.
  const shutter = ctx.factory.cylinder(0.23, 0.23, 18.8, 12, 0x9aa39c, { roughness: 0.85, metalness: 0.12 });
  shutter.rotation.z = Math.PI / 2;
  shutter.position.set(19.5, headerY + 0.12, -7.42);
  shutter.castShadow = false;
  shutter.receiveShadow = true;
  shell.add(shutter);
  for (const x of [10.3, 28.7]) {
    addBox(ctx, shell, 0.34, 0.5, 0.52, COLOR.steelDark, x, headerY + 0.12, -7.42, 0, 0, NO_SHADOW);
  }

  // -- Roof --------------------------------------------------------------
  const roof = addBox(ctx, shell, 20.8, 0.28, ctx.metrics.roofDepth, COLOR.roof, 19.5, ctx.metrics.roofCenterY, ctx.metrics.roofCenterZ, ctx.metrics.roofAngle, 0, {
    roughness: 0.9,
    metalness: 0.04,
  });
  roof.castShadow = false;
  roof.receiveShadow = true;
  for (let index = 0; index < 14; index += 1) {
    const x = 9.55 + index * 1.5;
    const rib = addBox(ctx, shell, 0.08, 0.055, ctx.metrics.roofDepth - 0.5, COLOR.roofRib, x, ctx.metrics.roofCenterY + 0.17, ctx.metrics.roofCenterZ, ctx.metrics.roofAngle, 0, NO_SHADOW);
    setNoShadow(rib);
  }
  for (const x of [9.35, 29.65]) {
    addBox(ctx, shell, 0.16, 0.34, ctx.metrics.roofDepth - 0.3, COLOR.roofEdge, x, ctx.metrics.roofCenterY + 0.03, ctx.metrics.roofCenterZ, ctx.metrics.roofAngle, 0, NO_SHADOW);
  }
  // Front eave fascia + accent stripe.
  addBox(ctx, shell, 20.9, 0.34, 0.2, COLOR.roofEdge, 19.5, ctx.metrics.frontEave - 0.14, -6.33, 0, 0, NO_SHADOW);
  addBox(ctx, shell, 20.9, 0.075, 0.215, COLOR.accent, 19.5, ctx.metrics.frontEave - 0.31, -6.34, 0, 0, NO_SHADOW_AT_ALL);

  // Skylight strips and roof vents.
  for (const [x, z] of [
    [13.8, -14.15],
    [19.5, -14.4],
    [25.2, -14.15],
  ] as const) {
    addBox(ctx, shell, 3.0, 0.06, 1.5, 0xbfe6ff, x, ctx.roofSurfaceAt(z) + 0.035, z, ctx.metrics.roofAngle, 0, {
      roughness: 0.32,
      emissive: 0xbfe6ff,
      emissiveIntensity: 0.55,
      ...NO_SHADOW,
    });
  }
  for (const [x, z] of [
    [12.2, -13.2],
    [26.8, -13.7],
  ] as const) {
    const ventY = ctx.roofSurfaceAt(z);
    const stack = ctx.factory.cylinder(0.26, 0.34, 1.15, 10, 0x8b938c, { roughness: 0.85, ...NO_SHADOW });
    stack.position.set(x, ventY + 0.5, z);
    shell.add(stack);
    const cap = ctx.factory.cylinder(0.42, 0.42, 0.12, 10, 0x6d776f, { roughness: 0.85, ...NO_SHADOW });
    cap.position.set(x, ventY + 1.1, z);
    shell.add(cap);
  }

  // Interior rafters and purlins.
  for (let index = 0; index < 7; index += 1) {
    const x = 10.7 + index * 2.95;
    addBox(ctx, shell, 0.16, 0.22, ctx.metrics.roofDepth - 1.0, COLOR.timberDark, x, ctx.metrics.roofCenterY - 0.3, ctx.metrics.roofCenterZ, ctx.metrics.roofAngle, 0, NO_SHADOW);
  }
  for (const z of [-9.7, -13.5]) {
    addBox(ctx, shell, 18.6, 0.15, 0.15, COLOR.timberDark, 19.5, ctx.roofAt(z) - 0.42, z, 0, 0, NO_SHADOW);
  }

  // -- Front signage -----------------------------------------------------
  // Main picture sign above the header: parcel pictogram, four level pips and a
  // stock gauge. No generated texture is needed.
  for (const x of [16.0, 23.0]) {
    addBox(ctx, shell, 0.16, 1.8, 0.16, COLOR.steelDark, x, 6.35, -6.82, 0, 0, NO_SHADOW);
  }
  addBox(ctx, shell, 8.6, 1.22, 0.18, COLOR.sign, 19.5, 6.55, -6.88, 0, 0, NO_SHADOW);
  addBox(ctx, shell, 8.6, 0.09, 0.2, COLOR.accent, 19.5, 5.97, -6.86, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, shell, 5.2, 0.72, 0.08, COLOR.signPanel, 19.6, 6.6, -6.77, 0, 0, NO_SHADOW_AT_ALL);
  // Pictogram: three stacked parcels and a sorting chevron.
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, shell, 0.42, 0.3, 0.09, COLOR.parcel[index], 16.55 + index * 0.15, 6.4 + index * 0.19, -6.71, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, shell, 0.5, 0.13, 0.07, COLOR.accent, 18.3, 6.7, -6.71, 0, 0.7, NO_SHADOW_AT_ALL);
  addBox(ctx, shell, 0.5, 0.13, 0.07, COLOR.accent, 18.3, 6.42, -6.71, 0, -0.7, NO_SHADOW_AT_ALL);

  const levelPips: THREE.Object3D[] = [];
  for (let index = 0; index < 4; index += 1) {
    const x = 19.95 + index * 0.55;
    addBox(ctx, shell, 0.36, 0.3, 0.07, COLOR.off, x, 6.62, -6.72, 0, 0, NO_SHADOW_AT_ALL);
    const pip = addBox(ctx, shell, 0.28, 0.22, 0.09, COLOR.accent, x, 6.62, -6.7, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.accent,
      emissiveIntensity: 1.15,
      ...NO_SHADOW_AT_ALL,
    });
    levelPips.push(pip);
  }
  const stockPips: THREE.Object3D[] = [];
  for (let index = 0; index < 5; index += 1) {
    const x = 22.3 + index * 0.34;
    addBox(ctx, shell, 0.24, 0.13, 0.07, COLOR.off, x, 6.62, -6.72, 0, 0, NO_SHADOW_AT_ALL);
    const pip = addBox(ctx, shell, 0.2, 0.09, 0.09, COLOR.warm, x, 6.62, -6.7, 0, 0, {
      roughness: 0.45,
      emissive: COLOR.warm,
      emissiveIntensity: 0.9,
      ...NO_SHADOW_AT_ALL,
    });
    stockPips.push(pip);
  }

  // Small hanging sign right over the entrance.
  for (const x of [13.25, 14.75]) {
    addBox(ctx, shell, 0.05, 0.95, 0.05, COLOR.steelDark, x, headerY - 0.78, -7.55, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, shell, 2.05, 0.78, 0.12, COLOR.signPanel, 14, 4.2, -7.55, 0, 0, NO_SHADOW);
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, shell, 0.3, 0.3, 0.06, COLOR.parcel[index], 13.45 + index * 0.36, 4.2 + (index % 2) * 0.16 - 0.08, -7.48, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, shell, 0.45, 0.1, 0.06, COLOR.accent, 14.85, 4.3, -7.48, 0, -0.5, NO_SHADOW_AT_ALL);
  addBox(ctx, shell, 0.45, 0.1, 0.06, COLOR.accent, 14.85, 4.1, -7.48, 0, 0.5, NO_SHADOW_AT_ALL);

  // Exterior wall lanterns on the header.
  for (const x of [11.9, 17.1]) {
    addBox(ctx, shell, 0.5, 0.08, 0.08, COLOR.steelDark, x - 0.25, headerY + 0.32, -7.06, 0, 0, NO_SHADOW);
    addBox(ctx, shell, 0.22, 0.28, 0.22, COLOR.lamp, x, headerY + 0.2, -7.0, 0, 0, {
      roughness: 0.35,
      emissive: 0xffc46b,
      emissiveIntensity: 1.5,
      ...NO_SHADOW_AT_ALL,
    });
  }

  // Corner footings.
  for (const [x, z] of [
    [10.0, -7.1],
    [29.2, EAST_WALL_FRONT_Z],
    [10.0, -16.1],
    [29.2, -16.1],
  ] as const) {
    addBox(ctx, shell, 0.72, 0.85, 0.72, COLOR.concreteDark, x, terrainHeight(x, z) + 0.16, z, 0, 0, NO_SHADOW);
  }

  // -- Hanging lamps -----------------------------------------------------
  const pendants: Pendant[] = [];
  const pendantsSpec: Array<{ x: number; z: number; phase: number; light: boolean }> = [
    { x: 13.2, z: -9.4, phase: 0, light: true },
    { x: 21.8, z: -12.6, phase: 1.9, light: true },
    { x: 27.4, z: -8.7, phase: 3.4, light: false },
  ];
  for (const spec of pendantsSpec) {
    const group = new THREE.Group();
    group.name = 'warehouse:pendant';
    const ground = terrainHeight(spec.x, spec.z);
    const lampY = ground + 2.95;
    const cableTop = ctx.roofAt(spec.z) - 0.3;
    const cableHeight = Math.max(0.4, cableTop - lampY);
    addBox(ctx, group, 0.04, cableHeight, 0.04, COLOR.steelDark, spec.x, lampY + cableHeight / 2, spec.z, 0, 0, NO_SHADOW_AT_ALL);
    const shade = ctx.factory.cone(0.4, 0.26, 8, COLOR.steelDark, { roughness: 0.7, metalness: 0.2, ...NO_SHADOW });
    shade.position.set(spec.x, lampY + 0.2, spec.z);
    shade.rotation.x = Math.PI;
    group.add(shade);
    addBox(ctx, group, 0.17, 0.17, 0.17, COLOR.lamp, spec.x, lampY + 0.04, spec.z, 0, 0, {
      roughness: 0.3,
      emissive: 0xffc46b,
      emissiveIntensity: 2.1,
      ...NO_SHADOW_AT_ALL,
    });
    let light: THREE.PointLight | null = null;
    if (spec.light) {
      light = new THREE.PointLight(0xffcf8a, 6.5, 15, 1.8);
      light.position.set(spec.x, lampY - 0.15, spec.z);
      light.castShadow = false;
      group.add(light);
    }
    shell.add(group);
    pendants.push({ group, light, phase: spec.phase, baseIntensity: spec.light ? 6.5 : 0 });
  }

  return { pendants, levelPips, stockPips };
}

// ---------------------------------------------------------------------------
// Level 0 — manual storage and sorting
// ---------------------------------------------------------------------------

function buildRack(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  length: number,
  accent: number,
): void {
  const depth = 0.9;
  const base = Math.max(
    terrainHeight(x - depth / 2, z - length / 2),
    terrainHeight(x + depth / 2, z - length / 2),
    terrainHeight(x - depth / 2, z + length / 2),
    terrainHeight(x + depth / 2, z + length / 2),
  ) + 0.03;
  const postTop = base + 1.95;
  for (const px of [x - depth / 2, x + depth / 2]) {
    for (const pz of [z - length / 2, z + length / 2]) {
      const bottom = terrainHeight(px, pz) - 0.08;
      addBox(ctx, parent, 0.09, postTop - bottom, 0.09, COLOR.timber, px, (postTop + bottom) / 2, pz, 0, 0, {
        roughness: 0.92,
        ...NO_SHADOW,
      });
    }
  }
  for (const level of [0.55, 1.2]) {
    addBox(ctx, parent, depth + 0.08, 0.055, length + 0.06, COLOR.wood, x, base + level, z, 0, 0, NO_SHADOW);
  }
  addBox(ctx, parent, 0.05, 0.2, length * 0.9, COLOR.steelDark, x, base + 1.86, z, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.5, 0.16, 0.04, accent, x, base + 1.55, z + length / 2 + 0.04, 0, 0, NO_SHADOW_AT_ALL);
  for (const level of [0.55, 1.2]) {
    for (const slot of [-0.68, 0, 0.68]) {
      const width = 0.46 + ctx.random() * 0.15;
      const height = 0.32 + ctx.random() * 0.12;
      const depthSize = 0.42 + ctx.random() * 0.12;
      addParcel(
        ctx,
        parent,
        x + (ctx.random() - 0.5) * 0.08,
        base + level + 0.03 + height / 2,
        z + slot,
        width,
        height,
        depthSize,
        (ctx.random() - 0.5) * 0.16,
        false,
      );
    }
  }
}

function buildManualArea(ctx: WarehouseContext): { bulk: THREE.Group } {
  const manual = new THREE.Group();
  manual.name = 'warehouse:manual';
  ctx.root.add(manual);

  // West wall shelving, then the east wall rack beyond the sorter zone.
  buildRack(ctx, manual, 10.5, -9.2, 2.2, COLOR.blue);
  buildRack(ctx, manual, 10.5, -11.5, 2.2, COLOR.green);
  buildRack(ctx, manual, 10.5, -13.8, 2.2, COLOR.orange);
  buildRack(ctx, manual, 28.45, EAST_RACK_Z, 2.2, COLOR.blue);

  // Sorting table with a scan screen, trays and a hand-sorting backlog.
  const tableTop = ctx.metrics.tableTop;
  for (const dx of [-TABLE.width / 2 + 0.14, TABLE.width / 2 - 0.14]) {
    for (const dz of [-TABLE.depth / 2 + 0.14, TABLE.depth / 2 - 0.14]) {
      const x = TABLE.x + dx;
      const z = TABLE.z + dz;
      const ground = terrainHeight(x, z) - 0.1;
      addBox(ctx, manual, 0.1, tableTop - 0.05 - ground, 0.1, COLOR.steelDark, x, (tableTop - 0.05 + ground) / 2, z, 0, 0, NO_SHADOW);
    }
  }
  addBox(ctx, manual, TABLE.width, 0.09, TABLE.depth, COLOR.wood, TABLE.x, tableTop - 0.045, TABLE.z, 0, 0, NO_SHADOW);
  addBox(ctx, manual, TABLE.width - 0.3, 0.05, TABLE.depth - 0.25, 0x74593a, TABLE.x, tableTop - 0.35, TABLE.z, 0, 0, NO_SHADOW);
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, manual, 0.78, 0.08, 0.52, [COLOR.blue, COLOR.green, COLOR.orange][index], TABLE.x - 0.95 + index * 0.95, tableTop + 0.025, TABLE.z - 0.28, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, manual, 0.08, 0.42, 0.5, COLOR.steelDark, TABLE.x + 1.45, tableTop + 0.24, TABLE.z - 0.35, 0, 0, NO_SHADOW);
  addBox(ctx, manual, 0.06, 0.32, 0.42, COLOR.screen, TABLE.x + 1.43, tableTop + 0.26, TABLE.z - 0.35, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.75,
    ...NO_SHADOW_AT_ALL,
  });
  addBox(ctx, manual, 0.6, 0.24, 0.34, COLOR.woodDark, TABLE.x - 1.4, tableTop + 0.14, TABLE.z + 0.4, 0, 0, NO_SHADOW);
  for (let index = 0; index < 4; index += 1) {
    addParcel(ctx, manual, TABLE.x - 1.15 + index * 0.68, tableTop + 0.2, TABLE.z + 0.18, 0.4, 0.3, 0.34, (index - 1.5) * 0.14, index % 2 === 0);
  }
  for (let index = 0; index < 3; index += 1) {
    addParcel(ctx, manual, TABLE.x - 0.9 + index * 0.8, tableTop - 0.16, TABLE.z + 0.16, 0.36, 0.28, 0.42, 0.08, false);
  }

  // Front staging piles.
  const pile = (x: number, z: number): void => {
    const ground = terrainHeight(x, z);
    addBox(ctx, manual, 1.0, 0.1, 1.2, COLOR.woodDark, x, ground + 0.06, z, 0, 0, NO_SHADOW);
    for (const dx of [-0.34, 0, 0.34]) {
      addBox(ctx, manual, 0.28, 0.05, 1.1, COLOR.wood, x + dx, ground + 0.12, z, 0, 0, NO_SHADOW_AT_ALL);
    }
    for (let index = 0; index < 7; index += 1) {
      const layer = index < 4 ? 0 : 1;
      const slot = index % 4;
      const dx = (slot % 2 === 0 ? -0.24 : 0.24) + (ctx.random() - 0.5) * 0.06;
      const dz = (slot < 2 ? -0.26 : 0.26) + (ctx.random() - 0.5) * 0.06;
      const size = 0.46 + ctx.random() * 0.08;
      addParcel(ctx, manual, x + dx, ground + 0.18 + layer * 0.44 + size / 2, z + dz, size, size * 0.86, size * 0.92, (ctx.random() - 0.5) * 0.2, index % 3 === 0);
    }
  };
  pile(11.6, -7.8);
  pile(22.5, -8.05);

  // Pallet truck between the shelving and the entrance aisle.
  const truckX = 12.15;
  const truckZ = -12.35;
  const truckGround = terrainHeight(truckX, truckZ);
  addBox(ctx, manual, 0.62, 0.3, 1.35, COLOR.orange, truckX, truckGround + 0.35, truckZ, 0, 0, NO_SHADOW);
  addBox(ctx, manual, 0.34, 0.55, 0.42, COLOR.steelDark, truckX, truckGround + 0.5, truckZ + 0.58, 0, 0, NO_SHADOW);
  addBox(ctx, manual, 0.1, 0.1, 1.5, COLOR.steelDark, truckX, truckGround + 0.22, truckZ - 0.12, 0, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    const wheel = ctx.factory.cylinder(0.16, 0.16, 0.1, 10, 0x23282c, { roughness: 0.95, ...NO_SHADOW });
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(truckX + side * 0.34, truckGround + 0.16, truckZ + 0.42);
    manual.add(wheel);
    const fork = ctx.factory.box(0.1, 0.06, 0.95, COLOR.steelDark, { roughness: 0.8, ...NO_SHADOW });
    fork.position.set(truckX + side * 0.22, truckGround + 0.08, truckZ - 0.95);
    manual.add(fork);
  }
  addBox(ctx, manual, 0.07, 0.16, 0.07, COLOR.steelDark, truckX, truckGround + 0.75, truckZ + 0.86, 0, 0, NO_SHADOW);
  addBox(ctx, manual, 0.58, 0.07, 0.07, COLOR.steelDark, truckX, truckGround + 0.82, truckZ + 0.58, 0, 0, NO_SHADOW);

  // Wall destination board between the west racks.
  addBox(ctx, manual, 0.06, 0.95, 1.65, COLOR.sign, 10.03, terrainHeight(10, -10.4) + 2.15, -10.4, 0, 0, NO_SHADOW);
  addBox(ctx, manual, 0.04, 0.75, 1.45, 0x1d2f38, 10.06, terrainHeight(10, -10.4) + 2.15, -10.4, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, manual, 0.05, 0.12, 0.34, [COLOR.blue, COLOR.green, COLOR.orange, COLOR.warm][index], 10.09, terrainHeight(10, -10.4) + 2.42 - index * 0.17, -10.95 + index * 0.36, 0, 0, NO_SHADOW_AT_ALL);
  }

  // Coastal dressing: a lifebuoy by the door and a rope coil on a barrel.
  const buoyX = 10.06;
  const buoyZ = -7.75;
  const buoyY = terrainHeight(10, buoyZ) + 2.35;
  const buoy = ctx.factory.torus(0.34, 0.09, 0xf2efe4, { side: THREE.DoubleSide });
  buoy.rotation.y = Math.PI / 2;
  buoy.position.set(buoyX, buoyY, buoyZ);
  manual.add(buoy);
  for (const offset of [-0.33, 0.33]) {
    addBox(ctx, manual, 0.06, 0.9, 0.12, COLOR.red, buoyX + 0.02, buoyY + offset, buoyZ, 0, 0, NO_SHADOW_AT_ALL);
  }
  const ropeBarrelX = 10.85;
  const ropeBarrelZ = -7.35;
  const ropeGround = terrainHeight(ropeBarrelX, ropeBarrelZ);
  const ropeBarrel = ctx.factory.cylinder(0.3, 0.3, 0.72, 10, 0x7a5433, { roughness: 0.92, ...NO_SHADOW });
  ropeBarrel.position.set(ropeBarrelX, ropeGround + 0.36, ropeBarrelZ);
  manual.add(ropeBarrel);
  const ropeCoil = ctx.factory.cylinder(0.26, 0.26, 0.12, 12, 0xc9b184, { roughness: 0.95, ...NO_SHADOW });
  ropeCoil.position.set(ropeBarrelX, ropeGround + 0.78, ropeBarrelZ);
  manual.add(ropeCoil);

  // Level-0-only staging that gives way to the automation footprint.
  const bulk = new THREE.Group();
  bulk.name = 'warehouse:manual-bulk';
  ctx.root.add(bulk);
  for (const [x, z] of [
    [21.9, -13.2],
    [25.6, -12.7],
  ] as const) {
    const ground = terrainHeight(x, z);
    addBox(ctx, bulk, 1.0, 0.1, 1.2, COLOR.woodDark, x, ground + 0.06, z, 0, 0.35, NO_SHADOW);
    for (let index = 0; index < 6; index += 1) {
      const size = 0.44 + ctx.random() * 0.1;
      addParcel(ctx, bulk, x + (ctx.random() - 0.5) * 0.5, ground + 0.18 + Math.floor(index / 3) * 0.46 + size / 2, z + (index % 3 - 1) * 0.32, size, size * 0.88, size * 0.9, ctx.random() * 0.3, index % 2 === 0);
    }
    const barrel = ctx.factory.cylinder(0.28, 0.28, 0.72, 10, 0x7a5433, { roughness: 0.92, ...NO_SHADOW });
    barrel.position.set(x + 0.95, ground + 0.38, z + 0.3);
    bulk.add(barrel);
  }

  return { bulk };
}

// ---------------------------------------------------------------------------
// Level 1 — conveyor
// ---------------------------------------------------------------------------

function addBeltLeg(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  topY: number,
): void {
  const bottom = terrainHeight(x, z) - 0.1;
  addBox(ctx, parent, 0.09, topY - bottom, 0.09, COLOR.steelDark, x, (topY + bottom) / 2, z, 0, 0, NO_SHADOW);
}

function buildConveyor(ctx: WarehouseContext, motion: WarehouseMotion): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:conveyor';
  ctx.root.add(group);

  const beltY = ctx.metrics.beltY;
  const length = CONVEYOR.x1 - CONVEYOR.x0;
  const centreX = (CONVEYOR.x0 + CONVEYOR.x1) / 2;
  const ground = terrainHeight(centreX, CONVEYOR.z);

  // -- Structural channels, guide rails and braced legs -------------------
  addBox(ctx, group, length + 0.16, 0.055, 1.02, 0x1b2225, centreX, beltY - 0.035, CONVEYOR.z, 0, 0, NO_SHADOW_AT_ALL);
  for (const side of [-1, 1]) {
    const z = CONVEYOR.z + side * 0.62;
    addBox(ctx, group, length + 0.56, 0.075, 0.15, COLOR.beltRail, centreX, beltY - 0.07, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, length + 0.56, 0.22, 0.06, COLOR.steelDark, centreX, beltY - 0.2, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, length + 0.56, 0.055, 0.14, COLOR.steel, centreX, beltY - 0.34, z, 0, 0, NO_SHADOW);
    for (let index = 0; index < 7; index += 1) {
      addBox(ctx, group, 0.055, 0.055, 0.055, COLOR.steelLight, CONVEYOR.x0 + 0.45 + index * 1.75, beltY - 0.07, z + side * 0.082, 0, 0, NO_SHADOW_AT_ALL);
    }
    addBox(ctx, group, length + 0.3, 0.09, 0.05, COLOR.beltRail, centreX, beltY + 0.075, CONVEYOR.z + side * 0.575, 0, 0, NO_SHADOW);
    addBox(ctx, group, length * 0.1, 0.032, 0.068, COLOR.hazard, CONVEYOR.x0 + 0.48, beltY + 0.13, CONVEYOR.z + side * 0.575, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, length * 0.1, 0.032, 0.068, COLOR.hazard, CONVEYOR.x1 - 0.48, beltY + 0.13, CONVEYOR.z + side * 0.575, 0, 0, NO_SHADOW_AT_ALL);
  }
  for (const x of [17.2, 19.5, 21.8, 24.1, 26.4, 28.0]) {
    for (const dz of [-0.52, 0.52]) {
      const z = CONVEYOR.z + dz;
      const bottom = terrainHeight(x, z) - 0.02;
      const top = beltY - 0.37;
      addBox(ctx, group, 0.08, top - bottom, 0.08, COLOR.steelDark, x, (top + bottom) / 2, z, 0, 0, NO_SHADOW);
      addBox(ctx, group, 0.22, 0.035, 0.22, COLOR.steel, x, bottom + 0.018, z, 0, 0, NO_SHADOW);
      addBox(ctx, group, 0.075, 0.075, 0.075, COLOR.steelLight, x - 0.02, bottom + 0.07, z, 0, 0, NO_SHADOW_AT_ALL);
    }
    addBox(ctx, group, 0.075, 0.075, 1.12, COLOR.steel, x, beltY - 0.37, CONVEYOR.z, 0, 0, NO_SHADOW);
  }
  for (const [xA, xB] of [[17.2, 19.5], [21.8, 24.1], [26.4, 28.0]] as const) {
    const yA = terrainHeight(xA, CONVEYOR.z + 0.54) + 0.16;
    const yB = beltY - 0.38;
    const run = xB - xA;
    const rise = yB - yA;
    const brace = addBox(ctx, group, Math.hypot(run, rise), 0.045, 0.045, COLOR.steelDark, (xA + xB) / 2, (yA + yB) / 2, CONVEYOR.z + 0.54, 0, 0, NO_SHADOW);
    brace.rotation.z = Math.atan2(rise, run);
  }
  addBox(ctx, group, length * 0.9, 0.055, 0.16, COLOR.steelDark, centreX + 0.1, beltY - 0.36, CONVEYOR.z - 0.76, 0, 0, NO_SHADOW);
  addBox(ctx, group, length * 0.84, 0.045, 0.045, 0x1d2527, centreX + 0.1, beltY - 0.31, CONVEYOR.z - 0.77, 0, 0, NO_SHADOW_AT_ALL);
  for (const x of [20.1, 25.25]) {
    addBox(ctx, group, 0.2, 0.18, 0.16, COLOR.steelDark, x, beltY - 0.4, CONVEYOR.z - 0.8, 0, 0, NO_SHADOW);
    const led = addBox(ctx, group, 0.06, 0.05, 0.04, COLOR.green, x, beltY - 0.35, CONVEYOR.z - 0.9, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.green,
      emissiveIntensity: 1.5,
      ...NO_SHADOW_AT_ALL,
    });
    motion.blinkers.push({ object: led, phase: x, rate: 0.9 });
  }

  // -- Return rollers and end drums ---------------------------------------
  for (const [index, x] of [18.0, 20.2, 22.4, 24.6, 26.8].entries()) {
    const spinner = addRoller(ctx, group, x, beltY - 0.13, CONVEYOR.z, 0.075, 0.96, 'z');
    motion.beltRollers.push({ object: spinner, radius: 0.075, mode: 'belt', phase: index * 0.7 });
    for (const dz of [-0.52, 0.52]) {
      addBox(ctx, group, 0.08, 0.2, 0.06, COLOR.steelDark, x, beltY - 0.17, CONVEYOR.z + dz, 0, 0, NO_SHADOW_AT_ALL);
    }
  }
  for (const [index, x] of [CONVEYOR.x0 - 0.03, CONVEYOR.x1 + 0.02].entries()) {
    const spinner = addRoller(ctx, group, x, beltY - 0.02, CONVEYOR.z, 0.11, 1.05, 'z', 0x5c686b);
    motion.beltRollers.push({ object: spinner, radius: 0.11, mode: 'belt', phase: index * 1.4 });
  }

  // -- Moving slat surface ------------------------------------------------
  for (let index = 0; index < BELT_SLAT_COUNT; index += 1) {
    const slat = ctx.factory.box(0.38, 0.05, 1.035, index % 2 === 0 ? COLOR.belt : 0x39464a, {
      roughness: 0.9,
      metalness: 0.12,
      ...NO_SHADOW_AT_ALL,
    });
    group.add(slat);
    motion.beltSlats.push(slat);
  }

  // -- Cartons riding the main line ---------------------------------------
  const beltSpecs = [
    { width: 0.52, height: 0.34, depth: 0.4, strap: false, fragile: false },
    { width: 0.44, height: 0.42, depth: 0.36, strap: true, fragile: false },
    { width: 0.38, height: 0.28, depth: 0.34, strap: false, fragile: true },
    { width: 0.56, height: 0.3, depth: 0.44, strap: false, fragile: false },
    { width: 0.42, height: 0.36, depth: 0.38, strap: false, fragile: false },
    { width: 0.48, height: 0.32, depth: 0.42, strap: true, fragile: false },
    { width: 0.36, height: 0.24, depth: 0.32, strap: false, fragile: false },
    { width: 0.54, height: 0.38, depth: 0.4, strap: false, fragile: true },
    { width: 0.4, height: 0.3, depth: 0.36, strap: false, fragile: false },
    { width: 0.46, height: 0.44, depth: 0.38, strap: true, fragile: false },
  ] as const;
  for (let index = 0; index < beltSpecs.length; index += 1) {
    const spec = beltSpecs[index]!;
    const carton = createCarton(ctx, {
      width: spec.width,
      height: spec.height,
      depth: spec.depth,
      tone: index + 1,
      strap: spec.strap,
      fragile: spec.fragile,
    });
    group.add(carton);
    motion.beltRiders.push({
      mesh: carton,
      offset: (index + 0.42) / beltSpecs.length,
      lane: (index % 3 - 1) * CONVEYOR.lane,
      height: spec.height,
      yaw: (ctx.random() - 0.5) * 0.26,
      phase: index * 1.61,
    });
  }

  // -- Enclosed infeed hood ------------------------------------------------
  addBox(ctx, group, 1.22, 1.22, 1.38, COLOR.steelDark, 16.45, beltY + 0.42, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.38, 0.14, 1.5, COLOR.roof, 16.43, beltY + 1.09, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.86, 0.16, 1.2, COLOR.belt, 16.38, beltY + 1.18, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.04, 0.68, 0.92, 0x0d1416, 17.07, beltY + 0.35, CONVEYOR.z, 0, 0, NO_SHADOW_AT_ALL);
  for (const dz of [-0.52, 0.52]) {
    addBox(ctx, group, 0.12, 0.8, 0.1, COLOR.steel, 17.1, beltY + 0.38, CONVEYOR.z + dz, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.13, 0.16, 0.11, COLOR.hazard, 17.11, beltY + 0.15, CONVEYOR.z + dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.13, 0.12, 1.2, COLOR.steel, 17.1, beltY + 0.83, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.15, 0.07, 1.26, COLOR.hazard, 17.11, beltY + 0.94, CONVEYOR.z, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.04, 0.44, 0.7, COLOR.steel, 15.82, beltY + 0.52, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.05, 0.06, 0.34, COLOR.steelLight, 15.79, beltY + 0.7, CONVEYOR.z - 0.15, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, group, 0.72, 0.035, 0.08, 0x1c2426, 16.38, beltY + 1.18, CONVEYOR.z - 0.42 + index * 0.28, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.3, 0.28, 0.06, COLOR.sign, 16.45, beltY + 0.67, CONVEYOR.z + 0.72, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.18, 0.07, 0.04, COLOR.accent, 16.45, beltY + 0.71, CONVEYOR.z + 0.76, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.18, 0.07, 0.04, COLOR.accent, 16.45, beltY + 0.62, CONVEYOR.z + 0.76, 0, 0, NO_SHADOW_AT_ALL);
  const hoodLamp = addBox(ctx, group, 0.16, 0.12, 0.16, COLOR.warm, 16.45, beltY + 1.19, CONVEYOR.z + 0.48, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.warm,
    emissiveIntensity: 1.6,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: hoodLamp, phase: 0.3, rate: 5.2 });
  const hoodBeacon = ctx.factory.cylinder(0.075, 0.09, 0.18, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 1.8,
  });
  addBox(ctx, group, 0.11, 0.32, 0.11, COLOR.steelDark, 16.45, beltY + 1.27, CONVEYOR.z - 0.46, 0, 0, NO_SHADOW);
  hoodBeacon.position.set(16.45, beltY + 1.5, CONVEYOR.z - 0.46);
  group.add(hoodBeacon);
  motion.spinners.push({ object: hoodBeacon, rate: 6.2 });

  // -- Label printer and emergency stop beside the line --------------------
  const printerX = 20.2;
  const printerZ = CONVEYOR.z + 0.86;
  addBox(ctx, group, 0.13, 0.8, 0.13, COLOR.steelDark, printerX, ground + 0.4, printerZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.22, 0.035, 0.22, COLOR.steel, printerX, ground + 0.02, printerZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.34, 0.34, 0.34, COLOR.steel, printerX, beltY + 0.16, printerZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.26, 0.22, 0.03, COLOR.signPanel, printerX, beltY + 0.2, printerZ + 0.18, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.17, 0.07, 0.02, COLOR.screen, printerX - 0.02, beltY + 0.24, printerZ + 0.2, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.8,
    ...NO_SHADOW_AT_ALL,
  });
  addBox(ctx, group, 0.18, 0.28, 0.02, COLOR.label, printerX, beltY - 0.1, printerZ + 0.17, 0.2, 0, NO_SHADOW_AT_ALL);
  const printerLed = addBox(ctx, group, 0.06, 0.06, 0.04, COLOR.green, printerX + 0.12, beltY + 0.34, printerZ + 0.19, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.green,
    emissiveIntensity: 1.5,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: printerLed, phase: 1.4, rate: 3.1 });
  addBox(ctx, group, 0.04, 0.04, 0.46, 0x1d2527, printerX, ground + 0.44, printerZ - 0.38, 0.5, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.24, 0.3, 0.12, COLOR.hazard, 19.15, beltY + 0.36, CONVEYOR.z + 0.72, 0, 0, NO_SHADOW);
  const lineEstop = ctx.factory.cylinder(0.075, 0.075, 0.07, 10, COLOR.red, {
    roughness: 0.5,
    ...NO_SHADOW_AT_ALL,
  });
  lineEstop.rotation.x = Math.PI / 2;
  lineEstop.position.set(19.15, beltY + 0.36, CONVEYOR.z + 0.8);
  group.add(lineEstop);
  addBox(ctx, group, 0.04, 0.04, 0.32, 0x1d2527, 19.15, beltY + 0.2, CONVEYOR.z + 0.64, 0, 0, NO_SHADOW_AT_ALL);

  // -- Inspection and dimensioning arch ------------------------------------
  const archX = 21.2;
  for (const side of [-1, 1]) {
    const z = CONVEYOR.z + side * 0.74;
    addBox(ctx, group, 0.13, 2.46, 0.13, COLOR.steelDark, archX, ground + 1.23, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.24, 0.09, 0.24, COLOR.steel, archX, ground + 0.045, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.15, 0.16, 0.15, COLOR.hazard, archX, beltY + 0.18, z, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.1, 0.2, 0.18, COLOR.steel, archX, beltY + 0.62, CONVEYOR.z + side * 0.6, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.045, 0.06, 0.045, COLOR.red, archX, beltY + 0.62, CONVEYOR.z + side * 0.52, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.red,
      emissiveIntensity: 1.6,
      ...NO_SHADOW_AT_ALL,
    });
  }
  addBox(ctx, group, 0.17, 0.17, 1.74, COLOR.steelDark, archX, beltY + 1.66, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.46, 0.32, 0.64, COLOR.signPanel, archX, beltY + 1.4, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.56, 0.07, 0.74, COLOR.steelDark, archX, beltY + 1.6, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.3, 0.14, 0.02, COLOR.screen, archX, beltY + 1.46, CONVEYOR.z + 0.33, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.9,
    ...NO_SHADOW_AT_ALL,
  });
  addBox(ctx, group, 0.16, 0.05, 0.025, COLOR.accent, archX, beltY + 1.32, CONVEYOR.z + 0.335, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.accent,
    emissiveIntensity: 1.2,
    ...NO_SHADOW_AT_ALL,
  });
  addBox(ctx, group, 0.36, 0.14, 0.6, COLOR.steelDark, archX, beltY + 1.07, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.14, 0.24, 0.2, COLOR.steel, archX, beltY + 1.2, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.16, 0.045, 0.42, COLOR.screen, archX, beltY + 1.0, CONVEYOR.z + 0.04, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.8,
    ...NO_SHADOW_AT_ALL,
  });
  for (const [index, dx] of [-0.11, 0.11].entries()) {
    addBox(ctx, group, 0.075, 0.075, 0.05, index === 0 ? COLOR.green : COLOR.warm, archX + dx, beltY + 1.07, CONVEYOR.z + 0.31, 0, 0, {
      roughness: 0.4,
      emissive: index === 0 ? COLOR.green : COLOR.warm,
      emissiveIntensity: 1.5,
      ...NO_SHADOW_AT_ALL,
    });
  }
  for (let index = 0; index < 2; index += 1) {
    const laser = addBox(ctx, group, 0.026, 0.02, 0.96, COLOR.red, archX - 0.08 + index * 0.16, beltY + 0.42 + index * 0.08, CONVEYOR.z, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.red,
      emissiveIntensity: 1.7,
      ...NO_SHADOW_AT_ALL,
    });
    motion.blinkers.push({ object: laser, phase: 0.7 + index * 1.1, rate: 8.5 + index * 1.4 });
  }
  const archBeacon = ctx.factory.cylinder(0.08, 0.1, 0.2, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 1.9,
  });
  archBeacon.position.set(archX, beltY + 1.82, CONVEYOR.z);
  group.add(archBeacon);
  motion.spinners.push({ object: archBeacon, rate: 4.6 });
  addBox(ctx, group, 0.045, 0.4, 0.045, 0x1d2527, archX + 0.2, beltY + 1.35, CONVEYOR.z + 0.78, 0.25, 0, NO_SHADOW_AT_ALL);

  // -- Control cabinet on the east wall ------------------------------------
  const cabinetX = 28.8;
  const cabinetZ = -12.9;
  const cabinetGround = terrainHeight(cabinetX, cabinetZ);
  addBox(ctx, group, 0.42, 0.12, 1.02, COLOR.concreteDark, cabinetX, cabinetGround + 0.06, cabinetZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.34, 1.36, 0.94, COLOR.steelDark, cabinetX, cabinetGround + 0.78, cabinetZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.045, 1.12, 0.8, COLOR.steel, cabinetX - 0.195, cabinetGround + 0.82, cabinetZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.035, 0.34, 0.46, COLOR.screen, cabinetX - 0.225, cabinetGround + 1.03, cabinetZ - 0.08, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.75,
    ...NO_SHADOW_AT_ALL,
  });
  for (let index = 0; index < 2; index += 1) {
    addBox(ctx, group, 0.025, 0.05, 0.28, index === 0 ? COLOR.green : COLOR.accent, cabinetX - 0.23, cabinetGround + 1.14 - index * 0.09, cabinetZ - 0.08, 0, 0, {
      roughness: 0.4,
      emissive: index === 0 ? COLOR.green : COLOR.accent,
      emissiveIntensity: 1.2,
      ...NO_SHADOW_AT_ALL,
    });
  }
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, group, 0.05, 0.1, 0.1, [COLOR.green, COLOR.warm, COLOR.red][index], cabinetX - 0.19, cabinetGround + 0.72, cabinetZ - 0.24 + index * 0.22, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.07, 0.32, 0.16, COLOR.label, cabinetX - 0.22, cabinetGround + 0.68, cabinetZ + 0.3, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.24, 0.24, 0.06, COLOR.hazard, cabinetX - 0.23, cabinetGround + 1.2, cabinetZ + 0.26, 0, 0, NO_SHADOW_AT_ALL);
  const cabinetEstop = ctx.factory.cylinder(0.075, 0.075, 0.08, 10, COLOR.red, {
    roughness: 0.5,
    ...NO_SHADOW_AT_ALL,
  });
  cabinetEstop.rotation.z = Math.PI / 2;
  cabinetEstop.position.set(cabinetX - 0.28, cabinetGround + 1.2, cabinetZ + 0.26);
  group.add(cabinetEstop);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, group, 0.03, 0.035, 0.34, 0x1b2325, cabinetX - 0.225, cabinetGround + 0.42 + index * 0.07, cabinetZ, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.46, 0.07, 1.04, COLOR.roof, cabinetX, cabinetGround + 1.48, cabinetZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.12, 0.5, 0.12, COLOR.steelDark, cabinetX, cabinetGround + 1.76, cabinetZ, 0, 0, NO_SHADOW);
  const cabinetLamp = addBox(ctx, group, 0.16, 0.16, 0.16, COLOR.green, cabinetX, cabinetGround + 2.04, cabinetZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.green,
    emissiveIntensity: 1.4,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: cabinetLamp, phase: 2.2, rate: 1.4 });
  addBox(ctx, group, 0.09, 1.05, 0.09, COLOR.steelDark, cabinetX + 0.04, cabinetGround + 2.3, cabinetZ + 0.36, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.07, 0.07, 0.7, COLOR.steelDark, cabinetX + 0.04, cabinetGround + 2.82, cabinetZ + 0.02, 0, 0, NO_SHADOW_AT_ALL);

  // -- Outfeed guard and collection tote -----------------------------------
  addBox(ctx, group, 0.72, 0.92, 1.38, COLOR.steelDark, 28.56, beltY + 0.34, CONVEYOR.z, 0, 0, NO_SHADOW);
  for (const dz of [-0.58, 0.58]) {
    addBox(ctx, group, 0.06, 0.9, 0.08, COLOR.hazard, 28.19, beltY + 0.34, CONVEYOR.z + dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.07, 0.14, 1.16, COLOR.accent, 28.93, beltY + 0.57, CONVEYOR.z, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.74, 0.08, 1.42, COLOR.hazard, 28.56, beltY + 0.83, CONVEYOR.z, 0, 0, NO_SHADOW_AT_ALL);
  const toteZ = -12.5;
  const toteGround = terrainHeight(28.25, toteZ);
  addBox(ctx, group, 0.98, 0.09, 0.86, COLOR.steelDark, 28.25, toteGround + 0.08, toteZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.94, 0.46, 0.07, COLOR.wall[2], 28.25, toteGround + 0.36, toteZ - 0.38, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.07, 0.46, 0.76, COLOR.wall[2], 27.81, toteGround + 0.36, toteZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.07, 0.46, 0.76, COLOR.wall[2], 28.69, toteGround + 0.36, toteZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.94, 0.46, 0.07, COLOR.wall[2], 28.25, toteGround + 0.36, toteZ + 0.38, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.98, 0.08, 0.86, COLOR.warm, 28.25, toteGround + 0.64, toteZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.74, 0.22, 0.04, COLOR.sign, 28.25, toteGround + 0.39, toteZ + 0.425, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 3; index += 1) {
    const carton = createCarton(ctx, {
      width: 0.4 + index * 0.03,
      height: 0.28,
      depth: 0.32,
      tone: index + 1,
      fragile: index === 1,
    });
    carton.position.set(28.2 + (index - 1) * 0.22, toteGround + 0.285 + (index === 1 ? 0.28 : 0), toteZ + (index === 1 ? 0.12 : -0.1));
    carton.rotation.y = index * 0.22 - 0.18;
    group.add(carton);
  }
  addChute(ctx, group, 28.2, toteZ + 0.28, toteGround + 0.68, CONVEYOR.z - 0.52, beltY + 0.02, 0.8);

  // -- Drive motor, gearbox and fan at the outfeed -------------------------
  const driveX = 27.86;
  const driveZ = CONVEYOR.z + 0.86;
  addBox(ctx, group, 0.64, 0.15, 0.46, COLOR.steelDark, driveX, ground + 0.12, driveZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.36, 0.34, 0.34, COLOR.steel, driveX - 0.2, beltY - 0.28, driveZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.28, 0.26, 0.28, COLOR.steelDark, driveX - 0.2, beltY + 0.02, driveZ, 0, 0, NO_SHADOW);
  const motor = ctx.factory.cylinder(0.17, 0.17, 0.58, 12, 0x4c5a5f, {
    roughness: 0.58,
    metalness: 0.32,
    ...NO_SHADOW,
  });
  motor.rotation.x = Math.PI / 2;
  motor.position.set(driveX + 0.12, beltY - 0.28, driveZ - 0.2);
  group.add(motor);
  for (let index = 0; index < 5; index += 1) {
    const fin = ctx.factory.cylinder(0.205, 0.205, 0.028, 12, 0x3b474b, {
      roughness: 0.7,
      metalness: 0.26,
      ...NO_SHADOW_AT_ALL,
    });
    fin.rotation.x = Math.PI / 2;
    fin.position.set(driveX + 0.12, beltY - 0.28, driveZ - 0.38 + index * 0.09);
    group.add(fin);
  }
  const fanMount = new THREE.Group();
  fanMount.position.set(driveX + 0.12, beltY - 0.28, driveZ + 0.13);
  fanMount.rotation.x = Math.PI / 2;
  group.add(fanMount);
  const fan = new THREE.Group();
  fanMount.add(fan);
  for (let index = 0; index < 2; index += 1) {
    const blade = ctx.factory.box(0.055, 0.025, 0.3, 0x1f272a, { roughness: 0.7, ...NO_SHADOW_AT_ALL });
    blade.rotation.y = index * (Math.PI / 2);
    fan.add(blade);
  }
  const fanHub = ctx.factory.cylinder(0.055, 0.055, 0.06, 8, COLOR.steelLight, {
    roughness: 0.5,
    metalness: 0.4,
    ...NO_SHADOW_AT_ALL,
  });
  fan.add(fanHub);
  motion.spinners.push({ object: fan, rate: 9.5 });
  addBox(ctx, group, 0.54, 0.07, 0.36, COLOR.hazard, driveX, beltY + 0.07, driveZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.12, 0.12, 0.24, COLOR.steelDark, driveX - 0.4, beltY - 0.1, driveZ + 0.08, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.04, 0.04, 0.52, 0x1d2527, driveX + 0.32, beltY - 0.1, driveZ - 0.12, 0.25, 0, NO_SHADOW_AT_ALL);

  // -- Feed conveyor climbing from the sorting table ------------------------
  // The local +z axis of the ramp points back up the slope toward the table,
  // which keeps the belt and cleats right way up while matching both ends.
  const feedStartY = ctx.metrics.tableTop + 0.06;
  const feedEndY = beltY + 0.02;
  const feedStartZ = -10.0;
  const feedEndZ = -11.18;
  const feedRun = feedEndZ - feedStartZ;
  const feedDrop = feedStartY - feedEndY;
  const feedAngle = Math.atan2(-feedDrop, -feedRun);
  const feedLength = Math.hypot(feedRun, feedDrop);
  const feedMidY = (feedStartY + feedEndY) / 2;
  const feedMidZ = (feedStartZ + feedEndZ) / 2;
  addBox(ctx, group, 0.82, 0.075, feedLength, COLOR.steel, TABLE.x, feedMidY - 0.05, feedMidZ, feedAngle, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.065, 0.17, feedLength, COLOR.beltRail, TABLE.x + side * 0.43, feedMidY + 0.035, feedMidZ, feedAngle, 0, NO_SHADOW);
    addBox(ctx, group, 0.055, 0.04, feedLength * 0.9, COLOR.hazard, TABLE.x + side * 0.438, feedMidY + 0.135, feedMidZ, feedAngle, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.06, 0.06, feedLength * 0.8, 0x1d2527, TABLE.x + side * 0.37, feedMidY - 0.1, feedMidZ, feedAngle, 0, NO_SHADOW_AT_ALL);
  }
  addBeltLeg(ctx, group, TABLE.x - 0.32, feedStartZ - 0.2, feedStartY - 0.26);
  addBeltLeg(ctx, group, TABLE.x + 0.32, feedStartZ - 0.2, feedStartY - 0.26);
  addBeltLeg(ctx, group, TABLE.x - 0.32, feedEndZ + 0.2, feedEndY - 0.26);
  addBeltLeg(ctx, group, TABLE.x + 0.32, feedEndZ + 0.2, feedEndY - 0.26);
  for (const [index, zRoll, yRoll] of [[0, feedStartZ - 0.04, feedStartY - 0.03], [1, feedEndZ + 0.06, feedEndY - 0.03]] as const) {
    const spinner = addRoller(ctx, group, TABLE.x, yRoll, zRoll, 0.07, 0.72, 'x', 0x5c686b);
    motion.beltRollers.push({ object: spinner, radius: 0.07, mode: 'feed', phase: index * 0.9 });
  }
  for (let index = 0; index < FEED_CLEAT_COUNT; index += 1) {
    const cleat = ctx.factory.box(0.78, 0.065, 0.065, index % 2 === 0 ? COLOR.steelDark : 0x405055, {
      roughness: 0.82,
      ...NO_SHADOW_AT_ALL,
    });
    cleat.rotation.x = feedAngle;
    group.add(cleat);
    motion.feedCleats.push({ mesh: cleat, offset: (index + 0.35) / FEED_CLEAT_COUNT });
  }
  addBox(ctx, group, 0.9, 0.62, 0.5, COLOR.steelDark, TABLE.x, ctx.metrics.tableTop + 0.32, -9.98, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.94, 0.08, 0.54, COLOR.steel, TABLE.x, ctx.metrics.tableTop + 0.65, -9.98, 0, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.06, 0.48, 0.06, COLOR.steelDark, TABLE.x + side * 0.38, ctx.metrics.tableTop + 0.14, -9.98, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.08, 0.18, 0.08, COLOR.steel, TABLE.x + side * 0.45, ctx.metrics.tableTop + 0.36, -10.2, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 0.34, 0.38, 0.24, COLOR.steel, TABLE.x + 0.56, ctx.metrics.tableTop + 0.18, -9.82, 0, 0, NO_SHADOW);
  const feedLamp = addBox(ctx, group, 0.1, 0.1, 0.1, COLOR.green, TABLE.x + 0.56, ctx.metrics.tableTop + 0.43, -9.82, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.green,
    emissiveIntensity: 1.4,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: feedLamp, phase: 0.8, rate: 2.6 });
  const feedMotor = ctx.factory.cylinder(0.11, 0.11, 0.34, 10, 0x4c5a5f, {
    roughness: 0.58,
    metalness: 0.32,
    ...NO_SHADOW,
  });
  feedMotor.rotation.z = Math.PI / 2;
  feedMotor.position.set(TABLE.x + 0.62, ctx.metrics.tableTop + 0.13, -9.72);
  group.add(feedMotor);

  // Merge cheeks arch over the main line so neither stream can collide while
  // table parcels drop into the flow.
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.055, 0.34, 0.56, COLOR.steelDark, TABLE.x + side * 0.46, beltY + 0.63, -11.22, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.062, 0.075, 0.6, COLOR.hazard, TABLE.x + side * 0.463, beltY + 0.83, -11.22, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.92, 0.055, 0.075, COLOR.steel, TABLE.x, beltY + 0.86, -11.48, 0, 0, NO_SHADOW);
  const feedSpecs = [
    { width: 0.42, height: 0.28, depth: 0.32, tone: 1, fragile: false },
    { width: 0.36, height: 0.32, depth: 0.3, tone: 3, fragile: true },
    { width: 0.44, height: 0.24, depth: 0.34, tone: 2, fragile: false },
    { width: 0.38, height: 0.3, depth: 0.32, tone: 0, fragile: false },
  ] as const;
  for (let index = 0; index < feedSpecs.length; index += 1) {
    const spec = feedSpecs[index]!;
    const carton = createCarton(ctx, {
      width: spec.width,
      height: spec.height,
      depth: spec.depth,
      tone: spec.tone,
      fragile: spec.fragile,
      strap: index === 2,
    });
    group.add(carton);
    const laneX = TABLE.x + (index % 2 === 0 ? -0.12 : 0.12);
    motion.feedRiders.push({
      mesh: carton,
      offset: (index + 0.2) / feedSpecs.length,
      from: { x: laneX, y: feedStartY + 0.02 + spec.height / 2, z: feedStartZ + 0.12 },
      to: { x: laneX * 0.5 + TABLE.x * 0.5, y: feedEndY + 0.02 + spec.height / 2, z: feedEndZ - 0.06 },
      tilt: feedAngle,
      spin: index % 2 === 0 ? 0.12 : -0.1,
    });
  }

  return group;
}

// ---------------------------------------------------------------------------
// Level 2 — automatic sorter
// ---------------------------------------------------------------------------

function addChute(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  startZ: number,
  startY: number,
  endZ: number,
  endY: number,
  width: number,
): void {
  const runZ = endZ - startZ;
  const drop = startY - endY;
  const angle = Math.atan2(drop, runZ);
  const length = Math.hypot(runZ, drop);
  addBox(ctx, parent, width, 0.055, length, COLOR.beltRail, x, (startY + endY) / 2, (startZ + endZ) / 2, angle, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, parent, 0.05, 0.22, length, COLOR.steelDark, x + side * (width / 2 + 0.025), (startY + endY) / 2 + 0.11, (startZ + endZ) / 2, angle, 0, NO_SHADOW);
    addBox(ctx, parent, 0.065, 0.055, length * 0.94, COLOR.steel, x + side * (width / 2 + 0.028), (startY + endY) / 2 + 0.235, (startZ + endZ) / 2, angle, 0, NO_SHADOW_AT_ALL);
  }
  // Roller lip at the upper mouth keeps cartons from catching on the edge.
  addBox(ctx, parent, width + 0.14, 0.07, 0.09, COLOR.steelDark, x, startY - 0.015, startZ - 0.04, angle, 0, NO_SHADOW);
  addBox(ctx, parent, width * 0.9, 0.035, 0.07, COLOR.hazard, x, startY + 0.015, startZ + 0.015, angle, 0, NO_SHADOW_AT_ALL);
}

function buildSorter(ctx: WarehouseContext, motion: WarehouseMotion): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:sorter';
  ctx.root.add(group);

  const beltY = ctx.metrics.beltY;
  const ground = terrainHeight(SORTER_X, CONVEYOR.z);

  // -- Automatic scanner gantry --------------------------------------------
  for (const side of [-1, 1]) {
    const z = CONVEYOR.z + side * 0.76;
    addBox(ctx, group, 0.15, 2.46, 0.15, COLOR.steelDark, SORTER_X, ground + 1.23, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.26, 0.09, 0.26, COLOR.steel, SORTER_X, ground + 0.045, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.17, 0.2, 0.17, COLOR.hazard, SORTER_X, beltY + 0.24, z, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.1, 0.22, 0.16, COLOR.steel, SORTER_X, beltY + 0.72, CONVEYOR.z + side * 0.65, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.055, 0.065, 0.05, COLOR.red, SORTER_X, beltY + 0.72, CONVEYOR.z + side * 0.56, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.red,
      emissiveIntensity: 1.6,
      ...NO_SHADOW_AT_ALL,
    });
    addBox(ctx, group, 0.045, 0.42, 0.045, 0x1d2527, SORTER_X + 0.13, beltY + 1.16, z, 0.22, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.2, 0.2, 1.8, COLOR.steelDark, SORTER_X, beltY + 1.73, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.72, 0.4, 0.84, COLOR.signPanel, SORTER_X, beltY + 1.45, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.56, 0.08, 0.74, COLOR.steelDark, SORTER_X, beltY + 1.69, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.36, 0.15, 0.02, COLOR.screen, SORTER_X, beltY + 1.51, CONVEYOR.z + 0.43, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.9,
    ...NO_SHADOW_AT_ALL,
  });
  addBox(ctx, group, 0.22, 0.045, 0.025, COLOR.accent, SORTER_X, beltY + 1.38, CONVEYOR.z + 0.435, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.accent,
    emissiveIntensity: 1.2,
    ...NO_SHADOW_AT_ALL,
  });
  const gantryLens = ctx.factory.cylinder(0.09, 0.14, 0.16, 12, COLOR.steelDark, {
    roughness: 0.45,
    metalness: 0.3,
    ...NO_SHADOW,
  });
  gantryLens.position.set(SORTER_X, beltY + 1.18, CONVEYOR.z);
  group.add(gantryLens);
  const gantryLensGlow = ctx.factory.cylinder(0.055, 0.075, 0.04, 12, COLOR.red, {
    roughness: 0.35,
    emissive: COLOR.red,
    emissiveIntensity: 2,
    ...NO_SHADOW_AT_ALL,
  });
  gantryLensGlow.position.set(SORTER_X, beltY + 1.08, CONVEYOR.z);
  group.add(gantryLensGlow);
  for (let index = 0; index < 3; index += 1) {
    const laser = addBox(ctx, group, 0.028, 0.022, 0.98, COLOR.red, SORTER_X - 0.08 + index * 0.08, beltY + 0.36 + index * 0.06, CONVEYOR.z, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.red,
      emissiveIntensity: 1.8,
      ...NO_SHADOW_AT_ALL,
    });
    motion.blinkers.push({ object: laser, phase: 0.5 + index * 1.1, rate: 9.5 + index * 1.3 });
  }
  const gantryBeacon = ctx.factory.cylinder(0.13, 0.13, 0.22, 8, COLOR.warm, {
    roughness: 0.4,
    emissive: COLOR.warm,
    emissiveIntensity: 1.6,
  });
  gantryBeacon.position.set(SORTER_X, beltY + 1.98, CONVEYOR.z);
  group.add(gantryBeacon);
  motion.spinners.push({ object: gantryBeacon, rate: 3.4 });

  // -- Three pneumatic pushers, gravity chutes and low destination totes ----
  const retractedZ = CONVEYOR.z - 0.72;
  const rodStartZ = CONVEYOR.z - 0.88;
  for (let index = 0; index < DIVERT_X.length; index += 1) {
    const x = DIVERT_X[index]!;
    const accent = [COLOR.blue, COLOR.green, COLOR.orange][index]!;

    // Mounting frame, cylinder and support foot behind the belt.
    addBox(ctx, group, 0.15, 1.65, 0.15, COLOR.steelDark, x, ground + 0.825, CONVEYOR.z - 1.11, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.32, 0.08, 0.32, COLOR.steel, x, ground + 0.04, CONVEYOR.z - 1.11, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.62, 0.12, 0.2, COLOR.steelDark, x, beltY + 0.93, CONVEYOR.z - 1.11, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.42, 0.3, 0.44, COLOR.steel, x, beltY + 0.23, CONVEYOR.z - 0.66, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.36, 0.09, 0.09, COLOR.steelDark, x, beltY + 0.41, CONVEYOR.z - 0.66, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.06, 0.14, 0.06, COLOR.hazard, x - 0.18, beltY + 0.2, CONVEYOR.z - 0.9, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.06, 0.14, 0.06, COLOR.hazard, x + 0.18, beltY + 0.2, CONVEYOR.z - 0.9, 0, 0, NO_SHADOW_AT_ALL);
    const indicator = addBox(ctx, group, 0.2, 0.09, 0.06, accent, x, beltY + 0.96, CONVEYOR.z - 0.96, 0, 0, {
      roughness: 0.4,
      emissive: accent,
      emissiveIntensity: 1.8,
      ...NO_SHADOW_AT_ALL,
    });

    const rod = ctx.factory.box(0.085, 0.085, 1, COLOR.steelLight, {
      roughness: 0.35,
      metalness: 0.55,
      ...NO_SHADOW_AT_ALL,
    });
    rod.position.set(x, beltY + 0.23, rodStartZ);
    group.add(rod);

    const head = new THREE.Group();
    head.position.set(x, beltY + 0.23, retractedZ);
    head.add(ctx.factory.box(0.58, 0.44, 0.075, accent, { roughness: 0.7, metalness: 0.14, ...NO_SHADOW }));
    const pad = ctx.factory.box(0.5, 0.34, 0.035, 0x2b3437, { roughness: 0.92, ...NO_SHADOW_AT_ALL });
    pad.position.z = 0.052;
    head.add(pad);
    const shoe = ctx.factory.box(0.17, 0.17, 0.34, COLOR.steelDark, { roughness: 0.8, ...NO_SHADOW });
    shoe.position.z = -0.2;
    head.add(shoe);
    for (const side of [-1, 1]) {
      const guide = ctx.factory.box(0.035, 0.035, 0.52, COLOR.steel, { roughness: 0.55, metalness: 0.4, ...NO_SHADOW_AT_ALL });
      guide.position.set(side * 0.22, 0.12, -0.28);
      head.add(guide);
      const stripe = ctx.factory.box(0.055, 0.2, 0.02, COLOR.hazard, { roughness: 0.8, ...NO_SHADOW_AT_ALL });
      stripe.position.set(side * 0.27, 0, 0.045);
      head.add(stripe);
    }
    group.add(head);
    motion.pushers.push({
      head,
      rod,
      indicator,
      phase: index * 0.34,
      retractedZ,
      rodStartZ,
    });

    // Chute and open tote. The chute actually descends from the belt into
    // the open north rim of the bin, so stock falls rather than climbs.
    const binZ = -9.75;
    const binGround = terrainHeight(x, binZ);
    const chuteStartZ = CONVEYOR.z + 0.55;
    const chuteEndZ = binZ - 0.02;
    const chuteEndY = binGround + 0.63;
    addChute(ctx, group, x, chuteStartZ, beltY + 0.07, chuteEndZ, chuteEndY, 0.86);
    for (const zSupport of [-10.85, -10.45]) {
      const t = (zSupport - chuteStartZ) / (chuteEndZ - chuteStartZ);
      const underside = beltY + 0.07 + (chuteEndY - (beltY + 0.07)) * t - 0.04;
      addBeltLeg(ctx, group, x - 0.36, zSupport, underside);
      addBeltLeg(ctx, group, x + 0.36, zSupport, underside);
    }
    const eyePost = addBox(ctx, group, 0.08, 0.55, 0.08, COLOR.steelDark, x + 0.5, ground + 0.28, chuteStartZ + 0.12, 0, 0, NO_SHADOW);
    eyePost.receiveShadow = false;
    const eyeLed = addBox(ctx, group, 0.07, 0.07, 0.07, accent, x + 0.5, ground + 0.58, chuteStartZ + 0.12, 0, 0, {
      roughness: 0.4,
      emissive: accent,
      emissiveIntensity: 1.6,
      ...NO_SHADOW_AT_ALL,
    });
    motion.blinkers.push({ object: eyeLed, phase: 1.2 + index * 0.8, rate: 3.2 });
    addBin(ctx, group, x, binZ, accent);
    for (let parcelIndex = 0; parcelIndex < 5; parcelIndex += 1) {
      const layer = parcelIndex < 3 ? 0 : 1;
      const slot = parcelIndex % 3;
      addParcel(
        ctx,
        group,
        x + (slot - 1) * 0.28 + (layer ? 0.06 : 0),
        binGround + 0.31 + layer * 0.27,
        binZ + (slot === 1 ? -0.12 : 0.13) + (layer ? 0.04 : 0),
        0.34,
        0.26,
        0.3,
        (ctx.random() - 0.5) * 0.36,
        parcelIndex === 1,
      );
    }

    const rider = createCarton(ctx, {
      width: 0.42,
      height: 0.28,
      depth: 0.34,
      tone: index + 1,
      strap: index === 1,
      fragile: index === 2,
    });
    group.add(rider);
    motion.chuteRiders.push({
      mesh: rider,
      offset: index * 0.31,
      from: { x, y: beltY + 0.19, z: CONVEYOR.z + 0.45 },
      via: { x, y: chuteEndY + 0.15, z: chuteEndZ },
      to: { x: x + (index - 1) * 0.08, y: binGround + 0.32, z: binZ + 0.14 },
      tilt: 0.16,
      spin: index % 2 === 0 ? 0.18 : -0.14,
    });
  }

  // -- Elevated mezzanine and gravity feed into the line --------------------
  const deckY = 2.12;
  const upperStartY = deckY + 0.08;
  const upperEndY = beltY + 0.06;
  const upperChuteAngle = Math.atan2(upperStartY - upperEndY, UPPER_FEED.frontZ - UPPER_FEED.backZ);
  addChute(ctx, group, UPPER_FEED.x, UPPER_FEED.backZ, upperStartY, UPPER_FEED.frontZ, upperEndY, 1.06);
  for (const [x, z] of [
    [UPPER_FEED.x - 0.4, -14.25],
    [UPPER_FEED.x + 0.4, -14.25],
    [UPPER_FEED.x - 0.4, -13.15],
    [UPPER_FEED.x + 0.4, -13.15],
  ] as const) {
    const t = (z - UPPER_FEED.backZ) / (UPPER_FEED.frontZ - UPPER_FEED.backZ);
    const underside = upperStartY + (upperEndY - upperStartY) * t - 0.06;
    addBeltLeg(ctx, group, x, z, underside);
    const plate = addBox(ctx, group, 0.22, 0.035, 0.22, COLOR.steel, x, terrainHeight(x, z) + 0.018, z, 0, 0, NO_SHADOW);
    plate.receiveShadow = false;
  }
  // Mezzanine deck, columns and guard rails.
  addBox(ctx, group, 1.9, 0.11, 1.34, COLOR.steelDark, 22.0, deckY - 0.055, -15.58, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.64, 0.035, 1.12, COLOR.steel, 22.0, deckY + 0.02, -15.58, 0, 0, NO_SHADOW);
  for (const x of [21.12, 22.88]) {
    for (const z of [-16.13, -15.05]) {
      const bottom = terrainHeight(x, z) - 0.02;
      addBox(ctx, group, 0.1, deckY - bottom, 0.1, COLOR.steelDark, x, (deckY + bottom) / 2, z, 0, 0, NO_SHADOW);
      addBox(ctx, group, 0.26, 0.035, 0.26, COLOR.steel, x, bottom + 0.018, z, 0, 0, NO_SHADOW);
    }
    const brace = addBox(ctx, group, 0.055, 1.0, 0.055, COLOR.steelDark, x, 1.05, -15.58, 0.5, 0, NO_SHADOW);
    brace.rotation.z = 0.75;
  }
  for (const x of [21.08, 22.92]) {
    addBox(ctx, group, 0.07, 2.26, 0.07, COLOR.steelDark, x, deckY + 1.13, -16.16, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.07, 2.26, 0.07, COLOR.steelDark, x, deckY + 1.13, -14.98, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.055, 0.06, 1.24, COLOR.steel, x, deckY + 1.92, -15.57, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.06, 0.06, 1.24, COLOR.hazard, x, deckY + 1.2, -15.57, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 1.9, 0.07, 0.07, COLOR.steel, 22.0, deckY + 2.02, -16.16, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.9, 0.06, 0.06, COLOR.hazard, 22.0, deckY + 2.02, -14.98, 0, 0, NO_SHADOW_AT_ALL);
  // Ladder up the west cheek.
  for (const z of [-15.66, -15.16]) {
    addBox(ctx, group, 0.055, deckY, 0.055, COLOR.steel, 20.96, deckY / 2 + 0.08, z, 0, 0, NO_SHADOW);
  }
  for (let index = 0; index < 6; index += 1) {
    addBox(ctx, group, 0.065, 0.045, 0.5, COLOR.steelDark, 20.96, 0.42 + index * 0.32, -15.41, 0, 0, NO_SHADOW_AT_ALL);
  }
  // Hopper and stock staged on the deck.
  addBox(ctx, group, 1.42, 0.52, 0.4, COLOR.steelDark, 22.0, deckY + 0.27, -15.96, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.48, 0.08, 0.46, COLOR.hazard, 22.0, deckY + 0.55, -15.96, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 1.2, 0.3, 0.06, COLOR.sign, 22.0, deckY + 1.18, -14.99, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.9, 0.09, 0.04, COLOR.accent, 22.0, deckY + 1.18, -14.955, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 4; index += 1) {
    addParcel(
      ctx,
      group,
      21.42 + index * 0.38,
      deckY + 0.19 + (index === 3 ? 0.29 : 0),
      -15.35 + (index % 2) * 0.18,
      0.38,
      0.3,
      0.36,
      (index - 1.5) * 0.14,
      index % 2 === 0,
    );
  }
  const upperBeacon = ctx.factory.cylinder(0.075, 0.09, 0.2, 8, COLOR.green, {
    roughness: 0.35,
    emissive: COLOR.green,
    emissiveIntensity: 1.7,
  });
  upperBeacon.position.set(21.08, deckY + 2.3, -15.58);
  group.add(upperBeacon);
  motion.spinners.push({ object: upperBeacon, rate: 2.7 });

  const upperSpecs = [
    { width: 0.42, height: 0.3, depth: 0.38, tone: 0, fragile: false },
    { width: 0.38, height: 0.26, depth: 0.34, tone: 2, fragile: true },
    { width: 0.46, height: 0.32, depth: 0.4, tone: 3, fragile: false },
    { width: 0.4, height: 0.28, depth: 0.36, tone: 1, fragile: false },
  ] as const;
  for (let index = 0; index < upperSpecs.length; index += 1) {
    const spec = upperSpecs[index]!;
    const rider = createCarton(ctx, {
      width: spec.width,
      height: spec.height,
      depth: spec.depth,
      tone: spec.tone,
      fragile: spec.fragile,
      strap: index === 2,
    });
    group.add(rider);
    const laneX = UPPER_FEED.x + (index % 2 === 0 ? -0.1 : 0.1);
    motion.inclineRiders.push({
      mesh: rider,
      offset: (index + 0.25) / upperSpecs.length,
      from: { x: laneX, y: upperStartY + 0.025 + spec.height / 2, z: UPPER_FEED.backZ + 0.08 },
      to: { x: laneX * 0.5 + UPPER_FEED.x * 0.5, y: upperEndY + 0.025 + spec.height / 2, z: UPPER_FEED.frontZ - 0.08 },
      tilt: upperChuteAngle,
      spin: index % 2 === 0 ? 0.14 : -0.12,
    });
  }

  // -- Destination board on the back wall -----------------------------------
  // High enough that it never clips the head of a courier in the entrance aisle.
  addBox(ctx, group, 4.8, 1.15, 0.1, COLOR.sign, 15.6, 7.55, BACK_WALL_Z + 0.26, 0, 0, NO_SHADOW);
  addBox(ctx, group, 4.8, 0.08, 0.12, COLOR.accent, 15.6, 8.14, BACK_WALL_Z + 0.26, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, group, 1.0, 0.4, 0.06, [COLOR.blue, COLOR.green, COLOR.orange, COLOR.warm][index], 13.85 + index * 1.16, 7.72, BACK_WALL_Z + 0.33, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.8, 0.09, 0.05, 0xdfe9e4, 13.85 + index * 1.16, 7.43, BACK_WALL_Z + 0.34, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.22, 0.08, 0.055, COLOR.screen, 13.85 + index * 1.16, 7.25, BACK_WALL_Z + 0.34, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.screen,
      emissiveIntensity: 0.8,
      ...NO_SHADOW_AT_ALL,
    });
  }

  return group;
}

// ---------------------------------------------------------------------------
// Level 3 — distribution hub
// ---------------------------------------------------------------------------

function buildVan(ctx: WarehouseContext, parent: THREE.Object3D): void {
  const x = 11.35;
  const z = -4.15;
  const ground = terrainHeight(x, z);
  const van = new THREE.Group();
  van.name = 'warehouse:van';
  van.position.set(x, ground, z);
  parent.add(van);

  addBox(ctx, van, 2.95, 0.38, 1.46, COLOR.steelDark, 0, 0.42, 0, 0, 0, NO_SHADOW);
  addBox(ctx, van, 2.05, 1.42, 1.46, 0xdfe4da, -0.42, 1.31, 0, 0, 0, { roughness: 0.72, metalness: 0.06 });
  addBox(ctx, van, 0.9, 1.02, 1.44, COLOR.accent, 1.02, 1.02, 0, 0, 0, { roughness: 0.7, metalness: 0.08 });
  addBox(ctx, van, 0.1, 0.55, 1.2, COLOR.signPanel, 1.48, 1.28, 0, 0, 0, { roughness: 0.4, metalness: 0.2 });
  addBox(ctx, van, 2.05, 0.1, 0.05, COLOR.blue, -0.42, 1.66, 0.745, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, van, 2.05, 0.1, 0.05, COLOR.warm, -0.42, 1.5, 0.745, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, van, 2.05, 0.1, 0.05, COLOR.blue, -0.42, 1.66, -0.745, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, van, 2.05, 0.1, 0.05, COLOR.warm, -0.42, 1.5, -0.745, 0, 0, NO_SHADOW_AT_ALL);
  for (const dx of [-0.95, 1.02]) {
    for (const dz of [-0.72, 0.72]) {
      const wheel = ctx.factory.cylinder(0.3, 0.3, 0.18, 12, 0x23282c, { roughness: 0.95, ...NO_SHADOW });
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(dx, 0.3, dz);
      van.add(wheel);
    }
  }
  addBox(ctx, van, 0.5, 0.18, 1.5, COLOR.steelDark, 1.52, 0.5, 0, 0, 0, NO_SHADOW);
  addBox(ctx, van, 0.18, 0.12, 0.18, COLOR.warm, 1.02, 1.6, 0, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.warm,
    emissiveIntensity: 1.4,
    ...NO_SHADOW_AT_ALL,
  });
}

function buildHub(ctx: WarehouseContext, motion: WarehouseMotion): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:hub';
  ctx.root.add(group);

  // Dispatch booth on the rear-east terrace.
  const boothX = 27.55;
  const boothZ = -15.1;
  const boothGround = Math.max(
    terrainHeight(26.3, -14.3),
    terrainHeight(28.8, -14.3),
    terrainHeight(26.3, -15.9),
    terrainHeight(28.8, -15.9),
  );
  addBox(ctx, group, 2.9, 0.4, 1.9, COLOR.concreteDark, boothX, boothGround + 0.2, boothZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 2.7, 0.14, 1.7, 0x6d6252, boothX, boothGround + 0.45, boothZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 2.7, 1.5, 0.12, COLOR.timber, boothX, boothGround + 1.3, boothZ - 0.8, 0, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.12, 1.5, 1.6, COLOR.timber, boothX + side * 1.3, boothGround + 1.3, boothZ, 0, 0, NO_SHADOW);
    addBox(ctx, group, 1.0, 0.8, 0.06, COLOR.screen, boothX + side * 0.7, boothGround + 1.55, boothZ + 0.78, 0, 0, {
      roughness: 0.35,
      emissive: COLOR.screen,
      emissiveIntensity: 0.65,
      ...NO_SHADOW_AT_ALL,
    });
  }
  addBox(ctx, group, 1.2, 0.08, 0.08, COLOR.steelDark, boothX, boothGround + 2.2, boothZ - 0.8, 0, 0, NO_SHADOW);
  addBox(ctx, group, 2.9, 0.14, 2.0, 0x3f514e, boothX, boothGround + 2.28, boothZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.7, 0.36, 0.08, COLOR.sign, boothX, boothGround + 2.5, boothZ + 0.94, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.4, 0.09, 0.05, COLOR.accent, boothX, boothGround + 2.5, boothZ + 0.99, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.accent,
    emissiveIntensity: 0.9,
    ...NO_SHADOW_AT_ALL,
  });
  // Desk, screens and a stool visible through the front opening.
  addBox(ctx, group, 1.3, 0.08, 0.62, COLOR.wood, boothX, boothGround + 1.05, boothZ + 0.3, 0, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.06, 0.6, 0.5, COLOR.steelDark, boothX + side * 0.6, boothGround + 0.75, boothZ + 0.3, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.62, 0.4, 0.05, COLOR.screen, boothX + side * 0.4, boothGround + 1.32, boothZ + 0.25, 0, 0, {
      roughness: 0.35,
      emissive: COLOR.screen,
      emissiveIntensity: 0.8,
      ...NO_SHADOW_AT_ALL,
    });
  }
  addBox(ctx, group, 0.42, 0.1, 0.42, COLOR.orange, boothX, boothGround + 0.72, boothZ + 0.62, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.1, 0.45, 0.1, COLOR.steelDark, boothX, boothGround + 0.42, boothZ + 0.62, 0, 0, NO_SHADOW);

  // Ceiling transfer crane over the main line.
  const railY = ctx.metrics.beltY + 2.85;
  addBox(ctx, group, 9.6, 0.13, 0.13, COLOR.steelDark, 22.4, railY, CONVEYOR.z, 0, 0, NO_SHADOW);
  for (const x of [17.8, 27.0]) {
    addBox(ctx, group, 0.22, 0.4, 0.3, COLOR.steel, x, railY - 0.2, CONVEYOR.z, 0, 0, NO_SHADOW);
  }
  const trolley = new THREE.Group();
  trolley.add(ctx.factory.box(0.62, 0.3, 0.5, COLOR.warm, { roughness: 0.6, metalness: 0.2, ...NO_SHADOW }));
  trolley.add(ctx.factory.box(0.2, 0.2, 0.32, COLOR.steelDark, { roughness: 0.7, ...NO_SHADOW }));
  trolley.position.set(22.4, railY - 0.28, CONVEYOR.z);
  group.add(trolley);
  const cable = ctx.factory.box(0.055, 1, 0.055, COLOR.steelDark, { roughness: 0.8, ...NO_SHADOW_AT_ALL });
  cable.position.set(0, -0.5, 0);
  trolley.add(cable);
  const load = new THREE.Group();
  load.add(ctx.factory.box(0.52, 0.38, 0.44, COLOR.parcel[0], { roughness: 0.93, ...NO_SHADOW }));
  load.add(ctx.factory.box(0.09, 0.39, 0.45, COLOR.tape, { roughness: 0.9, ...NO_SHADOW_AT_ALL }));
  load.position.set(0, -1.2, 0);
  trolley.add(load);
  motion.crane = { trolley, cable, parcel: load, centreX: 22.4, travel: 3.4 };

  // Roof plant.
  for (const [x, z] of [
    [14.0, -13.9],
    [25.0, -14.6],
  ] as const) {
    const surface = ctx.roofSurfaceAt(z);
    addBox(ctx, group, 1.1, 0.58, 0.9, 0x9aa39c, x, surface + 0.3, z, 0, 0, { roughness: 0.8, metalness: 0.12, ...NO_SHADOW });
    const fan = ctx.factory.cylinder(0.3, 0.3, 0.08, 12, 0x5f6b6f, { roughness: 0.6, ...NO_SHADOW_AT_ALL });
    fan.position.set(x, surface + 0.63, z);
    group.add(fan);
    const grille = ctx.factory.cylinder(0.34, 0.34, 0.03, 12, 0x424d51, { roughness: 0.7, ...NO_SHADOW_AT_ALL });
    grille.position.set(x, surface + 0.68, z);
    group.add(grille);
    const led = addBox(ctx, group, 0.16, 0.06, 0.16, COLOR.green, x + 0.38, surface + 0.5, z - 0.3, 0, 0, {
      roughness: 0.35,
      emissive: COLOR.green,
      emissiveIntensity: 1.2,
      ...NO_SHADOW_AT_ALL,
    });
    motion.blinkers.push({ object: led, phase: x, rate: 0.9 });
  }
  const antennaZ = -9.9;
  const antennaBase = ctx.roofSurfaceAt(antennaZ);
  const mast = ctx.factory.cylinder(0.05, 0.07, 2.0, 8, 0x8b9494, { roughness: 0.6, metalness: 0.25, ...NO_SHADOW });
  mast.position.set(27.9, antennaBase + 1.0, antennaZ);
  group.add(mast);
  const antennaBeacon = ctx.factory.sphere(0.14, 8, 6, COLOR.warm, {
    roughness: 0.3,
    emissive: COLOR.warm,
    emissiveIntensity: 2,
  });
  antennaBeacon.position.set(27.9, antennaBase + 2.05, antennaZ);
  group.add(antennaBeacon);
  motion.spinners.push({ object: antennaBeacon, rate: 2.1 });

  // Hub sign crown above the always-on tenant sign on the front header.
  for (const x of [16.4, 23.6]) {
    addBox(ctx, group, 0.17, 1.6, 0.17, COLOR.steelDark, x, 7.98, -6.82, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 8.6, 1.05, 0.16, COLOR.sign, 20.0, 8.35, -6.88, 0, 0, NO_SHADOW);
  addBox(ctx, group, 8.6, 0.1, 0.18, COLOR.accent, 20.0, 7.9, -6.86, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 8.6, 0.1, 0.18, COLOR.warm, 20.0, 8.78, -6.86, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, group, 0.32, 0.66, 0.09, [COLOR.blue, COLOR.green, COLOR.orange, COLOR.warm][index], 17.9 + index * 1.22, 8.35, -6.77, 0, 0, NO_SHADOW_AT_ALL);
  }
  const crownBeacon = ctx.factory.cylinder(0.11, 0.11, 0.3, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 1.8,
  });
  crownBeacon.position.set(20.0, 8.98, -6.85);
  group.add(crownBeacon);
  motion.spinners.push({ object: crownBeacon, rate: 4.2 });

  // Chaser LEDs along the front fascia.
  for (let index = 0; index < 10; index += 1) {
    const x = 11.0 + index * 1.9;
    const led = addBox(ctx, group, 0.2, 0.12, 0.12, COLOR.accent, x, ctx.metrics.frontEave - 0.24, -6.22, 0, 0, {
      roughness: 0.35,
      emissive: COLOR.accent,
      emissiveIntensity: 1.8,
      ...NO_SHADOW_AT_ALL,
    });
    motion.chaser.push(led);
  }

  // Flags on the roof ridge side.
  for (const [x, z] of [
    [12.4, -10.2],
    [26.6, -11.0],
  ] as const) {
    const surface = ctx.roofSurfaceAt(z);
    const pole = ctx.factory.cylinder(0.045, 0.055, 2.3, 8, 0xd6d2c4, { roughness: 0.55, metalness: 0.2, ...NO_SHADOW });
    pole.position.set(x, surface + 1.15, z);
    group.add(pole);
    const cloth = new THREE.Group();
    cloth.add(ctx.factory.box(0.95, 0.5, 0.035, COLOR.accent, { roughness: 0.85, ...NO_SHADOW_AT_ALL }));
    cloth.add(ctx.factory.box(0.5, 0.09, 0.04, 0xf2efe4, { roughness: 0.85, ...NO_SHADOW_AT_ALL }));
    cloth.position.set(x + 0.52, surface + 1.85, z);
    group.add(cloth);
    motion.flags.push({ object: cloth, baseYaw: 0, phase: x });
  }

  // Delivery van and its painted bay.
  buildVan(ctx, group);
  addBox(ctx, group, 0.1, 0.03, 3.4, COLOR.warm, 9.75, terrainHeight(9.75, -4.15) + 0.06, -4.15, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.1, 0.03, 3.4, COLOR.warm, 12.95, terrainHeight(12.95, -4.15) + 0.06, -4.15, 0, 0, NO_SHADOW_AT_ALL);

  // Hub pylon sign beside the approach.
  const pylonX = 10.55;
  const pylonZ = -5.75;
  const pylonGround = terrainHeight(pylonX, pylonZ);
  addBox(ctx, group, 0.16, 2.4, 0.16, COLOR.steelDark, pylonX, pylonGround + 1.2, pylonZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.5, 0.86, 0.12, COLOR.sign, pylonX, pylonGround + 2.2, pylonZ, 0, -0.32, NO_SHADOW);
  addBox(ctx, group, 1.5, 0.09, 0.14, COLOR.accent, pylonX, pylonGround + 2.56, pylonZ, 0, -0.32, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, group, 0.28, 0.3, 0.05, [COLOR.blue, COLOR.green, COLOR.orange][index], pylonX - 0.38 + index * 0.38, pylonGround + 2.12, pylonZ + 0.08, 0, -0.32, NO_SHADOW_AT_ALL);
  }
  const pylonBeacon = ctx.factory.sphere(0.09, 8, 6, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 1.8,
  });
  pylonBeacon.position.set(pylonX, pylonGround + 2.72, pylonZ);
  group.add(pylonBeacon);
  motion.spinners.push({ object: pylonBeacon, rate: 5.2 });

  return group;
}

// ---------------------------------------------------------------------------
// Level 2 — automated pallet dispatch
// ---------------------------------------------------------------------------

function buildForklift(ctx: WarehouseContext, motion: WarehouseMotion): ForkliftDemo {
  const body = new THREE.Group();
  body.name = 'warehouse:forklift';

  // -- Chassis, counterweight and orange cowls -----------------------------
  addBox(ctx, body, 1.02, 0.18, 0.82, COLOR.steelDark, 0, 0.34, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.88, 0.34, 0.78, COLOR.orange, -0.04, 0.57, 0, 0, 0, { roughness: 0.64, metalness: 0.12, ...NO_SHADOW });
  addBox(ctx, body, 0.22, 0.58, 0.82, COLOR.orange, -0.5, 0.56, 0, 0, 0, { roughness: 0.66, metalness: 0.12, ...NO_SHADOW });
  addBox(ctx, body, 0.13, 0.2, 0.86, COLOR.steelDark, -0.62, 0.35, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.26, 0.1, 0.86, COLOR.orange, -0.5, 0.87, 0, 0, 0, { roughness: 0.66, metalness: 0.12, ...NO_SHADOW });
  addBox(ctx, body, 0.42, 0.07, 0.9, COLOR.steelDark, -0.5, 0.93, 0, 0, 0, NO_SHADOW);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, body, 0.035, 0.13, 0.105, index % 2 === 0 ? COLOR.hazard : 0x2e3638, -0.638, 0.58, -0.3 + index * 0.2, 0, 0, NO_SHADOW_AT_ALL);
  }
  for (const side of [-1, 1]) {
    addBox(ctx, body, 0.5, 0.24, 0.075, COLOR.orange, -0.08, 0.58, side * 0.42, 0, 0, { roughness: 0.66, metalness: 0.12, ...NO_SHADOW });
    addBox(ctx, body, 0.06, 0.11, 0.13, COLOR.steelDark, -0.02, 0.45, side * 0.48, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.28, 0.05, 0.14, COLOR.steelDark, 0.02, 0.34, side * 0.49, 0, 0, NO_SHADOW);
    for (let index = 0; index < 3; index += 1) {
      addBox(ctx, body, 0.16, 0.035, 0.03, 0x1f2729, -0.24, 0.53 + index * 0.075, side * 0.462, 0, 0, NO_SHADOW_AT_ALL);
    }
    addBox(ctx, body, 0.48, 0.065, 0.16, COLOR.steelDark, -0.35, 0.45, side * 0.475, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.48, 0.065, 0.16, COLOR.steelDark, 0.35, 0.45, side * 0.475, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.54, 0.055, 0.025, COLOR.accent, 0, 0.72, side * 0.462, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, body, 0.12, 0.1, 0.025, COLOR.hazard, -0.44, 0.58, side * 0.426, 0, 0, NO_SHADOW_AT_ALL);
  }
  // Exhaust stack on the rear corner.
  const exhaust = ctx.factory.cylinder(0.045, 0.055, 0.48, 8, 0x2c3336, {
    roughness: 0.7,
    metalness: 0.3,
    ...NO_SHADOW,
  });
  exhaust.position.set(-0.46, 1.03, 0.3);
  body.add(exhaust);
  addBox(ctx, body, 0.12, 0.055, 0.12, 0x3d4548, -0.46, 1.28, 0.3, 0, 0, NO_SHADOW);

  // -- Operator station -----------------------------------------------------
  addBox(ctx, body, 0.38, 0.1, 0.44, 0x272e31, -0.14, 0.83, 0, 0, 0, NO_SHADOW);
  const backrest = addBox(ctx, body, 0.11, 0.48, 0.42, 0x2a3134, -0.33, 1.1, 0, 0, 0, NO_SHADOW);
  backrest.rotation.z = -0.12;
  addBox(ctx, body, 0.06, 0.2, 0.3, COLOR.orange, -0.37, 0.94, 0, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, body, 0.26, 0.05, 0.56, COLOR.steelDark, 0.02, 0.68, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.24, 0.34, 0.56, COLOR.steelDark, 0.22, 0.87, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.13, 0.13, 0.02, COLOR.screen, 0.25, 0.96, 0.292, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.9,
    ...NO_SHADOW_AT_ALL,
  });
  addBox(ctx, body, 0.08, 0.04, 0.02, COLOR.accent, 0.25, 0.86, 0.292, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.accent,
    emissiveIntensity: 1.2,
    ...NO_SHADOW_AT_ALL,
  });
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, body, 0.035, 0.035, 0.02, [COLOR.green, COLOR.warm, COLOR.red][index], 0.14 + index * 0.06, 1.03, 0.292, 0, 0, NO_SHADOW_AT_ALL);
  }
  // Twin hydraulic control levers.
  for (const dz of [-0.27, 0.27]) {
    addBox(ctx, body, 0.035, 0.34, 0.035, COLOR.steel, -0.02, 0.9, dz, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.075, 0.075, 0.075, dz < 0 ? COLOR.red : COLOR.hazard, -0.02, 1.09, dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  // Tilted steering column and three-spoke wheel.
  addBox(ctx, body, 0.08, 0.44, 0.08, COLOR.steelDark, 0.12, 0.98, 0, 0, 0, NO_SHADOW);
  const steerMount = new THREE.Group();
  steerMount.position.set(0.15, 1.19, 0);
  steerMount.rotation.z = -0.36;
  body.add(steerMount);
  const steerFace = new THREE.Group();
  steerFace.rotation.y = Math.PI / 2;
  steerMount.add(steerFace);
  const steerWheel = new THREE.Group();
  steerFace.add(steerWheel);
  steerWheel.add(ctx.factory.torus(0.135, 0.025, 0x252c2f, { side: THREE.DoubleSide }));
  addBox(ctx, steerWheel, 0.24, 0.028, 0.03, 0x2c3437, 0, 0, 0, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, steerWheel, 0.028, 0.24, 0.03, 0x2c3437, 0, 0, 0, 0, 0, NO_SHADOW_AT_ALL);
  const steerHub = ctx.factory.cylinder(0.045, 0.045, 0.055, 8, COLOR.steel, {
    roughness: 0.5,
    metalness: 0.4,
    ...NO_SHADOW_AT_ALL,
  });
  steerHub.rotation.x = Math.PI / 2;
  steerWheel.add(steerHub);

  // -- Overhead guard, lamps, mirrors, beacon -------------------------------
  const roofY = 1.84;
  for (const [gx, gz] of [[-0.3, -0.37], [-0.3, 0.37], [0.35, -0.37], [0.35, 0.37]] as const) {
    addBox(ctx, body, 0.055, 1.16, 0.055, COLOR.steelDark, gx, 1.24, gz, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.075, 0.07, 0.075, COLOR.steel, gx, 0.66, gz, 0, 0, NO_SHADOW);
  }
  addBox(ctx, body, 0.82, 0.075, 0.86, COLOR.orange, 0.02, roofY, 0, 0, 0, { roughness: 0.68, metalness: 0.12, ...NO_SHADOW });
  addBox(ctx, body, 0.86, 0.055, 0.9, COLOR.steelDark, 0.02, roofY + 0.065, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.7, 0.06, 0.7, 0x233033, 0.02, roofY + 0.11, 0, 0, 0, NO_SHADOW_AT_ALL);
  for (const dz of [-0.28, 0.28]) {
    addBox(ctx, body, 0.13, 0.1, 0.16, COLOR.lamp, 0.4, roofY - 0.02, dz, 0, 0, {
      roughness: 0.3,
      emissive: 0xffe6b0,
      emissiveIntensity: 1.6,
      ...NO_SHADOW_AT_ALL,
    });
    addBox(ctx, body, 0.08, 0.14, 0.14, COLOR.lamp, 0.52, 1.48, dz, 0, 0, {
      roughness: 0.3,
      emissive: 0xffe6b0,
      emissiveIntensity: 1.7,
      ...NO_SHADOW_AT_ALL,
    });
    addBox(ctx, body, 0.045, 0.13, 0.18, COLOR.red, -0.655, 0.78, dz, 0, 0, {
      roughness: 0.45,
      emissive: COLOR.red,
      emissiveIntensity: 1.3,
      ...NO_SHADOW_AT_ALL,
    });
  }
  for (const side of [-1, 1]) {
    addBox(ctx, body, 0.04, 0.04, 0.28, COLOR.steelDark, 0.34, 1.44, side * 0.48, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, body, 0.05, 0.19, 0.13, 0xb7d2d6, 0.34, 1.48, side * 0.63, 0, 0, {
      roughness: 0.25,
      metalness: 0.4,
      ...NO_SHADOW_AT_ALL,
    });
  }
  const roofBeaconBase = ctx.factory.cylinder(0.11, 0.13, 0.08, 8, COLOR.steelDark, {
    roughness: 0.6,
    metalness: 0.25,
    ...NO_SHADOW_AT_ALL,
  });
  roofBeaconBase.position.set(-0.12, roofY + 0.17, 0);
  body.add(roofBeaconBase);
  const beaconMount = new THREE.Group();
  beaconMount.position.set(-0.12, roofY + 0.28, 0);
  body.add(beaconMount);
  const beaconLens = ctx.factory.cylinder(0.08, 0.095, 0.18, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 2.1,
    ...NO_SHADOW_AT_ALL,
  });
  beaconMount.add(beaconLens);
  const beaconBar = ctx.factory.box(0.17, 0.035, 0.035, 0xfff3c8, {
    roughness: 0.3,
    emissive: 0xfff3c8,
    emissiveIntensity: 2.2,
    ...NO_SHADOW_AT_ALL,
  });
  beaconBar.position.y = 0.04;
  beaconMount.add(beaconBar);
  motion.spinners.push({ object: beaconMount, rate: 7.6 });
  const rearStrobe = addBox(ctx, body, 0.1, 0.06, 0.12, COLOR.warm, -0.64, 0.95, 0, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 1.8,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: rearStrobe, phase: 0.8, rate: 4.2 });

  // -- Mast, hydraulic ram and chains --------------------------------------
  for (const dz of [-0.28, 0.28]) {
    addBox(ctx, body, 0.13, 2.02, 0.12, COLOR.steelDark, 0.56, 1.12, dz, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.06, 1.76, 0.16, COLOR.steel, 0.63, 1.1, dz, 0, 0, NO_SHADOW);
    addBox(ctx, body, 0.055, 1.46, 0.055, 0x1e2628, 0.69, 1.2, dz * 0.8, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, body, 0.035, 1.7, 0.035, 0x2f383a, 0.525, 1.25, dz * 0.5, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, body, 0.32, 0.11, 0.68, COLOR.steelDark, 0.56, 2.15, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.3, 0.09, 0.62, COLOR.steelDark, 0.56, 0.4, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.18, 0.12, 0.56, COLOR.steel, 0.56, 1.28, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.09, 0.06, 0.68, COLOR.hazard, 0.6, 0.52, 0, 0, 0, NO_SHADOW_AT_ALL);
  const ram = ctx.factory.cylinder(0.065, 0.075, 1.15, 10, COLOR.steel, {
    roughness: 0.55,
    metalness: 0.35,
    ...NO_SHADOW,
  });
  ram.position.set(0.71, 0.96, 0);
  body.add(ram);
  const liftRod = ctx.factory.cylinder(0.032, 0.032, 1, 10, 0xd7ddda, {
    roughness: 0.28,
    metalness: 0.7,
    ...NO_SHADOW_AT_ALL,
  });
  liftRod.position.set(0.71, 1.66, 0);
  liftRod.scale.y = 0.26;
  body.add(liftRod);

  // -- Fork carriage, load backrest, tines and stacked cargo ---------------
  const forks = new THREE.Group();
  forks.position.set(0.44, 0, 0);
  body.add(forks);
  addBox(ctx, forks, 0.09, 0.58, 0.66, COLOR.steelDark, 0, 0.38, 0, 0, 0, NO_SHADOW);
  addBox(ctx, forks, 0.16, 0.1, 0.74, COLOR.steel, 0, 0.68, 0, 0, 0, NO_SHADOW);
  for (const dz of [-0.27, 0.27]) {
    for (const y of [0.2, 0.64]) {
      addBox(ctx, forks, 0.07, 0.13, 0.14, 0x2b3336, -0.03, y, dz, 0, 0, NO_SHADOW_AT_ALL);
    }
  }
  for (const dz of [-0.3, -0.1, 0.1, 0.3]) {
    addBox(ctx, forks, 0.035, 0.84, 0.035, COLOR.steel, 0.035, 0.82, dz, 0, 0, NO_SHADOW);
  }
  for (const y of [0.62, 0.94, 1.22]) {
    addBox(ctx, forks, 0.05, 0.045, 0.68, COLOR.steel, 0.035, y, 0, 0, 0, NO_SHADOW);
  }
  addBox(ctx, forks, 0.06, 0.07, 0.7, COLOR.hazard, 0.035, 1.27, 0, 0, 0, NO_SHADOW_AT_ALL);
  for (const dz of [-0.22, 0.22]) {
    addBox(ctx, forks, 0.98, 0.06, 0.13, COLOR.steel, 0.53, 0.02, dz, 0, 0, NO_SHADOW);
    addBox(ctx, forks, 0.15, 0.04, 0.11, 0x667376, 1.08, 0.012, dz, 0.02, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, forks, 0.16, 0.11, 0.16, COLOR.steelDark, 0.07, 0.03, dz, 0, 0, NO_SHADOW);
    addBox(ctx, forks, 0.06, 0.015, 0.115, COLOR.hazard, 0.86, 0.057, dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  const cargo = new THREE.Group();
  cargo.position.set(0.05, 0.05, 0);
  forks.add(cargo);
  const stack = new THREE.Group();
  stack.position.set(0.55, 0, 0);
  cargo.add(stack);
  createPalletBase(ctx, stack, 0.88, 0.72);
  for (const [index, z] of [-0.18, 0.18].entries()) {
    const lower = createCarton(ctx, {
      width: 0.44,
      height: 0.32,
      depth: 0.36,
      tone: index === 0 ? 1 : 2,
      strap: index === 0,
      fragile: index === 1,
    });
    lower.position.set(index === 0 ? -0.01 : 0.01, 0.3, z);
    lower.rotation.y = index === 0 ? 0.035 : -0.04;
    stack.add(lower);
  }
  addBox(ctx, stack, 0.9, 0.035, 0.06, 0x2b3538, 0, 0.485, -0.17, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, stack, 0.9, 0.035, 0.06, 0x2b3538, 0, 0.485, 0.17, 0, 0, NO_SHADOW_AT_ALL);

  // -- Wheels ---------------------------------------------------------------
  const wheels: ForkliftWheel[] = [];
  for (const [dx, dz, radius] of [
    [-0.34, -0.44, 0.19],
    [-0.34, 0.44, 0.19],
    [0.35, -0.45, 0.18],
    [0.35, 0.45, 0.18],
  ] as const) {
    wheels.push(addWheelAssembly(ctx, body, dx, radius, dz, radius, 0.14));
  }

  return { body, forks, cargo, wheels, steerWheel, liftRod };
}

function buildLoadingBay(ctx: WarehouseContext, motion: WarehouseMotion): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:loading-bay';
  ctx.root.add(group);

  const laneZ = FORKLIFT.z;
  const laneGround = terrainHeight(26.0, laneZ);
  const hoodGround = terrainHeight(28.4, laneZ);

  // -- Staging pad, stacked pallets and empty pallets -----------------------
  addGroundSlab(ctx, group, STAGING.x, STAGING.z, 1.36, 0.96, COLOR.concreteDark, 0.05, 0.06);
  for (const dz of [-0.42, 0.42]) {
    addGroundSlab(ctx, group, STAGING.x, STAGING.z + dz, 1.28, 0.065, COLOR.warm, 0.058, 0.04);
  }
  for (let index = 0; index < 2; index += 1) {
    const staged = createPalletLoad(ctx, index === 0 ? 0 : 3);
    staged.position.set(STAGING.x, terrainHeight(STAGING.x, STAGING.z) + 0.055 + index * 0.76, STAGING.z);
    staged.rotation.y = 0.1 - index * 0.16;
    group.add(staged);
  }
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, group, 0.82, 0.055, 0.68, COLOR.wood, 22.9, laneGround + 0.07 + index * 0.075, -7.42, 0, 0.12, NO_SHADOW);
    for (const dz of [-0.23, 0, 0.23]) {
      addBox(ctx, group, 0.82, 0.05, 0.1, COLOR.woodDark, 22.9, laneGround + 0.042 + index * 0.075, -7.42 + dz, 0, 0.12, NO_SHADOW);
    }
  }
  addBox(ctx, group, 0.06, 1.24, 0.06, COLOR.steelDark, 24.82, laneGround + 0.62, -7.12, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.28, 0.06, 0.28, COLOR.steel, 24.82, laneGround + 0.03, -7.12, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.58, 0.36, 0.06, COLOR.sign, 24.82, laneGround + 1.32, -7.12, 0, 0.16, NO_SHADOW);
  addBox(ctx, group, 0.48, 0.08, 0.04, COLOR.orange, 24.82, laneGround + 1.34, -7.08, 0, 0.16, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.3, 0.06, 0.04, COLOR.accent, 24.82, laneGround + 1.46, -7.08, 0, 0.16, NO_SHADOW_AT_ALL);

  // -- Painted guide lane, chevrons, LED studs and ready strip --------------
  addGroundSlab(ctx, group, 26.2, laneZ - 0.63, 4.3, 0.1, COLOR.warm, 0.06, 0.05);
  addGroundSlab(ctx, group, 26.2, laneZ + 0.63, 4.3, 0.1, COLOR.warm, 0.06, 0.05);
  for (let index = 0; index < 4; index += 1) {
    const x = 24.85 + index * 0.72;
    addBox(ctx, group, 0.42, 0.025, 0.085, COLOR.warm, x, laneGround + 0.085, laneZ, 0, 0.58, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.42, 0.025, 0.085, COLOR.warm, x, laneGround + 0.085, laneZ, 0, -0.58, NO_SHADOW_AT_ALL);
  }
  for (let index = 0; index < 10; index += 1) {
    const x = 23.45 + index * 0.46;
    for (const dz of [-0.6, 0.6]) {
      const led = addBox(ctx, group, 0.18, 0.028, 0.065, COLOR.warm, x, laneGround + 0.07, laneZ + dz, 0, 0, {
        roughness: 0.4,
        emissive: COLOR.warm,
        emissiveIntensity: 1.8,
        ...NO_SHADOW_AT_ALL,
      });
      motion.guideLeds.push(led);
    }
  }
  const readyStrip = addBox(ctx, group, 1.0, 0.032, 0.09, COLOR.green, 28.0, laneGround + 0.075, laneZ, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.green,
    emissiveIntensity: 2.2,
    ...NO_SHADOW_AT_ALL,
  });
  readyStrip.visible = false;
  motion.dockReadyStrip = readyStrip;

  // -- Dispatch hood structure ---------------------------------------------
  for (const dz of [-0.66, 0.66]) {
    const z = laneZ + dz;
    addBox(ctx, group, 0.14, 2.26, 0.14, COLOR.steelDark, 28.78, hoodGround + 1.13, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.24, 0.08, 0.24, COLOR.steel, 28.78, hoodGround + 0.04, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.16, 0.22, 0.16, COLOR.hazard, 28.78, hoodGround + 0.5, z, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.16, 0.16, 0.16, COLOR.orange, 28.78, hoodGround + 0.82, z, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.16, 0.12, 0.16, COLOR.steel, 28.78, hoodGround + 2.2, z, 0, 0, NO_SHADOW);
  }
  for (const dz of [-0.72, 0.72]) {
    const z = laneZ + dz;
    addBox(ctx, group, 0.1, 2.16, 0.1, COLOR.steelDark, 27.94, hoodGround + 1.08, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.15, 0.16, 0.15, COLOR.hazard, 27.94, hoodGround + 0.35, z, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.12, 0.12, 0.12, COLOR.steel, 27.94, hoodGround + 2.12, z, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 0.13, 0.14, 1.62, COLOR.steelDark, 27.94, hoodGround + 2.16, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.15, 0.06, 1.54, COLOR.hazard, 27.93, hoodGround + 2.07, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 1.34, 0.13, 1.9, COLOR.roof, 28.3, hoodGround + 2.3, laneZ, 0, 0, NO_SHADOW);
  for (const dz of [-0.7, 0, 0.7]) {
    addBox(ctx, group, 1.36, 0.045, 0.085, COLOR.roofRib, 28.3, hoodGround + 2.385, laneZ + dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.09, 0.17, 1.94, COLOR.roofEdge, 27.64, hoodGround + 2.31, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.1, 0.07, 1.96, COLOR.accent, 27.62, hoodGround + 2.24, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.1, 2.32, 1.62, COLOR.wall[2], 28.86, hoodGround + 1.16, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.1, 0.05, 0.8, COLOR.lamp, 28.05, hoodGround + 2.2, laneZ, 0, 0, {
    roughness: 0.3,
    emissive: 0xffc46b,
    emissiveIntensity: 1.5,
    ...NO_SHADOW_AT_ALL,
  });
  // Front beam indicator strip for the load cycle.
  addBox(ctx, group, 0.045, 0.13, 1.38, COLOR.steelDark, 27.88, hoodGround + 2.16, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 4; index += 1) {
    const led = addBox(ctx, group, 0.03, 0.085, 0.13, COLOR.accent, 27.855, hoodGround + 2.16, laneZ - 0.42 + index * 0.28, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.accent,
      emissiveIntensity: 2,
      ...NO_SHADOW_AT_ALL,
    });
    led.visible = false;
    motion.dockFlowLeds.push(led);
  }

  // -- Roll-up shutter, strip curtain, portal and header --------------------
  addBox(ctx, group, 0.04, 1.46, 0.94, 0x0c1316, DOCK.portalX, 1.28, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  for (const dz of [-0.43, 0.43]) {
    addBox(ctx, group, 0.03, 1.24, 0.04, COLOR.warmGlow, 28.782, 1.26, laneZ + dz, 0, 0, {
      roughness: 0.35,
      emissive: COLOR.warmGlow,
      emissiveIntensity: 1.7,
      ...NO_SHADOW_AT_ALL,
    });
  }
  addBox(ctx, group, 0.03, 0.075, 0.78, COLOR.warmGlow, 28.782, 1.98, laneZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.warmGlow,
    emissiveIntensity: 1.7,
    ...NO_SHADOW_AT_ALL,
  });
  for (const dz of [-0.48, 0.48]) {
    addBox(ctx, group, 0.14, 1.78, 0.12, COLOR.steelDark, 28.74, hoodGround + 1.08, laneZ + dz, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 0.04, 0.07, 0.96, COLOR.steelDark, DOCK.curtainX, 2.02, laneZ, 0, 0, NO_SHADOW);
  for (let index = 0; index < 7; index += 1) {
    const pivot = new THREE.Group();
    pivot.position.set(DOCK.curtainX, 2.0, laneZ - 0.39 + index * 0.13);
    const strip = ctx.factory.box(0.025, 1.25, 0.105, index % 2 === 0 ? 0x182326 : 0x1e2a2e, {
      roughness: 0.94,
      ...NO_SHADOW_AT_ALL,
    });
    strip.position.y = -0.625;
    pivot.add(strip);
    group.add(pivot);
    motion.curtainStrips.push({ object: pivot, phase: index * 0.8 });
  }
  // Header fascia conceals the rolled shutter at the top of its travel.
  addBox(ctx, group, 0.07, 0.2, 1.1, COLOR.steelDark, 28.7, 2.07, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.075, 0.045, 1.06, COLOR.accent, 28.675, 2.15, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.09, 0.16, 0.46, COLOR.sign, 28.66, 2.06, laneZ - 0.18, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.095, 0.06, 0.3, COLOR.warm, 28.655, 2.06, laneZ - 0.18, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.09, 0.11, 0.2, COLOR.hazard, 28.665, 2.06, laneZ + 0.28, 0, 0, NO_SHADOW_AT_ALL);
  const roll = ctx.factory.cylinder(0.105, 0.105, 0.98, 12, COLOR.steel, {
    roughness: 0.55,
    metalness: 0.35,
    ...NO_SHADOW,
  });
  roll.rotation.x = Math.PI / 2;
  roll.position.set(28.78, 2.24, laneZ);
  group.add(roll);
  for (const dz of [-0.52, 0.52]) {
    addBox(ctx, group, 0.24, 0.24, 0.07, COLOR.steelDark, 28.78, 2.24, laneZ + dz, 0, 0, NO_SHADOW);
  }
  const shutterSeal = addBox(ctx, group, 0.07, 0.07, 0.94, COLOR.hazard, DOCK.shutterX, 0.53, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  motion.shutterSlats.push({ object: shutterSeal, closedY: 0.53, openY: 2.02 });
  for (let index = 0; index < 11; index += 1) {
    const closedY = 0.62 + index * 0.14;
    const slat = addBox(
      ctx,
      group,
      0.045,
      0.128,
      0.94,
      index % 2 === 0 ? 0x3d4a4e : 0x354145,
      DOCK.shutterX,
      closedY,
      laneZ,
      0,
      0,
      { roughness: 0.72, metalness: 0.22, ...NO_SHADOW_AT_ALL },
    );
    motion.shutterSlats.push({ object: slat, closedY, openY: 2.08 + index * 0.012 });
  }

  // -- Overhead picker gantry ------------------------------------------------
  addBox(ctx, group, 1.26, 0.09, 0.14, COLOR.steelDark, 28.2, 2.26, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 1.08, 0.028, 0.065, COLOR.steel, 28.2, 2.22, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  for (const x of [27.66, 28.86]) {
    for (const dz of [-0.22, 0.22]) {
      addBox(ctx, group, 0.06, 0.16, 0.06, COLOR.steelDark, x, 2.37, laneZ + dz, 0, 0, NO_SHADOW);
      addBox(ctx, group, 0.07, 0.045, 0.07, COLOR.hazard, x, 2.44, laneZ + dz, 0, 0, NO_SHADOW_AT_ALL);
    }
  }
  const trolley = new THREE.Group();
  trolley.position.set(DOCK.shutterX - 0.26, 2.26, laneZ);
  group.add(trolley);
  addBox(ctx, trolley, 0.3, 0.17, 0.34, COLOR.steelDark, 0, 0.01, 0, 0, 0, NO_SHADOW);
  addBox(ctx, trolley, 0.22, 0.07, 0.36, COLOR.steel, 0, 0.1, 0, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, trolley, 0.2, 0.06, 0.025, COLOR.accent, 0, 0.02, 0.176, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.accent,
    emissiveIntensity: 1.3,
    ...NO_SHADOW_AT_ALL,
  });
  for (const dx of [-0.1, 0.1]) {
    const trolleyWheel = ctx.factory.cylinder(0.055, 0.055, 0.07, 8, 0x252c2f, {
      roughness: 0.7,
      metalness: 0.3,
      ...NO_SHADOW_AT_ALL,
    });
    trolleyWheel.rotation.x = Math.PI / 2;
    trolleyWheel.position.set(dx, 0.11, 0);
    trolley.add(trolleyWheel);
  }
  const gantryRod = ctx.factory.box(0.07, 1, 0.07, COLOR.steelLight, {
    roughness: 0.35,
    metalness: 0.55,
    ...NO_SHADOW_AT_ALL,
  });
  gantryRod.position.set(0, -0.11, 0);
  gantryRod.scale.y = 0.24;
  trolley.add(gantryRod);
  const grip = new THREE.Group();
  grip.position.set(0, -0.35, 0);
  trolley.add(grip);
  addBox(ctx, grip, 0.36, 0.06, 0.42, COLOR.steelDark, 0, 0, 0, 0, 0, NO_SHADOW);
  addBox(ctx, grip, 0.32, 0.035, 0.38, COLOR.steel, 0, 0.045, 0, 0, 0, NO_SHADOW_AT_ALL);
  for (const dx of [-0.11, 0.11]) {
    for (const dz of [-0.13, 0.13]) {
      const cup = ctx.factory.cylinder(0.05, 0.062, 0.055, 8, COLOR.rubber, {
        roughness: 0.95,
        ...NO_SHADOW_AT_ALL,
      });
      cup.position.set(dx, -0.052, dz);
      grip.add(cup);
    }
  }
  for (const dz of [-0.215, 0.215]) {
    addBox(ctx, grip, 0.11, 0.19, 0.055, COLOR.orange, 0, -0.04, dz, 0, 0, { roughness: 0.7, metalness: 0.12, ...NO_SHADOW });
  }
  const gantryLamp = addBox(ctx, trolley, 0.12, 0.075, 0.05, COLOR.green, 0, 0.02, 0.19, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.green,
    emissiveIntensity: 1.8,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: gantryLamp, phase: 2.4, rate: 5.5 });
  motion.gantry = { trolley, rod: gantryRod, grip, restX: DOCK.shutterX - 0.26 };

  // -- Telescoping roller tongue and fixed receiver --------------------------
  addBox(ctx, group, 1.0, 0.08, 0.8, COLOR.steelDark, 28.25, laneGround + 0.25, laneZ, 0, 0, NO_SHADOW);
  for (const dz of [-0.34, 0.34]) {
    addBox(ctx, group, 0.09, 0.35, 0.09, COLOR.steelDark, 28.25, laneGround + 0.16, laneZ + dz, 0, 0, NO_SHADOW);
  }
  const tongue = new THREE.Group();
  tongue.position.set(DOCK.tongueX, DOCK.tongueY, laneZ);
  tongue.visible = false;
  group.add(tongue);
  for (const dz of [-0.38, 0.38]) {
    addBox(ctx, tongue, 1.06, 0.085, 0.065, COLOR.steelDark, 0.5, 0.015, dz, 0, 0, NO_SHADOW);
    addBox(ctx, tongue, 1.0, 0.04, 0.05, COLOR.hazard, 0.5, 0.07, dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, tongue, 1.02, 0.055, 0.72, COLOR.steelDark, 0.5, -0.025, 0, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, tongue, 0.09, 0.11, 0.82, COLOR.steel, 0.98, 0.025, 0, 0, 0, NO_SHADOW);
  addBox(ctx, tongue, 0.11, 0.12, 0.84, COLOR.hazard, 0.02, 0.03, 0, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 9; index += 1) {
    const spinner = addRoller(ctx, tongue, 0.1 + index * 0.1, 0.075, 0, 0.052, 0.68, 'z', 0x697679);
    motion.tongueRollers.push({ object: spinner, radius: 0.052, phase: index * 0.45 });
  }
  for (const dz of [-0.4, 0.4]) {
    addBox(ctx, tongue, 0.07, 0.45, 0.07, COLOR.steelDark, 1.0, 0.2, dz, 0, 0, NO_SHADOW);
    addBox(ctx, tongue, 0.09, 0.08, 0.09, COLOR.green, 1.02, 0.44, dz, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.green,
      emissiveIntensity: 1.6,
      ...NO_SHADOW_AT_ALL,
    });
  }
  motion.tongue = tongue;

  // -- Top cartons that the picker transfers from the fork stack into the bay.
  // These live in world space so they can leave the forks and disappear behind
  // the strip curtain while the lower pallet stays on the tines.
  const transferSpecs = [
    { width: 0.34, height: 0.22, depth: 0.3, tone: 4, offsetX: 1.04, offsetY: 0.9, offsetZ: 0.02, targetX: 29.06, targetY: 1.52, targetZ: laneZ + 0.02, delay: 0, yaw: 0.18, spin: 0.3, tilt: -0.12, strap: false, fragile: true },
    { width: 0.42, height: 0.28, depth: 0.34, tone: 2, offsetX: 1.02, offsetY: 0.65, offsetZ: -0.18, targetX: 29.03, targetY: 1.3, targetZ: laneZ - 0.16, delay: 0.16, yaw: 0.03, spin: 0.2, tilt: 0.08, strap: false, fragile: false },
    { width: 0.42, height: 0.28, depth: 0.34, tone: 3, offsetX: 1.06, offsetY: 0.65, offsetZ: 0.18, targetX: 29.05, targetY: 1.38, targetZ: laneZ + 0.16, delay: 0.27, yaw: -0.04, spin: -0.18, tilt: -0.07, strap: true, fragile: false },
  ] as const;
  for (const spec of transferSpecs) {
    const carton = createCarton(ctx, {
      width: spec.width,
      height: spec.height,
      depth: spec.depth,
      tone: spec.tone,
      strap: spec.strap,
      fragile: spec.fragile,
    });
    carton.position.set(FORKLIFT.parkX + spec.offsetX, laneGround + FORKLIFT.lift + spec.offsetY, laneZ + spec.offsetZ);
    carton.rotation.y = spec.yaw;
    group.add(carton);
    motion.transferCartons.push({
      mesh: carton,
      offsetX: spec.offsetX,
      offsetY: spec.offsetY,
      offsetZ: spec.offsetZ,
      targetX: spec.targetX,
      targetY: spec.targetY,
      targetZ: spec.targetZ,
      delay: spec.delay,
      yaw: spec.yaw,
      spin: spec.spin,
      tilt: spec.tilt,
    });
  }

  // -- Dock control pedestal with a five-segment load gauge -------------------
  const consoleX = 28.28;
  const consoleZ = -7.12;
  addBox(ctx, group, 0.42, 0.06, 0.36, COLOR.steelDark, consoleX, laneGround + 0.03, consoleZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.14, 0.94, 0.14, COLOR.steelDark, consoleX, laneGround + 0.52, consoleZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.46, 0.32, 0.22, COLOR.steelDark, consoleX, laneGround + 1.1, consoleZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.4, 0.25, 0.025, COLOR.signPanel, consoleX, laneGround + 1.1, consoleZ + 0.118, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.32, 0.045, 0.02, COLOR.accent, consoleX, laneGround + 1.22, consoleZ + 0.135, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 5; index += 1) {
    const segment = addBox(ctx, group, 0.052, 0.095, 0.025, COLOR.warm, consoleX - 0.146 + index * 0.073, laneGround + 1.09, consoleZ + 0.14, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.warm,
      emissiveIntensity: 2,
      ...NO_SHADOW_AT_ALL,
    });
    segment.visible = false;
    motion.dockBar.push(segment);
  }
  addBox(ctx, group, 0.16, 0.08, 0.03, COLOR.orange, consoleX, laneGround + 1.36, consoleZ + 0.13, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.06, 0.42, 0.06, 0x1d2527, consoleX + 0.18, laneGround + 0.34, consoleZ - 0.14, 0.3, 0, NO_SHADOW_AT_ALL);

  // -- Stack light on the hood corner and rotating roof beacon ---------------
  const towerX = 28.78;
  const towerZ = laneZ + 0.68;
  const canopyTop = hoodGround + 2.41;
  addBox(ctx, group, 0.3, 0.055, 0.3, COLOR.steelDark, towerX, canopyTop, towerZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.07, 0.56, 0.07, COLOR.steel, towerX, canopyTop + 0.32, towerZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.34, 0.06, 0.34, COLOR.steelDark, towerX, canopyTop + 0.04, towerZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.34, 0.06, 0.34, COLOR.steelDark, towerX, canopyTop + 0.64, towerZ, 0, 0, NO_SHADOW_AT_ALL);
  const signalRed = addBox(ctx, group, 0.2, 0.13, 0.2, COLOR.red, towerX, canopyTop + 0.58, towerZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.redGlow,
    emissiveIntensity: 2.2,
    ...NO_SHADOW_AT_ALL,
  });
  const signalAmber = addBox(ctx, group, 0.2, 0.13, 0.2, COLOR.warm, towerX, canopyTop + 0.43, towerZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.warmGlow,
    emissiveIntensity: 2.1,
    ...NO_SHADOW_AT_ALL,
  });
  const signalGreen = addBox(ctx, group, 0.2, 0.13, 0.2, COLOR.green, towerX, canopyTop + 0.28, towerZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.greenGlow,
    emissiveIntensity: 2.2,
    ...NO_SHADOW_AT_ALL,
  });
  motion.dockSignalRed = signalRed;
  motion.dockSignalAmber = signalAmber;
  motion.dockSignalGreen = signalGreen;
  const beaconMount = new THREE.Group();
  beaconMount.position.set(28.22, hoodGround + 2.44, laneZ);
  group.add(beaconMount);
  addBox(ctx, beaconMount, 0.2, 0.05, 0.2, COLOR.steelDark, 0, -0.12, 0, 0, 0, NO_SHADOW_AT_ALL);
  const hoodBeacon = ctx.factory.cylinder(0.08, 0.095, 0.16, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 2.1,
    ...NO_SHADOW_AT_ALL,
  });
  hoodBeacon.position.y = 0.02;
  beaconMount.add(hoodBeacon);
  const hoodBeaconBar = ctx.factory.box(0.17, 0.035, 0.035, 0xfff3c8, {
    roughness: 0.3,
    emissive: 0xfff3c8,
    emissiveIntensity: 2.2,
    ...NO_SHADOW_AT_ALL,
  });
  hoodBeaconBar.position.y = 0.05;
  beaconMount.add(hoodBeaconBar);
  motion.spinners.push({ object: beaconMount, rate: 5.4 });

  // -- Hanging dock sign ------------------------------------------------------
  const ceiling = ctx.roofAt(laneZ) - ctx.metrics.roofHalfThickness - 0.02;
  const signY = ceiling - 1.0;
  for (const dx of [-0.85, 0.85]) {
    for (const dz of [-0.62, 0.62]) {
      addBox(ctx, group, 0.05, 0.64, 0.05, COLOR.steelDark, 26.7 + dx, ceiling - 0.32, laneZ + dz, 0, 0, NO_SHADOW_AT_ALL);
    }
  }
  addBox(ctx, group, 2.5, 0.78, 0.11, COLOR.sign, 26.7, signY, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 2.5, 0.08, 0.13, COLOR.accent, 26.7, signY - 0.39, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 2.5, 0.055, 0.13, COLOR.hazard, 26.7, signY + 0.39, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, group, 0.32, 0.32, 0.055, [COLOR.blue, COLOR.green, COLOR.orange][index], 25.95 + index * 0.58, signY + 0.05, laneZ + 0.07, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.46, 0.08, 0.05, COLOR.accent, 27.36, signY + 0.16, laneZ + 0.07, 0, 0.68, NO_SHADOW_AT_ALL);
  addBox(ctx, group, 0.46, 0.08, 0.05, COLOR.accent, 27.36, signY - 0.08, laneZ + 0.07, 0, -0.68, NO_SHADOW_AT_ALL);

  // -- Warm work light spilling from the open portal --------------------------
  const dockLight = new THREE.PointLight(0xffb866, 0.35, 7.5, 1.9);
  dockLight.position.set(28.22, 1.72, laneZ);
  dockLight.castShadow = false;
  group.add(dockLight);
  motion.dockLight = dockLight;

  const forklift = buildForklift(ctx, motion);
  group.add(forklift.body);
  motion.forklift = forklift;

  return group;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function buildWarehouse(scene: THREE.Scene, factory: PrimitiveFactory): WarehouseUpdate {
  const root = new THREE.Group();
  root.name = 'coastal-warehouse';
  root.position.set(0, 0, 0);
  scene.add(root);

  const metrics = measureSite();
  const roofAt = (z: number): number =>
    metrics.frontEave + (INTERIOR_FRONT_Z - z) * metrics.slope;
  const roofSurfaceAt = (z: number): number => roofAt(z) + metrics.roofHalfThickness;

  const ctx: WarehouseContext = {
    factory,
    root,
    metrics,
    stock: [],
    random: createRandom(0x5eed4c),
    roofAt,
    roofSurfaceAt,
  };

  const motion: WarehouseMotion = {
    beltSlats: [],
    beltRiders: [],
    beltRollers: [],
    feedRiders: [],
    feedCleats: [],
    chuteRiders: [],
    inclineRiders: [],
    pushers: [],
    blinkers: [],
    spinners: [],
    flags: [],
    chaser: [],
    shutterSlats: [],
    curtainStrips: [],
    guideLeds: [],
    dockFlowLeds: [],
    dockBar: [],
    dockSignalRed: new THREE.Object3D(),
    dockSignalAmber: new THREE.Object3D(),
    dockSignalGreen: new THREE.Object3D(),
    dockReadyStrip: new THREE.Object3D(),
    transferCartons: [],
    gantry: {
      trolley: new THREE.Group(),
      rod: new THREE.Mesh(),
      grip: new THREE.Group(),
      restX: 0,
    },
    tongue: new THREE.Group(),
    tongueRollers: [],
    dockLight: new THREE.PointLight(),
    forklift: null,
    crane: null,
  };

  buildGroundWorks(ctx);
  const shell = buildShell(ctx);
  const { bulk } = buildManualArea(ctx);
  const conveyor = buildConveyor(ctx, motion);
  const sorter = buildSorter(ctx, motion);
  const hub = buildHub(ctx, motion);
  const loading = buildLoadingBay(ctx, motion);

  // Deterministic stock order so a given frame is always identical.
  for (let index = ctx.stock.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(ctx.random() * (index + 1));
    const temporary = ctx.stock[index];
    ctx.stock[index] = ctx.stock[swap];
    ctx.stock[swap] = temporary;
  }

  const dynamic: WarehouseDynamic = {
    conveyor,
    sorter,
    hub,
    bulk,
    loading,
    pendants: shell.pendants,
    levelPips: shell.levelPips,
    stockPips: shell.stockPips,
    motion,
  };

  let appliedLevel = -1;
  let appliedStock = -1;

  const applyLevel = (tier: number): void => {
    if (tier === appliedLevel) return;
    appliedLevel = tier;
    dynamic.conveyor.visible = tier >= 1;
    dynamic.sorter.visible = tier >= 2;
    dynamic.loading.visible = tier >= 2;
    dynamic.hub.visible = tier >= 3;
    dynamic.bulk.visible = tier === 0;
    for (let index = 0; index < dynamic.pendants.length; index += 1) {
      const pendant = dynamic.pendants[index];
      pendant.group.visible = index < PENDANT_COUNT[tier];
    }
    for (let index = 0; index < dynamic.levelPips.length; index += 1) {
      dynamic.levelPips[index].visible = index <= tier;
    }
  };

  const applyStock = (stock: number): void => {
    if (Math.abs(stock - appliedStock) < 1e-4) return;
    appliedStock = stock;
    const visible = Math.round(stock * ctx.stock.length);
    for (let index = 0; index < ctx.stock.length; index += 1) {
      ctx.stock[index].visible = index < visible;
    }
    const lit = Math.round(stock * dynamic.stockPips.length);
    for (let index = 0; index < dynamic.stockPips.length; index += 1) {
      dynamic.stockPips[index].visible = index < lit;
    }
  };

  const update: WarehouseUpdate = (timeSeconds, level, stockFraction, manual) => {
    const seconds = Number.isFinite(timeSeconds) ? timeSeconds : 0;
    const rawLevel = Number.isFinite(level) ? Math.floor(level) : 0;
    const tier = Math.max(HALL_LEVELS[0], Math.min(HALL_LEVELS[3], rawLevel));
    const stock = clamp01(Number.isFinite(stockFraction) ? stockFraction : 0);

    applyLevel(tier);
    applyStock(stock);
    const motionState = dynamic.motion;
    const beltY = ctx.metrics.beltY;

    // -- Conveyor: slats, rollers, cartons and feed line ---------------------
    if (tier >= 1) {
      const speed = BELT_SPEED[tier];
      const length = CONVEYOR.x1 - CONVEYOR.x0;
      const spacing = length / motionState.beltSlats.length;
      const travel = seconds * speed;
      for (let index = 0; index < motionState.beltSlats.length; index += 1) {
        const slat = motionState.beltSlats[index];
        slat.position.x = CONVEYOR.x0 + ((index * spacing + travel) % length);
        slat.position.y = beltY + 0.01;
        slat.position.z = CONVEYOR.z;
      }

      const feedRate = 0.3 + tier * 0.06;
      const feedStartY = ctx.metrics.tableTop + 0.06;
      const feedEndY = beltY + 0.02;
      const feedStartZ = -10.0;
      const feedEndZ = -11.18;
      const feedLength = Math.hypot(feedEndZ - feedStartZ, feedStartY - feedEndY);
      for (const roller of motionState.beltRollers) {
        const distance = roller.mode === 'belt' ? travel : seconds * feedRate * feedLength;
        roller.object.rotation.y = -distance / roller.radius + roller.phase;
      }

      const riders = riderCount(stock, BELT_RIDER_COUNT[tier]);
      for (let index = 0; index < motionState.beltRiders.length; index += 1) {
        const rider = motionState.beltRiders[index];
        const active = index < riders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + travel / length) % 1;
        rider.mesh.position.set(
          CONVEYOR.x0 + t * length,
          beltY + 0.035 + rider.height / 2 + Math.sin(seconds * 5.8 + rider.phase) * 0.006,
          CONVEYOR.z + rider.lane,
        );
        rider.mesh.rotation.y = rider.yaw + Math.sin(seconds * 1.9 + rider.phase) * 0.035;
        rider.mesh.rotation.z = Math.sin(seconds * 2.7 + rider.phase * 1.3) * 0.012;
      }

      for (const cleat of motionState.feedCleats) {
        const t = (cleat.offset + seconds * feedRate) % 1;
        cleat.mesh.position.set(
          TABLE.x,
          feedStartY + (feedEndY - feedStartY) * t + 0.025,
          feedStartZ + (feedEndZ - feedStartZ) * t,
        );
      }

      const feedRiders = riderCount(stock, motionState.feedRiders.length);
      for (let index = 0; index < motionState.feedRiders.length; index += 1) {
        const rider = motionState.feedRiders[index];
        const active = index < feedRiders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + seconds * feedRate) % 1;
        placePathRider(rider, t, seconds, index);
      }
    }

    // -- Sorter, mezzanine feed, forklift and dispatch dock ------------------
    if (tier >= 2) {
      const divertPeriod = DIVERT_PERIOD[tier];
      const chuteCount = riderCount(stock, motionState.chuteRiders.length);
      for (let index = 0; index < motionState.pushers.length; index += 1) {
        const pusher = motionState.pushers[index]!;
        const phase = ((seconds / divertPeriod + pusher.phase) % 1 + 1) % 1;
        const push = phase < 0.28 ? Math.sin((phase / 0.28) * Math.PI) : 0;
        pusher.head.position.z = pusher.retractedZ + push * 0.98;
        const rodEnd = pusher.head.position.z - 0.06;
        const rodLength = Math.max(0.02, rodEnd - pusher.rodStartZ);
        pusher.rod.scale.z = rodLength;
        pusher.rod.position.z = pusher.rodStartZ + rodLength / 2;
        pusher.indicator.visible = push > 0.05 && Math.sin(seconds * 14 + index * 1.7) > -0.25;

        const rider = motionState.chuteRiders[index];
        if (rider !== undefined) {
          const active = index < chuteCount && phase > 0.13 && phase < 0.8;
          rider.mesh.visible = active;
          if (active) placePathRider(rider, clamp01((phase - 0.13) / 0.6), seconds, index);
        }
      }

      const inclineRiders = riderCount(stock, motionState.inclineRiders.length);
      const inclineRate = tier >= 3 ? 0.48 : 0.39;
      for (let index = 0; index < motionState.inclineRiders.length; index += 1) {
        const rider = motionState.inclineRiders[index];
        const active = index < inclineRiders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + seconds * inclineRate) % 1;
        placePathRider(rider, t, seconds, index);
      }

      // Resolve the manual forklift state, or run the automated demo shuttle.
      const manualActive = manual !== undefined;
      const manualProgress =
        manual !== undefined && Number.isFinite(manual.progress) ? clamp01(manual.progress) : 0;
      const autoCycle = tier >= 3 ? FORKLIFT.cycle * 0.84 : FORKLIFT.cycle;
      const autoPhase = ((seconds / autoCycle) % 1 + 1) % 1;
      const autoSwing = 0.5 - 0.5 * Math.cos(autoPhase * Math.PI * 2);
      const progress = manualActive ? manualProgress : autoSwing;
      const edge = 1 - Math.abs(progress * 2 - 1);
      const liftAmount = manualActive
        ? (manual?.raised ? 1 : 0)
        : clamp01((edge - 0.15) / 0.5);
      const x = FORKLIFT.parkX + (FORKLIFT.dockX - FORKLIFT.parkX) * progress;
      const ground = terrainHeight(x, FORKLIFT.z);
      const nearDock = smoothstep(0.7, 0.92, progress);
      const doorOpen = smoothstep(0.56, 0.84, progress);
      const dockEngage = nearDock * smoothstep(0.3, 0.85, liftAmount);
      const loaderEngage = smoothstep(0.66, 0.88, progress) * smoothstep(0.35, 0.9, liftAmount);
      const transfer = smoothstep(0.86, 0.99, progress) * smoothstep(0.5, 0.95, liftAmount);
      const atDock = progress > 0.94;
      const ready = atDock && liftAmount > 0.8;

      const forklift = motionState.forklift;
      if (forklift !== null) {
        forklift.body.position.set(x, ground, FORKLIFT.z);
        forklift.body.rotation.z = Math.atan2(
          terrainHeight(x + 0.5, FORKLIFT.z) - terrainHeight(x - 0.5, FORKLIFT.z),
          1,
        );
        forklift.forks.position.y = FORKLIFT.lift * liftAmount;
        const travelDistance = x - FORKLIFT.parkX;
        for (const wheel of forklift.wheels) {
          wheel.spinner.rotation.y = -travelDistance / wheel.radius;
        }
        forklift.steerWheel.rotation.z =
          Math.sin(seconds * 1.7 + progress * 3.1) * (0.12 + 0.2 * Math.abs(progress - 0.5) * 2);
        const rodLength = 0.24 + FORKLIFT.lift * liftAmount * 0.62;
        forklift.liftRod.scale.y = rodLength;
        forklift.liftRod.position.y = 1.535 + rodLength / 2;
      }

      // Roll-up shutter, strip curtain, floor LEDs, gauge and stack light.
      for (const slat of motionState.shutterSlats) {
        slat.object.position.y = slat.closedY + (slat.openY - slat.closedY) * doorOpen;
      }
      for (const strip of motionState.curtainStrips) {
        strip.object.rotation.z =
          Math.sin(seconds * 1.8 + strip.phase) * 0.025 +
          transfer * (0.07 + Math.sin(seconds * 9 + strip.phase) * 0.035);
      }

      const pairCount = Math.max(1, Math.ceil(motionState.guideLeds.length / 2));
      for (let index = 0; index < motionState.guideLeds.length; index += 1) {
        const pair = Math.floor(index / 2);
        const reach = (pair + 0.5) / pairCount;
        const lit = progress >= reach - 0.07;
        const chase = Math.sin(seconds * 8.5 - pair * 0.9) > -0.35;
        motionState.guideLeds[index].visible = lit && (chase || ready);
      }
      const gauge = Math.round(progress * motionState.dockBar.length);
      for (let index = 0; index < motionState.dockBar.length; index += 1) {
        motionState.dockBar[index].visible = index < gauge || ready;
      }
      const flowActive = ready || loaderEngage > 0.2 || transfer > 0.01;
      for (let index = 0; index < motionState.dockFlowLeds.length; index += 1) {
        motionState.dockFlowLeds[index].visible =
          ready || (flowActive && Math.sin(seconds * 9.5 - index * 1.5) > -0.3);
      }
      motionState.dockSignalRed.visible = progress < 0.14 && Math.sin(seconds * 7.5) > -0.2;
      motionState.dockSignalAmber.visible = progress >= 0.14 && !ready && Math.sin(seconds * 5.5) > -0.35;
      motionState.dockSignalGreen.visible = ready && Math.sin(seconds * 9) > -0.68;
      motionState.dockReadyStrip.visible = ready;
      motionState.dockLight.intensity =
        0.3 + doorOpen * 3.0 + transfer * 1.8 + (ready ? 0.35 + Math.sin(seconds * 5.2) * 0.25 : 0);

      // Telescoping roller tongue rolls out beneath the raised pallet.
      motionState.tongue.position.x = DOCK.tongueX + (1 - dockEngage) * 0.55;
      motionState.tongue.visible = dockEngage > 0.02;
      const tongueSpin = seconds * (2.1 + tier * 0.35);
      for (const roller of motionState.tongueRollers) {
        roller.object.rotation.y = -tongueSpin / roller.radius + roller.phase;
      }

      // Overhead picker gantry reaches for the top carton, then follows it in.
      const stackX = x + DOCK.stackX;
      const topCartonTopY = ground + FORKLIFT.lift * liftAmount + 1.01;
      const gantryX = Math.min(
        28.8,
        Math.max(
          27.78,
          motionState.gantry.restX + (stackX - motionState.gantry.restX) * loaderEngage +
            transfer * (DOCK.transferX - stackX),
        ),
      );
      const gripWorldY =
        2.06 + (topCartonTopY + 0.09 - 2.06) * loaderEngage -
        transfer * 0.1 +
        Math.sin(transfer * Math.PI) * 0.1;
      const gripLength = Math.min(0.94, Math.max(0.08, 2.18 - gripWorldY));
      motionState.gantry.trolley.position.set(gantryX, 2.26, FORKLIFT.z);
      motionState.gantry.rod.scale.y = gripLength;
      motionState.gantry.rod.position.y = -0.08 - gripLength / 2;
      motionState.gantry.grip.position.y = -0.08 - gripLength;
      motionState.gantry.grip.rotation.z = Math.sin(seconds * 2.2) * 0.015;

      // Top cartons ride the fork stack until raised at the dock, then the
      // picker draws them past the strip curtain into the dark portal.
      for (let index = 0; index < motionState.transferCartons.length; index += 1) {
        const carton = motionState.transferCartons[index]!;
        const t = smoothstep(carton.delay, 1, transfer);
        const startX = x + carton.offsetX;
        const startY = ground + FORKLIFT.lift * liftAmount + carton.offsetY;
        const startZ = FORKLIFT.z + carton.offsetZ;
        const arc = Math.sin(t * Math.PI) * 0.1;
        carton.mesh.position.set(
          startX + (carton.targetX - startX) * t,
          startY + (carton.targetY - startY) * t + arc,
          startZ + (carton.targetZ - startZ) * t,
        );
        carton.mesh.rotation.y = carton.yaw + t * carton.spin;
        carton.mesh.rotation.z = Math.sin(t * Math.PI) * carton.tilt;
        carton.mesh.rotation.x = Math.sin(t * Math.PI) * -0.08;
        carton.mesh.visible = t < 0.985;
      }
    }

    // Hub crane, beacons and chaser lights.
    if (tier >= 3 && motionState.crane !== null) {
      const crane = motionState.crane;
      crane.trolley.position.x = crane.centreX + Math.sin(seconds * 0.4) * crane.travel;
      const grabLength = 1.25 + Math.sin(seconds * 0.9) * 0.28;
      crane.cable.scale.y = grabLength;
      crane.cable.position.y = -grabLength / 2;
      crane.parcel.position.y = -grabLength;
      crane.parcel.rotation.y = seconds * 0.9;
      const step = Math.floor(seconds * 6);
      for (let index = 0; index < motionState.chaser.length; index += 1) {
        motionState.chaser[index].visible = (index + step) % 4 < 2;
      }
    }

    for (const blinker of motionState.blinkers) {
      blinker.object.visible = Math.sin(seconds * blinker.rate + blinker.phase) > -0.15;
    }
    for (const spinner of motionState.spinners) {
      spinner.object.rotation.y = seconds * spinner.rate;
    }
    for (const flag of motionState.flags) {
      flag.object.rotation.y = flag.baseYaw + Math.sin(seconds * 1.8 + flag.phase) * 0.22;
      flag.object.rotation.z = Math.sin(seconds * 2.3 + flag.phase * 1.3) * 0.05;
    }
    for (const pendant of dynamic.pendants) {
      pendant.group.rotation.z = Math.sin(seconds * 1.1 + pendant.phase) * 0.018;
      if (pendant.baseIntensity > 0 && pendant.light !== null) {
        pendant.light.intensity =
          pendant.baseIntensity * (0.9 + Math.sin(seconds * 2.4 + pendant.phase) * 0.08);
      }
    }
  };

  update(0, 0, 1);
  return update;
}

function riderCount(stock: number, maximum: number): number {
  if (maximum <= 0 || stock <= 0.001) return 0;
  return Math.max(1, Math.round(stock * maximum));
}
