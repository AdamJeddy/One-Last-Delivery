/**
 * Garage fleet presentation: the seven equipment tiers parked in a row in front
 * of the garage, plus the hired couriers that shuttle between the depot and the
 * town on bicycles.
 *
 * The garage forecourt is the strip `x = -29..-12` just downhill of the
 * `z = -9` garage frontage. Each gear owns one bay and every model is authored
 * with the shared +Z-forward convention, so the whole row faces the camera
 * (`rotation.y = 0`). All heights come from `terrainHeight`, which means the
 * row follows the hillside and also reacts to any garage/terrace flattening the
 * integration layer installs before calling `buildFleet`.
 *
 * The selected gear's vehicle is pulled forward out of its bay and parked in
 * the ready position; the rest stay in the bays as the visible upgrade line-up.
 * A gear can also be dispatched out of the garage: when the update callback is
 * handed a parked destination, that model leaves its bay and sits on the ground
 * at the destination, with its parcel load shown once it carries boxes.
 * When employees are hired (`employees > 0`) an equal number of courier bikes
 * appear on a closed depot -> market-square -> depot loop. Everything is built
 * from `PrimitiveFactory` primitives so all geometries and materials land in
 * the scene's `DisposableBag`.
 *
 * Call order: install chapter terrain terraces first, then `buildFleet`, then
 * drive the returned callback from the render loop with elapsed seconds and the
 * simulation's gear index / employee count.
 */

import * as THREE from 'three';
import { CHAPTER_ANCHORS, CHAPTER_ROAD_BENDS } from '../shared/first-lift';
import type { MeshFlags, PrimitiveFactory, StandardMaterialOptions } from './primitives';
import { terrainHeight } from './terrain';
import { damp, shortestAngle, TAU } from './utils';
import { buildCargoBikeModel } from './vehicle-models';

/**
 * A gear-driven vehicle dispatched out of the garage onto the map. `yaw` is a
 * world heading: 0 faces north (-Z) and PI / 2 faces east (+X). `count` is the
 * parcel load; the vehicle's cargo boxes are shown while it is above zero.
 */
export interface FleetParked {
  readonly riding?: boolean;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly count: number;
  /** Gear index (0..6) taken out of its bay and parked at this destination. */
  readonly gear: number;
}

export type FleetUpdate = (
  timeSeconds: number,
  gear: number,
  employees: number,
  parked?: FleetParked,
  path?: readonly Point2[], progress?: number,
) => void;

type PartOptions = StandardMaterialOptions & MeshFlags;
type Point3 = readonly [number, number, number];

interface Point2 {
  readonly x: number;
  readonly z: number;
}

interface WheelSpin {
  readonly group: THREE.Group;
  readonly radius: number;
}

/** The parcel stack a gear carries while it is dispatched out on a job. */
interface CargoLoad {
  readonly group: THREE.Group;
}

interface FleetVehicle {
  readonly group: THREE.Group;
  readonly wheels: readonly WheelSpin[];
  /** Metres per wheel radian for the parking roll animation. */
  readonly wheelRadius: number;
  /** Standing couriers stay upright; wheeled vehicles pitch with the hill. */
  readonly tilts: boolean;
}

interface CourierBike extends FleetVehicle {
  readonly torso: THREE.Group;
  readonly legLeft: THREE.Group;
  readonly legRight: THREE.Group;
}

interface LoopPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

interface CourierLoop {
  readonly points: readonly LoopPoint[];
  readonly length: number;
  readonly step: number;
}

