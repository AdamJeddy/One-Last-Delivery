import { HOMES, GROVES } from '../shared/neighbourhood';
/**
 * Chapter-2 town dressing: the paved road through both districts, the two
 * terraced squares, the direct staircases, balustrades, lamps and the district
 * signposts.
 *
 * All heights come from `terrainHeight` after the chapter terraces are
 * installed, so the paving, the markers, the cart and the lift all agree on the
 * ground. Paving meshes hug the terrain per-vertex, which keeps the edges of a
 * square planted even where a terrace still blends into the hillside.
 */

import * as THREE from 'three';
import type { PrimitiveFactory } from './primitives';
import { createLabelTexture } from './textures';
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
      const crown = options.factory.cone(height * .48, height * 1.3, 7, color);
      crown.position.set(x, ground + height * 1.06, z);
      crown.rotation.y = x * .19;
      crown.castShadow = true;
      group.add(trunk, crown);
    }
  }
}

function buildHomes({ factory }: ChapterTownOptions, group: THREE.Group) {
  for (const { x, z, paint } of HOMES) {
    const home = new THREE.Group();
    const base = groundAt(x, z + 2);
    home.position.set(x, base, z);
    const roof = z < -30 ? 0x40546a : z < -10 ? 0xab5039 : 0x405f63;
    const height = x % 2 ? 5.5 : 4.6;
    const box = (w: number, h: number, d: number, color: number, dx: number, y: number, dz: number) => {
      const part = factory.box(w, h, d, color);
      part.position.set(dx, y, dz);
      home.add(part);
      return part;
    };
    box(4.9, 1.6, 4.1, 0x86796a, 0, -.5, 0);
    box(4.7, height, 4, paint, 0, height / 2, 0);
    for (const side of [-1, 1]) {
      box(5.2, .22, 2.55, roof, 0, height + .43, side * 1.1).rotation.x = side * .42;
      for (const y of [1.55, height - 1.15]) {
        box(1.12, 1.3, .12, 0xffebc6, side * 1.35, y, 2);
        box(.91, 1.09, .14, 0x345562, side * 1.35, y, 2.04);
        box(.07, 1.1, .16, 0xf9deb1, side * 1.35, y, 2.08);
      }
    }
    box(4.7, 1, 2.1, paint, 0, height + .2, 0);
    box(.56, 1.55, .58, 0x834733, 1.45, height + .88, -.5);
    box(1, 2.1, .15, 0x704632, 0, 1.22, 2);
    box(1.35, .19, .65, 0xb5a590, 0, .1, 2.27);
    group.add(home);
  }
}

export function buildChapterTown(options: ChapterTownOptions): ChapterTownLayer {
  const group = new THREE.Group();
  group.name = 'chapter-town';
  options.scene.add(group);

  buildRoads(options, group);
  plantTrees(options, group);
  buildHomes(options, group);
  for (const plaza of PLAZAS) buildPlaza(options, plaza, group);
  buildStairsLayer(options, group);
  for (const plaza of PLAZAS) buildBalustrade(options, plaza, group);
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
