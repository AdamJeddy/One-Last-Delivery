/**
 * First-person delivery equipment for the courier chapter.
 *
 * `buildEquipment` attaches one camera-space rig to the supplied camera and
 * returns the per-frame animator that the scene entry point calls with:
 *
 *   gear        0 on foot · 1 backpack · 2 trolley · 3 bicycle · 4 scooter ·
 *               5 van · 6 box truck
 *   count       parcels currently carried/loaded (0 hides the cargo)
 *   speed       metres per second (matches the courier simulation's speed)
 *   timeSeconds monotonically increasing scene time
 *
 * The rig shows first-person arms and hands, taped stacked parcels and the
 * controls that belong to the active gear: empty hands, backpack shoulder
 * straps, a trolley handle, city-bike bars with a small speedo, scooter bars
 * with mirrors, and van/truck steering wheel plus dashboard. Everything is
 * authored in camera space (negative Z is forward), hugs the lower third of the
 * view and keeps the centre clear for the delivery reticle.
 *
 * Ownership / integration notes:
 *   - Presentation only: this module never mutates simulation state.
 *   - The camera must already be part of the Three.js scene graph
 *     (`scene.add(camera)`); the equipment is parented to the camera and cannot
 *     add the camera to a scene itself.
 *   - Geometries and materials are created through the shared PrimitiveFactory,
 *     so the scene's DisposableBag releases them with the rest of the world.
 *   - `camera.near` is forced to 0.05 so wrists and parcels never clip.
 *   - Call the returned animator once per rendered frame, after the camera pose
 *     for that frame has been applied.
 *
 * The animator detects count changes itself: a rising count plays a pickup beat
 * (hands tuck under the load, boxes pop onto the stack, the free driving hand
 * dips for a grab) and a falling count plays the matching drop beat. Gear
 * swaps ease the controls up from below the view, gauges sweep with speed and
 * a slow steering wave keeps the handlebars and wheel feeling alive.
 */

import { parcelPaint } from './loose-parcel';
import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { damp } from './utils';

const GEAR_COUNT = 7;
const MAX_STACK_BOXES = 4;
const STACK_ENTER_SECONDS = 0.24;
const STACK_LEAVE_SECONDS = 0.2;
const GRAB_SECONDS = 0.42;
const BUMP_SECONDS = 0.3;
const GEAR_INTRO_SECONDS = 0.32;
const PIP_COUNT = 6;
const NEEDLE_START = 2.3;
const NEEDLE_SWEEP = 4.6;

/** Top speed per gear, used to normalize the speedometer needle. */
const TOP_SPEED_MPS = [4.3, 4.9, 5.7, 9, 12, 15, 17] as const;
/** Load per gear, used to fill the dashboard cargo pips. */
const GEAR_CAPACITY = [1, 4, 10, 25, 50, 120, 300] as const;

const SKIN = 0xc08a63;
const SLEEVE = 0xe8b23f;
const CUFF = 0x2f3c4c;
const PARCEL_DARK = 0xb47744;
const PARCEL_MID = 0xc68a55;
const PARCEL_DEEP = 0xa96e41;
const TAPE = 0xeac389;
const PAPER = 0xf0e4c8;
const METAL = 0x3c454d;
const RUBBER = 0x23282c;
const DARK = 0x1c2226;
const WICKER = 0x9a6a3f;
const WOOD = 0x8a5a33;
const NAVY = 0x2d3b4d;
const AMBER = 0xf2b642;

const NO_SHADOWS: { castShadow: boolean; receiveShadow: boolean } = {
  castShadow: false,
  receiveShadow: false,
};

const STACK_HIDDEN = 0;
const STACK_SHOWN = 1;
const STACK_ENTERING = 2;
const STACK_LEAVING = 3;
type StackState = 0 | 1 | 2 | 3;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

interface GaugeNeedle {
  readonly node: THREE.Object3D;
  readonly start: number;
  readonly sweep: number;
}

interface HandPose {
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
}

interface HandPosePair {
  readonly left: HandPose;
  readonly right: HandPose;
}

interface GaugeKit {
  readonly dial: THREE.Material;
  readonly ring: THREE.Material;
  readonly tick: THREE.Material;
  readonly needle: THREE.Material;
  readonly pipOn: THREE.Material;
  readonly pipOff: THREE.Material;
}

interface GearVisual {
  readonly group: THREE.Group;
  readonly leftHand: THREE.Group;
  readonly rightHand: THREE.Group;
  readonly stackMount: THREE.Vector3 | null;
  readonly needles: readonly GaugeNeedle[];
  readonly steer?: THREE.Object3D;
  readonly steerAxis?: 'x' | 'y' | 'z';
  readonly steerAmount?: number;
  readonly stackYaw?: number;
  readonly restPose?: HandPosePair;
  readonly carryPose?: HandPosePair;
  readonly grabBase?: THREE.Vector3;
  readonly grabOffset?: THREE.Vector3;
  readonly pips?: readonly THREE.Mesh[];
}

interface ParcelBox {
  readonly root: THREE.Group;
  readonly baseX: number;
  readonly baseY: number;
  readonly baseZ: number;
  readonly baseRotX: number;
  readonly baseRotY: number;
  readonly baseRotZ: number;
  state: StackState;
  timer: number;
}

function place<T extends THREE.Object3D>(
  parent: THREE.Object3D,
  child: T,
  x: number,
  y: number,
  z: number,
): T {
  child.position.set(x, y, z);
  parent.add(child);
  return child;
}

function equipBox(
  factory: PrimitiveFactory,
  parent: THREE.Object3D,
  width: number,
  height: number,
  depth: number,
  color: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  return place(parent, factory.box(width, height, depth, color, NO_SHADOWS), x, y, z);
}

function equipMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return place(parent, mesh, x, y, z);
}

