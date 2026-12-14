/**
 * Ambient street life for the chapter town: low-poly pedestrians walking the
 * quays, traffic (moving and parked cars) along the east waterfront, street
 * furniture, and customers visibly waiting beside the six delivery doors.
 *
 * The layer is presentation only. It never reads or mutates simulation state,
 * and every pose is a pure function of the absolute `timeSeconds` handed to the
 * returned updater, so the same time always produces the same frame (no hidden
 * integration state, safe to skip frames or jump around).
 *
 * Everything is built through `PrimitiveFactory`, which is constructed with the
 * scene's `DisposableBag`, so the geometries and materials created here share
 * the scene's normal teardown path. The updater itself performs no allocations.
 *
 * Integration: build the layer after `applyChapterTerrain()` (the door waiters
 * sample the terraced ground) and call the returned function once per frame
 * with the scene's elapsed seconds:
 *
 * ```ts
 * const updateLife = buildLife(scene, factory);
 * // ... each frame:
 * updateLife(elapsedSeconds);
 * ```
 */

import type { DisposableBag } from './utils';
import * as THREE from 'three';
import { STORES } from '../shared/first-lift';
import { groundAt, requireChapterAnchor, type Point2 } from './chapter-layout';
import { deliveryDoor } from './chapter-markers';
import type { PrimitiveFactory } from './primitives';
import { TAU } from './utils';

/** Lateral distance of the two driving lanes from the waterfront road centre. */
const ROAD_LANE_OFFSET = 1.45;
/** Inland set-back of the parked cars from the waterfront road centre. */
const PARKED_INSET = 3.85;
/** The walking model's feet sit on the ground; lift them onto pavement/road inlays. */
const WALKER_GROUND_LIFT = 0.035;
const CAR_GROUND_LIFT = 0.05;
const PARKED_GROUND_LIFT = 0.03;
const WALKER_LOOKAHEAD = 0.9;
const CAR_LOOKAHEAD = 1.7;
/** Sideways offset of the waiting NPCs from each delivery door, in metres. */
const DOOR_SIDEWAYS_OFFSET = 2;

// ---------------------------------------------------------------------------
// Loop paths
// ---------------------------------------------------------------------------

interface LoopPath {
  readonly points: readonly Point2[];
  /** Cumulative distance at each point; the last entry is the loop length. */
  readonly cumulative: readonly number[];
  readonly length: number;
}

interface MutablePoint {
  x: number;
  z: number;
}

interface PathPose extends MutablePoint {
  headingRad: number;
}

interface PoseScratch {
  readonly here: PathPose;
  readonly behind: MutablePoint;
  readonly ahead: MutablePoint;
}

function createLoopPath(points: readonly Point2[]): LoopPath {
  if (points.length < 3) throw new Error('Life loop paths need at least three points.');
  const cumulative: number[] = [0];
  let length = 0;
  for (let index = 0; index < points.length; index += 1) {
    const from = points[index]!;
    const to = points[(index + 1) % points.length]!;
    length += Math.hypot(to.x - from.x, to.z - from.z);
    cumulative.push(length);
  }
  return { points, cumulative, length };
}

function circlePath(centerX: number, centerZ: number, radius: number, count: number): LoopPath {
  const points: Point2[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * TAU;
    points.push({
      x: centerX + Math.cos(angle) * radius,
      z: centerZ + Math.sin(angle) * radius,
    });
  }
  return createLoopPath(points);
}

function sampleLoop(path: LoopPath, distance: number, target: MutablePoint): void {
  let local = distance % path.length;
  if (local < 0) local += path.length;
  let index = 0;
  const lastIndex = path.points.length - 1;
  while (index < lastIndex && local >= path.cumulative[index + 1]!) index += 1;
  const from = path.points[index]!;
  const to = path.points[(index + 1) % path.points.length]!;
  const segmentStart = path.cumulative[index]!;
  const segmentLength = path.cumulative[index + 1]! - segmentStart;
  const blend = segmentLength > 1e-6 ? (local - segmentStart) / segmentLength : 0;
  target.x = from.x + (to.x - from.x) * blend;
  target.z = from.z + (to.z - from.z) * blend;
}

/** Samples position plus a heading averaged over a short look-ahead window. */
function samplePose(
  path: LoopPath,
  distance: number,
  lookahead: number,
  scratch: PoseScratch,
): PathPose {
  sampleLoop(path, distance, scratch.here);
  sampleLoop(path, distance - lookahead, scratch.behind);
  sampleLoop(path, distance + lookahead, scratch.ahead);
  scratch.here.headingRad = Math.atan2(
    scratch.ahead.x - scratch.behind.x,
    scratch.ahead.z - scratch.behind.z,
  );
  return scratch.here;
}

/**
 * World-z of the existing shared waterfront street at x. Mirrors the control
 * points of the environment's waterfront ribbon (see `terrain.ts`) so the cars
 * read as driving on the same road the player already knows.
 */
function waterfrontRoadZ(x: number): number {
  return x <= 22 ? 7.2 - (x - 6) / 32 : Math.max(6.3, 6.7 - (x - 22) / 55);
}

