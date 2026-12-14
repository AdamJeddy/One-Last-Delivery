import * as THREE from 'three';
import type { RouteView } from '../shared/contract';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { createChevronTexture } from './textures';
import { createRibbonGeometry, type DisposableBag } from './utils';

export type RouteMode = 'preview' | 'active';

const ROUTE_COLORS: Record<RouteMode, number> = {
  preview: 0x62dcff,
  active: 0xffc05c,
};

const ROUTE_GLOW_COLORS: Record<RouteMode, number> = {
  preview: 0x2bb6e8,
  active: 0xff9d3d,
};

export interface RouteRenderer {
  show(route: RouteView | null, mode: RouteMode, retro?: boolean): void;
  update(elapsedSeconds: number, deltaSeconds: number): void;
  dispose(): void;
}

export interface RouteOptions {
  scene: THREE.Scene;
  bag: DisposableBag;
  factory: PrimitiveFactory;
  anisotropy: number;
}

/** Samples the authored polyline, lifting it clear of the ground along the way. */
function buildRouteSamples(route: RouteView): THREE.Vector3[] {
  const samples: THREE.Vector3[] = [];
  for (let index = 0; index < route.points.length - 1; index += 1) {
    const from = route.points[index]!;
    const to = route.points[index + 1]!;
    const horizontal = Math.hypot(to.x - from.x, to.z - from.z);
    const steps = Math.max(2, Math.ceil(horizontal / 1.4));
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      const x = from.x + (to.x - from.x) * t;
      const z = from.z + (to.z - from.z) * t;
      const authoredY = from.y + (to.y - from.y) * t;
      const ground = terrainHeight(x, z) + 0.2;
      samples.push(new THREE.Vector3(x, Math.max(authoredY, ground), z));
    }
  }
  const last = route.points[route.points.length - 1]!;
  samples.push(new THREE.Vector3(last.x, Math.max(last.y, terrainHeight(last.x, last.z) + 0.2), last.z));
  return samples;
}

export function createRouteRenderer(options: RouteOptions): RouteRenderer {
  const { scene, bag, factory } = options;

  const group = new THREE.Group();
  group.name = 'delivery-route';
  group.visible = false;
  scene.add(group);

  const chevronTexture = bag.add(createChevronTexture(options.anisotropy));
  const routeGeometries: THREE.BufferGeometry[] = [];
  const routeMaterials: THREE.Material[] = [];
  const pulseRings: THREE.Mesh[] = [];
  let beamMaterial: THREE.MeshBasicMaterial | null = null;
  let currentKey: string | null = null;
  let pulseTime = 0;

  const clearRoute = (): void => {
    for (const child of [...group.children]) {
      group.remove(child);
    }
    for (const geometry of routeGeometries) geometry.dispose();
    for (const material of routeMaterials) material.dispose();
    routeGeometries.length = 0;
    routeMaterials.length = 0;
    pulseRings.length = 0;
    beamMaterial = null;
  };

  const track = <T extends THREE.BufferGeometry>(geometry: T): T => {
    routeGeometries.push(geometry);
    return geometry;
  };

  const trackMaterial = <T extends THREE.Material>(material: T): T => {
    routeMaterials.push(material);
    return material;
  };

  const rebuild = (route: RouteView, mode: RouteMode, retro?: boolean): void => {
    const samples = buildRouteSamples(route);
    const color = retro ? 0xffce71 : ROUTE_COLORS[mode];
    const glowColor = retro ? 0xe38a36 : ROUTE_GLOW_COLORS[mode];

    const glowGeometry = createRibbonGeometry(samples, 1.65, 1);
    const ribbonGeometry = createRibbonGeometry(samples, 0.98, 3.1);
    if (!glowGeometry || !ribbonGeometry) return;

    const glowMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        color: glowColor,
        transparent: true,
        opacity: retro ? .105 : .22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const glowMesh = new THREE.Mesh(track(glowGeometry), glowMaterial);
    glowMesh.renderOrder = 4;
    glowMesh.castShadow = false;
    glowMesh.receiveShadow = false;
    group.add(glowMesh);

    const ribbonMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        map: chevronTexture,
        color,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const ribbonMesh = new THREE.Mesh(track(ribbonGeometry), ribbonMaterial);
    ribbonMesh.position.y = 0.04;
    ribbonMesh.renderOrder = 5;
    ribbonMesh.castShadow = false;
    ribbonMesh.receiveShadow = false;
    group.add(ribbonMesh);

    const start = samples[0]!;
    const end = samples[samples.length - 1]!;
    const ringMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const startRing = new THREE.Mesh(factory.torusGeometry(0.85, 0.08), ringMaterial);
    startRing.position.set(start.x, start.y + 0.18, start.z);
    startRing.rotation.x = -Math.PI / 2;
    startRing.castShadow = false;
    group.add(startRing);

    const endRing = new THREE.Mesh(factory.torusGeometry(1.15, 0.11), ringMaterial);
    endRing.position.set(end.x, end.y + 0.24, end.z);
    endRing.rotation.x = -Math.PI / 2;
    endRing.castShadow = false;
    group.add(endRing);
    pulseRings.push(endRing);

    const markerGlowMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        color: glowColor,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    const destinationDisc = new THREE.Mesh(factory.circleGeometry(1.45, 22), markerGlowMaterial);
    destinationDisc.rotation.x = -Math.PI / 2;
    destinationDisc.position.set(end.x, end.y + 0.16, end.z);
    destinationDisc.renderOrder = 4;
    destinationDisc.castShadow = false;
    group.add(destinationDisc);
    pulseRings.push(destinationDisc);

    beamMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const beam = new THREE.Mesh(factory.cylinderGeometry(0.06, 0.16, 2.6, 6), beamMaterial);
    beam.position.set(end.x, end.y + 1.4, end.z);
    beam.castShadow = false;
    group.add(beam);
  };

  return {
    show(route: RouteView | null, mode: RouteMode, retro?: boolean): void {
      const nextKey = route ? `${!!retro}:${mode}:${route.id}:${route.points.length}` : null;
      if (nextKey === currentKey) return;
      currentKey = nextKey;
      clearRoute();
      if (!route) {
        group.visible = false;
        return;
      }
      rebuild(route, mode, retro);
      group.visible = group.children.length > 0;
    },

    update(elapsedSeconds: number, deltaSeconds: number): void {
      if (!group.visible) return;
      pulseTime += deltaSeconds;
      chevronTexture.offset.x -= deltaSeconds * 1.35;
      const pulse = 1 + Math.sin(pulseTime * 3.2) * 0.06;
      for (const ring of pulseRings) {
        ring.scale.setScalar(pulse);
      }
      if (beamMaterial) {
        beamMaterial.opacity = 0.28 + Math.sin(pulseTime * 2.6) * 0.12;
      }
      void elapsedSeconds;
    },

    dispose(): void {
      clearRoute();
      scene.remove(group);
      currentKey = null;
    },
  };
}
