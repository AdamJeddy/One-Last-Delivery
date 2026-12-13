/**
 * The chapter's cable lift: a winch station beside the depot, two landing
 * towers on the market square and the upper terrace, the cables between them
 * and one animated gondola.
 *
 * The gondola is presentation only. It follows the snapshot's active leg when
 * `activeLeg.mode === 'lift'` (using `snapshot.progress` along the authored
 * leg) and parks at the winch station otherwise. Before a landing is chosen
 * both cables are shown faintly so the two options can be compared in 3D; once
 * a landing is placed its cable and tower become the visual anchor for the
 * lift leg, and `canRelocate` makes both towers pulse again.
 */

import * as THREE from 'three';
import type { ChapterLeg, ChapterSnapshot, Landing } from '../shared/first-lift';
import { LANDING_SITES, LIFT_BASE, groundAt, requireChapterAnchor, type LandingSite } from './chapter-layout';
import type { PrimitiveFactory } from './primitives';
import { createGlowTexture, createLabelTexture } from './textures';
import { clamp01, damp, type DisposableBag } from './utils';

export interface ChapterLiftLayer {
  update(snapshot: ChapterSnapshot, elapsedSeconds: number, deltaSeconds: number): void;
}

interface WinchStation {
  readonly root: THREE.Group;
  readonly top: THREE.Vector3;
  readonly driveWheel: THREE.Mesh;
}

interface LandingRig {
  readonly site: LandingSite;
  readonly towerTop: THREE.Vector3;
  readonly cables: readonly THREE.Line[];
  readonly cableMaterials: readonly THREE.LineBasicMaterial[];
  readonly ring: THREE.Mesh;
  readonly ringMaterial: THREE.MeshBasicMaterial;
  readonly beaconMaterial: THREE.SpriteMaterial;
  readonly labelMaterial: THREE.SpriteMaterial;
  readonly beamMaterial: THREE.MeshBasicMaterial;
  readonly flag: THREE.Mesh;
}

interface Gondola {
  readonly group: THREE.Group;
  readonly cabin: THREE.Group;
  readonly parcel: THREE.Group;
}

const TOWER_LEG_RADIUS = 0.11;
const GONDOLA_DROP_M = 1.7;
const CABLE_SEGMENTS = 26;

/**
 * Generates a flat mesh and lays its vertices on the terrain. `referenceY` is
 * the world height of the mesh's parent group, so the result stays local.
 */
function hugTerrainDisc(
  geometry: THREE.BufferGeometry,
  centerX: number,
  centerZ: number,
  referenceY: number,
  lift: number,
): THREE.BufferGeometry {
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index) + centerX;
    const z = position.getZ(index) + centerZ;
    position.setY(index, groundAt(x, z) - referenceY + lift);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Straight-ish cable with a little sag; both ends land exactly on the towers. */
function cablePoint(
  base: THREE.Vector3,
  top: THREE.Vector3,
  sag: number,
  t: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  target.lerpVectors(base, top, t);
  target.y -= sag * Math.sin(Math.PI * t);
  return target;
}

