import * as THREE from 'three';
import type { WorldLayout } from '../shared/contract';
import type { PrimitiveFactory } from './primitives';
import { COAST_Z, isCourierTown, terrainHeight, WATER_LEVEL } from './terrain';
import { createLabelTexture } from './textures';
import { findAnchor, findAnchorOfKind, type DisposableBag } from './utils';

export interface DepotLayer {
  update(elapsedSeconds: number, deltaSeconds: number): void;
}

export interface DepotOptions {
  scene: THREE.Scene;
  world: WorldLayout;
  bag: DisposableBag;
  factory: PrimitiveFactory;
  anisotropy: number;
  /** Optional kicker line for the depot sign (the chapter names the town). */
  signKicker?: string;
}

interface BobbingBoat {
  readonly group: THREE.Group;
  readonly baseY: number;
  readonly phase: number;
}

function addCrate(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  size: number,
  rotation: number,
): void {
  const crate = new THREE.Group();
  const body = factory.box(size, size * 0.85, size, 0xb07a44, { roughness: 0.92 });
  body.position.y = 0;
  crate.add(body);

  const bandMaterial = factory.standard(0x7a5230, { roughness: 0.9 });
  const bandGeometry = factory.boxGeometry(size * 1.04, size * 0.09, size * 1.04);
  for (const offset of [-0.24, 0.24]) {
    const band = new THREE.Mesh(bandGeometry, bandMaterial);
    band.position.y = size * 0.85 * offset;
    band.castShadow = true;
    band.receiveShadow = true;
    crate.add(band);
  }

  crate.position.set(x, y, z);
  crate.rotation.y = rotation;
  parent.add(crate);
}

