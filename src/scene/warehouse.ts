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
 * The warehouse is presentation only. It reads three values once per frame:
 *
 *   buildWarehouse(scene, factory) -> (timeSeconds, level, stockFraction) => void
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
 *
 * Level content
 *   0  open shed, timber post-and-panel shell, west/east manual shelving,
 *      sorting table, staging piles, pallet truck and manual staging.
 *   1  main slat conveyor, feed conveyor from the table, inspection arch,
 *      control cabinet, outfeed bin and belt packages.
 *   2  automatic scanner gantry, three pushers, gravity chutes and colour-coded
 *      destination bins, an upper-floor feed chute into the line, a destination
 *      board on the back wall and an automated forklift loading pallets into
 *      the open east dispatch hood.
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
 *   the rest of the world; the two warm point lights are plain lights.
 */

import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { clamp01 } from './utils';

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
const BELT_RIDER_COUNT = [0, 5, 7, 8] as const;
const PENDANT_COUNT = [1, 2, 3, 3] as const;
const SORTER_X = 23.3;
const DIVERT_X = [24.6, 25.8, 27.0] as const;
const UPPER_FEED = { x: 22.0, backZ: -15.3, frontZ: -12.35 } as const;

/** Automated pallet forklift shuttling between the staging bay and the hood. */
const FORKLIFT = {
  parkX: 24.0,
  dockX: 27.2,
  z: -8.4,
  lift: 0.5,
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

/** Simple open bin: legs, platform, four walls, accent rim and a label plate. */
function addBin(
  ctx: WarehouseContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  accent: number,
): void {
  const ground = terrainHeight(x, z);
  const platformY = ground + 0.36;
  addBox(ctx, parent, 0.08, 0.36, 0.08, COLOR.steelDark, x - 0.42, ground + 0.18, z - 0.36, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.08, 0.36, 0.08, COLOR.steelDark, x + 0.42, ground + 0.18, z - 0.36, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.08, 0.36, 0.08, COLOR.steelDark, x - 0.42, ground + 0.18, z + 0.36, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.08, 0.36, 0.08, COLOR.steelDark, x + 0.42, ground + 0.18, z + 0.36, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 1.02, 0.08, 0.92, COLOR.steel, x, platformY, z, 0, 0, NO_SHADOW);
  const wallY = platformY + 0.3;
  addBox(ctx, parent, 1.02, 0.56, 0.07, COLOR.wall[2], x, wallY, z - 0.43, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.07, 0.56, 0.86, COLOR.wall[2], x - 0.47, wallY, z, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.07, 0.56, 0.86, COLOR.wall[2], x + 0.47, wallY, z, 0, 0, NO_SHADOW);
  const rim = addBox(ctx, parent, 1.04, 0.09, 0.94, accent, x, platformY + 0.59, z, 0, 0, NO_SHADOW);
  rim.receiveShadow = false;
  addBox(ctx, parent, 0.7, 0.26, 0.05, COLOR.sign, x, platformY + 0.32, z + 0.47, 0, 0, NO_SHADOW);
  addBox(ctx, parent, 0.32, 0.1, 0.06, accent, x - 0.12, platformY + 0.32, z + 0.5, 0, 0, NO_SHADOW);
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

interface BeltRider {
  readonly mesh: THREE.Object3D;
  readonly offset: number;
  readonly lane: number;
}

interface PathRider {
  readonly mesh: THREE.Object3D;
  readonly offset: number;
  readonly from: { x: number; y: number; z: number };
  readonly to: { x: number; y: number; z: number };
}

interface PusherArm {
  readonly head: THREE.Object3D;
  readonly phase: number;
  readonly retractedZ: number;
}

interface Crane {
  readonly trolley: THREE.Object3D;
  readonly cable: THREE.Mesh;
  readonly parcel: THREE.Object3D;
  readonly centreX: number;
  readonly travel: number;
}

interface ForkliftDemo {
  readonly body: THREE.Group;
  readonly forks: THREE.Group;
}

interface WarehouseMotion {
  readonly beltSlats: THREE.Object3D[];
  readonly beltRiders: BeltRider[];
  readonly feedRiders: PathRider[];
  readonly chuteRiders: PathRider[];
  readonly inclineRiders: PathRider[];
  readonly pushers: PusherArm[];
  readonly blinkers: Blinker[];
  readonly spinners: Spinner[];
  readonly flags: Flag[];
  readonly chaser: THREE.Object3D[];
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

  // Frame, rails and legs.
  addBox(ctx, group, length + 0.5, 0.18, 1.3, COLOR.steel, centreX, beltY - 0.2, CONVEYOR.z, 0, 0, NO_SHADOW);
  for (const dz of [-0.58, 0.58]) {
    addBox(ctx, group, length + 0.45, 0.12, 0.09, COLOR.beltRail, centreX, beltY + 0.04, CONVEYOR.z + dz, 0, 0, NO_SHADOW);
  }
  for (const x of [17.2, 19.5, 21.8, 24.1, 26.4, 28.0]) {
    for (const dz of [-0.5, 0.5]) {
      addBeltLeg(ctx, group, x, CONVEYOR.z + dz, beltY - 0.26);
    }
  }

  // Slat surface: twenty-four slats drift towards the sorter and wrap under
  // the infeed hood at the west end.
  const slatCount = 24;
  for (let index = 0; index < slatCount; index += 1) {
    const slat = ctx.factory.box(0.46, 0.05, 1.03, index % 2 === 0 ? COLOR.belt : 0x39464a, {
      roughness: 0.9,
      metalness: 0.12,
      ...NO_SHADOW_AT_ALL,
    });
    group.add(slat);
    motion.beltSlats.push(slat);
  }

  // Infeed hood hides the slat and parcel wrap.
  addBox(ctx, group, 1.0, 1.2, 1.42, COLOR.steelDark, 16.55, beltY + 0.42, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.7, 0.5, 1.08, COLOR.belt, 16.1, beltY - 0.02, CONVEYOR.z, 0, 0, NO_SHADOW_AT_ALL);
  const hoodLamp = addBox(ctx, group, 0.18, 0.12, 0.18, COLOR.warm, 16.55, beltY + 1.08, CONVEYOR.z + 0.5, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.warm,
    emissiveIntensity: 1.6,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: hoodLamp, phase: 0.3, rate: 5.2 });

  // Belt packages.
  for (let index = 0; index < 8; index += 1) {
    const mesh = new THREE.Group();
    const body = ctx.factory.box(0.5, 0.34, 0.4, COLOR.parcel[index % COLOR.parcel.length], { roughness: 0.93, ...NO_SHADOW });
    mesh.add(body);
    const strip = ctx.factory.box(0.08, 0.35, 0.41, COLOR.tape, { roughness: 0.9, ...NO_SHADOW_AT_ALL });
    mesh.add(strip);
    group.add(mesh);
    motion.beltRiders.push({
      mesh,
      offset: index / 8 + 0.06,
      lane: (index % 3 - 1) * CONVEYOR.lane,
    });
  }

  // Inspection arch over the line.
  for (const dz of [-0.72, 0.72]) {
    addBox(ctx, group, 0.12, 1.72, 0.12, COLOR.steelDark, 21.2, beltY + 0.68, CONVEYOR.z + dz, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 0.16, 0.16, 1.68, COLOR.steelDark, 21.2, beltY + 1.6, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.42, 0.3, 0.56, COLOR.signPanel, 21.2, beltY + 1.36, CONVEYOR.z, 0, 0, NO_SHADOW);
  const archLaser = addBox(ctx, group, 0.05, 0.03, 0.96, COLOR.red, 21.2, beltY + 0.46, CONVEYOR.z, 0, 0, {
    roughness: 0.4,
    emissive: COLOR.red,
    emissiveIntensity: 1.6,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: archLaser, phase: 1.1, rate: 8.5 });

  // Control cabinet and outfeed bin on the east wall.
  const cabinetX = 28.82;
  const cabinetZ = -12.9;
  const cabinetGround = terrainHeight(cabinetX, cabinetZ);
  addBox(ctx, group, 0.34, 1.2, 0.92, COLOR.steelDark, cabinetX, cabinetGround + 0.6, cabinetZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.06, 0.34, 0.46, COLOR.screen, cabinetX - 0.18, cabinetGround + 1.0, cabinetZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.screen,
    emissiveIntensity: 0.7,
    ...NO_SHADOW_AT_ALL,
  });
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, group, 0.05, 0.1, 0.1, [COLOR.green, COLOR.warm, COLOR.red][index], cabinetX - 0.19, cabinetGround + 0.72, cabinetZ - 0.24 + index * 0.22, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 0.12, 0.5, 0.12, COLOR.steelDark, cabinetX, cabinetGround + 1.45, cabinetZ, 0, 0, NO_SHADOW);
  const cabinetLamp = addBox(ctx, group, 0.16, 0.16, 0.16, COLOR.green, cabinetX, cabinetGround + 1.76, cabinetZ, 0, 0, {
    roughness: 0.35,
    emissive: COLOR.green,
    emissiveIntensity: 1.4,
    ...NO_SHADOW_AT_ALL,
  });
  motion.blinkers.push({ object: cabinetLamp, phase: 2.2, rate: 1.4 });

  addBox(ctx, group, 0.82, 1.0, 1.42, COLOR.steelDark, 28.55, beltY + 0.36, CONVEYOR.z, 0, 0, NO_SHADOW);
  // Outfeed tote: a low collection bin beside the end of the line.
  const toteZ = -12.5;
  const toteGround = terrainHeight(28.25, toteZ);
  addBox(ctx, group, 0.94, 0.09, 0.82, COLOR.steelDark, 28.25, toteGround + 0.08, toteZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.94, 0.5, 0.07, COLOR.wall[2], 28.25, toteGround + 0.36, toteZ - 0.38, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.94, 0.5, 0.07, COLOR.wall[2], 28.25, toteGround + 0.36, toteZ + 0.38, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.07, 0.5, 0.76, COLOR.wall[2], 27.81, toteGround + 0.36, toteZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.07, 0.5, 0.76, COLOR.wall[2], 28.69, toteGround + 0.36, toteZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.98, 0.08, 0.86, COLOR.warm, 28.25, toteGround + 0.64, toteZ, 0, 0, NO_SHADOW_AT_ALL);
  addChute(ctx, group, 28.2, toteZ + 0.28, toteGround + 0.68, CONVEYOR.z - 0.52, beltY + 0.02, 0.8);

  // Feed conveyor climbing from the sorting table to the line.
  const feedStartY = ctx.metrics.tableTop + 0.06;
  const feedEndY = beltY + 0.02;
  const feedStartZ = -10.0;
  const feedEndZ = -11.18;
  const feedRun = feedEndZ - feedStartZ;
  const feedDrop = feedStartY - feedEndY;
  const feedAngle = Math.atan2(-feedDrop, feedRun);
  const feedLength = Math.hypot(feedRun, -feedDrop);
  addBox(ctx, group, 0.82, 0.08, feedLength, COLOR.steel, TABLE.x, (feedStartY + feedEndY) / 2 - 0.06, (feedStartZ + feedEndZ) / 2, feedAngle, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.07, 0.16, feedLength, COLOR.beltRail, TABLE.x + side * 0.42, (feedStartY + feedEndY) / 2 + 0.02, (feedStartZ + feedEndZ) / 2, feedAngle, 0, NO_SHADOW);
  }
  addBeltLeg(ctx, group, TABLE.x - 0.32, feedStartZ - 0.2, feedStartY - 0.24);
  addBeltLeg(ctx, group, TABLE.x + 0.32, feedStartZ - 0.2, feedStartY - 0.24);
  addBeltLeg(ctx, group, TABLE.x - 0.32, feedEndZ + 0.2, feedEndY - 0.24);
  addBeltLeg(ctx, group, TABLE.x + 0.32, feedEndZ + 0.2, feedEndY - 0.24);
  for (let index = 0; index < 5; index += 1) {
    const t = (index + 0.5) / 5;
    const cleat = ctx.factory.box(0.78, 0.055, 0.06, COLOR.steelDark, { roughness: 0.85, ...NO_SHADOW_AT_ALL });
    cleat.position.set(
      TABLE.x,
      feedStartY + (feedEndY - feedStartY) * t + 0.02,
      feedStartZ + (feedEndZ - feedStartZ) * t,
    );
    cleat.rotation.x = feedAngle;
    group.add(cleat);
  }
  addBox(ctx, group, 0.9, 0.62, 0.5, COLOR.steelDark, TABLE.x, ctx.metrics.tableTop + 0.32, -9.98, 0, 0, NO_SHADOW);
  for (const side of [-1, 1]) {
    addBox(ctx, group, 0.06, 0.48, 0.06, COLOR.steelDark, TABLE.x + side * 0.38, ctx.metrics.tableTop + 0.02, -9.98, 0, 0, NO_SHADOW);
  }

  for (let index = 0; index < 3; index += 1) {
    const mesh = new THREE.Group();
    mesh.add(ctx.factory.box(0.42, 0.28, 0.34, COLOR.parcel[(index + 1) % COLOR.parcel.length], { roughness: 0.93, ...NO_SHADOW }));
    group.add(mesh);
    motion.feedRiders.push({
      mesh,
      offset: index / 3,
      from: { x: TABLE.x, y: feedStartY + 0.2, z: feedStartZ },
      to: { x: TABLE.x, y: feedEndY + 0.17, z: feedEndZ },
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
    addBox(ctx, parent, 0.05, 0.2, length, COLOR.steelDark, x + side * (width / 2 + 0.025), (startY + endY) / 2 + 0.11, (startZ + endZ) / 2, angle, 0, NO_SHADOW);
  }
}

function buildSorter(ctx: WarehouseContext, motion: WarehouseMotion): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:sorter';
  ctx.root.add(group);

  const beltY = ctx.metrics.beltY;

  // Automatic scanner gantry.
  for (const dz of [-0.75, 0.75]) {
    addBox(ctx, group, 0.14, 2.0, 0.14, COLOR.steelDark, SORTER_X, beltY + 0.62, CONVEYOR.z + dz, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 0.18, 0.2, 1.72, COLOR.steelDark, SORTER_X, beltY + 1.66, CONVEYOR.z, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.62, 0.36, 0.78, COLOR.signPanel, SORTER_X, beltY + 1.4, CONVEYOR.z, 0, 0, NO_SHADOW);
  for (const dz of [-0.28, 0.28]) {
    const laser = addBox(ctx, group, 0.05, 0.03, 0.98, COLOR.red, SORTER_X, beltY + 0.52, CONVEYOR.z + dz, 0, 0, {
      roughness: 0.4,
      emissive: COLOR.red,
      emissiveIntensity: 1.8,
      ...NO_SHADOW_AT_ALL,
    });
    motion.blinkers.push({ object: laser, phase: 0.6 + dz, rate: 9.5 });
  }
  const gantryBeacon = ctx.factory.cylinder(0.13, 0.13, 0.22, 8, COLOR.warm, {
    roughness: 0.4,
    emissive: COLOR.warm,
    emissiveIntensity: 1.6,
  });
  gantryBeacon.position.set(SORTER_X, beltY + 1.95, CONVEYOR.z);
  group.add(gantryBeacon);
  motion.spinners.push({ object: gantryBeacon, rate: 3.4 });

  // Three pushers feeding three chutes and bins.
  for (let index = 0; index < DIVERT_X.length; index += 1) {
    const x = DIVERT_X[index];
    const accent = [COLOR.blue, COLOR.green, COLOR.orange][index];
    addBox(ctx, group, 0.14, 0.85, 0.14, COLOR.steelDark, x, beltY + 0.48, CONVEYOR.z - 0.82, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.44, 0.26, 0.34, COLOR.steel, x, beltY + 0.92, CONVEYOR.z - 0.74, 0, 0, NO_SHADOW);
    const head = new THREE.Group();
    head.add(ctx.factory.box(0.52, 0.34, 0.09, accent, { roughness: 0.72, metalness: 0.14, ...NO_SHADOW }));
    head.add(ctx.factory.box(0.12, 0.12, 0.32, COLOR.steelDark, { roughness: 0.8, ...NO_SHADOW }));
    head.position.set(x, beltY + 0.42, CONVEYOR.z - 0.72);
    group.add(head);
    motion.pushers.push({ head, phase: index * 1.9, retractedZ: CONVEYOR.z - 0.72 });

    const binZ = -9.75;
    const binGround = terrainHeight(x, binZ);
    const chuteEndY = binGround + 0.98;
    addChute(ctx, group, x, CONVEYOR.z + 0.55, beltY - 0.02, binZ + 0.42, chuteEndY, 0.86);
    addBin(ctx, group, x, binZ, accent);
    for (let parcelIndex = 0; parcelIndex < 3; parcelIndex += 1) {
      addParcel(
        ctx,
        group,
        x - 0.24 + (parcelIndex % 2) * 0.42,
        binGround + 0.62 + Math.floor(parcelIndex / 2) * 0.3,
        binZ + (parcelIndex % 2 === 0 ? -0.16 : 0.14),
        0.38,
        0.26,
        0.32,
        ctx.random() * 0.4,
        parcelIndex === 0,
      );
    }

    const rider = new THREE.Group();
    rider.add(ctx.factory.box(0.42, 0.28, 0.36, COLOR.parcel[(index + 1) % COLOR.parcel.length], { roughness: 0.93, ...NO_SHADOW }));
    group.add(rider);
    motion.chuteRiders.push({
      mesh: rider,
      offset: index * 0.31,
      from: { x, y: beltY + 0.16, z: CONVEYOR.z + 0.5 },
      to: { x, y: chuteEndY + 0.18, z: binZ + 0.3 },
    });
  }

  // Upper-floor feed chute: a steep gravity slide from the hill-side platform
  // down onto the line, so the slope of the site becomes part of the machine.
  const upperGround = terrainHeight(UPPER_FEED.x, UPPER_FEED.backZ);
  const upperTop = upperGround + 0.55;
  addChute(ctx, group, UPPER_FEED.x, UPPER_FEED.backZ, upperTop, UPPER_FEED.frontZ, beltY + 0.04, 1.05);
  for (const [x, z] of [
    [UPPER_FEED.x - 0.4, UPPER_FEED.backZ + 0.9],
    [UPPER_FEED.x + 0.4, UPPER_FEED.backZ + 0.9],
    [UPPER_FEED.x - 0.4, UPPER_FEED.frontZ + 0.35],
    [UPPER_FEED.x + 0.4, UPPER_FEED.frontZ + 0.35],
  ] as const) {
    const bottom = terrainHeight(x, z) - 0.1;
    addBox(ctx, group, 0.1, upperTop - bottom, 0.1, COLOR.steelDark, x, (upperTop + bottom) / 2, z, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 1.5, 0.12, 1.3, COLOR.wood, UPPER_FEED.x, upperTop, UPPER_FEED.backZ - 0.55, 0, 0, NO_SHADOW);
  for (let index = 0; index < 3; index += 1) {
    addParcel(ctx, group, UPPER_FEED.x - 0.4 + index * 0.4, upperTop + 0.3, UPPER_FEED.backZ - 0.55, 0.4, 0.3, 0.36, index * 0.2, index === 1);
  }
  for (let index = 0; index < 3; index += 1) {
    const rider = new THREE.Group();
    rider.add(ctx.factory.box(0.44, 0.3, 0.4, COLOR.parcel[index % COLOR.parcel.length], { roughness: 0.93, ...NO_SHADOW }));
    group.add(rider);
    motion.inclineRiders.push({
      mesh: rider,
      offset: index / 3,
      from: { x: UPPER_FEED.x, y: upperTop + 0.18, z: UPPER_FEED.backZ - 0.2 },
      to: { x: UPPER_FEED.x, y: beltY + 0.2, z: UPPER_FEED.frontZ - 0.05 },
    });
  }

  // Destination board on the back wall, high enough that it never clips the
  // head of a courier walking the entrance aisle.
  addBox(ctx, group, 4.8, 1.15, 0.1, COLOR.sign, 15.6, 7.55, BACK_WALL_Z + 0.26, 0, 0, NO_SHADOW);
  for (let index = 0; index < 4; index += 1) {
    addBox(ctx, group, 1.0, 0.4, 0.06, [COLOR.blue, COLOR.green, COLOR.orange, COLOR.warm][index], 13.85 + index * 1.16, 7.72, BACK_WALL_Z + 0.33, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.8, 0.09, 0.05, 0xdfe9e4, 13.85 + index * 1.16, 7.43, BACK_WALL_Z + 0.34, 0, 0, NO_SHADOW_AT_ALL);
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

/** Slatted pallet with a strapped parcel load, shared by the dispatch props. */
function createPalletLoad(ctx: WarehouseContext, tone: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:pallet-load';
  addBox(ctx, group, 0.85, 0.05, 0.7, COLOR.wood, 0, 0.12, 0, 0, 0, NO_SHADOW);
  for (const dx of [-0.31, 0, 0.31]) {
    addBox(ctx, group, 0.13, 0.08, 0.7, COLOR.woodDark, dx, 0.045, 0, 0, 0, NO_SHADOW);
  }
  addBox(ctx, group, 0.58, 0.3, 0.5, COLOR.parcel[tone % COLOR.parcel.length], 0.02, 0.3, 0, 0, 0.06, NO_SHADOW);
  addBox(ctx, group, 0.44, 0.22, 0.38, COLOR.parcel[(tone + 2) % COLOR.parcel.length], -0.03, 0.555, 0.01, 0, -0.12, NO_SHADOW);
  addBox(ctx, group, 0.5, 0.03, 0.05, COLOR.tape, 0.02, 0.47, 0.26, 0, 0, NO_SHADOW_AT_ALL);
  return group;
}

function buildForklift(ctx: WarehouseContext, motion: WarehouseMotion): ForkliftDemo {
  const body = new THREE.Group();
  body.name = 'warehouse:forklift';
  addBox(ctx, body, 0.94, 0.36, 0.8, COLOR.orange, 0, 0.56, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.3, 0.48, 0.76, COLOR.steelDark, -0.36, 0.58, 0, 0, 0, NO_SHADOW);
  addBox(ctx, body, 0.36, 0.3, 0.4, COLOR.steelDark, -0.1, 0.88, 0, 0, 0, NO_SHADOW);
  for (const [dx, dz] of [[-0.27, -0.3], [-0.27, 0.3], [0.3, -0.3], [0.3, 0.3]] as const) {
    addBox(ctx, body, 0.055, 0.82, 0.055, COLOR.steelDark, dx, 1.24, dz, 0, 0, NO_SHADOW);
  }
  addBox(ctx, body, 0.8, 0.06, 0.68, COLOR.steelDark, 0.02, 1.66, 0, 0, 0, NO_SHADOW);
  for (const dz of [-0.25, 0.25]) {
    addBox(ctx, body, 0.08, 1.32, 0.08, COLOR.steel, 0.44, 1.1, dz, 0, 0, NO_SHADOW);
  }
  addBox(ctx, body, 0.1, 0.1, 0.58, COLOR.steelDark, 0.44, 1.72, 0, 0, 0, NO_SHADOW);
  for (const dz of [-0.27, 0.27]) {
    addBox(ctx, body, 0.05, 0.1, 0.12, COLOR.lamp, 0.49, 1.36, dz, 0, 0, {
      roughness: 0.3,
      emissive: 0xffe6b0,
      emissiveIntensity: 1.7,
      ...NO_SHADOW_AT_ALL,
    });
  }
  for (const [dx, dz] of [[-0.3, -0.37], [-0.3, 0.37], [0.32, -0.37], [0.32, 0.37]] as const) {
    const wheel = ctx.factory.cylinder(0.19, 0.19, 0.12, 10, 0x23282c, { roughness: 0.95, ...NO_SHADOW });
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(dx, 0.19, dz);
    body.add(wheel);
  }
  const beacon = ctx.factory.cylinder(0.09, 0.11, 0.2, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 1.9,
  });
  beacon.position.set(-0.06, 1.79, 0);
  body.add(beacon);
  motion.blinkers.push({ object: beacon, phase: 0.5, rate: 7.4 });

  // Fork carriage riding the mast; two stacked pallet loads ride the tines.
  const forks = new THREE.Group();
  addBox(ctx, forks, 0.06, 0.42, 0.56, COLOR.steelDark, 0, 0.24, 0, 0, 0, NO_SHADOW);
  for (const dz of [-0.2, 0.2]) {
    addBox(ctx, forks, 0.85, 0.045, 0.1, COLOR.steel, 0.45, 0.02, dz, 0, 0, NO_SHADOW);
  }
  forks.position.set(0.44, 0, 0);
  body.add(forks);
  const cargo = new THREE.Group();
  for (let index = 0; index < 2; index += 1) {
    const load = createPalletLoad(ctx, index + 1);
    load.position.set(0.55, 0.045 + index * 0.7, 0);
    load.rotation.y = index === 0 ? 0.04 : -0.03;
    cargo.add(load);
  }
  cargo.position.set(0.05, 0, 0);
  forks.add(cargo);

  return { body, forks };
}

function buildLoadingBay(ctx: WarehouseContext, motion: WarehouseMotion): THREE.Group {
  const group = new THREE.Group();
  group.name = 'warehouse:loading-bay';
  ctx.root.add(group);

  const laneZ = FORKLIFT.z;
  const laneGround = terrainHeight(26.0, laneZ);

  // Staging bay: painted pad with two pallets ready beside the parked truck.
  addGroundSlab(ctx, group, 23.85, -7.55, 1.3, 0.9, COLOR.concreteDark, 0.05, 0.06);
  for (let index = 0; index < 2; index += 1) {
    const staged = createPalletLoad(ctx, index === 0 ? 0 : 3);
    staged.position.set(23.85, terrainHeight(23.85, -7.55) + 0.05 + index * 0.67, -7.55);
    staged.rotation.y = 0.1 - index * 0.16;
    group.add(staged);
  }

  // Painted guide lane and chevrons leading into the dispatch hood.
  addGroundSlab(ctx, group, 26.4, laneZ - 0.63, 3.6, 0.1, COLOR.warm, 0.06, 0.05);
  addGroundSlab(ctx, group, 26.4, laneZ + 0.63, 3.6, 0.1, COLOR.warm, 0.06, 0.05);
  for (let index = 0; index < 3; index += 1) {
    const x = 25.8 + index * 0.5;
    addBox(ctx, group, 0.4, 0.025, 0.09, COLOR.warm, x, laneGround + 0.09, laneZ, 0, 0.6, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.4, 0.025, 0.09, COLOR.warm, x, laneGround + 0.09, laneZ, 0, -0.6, NO_SHADOW_AT_ALL);
  }

  // Dispatch hood: hazard-striped posts under a weather canopy.
  const hoodGround = terrainHeight(28.4, laneZ);
  for (const dz of [-0.66, 0.66]) {
    const z = laneZ + dz;
    addBox(ctx, group, 0.13, 2.3, 0.13, COLOR.steelDark, 28.78, hoodGround + 1.15, z, 0, 0, NO_SHADOW);
    addBox(ctx, group, 0.15, 0.2, 0.15, COLOR.warm, 28.78, hoodGround + 0.55, z, 0, 0, NO_SHADOW_AT_ALL);
    addBox(ctx, group, 0.15, 0.16, 0.15, COLOR.orange, 28.78, hoodGround + 0.86, z, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 1.14, 0.12, 1.7, COLOR.roof, 28.35, hoodGround + 2.3, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.08, 2.3, 1.58, COLOR.wall[2], 28.86, hoodGround + 1.15, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 0.74, 0.06, 0.14, COLOR.lamp, 28.2, hoodGround + 2.2, laneZ, 0, 0, {
    roughness: 0.3,
    emissive: 0xffc46b,
    emissiveIntensity: 1.5,
    ...NO_SHADOW_AT_ALL,
  });
  const hoodBeacon = ctx.factory.cylinder(0.1, 0.12, 0.22, 8, COLOR.warm, {
    roughness: 0.35,
    emissive: COLOR.warm,
    emissiveIntensity: 2,
  });
  hoodBeacon.position.set(28.22, hoodGround + 2.47, laneZ);
  group.add(hoodBeacon);
  motion.blinkers.push({ object: hoodBeacon, phase: 1.3, rate: 4.4 });

  // Hanging dispatch sign over the loading lane.
  const ceiling = ctx.roofAt(laneZ) - ctx.metrics.roofHalfThickness - 0.02;
  const signY = ceiling - 1.0;
  for (const dz of [-0.62, 0.62]) {
    addBox(ctx, group, 0.05, 0.64, 0.05, COLOR.steelDark, 26.7, ceiling - 0.32, laneZ + dz, 0, 0, NO_SHADOW_AT_ALL);
  }
  addBox(ctx, group, 2.2, 0.72, 0.1, COLOR.sign, 26.7, signY, laneZ, 0, 0, NO_SHADOW);
  addBox(ctx, group, 2.2, 0.08, 0.12, COLOR.accent, 26.7, signY - 0.36, laneZ, 0, 0, NO_SHADOW_AT_ALL);
  for (let index = 0; index < 3; index += 1) {
    addBox(ctx, group, 0.28, 0.3, 0.05, [COLOR.blue, COLOR.green, COLOR.orange][index], 26.12 + index * 0.58, signY + 0.06, laneZ + 0.07, 0, 0, NO_SHADOW_AT_ALL);
  }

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
    feedRiders: [],
    chuteRiders: [],
    inclineRiders: [],
    pushers: [],
    blinkers: [],
    spinners: [],
    flags: [],
    chaser: [],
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

    // Belt surface and main line packages.
    if (tier >= 1) {
      const speed = BELT_SPEED[tier];
      const length = CONVEYOR.x1 - CONVEYOR.x0;
      const spacing = length / motionState.beltSlats.length;
      const travel = seconds * speed;
      for (let index = 0; index < motionState.beltSlats.length; index += 1) {
        const slat = motionState.beltSlats[index];
        slat.position.x = CONVEYOR.x0 + ((index * spacing + travel) % length);
        slat.position.y = ctx.metrics.beltY + 0.01;
        slat.position.z = CONVEYOR.z;
      }
      const riders = riderCount(stock, BELT_RIDER_COUNT[tier]);
      for (let index = 0; index < motionState.beltRiders.length; index += 1) {
        const rider = motionState.beltRiders[index];
        const active = index < riders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + (seconds * speed) / length) % 1;
        rider.mesh.position.set(
          CONVEYOR.x0 + t * length,
          ctx.metrics.beltY + 0.2 + Math.sin(seconds * 6 + index) * 0.012,
          CONVEYOR.z + rider.lane,
        );
      }

      const feedRiders = riderCount(stock, 3);
      for (let index = 0; index < motionState.feedRiders.length; index += 1) {
        const rider = motionState.feedRiders[index];
        const active = index < feedRiders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + seconds * 0.34) % 1;
        rider.mesh.position.set(
          rider.from.x + (rider.to.x - rider.from.x) * t,
          rider.from.y + (rider.to.y - rider.from.y) * t,
          rider.from.z + (rider.to.z - rider.from.z) * t,
        );
        rider.mesh.rotation.x = -0.45;
      }
    }

    // Automatic sorter motion.
    if (tier >= 2) {
      // Automated pallet handling: the forklift shuttles two stacked pallets
      // between the staging bay and the dispatch hood, dipping its forks at
      // each end so the shuttle reads as loading work.
      const forklift = motionState.forklift;
      if (forklift !== null) {
        const phase = ((seconds / FORKLIFT.cycle) % 1 + 1) % 1;
        const swing = manual?.progress ?? (0.5 - 0.5 * Math.cos(phase * Math.PI * 2));
        const x = FORKLIFT.parkX + (FORKLIFT.dockX - FORKLIFT.parkX) * swing;
        forklift.body.position.set(x, terrainHeight(x, FORKLIFT.z), FORKLIFT.z);
        forklift.body.rotation.z = Math.atan2(
          terrainHeight(x + 0.5, FORKLIFT.z) - terrainHeight(x - 0.5, FORKLIFT.z),
          1,
        );
        const edge = 1 - Math.abs(swing * 2 - 1);
        forklift.forks.position.y = FORKLIFT.lift * (manual ? Number(manual.raised) : clamp01((edge - 0.15) / 0.5));
      }
      for (const pusher of motionState.pushers) {
        const push = Math.max(0, Math.sin(seconds * 1.75 + pusher.phase));
        pusher.head.position.z = pusher.retractedZ + push * 0.58;
      }
      const chuteRiders = riderCount(stock, motionState.chuteRiders.length);
      for (let index = 0; index < motionState.chuteRiders.length; index += 1) {
        const rider = motionState.chuteRiders[index];
        const active = index < chuteRiders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + seconds * 0.58) % 1;
        rider.mesh.position.set(
          rider.from.x + (rider.to.x - rider.from.x) * t,
          rider.from.y + (rider.to.y - rider.from.y) * t,
          rider.from.z + (rider.to.z - rider.from.z) * t,
        );
        rider.mesh.rotation.x = -0.55;
      }
      const inclineRiders = riderCount(stock, motionState.inclineRiders.length);
      for (let index = 0; index < motionState.inclineRiders.length; index += 1) {
        const rider = motionState.inclineRiders[index];
        const active = index < inclineRiders;
        rider.mesh.visible = active;
        if (!active) continue;
        const t = (rider.offset + seconds * 0.42) % 1;
        rider.mesh.position.set(
          rider.from.x + (rider.to.x - rider.from.x) * t,
          rider.from.y + (rider.to.y - rider.from.y) * t,
          rider.from.z + (rider.to.z - rider.from.z) * t,
        );
        rider.mesh.rotation.x = 0.5;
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