function buildLandingRig(
  scene: THREE.Scene,
  bag: DisposableBag,
  factory: PrimitiveFactory,
  anisotropy: number,
  glowTexture: THREE.Texture,
  baseTop: THREE.Vector3,
  site: LandingSite,
): LandingRig {
  const anchor = requireChapterAnchor(site.anchorId);
  const x = anchor.position.x;
  const z = anchor.position.z;
  const groundY = groundAt(x, z);

  const root = new THREE.Group();
  root.name = `lift-landing:${site.id}`;
  root.position.set(x, groundY, z);
  scene.add(root);

  // Stone landing pad, timber deck and a low hand rail.
  const padGeometry = hugTerrainDisc(
    bag.add(new THREE.CircleGeometry(2.5, 30)),
    x,
    z,
    groundY,
    0.07,
  );
  const pad = new THREE.Mesh(padGeometry, factory.standard(0xb0a48e, { roughness: 0.95 }));
  pad.position.set(x, 0, z);
  pad.castShadow = false;
  pad.receiveShadow = true;
  root.add(pad);

  const deck = factory.box(3.1, 0.22, 2.4, 0x8a6a45, { roughness: 0.9 });
  deck.position.set(0, 0.2, 0.2);
  root.add(deck);

  const towerHeight = 5.0;
  const legMaterial = factory.standard(0x585247, { roughness: 0.72, metalness: 0.18 });
  for (const legX of [-1.15, 1.15]) {
    for (const legZ of [-0.85, 0.85]) {
      const leg = new THREE.Mesh(
        factory.cylinderGeometry(TOWER_LEG_RADIUS * 0.75, TOWER_LEG_RADIUS, towerHeight, 6),
        legMaterial,
      );
      leg.position.set(legX, towerHeight / 2, legZ);
      leg.castShadow = true;
      leg.receiveShadow = true;
      root.add(leg);
    }
  }
  for (const level of [1.6, 3.2, 4.8]) {
    for (const axis of ['x', 'z'] as const) {
      const beam = new THREE.Mesh(
        factory.boxGeometry(axis === 'x' ? 2.4 : 0.12, 0.12, axis === 'z' ? 1.8 : 0.12),
        legMaterial,
      );
      beam.position.set(0, level, 0);
      beam.castShadow = true;
      root.add(beam);
    }
  }
  const crossBeam = new THREE.Mesh(
    factory.boxGeometry(2.9, 0.16, 0.2),
    factory.standard(0x6b4a2f, { roughness: 0.85 }),
  );
  crossBeam.position.set(0, towerHeight + 0.05, 0);
  crossBeam.castShadow = true;
  root.add(crossBeam);

  // Pulley wheels at the tower head.
  const wheelMaterial = factory.standard(0xc9b18a, { roughness: 0.5, metalness: 0.35 });
  for (const side of [-1, 1]) {
    const wheel = new THREE.Mesh(factory.torusGeometry(0.38, 0.09), wheelMaterial);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(0, towerHeight + 0.38, side * 0.2);
    wheel.castShadow = true;
    root.add(wheel);
  }

  const landingLabel = createLabelTexture(site.name, site.accentHex, 'Cable landing', anisotropy);
  bag.add(landingLabel.texture);
  const labelMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: landingLabel.texture,
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const labelSprite = new THREE.Sprite(labelMaterial);
  const labelHeight = 2.3;
  labelSprite.scale.set(labelHeight * landingLabel.aspect, labelHeight, 1);
  labelSprite.position.set(0, towerHeight + 2.9, 0);
  root.add(labelSprite);

  // Glowing landing ring + beacon so the chosen landing is unmistakable.
  const ringMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: site.accent,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const ring = new THREE.Mesh(factory.torusGeometry(1.7, 0.09), ringMaterial);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.28, 0.2);
  ring.castShadow = false;
  root.add(ring);

  const beaconMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: site.accent,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const beacon = new THREE.Sprite(beaconMaterial);
  beacon.scale.set(4.6, 4.6, 1);
  beacon.position.set(0, towerHeight + 0.6, 0);
  root.add(beacon);

  const beamMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: site.accent,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.42, towerHeight + 1.4, 8, 1, true),
    beamMaterial,
  );
  beam.position.set(0, towerHeight / 2 + 0.4, 0);
  beam.castShadow = false;
  root.add(beam);

  // Small pennant so the landing reads as a place, not just machinery.
  const flagPole = factory.cylinder(0.04, 0.04, 2.3, 5, 0x4a4036, { roughness: 0.6 });
  flagPole.position.set(1.9, 1.15, -1.1);
  flagPole.castShadow = true;
  root.add(flagPole);
  const flag = new THREE.Mesh(factory.boxGeometry(0.9, 0.5, 0.03), factory.standard(site.accent, { roughness: 0.75 }));
  flag.position.set(2.36, 2.02, -1.1);
  flag.castShadow = true;
  root.add(flag);

  // Two parallel cables from the winch station to this tower head.
  const towerTop = new THREE.Vector3(x, groundY + towerHeight + 0.38, z);
  const span = Math.hypot(towerTop.x - baseTop.x, towerTop.z - baseTop.z);
  const sag = 0.35 + span * 0.035;
  const perpendicular = new THREE.Vector3(
    -(towerTop.z - baseTop.z),
    0,
    towerTop.x - baseTop.x,
  );
  if (perpendicular.lengthSq() > 1e-6) perpendicular.normalize();
  perpendicular.multiplyScalar(0.24);

  const cables: THREE.Line[] = [];
  const cableMaterials: THREE.LineBasicMaterial[] = [];
  for (const side of [-1, 1]) {
    const points: THREE.Vector3[] = [];
    const scratch = new THREE.Vector3();
    for (let index = 0; index <= CABLE_SEGMENTS; index += 1) {
      cablePoint(baseTop, towerTop, sag, index / CABLE_SEGMENTS, scratch);
      points.push(
        new THREE.Vector3(
          scratch.x + perpendicular.x * side,
          scratch.y,
          scratch.z + perpendicular.z * side,
        ),
      );
    }
    const geometry = bag.add(new THREE.BufferGeometry().setFromPoints(points));
    const material = bag.add(
      new THREE.LineBasicMaterial({
        color: site.accent,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    line.visible = false;
    scene.add(line);
    cables.push(line);
    cableMaterials.push(material);
  }

  return {
    site,
    towerTop,
    cables,
    cableMaterials,
    ring,
    ringMaterial,
    beaconMaterial,
    labelMaterial,
    beamMaterial,
    flag,
  };
}

function buildWinchStation(
  scene: THREE.Scene,
  bag: DisposableBag,
  factory: PrimitiveFactory,
  anisotropy: number,
): WinchStation {
  const x = LIFT_BASE.x;
  const z = LIFT_BASE.z;
  const groundY = groundAt(x, z);

  const root = new THREE.Group();
  root.name = 'lift-winch-station';
  root.position.set(x, groundY, z);
  root.visible = false;
  scene.add(root);

  const padGeometry = hugTerrainDisc(
    bag.add(new THREE.CircleGeometry(2.6, 30)),
    x,
    z,
    groundY,
    0.06,
  );
  const pad = new THREE.Mesh(padGeometry, factory.standard(0xa9a08e, { roughness: 0.96 }));
  pad.position.set(x, 0, z);
  pad.castShadow = false;
  pad.receiveShadow = true;
  root.add(pad);

  // Winch house with a gable roof and a warm work light.
  const hut = factory.box(2.4, 1.9, 2.1, 0x8a7660, { roughness: 0.92 });
  hut.position.set(-0.9, 1.15, 0.4);
  root.add(hut);
  for (const side of [-1, 1]) {
    const roof = new THREE.Mesh(
      factory.boxGeometry(2.8, 0.14, 1.35),
      factory.standard(0x496b78, { roughness: 0.85 }),
    );
    roof.position.set(-0.9, 2.2, 0.4 + side * 0.5);
    roof.rotation.x = side * 0.6;
    roof.castShadow = true;
    root.add(roof);
  }
  const hutWindowMaterial = factory.standard(0xffe6b0, {
    roughness: 0.35,
    emissive: 0xffc46b,
    emissiveIntensity: 1.5,
  });
  const hutWindow = new THREE.Mesh(factory.boxGeometry(0.7, 0.55, 0.12), hutWindowMaterial);
  hutWindow.position.set(-0.9, 1.35, 1.47);
  root.add(hutWindow);

  // Tall A-frame winch tower carrying the return wheel.
  const towerHeight = 7.8;
  const legMaterial = factory.standard(0x585247, { roughness: 0.72, metalness: 0.18 });
  for (const legX of [-1.2, 1.2]) {
    for (const legZ of [-0.9, 0.9]) {
      const leg = new THREE.Mesh(
        factory.cylinderGeometry(0.1, 0.16, towerHeight, 6),
        legMaterial,
      );
      leg.position.set(legX * 0.75, towerHeight / 2, legZ);
      leg.rotation.z = -Math.sign(legX) * 0.12;
      leg.castShadow = true;
      root.add(leg);
    }
  }
  for (const level of [2.6, 5.2, 7.5]) {
    const beam = new THREE.Mesh(factory.boxGeometry(2.1, 0.13, 0.13), legMaterial);
    beam.position.set(0, level, 0);
    beam.castShadow = true;
    root.add(beam);
  }
  const wheelMaterial = factory.standard(0xc9b18a, { roughness: 0.5, metalness: 0.35 });
  const bullWheel = new THREE.Mesh(factory.torusGeometry(0.72, 0.13), wheelMaterial);
  bullWheel.rotation.y = Math.PI / 2;
  bullWheel.position.set(0, towerHeight + 0.4, 0);
  bullWheel.castShadow = true;
  root.add(bullWheel);
  const driveWheel = new THREE.Mesh(factory.torusGeometry(0.42, 0.1), wheelMaterial);
  driveWheel.position.set(0, 1.65, 0.95);
  root.add(driveWheel);

  const label = createLabelTexture('First Lift', '#ffd479', 'Winch station · parcels ride up', anisotropy);
  bag.add(label.texture);
  const labelMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      map: label.texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    }),
  );
  const sign = factory.plane(3.0, 3.0 / label.aspect, labelMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  sign.position.set(0.3, 4.1, 0.9);
  sign.rotation.y = 0.36;
  root.add(sign);

  return {
    root,
    top: new THREE.Vector3(x, groundY + towerHeight + 0.4, z),
    driveWheel,
  };
}

