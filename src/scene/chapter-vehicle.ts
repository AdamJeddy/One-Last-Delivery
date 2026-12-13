/**
 * Presentation for the chapter's one delivery vehicle.
 *
 * Reuses the milestone-1 handcart/cargo-bike models and hides per-tick steps
 * with damped smoothing. Unlike the demo cart this layer is driven by a pose
 * computed by the chapter scene (the chapter snapshot may express movement as
 * an `activeLeg` rather than the legacy `cart` field), and it clamps the
 * displayed height onto the chapter terrain so authored route heights that dip
 * below a terraced square never sink the cart underground.
 */

import * as THREE from 'three';
import type { VehicleKind } from '../shared/contract';
import type { PrimitiveFactory } from './primitives';
import { createBlobShadowTexture } from './textures';
import { terrainHeight } from './terrain';
import { damp, dampAngle, shortestAngle, TAU, type DisposableBag } from './utils';
import { buildCargoBikeModel, buildHandcartModel, type VehicleModel } from './vehicle-models';

export interface ChapterVehiclePose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly headingRad: number;
  readonly vehicle: VehicleKind | 'walk';
  readonly moving: boolean;
}

export interface ChapterVehicleLayer {
  update(pose: ChapterVehiclePose, deltaSeconds: number): void;
}

const SMOOTHING_LAMBDA = 14;
const HEADING_LAMBDA = 10;
const TELEPORT_SNAP_DISTANCE_M = 24;
const SHADOW_OPACITY_IDLE = 0.52;
const SHADOW_OPACITY_MOVING = 0.42;

function buildWalker(factory: PrimitiveFactory) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const coat = factory.box(.83, 1.12, .55, 0xEAB642);
  coat.position.y = 1.38;
  const head = factory.sphere(.32, 10, 8, 0xBC835D);
  head.position.y = 2.13;
  const cap = factory.box(.71, .19, .73, 0x293e57);
  cap.position.set(0, 2.33, .04);
  const parcel = factory.box(.71, .55, .52, 0xa96e41);
  parcel.position.set(0, 1.32, .56);
  body.add(coat, head, cap, parcel);
  const legs = [-.23, .23].map((x) => {
    const leg = new THREE.Group();
    leg.position.set(x, .88, 0);
    const boot = factory.box(.29, .82, .34, 0x283644);
    boot.position.set(0, -.42, .04);
    leg.add(boot);
    group.add(leg);
    return leg;
  });
  return { group, body, legs };
}