/** One-way quayside circuit: east along the seaward lane, back along the inland one. */
const WATERFRONT_LOOP: LoopPath = (() => {
  const points: Point2[] = [];
  for (let x = 12; x <= 40; x += 4) {
    points.push({ x, z: waterfrontRoadZ(x) + ROAD_LANE_OFFSET });
  }
  points.push(
    { x: 43.4, z: 7.7 },
    { x: 45.4, z: 7.1 },
    { x: 45.6, z: 5.7 },
    { x: 43.8, z: 4.9 },
    { x: 41.5, z: 4.9 },
  );
  for (let x = 40; x >= 12; x -= 4) {
    points.push({ x, z: waterfrontRoadZ(x) - ROAD_LANE_OFFSET });
  }
  points.push(
    { x: 10.0, z: 5.7 },
    { x: 9.4, z: 6.8 },
    { x: 9.9, z: 7.9 },
    { x: 10.6, z: 8.4 },
  );
  return createLoopPath(points);
})();

/** West promenade stroll: out along the quay edge and back behind the bollards. */
const WEST_PROMENADE_PATH = createLoopPath([
  { x: -41.0, z: 8.5 },
  { x: -30.0, z: 8.6 },
  { x: -18.0, z: 8.3 },
  { x: -6.0, z: 7.8 },
  { x: 2.0, z: 7.3 },
  { x: 4.8, z: 6.9 },
  { x: 3.6, z: 6.3 },
  { x: -6.0, z: 6.7 },
  { x: -18.0, z: 7.0 },
  { x: -30.0, z: 7.4 },
  { x: -40.0, z: 7.3 },
  { x: -42.6, z: 7.8 },
  { x: -43.0, z: 8.2 },
]);

/** East waterfront promenade, in front of the new street furniture. */
const EAST_PROMENADE_PATH = createLoopPath([
  { x: 10.0, z: 9.4 },
  { x: 24.0, z: 9.5 },
  { x: 38.0, z: 9.1 },
  { x: 42.6, z: 8.6 },
  { x: 43.6, z: 8.15 },
  { x: 42.6, z: 7.72 },
  { x: 38.0, z: 7.62 },
  { x: 24.0, z: 7.82 },
  { x: 10.0, z: 8.2 },
  { x: 8.5, z: 8.7 },
  { x: 8.5, z: 9.1 },
]);

/** Small circuit around the market-square compass inlay, clear of the lift pad. */
const MARKET_SQUARE_PATH = circlePath(-6.2, -16.8, 1.5, 12);

/** Small circuit on the upper terrace, clear of the lift pad and post office. */
const TERRACE_PATH = circlePath(20.5, -33.8, 1.6, 12);

// ---------------------------------------------------------------------------
// Low-poly people
// ---------------------------------------------------------------------------

interface PersonStyle {
  readonly coat: number;
  readonly trousers: number;
  readonly skin: number;
  readonly hat: number | null;
  readonly scarf: number | null;
  readonly scale: number;
}

interface PersonModel {
  readonly root: THREE.Group;
  readonly body: THREE.Group;
  readonly head: THREE.Group;
  readonly legLeft: THREE.Group;
  readonly legRight: THREE.Group;
  readonly armLeft: THREE.Group;
  readonly armRight: THREE.Group;
}

const WALKER_STYLES: readonly PersonStyle[] = [
  { coat: 0xb9553e, trousers: 0x3d4552, skin: 0xd7a072, hat: 0x2f3e4f, scarf: null, scale: 1.0 },
  { coat: 0x3f6d8a, trousers: 0x5b4a3c, skin: 0xb97e52, hat: null, scarf: 0xe0c89a, scale: 0.96 },
  { coat: 0x7d8f5a, trousers: 0x363b41, skin: 0xe3b68a, hat: 0x6b4a2f, scarf: null, scale: 1.04 },
  { coat: 0xd2a24c, trousers: 0x3a4149, skin: 0x9a633f, hat: null, scarf: 0x5f8a8a, scale: 0.98 },
  { coat: 0x7b5f8a, trousers: 0x4a4038, skin: 0xd7a072, hat: 0x8a3f32, scarf: null, scale: 1.01 },
  { coat: 0x477a76, trousers: 0x2f3e4f, skin: 0xc08a5e, hat: null, scarf: 0xd9c49a, scale: 0.94 },
  { coat: 0xa85f77, trousers: 0x3d4552, skin: 0xe3b68a, hat: 0xd8c290, scarf: null, scale: 1.02 },
  { coat: 0x5b6e8c, trousers: 0x5b4a3c, skin: 0x8a5a3b, hat: null, scarf: 0xa83f3f, scale: 0.97 },
  { coat: 0x9c6b45, trousers: 0x363b41, skin: 0xd7a072, hat: 0x47616b, scarf: null, scale: 1.03 },
];

