/**
 * One Last Delivery — quay and eastern residential street dressing.
 *
 * This layer adds only flat, ground-hugging detail to two places that already
 * exist in the chapter town:
 *
 *   - the harbour quay: a terrain-following flagstone promenade on the seaward
 *     side of the shared waterfront lane, with a gutter course along the road,
 *     a pale trim course against the stone quay cap and a few paving joints;
 *   - the eastern new residential frontage: the row of quay cottages that
 *     fronts the same lane, with a narrow frontage footway that tapers as the
 *     road curves closer to the cottages and paved rear-access driveways in the
 *     gaps between neighbouring plots.
 *
 * Two zebra crossings paint the existing lane where the promenade meets the
 * depot approach and the residential row. They sit slightly proud of the road
 * surface so no coplanar triangles ever z-fight, and they are the only pieces
 * that touch an existing road: every pavement, kerb and driveway keeps clear of
 * the authored roadway, the chapter roads, the island bridge approach and the
 * six shop door mats.
 *
 * The module is deliberately ground-only: no lamps, posts, hedges or other
 * upright props (other layers already dress those). It builds through the
 * shared `PrimitiveFactory`, so it needs no new assets or dependencies and the
 * majority of its geometry is the factory's cached primitive geometry.
 *
 * Integration: call once after `applyChapterTerrain()` has installed the
 * chapter terraces and after `buildChapterTown()` so the frontage positions and
 * the terrain heights agree:
 *
 * ```ts
 * buildStreets(scene, factory);
 * ```
 */

import * as THREE from 'three';
import { HOMES } from '../shared/neighbourhood';
import type { PrimitiveFactory } from './primitives';
import { COAST_Z, terrainHeight } from './terrain';

/* ------------------------------------------------------------------------- */
/* Shared measurements                                                       */
/* ------------------------------------------------------------------------- */

/** Half of the shared milestone-1 waterfront lane ribbon (see terrain.ts). */
export const ROAD_HALF_WIDTH = 3.1;
/** Height of the roadway above the sampled ground. */
const ROAD_SURFACE_LIFT = 0.045;
/** Seaward edge of the promenade. The stone quay cap starts at z ≈ 10.675. */
const PROMENADE_OUTER_Z = COAST_Z - 1.4;
/** West/east ends of the dressed quay section. */
const WEST_END = -54;
const EAST_END = 70;
/** The island bridge approach crosses the quay here; the promenade keeps clear. */
const BRIDGE_GAP_MIN_X = -4.2;
const BRIDGE_GAP_MAX_X = 9.2;
/** Crossings across the shared lane. */
const CROSSING_X: readonly number[] = [11.8, 45.0];

/** Vertical separations: enough to beat the depth buffer at any camera angle. */
const PROMENADE_GUTTER_LIFT = 0.055;
const PROMENADE_MAIN_LIFT = 0.05;
const PROMENADE_TRIM_LIFT = 0.052;
const PROMENADE_JOINT_LIFT = 0.057;
const WALKWAY_LIFT = 0.04;
/** Paint sits 20 mm proud of the road surface, so it cannot z-fight the lane. */
const CROSSING_LIFT_ABOVE_ROAD = 0.02;
const DRIVEWAY_LIFT = 0.05;

/** Quay-cottage plot measurements, matching chapter-town's `buildHomes()`. */
const HOME_BASE_HALF_WIDTH = 2.45;
/** Front face of the raised doorstep slab (home.z + 2.6). */
const HOME_STOOP_FRONT = 2.6;
/** Rear-access driveways are centred in the gap between two plots. */
const DRIVEWAY_HALF_WIDTH = 0.45;
const DRIVEWAY_BACK_Z = -2.8;

/** Warm harbour palette; close to the existing paving but slightly distinct. */
const COLORS = {
  gutter: 0x99917f,
  paving: 0xc2b399,
  trim: 0xd0c6ad,
  joint: 0xa89c83,
  walkway: 0xb9ab90,
  kerb: 0x968d7d,
  crossing: 0xe8e1cd,
  driveway: 0xaba18e,
  track: 0x8f8677,
} as const;