function buildDepotBuilding(
  scene: THREE.Scene,
  factory: PrimitiveFactory,
  bag: DisposableBag,
  world: WorldLayout,
  anisotropy: number,
  signKicker: string,
): THREE.Vector3 {
  const depotAnchor = findAnchor(world, 'depot') ?? findAnchorOfKind(world, 'depot');
  const anchor = depotAnchor
    ? depotAnchor.position
    : { x: 0, y: 0.2, z: 1.5 };

  const buildingX = anchor.x - 0.4;
  const buildingZ = anchor.z - 5.0;
  const groundY = terrainHeight(buildingX, buildingZ);
  const root = new THREE.Group();
  root.position.set(buildingX, groundY, buildingZ);
  scene.add(root);

  const stone = 0x8f887c;
  const wall = 0xe7d8b8;
  const timber = 0x6b4a2f;
  const roof = 0x596f6d;

  const plinth = factory.box(9.0, 0.5, 5.9, stone, { roughness: 0.95 });
  plinth.position.y = 0.25;
  root.add(plinth);

  const body = factory.box(8.6, 4.0, 5.4, wall, { roughness: 0.92 });
  body.position.y = 2.0;
  root.add(body);

  const roofSlab = factory.box(9.4, 0.3, 6.1, roof, { roughness: 0.85 });
  roofSlab.position.y = 4.15;
  root.add(roofSlab);

  const parapetFront = factory.box(9.4, 0.5, 0.18, stone, { roughness: 0.9 });
  parapetFront.position.set(0, 4.55, 3.0);
  root.add(parapetFront);
  const parapetBack = factory.box(9.4, 0.5, 0.18, stone, { roughness: 0.9 });
  parapetBack.position.set(0, 4.55, -3.0);
  root.add(parapetBack);
  const parapetLeft = factory.box(0.18, 0.5, 6.1, stone, { roughness: 0.9 });
  parapetLeft.position.set(-4.6, 4.55, 0);
  root.add(parapetLeft);
  const parapetRight = factory.box(0.18, 0.5, 6.1, stone, { roughness: 0.9 });
  parapetRight.position.set(4.6, 4.55, 0);
  root.add(parapetRight);

  const roofHut = factory.box(2.6, 1.0, 1.8, 0x7d766a, { roughness: 0.9 });
  roofHut.position.set(-2.2, 4.8, -0.6);
  root.add(roofHut);
  const vent = factory.cylinder(0.35, 0.35, 0.9, 8, 0x5f5a50, { roughness: 0.8 });
  vent.position.set(2.8, 4.75, -1.4);
  root.add(vent);

  // Timber corner posts and cross beams for the harbour-warehouse look.
  const cornerGeometry = factory.boxGeometry(0.28, 4.0, 0.28);
  const cornerMaterial = factory.standard(timber, { roughness: 0.9 });
  for (const x of [-4.2, 4.2]) {
    for (const z of [-2.6, 2.6]) {
      const corner = new THREE.Mesh(cornerGeometry, cornerMaterial);
      corner.position.set(x, 2.0, z);
      corner.castShadow = true;
      corner.receiveShadow = true;
      root.add(corner);
    }
  }
  const sill = factory.box(8.8, 0.24, 0.24, timber, { roughness: 0.9 });
  sill.position.set(0, 0.62, 2.62);
  root.add(sill);

  // Front door, warm windows and the big depot sign facing the courtyard.
  const doorFrame = factory.box(2.05, 2.75, 0.16, 0x4d3c2c, { roughness: 0.9 });
  doorFrame.position.set(2.1, 1.38, 2.72);
  root.add(doorFrame);
  const door = factory.box(1.65, 2.45, 0.22, 0x8a6339, { roughness: 0.9 });
  door.position.set(2.1, 1.23, 2.8);
  root.add(door);

  const windowMaterial = factory.standard(0xffd9a0, {
    roughness: 0.4,
    emissive: 0xffb45c,
    emissiveIntensity: 1.1,
  });
  for (const x of [-2.6, -0.6]) {
    const windowFrame = factory.box(1.75, 1.4, 0.16, 0x4d3c2c, { roughness: 0.9 });
    windowFrame.position.set(x, 1.7, 2.72);
    root.add(windowFrame);
    const windowPane = factory.mesh(factory.boxGeometry(1.45, 1.1, 0.2), windowMaterial);
    windowPane.position.set(x, 1.7, 2.78);
    root.add(windowPane);
  }

  if (isCourierTown()) {
    const trim = (x:number,y:number,z:number,w:number,h:number,d:number,color:number) => {
      const part = factory.box(w,h,d,color);
      part.position.set(x,y,z);
      root.add(part);
      return part;
    };
    const ocean = 0x21505a;
    const cream = 0xffedbe;
    for (const x of [-2.6,-.6]) {
      trim(x,1.7,2.91,.065,1.14,.05,ocean);
      trim(x,1.72,2.91,1.5,.065,.05,ocean);
      trim(x,1.05,2.88,1.87,.13,.38,cream);
    }
    for (let i = 0; i < 14; i++) {
      const x = -3.68 + i * .32;
      const tone = i % 2 ? cream : 0xc34e32;
      trim(x,2.48,3.19,.32,.07,.92,tone).rotation.x = .18;
      trim(x,2.31,3.63,.32,.19,.065,tone);
    }
    trim(2.1,1.24,2.94,1.63,2.44,.06,ocean);
    trim(2.1,1.81,2.99,1.23,.7,.05,0x93b2ad);
    trim(2.1,1.81,3.04,.06,.7,.06,cream);
    trim(2.1,.8,2.99,1.26,.94,.05,0x32636b);
    trim(2.64,1.24,3.07,.23,.085,.13,0xeaa64f);
    for (const x of [-4.45,4.45]) trim(x,2,2.84,.16,4,.16,ocean);
    trim(0,4.73,3.1,9.48,.22,.22,ocean);
    for (const side of [-1,1]) {
      const panel = trim(0,5.22,side*1.53,9.65,.16,3.46,ocean);
      panel.rotation.x = side*.34;
      for (let i=-4; i<=4; i++) trim(i,5.33,side*1.53,.055,.08,3.46,0x46747a).rotation.x = side*.34;
    }
    trim(0,5.88,0,9.84,.14,.24,0x173e48);
    for (const x of [-4.56,4.56]) for(let i=0;i<8;i++) {
      trim(x,4.85+i*.12,0,.12,.125,5.55-i*.68,cream);
    }
    vent.visible = roofHut.visible = false;
  }

  const signLabel = createLabelTexture('Harbour Depot', '#ffd479', signKicker, anisotropy);
  bag.add(signLabel.texture);
  const signMaterial = new THREE.MeshBasicMaterial({
    map: signLabel.texture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  bag.add(signMaterial);
  const signWidth = 6.0;
  const sign = factory.plane(signWidth, signWidth / signLabel.aspect, signMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  sign.position.set(0, 3.2, 2.86);
  root.add(sign);

  const lampArm = factory.box(0.16, 0.16, 0.9, timber, { roughness: 0.9 });
  lampArm.position.set(3.6, 2.9, 2.85);
  root.add(lampArm);
  const lanternMaterial = factory.standard(0xffe6b0, {
    roughness: 0.35,
    emissive: 0xffc46b,
    emissiveIntensity: 1.6,
  });
  const lantern = factory.mesh(factory.boxGeometry(0.36, 0.46, 0.36), lanternMaterial);
  lantern.position.set(3.6, 2.65, 3.3);
  root.add(lantern);

  const lampLight = new THREE.PointLight(0xffcf8a, 8, 18, 1.8);
  lampLight.position.set(3.6, 2.55, 3.3);
  lampLight.castShadow = false;
  root.add(lampLight);

  return new THREE.Vector3(anchor.x, terrainHeight(anchor.x, anchor.z), anchor.z);
}

function buildYard(
  scene: THREE.Scene,
  factory: PrimitiveFactory,
  depotAnchor: THREE.Vector3,
  bag: DisposableBag,
): void {
  const padMaterial = new THREE.MeshStandardMaterial({
    color: 0xb5ab98,
    roughness: 0.98,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  bag.add(padMaterial);
  const pad = new THREE.Mesh(factory.circleGeometry(7.2, 26), padMaterial);
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(depotAnchor.x, depotAnchor.y + 0.06, depotAnchor.z - 1.0);
  pad.receiveShadow = true;
  if (!isCourierTown()) scene.add(pad);

  const crates: Array<[number, number, number, number, number]> = [
    [4.0, 0.85, 1.05, 1.1, 0],
    [5.1, 0.35, 0.7, -0.35, 0],
    [4.0, 0.83, 0.85, 1.1, 0.8925],
    [-4.6, 0.35, 0.6, 0.5, 0],
    [-4.6, 0.35, 0.4, 0.5, 0.51],
    [-6.0, 1.6, 0.55, 0.9, 0],
  ];
  const yardY = depotAnchor.y;
  for (const [x, z, size, rotation, stack] of crates) {
    if (isCourierTown() && x > 0) continue;
    addCrate(
      scene,
      factory,
      depotAnchor.x + x,
      yardY + size * 0.425 + stack,
      depotAnchor.z + z,
      size,
      rotation,
    );
  }

  const barrel = factory.cylinder(0.42, 0.42, 0.8, 10, 0x7a5433, { roughness: 0.9 });
  barrel.position.set(depotAnchor.x - 5.2, yardY + 0.4, depotAnchor.z - 1.2);
  scene.add(barrel);
  const barrelTop = factory.cylinder(0.36, 0.36, 0.08, 10, 0x5c3c24, { roughness: 0.9 });
  barrelTop.position.set(depotAnchor.x - 5.2, yardY + 0.84, depotAnchor.z - 1.2);
  scene.add(barrelTop);

  if (isCourierTown()) return;
  // A small signpost pointing along the waterfront.
  const postMaterial = factory.standard(0x6b4a2f, { roughness: 0.9 });
  const post = factory.mesh(factory.cylinderGeometry(0.09, 0.11, 2.4, 6), postMaterial);
  post.position.set(depotAnchor.x + 8.4, yardY + 1.2, depotAnchor.z + 2.6);
  scene.add(post);
  const board = factory.box(1.5, 0.42, 0.12, 0xd9c49a, { roughness: 0.9 });
  board.position.set(depotAnchor.x + 8.4, yardY + 2.2, depotAnchor.z + 2.6);
  board.rotation.y = -0.45;
  scene.add(board);
}

function buildPierAndBoats(
  scene: THREE.Scene,
  factory: PrimitiveFactory,
): BobbingBoat[] {
  const pierX = 7.4;
  const deckY = 0.13;
  const deck = factory.box(3.4, 0.18, 8.2, 0x96714a, { roughness: 0.95 });
  deck.position.set(pierX, deckY, COAST_Z + 4.8);
  scene.add(deck);

  const postGeometry = factory.cylinderGeometry(0.14, 0.16, 2.7, 6);
  const postMaterial = factory.standard(0x7a5a3a, { roughness: 0.95 });
  for (const z of [COAST_Z - 0.3, COAST_Z + 1.8, COAST_Z + 3.9, COAST_Z + 6.0, COAST_Z + 7.1]) {
    for (const x of [pierX - 1.5, pierX + 1.5]) {
      const post = new THREE.Mesh(postGeometry, postMaterial);
      post.position.set(x, deckY - 1.3, z);
      post.castShadow = true;
      post.receiveShadow = true;
      scene.add(post);
    }
  }

  const boats: BobbingBoat[] = [];
  const boatLayouts: Array<{ x: number; z: number; rotation: number; hull: number }> = [
    { x: pierX + 3.4, z: COAST_Z + 7.4, rotation: 0.18, hull: 0x3f6f7a },
    { x: -30.5, z: COAST_Z + 3.2, rotation: -0.4, hull: 0xb35b45 },
  ];
  for (let index = 0; index < boatLayouts.length; index += 1) {
    const layout = boatLayouts[index]!;
    const group = new THREE.Group();
    const baseY = WATER_LEVEL + 0.12;
    group.position.set(layout.x, baseY, layout.z);
    group.rotation.y = layout.rotation;
    scene.add(group);

    const hull = factory.box(1.55, 0.42, 3.3, layout.hull, { roughness: 0.85 });
    hull.position.y = 0.05;
    group.add(hull);
    const rim = factory.box(1.7, 0.12, 3.45, 0xc9b891, { roughness: 0.9 });
    rim.position.y = 0.28;
    group.add(rim);
    const interior = factory.box(1.2, 0.16, 2.9, 0x2e3436, { roughness: 0.9 });
    interior.position.y = 0.29;
    group.add(interior);
    const seat = factory.box(1.35, 0.1, 0.42, 0x8a6a45, { roughness: 0.9 });
    seat.position.set(0, 0.42, -0.55);
    group.add(seat);
    const oar = factory.box(0.09, 0.09, 2.1, 0x8a6a45, { roughness: 0.9 });
    oar.position.set(0.55, 0.35, 0.4);
    oar.rotation.y = 0.35;
    group.add(oar);

    boats.push({ group, baseY, phase: index * 2.4 });
  }

  return boats;
}

export function buildDepot(options: DepotOptions): DepotLayer {
  const { scene, world, factory } = options;
  const depotAnchor = buildDepotBuilding(
    scene,
    factory,
    options.bag,
    world,
    options.anisotropy,
    options.signKicker ?? 'Parcels · Milestone 1',
  );
  buildYard(scene, factory, depotAnchor, options.bag);
  const boats = buildPierAndBoats(scene, factory);

  return {
    update(elapsedSeconds: number, _deltaSeconds: number): void {
      for (const boat of boats) {
        const wave = Math.sin(elapsedSeconds * 0.9 + boat.phase);
        boat.group.position.y = boat.baseY + wave * 0.05;
        boat.group.rotation.z = wave * 0.028;
        boat.group.rotation.x = Math.sin(elapsedSeconds * 0.7 + boat.phase) * 0.018;
      }
    },
  };
}
