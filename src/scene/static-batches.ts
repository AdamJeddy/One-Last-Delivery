import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DisposableBag } from './utils';

// Batch opaque scenery by block so the camera can still cull distant streets.
// Keep dynamic objects and transparent surfaces out of these groups.
export function batchScenery(scene: THREE.Scene, roots: THREE.Object3D[], bag: DisposableBag) {
  const groups = new Map<string, THREE.Mesh[]>();
  for (const root of roots) {
    root.updateWorldMatrix(true, true);
    root.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh.children.length || mesh instanceof THREE.InstancedMesh ||
          Array.isArray(mesh.material) || mesh.material.transparent || mesh.matrixWorld.determinant() <= 0) return;
      const geometry = mesh.geometry;
      const { x, z } = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
      const key = [Math.floor(x / 18), Math.floor(z / 18), mesh.material.uuid, mesh.castShadow,
        mesh.receiveShadow, mesh.renderOrder, !!geometry.index, Object.keys(geometry.attributes).sort()].join('/');
      const group = groups.get(key) ?? [];
      group.push(mesh);
      groups.set(key, group);
    });
  }
  for (const meshes of groups.values()) {
    if (meshes.length < 3) continue;
    const parts = meshes.map(m => m.geometry.clone().applyMatrix4(m.matrixWorld));
    const merged = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (!merged) continue;
    const first = meshes[0];
    const chunk = new THREE.Mesh(bag.add(merged), first.material);
    chunk.castShadow = first.castShadow;
    chunk.receiveShadow = first.receiveShadow;
    chunk.renderOrder = first.renderOrder;
    scene.add(chunk);
    for (const mesh of meshes) mesh.removeFromParent();
  }
}
