import * as THREE from 'three';
import { WATERFRONT_LINE, ROAD_HALF_WIDTH } from './streets';
import type { DisposableBag } from './utils';

export const roads: [number, ReadonlyArray<readonly [number, number]>][] = [
    [ROAD_HALF_WIDTH * 2, WATERFRONT_LINE],
    [6, [[-31,7],[-31,-17],[-31,-30],[-22,-33]]],
    [5, [[-31,-17],[-36,-19]]],
    [5.6, [[-31,-10],[-22,-10],[-12,-10],[-5,-13],[4,-13],[8,-8],[10,0],[10,7]]],
    [5.4, [[-4,-13],[2,-17],[7,-23],[14,-26],[23,-27],[30,-29]]],
    [6, [[8,-7],[5,-19],[6,-32],[4,-41]]],
    [6.2, [[32,6],[32,-10],[44,-10],[53,-21],[55,-25]]],
    [5.6, [[32,-10],[32,-24],[26,-27]]],
    [6, [[14,6],[14,-6]]],
    [5.6, [[-31,-29],[-32,-36],[-39,-40]]],
    [6, [[32,-24],[39,-31],[45,-37]]],
    [6.8, [[-68,7.5],[-68,-47],[-65,-57],[-61,-60],[59,-60],[66,-56],[70,-48],[70,7]]],
    [6.2, [[-39,-40],[-52,-52],[-61,-60]]],
    [6.2, [[45,-37],[53,-47],[59,-60]]],
    [6.6, [[-78,7.6],[-82,7],[-85,4],[-85,-22],[-82,-26],[-68,-26]]],
    [6, [[-85,-10],[-68,-10],[-31,-10]]],
    [6, [[44,-10],[70,-10]]],
    [6.4, [[0,7],[0,11]]],
  ];

export function inRoad(x:number, z:number, margin = .4) {
  return roads.some(([width,path]) => path.slice(1).some(([bx,bz],i) => {
    const [ax,az] = path[i];
    const dx=bx-ax, dz=bz-az;
    const t = Math.max(0,Math.min(1, ((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)));
    return Math.hypot(x-ax-t*dx,z-az-t*dz) < width/2 + margin;
  }));
}

// One surface for all junctions, so overlapping turns have no depth seams.
export function buildAvenues(scene: THREE.Scene, bag: DisposableBag) {
  const canvas = document.createElement('canvas');
  canvas.width = 3072; canvas.height = 1536;
  const c = canvas.getContext('2d')!;
  c.scale(16, 18);
  c.translate(1536/16, 1536/18 - 12);
  c.lineCap = c.lineJoin = 'round';
  for (const [offset, color] of [[.64,'#b6a98e'], [.26,'#e1d6bd'], [0,'#62666a']] as const) {
    for (const [width, points] of roads) {
      c.beginPath();
      for (const [x,z] of points) c.lineTo(x,z);
      c.lineWidth = width + offset;
      c.strokeStyle = color;
      c.stroke();
    }
  }
  c.setLineDash([1.45,1.1]);
  c.lineWidth = .115;
  c.strokeStyle = '#efd699';
  c.lineCap = 'butt';
  for (const [,points] of roads) {
    c.beginPath();
    for (const [x,z] of points) c.lineTo(x,z);
    c.stroke();
  }
  const map = bag.add(new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new THREE.Mesh(bag.add(new THREE.PlaneGeometry(3072/16,1536/18)),
    bag.add(new THREE.MeshStandardMaterial({map,alphaTest:.45,roughness:.98})));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0,.245,12-768/18);
  mesh.name = 'harbour-road';
  mesh.receiveShadow = true;
  scene.add(mesh);
}
