import * as THREE from 'three';
import type { CartPhase, GameSnapshot, VehicleKind } from '../shared/contract';
import type { PrimitiveFactory } from './primitives';
import { createBlobShadowTexture } from './textures';
import { terrainHeight } from './terrain';
import {
  clamp01,
  damp,
  dampAngle,
  findAnchor,
  shortestAngle,
  TAU,
  type DisposableBag,
} from './utils';
import { buildCargoBikeModel, buildHandcartModel, type VehicleModel } from './vehicle-models';

export interface CartLayer {
  update(snapshot: GameSnapshot, deltaSeconds: number): void;
}

export interface CartOptions {
  scene: THREE.Scene;
  bag: DisposableBag;
  factory: PrimitiveFactory;
}

interface TrailPuff {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  /** Distance behind the cart along the return path, in metres. */
  readonly lag: number;
  /** Per-puff opacity multiplier so the trail thins out behind the cart. */
  readonly fade: number;
}

const SHADOW_OPACITY_IDLE = 0.52;
const SHADOW_OPACITY_MOVING = 0.42;

/** Damped follow of the simulation cart pose (hides per-tick steps). */
const SMOOTHING_LAMBDA = 14;
const HEADING_LAMBDA = 10;

/**
 * A larger jump than this is a reset/teleport, not a normal movement step:
 * snap instantly instead of sliding across the map.
 */
const TELEPORT_SNAP_DISTANCE_M = 24;

/**
 * `collect()` teleport detection. The simulation only ever does this from
 * `arrived` (at a destination far from the depot) back to the parked cart.
 */
const RETURN_TRIGGER_DISTANCE_M = 11;
const COLLECT_DEPOT_RADIUS_M = 2.6;

/** Presentation duration window for the collect() return, in seconds. */
const RETURN_DURATION_MIN_S = 0.5;
const RETURN_DURATION_MAX_S = 0.8;
const RETURN_SECONDS_PER_METRE = 0.011;

const RETURN_HEADING_LAMBDA = 20;
const RETURN_PARK_BLEND_START = 0.82;

const RETURN_PATH_CAPACITY = 16;
const ROUTE_CACHE_CAPACITY = 8;
const RETURN_DEDUPE_METRES = 0.3;

const TRAIL_PUFF_COUNT = 6;
const TRAIL_FIRST_LAG_M = 0.9;
const TRAIL_LAG_STEP_M = 0.7;

const DEPOT_FALLBACK = new THREE.Vector3(0, 0.2, 1.5);