function buildGondola(scene: THREE.Scene, bag: DisposableBag, factory: PrimitiveFactory): Gondola {
  const group = new THREE.Group();
  group.name = 'lift-gondola';
  group.visible = false;
  scene.add(group);

  const hanger = factory.cylinder(0.06, 0.06, GONDOLA_DROP_M, 6, 0x3d4145, {
    roughness: 0.6,
    metalness: 0.3,
  });
  hanger.position.y = -GONDOLA_DROP_M / 2;
  group.add(hanger);

  const cabin = new THREE.Group();
  cabin.position.y = -GONDOLA_DROP_M;
  group.add(cabin);

  const cabinBody = factory.box(1.1, 0.85, 1.25, 0xc75b45, { roughness: 0.72 });
  cabinBody.position.y = -0.42;
  cabinBody.castShadow = true;
  cabin.add(cabinBody);
  const cabinRoof = factory.box(1.24, 0.12, 1.38, 0x8a3a2c, { roughness: 0.8 });
  cabinRoof.position.y = 0.04;
  cabinRoof.castShadow = true;
  cabin.add(cabinRoof);
  const windowMaterial = factory.standard(0xd8eef2, {
    roughness: 0.25,
    metalness: 0.1,
    emissive: 0x9fd8e8,
    emissiveIntensity: 0.35,
  });
  for (const side of [-1, 1]) {
    const window = new THREE.Mesh(factory.boxGeometry(0.78, 0.4, 0.06), windowMaterial);
    window.position.set(0, -0.32, side * 0.63);
    cabin.add(window);
  }
  const rim = factory.box(1.16, 0.12, 1.32, 0x3d4145, { metalness: 0.3, roughness: 0.55 });
  rim.position.y = -0.9;
  cabin.add(rim);

  // Parcel crate rides inside the cabin during a lift leg.
  const parcel = new THREE.Group();
  parcel.add(factory.box(0.58, 0.44, 0.58, 0xe8d3a3, { roughness: 0.92 }));
  const twineMaterial = factory.standard(0xa8743e, { roughness: 0.9 });
  parcel.add(new THREE.Mesh(factory.boxGeometry(0.62, 0.46, 0.07), twineMaterial));
  parcel.add(new THREE.Mesh(factory.boxGeometry(0.07, 0.46, 0.62), twineMaterial));
  parcel.position.set(0, -1.6, 0);
  group.add(parcel);
  void bag;

  return { group, cabin, parcel };
}