/** Adds a thin strut (cable, frame tube, mirror stalk) between two local points. */
function addStrut(
  factory: PrimitiveFactory,
  parent: THREE.Object3D,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  color: number,
  segments = 8,
): THREE.Mesh {
  const direction = new THREE.Vector3().subVectors(to, from);
  const length = direction.length();
  const mesh = new THREE.Mesh(
    factory.cylinderGeometry(radius, radius, 1, segments),
    factory.standard(color, { roughness: 0.55, metalness: 0.4 }),
  );
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.position.copy(from).addScaledVector(direction, 0.5);
  mesh.scale.y = Math.max(length, 1e-4);
  mesh.quaternion.setFromUnitVectors(WORLD_UP, direction.normalize());
  parent.add(mesh);
  return mesh;
}

function makePose(x: number, y: number, z: number, rx: number, ry: number, rz: number): HandPose {
  return {
    position: new THREE.Vector3(x, y, z),
    quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
  };
}

function applyPose(hand: THREE.Object3D, pose: HandPose): void {
  hand.position.copy(pose.position);
  hand.quaternion.copy(pose.quaternion);
}

/**
 * Low-poly gloved hand: palm, three finger blocks, thumb and a sleeve cuff.
 * Local +Z points back towards the wrist, fingers reach along -Z.
 */
function buildHand(factory: PrimitiveFactory, side: -1 | 1): THREE.Group {
  const hand = new THREE.Group();
  hand.name = side < 0 ? 'equipment-left-hand' : 'equipment-right-hand';

  equipBox(factory, hand, 0.088, 0.034, 0.1, SKIN, 0, 0, -0.045);
  for (let finger = 0; finger < 3; finger += 1) {
    const mesh = equipBox(
      factory,
      hand,
      0.021,
      0.028,
      0.062,
      SKIN,
      (finger - 1) * 0.027,
      0.002,
      -0.108,
    );
    mesh.rotation.x = 0.2;
  }
  const thumb = equipBox(factory, hand, 0.026, 0.03, 0.056, SKIN, -side * 0.052, 0.004, -0.06);
  thumb.rotation.y = side * 0.55;
  thumb.rotation.z = -side * 0.2;

  const cuff = equipMesh(
    hand,
    factory.cylinderGeometry(0.054, 0.06, 0.045, 6),
    factory.standard(CUFF, { roughness: 0.9, flatShading: true }),
    0,
    0,
    0.014,
  );
  cuff.rotation.x = Math.PI / 2;
  return hand;
}

/** A single forearm sleeve whose length is re-fitted to the wrist every frame. */
function buildSleeve(factory: PrimitiveFactory): THREE.Mesh {
  const mesh = new THREE.Mesh(
    factory.cylinderGeometry(0.05, 0.082, 1, 7),
    factory.standard(SLEEVE, { roughness: 0.92, flatShading: true }),
  );
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;
  return mesh;
}

function buildGauge(
  factory: PrimitiveFactory,
  kit: GaugeKit,
  radius: number,
): { group: THREE.Group; needle: THREE.Group } {
  const group = new THREE.Group();
  equipMesh(group, factory.circleGeometry(radius, 20), kit.dial, 0, 0, 0);
  equipMesh(
    group,
    factory.torusGeometry(radius * 0.98, Math.max(radius * 0.06, 0.0025)),
    kit.ring,
    0,
    0,
    0.004,
  );

  for (let tick = 0; tick <= 6; tick += 1) {
    const angle = NEEDLE_START - (tick / 6) * NEEDLE_SWEEP;
    const mark = equipMesh(
      group,
      factory.boxGeometry(radius * 0.07, radius * 0.16, 0.004),
      kit.tick,
      -Math.sin(angle) * radius * 0.78,
      Math.cos(angle) * radius * 0.78,
      0.006,
    );
    mark.rotation.z = angle;
  }

  const pivot = new THREE.Group();
  pivot.position.z = 0.009;
  group.add(pivot);
  const needle = equipMesh(
    pivot,
    factory.boxGeometry(Math.max(radius * 0.07, 0.003), radius * 0.85, 0.004),
    kit.needle,
    0,
    radius * 0.35,
    0,
  );
  needle.rotation.z = 0;
  equipMesh(
    group,
    factory.circleGeometry(Math.max(radius * 0.16, 0.004), 8),
    kit.needle,
    0,
    0,
    0.012,
  );
  needle.name = 'gauge-needle';
  return { group, needle: pivot };
}

function buildCargoPips(
  factory: PrimitiveFactory,
  kit: GaugeKit,
  width: number,
  height: number,
): { group: THREE.Group; pips: THREE.Mesh[] } {
  const group = new THREE.Group();
  equipMesh(group, factory.boxGeometry(width, height, 0.012), kit.dial, 0, 0, 0);
  equipBox(factory, group, width * 0.72, height * 0.06, 0.006, AMBER, 0, height * 0.3, 0.012);

  const pips: THREE.Mesh[] = [];
  const spacing = width * 0.13;
  for (let index = 0; index < PIP_COUNT; index += 1) {
    const pip = equipBox(
      factory,
      group,
      width * 0.075,
      height * 0.34,
      0.008,
      0x000000,
      (index - (PIP_COUNT - 1) / 2) * spacing,
      -height * 0.12,
      0.012,
    );
    pip.material = kit.pipOff;
    pips.push(pip);
  }
  return { group, pips };
}

/**
 * Three taped parcels. Each box group's origin sits at its own bottom face so
 * the stack group can be anchored on palms, trolley decks and baskets.
 */
