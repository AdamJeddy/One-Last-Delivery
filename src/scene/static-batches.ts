import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DisposableBag } from './utils';

// Preserve lit windows, textures and authored colours on exceptional materials.
// Ordinary painted geometry can share shaders across different paint colours.
function paintKey(mesh: THREE.Mesh) {
  const m = mesh.material;
  if (!(m instanceof THREE.MeshStandardMaterial) || m.type !== 'MeshStandardMaterial' ||
      m.vertexColors || mesh.geometry.hasAttribute('color') || !m.emissive.equals(black) ||
      m.opacity !== 1 || m.alphaTest || m.polygonOffset || m.wireframe ||
      Object.values(m).some(value => value instanceof THREE.Texture)) return null;
  return [m.roughness, m.metalness, m.flatShading, m.side, m.depthWrite, m.depthTest, m.fog, m.toneMapped].join(':');
}
const black = new THREE.Color(0);

// Batch opaque scenery by block so the camera can still cull distant streets.
// Keep dynamic objects and transparent surfaces out of these groups.
export function batchScenery(parent: THREE.Object3D, roots: THREE.Object3D[], bag: DisposableBag) {
  parent.updateWorldMatrix(true, false);
  const worldToParent = parent.matrixWorld.clone().invert();
  const groups = new Map<string, THREE.Mesh[]>();
  for (const root of roots) {
    root.updateWorldMatrix(true, true);
    root.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh.children.length || mesh instanceof THREE.InstancedMesh ||
          Array.isArray(mesh.material) || mesh.material.transparent || mesh.matrixWorld.determinant() <= 0) return;
      const geometry = mesh.geometry;
      const { x, z } = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld);
      const key = [Math.floor(x / 18), Math.floor(z / 18), paintKey(mesh) ?? mesh.material.uuid, mesh.castShadow,
        mesh.receiveShadow, mesh.renderOrder, !!geometry.index, Object.keys(geometry.attributes).sort()].join('/');
      const group = groups.get(key) ?? [];
      group.push(mesh);
      groups.set(key, group);
    });
  }
  for (const meshes of groups.values()) {
    if (meshes.length < 3) continue;
    const painted = paintKey(meshes[0]) !== null && meshes.some(m => m.material !== meshes[0].material);
    const parts = meshes.map(m => {
      const geometry = m.geometry.clone().applyMatrix4(m.matrixWorld).applyMatrix4(worldToParent);
      if (painted) {
        const colors = new Float32Array(geometry.attributes.position.count * 3);
        const color = (m.material as THREE.MeshStandardMaterial).color;
        for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }
      return geometry;
    });
    const merged = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (!merged) continue;
    const first = meshes[0];
    let material = first.material;
    if (painted) {
      const paint = bag.add((first.material as THREE.MeshStandardMaterial).clone());
      paint.color.set(0xffffff);
      paint.vertexColors = true;
      material = paint;
    }
    const chunk = new THREE.Mesh(bag.add(merged), material);
    chunk.castShadow = first.castShadow;
    chunk.receiveShadow = first.receiveShadow;
    chunk.renderOrder = first.renderOrder;
    parent.add(chunk);
    for (const mesh of meshes) mesh.removeFromParent();
  }
}