const GROUP_NAME = 'streets-layer';

/**
 * Mirror of the shared waterfront lane centreline in `terrain.ts`. Keeping the
 * authored control points in sync means this layer hugs exactly the road that
 * the environment, the traffic and the handcart already use.
 */
export const WATERFRONT_LINE: ReadonlyArray<readonly [number, number]> = [
  [-78, 7.6],
  [-48, 7.4],
  [-24, 6.9],
  [-8, 6.4],
  [6, 7.2],
  [22, 6.7],
  [44, 6.3],
  [72, 6.3],
];

/* ------------------------------------------------------------------------- */
/* Road sampling                                                             */
/* ------------------------------------------------------------------------- */

interface RoadFrame {
  readonly x: number;
  readonly z: number;
  /** Unit tangent pointing east along the lane. */
  readonly tx: number;
  readonly tz: number;
  /** Unit normal pointing seaward (+Z-ish). */
  readonly nx: number;
  readonly nz: number;
}

interface PlanePoint {
  readonly x: number;
  readonly z: number;
}

let cachedRoadFrames: readonly RoadFrame[] | null = null;

/** Samples the authored waterfront centreline into arcs of road frames. */
function roadFrames(): readonly RoadFrame[] {
  if (cachedRoadFrames !== null) return cachedRoadFrames;

  const control = WATERFRONT_LINE.map(
    ([x, z]) => new THREE.Vector3(x, terrainHeight(x, z), z),
  );
  const curve = new THREE.CatmullRomCurve3(control, false, 'centripetal');
  const samples = curve.getPoints(200);
  const frames: RoadFrame[] = [];
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]!;
    const previous = samples[Math.max(0, index - 1)]!;
    const next = samples[Math.min(samples.length - 1, index + 1)]!;
    let tx = next.x - previous.x;
    let tz = next.z - previous.z;
    const length = Math.hypot(tx, tz);
    if (length < 1e-6) {
      tx = 1;
      tz = 0;
    } else {
      tx /= length;
      tz /= length;
    }
    frames.push({ x: sample.x, z: sample.z, tx, tz, nx: -tz, nz: tx });
  }
  cachedRoadFrames = frames;
  return frames;
}

/** Interpolates the road frame nearest to a world x (x is monotonic on the lane). */
function roadFrameAtX(x: number): RoadFrame | null {
  const frames = roadFrames();
  const first = frames[0]!;
  const last = frames[frames.length - 1]!;
  if (x < first.x || x > last.x) return null;

  let low = 0;
  let high = frames.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (frames[middle]!.x <= x) low = middle;
    else high = middle;
  }
  const from = frames[low]!;
  const to = frames[high]!;
  const span = to.x - from.x;
  const blend = span > 1e-6 ? (x - from.x) / span : 0;
  let tx = from.tx + (to.tx - from.tx) * blend;
  let tz = from.tz + (to.tz - from.tz) * blend;
  const length = Math.hypot(tx, tz);
  if (length < 1e-6) {
    tx = to.tx;
    tz = to.tz;
  } else {
    tx /= length;
    tz /= length;
  }
  return { x, z: from.z + (to.z - from.z) * blend, tx, tz, nx: -tz, nz: tx };
}

/** Moves along the seaward normal by `offset` metres. */
function seawardPoint(frame: RoadFrame, offset: number): PlanePoint {
  return {
    x: frame.x + frame.nx * offset,
    z: frame.z + frame.nz * offset,
  };
}

/* ------------------------------------------------------------------------- */
/* Ground-band builder                                                       */
/* ------------------------------------------------------------------------- */

/**
 * Builds one flat ribbon between two edge polylines. Every vertex samples the
 * terrain, so the band hugs the ground instead of floating over a slope. Inner
 * and outer points are ordered along the band and share the same length.
 */
