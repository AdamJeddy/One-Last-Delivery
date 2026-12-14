import { HOMES, GROVES } from '../shared/neighbourhood';
/**
 * Chapter-2 town dressing: the paved road through both districts, the two
 * terraced squares, the direct staircases, balustrades, lamps and the district
 * signposts.
 *
 * The `HOMES` plots are dressed from the street up: the facade carries window
 * shutters, lintels, a street-number plaque and one of four porch variants,
 * while `./gardens` fills the fenced garden strip in front of each house. Every
 * house detail is flush with the facade or kept inside the shared home
 * collision footprint (`courier-shift.ts`), so nothing obstructs the courier.
 *
 * All heights come from `terrainHeight` after the chapter terraces are
 * installed, so the paving, the markers, the cart and the lift all agree on the
 * ground. Paving meshes hug the terrain per-vertex, which keeps the edges of a
 * square planted even where a terrace still blends into the hillside.
 */

import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { createLabelTexture } from './textures';
import { isCourierTown } from './terrain';
import { buildGardens } from './gardens';
import {
  CHAPTER_ROADS,
  CHAPTER_STAIRS,
  DISTRICT_SIGNS,
  LAMP_POINTS,
  PLAZAS,
  groundAt,
  type DistrictSign,
  type PlazaSpec,
  type Point2,
  type RoadSpec,
  type StairSpec,
} from './chapter-layout';
import { createRibbonGeometry, damp, type DisposableBag } from './utils';

export interface ChapterTownOptions {
  readonly scene: THREE.Scene;
  readonly bag: DisposableBag;
  readonly factory: PrimitiveFactory;
  readonly anisotropy: number;
}

export interface ChapterTownLayer {
  update(elapsedSeconds: number, deltaSeconds: number): void;
}

interface FlickerLamp {
  readonly material: THREE.MeshStandardMaterial;
  readonly phase: number;
  readonly light: THREE.PointLight;
  readonly baseIntensity: number;
}

const STONE = 0x9d9587;
const STONE_DARK = 0x7f786c;
const PAVING_EDGE = 0xaea28c;

const SHUTTER_TONES = [0x345562, 0x5c7060, 0x8a5044, 0x4f6270, 0x7a5b3a, 0x9b8a6a] as const;
const TRIM_TONES = [0xe9dfc9, 0xd9c9a8, 0xf1e7d2] as const;
const PORCH_TONES = [0x6b4a2f, 0x7a583a, 0x835b3f] as const;
const BRICK_TONES = [0x8a513d, 0x7d4a36, 0x94614a] as const;
const RAFTER_TONE = 0x5c4530;
const LANTERN_TONE = 0xffd9a0;
const NUMERAL_TONE = 0x33291f;

/**
 * Seven-segment masks for the street-number plaque. Bit order: top, top-right,
 * bottom-right, bottom, bottom-left, top-left, middle.
 */
const DIGIT_SEGMENTS = [
  0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110,
  0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111,
] as const;