function buildParcelStack(factory: PrimitiveFactory): {
  group: THREE.Group;
  boxes: ParcelBox[];
} {
  const group = new THREE.Group();
  group.name = 'equipment-parcel-stack';
  const boxes: ParcelBox[] = [];
  const specs = [
    { w: 0.24, h: 0.07, d: 0.18, color: PARCEL_DARK, x: 0.004, z: 0, ry: 0.06 },
    { w: 0.21, h: 0.065, d: 0.165, color: PARCEL_MID, x: -0.012, z: -0.006, ry: -0.08 },
    { w: 0.225, h: 0.06, d: 0.17, color: PARCEL_DEEP, x: 0.01, z: 0.006, ry: 0.05 },
    { w: 0.185, h: 0.044, d: 0.148, color: PARCEL_MID, x: -0.008, z: 0, ry: -0.035 },
  ];

  let baseY = 0;
  for (const spec of specs) {
    const box = new THREE.Group();
    equipBox(factory, box, spec.w, spec.h, spec.d, spec.color, 0, spec.h / 2, 0);

    // Taped top: one strip along the depth, one across the width.
    equipBox(factory, box, spec.w * 0.16, 0.005, spec.d * 1.01, TAPE, 0, spec.h + 0.0025, 0);
    equipBox(factory, box, spec.w * 1.01, 0.004, spec.d * 0.15, TAPE, 0, spec.h + 0.006, 0);

    // Shipping label on the front face.
    equipBox(
      factory,
      box,
      spec.w * 0.3,
      spec.h * 0.34,
      0.004,
      PAPER,
      spec.w * 0.14,
      spec.h * 0.5,
      spec.d / 2 + 0.003,
    );

    box.position.set(spec.x, baseY, spec.z);
    box.rotation.y = spec.ry;
    box.visible = false;
    group.add(box);
    boxes.push({
      root: box,
      baseX: spec.x,
      baseY,
      baseZ: spec.z,
      baseRotX: 0,
      baseRotY: spec.ry,
      baseRotZ: 0,
      state: STACK_HIDDEN,
      timer: 0,
    });
    baseY += spec.h + 0.003;
  }

  group.visible = false;
  return { group, boxes };
}

function buildHandsGear(factory: PrimitiveFactory, backpack: boolean): GearVisual {
  const group = new THREE.Group();
  group.name = backpack ? 'equipment-backpack' : 'equipment-hands';
  const leftHand = buildHand(factory, -1);
  const rightHand = buildHand(factory, 1);
  group.add(leftHand, rightHand);

  // Relaxed walk pose: hands hang near the lower corners of the view.
  const restPose: HandPosePair = {
    left: makePose(-0.36, -0.235, -0.46, -1.32, 0.28, -0.16),
    right: makePose(0.36, -0.235, -0.46, -1.32, -0.28, 0.16),
  };
  // Carry pose: both palms under the stack, elbows in. The wrists sit at
  // roughly 81% of the way down the 62-degree view so the hands read clearly
  // while the stack (mounted a little further out) stays below the reticle.
  const carryPose: HandPosePair = {
    left: makePose(-0.3, -0.268, -0.55, 0.1, 0.2, 0.12),
    right: makePose(-0.03, -0.268, -0.55, 0.1, -0.18, -0.1),
  };
  applyPose(leftHand, restPose.left);
  applyPose(rightHand, restPose.right);

  if (backpack) {
    for (const side of [-1, 1] as const) {
      const strap = equipBox(
        factory,
        group,
        0.056,
        0.2,
        0.03,
        NAVY,
        side * 0.315,
        -0.198,
        -0.44,
      );
      strap.rotation.z = side * 0.14;
      strap.rotation.x = -0.16;
      const adjuster = equipBox(
        factory,
        group,
        0.066,
        0.03,
        0.038,
        0x1f2a37,
        side * 0.305,
        -0.275,
        -0.435,
      );
      adjuster.rotation.z = side * 0.14;
    }
  }

  return {
    group,
    leftHand,
    rightHand,
    stackMount: new THREE.Vector3(-0.16, -0.253, -0.62),
    stackYaw: 0,
    restPose,
    carryPose,
    needles: [],
  };
}

function buildTrolleyGear(factory: PrimitiveFactory): GearVisual {
  const group = new THREE.Group();
  group.name = 'equipment-trolley';
  const handle = new THREE.Group();
  group.add(handle);

  const bar = equipMesh(
    handle,
    factory.cylinderGeometry(0.018, 0.018, 0.56, 8),
    factory.standard(METAL, { roughness: 0.55, metalness: 0.35 }),
    0,
    -0.212,
    -0.47,
  );
  bar.rotation.z = Math.PI / 2;
  for (const side of [-1, 1] as const) {
    const grip = equipMesh(
      handle,
      factory.cylinderGeometry(0.028, 0.028, 0.12, 8),
      factory.standard(RUBBER, { roughness: 0.95 }),
      side * 0.235,
      -0.212,
      -0.47,
    );
    grip.rotation.z = Math.PI / 2;
    addStrut(
      factory,
      handle,
      new THREE.Vector3(side * 0.235, -0.224, -0.46),
      new THREE.Vector3(side * 0.2, -0.56, -0.32),
      0.017,
      METAL,
    );
    addStrut(
      factory,
      group,
      new THREE.Vector3(side * 0.2, -0.56, -0.32),
      new THREE.Vector3(side * 0.225, -0.37, -0.58),
      0.014,
      METAL,
    );
  }
  addStrut(
    factory,
    group,
    new THREE.Vector3(-0.2, -0.4, -0.5),
    new THREE.Vector3(0.2, -0.4, -0.5),
    0.012,
    METAL,
  );
  equipBox(factory, group, 0.55, 0.028, 0.37, WOOD, 0, -0.34, -0.6);
  equipBox(factory, group, 0.55, 0.05, 0.02, 0x6d4527, 0, -0.322, -0.79);

  const leftHand = buildHand(factory, -1);
  const rightHand = buildHand(factory, 1);
  leftHand.position.set(-0.235, -0.205, -0.395);
  leftHand.rotation.set(-1.05, 0.08, 0.18);
  rightHand.position.set(0.235, -0.205, -0.395);
  rightHand.rotation.set(-1.05, -0.08, -0.18);
  handle.add(leftHand, rightHand);

  return {
    group,
    leftHand,
    rightHand,
    stackMount: new THREE.Vector3(0, -0.324, -0.6),
    stackYaw: 0,
    steer: handle,
    steerAxis: 'y',
    steerAmount: 0.05,
    needles: [],
    grabBase: rightHand.position.clone(),
    grabOffset: new THREE.Vector3(0.01, -0.045, 0.05),
  };
}