function addAt<T extends THREE.Object3D>(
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

function buildPerson(
  factory: PrimitiveFactory,
  style: PersonStyle,
  waiting: boolean,
): PersonModel {
  const root = new THREE.Group();
  root.scale.setScalar(style.scale);

  const body = new THREE.Group();
  root.add(body);

  addAt(body, factory.box(0.66, 0.78, 0.4, style.coat, { roughness: 0.9 }), 0, 1.04, 0);
  if (style.scarf !== null) {
    addAt(body, factory.box(0.5, 0.12, 0.44, style.scarf, { roughness: 0.92 }), 0, 1.41, 0);
  }

  const head = new THREE.Group();
  head.position.y = 1.5;
  body.add(head);
  addAt(
    head,
    factory.sphere(0.19, 8, 6, style.skin, { roughness: 0.92, flatShading: true }),
    0,
    0.12,
    0,
  );
  // Flat painted eyes and cuffs retain their silhouette at street scale.
  for (const side of [-1,1]) {
    addAt(head,factory.box(.032,.054,.032,0x352827),side*.069,.13,.17);
  }
  if (style.hat !== null) {
    addAt(head, factory.box(0.34, 0.11, 0.36, style.hat, { roughness: 0.9 }), 0, 0.28, 0);
    addAt(head, factory.box(0.3, 0.035, 0.14, style.hat, { roughness: 0.9 }), 0, 0.22, 0.24);
  } else {
    addAt(head, factory.box(0.34, 0.1, 0.36, 0x40302a, { roughness: 0.95 }), 0, 0.28, -0.01);
  }

  const makeArm = (side: number): THREE.Group => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.4, 1.36, 0);
    addAt(arm, factory.box(0.15, 0.54, 0.18, style.coat, { roughness: 0.9 }), 0, -0.27, 0);
    addAt(arm,factory.box(.145,.13,.15,style.skin),0,-.58,0);
    body.add(arm);
    return arm;
  };

  const makeLeg = (side: number): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.15, 0.74, 0);
    addAt(leg, factory.box(0.2, 0.62, 0.24, style.trousers, { roughness: 0.93 }), 0, -0.31, 0);
    addAt(leg, factory.box(0.21, 0.12, 0.31, 0x2f3336, { roughness: 0.86 }), 0, -0.68, 0.04);
    body.add(leg);
    return leg;
  };

  const armLeft = makeArm(-1);
  const armRight = makeArm(1);
  const legLeft = makeLeg(-1);
  const legRight = makeLeg(1);

  if (waiting) {
    // Clasped hands and a small parcel read as "waiting for a delivery" even
    // from the angled overhead camera.
    armLeft.rotation.x = -0.95;
    armRight.rotation.x = -0.95;
    armLeft.rotation.z = 0.3;
    armRight.rotation.z = -0.3;
    addAt(body, factory.box(0.4, 0.28, 0.28, 0xc1884f, { roughness: 0.92 }), 0, 0.98, 0.4);
    addAt(body, factory.box(0.42, 0.05, 0.3, 0xe8cb96, { roughness: 0.9 }), 0, 0.98, 0.4);
  }

  return { root, body, head, legLeft, legRight, armLeft, armRight };
}

// ---------------------------------------------------------------------------
// Low-poly cars
// ---------------------------------------------------------------------------

type CarKind = 'sedan' | 'van' | 'pickup';

interface CarModel {
  readonly root: THREE.Group;
  readonly body: THREE.Group;
  readonly wheels: readonly THREE.Group[];
  readonly wheelRadius: number;
}

