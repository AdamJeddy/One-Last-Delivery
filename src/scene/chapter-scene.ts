/**
 * Chapter-2 scene entry point.
 *
 * `createChapterScene` owns exactly one WebGL renderer/canvas context and
 * renders the six-address town, the two lift landings and the animated cable
 * car from the immutable `ChapterSnapshot`. It reuses the milestone-1 building
 * blocks (environment, depot, vehicle models, route renderer, primitives) and
 * adds the chapter-only layers under `src/scene/chapter-*.ts`. The old demo
 * entry (`src/scene/index.ts`) is untouched, so `?chapter=waterfront` keeps
 * working unchanged.
 *
 * The scene never mutates simulation state. It reads:
 *   - `snapshot.orders` / `selected` / `stage` for the marker states,
 *   - `snapshot.previews` / `selectedPlanId` for the preview route,
 *   - `snapshot.activeLeg` + `snapshot.progress` for the vehicle pose and the
 *     cable-car ride,
 *   - `snapshot.landing` / `liftReady` / `canRelocate` for the lift placement,
 *   - `snapshot.scene.cart` as a fallback pose for idle time.
 * Marker taps are reported through `callbacks.onDestinationSelect`.
 */

import * as THREE from 'three';
import { brandFleet } from './livery';
import { behindBuilding } from '../simulation/courier-shift';
import { buildInterior, INTERIOR } from './interior';
import { harbourLook, prepareSurfaces } from './retro';
import { buildOutskirts } from './outskirts';
import { buildAvenues } from './avenues';
import { buildStreets } from './streets';
import { buildDaylight } from './daylight';
import { buildLooseParcel } from './loose-parcel';
import { batchScenery } from './static-batches';
import { buildExpansion } from './expansion';
import { buildLife } from './life';
import { buildEquipment } from './equipment';
import { buildWeather } from './weather';
import { buildFleet, type FleetParked } from './fleet';
import { buildWarehouse } from './warehouse';
import { PARCEL_STOPS } from '../simulation/parcel-shift';
import type { GameSnapshot, RouteView, Vec3, VehicleKind } from '../shared/contract';
import type { ChapterLeg, ChapterPreview, ChapterSnapshot } from '../shared/first-lift';
import type { WaterfrontSceneOptions } from '../shared/scene-contract';
import { buildChapterLift } from './chapter-lift';
import {
  CHAPTER_FRAMING,
  requireChapterAnchor,
  applyChapterTerrain,
  groundAt,
  resolveChapterWorld,
  restoreChapterTerrain,
} from './chapter-layout';
import { deliveryDoor, buildChapterMarkers, type ChapterMarker, type ChapterMarkerLayer } from './chapter-markers';
import { buildChapterTown } from './chapter-town';
import { buildChapterVehicle, type ChapterVehiclePose } from './chapter-vehicle';
import { buildDepot } from './depot';
import { PrimitiveFactory } from './primitives';
import { createRouteRenderer, type RouteRenderer } from './route';
import { createSceneStage } from './stage';
import { buildEnvironment } from './terrain';
import { DisposableBag } from './utils';

export interface ChapterSceneOptions extends WaterfrontSceneOptions {
  readonly firstPerson?: boolean;
  readonly parcelStops?: readonly { readonly id: string; readonly name: string }[];
}

export type ChapterMapSnapshot = Pick<ChapterSnapshot,
  'orders' | 'selected' | 'previews' | 'selectedPlanId' | 'vehicle' | 'activity' |
  'activeLeg' | 'progress' | 'landing' | 'liftReady' | 'canRelocate' | 'stage'
> & { readonly scene?: GameSnapshot };