export function buildChapterVehicle(
  scene: THREE.Scene,
  bag: DisposableBag,
  factory: PrimitiveFactory,
): ChapterVehicleLayer {
  const root = new THREE.Group();
  root.name = 'chapter-delivery-vehicle';
  scene.add(root);

  const handcart: VehicleModel = buildHandcartModel(factory);
  const bike: VehicleModel = buildCargoBikeModel(factory);
  const walker = buildWalker(factory);
  root.add(walker.group);
  root.add(handcart.group);
  root.add(bike.group);
  bike.group.visible = false;

  const shadowTexture = bag.add(createBlobShadowTexture());
  const shadowMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      opacity: SHADOW_OPACITY_IDLE,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const shadow = new THREE.Mesh(factory.circleGeometry(1.65, 22), shadowMaterial);
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 3;
  scene.add(shadow);

  const displayPosition = new THREE.Vector3();
  const targetPosition = new THREE.Vector3();
  const previousDisplayPosition = new THREE.Vector3();
  const shadowNormal = new THREE.Vector3(0, 1, 0);
  const upAxis = new THREE.Vector3(0, 1, 0);
  const shadowQuaternion = new THREE.Quaternion();

  let displayHeading = 0;
  let previousDisplayHeading = 0;
  let handcartWheelAngle = 0;
  let bikeWheelAngle = 0;
  let bobTime = 0;
  let rollState = 0;
  let pitchState = 0;
  let leanState = 0;
  let initialised = false;
  let activeVehicle: ChapterVehiclePose['vehicle'] | null = null;

  const setVehicle = (vehicle: ChapterVehiclePose['vehicle']): void => {
    if (vehicle === activeVehicle) return;
    activeVehicle = vehicle;
    handcart.group.visible = vehicle === 'handcart';
    bike.group.visible = vehicle === 'bike';
    walker.group.visible = vehicle === 'walk';
    shadow.scale.setScalar(vehicle === 'walk' ? .55 : vehicle === 'handcart' ? handcart.shadowScale : bike.shadowScale);
    handcart.body.position.set(0, 0, 0);
    handcart.body.rotation.set(0, 0, 0);
    bike.body.position.set(0, 0, 0);
    bike.body.rotation.set(0, 0, 0);
    rollState = 0;
    pitchState = 0;
    leanState = 0;
  };

  return {
    update(pose: ChapterVehiclePose, deltaSeconds: number): void {
      const delta = Math.min(Math.max(deltaSeconds, 0), 0.12);
      setVehicle(pose.vehicle);

      // Keep the authored leg height, but never let the wheels sink through a
      // terraced square where the authored route is below the visible ground.
      const ground = terrainHeight(pose.x, pose.z);
      const displayY = Math.max(pose.y, ground + 0.04);
      targetPosition.set(pose.x, displayY, pose.z);

      const snapToTarget = !initialised;
      if (snapToTarget) {
        displayPosition.copy(targetPosition);
        displayHeading = pose.headingRad;
        previousDisplayPosition.copy(displayPosition);
        previousDisplayHeading = displayHeading;
        handcartWheelAngle = 0;
        bikeWheelAngle = 0;
        bobTime = 0;
      } else if (
        displayPosition.distanceToSquared(targetPosition) >
        TELEPORT_SNAP_DISTANCE_M * TELEPORT_SNAP_DISTANCE_M
      ) {
        displayPosition.copy(targetPosition);
        displayHeading = pose.headingRad;
        previousDisplayPosition.copy(displayPosition);
        previousDisplayHeading = displayHeading;
      } else {
        displayPosition.lerp(targetPosition, 1 - Math.exp(-SMOOTHING_LAMBDA * delta));
        displayHeading = dampAngle(displayHeading, pose.headingRad, HEADING_LAMBDA, delta);
      }

      // Wheels roll with how far the displayed vehicle actually travelled.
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

      const isMoving = pose.moving && !snapToTarget;
      const activeBody = activeVehicle === 'walk' ? walker.body : activeVehicle === 'bike' ? bike.body : handcart.body;
      if (isMoving) {
        bobTime += delta;
        activeBody.position.y = Math.sin(bobTime * 11) * 0.035;
        rollState = Math.sin(bobTime * 7.5) * 0.02;
        pitchState = Math.sin(bobTime * 9) * 0.012;
      } else {
        bobTime = 0;
        activeBody.position.y = damp(activeBody.position.y, 0, 12, delta);
        rollState = damp(rollState, 0, 12, delta);
        pitchState = damp(pitchState, 0, 12, delta);
      }
      const targetLean =
        isMoving && delta > 1e-4
          ? THREE.MathUtils.clamp((-headingChange / delta) * 0.03, -0.26, 0.26)
          : 0;
      leanState = damp(leanState, targetLean, 11, delta);
      const stride = isMoving && activeVehicle === 'walk' ? Math.sin(bobTime * 11) * .64 : 0;
      walker.legs[0].rotation.x = stride;
      walker.legs[1].rotation.x = -stride;
      activeBody.rotation.z = rollState + leanState;
      activeBody.rotation.x = pitchState;

      for (let index = 0; index < handcart.wheels.length; index += 1) {
        handcart.wheels[index]!.rotation.x = handcartWheelAngle;
      }
      for (let index = 0; index < bike.wheels.length; index += 1) {
        bike.wheels[index]!.rotation.x = bikeWheelAngle;
      }

      // Blob shadow follows the slope under the vehicle.
      const sample = 0.9;
      const height = terrainHeight(displayPosition.x, displayPosition.z);
      const heightLeft = terrainHeight(displayPosition.x - sample, displayPosition.z);
      const heightRight = terrainHeight(displayPosition.x + sample, displayPosition.z);
      const heightBack = terrainHeight(displayPosition.x, displayPosition.z - sample);
      const heightFront = terrainHeight(displayPosition.x, displayPosition.z + sample);
      shadowNormal
        .set(heightLeft - heightRight, sample * 2, heightBack - heightFront)
        .normalize();
      shadowQuaternion.setFromUnitVectors(upAxis, shadowNormal);
      shadow.position.set(displayPosition.x, height + 0.06, displayPosition.z);
      shadow.quaternion.copy(shadowQuaternion);
      shadowMaterial.opacity = isMoving ? SHADOW_OPACITY_MOVING : SHADOW_OPACITY_IDLE;

      initialised = true;
    },
  };
}
