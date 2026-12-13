import * as THREE from 'three';
import type { AnchorKind, WorldAnchor, WorldLayout } from '../shared/contract';

export const TAU = Math.PI * 2;

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Frame-rate independent exponential smoothing. */
export function damp(current: number, target: number, lambda: number, deltaSeconds: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * deltaSeconds));
}

/** Shortest signed difference between two angles, in (-PI, PI]. */
export function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta < -Math.PI) delta += TAU;
  return delta;
}

/** Frame-rate independent angular smoothing along the shortest arc. */
export function dampAngle(current: number, target: number, lambda: number, deltaSeconds: number): number {
  return current + shortestAngle(current, target) * (1 - Math.exp(-lambda * deltaSeconds));
}

export interface Disposable {
  dispose(): void;
}

/**
 * Collects every GPU resource the scene creates so a single `dispose()` call can
 * release geometries, materials and textures. Items can be registered more than
 * once; each is disposed exactly once.
 */
export class DisposableBag {
  private readonly items = new Set<Disposable>();

  add<T extends Disposable>(item: T): T {
    this.items.add(item);
    return item;
  }

  disposeAll(): void {
    for (const item of this.items) item.dispose();
    this.items.clear();
  }
}

export function findAnchor(world: WorldLayout, id: string): WorldAnchor | null {
  for (const anchor of world.anchors) {
    if (anchor.id === id) return anchor;
  }
  return null;
}

export function findAnchorOfKind(world: WorldLayout, kind: AnchorKind): WorldAnchor | null {
  for (const anchor of world.anchors) {
    if (anchor.kind === kind) return anchor;
  }
  return null;
}

/**
 * Builds a flat ribbon (two triangles per segment) along a polyline. Used for
 * roads and for the highlighted delivery route. UVs run along the ribbon length
 * so a repeating chevron texture can animate toward the destination.
 */
export function createRibbonGeometry(
  points: readonly THREE.Vector3[],
  width: number,
  dashLength = 1,
): THREE.BufferGeometry | null {
  const cleaned: THREE.Vector3[] = [];
  for (const point of points) {
    const last = cleaned[cleaned.length - 1];
    if (!last || last.distanceToSquared(point) > 1e-4) cleaned.push(point);
  }
  if (cleaned.length < 2) return null;

  const halfWidth = width / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  let distance = 0;

  for (let i = 0; i < cleaned.length; i += 1) {
    const current = cleaned[i]!;
    const previous = cleaned[Math.max(0, i - 1)]!;
    const next = cleaned[Math.min(cleaned.length - 1, i + 1)]!;

    tangent.subVectors(next, previous);
    tangent.y = 0;
    if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, 1);
    tangent.normalize();

    if (i > 0) {
      const step = cleaned[i - 1]!;
      distance += Math.hypot(current.x - step.x, current.z - step.z);
    }

    const offsetX = -tangent.z * halfWidth;
    const offsetZ = tangent.x * halfWidth;
    positions.push(current.x + offsetX, current.y, current.z + offsetZ);
    positions.push(current.x - offsetX, current.y, current.z - offsetZ);

    const u = dashLength > 0 ? distance / dashLength : 0;
    uvs.push(u, 0, u, 1);

    if (i < cleaned.length - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, c, d, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