interface LoopSample {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

const GEAR_COUNT = 7;
const MAX_EMPLOYEES = 5;

/** Garage frontage is authored at z = -9; the bays sit on the apron in front. */
const GARAGE_Z = -9;
const ROW_Z = GARAGE_Z + 3.2;
/** Bay centres spanning the authored garage frontage `x = -29..-12`. */
const BAY_X: readonly number[] = [-28.6, -26.27, -23.93, -21.6, -19.27, -16.93, -14.6];
/** Distance the selected vehicle is pulled out of its bay toward the camera. */
const READY_PULL = 1.4;
const PARK_DAMPING = 7;
const GROUND_SAMPLE = 0.9;
/** A frame gap this large (backgrounded tab, breakpoint) snaps rather than eases. */
const SNAP_GAP_SECONDS = 1;
/**
 * Keep the whole upgrade line-up parked in the bays. Flip to `false` to show
 * only the selected gear's vehicle (the other bays stay empty).
 */
const SHOW_FLEET_LINEUP = true;

const RIDE_SPEED = 4.4;
const RIDE_LIFT = 0.08;
const RIDE_TILT_SAMPLE = 0.7;
const LANE_OFFSET = 0.75;
const TURN_SAMPLES = 10;
const LOOP_SAMPLE_STEP = 0.45;

const TIRE = 0x26292b;
const DARK_METAL = 0x3a4044;
const STEEL = 0x8a9299;
const GLASS = 0x36535d;
const HEADLAMP = 0xffe6b0;
const TAIL_LAMP = 0xd8452f;
const PARCEL = 0xe8d3a3;
const TWINE = 0xa8743e;
const TIMBER = 0x8a6136;

/** Local deck position of each gear's cargo load (models are +Z-forward). */
const CARGO_ANCHORS: readonly Point3[] = [
  [0, 1.6, 0.62], // 0 hands courier: resting on the held parcel
  [0, 2.42, -0.4], // 1 pack courier: above the backpack roll
  [0, 1.6, -0.06], // 2 trolley: on the parcel stack
  [0, 2.02, -0.92], // 3 cargo bike: on the rear crate parcel
  [0, 1.67, -0.84], // 4 scooter: above the cargo box
  [0, 2.46, -0.7], // 5 van: roof rack
  [0, 3.17, -1.0], // 6 truck: cargo roof rack
];
const CARGO_SIZES: readonly number[] = [0.34, 0.34, 0.32, 0.28, 0.28, 0.44, 0.5];

const RIDER_VESTS: readonly number[] = [0xeab642, 0xe97f39, 0x35d8c8, 0x6fb6e8, 0xd8452f];

function place(parent: THREE.Object3D, mesh: THREE.Mesh, x: number, y: number, z: number): THREE.Mesh {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addBox(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  width: number,
  height: number,
  depth: number,
  color: number,
  x: number,
  y: number,
  z: number,
  options?: PartOptions,
): THREE.Mesh {
  return place(parent, factory.box(width, height, depth, color, options), x, y, z);
}

function addCylinder(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  radius: number,
  height: number,
  segments: number,
  color: number,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'y',
  options?: PartOptions,
): THREE.Mesh {
  const mesh = factory.cylinder(radius, radius, height, segments, color, options);
  if (axis === 'x') mesh.rotation.z = Math.PI / 2;
  else if (axis === 'z') mesh.rotation.x = Math.PI / 2;
  return place(parent, mesh, x, y, z);
}

/** Adds a box-shaped tube spanning two local points (frames, forks, struts). */
function addTube(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  from: Point3,
  to: Point3,
  thickness: number,
  material: THREE.Material,
): THREE.Mesh {
  const start = new THREE.Vector3(from[0], from[1], from[2]);
  const direction = new THREE.Vector3(to[0], to[1], to[2]).sub(start);
  const length = direction.length();
  direction.normalize();
  const mesh = new THREE.Mesh(factory.boxGeometry(thickness, thickness, length), material);
  mesh.position.copy(start).addScaledVector(direction, length / 2);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Wheel with its axle along local X, ready to be spun with `rotation.x`. */
function buildWheel(
  factory: PrimitiveFactory,
  radius: number,
  width: number,
  options: {
    readonly tire?: number;
    readonly hub?: number;
    readonly spokes?: number;
    readonly segments?: number;
  } = {},
): WheelSpin {
  const group = new THREE.Group();

  const tire = new THREE.Mesh(
    factory.cylinderGeometry(radius, radius, width, options.segments ?? 14),
    factory.standard(options.tire ?? TIRE, { roughness: 0.92 }),
  );
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  tire.receiveShadow = true;
  group.add(tire);

  const rim = new THREE.Mesh(
    factory.cylinderGeometry(radius * 0.63, radius * 0.63, width + 0.02, 12),
    factory.standard(options.hub ?? 0xbfae8c, { roughness: 0.5, metalness: 0.35 }),
  );
  rim.rotation.z = Math.PI / 2;
  rim.castShadow = true;
  group.add(rim);

  const hub = new THREE.Mesh(
    factory.cylinderGeometry(radius * 0.3, radius * 0.3, width + 0.06, 8),
    factory.standard(DARK_METAL, { roughness: 0.45, metalness: 0.5 }),
  );
  hub.rotation.z = Math.PI / 2;
  hub.castShadow = true;
  group.add(hub);

  const spokeCount = options.spokes ?? 0;
  if (spokeCount > 0) {
    const geometry = factory.boxGeometry(width * 0.38, radius * 1.5, 0.035);
    const material = factory.standard(0xc9c3b4, { roughness: 0.6, metalness: 0.3 });
    for (let index = 0; index < spokeCount; index += 1) {
      const spoke = new THREE.Mesh(geometry, material);
      spoke.rotation.x = (index * Math.PI) / spokeCount;
      group.add(spoke);
    }
  }

  return { group, radius };
}

/**
 * Builds the strapped parcel stack a gear carries while parked on a delivery.
 * Every gear gets its own so the stack sits on the right deck, and the update
 * callback reveals only the dispatched vehicle's load.
 */
function buildCargoLoad(factory: PrimitiveFactory, gear: number): CargoLoad {
  const group = new THREE.Group();
  group.name = `fleet-cargo-${gear}`;
  group.visible = false;
  group.position.set(...CARGO_ANCHORS[gear]!);

  const size = CARGO_SIZES[gear]!;
  addBox(group, factory, size, size * 0.78, size * 0.86, PARCEL, -size * 0.5, 0, 0);
  addBox(group, factory, size, size * 0.78, size * 0.86, 0xd9c49a, size * 0.5, 0, 0);
  addBox(group, factory, size * 0.82, size * 0.7, size * 0.74, PARCEL, 0, size * 0.78, 0);
  for (const strap of [-1, 0, 1]) {
    addBox(group, factory, size * 2.06, 0.035, 0.05, TWINE, 0, size * 0.39, strap * size * 0.27, {
      castShadow: false,
      receiveShadow: false,
    });
  }

  return { group };
}

/**
 * Keeps the shadow pass affordable: hundreds of small details (handles, spokes,
 * mirrors, trim) stop casting shadows while the body-sized panels still do.
 * Geometry is factory-cached and shared between models, so each unique geometry
 * is measured once.
 */
function trimShadowCasters(groups: readonly THREE.Object3D[]): void {
  const radii = new Map<THREE.BufferGeometry, number>();
  for (const group of groups) {
    group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      let radius = radii.get(mesh.geometry);
      if (radius === undefined) {
        mesh.geometry.computeBoundingSphere();
        radius = mesh.geometry.boundingSphere?.radius ?? 0;
        radii.set(mesh.geometry, radius);
      }
      if (radius < 0.24) mesh.castShadow = false;
    });
  }
}

/** Legs, boots, belt, coat, head and cap shared by the two walking gears. */
function buildCourierBase(
  factory: PrimitiveFactory,
  coat: number,
  cap: number,
  trousers: number,
): THREE.Group {
  const body = new THREE.Group();
  const skin = 0xc98d63;
  const boots = 0x28313b;
  const accent = 0x2c3a46;
  const hiVis = 0xf0d27a;

  for (const side of [-1, 1]) {
    addBox(body, factory, 0.29, 0.2, 0.44, boots, side * 0.21, 0.1, 0.07);
    addBox(body, factory, 0.26, 0.8, 0.32, trousers, side * 0.2, 0.56, 0);
    addBox(body, factory, 0.12, 0.07, 0.16, 0x1e262e, side * 0.21, 0.02, 0.28, {
      castShadow: false,
      receiveShadow: false,
    });
  }

  addBox(body, factory, 0.78, 0.26, 0.48, trousers, 0, 0.97, 0);
  addBox(body, factory, 0.84, 0.9, 0.52, coat, 0, 1.45, 0);
  addBox(body, factory, 0.9, 0.2, 0.56, coat, 0, 1.79, 0.01);
  addBox(body, factory, 0.86, 0.1, 0.54, hiVis, 0, 1.22, 0);
  addBox(body, factory, 0.16, 0.12, 0.56, accent, 0, 1.52, 0.005);

  addBox(body, factory, 0.5, 0.1, 0.36, 0xd8c8a4, 0, 1.94, 0.12);
  addBox(body, factory, 0.18, 0.14, 0.18, skin, 0, 1.99, 0.03);

  const head = factory.sphere(0.3, 12, 10, skin, { roughness: 0.95 });
  head.position.set(0, 2.18, 0.03);
  head.castShadow = true;
  head.receiveShadow = true;
  body.add(head);
  addBox(body, factory, 0.09, 0.09, 0.1, skin, 0, 2.16, 0.31);
  for (const side of [-1, 1]) {
    addBox(body, factory, 0.06, 0.1, 0.1, skin, side * 0.29, 2.17, 0.03, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(body, factory, 0.64, 0.16, 0.66, cap, 0, 2.42, 0);
  addBox(body, factory, 0.64, 0.06, 0.3, cap, 0, 2.36, 0.33);

  return body;
}

/** Gear 0: courier on foot, a single taped parcel in both hands. */
function buildHandsCourier(factory: PrimitiveFactory): FleetVehicle {
  const group = buildCourierBase(factory, 0xe0a83c, 0x293e57, 0x35404c);
  group.name = 'fleet-hands-courier';
  const skin = 0xc98d63;
  const coat = factory.standard(0xe0a83c, { roughness: 0.85 });

  for (const side of [-1, 1]) {
    addTube(group, factory, [side * 0.37, 1.76, 0.03], [side * 0.22, 1.32, 0.44], 0.16, coat);
    addBox(group, factory, 0.16, 0.16, 0.16, skin, side * 0.22, 1.28, 0.47);
  }

  addBox(group, factory, 0.54, 0.44, 0.38, PARCEL, 0, 1.27, 0.6);
  addBox(group, factory, 0.56, 0.05, 0.4, TWINE, 0, 1.27, 0.6);
  addBox(group, factory, 0.06, 0.45, 0.4, TWINE, 0, 1.27, 0.6);

  return { group, wheels: [], wheelRadius: 1, tilts: false };
}

/** Gear 1: courier with a full backpack, roll and side pouches. */
function buildPackCourier(factory: PrimitiveFactory): FleetVehicle {
  const group = buildCourierBase(factory, 0xd9a13f, 0x3f4a36, 0x3b4436);
  group.name = 'fleet-pack-courier';
  const skin = 0xc98d63;
  const coat = factory.standard(0xd9a13f, { roughness: 0.85 });
  const canvas = 0x6d7548;
  const canvasDark = 0x4f5536;

  for (const side of [-1, 1]) {
    addTube(group, factory, [side * 0.38, 1.76, 0.02], [side * 0.43, 1.26, 0.06], 0.15, coat);
    addBox(group, factory, 0.15, 0.16, 0.17, skin, side * 0.43, 1.2, 0.09);
    addBox(group, factory, 0.1, 0.66, 0.06, canvasDark, side * 0.26, 1.58, 0.28);
  }

  addBox(group, factory, 0.84, 0.92, 0.4, canvas, 0, 1.58, -0.4);
  addBox(group, factory, 0.88, 0.1, 0.44, canvasDark, 0, 2.0, -0.4);
  addBox(group, factory, 0.86, 0.12, 0.44, canvasDark, 0, 1.16, -0.4);
  addBox(group, factory, 0.4, 0.16, 0.02, 0xf0d27a, 0, 1.66, -0.615, {
    castShadow: false,
    receiveShadow: false,
  });

  addCylinder(group, factory, 0.16, 0.78, 10, 0xc9b58e, 0, 2.12, -0.42, 'x', { roughness: 0.9 });
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.18, 0.34, 0.36, canvas, side * 0.49, 1.44, -0.42);
    addBox(group, factory, 0.19, 0.07, 0.37, canvasDark, side * 0.49, 1.27, -0.42);
  }
  addBox(group, factory, 0.42, 0.3, 0.34, PARCEL, 0, 1.48, -0.64);
  addBox(group, factory, 0.44, 0.04, 0.36, TWINE, 0, 1.48, -0.64);

  return { group, wheels: [], wheelRadius: 1, tilts: false };
}

/** Gear 2: timber hand trolley loaded with stacked parcels. */
function buildTrolley(factory: PrimitiveFactory): FleetVehicle {
  const group = new THREE.Group();
  group.name = 'fleet-trolley';
  const metal = factory.standard(0x545f66, { roughness: 0.55, metalness: 0.3 });
  const wheels: WheelSpin[] = [];

  for (const side of [-1, 1]) {
    const wheel = buildWheel(factory, 0.3, 0.1, { hub: 0xb9a67f });
    wheel.group.position.set(side * 0.44, 0.3, -0.4);
    group.add(wheel.group);
    wheels.push(wheel);
  }

  addBox(group, factory, 0.9, 0.09, 1.24, TIMBER, 0, 0.2, 0.06);
  addBox(group, factory, 0.9, 0.06, 1.24, 0x6d4a2a, 0, 0.14, 0.06);
  addBox(group, factory, 0.9, 0.46, 0.09, 0x545f66, 0, 0.44, 0.65);

  for (const side of [-1, 1]) {
    addTube(group, factory, [side * 0.4, 0.24, -0.44], [side * 0.31, 1.4, -0.24], 0.075, metal);
    addTube(group, factory, [side * 0.4, 0.32, 0.2], [side * 0.33, 1.12, -0.2], 0.05, metal);
  }
  addBox(group, factory, 0.8, 0.06, 0.06, DARK_METAL, 0, 0.78, -0.31);
  addBox(group, factory, 0.8, 0.06, 0.06, DARK_METAL, 0, 1.18, -0.26);
  addCylinder(group, factory, 0.05, 0.86, 10, 0x2f3437, 0, 1.44, -0.22, 'x', {
    roughness: 0.6,
    metalness: 0.3,
  });
  for (const side of [-1, 1]) {
    addCylinder(group, factory, 0.065, 0.16, 8, 0x8a5a33, side * 0.36, 1.44, -0.22, 'x', {
      roughness: 0.9,
    });
  }

  addBox(group, factory, 0.82, 0.5, 0.88, PARCEL, 0, 0.5, 0.1);
  addBox(group, factory, 0.84, 0.05, 0.9, TWINE, 0, 0.6, 0.1);
  addBox(group, factory, 0.06, 0.52, 0.9, TWINE, 0, 0.5, 0.1);
  addBox(group, factory, 0.62, 0.42, 0.68, 0xd9c49a, 0, 0.93, -0.02);
  addBox(group, factory, 0.64, 0.05, 0.7, TWINE, 0, 1.02, -0.02);
  addBox(group, factory, 0.46, 0.34, 0.52, PARCEL, 0, 1.3, -0.1);
  addBox(group, factory, 0.48, 0.04, 0.54, TWINE, 0, 1.38, -0.1);
  addBox(group, factory, 0.86, 0.03, 0.04, 0x6d4a2a, 0, 0.25, 0.63);

  return { group, wheels, wheelRadius: 0.3, tilts: true };
}

/** Gear 3: the milestone-2 cargo bike, reused as the parked bicycle. */
function buildParkedBike(factory: PrimitiveFactory): FleetVehicle {
  const model = buildCargoBikeModel(factory);
  return {
    group: model.group,
    wheels: model.wheels.map((group) => ({ group, radius: model.wheelRadius })),
    wheelRadius: model.wheelRadius,
    tilts: true,
  };
}

/** Gear 4: small delivery scooter with cargo box, mirrors and lamps. */
function buildScooter(factory: PrimitiveFactory): FleetVehicle {
  const group = new THREE.Group();
  group.name = 'fleet-scooter';
  const paint = 0xd9803f;
  const paintDark = 0xa85f2d;
  const trim = factory.standard(0x3c464c, { roughness: 0.5, metalness: 0.35 });
  const wheels: WheelSpin[] = [];

  for (const z of [0.78, -0.72]) {
    const wheel = buildWheel(factory, 0.27, 0.12, { spokes: 4, segments: 12 });
    wheel.group.position.set(0, 0.27, z);
    group.add(wheel.group);
    wheels.push(wheel);
  }

  addBox(group, factory, 0.46, 0.08, 0.72, 0x2f3437, 0, 0.34, 0.16);
  for (let tread = 0; tread < 4; tread += 1) {
    addBox(group, factory, 0.4, 0.02, 0.07, 0x434b50, 0, 0.385, -0.06 + tread * 0.14, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(group, factory, 0.44, 0.3, 0.7, paintDark, 0, 0.52, -0.5);
  addBox(group, factory, 0.48, 0.46, 0.6, paint, 0, 0.66, -0.42);
  addBox(group, factory, 0.5, 0.66, 0.14, paint, 0, 0.82, 0.58).rotation.x = -0.12;
  addBox(group, factory, 0.4, 0.42, 0.06, paintDark, 0, 0.74, 0.65).rotation.x = -0.12;

  addTube(group, factory, [-0.09, 0.92, 0.68], [0, 0.3, 0.79], 0.06, trim);
  addTube(group, factory, [0.09, 0.92, 0.68], [0, 0.3, 0.79], 0.06, trim);
  addTube(group, factory, [0, 0.92, 0.68], [0, 1.08, 0.64], 0.07, trim);
  addCylinder(group, factory, 0.035, 0.66, 8, 0x2f3437, 0, 1.12, 0.62, 'x', {
    roughness: 0.6,
    metalness: 0.3,
  });
  for (const side of [-1, 1]) {
    addCylinder(group, factory, 0.05, 0.16, 8, 0x8a5a33, side * 0.29, 1.12, 0.62, 'x', {
      roughness: 0.9,
    });
    addTube(group, factory, [side * 0.31, 1.13, 0.63], [side * 0.38, 1.4, 0.6], 0.025, trim);
    addBox(group, factory, 0.15, 0.09, 0.03, 0xc9c3b4, side * 0.39, 1.42, 0.6);
    addBox(group, factory, 0.12, 0.05, 0.04, 0xffb44d, side * 0.2, 0.96, 0.68, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(group, factory, 0.03, 0.32, 0.03, DARK_METAL, -0.33, 0.5, -0.62);
  addBox(group, factory, 0.3, 0.06, 0.5, 0x3a2f28, 0, 0.86, -0.3);
  addBox(group, factory, 0.44, 0.1, 0.58, 0x3a2f28, 0, 0.79, -0.28);
  addCylinder(group, factory, 0.12, 0.08, 12, HEADLAMP, 0, 0.98, 0.67, 'z', {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.3,
  });
  addBox(group, factory, 0.26, 0.06, 0.5, DARK_METAL, 0, 0.55, 0.78);
  addBox(group, factory, 0.26, 0.06, 0.5, DARK_METAL, 0, 0.55, -0.72);

  addBox(group, factory, 0.44, 0.06, 0.46, DARK_METAL, 0, 0.88, -0.86);
  addBox(group, factory, 0.52, 0.46, 0.6, 0xb98a4c, 0, 1.08, -0.84);
  addBox(group, factory, 0.54, 0.07, 0.62, 0x6d4a2a, 0, 1.18, -0.84);
  addBox(group, factory, 0.32, 0.24, 0.36, PARCEL, 0, 1.44, -0.84);
  addBox(group, factory, 0.33, 0.04, 0.37, TWINE, 0, 1.45, -0.84);
  addBox(group, factory, 0.16, 0.08, 0.04, TAIL_LAMP, 0, 0.66, -1.0, {
    castShadow: false,
    receiveShadow: false,
  });
  addBox(group, factory, 0.2, 0.1, 0.02, 0xe8e2d4, 0, 0.55, -1.01);
  addTube(group, factory, [-0.2, 0.32, -0.28], [-0.3, 0.02, -0.08], 0.03, trim);

  return { group, wheels, wheelRadius: 0.27, tilts: true };
}

/** Gear 5: panel delivery van with a livery stripe and twin rear doors. */
function buildVan(factory: PrimitiveFactory): FleetVehicle {
  const group = new THREE.Group();
  group.name = 'fleet-van';
  const paint = 0xe6ddc8;
  const paintShade = 0xd6ccb4;
  const accent = 0xd9803f;
  const trimColor = 0x3c464c;
  const trim = factory.standard(trimColor, { roughness: 0.5, metalness: 0.35 });
  const wheels: WheelSpin[] = [];

  for (const z of [1.35, -1.35]) {
    for (const side of [-1, 1]) {
      const wheel = buildWheel(factory, 0.33, 0.19, { hub: 0xc9c3b4 });
      wheel.group.position.set(side * 0.8, 0.33, z);
      group.add(wheel.group);
      wheels.push(wheel);
      addBox(group, factory, 0.05, 0.3, 0.94, trimColor, side * 0.925, 0.58, z);
    }
  }

  addBox(group, factory, 1.7, 0.42, 4.0, 0x3a4044, 0, 0.45, -0.05);
  addBox(group, factory, 1.82, 1.5, 2.95, paint, 0, 1.35, -0.7);
  addBox(group, factory, 1.86, 0.1, 3.0, paintShade, 0, 2.13, -0.7);
  addBox(group, factory, 1.78, 0.85, 1.35, paint, 0, 0.9, 1.42);
  addBox(group, factory, 1.74, 0.6, 1.3, paint, 0, 1.62, 1.42);
  addBox(group, factory, 1.7, 0.08, 1.28, paintShade, 0, 1.95, 1.4);
  addBox(group, factory, 1.66, 0.2, 0.34, paint, 0, 0.92, 2.18);
  addBox(group, factory, 1.6, 0.58, 0.07, GLASS, 0, 1.6, 2.07).rotation.x = -0.22;
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.06, 0.52, 0.98, GLASS, side * 0.875, 1.63, 1.36);
    addBox(group, factory, 0.03, 0.16, 2.9, accent, side * 0.92, 1.42, -0.7);
    addBox(group, factory, 0.02, 0.86, 0.05, 0x5a5f61, side * 0.925, 1.3, 1.02);
    addBox(group, factory, 0.06, 0.09, 0.24, trimColor, side * 0.935, 1.12, 1.22);
    addTube(group, factory, [side * 0.89, 1.55, 1.9], [side * 1.08, 1.58, 1.96], 0.03, trim);
    addBox(group, factory, 0.16, 0.22, 0.04, paint, side * 1.09, 1.58, 1.96);
  }
  addBox(group, factory, 1.3, 0.2, 0.08, trimColor, 0, 0.85, 2.26);
  addBox(group, factory, 1.84, 0.2, 0.18, trimColor, 0, 0.45, 2.24);
  addBox(group, factory, 0.44, 0.16, 0.06, HEADLAMP, -0.62, 0.96, 2.25, {
    castShadow: false,
    receiveShadow: false,
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.3,
  });
  addBox(group, factory, 0.44, 0.16, 0.06, HEADLAMP, 0.62, 0.96, 2.25, {
    castShadow: false,
    receiveShadow: false,
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.3,
  });
  addBox(group, factory, 0.2, 0.07, 0.05, 0xffb44d, -0.86, 0.78, 2.25);
  addBox(group, factory, 0.2, 0.07, 0.05, 0xffb44d, 0.86, 0.78, 2.25);

  for (const side of [-1, 1]) {
    addBox(group, factory, 0.84, 1.4, 0.07, 0xdfd6c0, side * 0.44, 1.32, -2.19);
    addBox(group, factory, 0.16, 0.36, 0.06, TAIL_LAMP, side * 0.75, 0.82, -2.21, {
      castShadow: false,
      receiveShadow: false,
      roughness: 0.45,
      emissive: 0xff5a3c,
      emissiveIntensity: 0.9,
    });
    addBox(group, factory, 0.03, 0.36, 0.06, 0x5a5f61, side * 0.08, 1.2, -2.22);
    addBox(group, factory, 0.3, 0.3, 0.05, 0x2f3437, side * 0.78, 0.22, -1.72);
    addBox(group, factory, 0.06, 0.26, 0.86, trimColor, side * 0.92, 0.55, 1.35);
  }
  addBox(group, factory, 0.04, 1.4, 0.08, 0x5a5f61, 0, 1.32, -2.2);
  addBox(group, factory, 1.82, 0.18, 0.16, trimColor, 0, 0.42, -2.2);
  addBox(group, factory, 0.5, 0.12, 0.03, 0xf0e8d4, 0, 0.58, -2.24);
  addBox(group, factory, 0.52, 0.08, 0.55, paintShade, 0, 2.2, -0.7);

  // Upgraded van: roof rack, door seams, marker lamps and a bright nose.
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.06, 0.06, 2.35, trimColor, side * 0.66, 2.23, -0.65);
    addBox(group, factory, 0.05, 0.18, 0.18, trimColor, side * 0.66, 2.13, -1.55);
    addBox(group, factory, 0.05, 0.18, 0.18, trimColor, side * 0.66, 2.13, 0.25);
    addBox(group, factory, 0.04, 0.9, 0.05, 0x5a5f61, side * 0.922, 1.25, 0.08);
    addBox(group, factory, 0.04, 0.9, 0.05, 0x5a5f61, side * 0.922, 1.25, -1.54);
    addBox(group, factory, 0.05, 0.06, 0.22, trimColor, side * 0.93, 1.12, -0.86);
    addBox(group, factory, 0.03, 0.1, 0.14, 0xffb44d, side * 0.9, 1.42, 1.72);
    addBox(group, factory, 0.32, 0.24, 0.03, 0x2f3437, side * 0.8, 0.2, 1.7);
    addBox(group, factory, 0.05, 0.16, 0.04, 0x5a5f61, side * 0.86, 1.9, -2.23, {
      castShadow: false,
      receiveShadow: false,
    });
    addBox(group, factory, 0.05, 0.16, 0.04, 0x5a5f61, side * 0.86, 0.82, -2.23, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  for (let bar = 0; bar < 3; bar += 1) {
    addBox(group, factory, 1.42, 0.06, 0.06, trimColor, 0, 2.26, -1.5 + bar * 0.85);
  }
  for (const x of [-0.58, 0, 0.58]) {
    addBox(group, factory, 0.2, 0.07, 0.05, 0xffb44d, x, 2.0, 2.02, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(group, factory, 1.5, 0.05, 0.06, STEEL, 0, 0.36, 2.32);
  for (const side of [-1, 1]) {
    addCylinder(group, factory, 0.08, 0.06, 10, HEADLAMP, side * 0.55, 0.6, 2.32, 'z', {
      roughness: 0.4,
      emissive: 0xffb45c,
      emissiveIntensity: 1.1,
    });
  }
  addBox(group, factory, 1.16, 0.08, 0.34, trimColor, 0, 0.33, -2.34);
  addBox(group, factory, 0.42, 0.13, 0.05, 0xf0e8d4, 0, 0.47, 2.335);

  return { group, wheels, wheelRadius: 0.33, tilts: true };
}

/** Gear 6: box truck with six wheels, roller shutter and cab deflector. */
function buildTruck(factory: PrimitiveFactory): FleetVehicle {
  const group = new THREE.Group();
  group.name = 'fleet-truck';
  const paint = 0xdad3c1;
  const paintShade = 0xc4bda9;
  const accent = 0xc75b45;
  const trimColor = 0x363d42;
  const trim = factory.standard(trimColor, { roughness: 0.5, metalness: 0.4 });
  const wheels: WheelSpin[] = [];

  for (const z of [1.6, -1.0, -1.95]) {
    for (const side of [-1, 1]) {
      const wheel = buildWheel(factory, 0.4, 0.23, { hub: 0xc9c3b4, spokes: 4 });
      wheel.group.position.set(side * 0.78, 0.4, z);
      group.add(wheel.group);
      wheels.push(wheel);
    }
  }

  for (const side of [-1, 1]) {
    addBox(group, factory, 0.16, 0.22, 4.5, trimColor, side * 0.5, 0.55, -0.05);
    addBox(group, factory, 0.06, 0.1, 3.05, trimColor, side * 0.94, 0.46, -1.0);
    addBox(group, factory, 0.34, 0.34, 0.04, 0x2f3437, side * 0.78, 0.2, -2.28);
    addBox(group, factory, 0.03, 0.2, 3.05, accent, side * 0.985, 1.4, -1.0);
    addBox(group, factory, 0.03, 0.16, 3.05, 0x8f9a94, side * 0.985, 1.16, -1.0);
  }
  addBox(group, factory, 1.94, 1.95, 3.1, paint, 0, 1.83, -1.0);
  addBox(group, factory, 1.98, 0.09, 3.14, paintShade, 0, 2.82, -1.0);
  addBox(group, factory, 1.98, 0.18, 3.1, paintShade, 0, 0.86, -1.0);

  addBox(group, factory, 1.88, 1.82, 0.07, paintShade, 0, 1.83, -2.57);
  for (let slat = 0; slat < 6; slat += 1) {
    addBox(group, factory, 1.9, 0.035, 0.02, 0x9d9683, 0, 1.0 + slat * 0.32, -2.615, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(group, factory, 0.2, 0.1, 0.05, 0x5a5f61, 0, 1.05, -2.62);
  addBox(group, factory, 1.9, 0.22, 0.16, trimColor, 0, 0.42, -2.6);
  addBox(group, factory, 0.5, 0.14, 0.03, 0xf0e8d4, 0, 0.66, -2.63);
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.18, 0.38, 0.06, TAIL_LAMP, side * 0.83, 0.78, -2.62, {
      castShadow: false,
      receiveShadow: false,
      roughness: 0.45,
      emissive: 0xff5a3c,
      emissiveIntensity: 0.9,
    });
  }

  addBox(group, factory, 1.86, 0.95, 1.35, accent, 0, 1.0, 1.75);
  addBox(group, factory, 1.82, 0.75, 1.3, accent, 0, 1.8, 1.7);
  addBox(group, factory, 1.78, 0.08, 1.26, 0xa84a38, 0, 2.2, 1.72);
  addBox(group, factory, 1.66, 0.6, 0.07, GLASS, 0, 1.82, 2.34).rotation.x = -0.18;
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.06, 0.55, 1.05, GLASS, side * 0.925, 1.84, 1.65);
    addBox(group, factory, 0.03, 0.2, 3.0, accent, side * 0.99, 1.0, 1.05);
    addTube(group, factory, [side * 0.96, 1.9, 2.2], [side * 1.16, 1.92, 2.25], 0.035, trim);
    addBox(group, factory, 0.18, 0.28, 0.05, accent, side * 1.17, 1.92, 2.25);
    addBox(group, factory, 0.06, 0.3, 0.9, trimColor, side * 0.92, 0.55, 1.6);
  }
  addBox(group, factory, 1.7, 0.12, 0.9, paint, 0, 2.32, 1.2);
  addBox(group, factory, 1.4, 0.3, 0.08, trimColor, 0, 0.95, 2.46);
  for (let slat = 0; slat < 4; slat += 1) {
    addBox(group, factory, 1.28, 0.04, 0.03, 0x8f9a94, 0, 0.83 + slat * 0.08, 2.5, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(group, factory, 2.0, 0.26, 0.22, trimColor, 0, 0.42, 2.5);
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.42, 0.2, 0.07, HEADLAMP, side * 0.66, 0.78, 2.52, {
      castShadow: false,
      receiveShadow: false,
      roughness: 0.35,
      emissive: 0xffb45c,
      emissiveIntensity: 1.3,
    });
    addBox(group, factory, 0.2, 0.08, 0.06, 0xffb44d, side * 0.9, 0.62, 2.52);
  }
  addCylinder(group, factory, 0.06, 1.2, 8, DARK_METAL, -0.9, 1.62, 1.02, 'y', {
    roughness: 0.45,
    metalness: 0.5,
  });
  addCylinder(group, factory, 0.08, 0.12, 8, 0x2f3437, -0.9, 2.26, 1.02, 'y', {
    roughness: 0.5,
    metalness: 0.5,
  });
  addCylinder(group, factory, 0.2, 0.82, 10, STEEL, -0.9, 0.55, 0.7, 'z', {
    roughness: 0.4,
    metalness: 0.5,
  });
  addBox(group, factory, 0.5, 0.5, 0.08, 0x8f9a94, -0.9, 1.62, 1.04, {
    castShadow: false,
    receiveShadow: false,
  });

  // Upgraded truck: cargo roof rack, body ribs, marker lamps and rear hardware.
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.06, 0.06, 2.9, trimColor, side * 0.82, 2.9, -1.0);
    for (let rib = 0; rib < 5; rib += 1) {
      addBox(group, factory, 0.04, 1.8, 0.06, 0xc4bda9, side * 0.99, 1.8, -2.35 + rib * 0.72);
    }
    addBox(group, factory, 0.06, 0.1, 2.6, STEEL, side * 0.9, 0.36, -1.4);
    addBox(group, factory, 0.34, 0.3, 0.03, 0x2f3437, side * 0.78, 0.2, -2.42);
    addBox(group, factory, 0.16, 0.08, 0.04, 0xffb44d, side * 0.82, 0.5, 2.62);
    addBox(group, factory, 0.05, 0.18, 0.05, 0x5a5f61, side * 0.9, 2.15, -2.6, {
      castShadow: false,
      receiveShadow: false,
    });
    addBox(group, factory, 0.05, 0.18, 0.05, 0x5a5f61, side * 0.9, 1.0, -2.6, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  for (let bar = 0; bar < 3; bar += 1) {
    addBox(group, factory, 1.7, 0.06, 0.06, trimColor, 0, 2.94, -2.1 + bar * 1.05);
  }
  addBox(group, factory, 0.44, 0.12, 0.04, 0xe8e2d4, 0, 0.47, 2.62);
  for (const x of [-0.5, 0, 0.5]) {
    addBox(group, factory, 0.18, 0.07, 0.05, 0xffb44d, x, 2.26, 2.33, {
      castShadow: false,
      receiveShadow: false,
    });
  }
  addBox(group, factory, 0.5, 0.07, 0.05, 0x2f3437, 0, 0.92, -2.64);

  return { group, wheels, wheelRadius: 0.4, tilts: true };
}

/**
 * Hired courier bicycle. Built once per employee slot and hidden/revealed by the
 * update callback, so hiring someone never allocates geometry at runtime.
 */
function buildCourierBike(factory: PrimitiveFactory, vest: number): CourierBike {
  const group = new THREE.Group();
  group.name = 'fleet-courier-bike';
  group.rotation.order = 'YXZ';

  const radius = 0.42;
  const wheels: WheelSpin[] = [];
  for (const z of [0.95, -0.9]) {
    const wheel = buildWheel(factory, radius, 0.075, {
      tire: 0x232629,
      hub: 0xc9c3b4,
      spokes: 5,
      segments: 14,
    });
    wheel.group.position.set(0, radius, z);
    group.add(wheel.group);
    wheels.push(wheel);
  }

  const frame = factory.standard(0x46545a, { roughness: 0.55, metalness: 0.3 });
  const darkMetal = factory.standard(DARK_METAL, { roughness: 0.5, metalness: 0.4 });
  const skin = 0xc98d63;
  const coatMaterial = factory.standard(vest, { roughness: 0.8 });

  const seatTop: Point3 = [0, 1.02, -0.48];
  const bottomBracket: Point3 = [0, 0.42, -0.05];
  const headTop: Point3 = [0, 1.0, 0.82];
  const headBottom: Point3 = [0, 0.82, 0.9];
  const rearHub: Point3 = [0, radius, -0.9];
  const frontHub: Point3 = [0, radius, 0.95];

  addTube(group, factory, bottomBracket, seatTop, 0.06, frame);
  addTube(group, factory, headBottom, bottomBracket, 0.07, frame);
  addTube(group, factory, headTop, seatTop, 0.055, frame);
  addTube(group, factory, headBottom, headTop, 0.08, frame);
  for (const side of [-1, 1]) {
    addTube(group, factory, [side * 0.07, 0.44, -0.08], [side * 0.07, rearHub[1], rearHub[2]], 0.04, frame);
    addTube(group, factory, [side * 0.06, 0.98, -0.5], [side * 0.06, rearHub[1], rearHub[2]], 0.04, frame);
    addTube(group, factory, [side * 0.08, 0.84, 0.88], [side * 0.08, frontHub[1], frontHub[2]], 0.045, frame);
  }

  addTube(group, factory, headTop, [0, 1.2, 0.76], 0.05, darkMetal);
  addCylinder(group, factory, 0.03, 0.54, 8, 0x2f3437, 0, 1.22, 0.76, 'x', {
    roughness: 0.6,
    metalness: 0.3,
  });
  for (const side of [-1, 1]) {
    addCylinder(group, factory, 0.045, 0.14, 8, 0x8a5a33, side * 0.24, 1.22, 0.76, 'x', {
      roughness: 0.9,
    });
  }
  addBox(group, factory, 0.32, 0.08, 0.46, 0x3a2f28, 0, 1.06, -0.5);
  addTube(group, factory, seatTop, [0, 1.03, -0.5], 0.05, darkMetal);
  addCylinder(group, factory, 0.13, 0.035, 10, STEEL, 0.08, 0.42, -0.05, 'x', {
    roughness: 0.4,
    metalness: 0.5,
  });
  addBox(group, factory, 0.12, 0.09, 0.06, HEADLAMP, 0, 1.02, 1.0, {
    castShadow: false,
    receiveShadow: false,
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.3,
  });

  // Rider: leaning torso, hi-vis vest, helmet and handlebar arms.
  const torso = new THREE.Group();
  torso.position.set(0, 1.08, -0.3);
  torso.rotation.x = 0.32;
  group.add(torso);
  addBox(torso, factory, 0.46, 0.62, 0.32, vest, 0, 0.32, 0);
  const stripe = factory.box(0.48, 0.1, 0.34, 0xf2ead9);
  stripe.position.set(0, 0.24, 0);
  torso.add(stripe);
  const head = factory.sphere(0.17, 10, 8, skin);
  head.position.set(0, 0.8, 0.04);
  torso.add(head);
  const helmet = factory.sphere(0.19, 10, 6, 0xe9e4d8, { roughness: 0.55 });
  helmet.scale.set(1, 0.72, 1);
  helmet.position.set(0, 0.88, 0.02);
  torso.add(helmet);
  addBox(torso, factory, 0.3, 0.06, 0.2, vest, 0, 0.78, -0.14);
  for (const side of [-1, 1]) {
    addTube(torso, factory, [side * 0.2, 0.55, 0.04], [side * 0.25, 0.47, 0.96], 0.1, coatMaterial);
    addBox(torso, factory, 0.1, 0.1, 0.12, skin, side * 0.25, 0.45, 0.99);
  }

  const legLeft = new THREE.Group();
  const legRight = new THREE.Group();
  for (const [side, leg] of [
    [1, legLeft],
    [-1, legRight],
  ] as const) {
    leg.position.set(side * 0.13, 1.04, -0.28);
    const thigh = factory.box(0.14, 0.44, 0.16, 0x35404c);
    thigh.position.set(0, -0.2, 0.06);
    leg.add(thigh);
    const boot = factory.box(0.13, 0.26, 0.3, 0x28313b);
    boot.position.set(0, -0.5, 0.16);
    leg.add(boot);
    group.add(leg);
  }

  addBox(group, factory, 0.38, 0.05, 0.52, DARK_METAL, 0, 0.88, -0.9);
  addBox(group, factory, 0.34, 0.3, 0.42, PARCEL, 0, 1.04, -0.9);
  addBox(group, factory, 0.36, 0.04, 0.44, TWINE, 0, 1.04, -0.9);
  for (const side of [-1, 1]) {
    addTube(group, factory, [side * 0.14, 0.88, -0.66], [side * 0.14, 0.46, -0.9], 0.03, darkMetal);
  }

  return { group, wheels, wheelRadius: radius, tilts: true, torso, legLeft, legRight };
}

/** Finds a chapter anchor by id, falling back to the authored demo position. */
function anchorPoint(id: string, fallbackX: number, fallbackZ: number): Point2 {
  for (const anchor of CHAPTER_ANCHORS) {
    if (anchor.id === id) return { x: anchor.position.x, z: anchor.position.z };
  }
  return { x: fallbackX, z: fallbackZ };
}

const DEPOT_ANCHOR = anchorPoint('depot', 0, 1.5);
const PROMENADE_ANCHOR = anchorPoint('promenade', 7, -2);
const MARKET_ANCHOR = anchorPoint('market-landing', -7.8, -12);

/**
 * Centre line shared with the authored road: depot apron, the promenade bend and
 * the paved route up to Market Square.
 */
const COURIER_ROUTE: readonly Point2[] = [
  { x: DEPOT_ANCHOR.x + 2.2, z: DEPOT_ANCHOR.z + 2.2 },
  PROMENADE_ANCHOR,
  ...CHAPTER_ROAD_BENDS.promenadeToMarket.map((point) => ({ x: point.x, z: point.z })),
  MARKET_ANCHOR,
];

function normalize2(x: number, z: number): Point2 {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, z: z / length };
}

/** Offsets a polyline sideways so outbound and inbound riders keep lanes. */
function offsetLane(points: readonly Point2[], offset: number): Point2[] {
  const result: Point2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[Math.max(0, index - 1)]!;
    const next = points[Math.min(points.length - 1, index + 1)]!;
    const direction = normalize2(next.x - previous.x, next.z - previous.z);
    result.push({
      x: points[index]!.x + -direction.z * offset,
      z: points[index]!.z + direction.x * offset,
    });
  }
  return result;
}

/** Appends the interior of a semicircular U-turn around `center`. */
function pushTurn(
  path: Point2[],
  center: Point2,
  normal: Point2,
  forward: Point2,
  startSign: 1 | -1,
): void {
  for (let step = 1; step < TURN_SAMPLES; step += 1) {
    const angle = (Math.PI * step) / TURN_SAMPLES;
    path.push({
      x:
        center.x +
        (normal.x * Math.cos(angle) * startSign + forward.x * Math.sin(angle) * startSign) * LANE_OFFSET,
      z:
        center.z +
        (normal.z * Math.cos(angle) * startSign + forward.z * Math.sin(angle) * startSign) * LANE_OFFSET,
    });
  }
}

/**
 * Builds the closed depot -> town -> depot rider loop: two offset lanes joined
 * by U-turns at the depot apron and on Market Square, resampled to an even
 * spacing so position, heading and slope are cheap to look up each frame.
 */
function buildCourierLoop(route: readonly Point2[] = COURIER_ROUTE): CourierLoop {
  const outbound = offsetLane(route, LANE_OFFSET);
  const inbound = offsetLane(route, -LANE_OFFSET);

  const end = route[route.length - 1]!;
  const endPrevious = route[route.length - 2]!;
  const endForward = normalize2(end.x - endPrevious.x, end.z - endPrevious.z);
  const endNormal = { x: -endForward.z, z: endForward.x };

  const start = route[0]!;
  const startNext = route[1]!;
  const startForward = normalize2(startNext.x - start.x, startNext.z - start.z);
  const startNormal = { x: -startForward.z, z: startForward.x };

  const path: Point2[] = [...outbound];
  // Market Square U-turn: from the outbound lane across the end of the road.
  pushTurn(path, end, endNormal, endForward, 1);
  for (let index = inbound.length - 1; index >= 0; index -= 1) path.push(inbound[index]!);
  // Depot apron U-turn turns the inbound rider back out toward the town.
  pushTurn(path, start, startNormal, startForward, -1);

  const count = path.length;
  const cumulative: number[] = [0];
  for (let index = 0; index < count; index += 1) {
    const current = path[index]!;
    const next = path[(index + 1) % count]!;
    cumulative.push(cumulative[index]! + Math.hypot(next.x - current.x, next.z - current.z));
  }
  const length = cumulative[count]!;
  const samples = Math.max(16, Math.round(length / LOOP_SAMPLE_STEP));
  const step = length / samples;

  const points: LoopPoint[] = [];
  let segment = 0;
  for (let index = 0; index < samples; index += 1) {
    const target = index * step;
    while (segment < count - 1 && cumulative[segment + 1]! < target) segment += 1;
    const from = path[segment]!;
    const to = path[(segment + 1) % count]!;
    const segmentStart = cumulative[segment]!;
    const segmentLength = cumulative[segment + 1]! - segmentStart;
    const fraction = segmentLength > 1e-6 ? (target - segmentStart) / segmentLength : 0;
    const x = from.x + (to.x - from.x) * fraction;
    const z = from.z + (to.z - from.z) * fraction;
    points.push({ x, y: terrainHeight(x, z) + RIDE_LIFT, z, heading: 0 });
  }

  const heading = (index: number): number => {
    const previous = points[(index - 1 + samples) % samples]!;
    const next = points[(index + 1) % samples]!;
    return Math.atan2(next.x - previous.x, next.z - previous.z);
  };
  const loopPoints = points.map((point, index) => ({ ...point, heading: heading(index) }));

  return { points: loopPoints, length, step };
}

function sampleCourierLoop(loop: CourierLoop, distance: number): LoopSample {
  const count = loop.points.length;
  const wrapped = ((distance % loop.length) + loop.length) % loop.length;
  const position = wrapped / loop.step;
  const base = Math.floor(position) % count;
  const fraction = position - Math.floor(position);
  const current = loop.points[base]!;
  const next = loop.points[(base + 1) % count]!;
  return {
    x: current.x + (next.x - current.x) * fraction,
    y: current.y + (next.y - current.y) * fraction,
    z: current.z + (next.z - current.z) * fraction,
    heading: current.heading + shortestAngle(current.heading, next.heading) * fraction,
  };
}

/** Pitch (around X) that makes a +Z-forward model follow the local slope. */
function parkingPitch(x: number, z: number): number {
  const ahead = terrainHeight(x, z + GROUND_SAMPLE);
  const behind = terrainHeight(x, z - GROUND_SAMPLE);
  return -Math.atan2(ahead - behind, GROUND_SAMPLE * 2);
}

/** Pitch around X that follows the hill along a world yaw (0 = north/-Z). */
function headingPitch(x: number, z: number, yaw: number): number {
  const aheadX = Math.sin(yaw) * GROUND_SAMPLE;
  const aheadZ = -Math.cos(yaw) * GROUND_SAMPLE;
  return -Math.atan2(
    terrainHeight(x + aheadX, z + aheadZ) - terrainHeight(x - aheadX, z - aheadZ),
    GROUND_SAMPLE * 2,
  );
}

function clampInteger(value: number, maximum: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(maximum, Math.max(0, Math.floor(value)));
}

/**
 * Builds the parked fleet and the hired-courier bikes once, then returns the
 * per-frame driver. `gear` selects the ready vehicle (0 hands, 1 pack,
 * 2 trolley, 3 bike, 4 scooter, 5 van, 6 truck) and `employees` drives the
 * number of bikes riding the depot/town loop.
 * The optional `parked` destination pulls that gear out of the garage row and
 * places it on the ground at `x`/`z` facing `yaw`, cargo shown when loaded.
 */
export function buildFleet(scene: THREE.Scene, factory: PrimitiveFactory): FleetUpdate {
  const root = new THREE.Group();
  root.name = 'fleet';
  scene.add(root);

  const vehicles: readonly FleetVehicle[] = [
    buildHandsCourier(factory),
    buildPackCourier(factory),
    buildTrolley(factory),
    buildParkedBike(factory),
    buildScooter(factory),
    buildVan(factory),
    buildTruck(factory),
  ];
  for (const vehicle of vehicles) root.add(vehicle.group);

  const courier = buildCourierBike(factory, 0xf29839);
  const driver = new THREE.Group();
  // Share the helmet, jacket and legs with the hired cyclists.
  driver.add(courier.torso, courier.legLeft, courier.legRight);
  let previousRide: FleetParked | undefined;
  const cargoLoads = vehicles.map((vehicle, index) => {
    const cargo = buildCargoLoad(factory, index);
    vehicle.group.add(cargo.group);
    return cargo;
  });

  const riders = RIDER_VESTS.map((vest) => buildCourierBike(factory, vest));
  for (const rider of riders) {
    rider.group.visible = false;
    root.add(rider.group);
  }
  trimShadowCasters([...vehicles.map((vehicle) => vehicle.group), ...riders.map((rider) => rider.group)]);

  let loop = buildCourierLoop();
  let lastPath: readonly Point2[] | undefined;

  const parkedZ = BAY_X.map(() => ROW_Z);
  const wheelAngle = BAY_X.map(() => 0);

  let lastTime = 0;
  let initialised = false;

  return (timeSeconds: number, gear: number, employees: number, parked?: FleetParked, path?: readonly Point2[], progress?: number): void => {
    if (path && path !== lastPath) {
      loop = buildCourierLoop(path);
      lastPath = path;
    }
    const riderPhase = loop.length / MAX_EMPLOYEES;
    const time = Number.isFinite(timeSeconds) ? timeSeconds : lastTime;
    const gap = initialised ? time - lastTime : 0;
    const snap = !initialised || gap > SNAP_GAP_SECONDS;
    const delta = snap ? 0 : Math.min(0.12, Math.max(0, gap));
    initialised = true;
    lastTime = time;

    const selected = clampInteger(gear, GEAR_COUNT - 1);
    const dispatched =
      parked !== undefined && Number.isFinite(parked.gear)
        ? clampInteger(parked.gear, GEAR_COUNT - 1)
        : -1;
    const loaded = parked !== undefined && parked.count > 0;
    const parkX = parked !== undefined && Number.isFinite(parked.x) ? parked.x : 0;
    const parkZ = parked !== undefined && Number.isFinite(parked.z) ? parked.z : 0;
    const parkYaw = parked !== undefined && Number.isFinite(parked.yaw) ? parked.yaw : 0;

    driver.visible = !!parked?.riding && (dispatched === 3 || dispatched === 4);
    if (driver.visible) {
      const mount = vehicles[dispatched]!.group;
      if (driver.parent !== mount) mount.add(driver);
      driver.position.set(0, dispatched === 3 ? .32 : -.11, dispatched === 3 ? -.24 : .05);
    }
    for (let index = 0; index < vehicles.length; index += 1) {
      const vehicle = vehicles[index]!;
      const isParked = index === dispatched;
      // A dispatched vehicle is away, so it never takes the garage ready slot.
      const targetZ = ROW_Z + (index === selected && !isParked ? READY_PULL : 0);
      const previousZ = parkedZ[index]!;
      parkedZ[index] = snap ? targetZ : damp(previousZ, targetZ, PARK_DAMPING, delta);
      const travelled = Math.abs(parkedZ[index]! - previousZ);
      if (!snap && vehicle.wheels.length > 0 && travelled > 1e-5) {
        wheelAngle[index] = (wheelAngle[index]! + travelled / vehicle.wheelRadius) % TAU;
      }

      vehicle.group.visible = isParked || SHOW_FLEET_LINEUP || index === selected;
      if (isParked) {
        // Sit on the ground at the destination, nose along the world yaw. The
        // models are authored +Z-forward and yaw 0 faces north (-Z).
        vehicle.group.rotation.order = 'YXZ';
        vehicle.group.position.set(parkX, terrainHeight(parkX, parkZ), parkZ);
        vehicle.group.rotation.set(headingPitch(parkX, parkZ, parkYaw), Math.PI - parkYaw, 0);
        if (parked?.riding && previousRide?.gear === index) {
          const displacement = (parkX-previousRide.x)*Math.sin(parkYaw) - (parkZ-previousRide.z)*Math.cos(parkYaw);
          wheelAngle[index] = (wheelAngle[index]! + displacement / vehicle.wheelRadius) % TAU;
        }
        for (const wheel of vehicle.wheels) wheel.group.rotation.x = wheelAngle[index]!;
        const pedal = index === 3 ? .45 * Math.sin(wheelAngle[index]!) : 0;
        courier.legLeft.rotation.x = pedal;
        courier.legRight.rotation.x = -pedal;
      } else {
        const x = BAY_X[index]!;
        const z = parkedZ[index]!;
        vehicle.group.position.set(x, terrainHeight(x, z), z);
        vehicle.group.rotation.set(vehicle.tilts ? parkingPitch(x, z) : 0, 0, 0);
        for (const wheel of vehicle.wheels) wheel.group.rotation.x = wheelAngle[index]!;
      }
      cargoLoads[index]!.group.visible = isParked && loaded;
    }

    previousRide = parked?.riding ? parked : undefined;
    const hired = clampInteger(employees, MAX_EMPLOYEES);
    for (let index = 0; index < riders.length; index += 1) {
      const rider = riders[index]!;
      const visible = index < hired;
      rider.group.visible = visible;
      if (!visible) continue;

      // Keep the unwrapped travel distance for wheel/pedal animation; only the
      // position lookup wraps around the loop every lap.
      const travelled = (progress === undefined ? time * RIDE_SPEED : progress * loop.length) + riderPhase * index;
      const distance = ((travelled % loop.length) + loop.length) % loop.length;
      const sample = sampleCourierLoop(loop, distance);
      const ahead = sampleCourierLoop(loop, distance + RIDE_TILT_SAMPLE);
      const behind = sampleCourierLoop(loop, distance - RIDE_TILT_SAMPLE);
      const curve = shortestAngle(behind.heading, ahead.heading);

      rider.group.position.set(sample.x, sample.y, sample.z);
      rider.group.rotation.set(
        -Math.atan2(ahead.y - behind.y, RIDE_TILT_SAMPLE * 2),
        sample.heading,
        THREE.MathUtils.clamp(-curve * 0.55, -0.22, 0.22),
      );

      const rawAngle = travelled / rider.wheelRadius;
      for (const wheel of rider.wheels) wheel.group.rotation.x = rawAngle % TAU;
      const pedal = rawAngle * 0.38;
      rider.legLeft.rotation.x = Math.sin(pedal) * 0.55;
      rider.legRight.rotation.x = -Math.sin(pedal) * 0.55;
    }
  };
}