function buildCar(factory: PrimitiveFactory, kind: CarKind, color: number): CarModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const paint = { roughness: 0.52, metalness: 0.14 };
  const glass = { roughness: 0.3, metalness: 0.22 };
  const trim = { roughness: 0.62, metalness: 0.2 };
  const headlightMaterial = factory.standard(0xffe6b0, {
    roughness: 0.4,
    emissive: 0xffcf7a,
    emissiveIntensity: 1.1,
  });
  const taillightMaterial = factory.standard(0xd8452f, {
    roughness: 0.45,
    emissive: 0xd8452f,
    emissiveIntensity: 0.9,
  });

  // Dimensions are chosen per body style below; the defaults only satisfy the
  // compiler's definite-assignment analysis.
  let wheelRadius = 0.35;
  let wheelbase = 0.98;
  let halfTrack = 0.72;

  if (kind === 'sedan') {
    wheelRadius = 0.33;
    wheelbase = 0.92;
    halfTrack = 0.7;
    addAt(body, factory.box(1.5, 0.42, 2.66, color, paint), 0, 0.6, 0);
    addAt(body, factory.box(1.32, 0.46, 1.28, 0x24323c, glass), 0, 1.0, -0.06);
    addAt(body, factory.box(1.38, 0.1, 1.34, color, paint), 0, 1.28, -0.06);
    for (const z of [1.34, -1.34]) {
      addAt(body, factory.box(1.56, 0.16, 0.18, 0x2f3334, trim), 0, 0.46, z);
    }
    for (const x of [-0.52, 0.52]) {
      addAt(body, factory.mesh(factory.boxGeometry(0.26, 0.12, 0.06), headlightMaterial), x, 0.64, 1.34);
      addAt(body, factory.mesh(factory.boxGeometry(0.22, 0.11, 0.06), taillightMaterial), x, 0.64, -1.34);
    }
  } else if (kind === 'van') {
    wheelRadius = 0.37;
    wheelbase = 1.02;
    halfTrack = 0.76;
    addAt(body, factory.box(1.72, 0.5, 3.1, color, paint), 0, 0.72, 0);
    addAt(body, factory.box(1.74, 1.16, 1.92, color, paint), 0, 1.46, -0.6);
    addAt(body, factory.box(1.74, 0.8, 1.0, color, paint), 0, 1.12, 1.02);
    addAt(body, factory.box(1.55, 0.5, 0.06, 0x24323c, glass), 0, 1.26, 1.53);
    addAt(body, factory.box(1.55, 0.42, 0.06, 0x24323c, glass), 0, 1.2, -1.57);
    for (const z of [1.56, -1.56]) {
      addAt(body, factory.box(1.78, 0.18, 0.18, 0x2f3334, trim), 0, 0.5, z);
    }
    for (const x of [-0.56, 0.56]) {
      addAt(body, factory.mesh(factory.boxGeometry(0.28, 0.13, 0.06), headlightMaterial), x, 0.78, 1.57);
      addAt(body, factory.mesh(factory.boxGeometry(0.22, 0.3, 0.06), taillightMaterial), x, 0.86, -1.57);
    }
  } else {
    wheelRadius = 0.35;
    wheelbase = 0.98;
    halfTrack = 0.72;
    addAt(body, factory.box(1.56, 0.4, 2.9, color, paint), 0, 0.62, 0);
    addAt(body, factory.box(1.44, 0.52, 0.95, 0x24323c, glass), 0, 1.02, 0.4);
    addAt(body, factory.box(1.5, 0.1, 1.02, color, paint), 0, 1.32, 0.4);
    addAt(body, factory.box(1.56, 0.1, 1.42, 0x6b5238, { roughness: 0.92 }), 0, 0.86, -1.0);
    addAt(body, factory.box(0.08, 0.4, 1.44, color, paint), -0.74, 1.08, -1.0);
    addAt(body, factory.box(0.08, 0.4, 1.44, color, paint), 0.74, 1.08, -1.0);
    addAt(body, factory.box(1.56, 0.4, 0.08, color, paint), 0, 1.08, -1.72);
    addAt(body, factory.box(0.6, 0.42, 0.52, 0xb07a44, { roughness: 0.92 }), -0.3, 1.16, -1.02);
    addAt(body, factory.box(0.46, 0.32, 0.44, 0x9fc9cf, { roughness: 0.9 }), 0.32, 1.1, -0.98);
    for (const z of [1.46, -1.46]) {
      addAt(body, factory.box(1.62, 0.16, 0.18, 0x2f3334, trim), 0, 0.5, z);
    }
    for (const x of [-0.5, 0.5]) {
      addAt(body, factory.mesh(factory.boxGeometry(0.26, 0.12, 0.06), headlightMaterial), x, 0.66, 1.46);
      addAt(body, factory.mesh(factory.boxGeometry(0.2, 0.2, 0.06), taillightMaterial), x, 0.84, -1.72);
    }
  }

  const tyreMaterial = factory.standard(0x26292b, { roughness: 0.88 });
  const tyreGeometry = factory.cylinderGeometry(wheelRadius, wheelRadius, 0.22, 10);
  const wheels: THREE.Group[] = [];
  for (const [x, z] of [
    [-halfTrack, wheelbase],
    [halfTrack, wheelbase],
    [-halfTrack, -wheelbase],
    [halfTrack, -wheelbase],
  ] as const) {
    const wheel = new THREE.Group();
    wheel.position.set(x, wheelRadius, z);
    const tyre = new THREE.Mesh(tyreGeometry, tyreMaterial);
    tyre.rotation.z = Math.PI / 2;
    tyre.castShadow = true;
    tyre.receiveShadow = false;
    wheel.add(tyre);
    root.add(wheel);
    wheels.push(wheel);
  }

  return { root, body, wheels, wheelRadius };
}

interface Walker {
  readonly model: PersonModel;
  readonly path: LoopPath;
  readonly speed: number;
  readonly offset: number;
  readonly stride: number;
  readonly phase: number;
}

interface TrafficCar extends CarModel {
  elapsed: number;
  readonly path: LoopPath;
  readonly speed: number;
  readonly offset: number;
  readonly phase: number;
}

function buildWalkers(factory: PrimitiveFactory, parent: THREE.Group): Walker[] {
  const walkers: Walker[] = [];
  const routes: readonly { path: LoopPath; speed: number; count: number }[] = [
    { path: WEST_PROMENADE_PATH, speed: 1.05, count: 3 },
    { path: EAST_PROMENADE_PATH, speed: 1.25, count: 3 },
    { path: MARKET_SQUARE_PATH, speed: 0.7, count: 2 },
    { path: TERRACE_PATH, speed: 0.85, count: 1 },
  ];
  let styleIndex = 0;
  for (const route of routes) {
    for (let index = 0; index < route.count; index += 1) {
      const style = WALKER_STYLES[styleIndex % WALKER_STYLES.length]!;
      const model = buildPerson(factory, style, false);
      model.root.name = 'life-walker';
      parent.add(model.root);
      walkers.push({
        model,
        path: route.path,
        speed: route.speed,
        offset: (index * route.path.length) / route.count,
        stride: 0.7 * style.scale,
        phase: styleIndex * 1.27,
      });
      styleIndex += 1;
    }
  }
  return walkers;
}

