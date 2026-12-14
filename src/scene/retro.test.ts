import { expect, it } from 'vitest';
import * as THREE from 'three';
import { prepareSurfaces } from './retro';
import { parcelPaint } from './loose-parcel';
import { batchScenery } from './static-batches';
import { DisposableBag } from './utils';

it('keeps roof, wall and deck textures separate after scenery merging', () => {
  const scene = new THREE.Scene();
  const bag = new DisposableBag();
  const material = bag.add(new THREE.MeshStandardMaterial());
  const add = (w:number,h:number,d:number) => {
    const m = new THREE.Mesh(bag.add(new THREE.BoxGeometry(w,h,d)),material);
    scene.add(m);
    return m;
  };
  add(3,4,5);
  add(4,.25,3).rotation.z = .5;
  add(7,.3,22).name = 'timber-deck';
  prepareSurfaces(scene);
  batchScenery(scene,[...scene.children],bag);
  expect(scene.children).toHaveLength(1);
  prepareSurfaces(scene,true);
  const uv = (scene.children[0] as THREE.Mesh).geometry.getAttribute('harbourUV');
  expect([0,24,48].map(i=>uv.getZ(i))).toEqual([0,3,1]);
  expect(uv.array.every(Number.isFinite)).toBe(true);
  bag.disposeAll();
});

it('distinguishes courier parcel types and falls back to standard cardboard', () => {
  expect(parcelPaint('Unknown')).toEqual(parcelPaint('Standard'));
  expect(parcelPaint('Express').tape).not.toBe(parcelPaint('Fragile').tape);
  expect(parcelPaint('Last parcel').tape).toBe(0xb32923);
});
