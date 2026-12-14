import * as THREE from 'three';
import type { DisposableBag } from './utils';
import type { PrimitiveFactory } from './primitives';

const palettes = [['#13474d','#ffb642'],['#172f54','#ef7356'],['#472341','#e9adcf']];
export function brandFleet(scene: THREE.Scene, factory: PrimitiveFactory, bag: DisposableBag) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const c = canvas.getContext('2d')!;
  const map = bag.add(new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const paint = bag.add(new THREE.MeshStandardMaterial({ map, roughness: .52, emissiveMap: map, emissive: 0x555555 }));
  for (const truck of [false, true]) {
    const vehicle = scene.getObjectByName(truck ? 'fleet-truck' : 'fleet-van');
    if (!vehicle) continue;
    for (const side of [-1,1]) {
      const decal = factory.plane(2.88, 1.08, paint, {castShadow:false});
      decal.position.set(side * (truck ? 1.015 : .951), truck ? 1.95 : 1.44, truck ? -1 : -.7);
      decal.rotation.y = side * Math.PI / 2;
      vehicle.add(decal);
    }
  }
  let previous = '';
  return (company: string, theme: number) => {
    const key = company + '/' + theme;
    if (key === previous) return;
    previous = key;
    const [ink, amber] = palettes[theme] ?? palettes[0];
    c.fillStyle = ink;
    c.fillRect(0,0,1024,384);
    c.fillStyle = amber;
    for (let x = -150; x < 1060; x += 55) {
      c.beginPath();
      c.moveTo(x,384); c.lineTo(x+28,348); c.lineTo(x+52,348); c.lineTo(x+24,384); c.fill();
    }
    // Isometric parcel and three speed lines.
    for (const [index,points] of [[[186,68],[292,123],[186,176],[80,123]],
      [[80,135],[180,186],[180,300],[80,246]],[[192,186],[292,135],[292,246],[192,300]]].entries()) {
      c.beginPath();
      for (const [x,y] of points) c.lineTo(x,y);
      c.fillStyle = ['#fff2d8',amber,'#e07639'][index];
      c.fill();
    }
    c.fillStyle = amber;
    for(let i=0;i<3;i++) c.fillRect(12+12*i,150+26*i,55-12*i,10);
    c.font = 'bold 110px Arial';
    c.fillStyle = '#fff2d8';
    c.fillText(company.toUpperCase(),335,203,650);
    c.font = 'bold 38px Arial';
    c.fillStyle = amber;
    c.fillText('H A R B O U R    /    P A R C E L S',340,268,622);
    map.needsUpdate = true;
  };
}
