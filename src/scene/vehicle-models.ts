import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';

/**
 * Primitives-only 3D models for the two shift vehicles.
 *
 * Both models are authored in the shared +Z-forward convention: the cart layer
 * applies `rotation.y = snapshot.cart.headingRad`, so the model's nose points
 * along its direction of travel. Every model is built exactly once at scene
 * creation; the cart layer toggles `group.visible` to swap vehicles and spins
 * `wheels` around their local X axis for the rolling animation.
 *
 * The handcart keeps its milestone-1 silhouette (wide timber bed with painted
 * rails behind two big side wheels). The cargo bike is deliberately different
 * from the overhead camera: a narrow inline-wheel silhouette with a teal frame,
 * spoked wheels, handlebars and saddle, plus a rear rack carrying the parcel
 * crate and a high-visibility flag so it reads instantly as a bicycle.
 */
export interface VehicleModel {
  /** Pose-driven root. The cart layer owns its position and heading. */
  readonly group: THREE.Group;
  /** Bob/lean container: frame, cargo and rider controls (not the wheels). */
  readonly body: THREE.Group;
  /** Wheel groups spun around their local X axis while the vehicle moves. */
  readonly wheels: readonly THREE.Group[];
  /** Wheel radius in metres; converts travelled distance into spin radians. */
  readonly wheelRadius: number;
  /** Uniform multiplier for the soft blob contact shadow. */
  readonly shadowScale: number;
}

const FORWARD_AXIS = new THREE.Vector3(0, 0, 1);

const HANDCART_WHEEL_RADIUS = 0.62;
const HANDCART_WHEEL_WIDTH = 0.15;

const BIKE_WHEEL_RADIUS = 0.45;

type Point3 = readonly [number, number, number];

