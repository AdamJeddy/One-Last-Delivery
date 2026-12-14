import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { LANDMARKS } from '../shared/neighbourhood';
import { WATER_LEVEL } from './terrain';
import { groundAt } from './chapter-layout';

// Local coordinates keep the trim and masonry together on each plot.
export function buildLandmarks(scene: THREE.Scene, f: PrimitiveFactory) {
  const cream = 0xffe7b8, slate = 0x254756, copper = 0xb95632, oak = 0x81432b;
  function plot(index:number) {
    const {x,z} = LANDMARKS[index];
    const root = new THREE.Group();
    root.position.set(x,groundAt(x,z),z);
    scene.add(root);
    return root;
  }
  function at(parent:THREE.Object3D,m:THREE.Mesh,x:number,y:number,z:number) {
    parent.add(m);
    m.position.set(x,y,z);
    return m;
  }
  function box(p:THREE.Object3D,x:number,y:number,z:number,w:number,h:number,d:number,c:number) {
    return at(p,f.box(w,h,d,c),x,y,z);
  }
  function drum(p:THREE.Object3D,y:number,a:number,b:number,h:number,c:number) {
    return at(p,f.cylinder(a,b,h,16,c),0,y,0);
  }

  // A broken tree line gives depth behind the northern roofs.
  for (let i=0;i<128;i++) {
    const x = -91 + (i*37)%182;
    const z = -80 - (i*13%29);
    const y = groundAt(x,z);
    const h = 3.6 + i%9*.45;
    const tree = new THREE.Group();
    tree.position.set(x,y,z);
    scene.add(tree);
    drum(tree,h*.22,.14,.3,h*.65,oak);
    for (let tier=0;tier<3;tier++) {
      at(tree,f.cone(h*(.32-.052*tier),h*.56,7,[0x27534c,0x386953,0x53825b][tier]),0,h*(.42+.21*tier),0);
    }
  }

  // Planked fishing launches with wheelhouses and signal flags.
  for (const [x,z,yaw,paint] of [[-22,21,-.55,0xaa4129],[18,24,.57,0x216570],[41,19,-.22,0xcd792b],[-51,26,.74,0x216570]]) {
    const boat = new THREE.Group();
    boat.position.set(x,WATER_LEVEL,z);
    boat.rotation.y=yaw;
    scene.add(boat);
    for(let i=-5;i<=5;i++) {
      const w=2.68 - Math.max(0,Math.abs(i)-2)**2*.21;
      box(boat,0,.24,i*.62,w,.86,.63,paint);
      box(boat,0,.73,i*.62,w+.08,.14,.63,cream);
      box(boat,0,.82,i*.62,w-.23,.06,.6,oak);
    }
    box(boat,0,1.4,-.55,1.93,1.19,2.18,cream);
    box(boat,0,2.13,-.55,2.16,.2,2.43,slate);
    for(const side of [-1,1]) {
      box(boat,side*.98,1.67,-.55,.06,.55,1.93,slate);
      box(boat,side*.46,1.67,.56,.78,.55,.07,slate);
      for(const dz of [-1.24,0,1.24]) at(boat,f.cylinder(.32,.32,.17,10,0x202c36),side*1.38,.57,dz).rotation.z=Math.PI/2;
    }
    box(boat,0,3.22,0,.085,2.3,.085,oak);
    box(boat,.4,4.03,0,.8,.42,.06,paint);
    box(boat,0,3.08,0,1.82,.07,.07,slate);
  }

  const mill = plot(0);
  drum(mill,4,1.48,2.36,8,cream);
  drum(mill,.48,2.32,2.4,.96,oak);
  drum(mill,8,.065,1.95,2.65,copper);
  for (const y of [3.2,6.9]) drum(mill,y,2.1,2.1,.22,slate);
  for(let i=0;i<12;i++) {
    const a=i*Math.PI/6;
    box(mill,2*Math.sin(a),3.7,2*Math.cos(a),.09,1,.09,oak);
    box(mill,2*Math.sin(a+.262),4.15,2*Math.cos(a+.262),1.1,.095,.1,oak).rotation.y=a+.262;
  }
  box(mill,0,1,2.26,1.1,2,.15,slate);
  for(let i=0;i<4;i++) {
    const sail=new THREE.Group();
    mill.add(sail);
    sail.position.set(0,6.5,2.48);
    sail.rotation.z=.62+i*Math.PI/2;
    box(sail,0,2.84,0,.16,5.72,.16,oak);
    box(sail,.59,3.72,0,1.04,3.94,.075,cream);
    for(let j=0;j<7;j++) box(sail,.59,1.76+j*.65,.05,1.18,.06,.11,oak);
    box(sail,1.12,3.72,0,.09,4,.12,oak);
  }
  at(mill,f.icosahedron(.42,copper),0,6.5,2.6);
  for(const x of [-6.8,-2.8,1.2,5.2,9.2]) {
    box(mill,x,.025,9.1,3.89,.05,9,0xa47643);
    for(let i=0;i<11;i++) {
      const z = 5+i*.82;
      box(mill,x,.11,z,3.7,.16,.69,0xbf8b39);
      for(let j=0;j<5;j++) {
        const h = .16+.14*Math.abs(Math.sin(x+j*5+i));
        box(mill,x-1.48+.74*j,.18+h/2,z,.72,h,.56,(i+j)%3 ? 0xe4b554 : 0xf4cf6b);
      }
    }
  }

  const tower = plot(1);
  box(tower,0,5,0,4.6,10,4.6,copper);
  for(const y of [.4,5.85,9.9]) box(tower,0,y,0,5,.36,5,cream);
  for(const x of [-2.14,2.14]) for(const z of [-2.14,2.14]) box(tower,x,5,z,.4,10,.4,cream);
  for(let i=0;i<4;i++) {
    const face = new THREE.Group();
    tower.add(face);
    face.rotation.y=i*Math.PI/2;
    box(face,0,2.3,2.31,1.85,4.6,.14,slate);
    for(const x of [-.5,0,.5]) box(face,x,3.4,2.4,.38,1.94,.1,0xffc864);
    for(const r of [1.62,1.44]) at(face,f.cylinder(r,r,.1,32,r>1.5?slate:cream),0,7.94,r>1.5?2.33:2.44).rotation.x=Math.PI/2;
    for(let k=0;k<12;k++) {
      const a=k*Math.PI/6;
      box(face,Math.sin(a)*1.2,7.94+Math.cos(a)*1.2,2.51,.09,.23,.06,slate).rotation.z=-a;
    }
    box(face,.44,8.21,2.55,1.1,.12,.08,slate).rotation.z=.55;
    box(face,-.25,8.19,2.56,.8,.14,.08,slate).rotation.z=-.78;
  }
  at(tower,f.cylinder(.12,3.84,4,4,0x287574),0,12,0).rotation.y=Math.PI/4;
  drum(tower,14.4,.04,.1,1.3,oak);
  at(tower,f.icosahedron(.3,0xffbd41),0,15,0);

  const tank = plot(2);
  for(const x of [-1.54,1.54]) for(const z of [-1.54,1.54]) {
    box(tank,x,3,z,.28,6,.28,slate);
    box(tank,0,3,z,.15,6.46,.15,slate).rotation.z=Math.sign(x)*.48;
    box(tank,x,3,0,.15,6.46,.15,slate).rotation.x=Math.sign(z)*.48;
  }
  drum(tank,7.4,2.34,2.34,3.6,0x348489);
  for(const y of [5.7,7.4,9.1]) drum(tank,y,2.41,2.41,.24,cream);
  drum(tank,9.84,.15,2.65,1.4,copper);
  for(const x of [-.36,.36]) box(tank,x,4.65,2.56,.08,9.3,.08,slate);
  for(let i=0;i<21;i++) box(tank,0,.34+i*.43,2.56,.81,.08,.08,slate);
}