function buildBikeGear(factory: PrimitiveFactory, kit: GaugeKit): GearVisual {
  const group = new THREE.Group();
  group.name = 'equipment-bicycle';

  const bars = new THREE.Group();
  bars.position.set(0, -0.205, -0.44);
  group.add(bars);
  const bar = equipMesh(
    bars,
    factory.cylinderGeometry(0.016, 0.016, 0.62, 8),
    factory.standard(METAL, { roughness: 0.5, metalness: 0.4 }),
    0,
    0,
    0,
  );
  bar.rotation.z = Math.PI / 2;

  for (const side of [-1, 1] as const) {
    const grip = equipMesh(
      bars,
      factory.cylinderGeometry(0.025, 0.025, 0.115, 8),
      factory.standard(RUBBER, { roughness: 0.95 }),
      side * 0.245,
      0,
      0,
    );
    grip.rotation.z = Math.PI / 2;
    const lever = equipBox(
      factory,
      bars,
      0.07,
      0.012,
      0.014,
      0xc6ccd2,
      side * 0.165,
      -0.028,
      -0.042,
    );
    lever.rotation.z = side * 0.35;
  }
  addStrut(
    factory,
    bars,
    new THREE.Vector3(0, 0.005, 0.012),
    new THREE.Vector3(0, -0.22, 0.06),
    0.024,
    METAL,
  );
  const bell = equipMesh(
    bars,
    factory.sphereGeometry(0.027, 8, 6),
    factory.standard(0xd8b06a, { roughness: 0.5, metalness: 0.3 }),
    -0.185,
    0.036,
    0.012,
  );
  bell.scale.y = 0.8;

  const speedo = buildGauge(factory, kit, 0.032);
  speedo.group.position.set(-0.075, 0.052, 0.018);
  bars.add(speedo.group);

  const leftHand = buildHand(factory, -1);
  const rightHand = buildHand(factory, 1);
  leftHand.position.set(-0.245, 0.004, 0.012);
  leftHand.rotation.set(-1.22, 0.12, 0.16);
  rightHand.position.set(0.245, 0.004, 0.012);
  rightHand.rotation.set(-1.22, -0.12, -0.16);
  bars.add(leftHand, rightHand);

  const basket = new THREE.Group();
  group.add(basket);
  equipBox(factory, basket, 0.4, 0.026, 0.28, WICKER, 0, -0.335, -0.63);
  equipBox(factory, basket, 0.4, 0.1, 0.02, WICKER, 0, -0.284, -0.77);
  equipBox(factory, basket, 0.4, 0.1, 0.02, WICKER, 0, -0.284, -0.49);
  equipBox(factory, basket, 0.02, 0.1, 0.26, WICKER, -0.2, -0.284, -0.63);
  equipBox(factory, basket, 0.02, 0.1, 0.26, WICKER, 0.2, -0.284, -0.63);
  equipBox(factory, basket, 0.42, 0.018, 0.022, 0xb07a44, 0, -0.232, -0.77);
  equipBox(factory, basket, 0.42, 0.018, 0.022, 0xb07a44, 0, -0.232, -0.49);
  equipBox(factory, basket, 0.022, 0.018, 0.3, 0xb07a44, -0.21, -0.232, -0.63);
  equipBox(factory, basket, 0.022, 0.018, 0.3, 0xb07a44, 0.21, -0.232, -0.63);

  return {
    group,
    leftHand,
    rightHand,
    stackMount: new THREE.Vector3(0, -0.322, -0.63),
    stackYaw: 0,
    steer: bars,
    steerAxis: 'y',
    steerAmount: 0.1,
    needles: [{ node: speedo.needle, start: NEEDLE_START, sweep: NEEDLE_SWEEP }],
    grabBase: rightHand.position.clone(),
    grabOffset: new THREE.Vector3(0.01, -0.05, 0.05),
  };
}