interface ParcelSceneView {
  retro?: boolean;
  room?: {id:string;x:number;z:number} | null;
  follow?: number;
  brake?: boolean;
  turn?: number;
  reverse?: boolean;
  walking: boolean;
  stock: number;
  eye?: { readonly x: number; readonly z: number; readonly yaw: number; readonly heading: number; readonly pitch: number };
  carrying?: boolean;
  delivered?: number;
  fov?: number;
  loose?: { x: number; z: number; count: number } | null;
  handling?: number;
  kind?: string;
  address?: string;
  flight?: { x: number; z: number; elapsed: number; duration: number };
  speed?: number;
  count?: number;
  gear?: number;
  parked?: FleetParked & {doors?:boolean};
  forklift?: {progress:number; raised:boolean};
  company?: string;
  theme?: number;
  employees?: number;
  workProgress?: number;
  workPath?: {x:number;z:number}[];
  level?: number;
}

export interface ChapterScene {
  update(snapshot: ChapterMapSnapshot, deltaMs: number, parcelView?: ParcelSceneView): void;
  setResolution(maxRatio: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

const MAX_FRAME_DELTA_MS = 120;
const DRAG_THRESHOLD_PX = 6;

const HORIZON_COLOR = 0xf1e4c9;
const FOG_COLOR = 0xe2e5d3;
const FOG_NEAR = 130;
const FOG_FAR = 380;
const BASE_FOV = 42;
const PORTRAIT_FOV = 56;
const CAMERA_DIRECTION = { x: -0.23, y: 0.80, z: 0.55 };
const DISTRICT_LABELS = [
  { name: 'Waterfront', color: 'quay', x: -6, z: 11.8 },
  { name: 'Market Square', color: 'market', x: -17.5, z: -17.5 },
  { name: 'Upper Terrace', color: 'terrace', x: 27, z: -42 },
] as const;

const DEPOT_FALLBACK = { x: 0, y: 0.2, z: 1.5 };

interface SampledPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly headingRad: number;
}

/** Accepts either 0..1 or a 0..100 percentage, clamped. */
function normalizeProgress(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const normalized = value > 1.5 ? value / 100 : value;
  return Math.min(1, Math.max(0, normalized));
}

function polylineLength(points: readonly Vec3[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]!;
    const to = points[index]!;
    total += Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  }
  return total;
}

/** Samples a pose along a polyline for the cart presentation layer. */
function samplePolyline(points: readonly Vec3[], t: number): SampledPose | null {
  if (points.length < 2) return null;
  const total = polylineLength(points);
  if (total < 1e-5) {
    const only = points[0]!;
    return { x: only.x, y: only.y, z: only.z, headingRad: 0 };
  }
  let target = Math.min(1, Math.max(0, t)) * total;
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]!;
    const to = points[index]!;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const segment = Math.hypot(dx, dy, dz);
    if (target <= segment || index === points.length - 1) {
      const local = segment < 1e-6 ? 0 : Math.min(1, target / segment);
      return {
        x: from.x + dx * local,
        y: from.y + dy * local,
        z: from.z + dz * local,
        headingRad: Math.atan2(dx, dz),
      };
    }
    target -= segment;
  }
  const last = points[points.length - 1]!;
  return { x: last.x, y: last.y, z: last.z, headingRad: 0 };
}

/**
 * Builds the two path sources the scene can draw: the leg in progress and the
 * selected preview. The lift leg is intentionally skipped because the cable
 * itself (with the moving gondola) communicates that ride.
 */
function routeViewFromLegs(
  legs: readonly ChapterLeg[],
  id: string,
  name: string,
): RouteView | null {
  const points: Vec3[] = [];
  let durationMs = 0;
  let destinationId = 'destination';
  for (const leg of legs) {
    destinationId = leg.to;
    if (leg.mode === 'lift') continue;
    durationMs += leg.durationMs;
    for (const point of leg.points) {
      const last = points[points.length - 1];
      if (
        last === undefined ||
        Math.hypot(point.x - last.x, point.y - last.y, point.z - last.z) > 0.05
      ) {
        points.push(point);
      }
    }
  }
  if (points.length < 2) return null;
  return {
    id,
    destinationId,
    name,
    points,
    distanceM: polylineLength(points),
    travelTimeMs: Math.max(1, durationMs),
  };
}