function easeInOutCubic(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Builds both primitives-only vehicles plus the cart presentation layer.
 *
 * Scene never moves the simulation: it follows `snapshot.cart` with damped
 * smoothing, spins the wheels by how far the *displayed* vehicle travelled and
 * swaps the handcart/cargo bike from `snapshot.shift.vehicle` without rebuilding
 * anything. The one deliberate presentation-only move is the `collect()`
 * return: when the simulation teleports the cart from a destination back to the
 * depot, the display cart is eased home along the road it just travelled so the
 * jump does not read as a hard snap. Resets and the first frame still snap.
 */
export function buildCart(options: CartOptions): CartLayer {
  const { scene, bag, factory } = options;

  const root = new THREE.Group();
  root.name = 'delivery-vehicle';
  scene.add(root);

  // Both models are built once and toggled from snapshot.shift.vehicle.
  const handcart: VehicleModel = buildHandcartModel(factory);
  const bike: VehicleModel = buildCargoBikeModel(factory);
  root.add(handcart.group);
  root.add(bike.group);
  bike.group.visible = false;

  // Soft contact shadow keeps the vehicle visually on the ground on slopes.
  const shadowTexture = bag.add(createBlobShadowTexture());
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: shadowTexture,
    transparent: true,
    opacity: SHADOW_OPACITY_IDLE,
    depthWrite: false,
    toneMapped: false,
  });
  bag.add(shadowMaterial);
  const shadow = new THREE.Mesh(factory.circleGeometry(1.65, 22), shadowMaterial);
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 3;
  scene.add(shadow);

  // Deterministic dust trail that sells the high-speed return-to-depot slide.
  const trail = new THREE.Group();
  trail.name = 'return-dust-trail';
  trail.visible = false;
  scene.add(trail);
  const puffGeometry = factory.sphereGeometry(0.24, 6, 4);
  const trailPuffs: TrailPuff[] = [];
  for (let index = 0; index < TRAIL_PUFF_COUNT; index += 1) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xf4e8cc,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    bag.add(material);
    const mesh = new THREE.Mesh(puffGeometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 4;
    mesh.visible = false;
    trail.add(mesh);
    trailPuffs.push({
      mesh,
      material,
      lag: TRAIL_FIRST_LAG_M + index * TRAIL_LAG_STEP_M,
      fade: 1 - index / (TRAIL_PUFF_COUNT + 2),
    });
  }

  const displayPosition = new THREE.Vector3();
  const previousDisplayPosition = new THREE.Vector3();
  const targetPosition = new THREE.Vector3();
  const lastTargetPosition = new THREE.Vector3();
  const depotPosition = DEPOT_FALLBACK.clone();
  const shadowNormal = new THREE.Vector3(0, 1, 0);
  const upAxis = new THREE.Vector3(0, 1, 0);
  const shadowQuaternion = new THREE.Quaternion();
  const sampleScratch = new THREE.Vector3();
  const returnGoal = new THREE.Vector3();

  // Last authored route the scene saw, reversed to drive the return animation.
  const routeCache: THREE.Vector3[] = [];
  for (let index = 0; index < ROUTE_CACHE_CAPACITY; index += 1) routeCache.push(new THREE.Vector3());
  let routeCacheCount = 0;

  const returnPath: THREE.Vector3[] = [];
  for (let index = 0; index < RETURN_PATH_CAPACITY; index += 1) returnPath.push(new THREE.Vector3());
  const returnDistances = new Float32Array(RETURN_PATH_CAPACITY);
  let returnPathCount = 0;
  let returnPathLength = 0;
  let returnActive = false;
  let returnElapsed = 0;
  let returnDuration = 0;
  let returnGoalHeading = 0;

  let displayHeading = 0;
  let previousDisplayHeading = 0;
  let handcartWheelAngle = 0;
  let bikeWheelAngle = 0;
  let bobTime = 0;
  let rollState = 0;
  let pitchState = 0;
  let leanState = 0;
  let initialised = false;
  let lastPhase: CartPhase = 'idle';
  let lastElapsedMs = 0;
  let lastDelivered = 0;
  let depotResolved = false;
  let activeVehicle: VehicleKind | null = null;

  const setVehicle = (vehicle: VehicleKind): void => {
    if (vehicle === activeVehicle) return;
    activeVehicle = vehicle;
    handcart.group.visible = vehicle === 'handcart';
    bike.group.visible = vehicle === 'bike';
    shadow.scale.setScalar(vehicle === 'handcart' ? handcart.shadowScale : bike.shadowScale);
    handcart.body.position.set(0, 0, 0);
    handcart.body.rotation.set(0, 0, 0);
    bike.body.position.set(0, 0, 0);
    bike.body.rotation.set(0, 0, 0);
    rollState = 0;
    pitchState = 0;
    leanState = 0;
  };

  const stopReturn = (): void => {
    returnActive = false;
    trail.visible = false;
    for (let index = 0; index < trailPuffs.length; index += 1) {
      trailPuffs[index].mesh.visible = false;
    }
  };

  const pushReturnPoint = (point: THREE.Vector3): void => {
    if (returnPathCount >= RETURN_PATH_CAPACITY) return;
    if (returnPathCount > 0) {
      const last = returnPath[returnPathCount - 1];
      if (last.distanceToSquared(point) < RETURN_DEDUPE_METRES * RETURN_DEDUPE_METRES) return;
    }
    returnPath[returnPathCount].copy(point);
    returnPathCount += 1;
  };

  const beginReturn = (goal: THREE.Vector3, goalHeading: number): void => {
    returnActive = true;
    returnElapsed = 0;
    returnGoal.copy(goal);
    returnGoalHeading = goalHeading;

    // Start from the current display pose, then follow the authored route in
    // reverse so the vehicle visibly drives home along the road it came by.
    returnPathCount = 0;
    pushReturnPoint(displayPosition);
    for (let index = routeCacheCount - 1; index >= 0; index -= 1) {
      pushReturnPoint(routeCache[index]);
    }
    if (returnPathCount > 0) {
      const last = returnPath[returnPathCount - 1];
      if (last.distanceToSquared(goal) <= RETURN_DEDUPE_METRES * RETURN_DEDUPE_METRES) {
        last.copy(goal);
      } else {
        pushReturnPoint(goal);
      }
    }

    let length = 0;
    returnDistances[0] = 0;
    for (let index = 1; index < returnPathCount; index += 1) {
      length += returnPath[index].distanceTo(returnPath[index - 1]);
      returnDistances[index] = length;
    }
    returnPathLength = length;
    returnDuration = THREE.MathUtils.clamp(
      RETURN_DURATION_MIN_S + length * RETURN_SECONDS_PER_METRE,
      RETURN_DURATION_MIN_S,
      RETURN_DURATION_MAX_S,
    );

    if (length < 0.75) {
      // Degenerate jump (already home): settle immediately instead of stalling.
      stopReturn();
      displayPosition.copy(goal);
      displayHeading = goalHeading;
      previousDisplayPosition.copy(displayPosition);
      previousDisplayHeading = displayHeading;
      returnPathLength = 0;
      return;
    }

    trail.visible = true;
  };

  /** Writes the return-path point at `distanceM` into `sampleScratch`. */
  const sampleReturnPath = (distanceM: number): void => {
    if (returnPathCount === 0) {
      sampleScratch.copy(targetPosition);
      return;
    }
    if (returnPathCount === 1) {
      sampleScratch.copy(returnPath[0]);
      return;
    }
    const clamped = distanceM <= 0 ? 0 : Math.min(distanceM, returnPathLength);
    let segment = 1;
    while (segment < returnPathCount - 1 && returnDistances[segment] < clamped) segment += 1;
    const from = returnPath[segment - 1];
    const to = returnPath[segment];
    const segmentStart = returnDistances[segment - 1];
    const segmentLength = returnDistances[segment] - segmentStart;
    const t =
      segmentLength <= 1e-6 ? 1 : Math.min(1, Math.max(0, (clamped - segmentStart) / segmentLength));
    sampleScratch.copy(from).lerp(to, t);
  };

  const updateTrail = (travelledMeters: number, progress: number): void => {
    if (!trail.visible) return;
    const fade = 1 - progress;
    for (let index = 0; index < trailPuffs.length; index += 1) {
      const puff = trailPuffs[index];
      const sampleDistance = travelledMeters - puff.lag;
      if (sampleDistance <= 0.15 || sampleDistance >= returnPathLength - 0.05 || fade <= 0.02) {
        puff.mesh.visible = false;
        continue;
      }
      sampleReturnPath(sampleDistance);
      const lift = Math.sin(returnElapsed * 11 + index * 1.7) * 0.08;
      puff.mesh.position.set(sampleScratch.x, sampleScratch.y + 0.16 + lift, sampleScratch.z);
      puff.mesh.scale.setScalar(puff.fade * (1 - progress * 0.45));
      puff.material.opacity = 0.26 * fade * puff.fade;
      puff.mesh.visible = true;
    }
  };

  const updateReturn = (delta: number): void => {
    returnElapsed += delta;
    const progress = returnDuration <= 0 ? 1 : Math.min(1, returnElapsed / returnDuration);
    const travelledMeters = easeInOutCubic(progress) * returnPathLength;

    const previousX = displayPosition.x;
    const previousZ = displayPosition.z;
    sampleReturnPath(travelledMeters);
    displayPosition.copy(sampleScratch);

    const dx = displayPosition.x - previousX;
    const dz = displayPosition.z - previousZ;
    if (delta > 1e-5 && dx * dx + dz * dz > 1e-8) {
      const moveHeading = Math.atan2(dx, dz);
      const parkBlend = clamp01((progress - RETURN_PARK_BLEND_START) / (1 - RETURN_PARK_BLEND_START));
      // Ease out of the travel heading into the simulation's parked heading so
      // the vehicle does not pop when it hands back to normal smoothing.
      const targetHeading =
        moveHeading + shortestAngle(moveHeading, returnGoalHeading) * parkBlend;
      const lambda = RETURN_HEADING_LAMBDA + (HEADING_LAMBDA - RETURN_HEADING_LAMBDA) * parkBlend;
      displayHeading = dampAngle(displayHeading, targetHeading, lambda, delta);
    }

    updateTrail(travelledMeters, progress);

    if (progress >= 1) {
      displayPosition.copy(returnGoal);
      stopReturn();
      returnPathLength = 0;
    }
  };

  return {
    update(snapshot: GameSnapshot, deltaSeconds: number): void {
      const delta = Math.min(Math.max(deltaSeconds, 0), 0.12);
      const cart = snapshot.cart;

      if (!depotResolved) {
        const depotAnchor = findAnchor(snapshot.world, 'depot');
        if (depotAnchor !== null) {
          depotPosition.set(depotAnchor.position.x, depotAnchor.position.y, depotAnchor.position.z);
        }
        depotResolved = true;
      }

      setVehicle(snapshot.shift.vehicle);

      // Remember the route in progress so collect() can animate the way home
      // even though the post-collect snapshot no longer carries it.
      const activeDelivery = snapshot.activeDelivery;
      if (activeDelivery !== null) {
        const points = activeDelivery.route.points;
        routeCacheCount = Math.min(points.length, ROUTE_CACHE_CAPACITY);
        for (let index = 0; index < routeCacheCount; index += 1) {
          const point = points[index];
          routeCache[index].set(point.x, point.y, point.z);
        }
      }

      targetPosition.set(cart.position.x, cart.position.y, cart.position.z);

      // Detect a simulation reset (elapsed time only ever grows otherwise) and
      // the collect() teleport: arrived far away -> parked at the depot.
      const resetDetected = initialised && snapshot.elapsedMs < lastElapsedMs - 1e-3;
      const targetNearDepot =
        targetPosition.distanceToSquared(depotPosition) <
        COLLECT_DEPOT_RADIUS_M * COLLECT_DEPOT_RADIUS_M;
      const previousTargetFarFromDepot =
        lastTargetPosition.distanceToSquared(depotPosition) >
        RETURN_TRIGGER_DISTANCE_M * RETURN_TRIGGER_DISTANCE_M;
      const collectDetected =
        initialised &&
        !resetDetected &&
        !returnActive &&
        lastPhase === 'arrived' &&
        cart.phase === 'idle' &&
        previousTargetFarFromDepot &&
        targetNearDepot &&
        snapshot.shift.delivered === lastDelivered;

      const snapToTarget = !initialised || resetDetected;
      if (snapToTarget) {
        if (returnActive) stopReturn();
        displayPosition.copy(targetPosition);
        displayHeading = cart.headingRad;
        previousDisplayPosition.copy(displayPosition);
        previousDisplayHeading = displayHeading;
        handcartWheelAngle = 0;
        bikeWheelAngle = 0;
        bobTime = 0;
        rollState = 0;
        pitchState = 0;
        leanState = 0;
        handcart.body.position.set(0, 0, 0);
        handcart.body.rotation.set(0, 0, 0);
        bike.body.position.set(0, 0, 0);
        bike.body.rotation.set(0, 0, 0);
      } else if (collectDetected) {
        beginReturn(targetPosition, cart.headingRad);
      }

      if (returnActive) {
        updateReturn(delta);
      } else if (!snapToTarget) {
        if (
          displayPosition.distanceToSquared(targetPosition) >
          TELEPORT_SNAP_DISTANCE_M * TELEPORT_SNAP_DISTANCE_M
        ) {
          // Fallback hard snap for any teleport the return detection missed.
          displayPosition.copy(targetPosition);
          displayHeading = cart.headingRad;
          previousDisplayPosition.copy(displayPosition);
          previousDisplayHeading = displayHeading;
        } else {
          displayPosition.lerp(targetPosition, 1 - Math.exp(-SMOOTHING_LAMBDA * delta));
          displayHeading = dampAngle(displayHeading, cart.headingRad, HEADING_LAMBDA, delta);
        }
      }

      // Wheels roll with how far the *displayed* cart actually travelled, so
      // they also spin during the return animation.
      const movedDistance = Math.hypot(
        displayPosition.x - previousDisplayPosition.x,
        displayPosition.y - previousDisplayPosition.y,
        displayPosition.z - previousDisplayPosition.z,
      );
      if (movedDistance > 1e-5) {
        handcartWheelAngle = (handcartWheelAngle + movedDistance / handcart.wheelRadius) % TAU;
        bikeWheelAngle = (bikeWheelAngle + movedDistance / bike.wheelRadius) % TAU;
      }
      previousDisplayPosition.copy(displayPosition);

      const headingChange = shortestAngle(previousDisplayHeading, displayHeading);
      previousDisplayHeading = displayHeading;

      root.position.copy(displayPosition);
      root.rotation.y = displayHeading;

      const isMoving = returnActive || cart.phase === 'en-route';
      const activeBody = activeVehicle === 'bike' ? bike.body : handcart.body;
      if (isMoving) {
        bobTime += delta;
        const amplitude = returnActive ? 1.4 : 1;
        activeBody.position.y = Math.sin(bobTime * 11) * 0.035 * amplitude;
        rollState = Math.sin(bobTime * 7.5) * 0.02 * amplitude;
        pitchState = Math.sin(bobTime * 9) * 0.012 * amplitude;
      } else {
        bobTime = 0;
        activeBody.position.y = damp(activeBody.position.y, 0, 12, delta);
        rollState = damp(rollState, 0, 12, delta);
        pitchState = damp(pitchState, 0, 12, delta);
      }
      // Lean into the return's U-turn; the bike visibly banks as it comes home.
      const targetLean =
        returnActive && delta > 1e-4
          ? THREE.MathUtils.clamp((-headingChange / delta) * 0.03, -0.26, 0.26)
          : 0;
      leanState = damp(leanState, targetLean, 11, delta);
      activeBody.rotation.z = rollState + leanState;
      activeBody.rotation.x = pitchState;

      for (let index = 0; index < handcart.wheels.length; index += 1) {
        handcart.wheels[index].rotation.x = handcartWheelAngle;
      }
      for (let index = 0; index < bike.wheels.length; index += 1) {
        bike.wheels[index].rotation.x = bikeWheelAngle;
      }

      // Place the blob shadow on the slope beneath the vehicle.
      const x = displayPosition.x;
      const z = displayPosition.z;
      const height = terrainHeight(x, z);
      const sample = 0.9;
      const heightLeft = terrainHeight(x - sample, z);
      const heightRight = terrainHeight(x + sample, z);
      const heightBack = terrainHeight(x, z - sample);
      const heightFront = terrainHeight(x, z + sample);
      shadowNormal.set(heightLeft - heightRight, sample * 2, heightBack - heightFront).normalize();
      shadowQuaternion.setFromUnitVectors(upAxis, shadowNormal);
      shadow.position.set(x, height + 0.06, z);
      shadow.quaternion.copy(shadowQuaternion);
      shadowMaterial.opacity = isMoving ? SHADOW_OPACITY_MOVING : SHADOW_OPACITY_IDLE;

      lastTargetPosition.copy(targetPosition);
      lastPhase = cart.phase;
      lastElapsedMs = snapshot.elapsedMs;
      lastDelivered = snapshot.shift.delivered;
      initialised = true;
    },
  };
}