function updateWalker(walker: Walker, time: number, scratch: PoseScratch): void {
  const distance = walker.offset + time * walker.speed;
  const pose = samplePose(walker.path, distance, WALKER_LOOKAHEAD, scratch);
  const ground = groundAt(pose.x, pose.z);
  const { model } = walker;

  model.root.position.set(pose.x, ground + WALKER_GROUND_LIFT, pose.z);
  model.root.rotation.y = pose.headingRad;

  const swingPhase = ((distance / walker.stride) * TAU + walker.phase) % TAU;
  const swing = Math.sin(swingPhase);
  model.legLeft.rotation.x = swing * 0.56;
  model.legRight.rotation.x = -swing * 0.56;
  model.armLeft.rotation.x = -swing * 0.42;
  model.armRight.rotation.x = swing * 0.42;
  model.body.position.y = Math.abs(Math.cos(swingPhase)) * 0.035;
  model.body.rotation.x = 0.035;
  model.body.rotation.z = Math.sin(swingPhase) * 0.025;
  model.head.rotation.y = Math.sin(time * 0.5 + walker.phase) * 0.16;
  model.head.rotation.x = Math.sin(time * 0.7 + walker.phase * 2) * 0.05;
}

function buildTraffic(factory: PrimitiveFactory, parent: THREE.Group): TrafficCar[] {
  const traffic: TrafficCar[] = [];
  const moving: readonly { kind: CarKind; color: number }[] = [
    { kind: 'van', color: 0x3f7f86 },
    { kind: 'sedan', color: 0xb05a3d },
    { kind: 'pickup', color: 0xd2a24c },
  ];
  for (let index = 0; index < moving.length; index += 1) {
    const spec = moving[index]!;
    const model = buildCar(factory, spec.kind, spec.color);
    model.root.name = 'life-traffic-car';
    parent.add(model.root);
    traffic.push({
      ...model,
      path: WATERFRONT_LOOP,
      speed: 4.6, elapsed: 0,
      offset: (index * WATERFRONT_LOOP.length) / moving.length,
      phase: index * 1.7,
    });
  }

  // Parked cars on the inland verge of the east waterfront street. They share
  // the road's slope so the row reads as a proper parking bay.
  const parkedXs = [19, 25.5, 36.5];
  const parkedKinds: readonly CarKind[] = ['sedan', 'van', 'sedan'];
  const parkedColors = [0xd8c290, 0x5b6e8c, 0x7d8f5a];
  for (let index = 0; index < parkedXs.length; index += 1) {
    const x = parkedXs[index]!;
    const z = waterfrontRoadZ(x) - PARKED_INSET;
    const model = buildCar(factory, parkedKinds[index]!, parkedColors[index]!);
    model.root.name = 'life-parked-car';
    const slope = waterfrontRoadZ(x + 0.6) - waterfrontRoadZ(x - 0.6);
    model.root.position.set(x, groundAt(x, z) + PARKED_GROUND_LIFT, z);
    model.root.rotation.y = Math.atan2(1, slope) + (index - 1) * 0.02;
    for (const wheel of model.wheels) wheel.rotation.x = 0.4 + index * 1.3;
    parent.add(model.root);
  }
  return traffic;
}

function updateTrafficCar(car: TrafficCar, time: number, scratch: PoseScratch): void {
  const distance = car.offset + time * car.speed;
  const pose = samplePose(car.path, distance, CAR_LOOKAHEAD, scratch);
  const ground = groundAt(pose.x, pose.z);
  car.root.position.set(pose.x, ground + CAR_GROUND_LIFT, pose.z);
  car.root.rotation.y = pose.headingRad;
  car.body.position.y = Math.sin(time * 9 + car.phase) * 0.012;
  car.body.rotation.z = Math.sin(time * 6 + car.phase) * 0.008;
  const wheelAngle = (distance / car.wheelRadius) % TAU;
  for (const wheel of car.wheels) wheel.rotation.x = wheelAngle;
}

// ---------------------------------------------------------------------------
// Street furniture
// ---------------------------------------------------------------------------

interface StreetLamp {
  readonly light: THREE.PointLight | null;
  readonly baseIntensity: number;
  readonly phase: number;
}

function addLamp(
  factory: PrimitiveFactory,
  parent: THREE.Group,
  x: number,
  z: number,
  phase: number,
  lit: boolean,
): StreetLamp {
  const ground = groundAt(x, z);
  const group = new THREE.Group();
  group.position.set(x, ground, z);
  // The arm is authored along +X; rotating a quarter turn points it at the road.
  group.rotation.y = Math.PI / 2;
  parent.add(group);

  const iron = { roughness: 0.6, metalness: 0.25 };
  addAt(group, factory.cylinder(0.2, 0.26, 0.16, 8, 0x39424a, iron), 0, 0.08, 0);
  addAt(group, factory.cylinder(0.075, 0.11, 3.3, 6, 0x39424a, iron), 0, 1.73, 0);
  addAt(group, factory.box(0.8, 0.07, 0.07, 0x39424a, iron), 0.36, 3.32, 0);
  addAt(group, factory.box(0.08, 0.16, 0.08, 0x39424a, iron), 0.72, 3.2, 0);
  addAt(
    group,
    factory.box(0.27, 0.4, 0.27, 0xffe0a0, {
      roughness: 0.4,
      emissive: 0xffb85c,
      emissiveIntensity: 1.5,
    }),
    0.72,
    2.96,
    0,
  );
  const cap = factory.cone(0.23, 0.16, 6, 0x39424a, iron);
  addAt(group, cap, 0.72, 3.2, 0);

  let light: THREE.PointLight | null = null;
  if (lit) {
    light = new THREE.PointLight(0xffc985, 3.2, 9, 1.9);
    light.position.set(0.72, 2.84, 0);
    light.castShadow = false;
    group.add(light);
  }
  return { light, baseIntensity: 3.2, phase };
}