function selectedPreview(snapshot: ChapterMapSnapshot): ChapterPreview | null {
  const previews: readonly ChapterPreview[] = snapshot.previews ?? [];
  if (snapshot.selectedPlanId !== null) {
    for (const preview of previews) {
      if (preview.id === snapshot.selectedPlanId) return preview;
    }
  }
  const selectedIds = new Set(snapshot.selected ?? []);
  for (const preview of previews) {
    if (selectedIds.has(preview.id)) return preview;
  }
  return null;
}

function sceneSnapshotOf(snapshot: ChapterMapSnapshot): GameSnapshot | null {
  return snapshot.scene ?? null;
}

function resolveVehicle(snapshot: ChapterMapSnapshot, sceneSnapshot: GameSnapshot | null): VehicleKind {
  if (snapshot.vehicle === 'bike' || snapshot.vehicle === 'handcart') return snapshot.vehicle;
  const fallback = sceneSnapshot?.shift?.vehicle;
  return fallback === 'bike' ? 'bike' : 'handcart';
}

/** Chooses the pose to present: active leg first, legacy cart snapshot second. */
function resolveVehiclePose(
  snapshot: ChapterMapSnapshot,
  sceneSnapshot: GameSnapshot | null,
): ChapterVehiclePose {
  const vehicle = resolveVehicle(snapshot, sceneSnapshot);
  const leg = snapshot.activeLeg ?? null;
  const activity = snapshot.activity;
  const points = leg?.points ?? [];

  const legIsRiding =
    leg !== null &&
    leg.mode !== 'lift' &&
    points.length >= 2 &&
    (activity === 'travel' || activity === 'return' || activity === 'transfer');
  if (legIsRiding) {
    const sampled = samplePolyline(points, normalizeProgress(snapshot.progress));
    if (sampled !== null) {
      return { ...sampled, y: groundAt(sampled.x, sampled.z), vehicle, moving: true };
    }
  }

  const cart = sceneSnapshot?.cart;
  if (cart !== undefined) {
    return {
      x: cart.position.x,
      y: groundAt(cart.position.x, cart.position.z),
      z: cart.position.z,
      headingRad: cart.headingRad,
      vehicle,
      moving: cart.phase === 'en-route',
    };
  }

  return { ...DEPOT_FALLBACK, headingRad: 0, vehicle, moving: false };
}

export function buildParcelPile(scene: THREE.Scene, factory: PrimitiveFactory): THREE.Object3D[] {
  const boxes: THREE.Object3D[] = [];
  for (let layer = 0; layer < 5; layer += 1) {
    for (let slot = 0; slot < 12 - layer * 2; slot += 1) {
      const x = [5.5, 4.55, 6.45, 3.6][slot % 4];
      const z = 3.66 - Math.floor(slot / 4) * .94 - layer * .04;
      const box = factory.box(.88, .56, .85, slot % 3 === 0 ? 0xc68a55 : 0xb47744);
      box.position.set(x, groundAt(x, z) + .28 + layer * .56, z);
      // Stagger the seams without moving cartons into the driving lane.
      box.scale.x = .92 + .055*Math.cos(layer+slot);
      box.rotation.y = .085*Math.sin(layer*4+slot);
      box.receiveShadow = true;
      const tape = factory.box(.17, .019, .85, 0xe4b779);
      tape.position.y = .28;
      box.add(tape);
      if (slot < 4) {
        const seal = factory.box(.17, .19, .012, (layer+slot)%5 ? 0xe4b779 : 0xb83822, { castShadow: false });
        seal.position.set(0, .19, .426);
        box.add(seal);
        const label = factory.box(.22, .13, .012, 0xffefd2, { castShadow: false });
        label.position.set((slot+layer)%2 ? .23 : -.23, -.09, .426);
        box.add(label);
      }
      scene.add(box);
      boxes.push(box);
    }
  }
  return boxes;
}

