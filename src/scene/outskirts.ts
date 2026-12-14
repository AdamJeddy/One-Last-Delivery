import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import type { DisposableBag } from './utils';
import { DISTRICTS } from '../simulation/campaign';
import { createLabelTexture } from './textures';
import { buildLandmarks } from './landmarks';
import { groundAt } from './chapter-layout';

export function buildOutskirts(scene: THREE.Scene, factory: PrimitiveFactory, bag: DisposableBag) {
  buildLandmarks(scene, factory);
  for (const stop of DISTRICTS) {
    if (stop.id !== 'orchard' && stop.id !== 'arcade') continue;
    const farm = stop.id === 'orchard';
    const root = new THREE.Group();
    root.position.set(stop.x,groundAt(stop.x,stop.z),stop.z);
    scene.add(root);
    function box(x:number,y:number,z:number,w:number,h:number,d:number,color:number) {
      const mesh = factory.box(w,h,d,color);
      mesh.position.set(x,y,z);
      root.add(mesh);
      return mesh;
    }
    const cream = 0xffe9be, teal = 0x195058, red = 0xb9452f;
    box(0,1.8,-3,5.36,3.6,4.4,farm ? red : cream);
    box(0,.06,0,2.5,.12,1.5,teal);
    for (const side of [-1,1]) {
      box(side*1.1,.13,0,.095,.035,1.43,0xffca4c);
      box(side*2.58,1.79,-.73,.17,3.6,.14,cream);
    }
    if (farm) {
      box(0,.02,1.25,7.8,.038,3.75,0xc2a477);
      for (const side of [-1,1]) {
        for (let i=0;i<4;i++) box(side*(3.1+i*.7),.49,.23,.12,.98,.12,cream);
        for (const h of [.33,.76]) box(side*4.12,h,.26,2.2,.12,.09,cream);
      }
      for (let i=0;i<9;i++) box(0,3.68+i*.18,-3,5.25-i*.56,.19,4.38,red);
      for (const side of [-1,1]) {
        box(side*1.43,4.38,-3,3.48,.17,5.02,0x3b4e50).rotation.z=-side*.52;
        box(side*.73,1.18,-.71,1.41,2.36,.1,0x7c3026);
        for (const tilt of [-1,1]) box(side*.73,1.18,-.62,.095,2.57,.06,cream).rotation.z=tilt*.54;
        box(side*1.5,1.22,-.64,.12,2.44,.1,cream);
        for(let i=0;i<5;i++) box(side*(1.65+i*.18),1.68,-.77,.03,3.25,.06,0xcf6044);
      }
      box(0,2.47,-.64,3.15,.14,.1,cream);
      for (let i=0;i<6;i++) {
        const x=6+i%3*3.6, z=-6+Math.floor(i/3)*3.5;
        box(x,1.1,z,.3,2.2,.3,0x73422b);
        const crown=factory.icosahedron(1.5,i%2 ? 0x557635 : 0x798f3a);
        crown.position.set(x,2.51,z);
        root.add(crown);
        for (let k=0;k<6;k++) {
          const fruit=factory.icosahedron(.145,k%2 ? 0xe46128 : 0xf2b832);
          fruit.position.set(x+Math.cos(k)*1.26,2.35+.38*Math.sin(i+k),z+Math.sin(k)*1.26);
          root.add(fruit);
        }
      }
      for (let i=0;i<11;i++) box(5+i*.92,.11,-.35,.62,.21,1.85,i%2 ? 0xb58b3c : 0xeac45e);
    } else {
      // Paved shopping terrace from the doors to the outer circuit.
      for (let i=0;i<18;i++) box(-12.8+i*.9,.02,-.08,.89,.039,1.52,i%2 ? 0xd5c8ae : 0xcbbca4);
      for (const x of [-11.3,-7.95,-4.55]) {
        for (let i=0;i<3;i++) {
          const pot = factory.cylinder(.24,.16,.4,8,0xb65532);
          pot.position.set(x-.64+.64*i,.23,.32);
          root.add(pot);
          const shrub = factory.icosahedron(.3,i===1 ? 0xf3936b : 0x548253);
          shrub.position.set(pot.position.x,.59,.32);
          root.add(shrub);
        }
      }
      box(0,3.6,-3,5.72,.3,4.75,teal);
      for (let i=-2;i<=2;i++) {
        box(i,1.27,-.74,.89,2.36,.14,0x285462);
        box(i,1.88,-.65,.81,.9,.04,0x6ea4ac);
        for (let k=0;k<3;k++) box(i-.24+.24*k,.62,-.62,.2,.5+.16*((k+i+3)%3),.12,[0xf89959,0xf0ca57,0xa1c78d][k]);
        box(i,1.29,-.6,.92,.07,.065,cream);
      }
      for(let i=0;i<16;i++) {
        const color=i%2 ? cream : 0x129884;
        box(-2.55+i*.34,2.72,-.5,.34,.1,.78,color).rotation.x=.25;
        box(-2.55+i*.34,2.53,-.12,.335,.22,.07,color);
      }
      for (let i=0;i<3;i++) {
        const x=-4.55-i*3.4;
        box(x,1.65,-3,3.32,3.3,4.3,[0xc96142,0xe8b850,0x5c9287][i]);
        box(x,1.25,-.8,2.75,2.3,.09,teal);
        box(x,2.54,-.6,3.25,.18,.86,cream);
        for(const dx of [-.96,0,.96]) box(x+dx,1.4,-.72,.78,1.64,.06,0x78aaaf);
      }
    }
    const art = createLabelTexture(stop.name, '#ffd478', farm ? 'Fresh produce' : 'Retail arcade', 4);
    bag.add(art.texture);
    const sign = factory.plane(3.8,3.8/art.aspect,bag.add(new THREE.MeshBasicMaterial({map:art.texture, transparent:true})));
    sign.position.set(0,3.26,-.52);
    root.add(sign);
  }
}