function buildScooterGear(factory: PrimitiveFactory, kit: GaugeKit): GearVisual {
  const group = new THREE.Group();
  group.name = 'equipment-scooter';

  const bars = new THREE.Group();
  bars.position.set(0, -0.19, -0.42);
  group.add(bars);
  const bar = equipMesh(
    bars,
    factory.cylinderGeometry(0.017, 0.017, 0.72, 8),
    factory.standard(METAL, { roughness: 0.5, metalness: 0.4 }),
    0,
    0,
    0,
  );
  bar.rotation.z = Math.PI / 2;

  for (const side of [-1, 1] as const) {
    const grip = equipMesh(
      bars,
      factory.cylinderGeometry(0.027, 0.027, 0.13, 8),
      factory.standard(RUBBER, { roughness: 0.95 }),
      side * 0.3,
      0,
      0,
    );
    grip.rotation.z = Math.PI / 2;
    addStrut(
      factory,
      bars,
      new THREE.Vector3(side * 0.3, 0.008, 0),
      new THREE.Vector3(side * 0.38, 0.075, 0.018),
      0.009,
      METAL,
    );
    const mirror = equipBox(
      factory,
      bars,
      0.07,
      0.05,
      0.02,
      DARK,
      side * 0.385,
      0.082,
      0.02,
    );
    mirror.rotation.y = side * 0.22;
  }
  addStrut(
    factory,
    bars,
    new THREE.Vector3(0, 0.005, 0.012),
    new THREE.Vector3(0, -0.24, 0.07),
    0.026,
    METAL,
  );

  const screen = buildGauge(factory, kit, 0.036);
  screen.group.position.set(-0.115, 0.032, 0.018);
  bars.add(screen.group);

  const leftHand = buildHand(factory, -1);
  const rightHand = buildHand(factory, 1);
  leftHand.position.set(-0.3, 0.004, 0.014);
  leftHand.rotation.set(-1.2, 0.12, 0.18);
  rightHand.position.set(0.3, 0.004, 0.014);
  rightHand.rotation.set(-1.2, -0.12, -0.18);
  bars.add(leftHand, rightHand);

  // Front shield and delivery basket.
  equipBox(factory, group, 0.26, 0.16, 0.03, 0x3d4a56, 0, -0.335, -0.52);
  const basket = new THREE.Group();
  group.add(basket);
  equipBox(factory, basket, 0.46, 0.028, 0.3, WICKER, 0, -0.35, -0.65);
  equipBox(factory, basket, 0.46, 0.11, 0.022, WICKER, 0, -0.295, -0.8);
  equipBox(factory, basket, 0.46, 0.11, 0.022, WICKER, 0, -0.295, -0.5);
  equipBox(factory, basket, 0.022, 0.11, 0.28, WICKER, -0.23, -0.295, -0.65);
  equipBox(factory, basket, 0.022, 0.11, 0.28, WICKER, 0.23, -0.295, -0.65);
  equipBox(factory, basket, 0.48, 0.02, 0.024, 0xb07a44, 0, -0.238, -0.8);
  equipBox(factory, basket, 0.48, 0.02, 0.024, 0xb07a44, 0, -0.238, -0.5);
  equipBox(factory, basket, 0.024, 0.02, 0.32, 0xb07a44, -0.24, -0.238, -0.65);
  equipBox(factory, basket, 0.024, 0.02, 0.32, 0xb07a44, 0.24, -0.238, -0.65);

  return {
    group,
    leftHand,
    rightHand,
    stackMount: new THREE.Vector3(0, -0.336, -0.65),
    stackYaw: 0,
    steer: bars,
    steerAxis: 'y',
    steerAmount: 0.12,
    needles: [{ node: screen.needle, start: NEEDLE_START, sweep: NEEDLE_SWEEP }],
    grabBase: rightHand.position.clone(),
    grabOffset: new THREE.Vector3(0.01, -0.05, 0.05),
  };
}

function buildVanGear(factory: PrimitiveFactory, kit: GaugeKit): GearVisual {
  const group = new THREE.Group();
  group.name = 'equipment-van';

  const wheelTilt = new THREE.Group();
  wheelTilt.position.set(0, -0.245, -0.5);
  wheelTilt.rotation.x = -0.52;
  group.add(wheelTilt);
  const spin = new THREE.Group();
  wheelTilt.add(spin);

  equipMesh(
    spin,
    factory.torusGeometry(0.195, 0.023),
    factory.standard(0x262d33, { roughness: 0.7 }),
    0,
    0,
    0,
  );
  equipBox(factory, spin, 0.34, 0.024, 0.014, 0x39434b, 0, 0, 0.002);
  equipBox(factory, spin, 0.024, 0.3, 0.014, 0x39434b, 0, -0.02, 0.002);
  const hub = equipMesh(
    spin,
    factory.cylinderGeometry(0.05, 0.05, 0.045, 10),
    factory.standard(0x4d5861, { metalness: 0.35, roughness: 0.5 }),
    0,
    0,
    0.012,
  );
  hub.rotation.x = Math.PI / 2;

  const leftHand = buildHand(factory, -1);
  leftHand.position.set(-0.195, 0, 0.028);
  leftHand.rotation.set(-0.62, 0.12, -0.95);
  spin.add(leftHand);
  const rightHand = buildHand(factory, 1);
  rightHand.position.set(0.195, 0, 0.028);
  rightHand.rotation.set(-0.62, -0.12, 0.95);
  spin.add(rightHand);

  addStrut(
    factory,
    group,
    new THREE.Vector3(0, -0.245, -0.51),
    new THREE.Vector3(0, -0.185, -0.62),
    0.032,
    0x1d252b,
  );

  const dash = new THREE.Group();
  dash.position.set(0, -0.2, -0.64);
  dash.rotation.x = -0.38;
  group.add(dash);
  equipBox(factory, dash, 0.92, 0.15, 0.03, 0x2b333a, 0, 0, 0);
  equipBox(factory, dash, 0.95, 0.036, 0.075, 0x171d22, 0, 0.092, 0.014);
  const speedGauge = buildGauge(factory, kit, 0.066);
  speedGauge.group.position.set(-0.235, -0.005, 0.018);
  dash.add(speedGauge.group);
  const cargoDisplay = buildCargoPips(factory, kit, 0.17, 0.07);
  cargoDisplay.group.position.set(0.235, -0.005, 0.018);
  dash.add(cargoDisplay.group);
  for (let lamp = 0; lamp < 3; lamp += 1) {
    equipBox(
      factory,
      dash,
      0.014,
      0.014,
      0.006,
      lamp === 0 ? 0x5fd18d : AMBER,
      -0.35 + lamp * 0.03,
      0.052,
      0.02,
    );
  }

  return {
    group,
    leftHand,
    rightHand,
    stackMount: null,
    steer: spin,
    steerAxis: 'z',
    steerAmount: 0.55,
    needles: [{ node: speedGauge.needle, start: NEEDLE_START, sweep: NEEDLE_SWEEP }],
    pips: cargoDisplay.pips,
    grabBase: rightHand.position.clone(),
    grabOffset: new THREE.Vector3(0.02, -0.06, 0.06),
  };
}