export function createChapterScene(options: ChapterSceneOptions): ChapterScene {
  const { canvas, callbacks, parcelStops, firstPerson } = options;

  // Chapter terraces must exist before any layer samples terrainHeight.
  applyChapterTerrain(firstPerson);

  const bag = new DisposableBag();
  const factory = new PrimitiveFactory(bag);
  const stage = createSceneStage({
    canvas,
    background: HORIZON_COLOR,
    fogColor: FOG_COLOR,
    fogNear: FOG_NEAR,
    fogFar: FOG_FAR,
    baseFov: BASE_FOV,
    portraitFov: PORTRAIT_FOV,
    cameraNear: firstPerson ? 0.05 : 0.5,
    firstPerson,
    cameraFar: 900,
    direction: CAMERA_DIRECTION,
    center: CHAPTER_FRAMING.center,
    radius: CHAPTER_FRAMING.radius,
    padding: parcelStops ? .81 : 1,
    targetDrop: 0,
    minDistance: 32,
    maxDistance: 230,
    minPolarAngle: 0.38,
    maxPolarAngle: 1.28,
  });
  const { scene, camera, renderer } = stage;
  const carriedBox = firstPerson ? factory.box(.38, .31, .28, 0xb77b48, { castShadow: false, receiveShadow: false }) : null;
  if (carriedBox) {
    const tape = factory.box(.09, .012, .28, 0xe2bd86, { castShadow: false, receiveShadow: false });
    tape.position.y = .155;
    carriedBox.add(tape);
    carriedBox.position.set(.31, -.28, -.66);
    carriedBox.rotation.set(.14, -.16, -.08);
    scene.add(carriedBox);
    scene.add(camera);
  }
  const cargoFrom = new THREE.Vector3(), cargoTo = new THREE.Vector3();
  let previousCargo: FleetParked | undefined;
  let cargoTime = 1;
  const launch = new THREE.Vector3();
  const landingPoint = new THREE.Vector3();
  const eyeTarget = new THREE.Vector3();
  let boom = 1;
  let eyeHeight: number | null = null;
  const projected = new THREE.Vector3();
  const labels: readonly { name: string; x: number; z: number; color: string; id?: string }[] = parcelStops
    ? parcelStops.map(({ id, name }) => ({ id, name, color: '', ...requireChapterAnchor(id).position }))
    : DISTRICT_LABELS;
  const districtLabels = labels.map(({ id, name, color, x, z }) => {
    const node = document.createElement('span');
    node.className = id ? 'parcel-stop' : 'map-district';
    node.dataset.district = color;
    node.textContent = name;
    canvas.parentElement?.append(node);
    const height = id === 'lighthouse' ? 9 : id ? 5 : 1.2;
    return { id, node, point: new THREE.Vector3(x, groundAt(x, z) + height, z) };
  });
  let mapWidth = 1;
  let mapHeight = 1;

  const world = resolveChapterWorld(options.world);
  const environment = buildEnvironment({
    scene,
    world,
    bag,
    factory,
    useLegacyHillRoad: false,
    anisotropy: stage.anisotropy,
  });
  const depotStart = scene.children.length;
  const depot = buildDepot({
    scene,
    world,
    bag,
    factory,
    anisotropy: stage.anisotropy,
    signKicker: parcelStops ? 'Town delivery depot' : 'Parcels · the first lift',
  });
  const depotBuilding = scene.children[depotStart];
  const townStart = scene.children.length;
  const town = buildChapterTown({
    scene,
    bag,
    factory,
    anisotropy: stage.anisotropy,
  });
  // Only bake the town and permanent roads. Moving vehicles, cargo and
  // equipment must never leave a frozen silhouette in the shadow map.
  if (firstPerson) {
    buildExpansion(scene, factory);
    buildAvenues(scene, bag);
    buildOutskirts(scene, factory, bag);
    buildStreets(scene, factory);
    prepareSurfaces(scene);
    batchScenery(scene, [depotBuilding, ...scene.children.slice(townStart)], bag);
  }
  const weather = firstPerson && buildWeather(scene, factory);
  const daylight = firstPerson && buildDaylight(scene);
  const staticRoots = new Set(scene.children.filter(child => child !== camera));
  const markers: ChapterMarkerLayer = buildChapterMarkers(
    scene,
    bag,
    factory,
    stage.anisotropy,
    parcelStops ? new Set(parcelStops.map(({ id }) => id)) : undefined,
  );
  if (firstPerson) prepareSurfaces(scene);
  const receipts = firstPerson ? parcelStops?.map(({ id }) => {
    const door = deliveryDoor(id);
    const parcel = factory.box(.56, .42, .46, 0xb47a45);
    parcel.position.set(door.x, groundAt(door.x, door.z) + .36, door.z);
    parcel.add(factory.box(.12, .43, .47, 0xeac389));
    scene.add(parcel);
    return parcel;
  }) : undefined;
  const parcelPile = parcelStops ? buildParcelPile(scene, factory) : [];
  const lift = parcelStops ? null : buildChapterLift(scene, bag, factory, stage.anisotropy);
  const looseParcel = firstPerson && buildLooseParcel(scene, factory);
  const life = firstPerson && buildLife(scene, factory, bag);
  const equipment = firstPerson && buildEquipment(camera, factory);
  const fleet = firstPerson && buildFleet(scene, factory);
  const livery = firstPerson && brandFleet(scene, factory, bag);
  const warehouse = firstPerson && buildWarehouse(scene, factory);
  if (firstPerson) {
    for (const root of scene.children) {
      if (!staticRoots.has(root)) root.traverse(node => { node.castShadow = false; });
    }
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
  }
  if (firstPerson) {
    const furniture = scene.getObjectByName('life-street-furniture');
    const apron = scene.getObjectByName('warehouse:ground');
    const shops = scene.getObjectsByProperty('name','permanent-storefront');
    batchScenery(scene, [...shops, furniture, apron].filter((item): item is THREE.Object3D => !!item), bag);
  }
  const vehicle = firstPerson ? null : buildChapterVehicle(scene, bag, factory);
  const route: RouteRenderer = createRouteRenderer({
    scene,
    bag,
    factory,
    anisotropy: stage.anisotropy,
  });

  // Render interiors separately so they never clip through the distant hills.
  const shopScene = new THREE.Scene();
  const visit = firstPerson && buildInterior(shopScene, factory, bag);
  const fill = new THREE.HemisphereLight(0xffeed4,0xa77e73,1.35);
  shopScene.add(fill);
  const sun = new THREE.DirectionalLight(0xffdcb6,1.3);
  sun.position.set(2,5,4);
  shopScene.add(sun);
  const finish = firstPerson && harbourLook(scene, bag,shopScene);
  let elapsedSeconds = 0;
  let disposed = false;
  let lastCursor = '';

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const pointer = {
    active: false,
    id: -1,
    startX: 0,
    startY: 0,
    dragDistance: 0,
    multiTouch: false,
    hovered: null as ChapterMarker | null,
  };

  const movePointerToNdc = (event: PointerEvent): void => {
    const bounds = canvas.getBoundingClientRect();
    const width = bounds.width || 1;
    const height = bounds.height || 1;
    pointerNdc.set(
      ((event.clientX - bounds.left) / width) * 2 - 1,
      -((event.clientY - bounds.top) / height) * 2 + 1,
    );
  };

  const pickMarker = (event: PointerEvent): ChapterMarker | null => {
    movePointerToNdc(event);
    raycaster.setFromCamera(pointerNdc, camera);
    const intersections = raycaster.intersectObjects(markers.hitTargets as THREE.Object3D[], false);
    for (const intersection of intersections) {
      const marker = markers.markerForObject(intersection.object);
      if (marker !== null) return marker;
    }
    return null;
  };

  const setHovered = (marker: ChapterMarker | null): void => {
    if (pointer.hovered === marker) return;
    pointer.hovered = marker;
    markers.setHovered(marker);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pointer.active) {
      if (event.pointerId !== pointer.id) pointer.multiTouch = true;
      return;
    }
    pointer.active = true;
    pointer.id = event.pointerId;
    pointer.startX = event.clientX;
    pointer.startY = event.clientY;
    pointer.dragDistance = 0;
    pointer.multiTouch = false;
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (pointer.active && event.pointerId === pointer.id) {
      const distance = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY);
      if (distance > pointer.dragDistance) pointer.dragDistance = distance;
      return;
    }
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
      setHovered(pickMarker(event));
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!pointer.active || event.pointerId !== pointer.id) return;
    const wasClick = !pointer.multiTouch && pointer.dragDistance <= DRAG_THRESHOLD_PX;
    pointer.active = false;
    pointer.id = -1;
    pointer.multiTouch = false;
    if (!wasClick) {
      if (event.pointerType === 'mouse') setHovered(pickMarker(event));
      return;
    }
    const marker = pickMarker(event);
    setHovered(marker);
    if (parcelStops || marker === null || !marker.state.selectable) return;
    callbacks.onDestinationSelect(marker.storeId);
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== pointer.id) return;
    pointer.active = false;
    pointer.id = -1;
    pointer.multiTouch = false;
  };

  const onPointerLeave = (): void => {
    if (pointer.active) return;
    setHovered(null);
  };

  if (!firstPerson) {
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('pointerleave', onPointerLeave);
  }

  const update: ChapterScene['update'] = (snapshot, deltaMs, parcelView) => {
    if (disposed) return;
    const deltaSeconds = THREE.MathUtils.clamp(deltaMs, 0, MAX_FRAME_DELTA_MS) / 1000;
    elapsedSeconds += deltaSeconds;

    const sceneSnapshot = sceneSnapshotOf(snapshot);
    environment.update(elapsedSeconds, deltaSeconds);
    depot.update(elapsedSeconds, deltaSeconds);
    town.update(elapsedSeconds, deltaSeconds);
    markers.update(snapshot, elapsedSeconds, deltaSeconds);
    lift?.update(snapshot, elapsedSeconds, deltaSeconds);
    const pose = resolveVehiclePose(snapshot, sceneSnapshot);
    vehicle?.update(parcelView?.walking ? { ...pose, vehicle: 'walk' } : pose, deltaSeconds);
    if (receipts && parcelView?.delivered !== undefined) {
      const count = parcelView.delivered;
      receipts.forEach((box, index) => {
        box.visible = count > (PARCEL_STOPS[index - 1]?.through ?? 0);
      });
    }
    if (parcelView) {
      const boxes = Math.ceil(parcelPile.length * parcelView.stock);
      for (let index = 0; index < parcelPile.length; index += 1) {
        parcelPile[index].visible = index < boxes;
      }
    }

    // The active city leg wins; otherwise show the selected plan preview.
    const activeLeg = snapshot.activeLeg ?? null;
    const activeRoute =
      activeLeg !== null ? routeViewFromLegs([activeLeg], `active:${activeLeg.mode}`, 'Active leg') : null;
    if (activeRoute !== null) {
      route.show(activeRoute, 'active');
    } else {
      const preview = selectedPreview(snapshot);
      route.show(
        preview !== null
          ? routeViewFromLegs(preview.legs, `preview:${preview.id}`, preview.name)
          : null,
        'preview', parcelView?.retro,
      );
    }
    route.update(elapsedSeconds, deltaSeconds);

    const hovered = pointer.hovered;
    const cursor = !parcelStops && hovered !== null && hovered.state.selectable ? 'pointer' : '';
    if (cursor !== lastCursor) {
      canvas.style.cursor = cursor;
      lastCursor = cursor;
    }

    stage.update(deltaSeconds);
    const eye = parcelView?.eye;
    const gear = parcelView?.gear ?? 0;
    const riding = gear >= 3 && !parcelView?.parked && !parcelView?.forklift;
    if (eye) {
      const fov = parcelView?.fov ?? 68;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      const groundEye = groundAt(eye.x, eye.z) + 1.7;
      eyeHeight = eyeHeight === null ? groundEye : THREE.MathUtils.damp(eyeHeight, groundEye, 12, deltaSeconds);
      camera.position.set(eye.x, eyeHeight, eye.z);
      const horizontal = Math.cos(eye.pitch);
      eyeTarget.set(
        eye.x + Math.sin(eye.yaw) * horizontal,
        eyeHeight + Math.sin(eye.pitch),
        eye.z - Math.cos(eye.yaw) * horizontal,
      );
      if (riding) {
        const dx = Math.sin(eye.yaw), dz = -Math.cos(eye.yaw);
        const length = gear === 6 ? 9 : gear === 5 ? 7.6 : 5.3;
        const distance = length * (parcelView?.follow ?? 1) * Math.max(1, .88 / camera.aspect);
        // Swing up above the vehicle when reversing against a wall.
        let clear = distance;
        for (let t = .75; t < distance; t += .35) {
          if (behindBuilding(eye.x - dx*t, eye.z - dz*t)) {
            clear = Math.max(.35, t - .45);
            break;
          }
        }
        boom = Math.min(clear / distance, THREE.MathUtils.damp(boom, 1, 5, deltaSeconds));
        const rise = distance * (.56 + .56*(1-boom) - THREE.MathUtils.clamp(eye.pitch,-.42,.22));
        camera.position.set(eye.x - dx*distance*boom, eyeHeight + rise, eye.z - dz*distance*boom);
        eyeTarget.set(eye.x + dx*2.4, eyeHeight - .5, eye.z + dz*2.4);
      } else boom = 1;
      camera.lookAt(eyeTarget);
      if (parcelView?.forklift) {
        camera.position.set(25.9, 2.65, -4.65);
        camera.lookAt(25.9, 1.05, -8.4);
      }
      for (const item of camera.children) {
        if (item !== carriedBox) item.visible = !riding && !parcelView?.forklift;
      }
    }
    if (carriedBox) {
      const parked = parcelView?.parked;
      if (!parked || parcelView?.room || parcelView?.flight) cargoTime = 1;
      else if (previousCargo && parked.count !== previousCargo.count) {
        const filling = parked.count > previousCargo.count;
        const depth = parked.gear === 6 ? 2.5 : parked.gear === 5 ? 2.1 : .6;
        const hand = filling ? cargoFrom : cargoTo;
        const bay = filling ? cargoTo : cargoFrom;
        camera.localToWorld(hand.set(-.12,-.28,-.78));
        bay.set(parked.x-Math.sin(parked.yaw)*depth,
          groundAt(parked.x,parked.z)+(parked.gear >= 5 ? 1.05 : .88),
          parked.z+Math.cos(parked.yaw)*depth);
        cargoTime = 0;
      }
      previousCargo = parked ? {...parked} : undefined;
      const flight = parcelView?.flight;
      carriedBox.visible = !!flight || cargoTime < 1;
      if (cargoTime < 1) {
        cargoTime = Math.min(1,cargoTime+deltaSeconds*2.55);
        carriedBox.position.lerpVectors(cargoFrom,cargoTo,THREE.MathUtils.smoothstep(cargoTime,0,1));
        carriedBox.position.y += .26*Math.sin(cargoTime*Math.PI);
        carriedBox.rotation.set(0,-(parked?.yaw ?? 0),0);
      }
      if (flight) {
        const t = flight.elapsed / flight.duration;
        if (t === 0) {
          camera.localToWorld(launch.set(.19, -.23, -.68));
          landingPoint.set(flight.x, groundAt(flight.x, flight.z) + .22, flight.z);
        }
        carriedBox.position.lerpVectors(launch, landingPoint, t);
        // Constant gravity between release and the ground-height-adjusted landing.
        carriedBox.position.y += 4.905 * (flight.duration / 1000) ** 2 * t * (1 - t);
        carriedBox.rotation.x = t * Math.PI * 2;
      }
    }
    if (firstPerson && parcelView) {
      if (weather && eye) weather(elapsedSeconds, eye.x, eye.z);
      if (daylight) daylight(elapsedSeconds + (parcelView.retro ? 291 : 0));
      const placed = parcelView.loose;
      if (looseParcel) looseParcel(placed?.x ?? 0, placed?.z ?? 0, placed?.count ?? 0, parcelView.kind ?? '', parcelView.address ?? '', parcelView.retro);
      if (life) life(elapsedSeconds, riding ? eye : undefined, camera.position);
      if (equipment) equipment(parcelView.gear ?? 0, parcelView.count ?? 0, parcelView.speed ?? 0, elapsedSeconds, parcelView.handling, parcelView.retro ? parcelView.kind : '');
      if (livery) livery(parcelView.company ?? 'Quay Post', parcelView.theme ?? 0, parcelView.retro, parcelView.parked?.doors);
      const vehicleState = riding && eye
        ? { ...eye, yaw: eye.heading, gear, count: parcelView.count ?? 0, riding: true,
            brake: parcelView.brake, turn: parcelView.turn, reverse: parcelView.reverse }
        : parcelView.parked;
      if (fleet) fleet(elapsedSeconds, gear, parcelView.employees ?? 0, vehicleState, parcelView.workPath, parcelView.workProgress);
      if (warehouse) warehouse(elapsedSeconds, parcelView.level ?? 0, parcelView.stock, parcelView.forklift);
    }
    if (finish) finish(!!parcelView?.retro, elapsedSeconds);
    const room = parcelView?.room;
    if (visit) visit(room?.id ?? null);
    if (room && eye) {
      if (camera.parent !== shopScene) shopScene.add(camera);
      const x = room.x + INTERIOR.center.x;
      const z = room.z + INTERIOR.center.z;
      camera.position.set(x, INTERIOR.eyeY, z);
      camera.lookAt(eyeTarget.set(
        x + Math.sin(eye.yaw) * Math.cos(eye.pitch),
        INTERIOR.eyeY + Math.sin(eye.pitch),
        z - Math.cos(eye.yaw) * Math.cos(eye.pitch),
      ));
      renderer.render(shopScene,camera);
    } else {
      if (camera.parent === shopScene) scene.add(camera);
      renderer.render(scene, camera);
    }
    for (const { id, node, point } of districtLabels) {
      const isNext = id !== undefined && snapshot.orders[0]?.stopId === id;
      if (id) node.classList.toggle('is-next', isNext);
      if (firstPerson && !isNext) {
        node.hidden = true;
        continue;
      }
      projected.copy(point).project(camera);
      node.hidden = Math.abs(projected.x) > 1.1 || Math.abs(projected.y) > 1.1 || Math.abs(projected.z) > 1;
      if (!node.hidden) {
        const x = Math.round((projected.x + 1) * mapWidth / 2);
        const y = Math.round((1 - projected.y) * mapHeight / 2);
        node.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      }
    }
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    mapWidth = width;
    mapHeight = height;
    stage.resize(width, height);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.style.cursor = '';
    for (const { node } of districtLabels) node.remove();
    route.dispose();
    stage.dispose();
    scene.clear();
    bag.disposeAll();
    restoreChapterTerrain();
  };

  // Give the canvas a sensible first size even before the host calls resize().
  const initialWidth = canvas.clientWidth || canvas.parentElement?.clientWidth || 1280;
  const initialHeight = canvas.clientHeight || canvas.parentElement?.clientHeight || 720;
  resize(initialWidth, initialHeight);

  return { update, resize, dispose, setResolution: stage.setResolution };
}
