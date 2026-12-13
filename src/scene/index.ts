import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { GameSnapshot } from '../shared/contract';
import type { WaterfrontScene, WaterfrontSceneOptions } from '../shared/scene-contract';
import { buildCart } from './cart';
import { buildDepot } from './depot';
import { buildMarkers, type DestinationMarker } from './markers';
import { PrimitiveFactory } from './primitives';
import { createRouteRenderer } from './route';
import { buildEnvironment } from './terrain';
import { DisposableBag } from './utils';

const BASE_FOV = 42;
const BASE_CAMERA_RADIUS = 56;
const HORIZON_COLOR = 0xf1e4c9;
const FOG_COLOR = 0xe2e5d3;
const DRAG_THRESHOLD_PX = 6;
const MAX_PIXEL_RATIO = 2;

function createFrameState(): {
  elapsedSeconds: number;
  width: number;
  height: number;
  hasFramedCamera: boolean;
} {
  return { elapsedSeconds: 0, width: 1, height: 1, hasFramedCamera: false };
}

/**
 * Builds the milestone-1 waterfront renderer.
 *
 * The returned `WaterfrontScene` owns its WebGL context and renders one frame
 * from inside `update(snapshot, deltaMs)`, so the host only has to run the rAF
 * loop, tick the simulation and hand the snapshot over. The scene never mutates
 * simulation state: it reads `snapshot` and reports marker clicks through
 * `callbacks.onDestinationSelect`.
 */
export function createWaterfrontScene(options: WaterfrontSceneOptions): WaterfrontScene {
  const { canvas, world, callbacks } = options;
  const bag = new DisposableBag();
  const factory = new PrimitiveFactory(bag);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, MAX_PIXEL_RATIO));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(HORIZON_COLOR);
  scene.fog = new THREE.Fog(FOG_COLOR, 85, 235);

  const camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.5, 700);
  camera.position.set(30, 30, 34);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 1.2, -3);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.enablePan = false;
  controls.rotateSpeed = 0.7;
  controls.zoomSpeed = 0.9;
  controls.minDistance = 26;
  controls.maxDistance = 130;
  controls.minPolarAngle = 0.38;
  controls.maxPolarAngle = 1.3;
  controls.update();

  // Warm late-afternoon key light over the sea plus a cool fill from the hill.
  const hemisphere = new THREE.HemisphereLight(0xbfe4ff, 0x5a5a3c, 0.95);
  scene.add(hemisphere);

  const keyLight = new THREE.DirectionalLight(0xffe2b0, 2.3);
  keyLight.position.set(-34, 46, 38);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.left = -58;
  keyLight.shadow.camera.right = 58;
  keyLight.shadow.camera.top = 58;
  keyLight.shadow.camera.bottom = -58;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 170;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.035;
  keyLight.shadow.camera.updateProjectionMatrix();
  scene.add(keyLight);
  scene.add(keyLight.target);

  const fillLight = new THREE.DirectionalLight(0x9cc8ff, 0.55);
  fillLight.position.set(44, 30, -24);
  scene.add(fillLight);
  scene.add(fillLight.target);

  const environment = buildEnvironment({ scene, world, bag, factory, anisotropy });
  const depot = buildDepot({ scene, world, bag, factory, anisotropy });
  const markers = buildMarkers(scene, bag, world, factory, anisotropy);
  const cart = buildCart({ scene, bag, factory });
  const route = createRouteRenderer({ scene, bag, factory, anisotropy });

  const frame = createFrameState();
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
    hovered: null as DestinationMarker | null,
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

  const pickMarker = (event: PointerEvent): DestinationMarker | null => {
    movePointerToNdc(event);
    raycaster.setFromCamera(pointerNdc, camera);
    const intersections = raycaster.intersectObjects(markers.hitTargets as THREE.Object3D[], false);
    for (const intersection of intersections) {
      const marker = markers.markerForObject(intersection.object);
      if (marker) return marker;
    }
    return null;
  };

  const setHovered = (marker: DestinationMarker | null): void => {
    if (pointer.hovered === marker) return;
    pointer.hovered = marker;
    markers.setHovered(marker);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pointer.active) {
      // A second finger means the player is pinching/zooming, not selecting.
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
      const dx = event.clientX - pointer.startX;
      const dy = event.clientY - pointer.startY;
      const distance = Math.hypot(dx, dy);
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
    if (!marker || !marker.state.selectable) return;
    const destinationId = marker.destinationId;
    if (destinationId === null) return;
    callbacks.onDestinationSelect(destinationId);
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

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerLeave);

  const frameInitialCamera = (aspect: number): void => {
    const direction = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
    const radius =
      BASE_CAMERA_RADIUS *
      THREE.MathUtils.clamp(1.55 / Math.max(aspect, 0.5), 1, 1.95);
    camera.position.copy(controls.target).addScaledVector(direction, radius);
    controls.update();
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    const safeWidth = Math.max(1, Math.floor(width));
    const safeHeight = Math.max(1, Math.floor(height));
    frame.width = safeWidth;
    frame.height = safeHeight;

    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, MAX_PIXEL_RATIO));
    renderer.setSize(safeWidth, safeHeight, false);

    const aspect = safeWidth / safeHeight;
    camera.aspect = aspect;
    const portraitBlend = THREE.MathUtils.clamp((1.15 - aspect) / 0.65, 0, 1);
    camera.fov = THREE.MathUtils.lerp(BASE_FOV, 58, portraitBlend);
    camera.updateProjectionMatrix();

    if (!frame.hasFramedCamera) {
      frame.hasFramedCamera = true;
      frameInitialCamera(aspect);
    }
    controls.update();
  };

  const update = (snapshot: GameSnapshot, deltaMs: number): void => {
    if (disposed) return;
    const deltaSeconds = THREE.MathUtils.clamp(deltaMs, 0, 120) / 1000;
    frame.elapsedSeconds += deltaSeconds;
    const elapsed = frame.elapsedSeconds;

    environment.update(elapsed, deltaSeconds);
    depot.update(elapsed, deltaSeconds);

    const activeRoute = snapshot.activeDelivery ? snapshot.activeDelivery.route : null;
    if (activeRoute) {
      route.show(activeRoute, 'active');
    } else {
      route.show(snapshot.previewRoute, 'preview');
    }
    route.update(elapsed, deltaSeconds);

    const deliveringDestinationId = activeRoute ? activeRoute.destinationId : null;
    markers.update(
      snapshot.destinations,
      snapshot.selectedDestinationId,
      deliveringDestinationId,
      elapsed,
      deltaSeconds,
    );
    cart.update(snapshot, deltaSeconds);

    const cursor =
      pointer.hovered !== null && pointer.hovered.state.selectable ? 'pointer' : '';
    if (cursor !== lastCursor) {
      canvas.style.cursor = cursor;
      lastCursor = cursor;
    }

    controls.update(deltaSeconds);
    renderer.render(scene, camera);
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
    controls.dispose();
    route.dispose();
    scene.clear();
    bag.disposeAll();
    renderer.dispose();
    renderer.forceContextLoss();
  };

  // Give the canvas a sensible first size even before the host calls resize().
  const initialWidth =
    canvas.clientWidth || canvas.parentElement?.clientWidth || 1280;
  const initialHeight =
    canvas.clientHeight || canvas.parentElement?.clientHeight || 720;
  resize(initialWidth, initialHeight);

  return { update, resize, dispose };
}
