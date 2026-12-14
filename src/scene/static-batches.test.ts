import { expect, it } from 'vitest';
import * as THREE from 'three';
import { batchScenery } from './static-batches';
import { DisposableBag } from './utils';

it('merges painted walls in one block while preserving colours and dynamic lamps', () => {
  const scene = new THREE.Scene();
  const bag = new DisposableBag();
  const cube = bag.add(new THREE.BoxGeometry());
  for (const color of [0xff0000, 0x00ff00, 0x0000ff]) {
    scene.add(new THREE.Mesh(cube, bag.add(new THREE.MeshStandardMaterial({ color }))));
  }
  const lamp = new THREE.Mesh(cube, bag.add(new THREE.MeshStandardMaterial({ emissive: 0xffd966 })));
  scene.add(lamp);
  batchScenery(scene, [...scene.children], bag);
  expect(scene.children).toHaveLength(2);
  expect(lamp.parent).toBe(scene);
  const paint = (scene.children.find(c => c !== lamp) as THREE.Mesh).geometry.attributes.color;
  expect(paint.count).toBe(3 * cube.attributes.position.count);
  expect(paint.getX(0)).toBe(1);
  expect(paint.getY(cube.attributes.position.count)).toBe(1);
  expect(paint.getZ(2 * cube.attributes.position.count)).toBe(1);
  bag.disposeAll();
});