function addBench(
  factory: PrimitiveFactory,
  parent: THREE.Group,
  x: number,
  z: number,
  heading: number,
): void {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  group.rotation.y = heading;
  parent.add(group);

  const timber = 0x8a6a45;
  const iron = { roughness: 0.58, metalness: 0.3 };
  addAt(group, factory.box(0.14, 0.5, 0.48, 0x39424a, iron), -0.72, 0.25, 0);
  addAt(group, factory.box(0.14, 0.5, 0.48, 0x39424a, iron), 0.72, 0.25, 0);
  for (const offset of [-0.18, 0, 0.18]) {
    addAt(group, factory.box(1.75, 0.065, 0.16, timber, { roughness: 0.9 }), 0, 0.53, offset);
  }
  for (const side of [-0.72, 0.72]) {
    addAt(group, factory.box(0.1, 0.72, 0.1, 0x39424a, iron), side, 0.84, -0.3);
  }
  for (let slat = 0; slat < 3; slat += 1) {
    addAt(
      group,
      factory.box(1.75, 0.12, 0.07, timber, { roughness: 0.9 }),
      0,
      0.72 + slat * 0.18,
      -0.3 - slat * 0.03,
    );
  }
}

function addBin(factory: PrimitiveFactory, parent: THREE.Group, x: number, z: number): void {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  parent.add(group);
  addAt(
    group,
    factory.cylinder(0.26, 0.21, 0.72, 9, 0x3f5c4a, { roughness: 0.8, metalness: 0.15 }),
    0,
    0.36,
    0,
  );
  addAt(
    group,
    factory.cylinder(0.28, 0.28, 0.07, 9, 0x2f3334, { roughness: 0.55, metalness: 0.35 }),
    0,
    0.75,
    0,
  );
  addAt(
    group,
    factory.cylinder(0.2, 0.26, 0.09, 9, 0x2f3334, { roughness: 0.55, metalness: 0.35 }),
    0,
    0.81,
    0,
  );
}

function addPlanter(factory: PrimitiveFactory, parent: THREE.Group, x: number, z: number): void {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  parent.add(group);
  addAt(group, factory.box(1.15, 0.42, 0.5, 0x9d9587, { roughness: 0.95 }), 0, 0.21, 0);
  addAt(group, factory.box(1.0, 0.06, 0.38, 0x4a3a2c, { roughness: 0.98 }), 0, 0.44, 0);
  const shrubColors = [0x5e7a48, 0x6f8f5a, 0x4f6b41];
  for (let index = 0; index < 3; index += 1) {
    const shrub = factory.icosahedron(0.24, shrubColors[index]!, {
      roughness: 0.95,
      flatShading: true,
    });
    shrub.position.set(-0.34 + index * 0.34, 0.6, 0.02);
    shrub.scale.set(1, 0.85 + index * 0.05, 1);
    shrub.rotation.y = index * 1.1;
    group.add(shrub);
  }
}

function addNoticeBoard(
  factory: PrimitiveFactory,
  parent: THREE.Group,
  x: number,
  z: number,
  heading: number,
): void {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  group.rotation.y = heading;
  parent.add(group);

  const timber = 0x5e4a35;
  for (const side of [-0.75, 0.75]) {
    addAt(group, factory.cylinder(0.06, 0.08, 2.1, 6, timber, { roughness: 0.9 }), side, 1.05, 0);
  }
  addAt(group, factory.box(1.8, 0.95, 0.08, timber, { roughness: 0.9 }), 0, 1.6, 0);
  addAt(group, factory.box(1.66, 0.8, 0.04, 0xd9c49a, { roughness: 0.92 }), 0, 1.6, 0.06);
  addAt(
    group,
    factory.box(1.95, 0.09, 0.32, timber, { roughness: 0.9 }),
    0,
    2.14,
    0.06,
  ).rotation.x = -0.22;

  const notices = [0xe8cb96, 0xbfd8d0, 0xe3b68a, 0xd8c7a2];
  for (let index = 0; index < notices.length; index += 1) {
    const paper = factory.box(0.3, 0.34, 0.02, notices[index]!, { roughness: 0.95 });
    paper.position.set(-0.54 + index * 0.36, 1.59 + (index % 2) * 0.12, 0.09);
    paper.rotation.z = (index - 1.5) * 0.04;
    group.add(paper);
  }
}

function addSignpost(
  factory: PrimitiveFactory,
  parent: THREE.Group,
  x: number,
  z: number,
  heading: number,
): void {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  group.rotation.y = heading;
  parent.add(group);
  addAt(
    group,
    factory.cylinder(0.07, 0.09, 2.35, 6, 0x6b4a2f, { roughness: 0.9 }),
    0,
    1.17,
    0,
  );
  const blades: readonly { y: number; color: number; direction: number }[] = [
    { y: 1.95, color: 0x6fb6e8, direction: 1 },
    { y: 1.7, color: 0xffb14d, direction: -1 },
  ];
  for (const blade of blades) {
    addAt(
      group,
      factory.box(1.0, 0.22, 0.06, 0xd9c49a, { roughness: 0.9 }),
      blade.direction * 0.55,
      blade.y,
      0,
    );
    addAt(
      group,
      factory.box(0.16, 0.22, 0.06, blade.color, { roughness: 0.75 }),
      blade.direction * 1.1,
      blade.y,
      0,
    );
  }
}

