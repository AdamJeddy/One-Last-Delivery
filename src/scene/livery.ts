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
  const rear: THREE.Object3D[] = [];
  for (const truck of [false, true]) {
    const vehicle = scene.getObjectByName(truck ? 'fleet-truck' : 'fleet-van');
    if (!vehicle) continue;
    const trim = new THREE.Group();
    vehicle.add(trim);
    rear.push(trim);
    const z = truck ? -2.647 : -2.244;
    const height = truck ? 1.48 : .94;
    for (const side of [-1,1]) {
      const band = factory.box(truck ? .9 : .82,.17,.018,0xae352b);
      band.position.set(side*(truck ? .46 : .43),height,z);
      trim.add(band);
      const reflector = factory.box(.13,.065,.023,0xffcb74);
      reflector.position.set(side*.73,height,z-.014);
      trim.add(reflector);
    }
    const badge = factory.plane(.72,.27,paint,{castShadow:false});
    badge.rotation.y = Math.PI;
    badge.position.set(-.43,height+.43,z-.015);
    trim.add(badge);
    for (const side of [-1,1]) {
      const decal = factory.plane(2.88, 1.08, paint, {castShadow:false});
      decal.position.set(side * (truck ? 1.015 : .951), truck ? 1.95 : 1.44, truck ? -1 : -.7);
      decal.rotation.y = side * Math.PI / 2;
      vehicle.add(decal);
    }
  }
  let previous = '';
  return (company: string, theme: number, retro = false, open = false) => {
    for (const group of rear) group.visible = retro && !open;
    const key = company + '/' + theme + '/' + retro;
    if (key === previous) return;
    previous = key;
    if (retro) {
      const red = ['#b2362c','#245075','#5d3150'][theme] ?? '#b2362c';
      c.fillStyle = '#e6d6b6';
      c.fillRect(0,0,1024,384);
      c.fillStyle = red;
      c.fillRect(0,286,1024,70);
      c.font = 'bold 136px Georgia';
      c.fillText(company.toUpperCase(),50,172,930);
      c.fillStyle = '#382e2b';
      c.font = 'bold 44px Georgia';
      c.fillText('H A R B O U R    •    P A R C E L S',54,242,920);
      map.needsUpdate = true;
      return;
    }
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