function buildTruckGear(factory: PrimitiveFactory, kit: GaugeKit): GearVisual {
  const group = new THREE.Group();
  group.name = 'equipment-truck';

  const wheelTilt = new THREE.Group();
  wheelTilt.position.set(0, -0.27, -0.5);
  wheelTilt.rotation.x = -0.72;
  group.add(wheelTilt);
  const spin = new THREE.Group();
  wheelTilt.add(spin);

  equipMesh(
    spin,
    factory.torusGeometry(0.245, 0.028),
    factory.standard(0x22282d, { roughness: 0.72 }),
    0,
    0,
    0,
  );
  equipBox(factory, spin, 0.44, 0.03, 0.016, 0x3d474f, 0, 0, 0.002);
  equipBox(factory, spin, 0.03, 0.36, 0.016, 0x3d474f, 0, -0.02, 0.002);
  equipBox(factory, spin, 0.03, 0.26, 0.016, 0x3d474f, -0.13, 0.13, 0.002);
  const hub = equipMesh(
    spin,
    factory.cylinderGeometry(0.06, 0.06, 0.05, 10),
    factory.standard(0x525d66, { metalness: 0.4, roughness: 0.45 }),
    0,
    0,
    0.014,
  );
  hub.rotation.x = Math.PI / 2;

  const leftHand = buildHand(factory, -1);
  leftHand.position.set(-0.245, 0, 0.034);
  leftHand.rotation.set(-0.55, 0.14, -0.95);
  spin.add(leftHand);
  const rightHand = buildHand(factory, 1);
  rightHand.position.set(0.245, 0, 0.034);
  rightHand.rotation.set(-0.55, -0.14, 0.95);
  spin.add(rightHand);

  addStrut(
    factory,
    group,
    new THREE.Vector3(0, -0.27, -0.52),
    new THREE.Vector3(0, -0.19, -0.67),
    0.036,
    0x1b2227,
  );

  const dash = new THREE.Group();
  dash.position.set(0, -0.17, -0.68);
  dash.rotation.x = -0.32;
  group.add(dash);
  equipBox(factory, dash, 1.0, 0.17, 0.034, 0x2a3138, 0, 0, 0);
  equipBox(factory, dash, 1.03, 0.042, 0.085, 0x161c21, 0, 0.104, 0.016);
  const speedGauge = buildGauge(factory, kit, 0.076);
  speedGauge.group.position.set(-0.29, -0.005, 0.02);
  dash.add(speedGauge.group);
  const airGauge = buildGauge(factory, kit, 0.052);
  airGauge.group.position.set(0.345, -0.005, 0.02);
  dash.add(airGauge.group);
  const cargoDisplay = buildCargoPips(factory, kit, 0.18, 0.075);
  cargoDisplay.group.position.set(0.09, -0.005, 0.02);
  dash.add(cargoDisplay.group);
  for (let lamp = 0; lamp < 4; lamp += 1) {
    equipBox(
      factory,
      dash,
      0.016,
      0.016,
      0.006,
      lamp === 0 ? 0x5fd18d : lamp === 1 ? 0xe2604a : AMBER,
      -0.42 + lamp * 0.026,
      0.06,
      0.022,
    );
  }

  return {
    group,
    leftHand,
    rightHand,
    stackMount: null,
    steer: spin,
    steerAxis: 'z',
    steerAmount: 0.62,
    needles: [
      { node: speedGauge.needle, start: NEEDLE_START, sweep: NEEDLE_SWEEP },
      { node: airGauge.needle, start: NEEDLE_START, sweep: NEEDLE_SWEEP * 0.55 },
    ],
    pips: cargoDisplay.pips,
    grabBase: rightHand.position.clone(),
    grabOffset: new THREE.Vector3(0.02, -0.065, 0.07),
  };
}

/**
 * Builds the camera-space equipment rig.
 *
 * The returned animator is deliberately stateful: it detects count changes
 * between calls to trigger pickup/drop beats and eases gear swaps, so it must
 * be fed every rendered frame in order. Invalid inputs are sanitized.
 */