interface InstancePlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One instanced mesh for repeated, axis-aligned house trinkets. */
function addInstances(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  placements: readonly InstancePlacement[],
  castShadow: boolean,
): void {
  if (placements.length === 0) return;
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
  const matrix = new THREE.Matrix4();
  for (let index = 0; index < placements.length; index += 1) {
    const placement = placements[index]!;
    matrix.makeTranslation(placement.x, placement.y, placement.z);
    mesh.setMatrixAt(index, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

/** Brass door plaque with low-poly seven-segment numerals. */
function buildStreetNumber(
  home: THREE.Group,
  factory: PrimitiveFactory,
  number: number,
  x: number,
  y: number,
  z: number,
): void {
  const digits = String(number).split('').map(Number);
  const plate = factory.box(.3, .2, .03, 0xd6b878, { roughness: .55, metalness: .35 });
  plate.position.set(x, y, z);
  home.add(plate);

  const horizontal: InstancePlacement[] = [];
  const vertical: InstancePlacement[] = [];
  const spacing = .085;
  for (let digitIndex = 0; digitIndex < digits.length; digitIndex += 1) {
    const mask = DIGIT_SEGMENTS[digits[digitIndex]!] ?? 0;
    const centerX = x + (digitIndex - (digits.length - 1) / 2) * spacing;
    const faceZ = z + .0215;
    if (mask & 0b0000001) horizontal.push({ x: centerX, y: y + .052, z: faceZ });
    if (mask & 0b0000010) vertical.push({ x: centerX + .028, y: y + .026, z: faceZ });
    if (mask & 0b0000100) vertical.push({ x: centerX + .028, y: y - .026, z: faceZ });
    if (mask & 0b0001000) horizontal.push({ x: centerX, y: y - .052, z: faceZ });
    if (mask & 0b0010000) vertical.push({ x: centerX - .028, y: y - .026, z: faceZ });
    if (mask & 0b0100000) vertical.push({ x: centerX - .028, y: y + .026, z: faceZ });
    if (mask & 0b1000000) horizontal.push({ x: centerX, y, z: faceZ });
  }

  const numeral = factory.standard(NUMERAL_TONE, { roughness: .5, metalness: .2 });
  addInstances(home, factory.boxGeometry(.056, .016, .012), numeral, horizontal, false);
  addInstances(home, factory.boxGeometry(.016, .042, .012), numeral, vertical, false);
}

/** Samples the authored control points into a ground-following ribbon. */
function buildRoadSurface(
  options: ChapterTownOptions,
  road: RoadSpec,
  group: THREE.Group,
): void {
  const { bag, factory } = options;
  const control: THREE.Vector3[] = [];
  for (const point of road.points) {
    control.push(new THREE.Vector3(point.x, groundAt(point.x, point.z), point.z));
  }
  if (control.length < 2) return;

  const curve = new THREE.CatmullRomCurve3(control, false, 'centripetal');
  const samples = curve.getPoints(Math.max(22, control.length * 16));
  for (const sample of samples) {
    sample.y = groundAt(sample.x, sample.z) + road.lift;
  }
  const geometry = createRibbonGeometry(samples, road.width, 1);
  if (geometry === null) return;
  bag.add(geometry);

  const material = factory.standard(road.color, { roughness: 0.98 });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -1;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function buildRoads(options: ChapterTownOptions, group: THREE.Group): void {
  for (const road of CHAPTER_ROADS) buildRoadSurface(options, road, group);
}

/** Flattens a generated flat mesh onto the terrain, vertex by vertex. */
function hugTerrain(
  geometry: THREE.BufferGeometry,
  center: Point2,
  lift: number,
): THREE.BufferGeometry {
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index) + center.x;
    const z = position.getZ(index) + center.z;
    position.setY(index, groundAt(x, z) + lift);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function buildPlaza(options: ChapterTownOptions, plaza: PlazaSpec, group: THREE.Group): void {
  const { bag, factory } = options;

  const pavingGeometry = hugTerrain(
    bag.add(new THREE.CircleGeometry(plaza.radius, 44)),
    plaza.center,
    0.05,
  );
  const pavingMaterial = factory.standard(plaza.color, { roughness: 0.96 });
  pavingMaterial.polygonOffset = true;
  pavingMaterial.polygonOffsetFactor = -1;
  pavingMaterial.polygonOffsetUnits = -1;
  const paving = new THREE.Mesh(pavingGeometry, pavingMaterial);
  paving.position.set(plaza.center.x, 0, plaza.center.z);
  paving.castShadow = false;
  paving.receiveShadow = true;
  group.add(paving);

  // Stone kerb around the plaza rim.
  const kerbGeometry = hugTerrain(
    bag.add(new THREE.RingGeometry(plaza.radius - 0.3, plaza.radius, 44)),
    plaza.center,
    0.08,
  );
  const kerb = new THREE.Mesh(kerbGeometry, factory.standard(PAVING_EDGE, { roughness: 0.9 }));
  kerb.position.set(plaza.center.x, 0, plaza.center.z);
  kerb.castShadow = false;
  kerb.receiveShadow = true;
  group.add(kerb);

  // Compass inlay so the square reads as a designed landing, not a bare disc.
  const inlayGeometry = hugTerrain(
    bag.add(new THREE.RingGeometry(1.05, 1.22, 28)),
    plaza.center,
    0.09,
  );
  const inlay = new THREE.Mesh(inlayGeometry, factory.standard(0x8f836c, { roughness: 0.85 }));
  inlay.position.set(plaza.center.x, 0, plaza.center.z);
  inlay.castShadow = false;
  inlay.receiveShadow = true;
  group.add(inlay);
}

/**
 * A staircase with stepped stone treads and a stepped parapet on each side,
 * built from interpolated ground heights so it hugs the slope instead of
 * floating over it.
 */
function buildStairs(options: ChapterTownOptions, stair: StairSpec, group: THREE.Group): void {
  const { factory } = options;
  const steps = Math.max(4, Math.round(stair.steps));
  const dx = stair.to.x - stair.from.x;
  const dz = stair.to.z - stair.from.z;
  const run = Math.hypot(dx, dz);
  if (run < 0.5) return;
  const heading = Math.atan2(dx, dz);
  const perpendicularX = Math.cos(heading);
  const perpendicularZ = -Math.sin(heading);
  const tread = run / steps;
  const bottomGround = groundAt(stair.from.x, stair.from.z);
  const topGround = groundAt(stair.to.x, stair.to.z);
  const rise = topGround - bottomGround;

  const stepMaterial = factory.standard(STONE, { roughness: 0.94 });
  const parapetMaterial = factory.standard(STONE_DARK, { roughness: 0.92 });
  const stepGeometry = factory.boxGeometry(stair.width, 1, tread + 0.05);
  const parapetGeometry = factory.boxGeometry(0.3, 1, tread + 0.07);

  for (let index = 0; index < steps; index += 1) {
    const t1 = (index + 1) / steps;
    const centerT = (index + 0.5) / steps;
    const centerX = stair.from.x + dx * centerT;
    const centerZ = stair.from.z + dz * centerT;
    const ground = groundAt(centerX, centerZ);
    const topY = bottomGround + rise * t1;

    const stepHeight = Math.max(0.14, topY - ground + 0.3);
    const step = new THREE.Mesh(stepGeometry, stepMaterial);
    step.scale.y = stepHeight;
    step.position.set(centerX, topY - stepHeight / 2, centerZ);
    step.rotation.y = heading;
    step.castShadow = false;
    step.receiveShadow = true;
    group.add(step);

    for (const side of [-1, 1]) {
      const parapet = new THREE.Mesh(parapetGeometry, parapetMaterial);
      const parapetHeight = Math.max(0.5, stepHeight * 0.6);
      parapet.scale.y = parapetHeight;
      parapet.position.set(
        centerX + perpendicularX * side * (stair.width / 2 + 0.15),
        topY + parapetHeight / 2 - 0.08,
        centerZ + perpendicularZ * side * (stair.width / 2 + 0.15),
      );
      parapet.rotation.y = heading;
      parapet.castShadow = true;
      parapet.receiveShadow = true;
      group.add(parapet);
    }
  }

  // Landing aprons anchor each flight into the quay and the square.
  const apronGeometry = factory.boxGeometry(stair.width + 0.5, 0.2, 1.15);
  const apronMaterial = factory.standard(PAVING_EDGE, { roughness: 0.95 });
  for (const end of [stair.from, stair.to]) {
    const apron = new THREE.Mesh(apronGeometry, apronMaterial);
    apron.position.set(end.x, groundAt(end.x, end.z) + 0.03, end.z);
    apron.rotation.y = heading;
    apron.castShadow = false;
    apron.receiveShadow = true;
    group.add(apron);
  }
}

function buildStairsLayer(options: ChapterTownOptions, group: THREE.Group): void {
  for (const stair of CHAPTER_STAIRS) buildStairs(options, stair, group);
}

/** Balustrade along the uphill rim of each square: posts plus a timber rail. */
function buildBalustrade(options: ChapterTownOptions, plaza: PlazaSpec, group: THREE.Group): void {
  const { factory } = options;
  const postGeometry = factory.boxGeometry(0.26, 1, 0.26);
  const postMaterial = factory.standard(STONE, { roughness: 0.92 });
  const railMaterial = factory.standard(0x6d4a2f, { roughness: 0.88 });
  const radius = plaza.radius - 0.2;
  const count = 13;
  const points: THREE.Vector3[] = [];
  // North arc only: the downhill side stays open for the roads and stairs.
  for (let index = 0; index <= count; index += 1) {
    // Leave both shop entrances clear along the market rim.
    if (plaza.id === 'market-plaza' && (index < 4 || index > 8)) continue;
    const angle = Math.PI + (Math.PI * index) / count;
    const x = plaza.center.x + Math.cos(angle) * radius;
    const z = plaza.center.z + Math.sin(angle) * radius;
    points.push(new THREE.Vector3(x, groundAt(x, z) + 0.05, z));
  }

  const postHeight = 0.9;
  for (const point of points) {
    const post = new THREE.Mesh(postGeometry, postMaterial);
    post.scale.y = postHeight;
    post.position.set(point.x, point.y + postHeight / 2, point.z);
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index]!;
    const to = points[index + 1]!;
    const length = from.distanceTo(to);
    if (length < 0.4) continue;
    const rail = new THREE.Mesh(factory.boxGeometry(0.15, 0.11, length), railMaterial);
    rail.position.set((from.x + to.x) / 2, (from.y + to.y) / 2 + 0.95, (from.z + to.z) / 2);
    rail.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    rail.castShadow = true;
    rail.receiveShadow = true;
    group.add(rail);
  }
}

function buildDistrictSign(
  options: ChapterTownOptions,
  group: THREE.Group,
  sign: DistrictSign,
): void {
  const { bag, factory, anisotropy } = options;
  const point = sign.point;
  const ground = groundAt(point.x, point.z);

  const post = factory.cylinder(0.09, 0.12, 2.7, 6, 0x6b4a2f, { roughness: 0.9 });
  post.position.set(point.x, ground + 1.35, point.z);
  post.castShadow = true;
  group.add(post);

  const label = createLabelTexture(sign.label, sign.accentHex, sign.kicker, anisotropy);
  bag.add(label.texture);
  const material = bag.add(
    new THREE.MeshBasicMaterial({
      map: label.texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    }),
  );
  const boardWidth = 2.9;
  const board = factory.plane(boardWidth, boardWidth / label.aspect, material, {
    castShadow: false,
    receiveShadow: false,
  });
  board.position.set(point.x, ground + 2.35, point.z);
  board.rotation.y = sign.facingRad;
  group.add(board);

  // Backing board so the sign reads as painted timber from behind as well.
  const backing = factory.box(boardWidth * 0.98, (boardWidth / label.aspect) * 0.96, 0.08, 0x40372c, {
    roughness: 0.9,
  });
  backing.position.set(
    point.x - Math.sin(sign.facingRad) * 0.07,
    ground + 2.35,
    point.z - Math.cos(sign.facingRad) * 0.07,
  );
  backing.rotation.y = sign.facingRad;
  backing.castShadow = true;
  group.add(backing);
}

function buildLamp(
  options: ChapterTownOptions,
  group: THREE.Group,
  point: Point2,
  phase: number,
): FlickerLamp {
  const { factory } = options;
  const ground = groundAt(point.x, point.z);
  const post = factory.cylinder(0.08, 0.11, 3.1, 6, 0x3d4145, { roughness: 0.7, metalness: 0.25 });
  post.position.set(point.x, ground + 1.55, point.z);
  post.castShadow = true;
  group.add(post);

  const arm = factory.box(0.9, 0.08, 0.08, 0x3d4145, { metalness: 0.25, roughness: 0.7 });
  arm.position.set(point.x + 0.4, ground + 3.0, point.z);
  group.add(arm);

  const material = factory.standard(0xffe6b0, {
    roughness: 0.35,
    emissive: 0xffc46b,
    emissiveIntensity: 1.7,
  });
  const lantern = new THREE.Mesh(factory.boxGeometry(0.34, 0.44, 0.34), material);
  lantern.position.set(point.x + 0.78, ground + 2.78, point.z);
  lantern.castShadow = false;
  group.add(lantern);

  const light = new THREE.PointLight(0xffcf8a, 5.5, 13, 1.8);
  light.position.set(point.x + 0.78, ground + 2.65, point.z);
  light.castShadow = false;
  group.add(light);

  return { material, phase, light, baseIntensity: 5.5 };
}

// Groves make the space between the streets and each terrace easy to read at a glance.
function plantTrees(options: ChapterTownOptions, group: THREE.Group): void {
  for (const { color, points } of GROVES) {
    for (const [x, z] of points) {
      const ground = groundAt(x, z);
      const height = 2.0 + Math.abs(x % 5) * .32;
      const trunk = options.factory.cylinder(.11, .22, height, 6, 0x674835);
      trunk.position.set(x, ground + height / 2, z);
      group.add(trunk);
      for (let i=0; i<4; i++) {
        const angle = x*.76 + i*2.094;
        const tint = new THREE.Color(color).multiplyScalar(i === 3 ? 1.42 : .88 + .12*i);
        const crown = options.factory.icosahedron(height * .37, tint.getHex());
        const radius = i === 3 ? 0 : height*.24;
        crown.position.set(x + Math.cos(angle)*radius, ground + height*(i === 3 ? 1.25 : .93), z + Math.sin(angle)*radius);
        crown.rotation.y = angle;
        crown.castShadow = true;
        group.add(crown);
      }
    }
  }
}

/** Window centres on the facade, mirrored by the garden layer. */
const WINDOW_OFFSET = 1.36;

/** Low timber porch railings on both sides of the stoop. */
function buildPorchRailings(
  home: THREE.Group,
  factory: PrimitiveFactory,
  stoopWidth: number,
  stoopBase: number,
  tone: number,
): void {
  const railX = stoopWidth / 2 - .03;
  for (const side of [-1, 1]) {
    const rail = factory.box(.05, .05, .34, tone, { roughness: .9 });
    rail.position.set(side * railX, stoopBase + .42, 2.18);
    rail.castShadow = true;
    home.add(rail);
    for (const railZ of [2.03, 2.13, 2.23]) {
      const baluster = factory.box(.035, .38, .035, tone, { roughness: .9 });
      baluster.position.set(side * railX, stoopBase + .2, railZ);
      baluster.castShadow = false;
      home.add(baluster);
    }
  }
}

/** Shorthand for the per-home part builder used by the roof and dormer passes. */
type HomePart = (w: number, h: number, d: number, color: number, x: number, y: number, z: number) => THREE.Mesh;

/** Multiplies a palette tone so layered roof courses stay in one colour family. */
function shadeTone(color: number, factor: number): number {
  return new THREE.Color(color).multiplyScalar(factor).getHex();
}

/**
 * Triangle filling one gable end, authored in the local YZ plane. Both windings
 * are emitted so the same piece reads from either side of the street.
 */
function createGableGeometry(bag: DisposableBag): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const vertices = [0, 0, -2.06, 0, 0, 2.06, 0, .97, 0, 0, 0, 2.06, 0, 0, -2.06, 0, .97, 0];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  bag.add(geometry);
  return geometry;
}

/**
 * Layered gable roof: two shingle courses with a deep eave lip, pale fascia and
 * bargeboards, exposed rafter tails, a solid gable end and a slate ridge cap.
 * The ridge height is shared by every home so the street keeps its scale.
 */
function buildRoof(
  home: THREE.Group, factory: PrimitiveFactory, part: HomePart, height: number,
  paint: number, trimTone: number, roofTone: number, gableGeometry: THREE.BufferGeometry,
): void {
  const slope = .42;
  const rafterTails: InstancePlacement[] = [];
  for (const side of [-1, 1]) {
    part(5.2, .22, 2.55, roofTone, 0, height + .43, side * 1.1).rotation.x = side * slope;
    // The lower course steps out under the eave to thicken the roofline.
    part(5.32, .08, 2.62, shadeTone(roofTone, .76), 0, height + .41, side * 1.08).rotation.x = side * slope;
    part(5.36, .13, .12, trimTone, 0, height - .04, side * 2.27);
    for (const rafterX of [-2.12, -1.06, 0, 1.06, 2.12]) {
      rafterTails.push({ x: rafterX, y: height - .11, z: side * 2.15 });
    }
    for (const end of [-1, 1]) {
      part(.1, .16, 2.6, trimTone, end * 2.63, height + .43, side * 1.1).rotation.x = side * slope;
    }
  }
  addInstances(
    home,
    factory.boxGeometry(.13, .16, .58),
    factory.standard(RAFTER_TONE, { roughness: .95 }),
    rafterTails,
    false,
  );
  for (const end of [-1, 1]) {
    const gable = new THREE.Mesh(gableGeometry, factory.standard(paint));
    gable.position.set(end * 2.35, height, 0);
    gable.castShadow = true;
    gable.receiveShadow = true;
    home.add(gable);
  }
  // Ridge bed and cap, layered two deep over the shingle meeting line.
  part(5.34, .18, .4, shadeTone(roofTone, .6), 0, height + 1, 0);
  part(5.4, .06, .22, shadeTone(roofTone, .45), 0, height + 1.11, 0);
}

/** Brick stacks with corbelled slate caps and clay pots, one or two per home. */
function buildChimneys(
  home: THREE.Group, factory: PrimitiveFactory, part: HomePart, height: number, index: number,
): void {
  const brick = BRICK_TONES[index % BRICK_TONES.length]!;
  const stacks = index % 3 === 0
    ? [{ x: 1.42, z: -.55, h: 1.6 }, { x: -1.5, z: -.85, h: 1.2 }]
    : [{ x: 1.42, z: -.55, h: index % 2 === 0 ? 1.6 : 1.35 }];
  for (const stack of stacks) {
    const baseY = height + .12;
    const capY = baseY + stack.h;
    part(.56, stack.h, .58, brick, stack.x, baseY + stack.h / 2, stack.z);
    part(.66, .1, .68, shadeTone(brick, .82), stack.x, capY + .05, stack.z);
    part(.74, .08, .76, 0x514b43, stack.x, capY + .14, stack.z);
    for (const offset of stack.h > 1.5 ? [-.15, .15] : [0]) {
      const pot = factory.cylinder(.075, .095, .3, 6, 0x3d3a36);
      pot.position.set(stack.x + offset, capY + .32, stack.z);
      pot.castShadow = false;
      home.add(pot);
    }
  }
}

/** Gabled dormer breaking through the front slope, with a warm attic pane. */
function buildDormer(
  home: THREE.Group, factory: PrimitiveFactory, part: HomePart, height: number,
  paint: number, trimTone: number, roofTone: number, x: number,
): void {
  part(.86, .48, .84, paint, x, height + .42, 1.2);
  part(.72, .06, .08, trimTone, x, height + .64, 1.63);
  const pane = factory.box(.42, .32, .05, 0xffe0b0, {
    roughness: .4, emissive: 0xffb266, emissiveIntensity: .85,
  });
  pane.position.set(x, height + .42, 1.63);
  pane.castShadow = false;
  home.add(pane);
  for (const side of [-1, 1]) {
    part(1.06, .06, .72, roofTone, x, height + .8, 1.2 + side * .33).rotation.x = side * .4;
  }
  part(1.08, .06, .16, shadeTone(roofTone, .6), x, height + .96, 1.2);
}

/**
 * The fourteen street-front homes, in one shared cottage scale. Each shell is
 * topped with a layered gable (shingle courses, pale bargeboards, rafter tails
 * and a slate ridge cap), then dressed with a dormer, brick stacks, warm
 * windows, shutters, corner boards and one of four porch treatments. Every
 * protrusion stops at the shared collision front (local z = 2.4) or sits above
 * head height, so nothing obstructs the courier.
 */
function buildHomes(options: ChapterTownOptions, group: THREE.Group): void {
  const { bag, factory } = options;
  const gableGeometry = createGableGeometry(bag);
  HOMES.forEach(({ x, z, paint }, index) => {
    const home = new THREE.Group();
    const base = groundAt(x, z + 2);
    home.position.set(x, base, z);
    home.name = `chapter-home:${index + 1}`;
    const roof = z < -30 ? 0x40546a : z < -10 ? 0xab5039 : 0x405f63;
    const height = x % 2 ? 5.5 : 4.6;
    const shutterTone = SHUTTER_TONES[index % SHUTTER_TONES.length]!;
    const trimTone = TRIM_TONES[index % TRIM_TONES.length]!;
    const porchTone = PORCH_TONES[index % PORCH_TONES.length]!;
    const box = (w: number, h: number, d: number, color: number, dx: number, y: number, dz: number) => {
      const part = factory.box(w, h, d, color);
      part.position.set(dx, y, dz);
      home.add(part);
      return part;
    };

    box(4.9, 1.6, 4.1, 0x86796a, 0, -.5, 0);
    box(4.7, height, 4, paint, 0, height / 2, 0);
    // Timber water table, storey band and corner boards tie the storeys together.
    box(4.82, .14, 4.12, trimTone, 0, .31, 0);
    box(4.78, .1, 4.06, trimTone, 0, 2.52, 0);
    const cornerBoards: InstancePlacement[] = [];
    for (const sideX of [-1, 1]) {
      for (const sideZ of [-1, 1]) {
        cornerBoards.push({ x: sideX * 2.37, y: height / 2, z: sideZ * 1.97 });
      }
    }
    addInstances(
      home,
      factory.boxGeometry(.12, height, .12),
      factory.standard(trimTone, { roughness: .9 }),
      cornerBoards,
      true,
    );

    // Windows, flanking shutters and head lintels, instanced per house. Warm
    // emissive panes and a cross mullion give each cottage a lived-in glow.
    const shutterPanels: InstancePlacement[] = [];
    const shutterSlats: InstancePlacement[] = [];
    const lintels: InstancePlacement[] = [];
    const panes: InstancePlacement[] = [];
    const mullionsV: InstancePlacement[] = [];
    const mullionsH: InstancePlacement[] = [];
    const sills: InstancePlacement[] = [];
    for (const side of [-1, 1]) {
      for (const y of [1.55, height - 1.15]) {
        const windowX = side * WINDOW_OFFSET;
        box(1.12, 1.3, .12, 0xffebc6, windowX, y, 2);
        panes.push({ x: windowX, y, z: 2.04 });
        mullionsV.push({ x: windowX, y, z: 2.09 });
        mullionsH.push({ x: windowX, y, z: 2.09 });
        sills.push({ x: windowX, y: y - .7, z: 2.06 });
        for (const flank of [-1, 1]) {
          const shutterX = windowX + flank * .67;
          shutterPanels.push({ x: shutterX, y, z: 2.025 });
          for (const slatY of [-.32, 0, .32]) {
            shutterSlats.push({ x: shutterX, y: y + slatY, z: 2.056 });
          }
        }
        lintels.push({ x: windowX, y: y + .72, z: 2.045 });
      }
    }
    addInstances(
      home,
      factory.boxGeometry(.22, 1.18, .05),
      factory.standard(shutterTone, { roughness: .88 }),
      shutterPanels,
      true,
    );
    addInstances(
      home,
      factory.boxGeometry(.17, .035, .014),
      factory.standard(shutterTone, { roughness: .88 }),
      shutterSlats,
      false,
    );
    addInstances(
      home,
      factory.boxGeometry(1.34, .07, .09),
      factory.standard(trimTone, { roughness: .9 }),
      lintels,
      false,
    );
    addInstances(
      home,
      factory.boxGeometry(.91, 1.09, .14),
      factory.standard(0xffdfa8, { roughness: .4, emissive: 0xffb266, emissiveIntensity: .8 }),
      panes,
      false,
    );
    const mullionTone = factory.standard(0xf9deb1, { roughness: .9 });
    addInstances(home, factory.boxGeometry(.06, 1.06, .16), mullionTone, mullionsV, false);
    addInstances(home, factory.boxGeometry(.86, .06, .16), mullionTone, mullionsH, false);
    addInstances(
      home,
      factory.boxGeometry(1.3, .09, .2),
      factory.standard(trimTone, { roughness: .9 }),
      sills,
      false,
    );

    // Layered roof, then dormers and brick stacks that break its silhouette.
    buildRoof(home, factory, box, height, paint, trimTone, roof, gableGeometry);
    const dormerXs =
      height > 5 && index % 2 === 0 ? [-1.16, 1.16] : [index % 2 === 0 ? 1.05 : -1.05];
    for (const dormerX of dormerXs) {
      buildDormer(home, factory, box, height, paint, trimTone, roof, dormerX);
    }
    buildChimneys(home, factory, box, height, index);
    if (height > 5) {
      // Small warm attic panes keep the tall gable ends from going dark.
      for (const end of [-1, 1]) {
        const atticPane = factory.box(.06, .4, .3, 0xffe0b0, {
          roughness: .45,
          emissive: 0xffb266,
          emissiveIntensity: .7,
        });
        atticPane.position.set(end * 2.4, height + .42, 0);
        atticPane.castShadow = false;
        home.add(atticPane);
      }
    }

    // Door, painted casing and the brass street number on the door panel.
    box(1, 2.1, .15, 0x704632, 0, 1.22, 2);
    for (const side of [-1, 1]) box(.08, 2.3, .1, trimTone, side * .54, 1.25, 2.04);
    box(1.22, .1, .12, trimTone, 0, 2.32, 2.04);
    const knob = factory.octahedron(.035, 0xc9a85a, { metalness: .45, roughness: .4 });
    knob.position.set(.37, 1.06, 2.09);
    knob.castShadow = false;
    home.add(knob);
    buildStreetNumber(home, factory, index + 1, .3, 1.72, 2.09);

    // Porch: a two-step stone stoop for every house, then a varied canopy.
    const variant = index % 4;
    const stoopWidth = 1.46 + (index % 3) * .14;
    // The steps are sunk below the front ground, so neither the sloping
    // hillside nor the door threshold ever shows a gap.
    const stoopBase = .22;
    box(stoopWidth, .3, .26, 0x9c9285, 0, .07, 2.13);
    box(stoopWidth + .14, .2, .2, 0x8a8175, 0, .02, 2.27);
    box(.72, .02, .22, 0x5a5550, 0, stoopBase + .01, 2.22);
    const postX = stoopWidth / 2 - .06;
    const beamY = stoopBase + 2.16;
    for (const side of [-1, 1]) {
      box(.1, 2.1, .1, porchTone, side * postX, stoopBase + 1.05, 2.2);
    }

    if (variant === 0) {
      // Gabled portico: header, two pitched panels and a ridge cap.
      box(stoopWidth + .42, .12, .12, porchTone, 0, beamY, 2.2);
      const halfWidth = (stoopWidth + .54) / 2;
      for (const side of [-1, 1]) {
        const panel = box(halfWidth, .07, .39, trimTone, side * halfWidth * .47, beamY + .27, 2.195);
        panel.rotation.z = -side * .2;
      }
      box(.12, .08, .38, porchTone, 0, beamY + .39, 2.19);
    } else if (variant === 1) {
      // Sloped timber awning carried on two diagonal brackets.
      box(stoopWidth + .42, .08, .38, trimTone, 0, beamY + .1, 2.19).rotation.x = .2;
      for (const side of [-1, 1]) {
        box(.06, .38, .06, porchTone, side * (postX - .04), beamY - .19, 2.07).rotation.x = .55;
      }
    } else if (variant === 2) {
      // Flat canopy with a fascia board and low side railings.
      box(stoopWidth + .42, .12, .12, porchTone, 0, beamY, 2.2);
      box(stoopWidth + .42, .07, .4, trimTone, 0, beamY + .18, 2.2);
      box(stoopWidth + .42, .12, .05, porchTone, 0, beamY + .1, 2.37);
      buildPorchRailings(home, factory, stoopWidth, stoopBase, porchTone);
    } else {
      // Open pergola: front beam, three rafters and side railings.
      box(stoopWidth + .42, .1, .1, porchTone, 0, beamY, 2.2);
      for (const offset of [-1, 0, 1]) {
        box(.07, .07, .4, porchTone, offset * (stoopWidth / 2 - .1), beamY + .1, 2.2);
      }
      buildPorchRailings(home, factory, stoopWidth, stoopBase, porchTone);
    }

    // Porch-post lantern: warm emissive pane, no extra scene light.
    box(.16, .22, .1, 0x3d4145, postX, 2.0, 2.29);
    const glow = factory.box(.12, .16, .05, LANTERN_TONE, {
      roughness: .4,
      emissive: 0xffbf6b,
      emissiveIntensity: 1.2,
    });
    glow.position.set(postX, 2.0, 2.355);
    glow.castShadow = false;
    home.add(glow);

    group.add(home);
  });
}

export function buildChapterTown(options: ChapterTownOptions): ChapterTownLayer {
  const group = new THREE.Group();
  group.name = 'chapter-town';
  options.scene.add(group);

  if (!isCourierTown()) buildRoads(options, group);
  plantTrees(options, group);
  buildHomes(options, group);
  buildGardens(options.scene, options.factory);
  if (!isCourierTown()) {
    for (const plaza of PLAZAS) buildPlaza(options, plaza, group);
    buildStairsLayer(options, group);
    for (const plaza of PLAZAS) buildBalustrade(options, plaza, group);
  }
  for (const sign of DISTRICT_SIGNS) buildDistrictSign(options, group, sign);
  const lamps: FlickerLamp[] = [];
  for (const point of LAMP_POINTS) {
    lamps.push(buildLamp(options, group, { x: point.x, z: point.z }, point.phase));
  }

  return {
    update(elapsedSeconds: number, deltaSeconds: number): void {
      for (const lamp of lamps) {
        const flicker =
          0.92 +
          Math.sin(elapsedSeconds * 2.3 + lamp.phase) * 0.05 +
          Math.sin(elapsedSeconds * 5.1 + lamp.phase * 2.1) * 0.03;
        lamp.light.intensity = damp(lamp.light.intensity, lamp.baseIntensity * flicker, 8, deltaSeconds);
        lamp.material.emissiveIntensity = damp(
          lamp.material.emissiveIntensity,
          1.7 * flicker,
          8,
          deltaSeconds,
        );
      }
    },
  };
}