function addStreetCrates(factory: PrimitiveFactory, parent: THREE.Group, x: number, z: number): void {
  const group = new THREE.Group();
  group.position.set(x, groundAt(x, z), z);
  group.rotation.y = 0.25;
  parent.add(group);
  const crate = factory.box(0.64, 0.52, 0.58, 0xb07a44, { roughness: 0.92 });
  addAt(group, crate, 0, 0.26, 0);
  addAt(group, factory.box(0.67, 0.06, 0.61, 0x7a5230, { roughness: 0.9 }), 0, 0.22, 0);
  const upper = factory.box(0.52, 0.42, 0.48, 0x9fc9cf, { roughness: 0.88 });
  addAt(group, upper, 0.08, 0.73, 0.05);
  upper.rotation.y = 0.2;
  addAt(group, factory.cylinder(0.31, 0.34, 0.68, 9, 0x7a5433, { roughness: 0.92 }), 0.85, 0.34, 0.22);
  addAt(group, factory.cylinder(0.33, 0.33, 0.06, 9, 0x5c3c24, { roughness: 0.9 }), 0.85, 0.7, 0.22);
}

function addParkingBayLines(factory: PrimitiveFactory, parent: THREE.Group): void {
  for (const x of [21.5, 29.5, 37.5]) {
    const z = waterfrontRoadZ(x) - PARKED_INSET;
    const slope = waterfrontRoadZ(x + 0.6) - waterfrontRoadZ(x - 0.6);
    const stripe = factory.box(0.08, 0.012, 1.9, 0xd9d2bd, { roughness: 0.95 });
    stripe.position.set(x, groundAt(x, z) + 0.012, z);
    stripe.rotation.y = Math.atan2(-slope, 1.2);
    stripe.castShadow = false;
    parent.add(stripe);
  }
}

function buildStreetFurniture(factory: PrimitiveFactory, parent: THREE.Group): StreetLamp[] {
  const lamps: StreetLamp[] = [];
  const lampXs = [16.5, 27, 37];
  for (let index = 0; index < lampXs.length; index += 1) {
    const x = lampXs[index]!;
    const z = waterfrontRoadZ(x) + 3.72;
    // Two lit lamps keep the point-light count low; the third is a silhouette.
    lamps.push(addLamp(factory, parent, x, z, index * 1.9, index !== 2));
  }

  // Seaward promenade: benches and planters face the water, bins sit at the ends.
  addBench(factory, parent, 20.5, 10.15, 0);
  addBench(factory, parent, 32.5, 10.15, 0);
  addBench(factory, parent, -24, 9.7, 0);
  addBin(factory, parent, 24.5, 10.35);
  addBin(factory, parent, 39.4, 10.15);
  addBin(factory, parent, -12.5, 9.55);
  addPlanter(factory, parent, 18.2, 10.3);
  addPlanter(factory, parent, 30.0, 10.3);
  addNoticeBoard(factory, parent, 35.5, 10.05, Math.PI);
  addSignpost(factory, parent, 18.8, 10.8, -0.4);
  addStreetCrates(factory, parent, 20.5, -.6);
  addParkingBayLines(factory, parent);
  return lamps;
}

// ---------------------------------------------------------------------------
// NPCs waiting at the six delivery doors
// ---------------------------------------------------------------------------

interface Waiter {
  readonly model: PersonModel;
  readonly phase: number;
}

function addSuitcase(factory: PrimitiveFactory, parent: THREE.Object3D): void {
  addAt(parent, factory.box(0.34, 0.42, 0.2, 0x6b4a2f, { roughness: 0.88 }), 0.55, 0.21, -0.02);
  addAt(parent, factory.box(0.16, 0.05, 0.05, 0x3a2a1e, { roughness: 0.9 }), 0.55, 0.44, -0.02);
}

function buildWaiters(factory: PrimitiveFactory, parent: THREE.Group): Waiter[] {
  const waiters: Waiter[] = [];
  for (let index = 0; index < STORES.length; index += 1) {
    const store = STORES[index]!;
    const door = deliveryDoor(store.id);
    const anchor = requireChapterAnchor(store.id).position;

    // Face each customer at the door, then step two metres along the shopfront.
    const outwardX = door.x - anchor.x;
    const outwardZ = door.z - anchor.z;
    const outwardLength = Math.hypot(outwardX, outwardZ) || 1;
    const sideX = outwardZ / outwardLength;
    const sideZ = -outwardX / outwardLength;
    const direction = index % 2 === 0 ? 1 : -1;
    const x = door.x + sideX * DOOR_SIDEWAYS_OFFSET * direction;
    const z = door.z + sideZ * DOOR_SIDEWAYS_OFFSET * direction;

    const style = WALKER_STYLES[(index + 4) % WALKER_STYLES.length]!;
    const model = buildPerson(factory, style, true);
    model.root.name = `life-waiter:${store.id}`;
    // The fish market stands on a raised timber shelf, like its parcel apron.
    const groundLift = store.id === 'fish-market' ? 0.3 : 0.01;
    model.root.position.set(x, groundAt(x, z) + groundLift, z);
    model.root.rotation.y = Math.atan2(door.x - x, door.z - z);
    if (index % 3 === 0) addSuitcase(factory, model.root);
    parent.add(model.root);
    waiters.push({ model, phase: index * 1.7 + 0.6 });
  }
  return waiters;
}