function buildBand(
  factory: PrimitiveFactory,
  name: string,
  inner: readonly PlanePoint[],
  outer: readonly PlanePoint[],
  color: number,
  lift: number,
): THREE.Mesh | null {
  if (inner.length < 2 || inner.length !== outer.length) return null;

  const positions: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index < inner.length; index += 1) {
    const innerPoint = inner[index]!;
    const outerPoint = outer[index]!;
    positions.push(
      innerPoint.x,
      terrainHeight(innerPoint.x, innerPoint.z) + lift,
      innerPoint.z,
      outerPoint.x,
      terrainHeight(outerPoint.x, outerPoint.z) + lift,
      outerPoint.z,
    );
    if (index > 0) {
      const base = (index - 1) * 2;
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
  }

  // Static authored ground layer: the geometry lives as long as the scene, the
  // same convention the expansion ground ribbons use.
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const mesh = new THREE.Mesh(geometry, factory.standard(color, { roughness: 0.97 }));
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

/** Adds a band to the layer, tolerating degenerate (too narrow) spans. */
function addBand(
  factory: PrimitiveFactory,
  parent: THREE.Object3D,
  name: string,
  inner: readonly PlanePoint[],
  outer: readonly PlanePoint[],
  color: number,
  lift: number,
): void {
  const mesh = buildBand(factory, name, inner, outer, color, lift);
  if (mesh !== null) parent.add(mesh);
}

/* ------------------------------------------------------------------------- */
/* Quay promenade                                                            */
/* ------------------------------------------------------------------------- */

/** Offsets of the promenade edges from the lane centreline at one frame. */
function promenadeOffsets(frame: RoadFrame): { inner: number; outer: number } {
  const inner = ROAD_HALF_WIDTH + 0.07;
  // Solve for the offset whose z lands on the straight promenade edge; the cap
  // keeps the paving clear of the stone quay cap behind it.
  const solved = (PROMENADE_OUTER_Z - frame.z) / Math.max(frame.nz, 0.45);
  return { inner, outer: Math.max(solved, inner + 1.15) };
}

/** Splits the quay into the two runs that flank the island bridge approach. */
function promenadeFrameRuns(): RoadFrame[][] {
  const runs: RoadFrame[][] = [];
  let current: RoadFrame[] = [];

  const flush = (): void => {
    if (current.length >= 2) runs.push(current);
    current = [];
  };

  for (const frame of roadFrames()) {
    const inRange = frame.x >= WEST_END && frame.x <= EAST_END;
    const inBridgeGap = frame.x > BRIDGE_GAP_MIN_X && frame.x < BRIDGE_GAP_MAX_X;
    if (inRange && !inBridgeGap) current.push(frame);
    else flush();
  }
  flush();
  return runs;
}

function buildQuayPromenade(factory: PrimitiveFactory, parent: THREE.Object3D): void {
  const runs = promenadeFrameRuns();
  for (const frames of runs) {
    const gutterInner: PlanePoint[] = [];
    const gutterOuter: PlanePoint[] = [];
    const mainInner: PlanePoint[] = [];
    const mainOuter: PlanePoint[] = [];
    const trimInner: PlanePoint[] = [];
    const trimOuter: PlanePoint[] = [];
    let travelled = 0;
    let lastJoint = 0;

    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index]!;
      const previous = frames[Math.max(0, index - 1)]!;
      if (index > 0) travelled += Math.hypot(frame.x - previous.x, frame.z - previous.z);

      const { inner, outer } = promenadeOffsets(frame);

      gutterInner.push(seawardPoint(frame, inner));
      gutterOuter.push(seawardPoint(frame, inner + 0.16));
      mainInner.push(seawardPoint(frame, inner + 0.16));
      mainOuter.push(seawardPoint(frame, outer - 0.33));
      trimInner.push(seawardPoint(frame, outer - 0.33));
      trimOuter.push(seawardPoint(frame, outer));

      // Transverse paving joints keep the wide eastern stretch from reading as
      // a single blank sheet. They never coincide with a lane or crossing.
      if (index > 0 && travelled - lastJoint >= 7.5) {
        lastJoint = travelled;
        const before = frames[index - 1]!;
        const beforeOffsets = promenadeOffsets(before);
        // Skip the gutter course so the joint sits on the main paving only.
        addBand(
          factory,
          parent,
          'streets:quay:joint',
          [seawardPoint(before, beforeOffsets.inner + 0.2), seawardPoint(frame, inner + 0.2)],
          [seawardPoint(before, beforeOffsets.outer - 0.04), seawardPoint(frame, outer - 0.04)],
          COLORS.joint,
          PROMENADE_JOINT_LIFT,
        );
      }
    }

    addBand(factory, parent, 'streets:quay:gutter', gutterInner, gutterOuter, COLORS.gutter, PROMENADE_GUTTER_LIFT);
    addBand(factory, parent, 'streets:quay:paving', mainInner, mainOuter, COLORS.paving, PROMENADE_MAIN_LIFT);
    addBand(factory, parent, 'streets:quay:trim', trimInner, trimOuter, COLORS.trim, PROMENADE_TRIM_LIFT);
  }
}