export function buildEquipment(
  camera: THREE.PerspectiveCamera,
  factory: PrimitiveFactory,
): (gear: number, count: number, speed: number, timeSeconds: number, handling?: number, finish?: string) => void {
  // Parcels and wrists sit ~0.5 m from the eye; a 0.05 near plane keeps them
  // clipping-free even at portrait field-of-view.
  camera.near = 0.05;
  camera.updateProjectionMatrix();

  const root = new THREE.Group();
  root.name = 'first-person-equipment';
  camera.add(root);

  const kit: GaugeKit = {
    dial: factory.basic(0x0c1319, { toneMapped: false }),
    ring: factory.basic(0x7d878f, { toneMapped: false }),
    tick: factory.basic(0xb9c3ca, { toneMapped: false }),
    needle: factory.basic(0xf3b53f, { toneMapped: false }),
    pipOn: factory.basic(0xf3b53f, { toneMapped: false }),
    pipOff: factory.basic(0x243038, { toneMapped: false }),
  };

  const gears: GearVisual[] = [
    buildHandsGear(factory, false),
    buildHandsGear(factory, true),
    buildTrolleyGear(factory),
    buildBikeGear(factory, kit),
    buildScooterGear(factory, kit),
    buildVanGear(factory, kit),
    buildTruckGear(factory, kit),
  ];
  for (const visual of gears) {
    visual.group.visible = false;
    root.add(visual.group);
  }

  const cargo = buildParcelStack(factory);
  root.add(cargo.group);
  const parcels = cargo.boxes.map(({root}) => {
    const [body, tape, band] = root.children as THREE.Mesh[];
    const original = [body.material, tape.material, band.material];
    const seal = factory.cylinder(.022,.022,.009,10,0x991912,NO_SHADOWS);
    seal.position.y = tape.position.y+.009;
    seal.visible = false;
    root.add(seal);
    return {body,tape,band,seal,original};
  });
  let lastFinish = '';

  const leftSleeve = buildSleeve(factory);
  const rightSleeve = buildSleeve(factory);
  root.add(leftSleeve, rightSleeve);

  const leftShoulder = new THREE.Vector3(-0.35, -0.53, -0.1);
  const rightShoulder = new THREE.Vector3(0.35, -0.53, -0.1);
  const tmpWrist = new THREE.Vector3();
  const tmpArm = new THREE.Vector3();

  const resetBox = (box: ParcelBox): void => {
    box.root.position.set(box.baseX, box.baseY, box.baseZ);
    box.root.rotation.set(box.baseRotX, box.baseRotY, box.baseRotZ);
    box.root.scale.setScalar(1);
  };

  let activeGear = 0;
  let firstCall = true;
  let lastCount = 0;
  let shownDesired = 0;
  let gearIntro = 1;
  let carryBlend = 0;
  let grabTimer = 0;
  let bumpTimer = 0;
  let steerState = 0;
  let bobPhase = 0;
  let lastTime: number | null = null;

  gears[0]!.group.visible = true;

  const syncStack = (desired: number, instant: boolean): void => {
    for (let index = 0; index < cargo.boxes.length; index += 1) {
      const box = cargo.boxes[index]!;
      if (instant) {
        const visible = index < desired;
        box.state = visible ? STACK_SHOWN : STACK_HIDDEN;
        box.timer = 0;
        box.root.visible = visible;
        resetBox(box);
        continue;
      }
      if (index < desired && index >= shownDesired) {
        box.state = STACK_ENTERING;
        box.timer = -index * .065;
        box.root.visible = true;
        resetBox(box);
      } else if (index >= desired && index < shownDesired) {
        box.state = STACK_LEAVING;
        box.timer = 0;
        box.root.visible = true;
      }
    }
    shownDesired = desired;
  };

  const updateSleeve = (
    sleeve: THREE.Mesh,
    shoulder: THREE.Vector3,
    hand: THREE.Object3D,
  ): void => {
    hand.getWorldPosition(tmpWrist);
    root.worldToLocal(tmpWrist);
    tmpArm.subVectors(tmpWrist, shoulder);
    const length = tmpArm.length();
    if (length < 0.02) {
      sleeve.visible = false;
      return;
    }
    sleeve.visible = true;
    sleeve.position.copy(shoulder).addScaledVector(tmpArm, 0.5);
    sleeve.scale.set(1, length, 1);
    sleeve.quaternion.setFromUnitVectors(WORLD_UP, tmpArm.normalize());
  };

  return (gear, count, speed, timeSeconds, handling = 0, finish = ''): void => {
    if (finish !== lastFinish) {
      lastFinish = finish;
      const palette = parcelPaint(finish);
      cargo.group.scale.set(
        finish === 'Oversized' ? 1.42 : finish === 'Heavy' ? 1.16 : 1,
        finish === 'Express' ? .72 : 1,
        finish === 'Oversized' ? 1.2 : 1,
      );
      for (const {body,tape,band,seal,original} of parcels) {
        body.material = finish ? factory.standard(palette.body,{metalness:palette.metalness}) : original[0];
        tape.material = finish ? factory.standard(palette.tape) : original[1];
        band.material = finish ? tape.material : original[2];
        seal.visible = finish === 'Last parcel';
      }
    }
    const gearIndex = Number.isFinite(gear)
      ? THREE.MathUtils.clamp(Math.floor(gear), 0, GEAR_COUNT - 1)
      : 0;
    const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    const safeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const now = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
    const dt = lastTime === null ? 0 : THREE.MathUtils.clamp(now - lastTime, 0, 0.1);
    lastTime = now;

    const visual = gears[gearIndex]!;
    const ratio = THREE.MathUtils.clamp(safeSpeed / TOP_SPEED_MPS[gearIndex]!, 0, 1);

    for (let index = 0; index < GEAR_COUNT; index += 1) {
      gears[index]!.group.visible = index === gearIndex;
    }
    if (gearIndex !== activeGear) {
      activeGear = gearIndex;
      gearIntro = 0;
      steerState = 0;
    }
    gearIntro = Math.min(1, gearIntro + dt / GEAR_INTRO_SECONDS);
    const introEase = 1 - Math.pow(1 - gearIntro, 3);
    const gearDrop = -(1 - introEase) * 0.14;
    visual.group.position.y = gearDrop;

    // Pickup/drop detection drives every gear's loading beat.
    const desiredBoxes = Math.min(safeCount, gearIndex === 1 ? MAX_STACK_BOXES : 3);
    if (firstCall) {
      syncStack(desiredBoxes, true);
    } else if (safeCount !== lastCount) {
      grabTimer = GRAB_SECONDS;
      bumpTimer = BUMP_SECONDS;
      syncStack(desiredBoxes, false);
    }
    lastCount = safeCount;

    grabTimer = Math.max(0, grabTimer - dt);
    bumpTimer = Math.max(0, bumpTimer - dt);
    const grabProgress = grabTimer > 0 ? 1 - grabTimer / GRAB_SECONDS : 0;
    const grabPulse = grabTimer > 0 ? Math.sin(grabProgress * Math.PI) : 0;
    const bumpProgress = bumpTimer > 0 ? 1 - bumpTimer / BUMP_SECONDS : 0;
    const bump = bumpTimer > 0 ? Math.sin(bumpProgress * Math.PI) : 0;

    bobPhase += dt * (2.2 + ratio * 8.5);

    // Arms: on-foot gears blend from a relaxed hang to holding the parcel
    // stack; driving gears keep their hands on the controls and only dip the
    // right hand for the grab beat.
    const carryTarget = gearIndex <= 1 && safeCount > 0 ? 1 : 0;
    carryBlend = damp(carryBlend, carryTarget, 10, dt);
    const restPose = visual.restPose;
    const carryPose = visual.carryPose;
    const grabBase = visual.grabBase;
    const grabOffset = visual.grabOffset;
    if (restPose && carryPose) {
      const sway = Math.sin(bobPhase * 0.5) * 0.0016 * carryBlend;
      const walkSwing = (1 - carryBlend) * (0.006 + 0.022 * ratio);
      const swing = Math.sin(bobPhase) * walkSwing;
      const poses: Array<readonly [THREE.Group, HandPose, HandPose]> = [
        [visual.leftHand, restPose.left, carryPose.left],
        [visual.rightHand, restPose.right, carryPose.right],
      ];
      for (let index = 0; index < poses.length; index += 1) {
        const [hand, rest, carry] = poses[index]!;
        hand.position.lerpVectors(rest.position, carry.position, carryBlend);
        hand.position.y += sway;
        hand.position.z += index === 0 ? swing : -swing;
        hand.quaternion.slerpQuaternions(rest.quaternion, carry.quaternion, carryBlend);
      }
    } else if (grabBase && grabOffset) {
      visual.rightHand.position.copy(grabBase).addScaledVector(grabOffset, grabPulse);
    }

    // Slow steering wave, scaled by how fast the courier is actually going.
    const steerWave =
      Math.sin(now * 0.53 + gearIndex * 1.7) * 0.65 + Math.sin(now * 0.227 + 1.3) * 0.35;
    steerState = damp(steerState, steerWave * (0.25 + 0.75 * ratio), 4.5, dt);
    const steer = visual.steer;
    const steerAxis = visual.steerAxis;
    if (steer && steerAxis) {
      const amount = visual.steerAmount ?? 0;
      if (steerAxis === 'x') steer.rotation.x = steerState * amount;
      else if (steerAxis === 'y') steer.rotation.y = steerState * amount;
      else steer.rotation.z = steerState * amount;
    }

    // Gauges: speed needle sweep plus a little engine/road jitter.
    for (const needle of visual.needles) {
      const jitter = Math.sin(now * 29 + needle.start) * 0.012 * ratio;
      needle.node.rotation.z = needle.start - ratio * needle.sweep + jitter;
    }
    const pips = visual.pips;
    if (pips) {
      const capacity = GEAR_CAPACITY[gearIndex]!;
      const filled =
        safeCount <= 0
          ? 0
          : Math.max(
              1,
              Math.min(pips.length, Math.round((safeCount / capacity) * pips.length)),
            );
      for (let index = 0; index < pips.length; index += 1) {
        const pip = pips[index]!;
        pip.material = index < filled ? kit.pipOn : kit.pipOff;
        pip.scale.y = 1 + grabPulse * 0.28;
      }
    }

    // Parcel stack: enter/leave beats, then mount it on the active gear.
    for (let index = 0; index < cargo.boxes.length; index += 1) {
      const box = cargo.boxes[index]!;
      if (box.state === STACK_ENTERING) {
        box.timer += dt * (1 + handling * .4);
        if (box.timer < 0) { box.root.visible = false; continue; }
        box.root.visible = true;
        const progress = Math.min(1, box.timer / STACK_ENTER_SECONDS);
        const ease = 1 - Math.pow(1 - progress, 3);
        box.root.position.set(box.baseX, box.baseY - (1 - ease) * 0.2, box.baseZ);
        box.root.scale.setScalar(0.78 + 0.22 * ease);
        box.root.rotation.set(box.baseRotX - (1 - ease) * 0.5, box.baseRotY, box.baseRotZ);
        if (progress >= 1) {
          box.state = STACK_SHOWN;
          resetBox(box);
        }
      } else if (box.state === STACK_LEAVING) {
        box.timer += dt * (1 + handling * .4);
        const progress = Math.min(1, box.timer / STACK_LEAVE_SECONDS);
        const ease = progress * progress;
        box.root.position.set(box.baseX, box.baseY - ease * 0.24, box.baseZ);
        box.root.rotation.set(box.baseRotX + ease * 1.2, box.baseRotY, box.baseRotZ);
        if (progress >= 1) {
          box.state = STACK_HIDDEN;
          box.root.visible = false;
          resetBox(box);
        }
      } else if (box.state === STACK_SHOWN) {
        box.root.position.y = box.baseY + Math.sin(now * 1.9 + index) * 0.0008;
      }
    }

    const carrySway = gearIndex <= 1 ? Math.sin(bobPhase * 0.5) * 0.0016 * carryBlend : 0;
    if (visual.stackMount) {
      cargo.group.position.set(
        visual.stackMount.x,
        visual.stackMount.y + gearDrop + carrySway - (gearIndex === 1 ? .036 : 0),
        visual.stackMount.z,
      );
      cargo.group.rotation.set(0, visual.stackYaw ?? 0, 0);
    }
    let anyBoxVisible = false;
    for (const box of cargo.boxes) {
      if (box.root.visible) anyBoxVisible = true;
    }
    cargo.group.visible = visual.stackMount !== null && anyBoxVisible;

    // Body bob, load "thump" and a slight lateral sway while moving.
    root.position.y = -Math.abs(Math.sin(bobPhase)) * (0.002 + 0.005 * ratio) - bump * 0.012;
    root.position.x = Math.sin(bobPhase * 0.5) * 0.0035 * ratio;
    root.rotation.z = Math.sin(bobPhase * 0.5) * 0.005 * ratio;
    root.rotation.x = bump * 0.012;

    // Narrow/portrait viewports get a tighter hand spread so wrists stay on
    // screen; the centre of the view stays empty at every aspect ratio.
    const aspect = Number.isFinite(camera.aspect) && camera.aspect > 0 ? camera.aspect : 1.6;
    root.scale.x = THREE.MathUtils.clamp(aspect / 1.6, 0.72, 1);

    // Re-fit the forearm sleeves to wherever the hands ended up this frame.
    camera.updateMatrixWorld();
    root.updateMatrixWorld(true);
    updateSleeve(leftSleeve, leftShoulder, visual.leftHand);
    updateSleeve(rightSleeve, rightShoulder, visual.rightHand);

    firstCall = false;
  };
}