function updateWaiter(waiter: Waiter, time: number): void {
  const { model } = waiter;
  const tick = time + waiter.phase;
  model.body.position.y = Math.sin(tick * 1.35) * 0.01;
  model.body.rotation.x = 0.015;
  model.body.rotation.z = Math.sin(tick * 0.75) * 0.018;
  // Impatient-looking head turns and a soft foot tap sell the wait.
  model.head.rotation.y = Math.sin(tick * 0.33) * 0.36 + Math.sin(tick * 0.12) * 0.14;
  model.head.rotation.x = Math.sin(tick * 0.51) * 0.05;
  model.armLeft.rotation.x = -0.95 + Math.sin(tick * 1.05) * 0.04;
  model.armRight.rotation.x = -0.95 + Math.sin(tick * 1.05 + 0.8) * 0.04;
  model.legRight.rotation.x = Math.max(0, Math.sin(tick * 2.5)) * 0.07;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Builds the ambient-life layer and returns its frame function. The returned
 * updater only needs the absolute scene time; it allocates nothing and never
 * reads simulation state.
 */
export function buildLife(
  scene: THREE.Scene,
  factory: PrimitiveFactory,
  bag?: DisposableBag,
): (timeSeconds: number, vehicle?: Point2, camera?: THREE.Vector3) => void {
  const root = new THREE.Group();
  root.name = 'chapter-life';
  scene.add(root);

  const walkerParent = new THREE.Group();
  walkerParent.name = 'life-walkers';
  root.add(walkerParent);

  const trafficParent = new THREE.Group();
  trafficParent.name = 'life-traffic';
  root.add(trafficParent);

  const furnitureParent = new THREE.Group();
  furnitureParent.name = 'life-street-furniture';
  root.add(furnitureParent);

  const waitingParent = new THREE.Group();
  waitingParent.name = 'life-door-waiters';
  root.add(waitingParent);

  const walkers = buildWalkers(factory, walkerParent);
  const traffic = buildTraffic(factory, trafficParent);
  // Decorative cars have no physics. Fade only the ones covering the player.
  // Clone their paint once so shared street and player materials stay opaque.
  const cars = trafficParent.children.map(root => {
    const parts: {mesh:THREE.Mesh; solid:THREE.Material; ghost:THREE.Material}[] = [];
    if (bag) root.traverse(mesh => {
      if (!(mesh instanceof THREE.Mesh) || Array.isArray(mesh.material)) return;
      const ghost = bag.add(mesh.material.clone());
      ghost.transparent = true;
      ghost.depthWrite = false;
      parts.push({mesh, solid:mesh.material, ghost});
    });
    return {root,parts};
  });
  const lamps = buildStreetFurniture(factory, furnitureParent);
  const waiters = buildWaiters(factory, waitingParent);

  const scratch: PoseScratch = {
    here: { x: 0, z: 0, headingRad: 0 },
    behind: { x: 0, z: 0 },
    ahead: { x: 0, z: 0 },
  };

  let lastTrafficTime = 0;
  return (timeSeconds: number, vehicle?:Point2, camera?:THREE.Vector3): void => {
    const time = Number.isFinite(timeSeconds) ? timeSeconds : 0;
    for (const walker of walkers) updateWalker(walker, time, scratch);
    const dt = THREE.MathUtils.clamp(time - lastTrafficTime, 0, .15);
    lastTrafficTime = time;
    for (const car of traffic) {
      let pace = 1;
      if (vehicle) {
        const dx = vehicle.x - car.root.position.x, dz = vehicle.z - car.root.position.z;
        const sx = Math.sin(car.root.rotation.y), sz = Math.cos(car.root.rotation.y);
        const ahead = sx*dx + sz*dz;
        if (ahead > 0 && Math.abs(sz*dx - sx*dz) < 1.9)
          pace = THREE.MathUtils.smoothstep(ahead, 4.8, 9);
      }
      car.elapsed += dt * pace;
      updateTrafficCar(car, car.elapsed, scratch);
    }
    for (const car of cars) {
      let opacity = 1;
      if (vehicle && camera) {
        const p = car.root.position;
        const dx = camera.x - vehicle.x, dz = camera.z - vehicle.z;
        const px = p.x - vehicle.x, pz = p.z - vehicle.z;
        const t = THREE.MathUtils.clamp((px*dx+pz*dz) / Math.max(.01,dx*dx+dz*dz), 0, 1);
        const distance = Math.hypot(px-t*dx,pz-t*dz, Math.max(0,t*(camera.y-.2)-2));
        opacity = THREE.MathUtils.smoothstep(distance,2.4,4.6);
      }
      car.root.visible = opacity > .01;
      for (const {mesh,solid,ghost} of car.parts) {
        mesh.material = opacity === 1 ? solid : ghost;
        ghost.opacity = opacity;
      }
    }
    for (const waiter of waiters) updateWaiter(waiter, time);
    for (const lamp of lamps) {
      if (lamp.light === null) continue;
      const flicker =
        0.9 +
        Math.sin(time * 2.2 + lamp.phase) * 0.05 +
        Math.sin(time * 5.4 + lamp.phase * 2.3) * 0.03;
      lamp.light.intensity = lamp.baseIntensity * flicker;
    }
  };
}