function addAt(parent: THREE.Object3D, mesh: THREE.Mesh, x: number, y: number, z: number): THREE.Mesh {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** Adds a box-shaped tube spanning two local points (frame tubes, struts, ...). */
function addTube(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  from: Point3,
  to: Point3,
  width: number,
  material: THREE.Material,
): THREE.Mesh {
  const start = new THREE.Vector3(from[0], from[1], from[2]);
  const direction = new THREE.Vector3(to[0], to[1], to[2]).sub(start);
  const length = direction.length();
  direction.normalize();
  const mesh = new THREE.Mesh(factory.boxGeometry(width, width, length), material);
  mesh.position.copy(start).addScaledVector(direction, length / 2);
  mesh.quaternion.setFromUnitVectors(FORWARD_AXIS, direction);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Milestone-1 solid wheel: chunky timber-cart tyre, brass hub and spokes. */
function buildHandcartWheel(factory: PrimitiveFactory): THREE.Group {
  const group = new THREE.Group();

  const tyre = new THREE.Mesh(
    factory.cylinderGeometry(HANDCART_WHEEL_RADIUS, HANDCART_WHEEL_RADIUS, HANDCART_WHEEL_WIDTH, 16),
    factory.standard(0x2f3334, { roughness: 0.85 }),
  );
  tyre.rotation.z = Math.PI / 2;
  tyre.castShadow = true;
  tyre.receiveShadow = true;
  group.add(tyre);

  const hub = new THREE.Mesh(
    factory.cylinderGeometry(0.16, 0.16, HANDCART_WHEEL_WIDTH + 0.05, 8),
    factory.standard(0xd8b06a, { roughness: 0.55, metalness: 0.35 }),
  );
  hub.rotation.z = Math.PI / 2;
  hub.castShadow = true;
  group.add(hub);

  const spokeGeometry = factory.boxGeometry(0.07, 1.02, 0.07);
  const spokeMaterial = factory.standard(0x8a6a3d, { roughness: 0.9 });
  for (let spoke = 0; spoke < 3; spoke += 1) {
    const mesh = new THREE.Mesh(spokeGeometry, spokeMaterial);
    mesh.rotation.x = (spoke * Math.PI) / 3;
    mesh.castShadow = true;
    group.add(mesh);
  }

  return group;
}

/**
 * Builds the milestone-1 handcart. The high wooden bed and painted rails stay
 * exactly as authored so the existing look is preserved.
 */
export function buildHandcartModel(factory: PrimitiveFactory): VehicleModel {
  const group = new THREE.Group();
  group.name = 'handcart';
  const body = new THREE.Group();
  body.name = 'handcart-body';
  group.add(body);

  const timber = 0xb07a44;
  const painted = 0xc75b45;
  const darkWood = 0x7a4f2c;

  const bed = factory.boxGeometry(1.9, 0.22, 3.0);
  addAt(body, new THREE.Mesh(bed, factory.standard(timber, { roughness: 0.9 })), 0, 0.72, 0);

  const railGeometry = factory.boxGeometry(0.16, 0.58, 2.82);
  addAt(body, new THREE.Mesh(railGeometry, factory.standard(painted, { roughness: 0.8 })), -0.98, 1.06, 0);
  addAt(body, new THREE.Mesh(railGeometry, factory.standard(painted, { roughness: 0.8 })), 0.98, 1.06, 0);

  const endRailGeometry = factory.boxGeometry(1.96, 0.54, 0.16);
  addAt(body, new THREE.Mesh(endRailGeometry, factory.standard(painted, { roughness: 0.8 })), 0, 1.04, -1.46);
  addAt(body, new THREE.Mesh(endRailGeometry, factory.standard(painted, { roughness: 0.8 })), 0, 1.04, 1.46);

  const postGeometry = factory.boxGeometry(0.14, 0.62, 0.14);
  for (const x of [-0.92, 0.92]) {
    for (const z of [-1.4, 1.4]) {
      addAt(body, new THREE.Mesh(postGeometry, factory.standard(painted, { roughness: 0.8 })), x, 1.03, z);
    }
  }

  // Big side wheels, mounted so they spin around the cart's X axis.
  const wheels: THREE.Group[] = [];
  const wheelLeft = buildHandcartWheel(factory);
  wheelLeft.position.set(-1.02, HANDCART_WHEEL_RADIUS, 0.05);
  group.add(wheelLeft);
  wheels.push(wheelLeft);
  const wheelRight = buildHandcartWheel(factory);
  wheelRight.position.set(1.02, HANDCART_WHEEL_RADIUS, 0.05);
  group.add(wheelRight);
  wheels.push(wheelRight);

  // Pull handle at the front (+Z), angled up toward the courier.
  const handleGeometry = factory.boxGeometry(0.1, 0.1, 1.35);
  const handleMaterial = factory.standard(darkWood, { roughness: 0.85 });
  addAt(body, new THREE.Mesh(handleGeometry, handleMaterial), -0.72, 1.24, 2.08).rotation.x = -0.39;
  addAt(body, new THREE.Mesh(handleGeometry, handleMaterial), 0.72, 1.24, 2.08).rotation.x = -0.39;

  const gripGeometry = factory.cylinderGeometry(0.08, 0.08, 1.6, 8);
  const grip = new THREE.Mesh(gripGeometry, factory.standard(0x3a3f42, { roughness: 0.7 }));
  grip.rotation.z = Math.PI / 2;
  grip.position.set(0, 1.5, 2.7);
  grip.castShadow = true;
  body.add(grip);

  // Parcel crate riding on the bed.
  const parcel = new THREE.Group();
  const parcelBox = new THREE.Mesh(
    factory.boxGeometry(1.02, 0.78, 1.12),
    factory.standard(0xe8d3a3, { roughness: 0.94 }),
  );
  parcelBox.castShadow = true;
  parcelBox.receiveShadow = true;
  parcel.add(parcelBox);
  const twineMaterial = factory.standard(0xa8743e, { roughness: 0.9 });
  const twineLong = new THREE.Mesh(factory.boxGeometry(1.06, 0.82, 0.09), twineMaterial);
  twineLong.castShadow = true;
  parcel.add(twineLong);
  const twineShort = new THREE.Mesh(factory.boxGeometry(0.09, 0.82, 1.16), twineMaterial);
  twineShort.castShadow = true;
  parcel.add(twineShort);
  parcel.position.set(0, 1.26, -0.15);
  body.add(parcel);

  return {
    group,
    body,
    wheels,
    wheelRadius: HANDCART_WHEEL_RADIUS,
    shadowScale: 1,
  };
}

/**
 * Slim spoked bicycle wheel: torus tyre + rim, brass hub and eight spokes, with
 * its axle along local X so the cart layer can spin it with `rotation.x`.
 */
function buildSpokedWheel(factory: PrimitiveFactory): THREE.Group {
  const group = new THREE.Group();
  const tyreRadius = BIKE_WHEEL_RADIUS;

  // Torus geometries are authored in the XY plane, so rotate the axle onto X.
  const tyre = factory.torus(tyreRadius * 0.88, tyreRadius * 0.12, 0x26292b);
  tyre.rotation.y = Math.PI / 2;
  tyre.castShadow = true;
  group.add(tyre);

  const rim = factory.torus(tyreRadius * 0.77, tyreRadius * 0.03, 0xc9b18a);
  rim.rotation.y = Math.PI / 2;
  group.add(rim);

  const hub = new THREE.Mesh(
    factory.cylinderGeometry(tyreRadius * 0.16, tyreRadius * 0.16, tyreRadius * 0.24, 8),
    factory.standard(0xd8b06a, { roughness: 0.55, metalness: 0.35 }),
  );
  hub.rotation.z = Math.PI / 2;
  hub.castShadow = true;
  group.add(hub);

  const spokeGeometry = factory.boxGeometry(0.028, tyreRadius * 1.5, 0.028);
  const spokeMaterial = factory.standard(0x9aa3a6, { roughness: 0.6, metalness: 0.4 });
  for (let spoke = 0; spoke < 4; spoke += 1) {
    const mesh = new THREE.Mesh(spokeGeometry, spokeMaterial);
    mesh.rotation.x = (spoke * Math.PI) / 4;
    group.add(mesh);
  }

  return group;
}

/**
 * Builds the milestone-2 cargo bike from primitives only. Compact 3 m
 * silhouette: two inline spoked wheels, teal step-through-ish frame, swept
 * handlebars, saddle, rear rack with a wooden cargo crate (parcel on top),
 * headlamp, chainring and a high-viz safety flag for overhead readability.
 */
export function buildCargoBikeModel(factory: PrimitiveFactory): VehicleModel {
  const group = new THREE.Group();
  group.name = 'cargo-bike';
  const body = new THREE.Group();
  body.name = 'cargo-bike-body';
  group.add(body);

  const frameColor = 0x2f8c84;
  const frameMaterial = factory.standard(frameColor, { roughness: 0.5, metalness: 0.28 });
  const darkMetal = factory.standard(0x3a4044, { roughness: 0.5, metalness: 0.45 });
  const timber = 0xa9793f;
  const crateBand = 0x6d4a26;

  // Two inline wheels: a bicycle reads very differently from the handcart's
  // side-by-side wheels on the overhead camera.
  const wheels: THREE.Group[] = [];
  const rearWheel = buildSpokedWheel(factory);
  rearWheel.position.set(0, BIKE_WHEEL_RADIUS, -1.0);
  group.add(rearWheel);
  wheels.push(rearWheel);
  const frontWheel = buildSpokedWheel(factory);
  frontWheel.position.set(0, BIKE_WHEEL_RADIUS, 1.02);
  group.add(frontWheel);
  wheels.push(frontWheel);

  // Frame nodes (local metres, +Z toward the handlebars).
  const bottomBracket: Point3 = [0, 0.5, -0.1];
  const seatTop: Point3 = [0, 1.16, -0.56];
  const headTop: Point3 = [0, 1.2, 0.88];
  const headBottom: Point3 = [0, 0.98, 0.96];
  const rearHub: Point3 = [0, BIKE_WHEEL_RADIUS, -1.0];

  addTube(body, factory, bottomBracket, seatTop, 0.075, frameMaterial); // seat tube
  addTube(body, factory, headBottom, bottomBracket, 0.085, frameMaterial); // down tube
  addTube(body, factory, headTop, seatTop, 0.07, frameMaterial); // top tube
  addTube(body, factory, headBottom, headTop, 0.1, frameMaterial); // head tube

  for (const side of [-1, 1]) {
    addTube(body, factory, [side * 0.085, 0.5, -0.12], [side * 0.085, rearHub[1], rearHub[2]], 0.05, frameMaterial);
    addTube(body, factory, [side * 0.085, 1.12, -0.56], [side * 0.085, rearHub[1], rearHub[2]], 0.045, frameMaterial);
    addTube(body, factory, [side * 0.1, headBottom[1], headBottom[2]], [side * 0.1, BIKE_WHEEL_RADIUS, 1.02], 0.055, frameMaterial);
  }

  // Steering column, handlebar and cork grips.
  addTube(body, factory, headTop, [0, 1.42, 0.8], 0.06, darkMetal);
  const handlebar = factory.cylinder(0.035, 0.035, 0.78, 8, 0x2f3334, { roughness: 0.6, metalness: 0.3 });
  handlebar.rotation.z = Math.PI / 2;
  addAt(body, handlebar, 0, 1.45, 0.8);
  for (const side of [-1, 1]) {
    const grip = factory.cylinder(0.05, 0.05, 0.16, 8, 0x8a5a33, { roughness: 0.9 });
    grip.rotation.z = Math.PI / 2;
    addAt(body, grip, side * 0.36, 1.45, 0.8);
  }

  // Saddle on its seat post.
  addTube(body, factory, seatTop, [0, 1.3, -0.66], 0.05, darkMetal);
  const saddle = factory.box(0.34, 0.1, 0.52, 0x50331f, { roughness: 0.85 });
  saddle.rotation.x = -0.06;
  addAt(body, saddle, 0, 1.36, -0.66);

  // Rear cargo rack above the back wheel.
  addAt(body, factory.box(0.92, 0.07, 1.0, 0x3a4044, { roughness: 0.5, metalness: 0.45 }), 0, 0.96, -0.95);
  for (const side of [-1, 1]) {
    addTube(body, factory, [side * 0.34, 0.95, -0.52], [side * 0.34, 0.48, -1.0], 0.04, darkMetal);
  }

  // Timber cargo crate with metal bands and the parcel strapped on top.
  addAt(body, factory.box(0.82, 0.55, 0.82, timber, { roughness: 0.92 }), 0, 1.27, -0.92);
  for (const y of [1.12, 1.42]) {
    addAt(body, factory.box(0.87, 0.07, 0.87, crateBand, { roughness: 0.9 }), 0, y, -0.92);
  }
  addAt(body, factory.box(0.54, 0.34, 0.54, 0xe8d3a3, { roughness: 0.94 }), 0, 1.74, -0.92);
  const twineMaterial = factory.standard(0xa8743e, { roughness: 0.9 });
  addAt(body, new THREE.Mesh(factory.boxGeometry(0.58, 0.36, 0.06), twineMaterial), 0, 1.74, -0.92);
  addAt(body, new THREE.Mesh(factory.boxGeometry(0.06, 0.36, 0.58), twineMaterial), 0, 1.74, -0.92);

  // Headlamp at the front, chainring beside the bottom bracket, red tail lamp.
  const headlamp = factory.cylinder(0.1, 0.1, 0.14, 10, 0xffe6b0, {
    roughness: 0.4,
    emissive: 0xffb45c,
    emissiveIntensity: 1.2,
  });
  headlamp.rotation.x = Math.PI / 2;
  addAt(body, headlamp, 0, 0.95, 1.08);

  const chainring = factory.cylinder(0.17, 0.17, 0.04, 12, 0x8a9299, { metalness: 0.6, roughness: 0.4 });
  chainring.rotation.z = Math.PI / 2;
  addAt(body, chainring, -0.12, 0.5, -0.1);

  addAt(
    body,
    factory.box(0.14, 0.1, 0.06, 0xd8452f, {
      roughness: 0.45,
      emissive: 0xff5a3c,
      emissiveIntensity: 0.9,
    }),
    0,
    0.9,
    -1.47,
  );

  // High-visibility flag: the teal frame and orange pennant are the strongest
  // vehicle cues from the angled overhead camera.
  const flagPole = factory.cylinder(0.018, 0.018, 0.86, 6, 0x3a4044, { roughness: 0.5, metalness: 0.4 });
  addAt(body, flagPole, 0.34, 1.95, -1.22);
  addAt(body, factory.box(0.3, 0.2, 0.035, 0xe97f39, { roughness: 0.7 }), 0.51, 2.3, -1.22);

  return {
    group,
    body,
    wheels,
    wheelRadius: BIKE_WHEEL_RADIUS,
    shadowScale: 0.74,
  };
}
