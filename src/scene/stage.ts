/**
 * Renderer/camera/lights foundation for the chapter-2 scene.
 *
 * The milestone-1 demo keeps its own copy of this setup in `scene/index.ts`; the
 * chapter scene is an alternative entry (`?chapter=waterfront` loads the demo),
 * so only one WebGL renderer and one canvas context ever exist at a time.
 * Everything that draws the town is reused from the existing scene modules.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const MAX_PIXEL_RATIO = 2;

export interface StagePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SceneStageOptions {
  readonly canvas: HTMLCanvasElement;
  readonly background: number;
  readonly fogColor: number;
  readonly fogNear: number;
  readonly fogFar: number;
  readonly baseFov: number;
  readonly portraitFov: number;
  readonly cameraNear: number;
  readonly cameraFar: number;
  /** Direction from the look target towards the camera (normalized internally). */
  readonly direction: StagePoint;
  /** Centre of the content sphere that the framing keeps on screen. */
  readonly center: StagePoint;
  readonly radius: number;
  /** Extra multiplier on the fitted distance; > 1 leaves a margin. */
  readonly padding: number;
  /** Positive value lowers the look target so the town sits above the HUD dock. */
  readonly targetDrop: number;
  readonly minDistance: number;
  readonly maxDistance: number;
  readonly firstPerson?: boolean;
  readonly minPolarAngle: number;
  readonly maxPolarAngle: number;
}

export interface SceneStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly anisotropy: number;
  setResolution(maxRatio: number): void;
  resize(width: number, height: number): void;
  update(deltaSeconds: number): void;
  dispose(): void;
}

/**
 * Builds the camera, lights and renderer once. `resize` fits the whole content
 * sphere (six addresses, both lift landings and the depot) for the current
 * aspect ratio, which is what keeps the same framing usable on a phone held in
 * portrait.
 */
export function createSceneStage(options: SceneStageOptions): SceneStage {
  const renderer = new THREE.WebGLRenderer({
    canvas: options.canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  let resolution = options.firstPerson ? 1.25 : MAX_PIXEL_RATIO;
  const pixelRatio = () => Math.min(globalThis.devicePixelRatio ?? 1, resolution);
  renderer.setPixelRatio(pixelRatio());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(options.background);
  scene.fog = new THREE.Fog(options.fogColor, options.fogNear, options.fogFar);

  const camera = new THREE.PerspectiveCamera(options.baseFov, 16 / 9, options.cameraNear, options.cameraFar);

  const controls = new OrbitControls(camera, options.canvas);
  controls.enabled = !options.firstPerson;
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.enablePan = false;
  controls.rotateSpeed = 0.7;
  controls.zoomSpeed = 0.9;
  controls.minDistance = options.minDistance;
  controls.maxDistance = options.maxDistance;
  controls.minPolarAngle = options.minPolarAngle;
  controls.maxPolarAngle = options.maxPolarAngle;

  // Warm late-afternoon key light over the sea plus a cool fill from the hill.
  const hemisphere = new THREE.HemisphereLight(0xbfe4ff, 0x5a5a3c, 0.95);
  scene.add(hemisphere);

  const keyLight = new THREE.DirectionalLight(0xffe2b0, 2.3);
  keyLight.position.set(-34, 46, 38);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.left = -64;
  keyLight.shadow.camera.right = 64;
  keyLight.shadow.camera.top = 64;
  keyLight.shadow.camera.bottom = -64;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 190;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.035;
  keyLight.shadow.camera.updateProjectionMatrix();
  scene.add(keyLight);
  scene.add(keyLight.target);

  const fillLight = new THREE.DirectionalLight(0x9cc8ff, 0.55);
  fillLight.position.set(44, 30, -24);
  scene.add(fillLight);
  scene.add(fillLight.target);

  const targetPoint = new THREE.Vector3(
    options.center.x,
    options.center.y - options.targetDrop,
    options.center.z,
  );
  const viewDirection = new THREE.Vector3(
    options.direction.x,
    options.direction.y,
    options.direction.z,
  ).normalize();

  let framedAspect = 0;
  let disposed = false;

  const fitCamera = (aspect: number): void => {
    const halfVertical = THREE.MathUtils.degToRad(camera.fov) / 2;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * Math.max(aspect, 0.1));
    const limitingHalfAngle = Math.max(0.16, Math.min(halfVertical, halfHorizontal));
    const distance = THREE.MathUtils.clamp(
      (options.radius / Math.sin(limitingHalfAngle)) * options.padding,
      options.minDistance,
      options.maxDistance,
    );
    controls.target.copy(targetPoint);
    camera.position.copy(targetPoint).addScaledVector(viewDirection, distance);
    controls.update();
    framedAspect = aspect;
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    const safeWidth = Math.max(1, Math.floor(width));
    const safeHeight = Math.max(1, Math.floor(height));
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(safeWidth, safeHeight, false);

    const aspect = safeWidth / safeHeight;
    camera.aspect = aspect;
    if (options.firstPerson) {
      camera.fov = aspect < 0.85 ? 76 : 62;
      camera.updateProjectionMatrix();
      return;
    }
    const portraitBlend = THREE.MathUtils.clamp((1.15 - aspect) / 0.65, 0, 1);
    camera.fov = THREE.MathUtils.lerp(options.baseFov, options.portraitFov, portraitBlend);
    camera.updateProjectionMatrix();

    // Re-frame when the viewport shape actually changes (orientation flip) but
    // never fight the player's own orbit after they start steering the camera.
    if (framedAspect === 0 || Math.abs(aspect - framedAspect) > 0.02) {
      fitCamera(aspect);
    } else {
      controls.update();
    }
  };

  const update = (deltaSeconds: number): void => {
    if (disposed || options.firstPerson) return;
    controls.update(deltaSeconds);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };

  // Place the camera roughly where the first fit will put it so even a frame
  // rendered before the host calls resize() shows the whole town.
  camera.position.copy(targetPoint).addScaledVector(viewDirection, options.maxDistance * 0.72);
  controls.target.copy(targetPoint);
  camera.lookAt(targetPoint);
  controls.update();

  return {
    renderer,
    scene,
    camera,
    controls,
    anisotropy: Math.min(renderer.capabilities.getMaxAnisotropy(), 8),
    setResolution(maxRatio) {
      resolution = maxRatio;
      renderer.setPixelRatio(pixelRatio());
    },
    resize,
    update,
    dispose,
  };
}