/* ------------------------------------------------------------------------- */
/* Pedestrian crossings                                                      */
/* ------------------------------------------------------------------------- */

function buildCrossing(factory: PrimitiveFactory, parent: THREE.Object3D, x: number): void {
  const frame = roadFrameAtX(x);
  if (frame === null) return;

  // The box runs long across the lane and narrow along it; rotating by the
  // seaward normal heading aligns local +Z with the road cross-section.
  const heading = Math.atan2(frame.nx, frame.nz);
  const surfaceY = terrainHeight(frame.x, frame.z) + ROAD_SURFACE_LIFT;
  // Stops just inside both road edges so the paint never overhangs the kerb.
  const stripeWidth = ROAD_HALF_WIDTH * 2 - 0.04;
  const spacing = 0.62;
  const stripeCount = 5;

  for (let index = 0; index < stripeCount; index += 1) {
    const offset = (index - (stripeCount - 1) / 2) * spacing;
    const stripe = factory.box(0.4, 0.018, stripeWidth, COLORS.crossing, {
      roughness: 0.92,
    });
    stripe.name = `streets:crossing:${x}:${index}`;
    stripe.position.set(
      frame.x + frame.tx * offset,
      surfaceY + CROSSING_LIFT_ABOVE_ROAD - 0.009,
      frame.z + frame.tz * offset,
    );
    stripe.rotation.y = heading;
    stripe.castShadow = false;
    stripe.receiveShadow = true;
    parent.add(stripe);
  }
}

function buildCrossings(factory: PrimitiveFactory, parent: THREE.Object3D): void {
  for (const x of CROSSING_X) buildCrossing(factory, parent, x);
}

/* ------------------------------------------------------------------------- */
/* Eastern new residential frontage                                          */
/* ------------------------------------------------------------------------- */

interface FrontagePlot {
  readonly x: number;
  readonly frontZ: number;
}

/**
 * The eastern cottages are the `HOMES` row whose plots sit on the flat quay
 * shelf east of the depot. Deriving the frontage from the shared layout keeps
 * the pavement and driveways attached to the actual door step positions.
 */
function easternPlots(): FrontagePlot[] {
  const plots: FrontagePlot[] = [];
  for (const home of HOMES) {
    if (home.x >= 34 && home.z <= 0 && home.z >= -2) {
      plots.push({ x: home.x, frontZ: home.z + HOME_STOOP_FRONT });
    }
  }
  return plots.sort((left, right) => left.x - right.x);
}

/** Builds the tapering frontage footway between two driveway mouths. */
function buildFrontageRun(factory: PrimitiveFactory, parent: THREE.Object3D, fromX: number, toX: number, innerZ: number): void {
  if (toX - fromX < 0.6) return;
  const inner: PlanePoint[] = [];
  const outer: PlanePoint[] = [];

  const sample = (x: number): void => {
    const frame = roadFrameAtX(x);
    if (frame === null) return;
    const outerZ = frame.z - frame.nz * (ROAD_HALF_WIDTH + 0.06);
    const width = outerZ - innerZ;
    if (width < 0.11) return;
    inner.push({ x, z: innerZ });
    outer.push({ x, z: innerZ + width });
  };

  for (let x = fromX; x <= toX; x += 0.4) sample(x);
  sample(toX);
  addBand(factory, parent, 'streets:frontage:footway', inner, outer, COLORS.walkway, WALKWAY_LIFT);
}

