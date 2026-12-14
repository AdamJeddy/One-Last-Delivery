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

  // Distant coastline and countryside -------------------------------------
  // Everything below stays clear of the walkable town (x -74..76,
  // z -73..11.25), the bridge corridor (|x| < 3.05 to z 40) and the island at
  // (0, 40); the bay's centre line keeps Island Light's sightline open from
  // the quay. Opaque flat-shaded primitives with shadows off share one
  // material signature, so the existing static batch pass folds each 18 m
  // block into a single chunk. Ridges, crags, islets and sailboats each sit
  // inside one block; the two headlands span a few blocks.
  const coastLook = { roughness: 1, flatShading: true, castShadow: false, receiveShadow: false } as const;
  const rockTones = [0x8b8175, 0x756f6b, 0x9c8e7c, 0x6a6b71] as const;
  const grassTones = [0x6d8352, 0x7f925c] as const;
  const firTones = [0x27534c, 0x386953, 0x53825b] as const;

  function coastBox(p:THREE.Object3D,x:number,y:number,z:number,w:number,h:number,d:number,c:number) {
    return at(p,f.box(w,h,d,c,coastLook),x,y,z);
  }
  function column(p:THREE.Object3D,x:number,z:number,radius:number,height:number,color:number,base=-.45) {
    const rock = at(p,f.cylinder(radius*.56,radius,height,6,color,coastLook),x,base+height/2,z);
    rock.rotation.y = x*.47 + z*.31;
    return base + height;
  }
  function spire(p:THREE.Object3D,x:number,z:number,base:number,radius:number,height:number,color:number) {
    const peak = at(p,f.cone(radius,height,5,color,coastLook),x,base+height/2,z);
    peak.rotation.y = x*.37 + z*.23;
    peak.rotation.z = (x-z)*.008;
    return base + height;
  }
  function turf(p:THREE.Object3D,x:number,z:number,y:number,radius:number,color:number=grassTones[0]) {
    at(p,f.cylinder(radius*.84,radius,.28,7,color,coastLook),x,y+.12,z).rotation.y = x*.53 + z*.37;
    return y + .26;
  }
  function fir(p:THREE.Object3D,x:number,y:number,z:number,size:number) {
    at(p,f.cylinder(.14*size,.24*size,1.2*size,6,0x5b4230,coastLook),x,y+.52*size,z).rotation.y = x*.7 + z;
    for(let tier=0;tier<3;tier++) {
      const cone = at(p,f.cone((1.08-tier*.25)*size,(1.55-tier*.12)*size,7,firTones[tier],coastLook),x,y+(1.15+tier*.78)*size,z);
      cone.rotation.y = tier*.62 + x*.37 + z*.19;
    }
  }
  function landColumn(p:THREE.Object3D,cx:number,cz:number,base:number,x:number,z:number,radius:number,height:number,color:number) {
    return column(p,x,z,radius,height,color,groundAt(cx+x,cz+z)-base-.3);
  }
  type FirPlanting = readonly [x:number,z:number,size:number];
  function islet(x:number,z:number,radius:number,height:number,trees:readonly FirPlanting[],peak:number,grass:number=grassTones[0]) {
    const g = new THREE.Group();
    g.name = 'landmarks:islet';
    g.position.set(x,WATER_LEVEL,z);
    scene.add(g);

    // A low sand shelf carries a main rock, a skirt of outcrops and a small
    // spire, with every fir rooted on the grass cap.
    column(g,0,0,radius,1.5,0xc7b48c,-.85);
    const fringe = column(g,radius*.96,radius*.3,radius*.58,height*.82,rockTones[1]);
    turf(g,radius*.96,radius*.3,fringe,radius*.58*.58,grassTones[1]);
    column(g,-radius*.9,-radius*.26,radius*.54,height*.68,rockTones[2]);
    column(g,radius*.3,-radius*.96,radius*.52,height*.76,rockTones[0]);
    column(g,radius*.78,-radius*.62,radius*.36,height*.48,rockTones[2]);
    const spike = column(g,-radius*.28,radius*.98,radius*.6,height*.88,rockTones[3]);
    const top = column(g,0,0,radius*.82,height,rockTones[0]);
    const cap = turf(g,0,0,top,radius*.82*.58,grass);
    if(peak>0) spire(g,-radius*.28,radius*.98,spike,radius*.22,peak,rockTones[2]);
    for(const [dx,dz,size] of trees) fir(g,dx*radius,cap,dz*radius,size);
  }
  function sailboat(x:number,z:number,yaw:number,hull:number,mainsail:number,jib:number,pennant:number,size:number) {
    const boat = new THREE.Group();
    boat.name = 'landmarks:sailboat';
    boat.position.set(x,WATER_LEVEL,z);
    boat.rotation.y = yaw;
    boat.scale.setScalar(size);
    scene.add(boat);

    // Double-ended hull with a cream sheer stripe and a dark waterline.
    const widths = [1.0,1.34,1.5,1.44,1.22,.86];
    for(let i=0;i<widths.length;i++) {
      const plankZ = -1.7 + i*.68, w = widths[i];
      coastBox(boat,0,.18,plankZ,w,.6,.7,hull);
      coastBox(boat,0,.5,plankZ,w+.07,.12,.72,0xf0e2c4);
      coastBox(boat,0,-.08,plankZ,w*.86,.18,.7,0x3b3b3d);
    }
    coastBox(boat,0,.2,2.08,.44,.56,.58,hull);
    coastBox(boat,0,.52,2.08,.5,.12,.6,0xf0e2c4);
    coastBox(boat,0,.2,-2.08,.86,.56,.58,hull);
    coastBox(boat,0,.52,-2.08,.93,.12,.6,0xf0e2c4);
    coastBox(boat,0,.6,-.35,1.02,.12,2.6,0x9a6c44);
    coastBox(boat,0,.82,-.62,.68,.32,1.25,0xf1e3c6);
    coastBox(boat,0,.96,-.62,.78,.08,1.35,hull);

    // Bowsprit, mast and boom, then the two triangular sails.
    at(boat,f.cylinder(.035,.065,1.3,5,0x6b4a32,coastLook),0,.66,2.5).rotation.x = Math.PI/2;
    at(boat,f.cylinder(.06,.1,5.6,6,0x6b4a32,coastLook),0,3.42,.3);
    at(boat,f.cylinder(.045,.045,2.7,5,0x6b4a32,coastLook),0,1.5,-1.0).rotation.x = Math.PI/2;
    const main = at(boat,f.cone(2.0,3.3,3,mainsail,coastLook),0,3.23,-.9);
    main.scale.z = .06;
    main.rotation.y = Math.PI/2;
    const foresail = at(boat,f.cone(1.35,2.9,3,jib,coastLook),0,2.87,2.0);
    foresail.scale.z = .055;
    foresail.rotation.y = Math.PI/2;
    coastBox(boat,.27,6.02,.3,.46,.26,.06,pennant).rotation.z = -.15;
    at(boat,f.cone(.1,.22,5,0x6b4a32,coastLook),0,6.33,.3);
  }

  // Two rocky headlands flank the bay, well outside the bridge and island
  // corridor. Warm flat-shaded rock, muted turf and blue-green firs keep the
  // retro silhouette while staying inside the 115 m retro fog range.
  const westCliffs = new THREE.Group();
  westCliffs.name = 'landmarks:west-cliffs';
  westCliffs.position.set(-88,WATER_LEVEL,30);
  scene.add(westCliffs);
  let shelf = column(westCliffs,0,0,7.6,8.8,rockTones[0]);
  let cap = turf(westCliffs,0,0,shelf,4.25,grassTones[0]);
  fir(westCliffs,-1.5,cap,-.5,1.85);
  fir(westCliffs,1.5,cap,-1.0,1.55);
  fir(westCliffs,2.3,cap,1.4,1.35);
  spire(westCliffs,-2.6,2.2,shelf,1.5,3.2,rockTones[2]);
  spire(westCliffs,2.9,-2.1,shelf,1.1,2.4,rockTones[1]);
  shelf = column(westCliffs,-5.7,4.4,5.3,5.5,rockTones[1]);
  cap = turf(westCliffs,-5.7,4.4,shelf,2.95,grassTones[1]);
  fir(westCliffs,-5.9,cap,4.1,1.6);
  fir(westCliffs,-4.6,cap,5.4,1.25);
  spire(westCliffs,-7.6,3.0,shelf,.9,1.7,rockTones[2]);
  shelf = column(westCliffs,5.2,3.0,4.2,4.2,rockTones[2]);
  cap = turf(westCliffs,5.2,3.0,shelf,2.35,grassTones[0]);
  fir(westCliffs,5.4,cap,2.8,1.5);
  fir(westCliffs,4.4,cap,3.9,1.2);
  spire(westCliffs,6.9,4.2,shelf,.85,1.5,rockTones[3]);
  shelf = column(westCliffs,3.6,-5.0,4.7,4.9,rockTones[1]);
  cap = turf(westCliffs,3.6,-5.0,shelf,2.6,grassTones[1]);
  fir(westCliffs,3.8,cap,-5.0,1.55);
  spire(westCliffs,5.5,-6.2,shelf,.9,1.7,rockTones[2]);
  shelf = column(westCliffs,-4.4,-8.0,2.1,6.5,rockTones[0]);
  cap = turf(westCliffs,-4.4,-8.0,shelf,1.15,grassTones[0]);
  fir(westCliffs,-4.4,cap,-8.0,1.45);
  column(westCliffs,7.8,5.0,2.5,2.1,rockTones[3]);
  column(westCliffs,-8.8,.8,2.3,1.7,rockTones[1]);
  column(westCliffs,7.4,-4.6,2.2,1.8,rockTones[0]);
  column(westCliffs,-2.0,8.6,2.4,2.0,rockTones[2]);
  column(westCliffs,1.8,-9.2,2.0,1.5,rockTones[3]);
  column(westCliffs,9.0,1.8,1.8,1.3,rockTones[1]);
  column(westCliffs,-9.6,6.0,2.0,1.4,rockTones[3]);

  const eastCliffs = new THREE.Group();
  eastCliffs.name = 'landmarks:east-cliffs';
  eastCliffs.position.set(90,WATER_LEVEL,30);
  scene.add(eastCliffs);
  shelf = column(eastCliffs,0,0,7.0,7.8,rockTones[2]);
  cap = turf(eastCliffs,0,0,shelf,3.95,grassTones[1]);
  fir(eastCliffs,-1.3,cap,-.6,1.8);
  fir(eastCliffs,1.2,cap,-1.1,1.5);
  fir(eastCliffs,2.1,cap,1.2,1.3);
  spire(eastCliffs,2.4,1.8,shelf,1.35,2.8,rockTones[1]);
  spire(eastCliffs,-2.1,-1.8,shelf,1.05,2.2,rockTones[3]);
  shelf = column(eastCliffs,-4.9,4.0,4.5,4.7,rockTones[0]);
  cap = turf(eastCliffs,-4.9,4.0,shelf,2.5,grassTones[0]);
  fir(eastCliffs,-5.1,cap,4.2,1.55);
  fir(eastCliffs,-4.0,cap,5.1,1.2);
  spire(eastCliffs,-6.5,2.8,shelf,.85,1.5,rockTones[2]);
  shelf = column(eastCliffs,5.8,2.0,4.1,5.3,rockTones[1]);
  cap = turf(eastCliffs,5.8,2.0,shelf,2.3,grassTones[1]);
  fir(eastCliffs,6.0,cap,2.2,1.65);
  fir(eastCliffs,5.0,cap,1.1,1.25);
  spire(eastCliffs,7.2,3.2,shelf,.9,1.8,rockTones[2]);
  shelf = column(eastCliffs,-2.3,-5.2,3.9,3.7,rockTones[3]);
  cap = turf(eastCliffs,-2.3,-5.2,shelf,2.15,grassTones[0]);
  fir(eastCliffs,-2.1,cap,-5.0,1.45);
  spire(eastCliffs,-3.8,-6.2,shelf,.8,1.3,rockTones[1]);
  shelf = column(eastCliffs,1.9,-8.5,1.9,5.9,rockTones[0]);
  cap = turf(eastCliffs,1.9,-8.5,shelf,1.05,grassTones[1]);
  fir(eastCliffs,1.9,cap,-8.5,1.35);
  spire(eastCliffs,2.3,-8.2,shelf,.7,1.4,rockTones[2]);
  column(eastCliffs,8.4,4.8,2.2,1.8,rockTones[3]);
  column(eastCliffs,-8.2,-.6,2.1,1.6,rockTones[2]);
  column(eastCliffs,7.6,-4.8,2.2,1.6,rockTones[1]);
  column(eastCliffs,-1.6,8.5,2.3,1.8,rockTones[0]);
  column(eastCliffs,-6.8,-8.0,2.0,1.4,rockTones[2]);
  column(eastCliffs,9.0,.4,1.8,1.4,rockTones[3]);

  // Wooded rock outcrops frame the east and west edges of the town, each
  // fitted inside a single 18 m batch block outside the walkable boundary.
  const westRidge = new THREE.Group();
  westRidge.name = 'landmarks:west-ridge';
  const wrx = -83, wrz = -45, wry = groundAt(wrx,wrz)-.45;
  westRidge.position.set(wrx,wry,wrz);
  scene.add(westRidge);
  let land = landColumn(westRidge,wrx,wrz,wry,0,0,3.2,5.0,rockTones[0]);
  cap = turf(westRidge,0,0,land,1.85,grassTones[0]);
  fir(westRidge,-.7,cap,.1,1.7);
  fir(westRidge,.8,cap,-.5,1.35);
  spire(westRidge,-1.15,-.95,land,1.15,2.1,rockTones[2]);
  land = landColumn(westRidge,wrx,wrz,wry,-3.6,3.8,2.6,3.4,rockTones[1]);
  cap = turf(westRidge,-3.6,3.8,land,1.5,grassTones[1]);
  fir(westRidge,-3.7,cap,3.9,1.5);
  spire(westRidge,-4.3,3.1,land,.85,1.3,rockTones[3]);
  land = landColumn(westRidge,wrx,wrz,wry,2.8,-4.2,2.5,3.0,rockTones[2]);
  cap = turf(westRidge,2.8,-4.2,land,1.45,grassTones[0]);
  fir(westRidge,2.9,cap,-4.0,1.35);
  land = landColumn(westRidge,wrx,wrz,wry,3.8,4.4,2.2,2.4,rockTones[3]);
  cap = turf(westRidge,3.8,4.4,land,1.28,grassTones[1]);
  fir(westRidge,3.9,cap,4.5,1.15);
  land = landColumn(westRidge,wrx,wrz,wry,-2.4,-5.6,2.0,2.4,rockTones[2]);
  cap = turf(westRidge,-2.4,-5.6,land,1.16,grassTones[0]);
  spire(westRidge,-2.9,-6.0,land,.75,1.1,rockTones[1]);
  landColumn(westRidge,wrx,wrz,wry,4.4,1.0,1.7,1.6,rockTones[1]);
  landColumn(westRidge,wrx,wrz,wry,-4.9,-1.4,1.6,1.4,rockTones[3]);
  landColumn(westRidge,wrx,wrz,wry,.6,7.0,1.6,1.3,rockTones[2]);
  landColumn(westRidge,wrx,wrz,wry,-.4,-7.2,1.6,1.5,rockTones[0]);
  landColumn(westRidge,wrx,wrz,wry,4.0,-6.8,1.5,1.3,rockTones[3]);
  landColumn(westRidge,wrx,wrz,wry,-4.2,7.0,1.4,1.1,rockTones[0]);

  const eastRidge = new THREE.Group();
  eastRidge.name = 'landmarks:east-ridge';
  const erx = 85, erz = -45, ery = groundAt(erx,erz)-.45;
  eastRidge.position.set(erx,ery,erz);
  scene.add(eastRidge);
  land = landColumn(eastRidge,erx,erz,ery,0,0,3.0,4.4,rockTones[2]);
  cap = turf(eastRidge,0,0,land,1.75,grassTones[1]);
  fir(eastRidge,-.6,cap,.2,1.6);
  fir(eastRidge,.7,cap,-.4,1.3);
  spire(eastRidge,-1.05,-1.0,land,1.0,1.8,rockTones[1]);
  land = landColumn(eastRidge,erx,erz,ery,-3.2,3.0,2.3,3.0,rockTones[0]);
  cap = turf(eastRidge,-3.2,3.0,land,1.35,grassTones[0]);
  fir(eastRidge,-3.3,cap,3.1,1.45);
  spire(eastRidge,-3.8,2.3,land,.75,1.2,rockTones[3]);
  land = landColumn(eastRidge,erx,erz,ery,2.5,-3.6,2.4,2.8,rockTones[1]);
  cap = turf(eastRidge,2.5,-3.6,land,1.4,grassTones[1]);
  fir(eastRidge,2.6,cap,-3.4,1.3);
  land = landColumn(eastRidge,erx,erz,ery,.4,4.9,1.9,2.0,rockTones[3]);
  cap = turf(eastRidge,.4,4.9,land,1.1,grassTones[0]);
  fir(eastRidge,.5,cap,5.0,1.05);
  land = landColumn(eastRidge,erx,erz,ery,-2.4,-5.0,1.8,1.8,rockTones[2]);
  cap = turf(eastRidge,-2.4,-5.0,land,1.05,grassTones[1]);
  landColumn(eastRidge,erx,erz,ery,3.0,3.0,1.5,1.4,rockTones[3]);
  landColumn(eastRidge,erx,erz,ery,-3.8,-2.0,1.5,1.2,rockTones[0]);
  landColumn(eastRidge,erx,erz,ery,.4,-7.0,1.6,1.3,rockTones[1]);
  landColumn(eastRidge,erx,erz,ery,3.0,-5.4,1.5,1.3,rockTones[2]);
  landColumn(eastRidge,erx,erz,ery,-.8,7.0,1.6,1.2,rockTones[3]);
  landColumn(eastRidge,erx,erz,ery,-4.2,5.4,1.4,1.1,rockTones[0]);

  // Two low crags behind the northern tree line add depth to the hillside.
  const nwCrag = new THREE.Group();
  nwCrag.name = 'landmarks:nw-crag';
  const nwx = -81, nwz = -118, nwy = groundAt(nwx,nwz)-.45;
  nwCrag.position.set(nwx,nwy,nwz);
  scene.add(nwCrag);
  land = landColumn(nwCrag,nwx,nwz,nwy,0,0,2.8,4.2,rockTones[2]);
  cap = turf(nwCrag,0,0,land,1.6,grassTones[0]);
  fir(nwCrag,-.6,cap,.1,1.55);
  fir(nwCrag,.7,cap,-.4,1.25);
  spire(nwCrag,-1.05,-.95,land,.95,1.8,rockTones[1]);
  land = landColumn(nwCrag,nwx,nwz,nwy,-3.4,2.8,2.2,2.8,rockTones[0]);
  cap = turf(nwCrag,-3.4,2.8,land,1.28,grassTones[1]);
  fir(nwCrag,-3.5,cap,2.9,1.4);
  spire(nwCrag,-3.9,2.1,land,.72,1.1,rockTones[3]);
  land = landColumn(nwCrag,nwx,nwz,nwy,2.6,-2.8,2.1,2.4,rockTones[1]);
  cap = turf(nwCrag,2.6,-2.8,land,1.22,grassTones[0]);
  fir(nwCrag,2.7,cap,-2.6,1.2);
  landColumn(nwCrag,nwx,nwz,nwy,4.2,1.8,1.7,1.5,rockTones[3]);
  landColumn(nwCrag,nwx,nwz,nwy,-4.6,-1.4,1.6,1.3,rockTones[2]);
  landColumn(nwCrag,nwx,nwz,nwy,.4,5.6,1.6,1.2,rockTones[0]);
  landColumn(nwCrag,nwx,nwz,nwy,.2,-6.2,1.6,1.2,rockTones[3]);

  const neCrag = new THREE.Group();
  neCrag.name = 'landmarks:ne-crag';
  const nex = 81, nez = -118, ney = groundAt(nex,nez)-.45;
  neCrag.position.set(nex,ney,nez);
  scene.add(neCrag);
  land = landColumn(neCrag,nex,nez,ney,0,0,2.6,3.8,rockTones[0]);
  cap = turf(neCrag,0,0,land,1.5,grassTones[1]);
  fir(neCrag,-.55,cap,.1,1.5);
  fir(neCrag,.6,cap,-.4,1.2);
  spire(neCrag,-1.0,-.9,land,.9,1.6,rockTones[2]);
  land = landColumn(neCrag,nex,nez,ney,-3.0,2.4,2.1,2.6,rockTones[2]);
  cap = turf(neCrag,-3.0,2.4,land,1.22,grassTones[0]);
  fir(neCrag,-3.1,cap,2.5,1.35);
  spire(neCrag,-3.5,1.8,land,.7,1.0,rockTones[3]);
  land = landColumn(neCrag,nex,nez,ney,2.6,-2.6,2.0,2.2,rockTones[3]);
  cap = turf(neCrag,2.6,-2.6,land,1.16,grassTones[1]);
  fir(neCrag,2.7,cap,-2.4,1.2);
  landColumn(neCrag,nex,nez,ney,4.0,1.6,1.6,1.3,rockTones[1]);
  landColumn(neCrag,nex,nez,ney,-4.2,-1.4,1.5,1.2,rockTones[0]);
  landColumn(neCrag,nex,nez,ney,.4,5.4,1.5,1.1,rockTones[2]);
  landColumn(neCrag,nex,nez,ney,.2,-5.8,1.5,1.1,rockTones[3]);

  // Offshore islets: each footprint fits one 18 m block, with a sand shelf,
  // rock skirt, grass cap, fir clump and a low rock spire.
  islet(-45,81,4.4,2.7,[[-.2,.08,1.7],[.16,-.12,1.35],[.04,.26,1.1]],1.6,grassTones[0]);
  islet(45,81,4.9,3.0,[[-.18,.04,1.9],[.18,-.16,1.55],[-.02,.24,1.3],[.28,.18,1.05]],2.0,grassTones[1]);
  islet(-81,99,5.2,3.4,[[-.2,.05,2.05],[.12,-.16,1.7],[-.02,.25,1.4],[.28,.14,1.15]],2.3,grassTones[0]);
  islet(99,81,4.7,3.0,[[-.22,.06,1.85],[.14,-.12,1.55],[.06,.26,1.2]],1.9,grassTones[1]);
  islet(-81,63,3.4,2.2,[[-.15,.02,1.55],[.15,-.08,1.25],[.02,.22,1.0]],1.3,grassTones[0]);
  islet(99,63,3.6,2.4,[[-.16,.04,1.6],[.16,-.1,1.3],[.04,.25,1.05]],1.4,grassTones[1]);

  // Distant sailboats sit broadside to the quay, beyond the island crossing
  // and clear of the bay's centre line. The cream sails and warm hulls echo
  // the retro sunset palette without adding transparent or emissive surfaces.
  sailboat(-27,63,1.32,0xb34a33,0xfae9c8,0xe8c48a,0xa73f2c,1.12);
  sailboat(27,63,1.78,0x2a6b74,0xf7ead2,0xf0d6a2,0xd9a14a,1.02);
  sailboat(-64,86,-1.28,0xc28a48,0xf1e1c5,0xe4c79a,0x2a6b74,1.22);
  sailboat(66,112,1.95,0xeee0c4,0xf7e7c6,0xd9b98a,0xb34a33,1.25);
  sailboat(81,63,1.08,0xb34a33,0xf9ecd4,0xe6c793,0x2a6b74,.96);
  sailboat(-104,68,-1.5,0x2a6b74,0xf3e4c8,0xdfc292,0xd9a14a,1.08);
}