function resolveLanding(leg: ChapterLeg | null, placed: Landing | null): Landing | null {
  if (leg !== null) {
    for (const token of [leg.to, leg.from]) {
      const normalized = String(token).toLowerCase();
      if (normalized.includes('terrace')) return 'terrace';
      if (normalized.includes('market')) return 'market';
    }
  }
  return placed;
}

/** Normalizes a progress value that may be 0..1 or a percentage. */
function normalizeProgress(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return clamp01(value > 1.5 ? value / 100 : value);
}

export function buildChapterLift(
  scene: THREE.Scene,
  bag: DisposableBag,
  factory: PrimitiveFactory,
  anisotropy: number,
): ChapterLiftLayer {
  const glowTexture = bag.add(createGlowTexture());
  const station = buildWinchStation(scene, bag, factory, anisotropy);
  const rigs: LandingRig[] = [];
  for (const site of LANDING_SITES) {
    rigs.push(buildLandingRig(scene, bag, factory, anisotropy, glowTexture, station.top, site));
  }
  const gondola = buildGondola(scene, bag, factory);

  const scratch = new THREE.Vector3();
  let gondolaT = 0;

  const rigFor = (landing: Landing | null): LandingRig | null => {
    if (landing === null) return null;
    for (const rig of rigs) {
      if (rig.site.id === landing) return rig;
    }
    return null;
  };

  return {
    update(snapshot: ChapterSnapshot, elapsedSeconds: number, deltaSeconds: number): void {
      const leg = snapshot.activeLeg ?? null;
      const liftLeg = leg !== null && leg.mode === 'lift';
      const placedLanding = snapshot.landing ?? null;
      const stage = snapshot.stage;
      const liftVisible =
        snapshot.liftReady === true ||
        placedLanding !== null ||
        stage === 'lift' ||
        stage === 'complete';
      const relocating = snapshot.canRelocate === true;
      const comparing = liftVisible && placedLanding === null;

      station.root.visible = liftVisible;
      gondola.group.visible = liftVisible;

      for (const rig of rigs) {
        const chosen = placedLanding === rig.site.id;
        const cableTargetOpacity = !liftVisible ? 0 : chosen ? 0.92 : comparing ? 0.3 : 0.12;
        for (let index = 0; index < rig.cables.length; index += 1) {
          const material = rig.cableMaterials[index]!;
          material.opacity = damp(material.opacity, cableTargetOpacity, 8, deltaSeconds);
          rig.cables[index]!.visible = liftVisible && material.opacity > 0.02;
        }

        const ringTarget = chosen ? 0.85 : relocating ? 0.55 : comparing ? 0.42 : 0.16;
        rig.ringMaterial.opacity = damp(
          rig.ringMaterial.opacity,
          ringTarget + Math.sin(elapsedSeconds * 2.2 + rig.towerTop.x) * (chosen ? 0.08 : 0.02),
          7,
          deltaSeconds,
        );
        rig.ring.scale.setScalar(chosen ? 1 + Math.sin(elapsedSeconds * 2.6) * 0.04 : 1);
        const beamTarget = chosen ? 0.22 : relocating ? 0.12 : 0.05;
        rig.beamMaterial.opacity = damp(rig.beamMaterial.opacity, beamTarget, 6, deltaSeconds);
        rig.beaconMaterial.opacity = damp(
          rig.beaconMaterial.opacity,
          chosen ? 0.72 : relocating ? 0.45 : comparing ? 0.3 : 0.14,
          7,
          deltaSeconds,
        );
        rig.labelMaterial.opacity = damp(
          rig.labelMaterial.opacity,
          !liftVisible ? 0 : chosen ? 1 : placedLanding === null ? 0.92 : 0.55,
          7,
          deltaSeconds,
        );
        rig.labelMaterial.color.setHex(chosen ? 0xffffff : 0xd9e4ea);
        rig.flag.rotation.y = Math.sin(elapsedSeconds * 1.6 + rig.towerTop.z) * 0.18;
      }

      const activeLanding = liftLeg ? resolveLanding(leg, placedLanding) : null;
      const activeRig = rigFor(activeLanding);
      const previousT = gondolaT;
      let targetT = 0;
      if (activeRig !== null && liftLeg) {
        const progress = normalizeProgress(snapshot.progress);
        const towardsLanding = String(leg!.to).toLowerCase().includes(activeLanding!);
        targetT = towardsLanding ? progress : 1 - progress;
        targetT = clamp01(targetT);
      }
      gondolaT = damp(gondolaT, targetT, liftLeg ? 8 : 4, deltaSeconds);
      station.driveWheel.rotation.z -= (gondolaT - previousT) * 9;

      if (activeRig !== null && liftLeg) {
        const span = Math.hypot(
          activeRig.towerTop.x - station.top.x,
          activeRig.towerTop.z - station.top.z,
        );
        const sag = 0.35 + span * 0.035;
        cablePoint(station.top, activeRig.towerTop, sag, gondolaT, scratch);
        gondola.group.position.set(scratch.x, scratch.y - 0.24, scratch.z);
        gondola.cabin.rotation.z = Math.sin(elapsedSeconds * 2.7) * 0.05;
        gondola.parcel.visible = true;
        gondola.parcel.position.y = -1.6 + Math.sin(elapsedSeconds * 4.2) * 0.04;
        gondola.parcel.rotation.y = Math.sin(elapsedSeconds * 1.9) * 0.12;
        activeRig.ringMaterial.opacity = Math.min(1, activeRig.ringMaterial.opacity + 0.2);
      } else {
        gondola.group.position.set(station.top.x, station.top.y - 0.24, station.top.z);
        gondola.cabin.rotation.z = Math.sin(elapsedSeconds * 1.4) * 0.03;
        gondola.parcel.visible = false;
      }
    },
  };
}