/** Paved rear-access driveway in the gap between two cottage plots. */
function buildDriveway(factory: PrimitiveFactory, parent: THREE.Object3D, centreX: number): void {
  const frame = roadFrameAtX(centreX);
  if (frame === null) return;

  const outerZ = frame.z - frame.nz * (ROAD_HALF_WIDTH + 0.06);
  const length = outerZ - DRIVEWAY_BACK_Z;
  if (length < 1.6) return;
  const centreZ = (outerZ + DRIVEWAY_BACK_Z) / 2;
  const base = terrainHeight(centreX, centreZ) + DRIVEWAY_LIFT;

  const slab = factory.box(
    DRIVEWAY_HALF_WIDTH * 2,
    0.07,
    length,
    COLORS.driveway,
    { roughness: 0.97 },
  );
  slab.name = 'streets:frontage:driveway';
  slab.position.set(centreX, base - 0.035, centreZ);
  slab.castShadow = false;
  slab.receiveShadow = true;
  parent.add(slab);

  // Low stone edging either side, flush with the house plot footprint.
  for (const side of [-1, 1]) {
    const kerb = factory.box(0.08, 0.07, length, COLORS.kerb, { roughness: 0.95 });
    kerb.position.set(
      centreX + side * (DRIVEWAY_HALF_WIDTH - 0.04),
      base - 0.015,
      centreZ,
    );
    kerb.castShadow = false;
    kerb.receiveShadow = true;
    parent.add(kerb);
  }

  // Two darker wheel tracks read as a used driveway from the overhead camera.
  for (const side of [-1, 1]) {
    const track = factory.box(0.16, 0.012, length - 0.5, COLORS.track, {
      roughness: 0.95,
    });
    track.position.set(centreX + side * 0.22, base, centreZ);
    track.castShadow = false;
    track.receiveShadow = false;
    parent.add(track);
  }

}

function buildEasternFrontage(factory: PrimitiveFactory, parent: THREE.Object3D): void {
  const plots = easternPlots();
  if (plots.length < 2) return;

  const innerZ = plots[0]!.frontZ + 0.005;
  const rowStart = plots[0]!.x - HOME_BASE_HALF_WIDTH - 0.05;
  const last = plots[plots.length - 1]!;
  const rowEnd = last.x + HOME_BASE_HALF_WIDTH + 0.25;

  const driveways: number[] = [];
  for (let index = 0; index + 1 < plots.length; index += 1) {
    driveways.push((plots[index]!.x + plots[index + 1]!.x) / 2);
  }

  // Footway runs stop at each driveway mouth so the paved lane replaces the
  // footway there instead of fighting it.
  let cursor = rowStart;
  for (const centreX of driveways) {
    const laneStart = centreX - DRIVEWAY_HALF_WIDTH;
    buildFrontageRun(factory, parent, cursor, laneStart, innerZ);
    cursor = centreX + DRIVEWAY_HALF_WIDTH;
  }
  buildFrontageRun(factory, parent, cursor, rowEnd, innerZ);

  for (const centreX of driveways) buildDriveway(factory, parent, centreX);
}

/* ------------------------------------------------------------------------- */
/* Entry point                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Adds the quay and eastern-frontage street dressing to `scene`.
 *
 * Ground-only and idempotent: a second call is a no-op, so accidental double
 * wiring cannot stack coplanar geometry. Call after the chapter terraces have
 * been installed and the town homes have been built.
 */
export function buildStreets(scene: THREE.Scene, factory: PrimitiveFactory): void {
  if (scene.getObjectByName(GROUP_NAME) !== undefined) return;

  const root = new THREE.Group();
  root.name = GROUP_NAME;

  buildQuayPromenade(factory, root);
  buildCrossings(factory, root);
  buildEasternFrontage(factory, root);

  scene.add(root);
}
