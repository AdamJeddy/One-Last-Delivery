import * as THREE from 'three';
import type { DestinationView, WorldAnchor, WorldLayout } from '../shared/contract';
import type { PrimitiveFactory } from './primitives';
import { terrainHeight } from './terrain';
import { createGlowTexture, createLabelTexture } from './textures';
import { damp, type DisposableBag } from './utils';

const FISH_MARKET_ACCENT = 0x35d8c8;
const LIGHTHOUSE_ACCENT = 0xffb14d;
const WHITE = new THREE.Color(0xffffff);

export interface MarkerVisualState {
  selectable: boolean;
  selected: boolean;
  delivering: boolean;
  hovered: boolean;
}

export interface DestinationMarker {
  readonly anchorId: string;
  destinationId: string | null;
  readonly state: MarkerVisualState;
}

export interface MarkerLayer {
  readonly markers: readonly DestinationMarker[];
  /** Meshes/sprites that can be raycast for hover and click handling. */
  readonly hitTargets: readonly THREE.Object3D[];
  update(
    destinations: readonly DestinationView[],
    selectedDestinationId: string | null,
    deliveringDestinationId: string | null,
    elapsedSeconds: number,
    deltaSeconds: number,
  ): void;
  setHovered(marker: DestinationMarker | null): void;
  markerForObject(object: THREE.Object3D): DestinationMarker | null;
}

interface MarkerInternal extends DestinationMarker {
  readonly root: THREE.Group;
  readonly head: THREE.Mesh;
  readonly headMaterial: THREE.MeshStandardMaterial;
  readonly headBaseY: number;
  readonly ring: THREE.Mesh;
  readonly ringBaseY: number;
  readonly hitMesh: THREE.Mesh;
  readonly glow: THREE.Sprite;
  readonly glowBaseScale: number;
  readonly glowPhase: number;
  readonly label: THREE.Sprite;
  readonly labelMaterial: THREE.SpriteMaterial;
  readonly labelBaseWidth: number;
  readonly labelBaseHeight: number;
  readonly baseRing: THREE.Mesh;
  readonly baseRingMaterial: THREE.MeshBasicMaterial;
  readonly baseRingPhase: number;
  readonly accent: THREE.Color;
  readonly accentHex: string;
  readonly lanternMaterial: THREE.MeshStandardMaterial | null;
  scale: number;
  labelOpacity: number;
}

function accentHex(accent: number): string {
  return `#${accent.toString(16).padStart(6, '0')}`;
}

export function buildFishMarket(
  factory: PrimitiveFactory,
): { structure: THREE.Group; accent: number } {
  const structure = new THREE.Group();
  const timber = 0x7a5230;

  const pad = factory.cylinder(3.5, 3.8, 0.3, 8, 0xa9a08e, { roughness: 0.95 });
  pad.position.y = 0.15;
  structure.add(pad);

  const deck = factory.box(4.3, 0.16, 2.7, 0xb08a5c, { roughness: 0.9 });
  deck.position.y = 0.35;
  structure.add(deck);

  const postGeometry = factory.cylinderGeometry(0.09, 0.11, 2.15, 6);
  const postMaterial = factory.standard(timber, { roughness: 0.9 });
  for (const x of [-1.75, 1.75]) {
    for (const z of [-1.05, 1.05]) {
      const post = new THREE.Mesh(postGeometry, postMaterial);
      post.position.set(x, 1.42, z);
      post.castShadow = true;
      post.receiveShadow = true;
      structure.add(post);
    }
  }

  const counter = factory.box(3.6, 0.9, 0.9, 0xa9764a, { roughness: 0.9 });
  counter.position.set(0, 0.95, 0.95);
  structure.add(counter);

  const counterTop = factory.box(3.75, 0.13, 1.05, 0xd8c7a2, { roughness: 0.85 });
  counterTop.position.set(0, 1.46, 0.95);
  structure.add(counterTop);

  // Alternating awning stripes read as a market stall from above.
  const stripeGeometry = factory.boxGeometry(0.98, 0.1, 2.35);
  const tealMaterial = factory.standard(0x2fa99c, { roughness: 0.8 });
  const creamMaterial = factory.standard(0xf0e2bf, { roughness: 0.85 });
  for (let stripe = 0; stripe < 4; stripe += 1) {
    const mesh = new THREE.Mesh(stripeGeometry, stripe % 2 === 0 ? tealMaterial : creamMaterial);
    mesh.position.set(-1.47 + stripe * 0.98, 2.5, 0);
    mesh.rotation.x = -0.14;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    structure.add(mesh);
  }
  const awningBeam = factory.box(4.1, 0.14, 0.16, timber, { roughness: 0.9 });
  awningBeam.position.set(0, 2.42, 1.2);
  structure.add(awningBeam);

  const crateGeometry = factory.boxGeometry(0.62, 0.36, 0.52);
  const crateMaterial = factory.standard(0x9fc9cf, { roughness: 0.8 });
  for (const [x, z] of [
    [-1.1, 0.95],
    [-0.2, 0.9],
    [0.9, 0.98],
  ] as const) {
    const crate = new THREE.Mesh(crateGeometry, crateMaterial);
    crate.position.set(x, 1.7, z);
    crate.rotation.y = x * 0.6;
    crate.castShadow = true;
    crate.receiveShadow = true;
    structure.add(crate);
  }

  const barrel = factory.cylinder(0.36, 0.36, 0.62, 8, 0x7a5433, { roughness: 0.9 });
  barrel.position.set(-1.9, 0.62, -1.45);
  structure.add(barrel);

  return { structure, accent: FISH_MARKET_ACCENT };
}

export function buildLighthouse(
  factory: PrimitiveFactory,
): { structure: THREE.Group; accent: number; lanternMaterial: THREE.MeshStandardMaterial } {
  const structure = new THREE.Group();

  const rock = factory.mesh(
    factory.icosahedronGeometry(1),
    factory.standard(0x8b8274, { roughness: 1, flatShading: true }),
  );
  rock.position.y = 0.35;
  rock.scale.set(2.7, 1.0, 2.7);
  structure.add(rock);

  const tower = factory.cylinder(0.8, 1.45, 3.8, 12, 0xf1e8d5, { roughness: 0.8 });
  tower.position.y = 2.8;
  structure.add(tower);

  const lowerBand = factory.cylinder(1.22, 1.32, 0.5, 12, 0xd4513f, { roughness: 0.75 });
  lowerBand.position.y = 2.05;
  structure.add(lowerBand);

  const upperBand = factory.cylinder(0.98, 1.06, 0.5, 12, 0xd4513f, { roughness: 0.75 });
  upperBand.position.y = 3.45;
  structure.add(upperBand);

  const gallery = factory.cylinder(1.15, 1.15, 0.22, 12, 0x3c4650, { roughness: 0.6, metalness: 0.3 });
  gallery.position.y = 4.8;
  structure.add(gallery);

  const lanternMaterial = factory.standard(0xffd68a, {
    roughness: 0.35,
    emissive: 0xffb347,
    emissiveIntensity: 1.8,
  });
  const lantern = factory.mesh(factory.cylinderGeometry(0.58, 0.58, 0.85, 10), lanternMaterial);
  lantern.position.y = 5.35;
  structure.add(lantern);

  const roof = factory.cone(0.92, 0.8, 10, 0xb8453a, { roughness: 0.8 });
  roof.position.y = 6.05;
  structure.add(roof);

  return { structure, accent: LIGHTHOUSE_ACCENT, lanternMaterial };
}

function createMarker(
  factory: PrimitiveFactory,
  bag: DisposableBag,
  anchor: WorldAnchor,
  index: number,
  glowTexture: THREE.Texture,
  anisotropy: number,
): MarkerInternal {
  const x = anchor.position.x;
  const z = anchor.position.z;
  const groundY = terrainHeight(x, z);
  const isLighthouse = anchor.id.includes('lighthouse') || anchor.id.includes('light');
  const isFishMarket = anchor.id.includes('fish') || anchor.id.includes('market');
  const useLighthouseDesign = isLighthouse || (!isFishMarket && index % 2 === 1);

  const accent = useLighthouseDesign ? LIGHTHOUSE_ACCENT : FISH_MARKET_ACCENT;
  const root = new THREE.Group();
  root.name = `marker:${anchor.id}`;
  root.position.set(x, groundY, z);

  let structure: THREE.Group;
  let lanternMaterial: THREE.MeshStandardMaterial | null = null;
  let beaconBaseY: number;
  let baseRingRadius: number;
  let baseRingY: number;

  if (useLighthouseDesign) {
    const built = buildLighthouse(factory);
    structure = built.structure;
    lanternMaterial = built.lanternMaterial;
    beaconBaseY = 6.55;
    baseRingRadius = 3.15;
    baseRingY = 0.16;
  } else {
    const built = buildFishMarket(factory);
    structure = built.structure;
    beaconBaseY = 2.55;
    baseRingRadius = 2.65;
    baseRingY = 0.42;
  }
  root.add(structure);

  const hex = accentHex(accent);
  const label = createLabelTexture(anchor.name, hex, 'Parcel destination', anisotropy);
  bag.add(label.texture);
  const labelMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: label.texture,
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const labelSprite = new THREE.Sprite(labelMaterial);
  const labelHeight = 2.2;
  const labelWidth = labelHeight * label.aspect;
  labelSprite.scale.set(labelWidth, labelHeight, 1);

  const beacon = new THREE.Group();
  beacon.position.y = beaconBaseY;
  root.add(beacon);

  const pole = factory.cylinder(0.07, 0.1, 1.55, 6, 0xe8ddc8, { roughness: 0.5, metalness: 0.2 });
  pole.position.y = 0.78;
  beacon.add(pole);

  const headMaterial = bag.add(
    factory.standard(accent, {
      roughness: 0.35,
      metalness: 0.15,
      emissive: accent,
      emissiveIntensity: 1.0,
    }).clone(),
  );
  const headGeometry = useLighthouseDesign
    ? factory.sphereGeometry(0.56, 14, 10)
    : factory.octahedronGeometry(0.62);
  const head = factory.mesh(headGeometry, headMaterial);
  head.position.y = 1.7;
  beacon.add(head);

  const ringMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const ring = factory.mesh(factory.torusGeometry(1.02, 0.07), ringMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  ring.position.y = 1.7;
  beacon.add(ring);

  const glowMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: accent,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const glow = new THREE.Sprite(glowMaterial);
  glow.position.y = 1.7;
  glow.scale.set(4.4, 4.4, 1);
  beacon.add(glow);

  labelSprite.position.y = beaconBaseY + 3.55;
  root.add(labelSprite);

  const baseRingMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const baseRing = factory.mesh(factory.torusGeometry(baseRingRadius, 0.1), baseRingMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.y = baseRingY;
  root.add(baseRing);

  // Invisible cylinder around the marker plus the label sprite make a generous,
  // readable click/tap target on desktop and touch. It has to span the whole
  // marker (structure, raised beacon and label) because marker heights differ.
  const hitMaterial = bag.add(new THREE.MeshBasicMaterial({ visible: false }));
  const hitHeight = beaconBaseY + 4.6;
  const hitMesh = new THREE.Mesh(factory.cylinderGeometry(2.4, 2.4, hitHeight, 8), hitMaterial);
  hitMesh.position.y = hitHeight / 2;
  hitMesh.castShadow = false;
  hitMesh.receiveShadow = false;
  root.add(hitMesh);

  return {
    anchorId: anchor.id,
    destinationId: null,
    state: { selectable: true, selected: false, delivering: false, hovered: false },
    root,
    head,
    headMaterial,
    headBaseY: 1.7,
    ring,
    ringBaseY: 1.7,
    hitMesh,
    glow,
    glowBaseScale: 4.4,
    glowPhase: index * 1.7,
    label: labelSprite,
    labelMaterial,
    labelBaseWidth: labelWidth,
    labelBaseHeight: labelHeight,
    baseRing,
    baseRingMaterial,
    baseRingPhase: index * 1.1,
    accent: new THREE.Color(accent),
    accentHex: hex,
    lanternMaterial,
    scale: 1,
    labelOpacity: 1,
  };
}

function findDestination(
  destinations: readonly DestinationView[],
  anchorId: string,
): DestinationView | null {
  for (const destination of destinations) {
    if (destination.anchorId === anchorId || destination.id === anchorId) return destination;
  }
  return null;
}

export function buildMarkers(
  scene: THREE.Scene,
  bag: DisposableBag,
  world: WorldLayout,
  factory: PrimitiveFactory,
  anisotropy: number,
): MarkerLayer {
  const glowTexture = bag.add(createGlowTexture());
  const markers: MarkerInternal[] = [];
  const markerByObject = new Map<THREE.Object3D, MarkerInternal>();

  let index = 0;
  for (const anchor of world.anchors) {
    if (anchor.kind !== 'destination') continue;
    const marker = createMarker(factory, bag, anchor, index, glowTexture, anisotropy);
    markers.push(marker);
    scene.add(marker.root);
    markerByObject.set(marker.hitMesh, marker);
    markerByObject.set(marker.label, marker);
    index += 1;
  }

  const hitTargets: THREE.Object3D[] = [];
  for (const marker of markers) {
    // The invisible cylinder and the label sprite are the click targets.
    hitTargets.push(marker.hitMesh, marker.label);
  }

  return {
    markers,
    hitTargets,

    update(
      destinations: readonly DestinationView[],
      selectedDestinationId: string | null,
      deliveringDestinationId: string | null,
      elapsedSeconds: number,
      deltaSeconds: number,
    ): void {
      for (const marker of markers) {
        const destination = findDestination(destinations, marker.anchorId);
        marker.destinationId = destination ? destination.id : null;
        marker.state.selectable = destination ? destination.selectable : false;
        marker.state.selected =
          destination !== null && selectedDestinationId !== null && destination.id === selectedDestinationId;
        marker.state.delivering =
          destination !== null && deliveringDestinationId !== null && destination.id === deliveringDestinationId;

        const active = marker.state.selected || marker.state.delivering;
        const hovered = marker.state.hovered;
        const selectable = marker.state.selectable;

        const targetScale = active ? 1.16 : hovered ? 1.08 : 1;
        marker.scale = damp(marker.scale, targetScale, 10, deltaSeconds);
        marker.head.scale.setScalar(marker.scale);
        marker.ring.scale.setScalar(marker.scale * (active ? 1.15 : 1));

        const bob = active ? Math.sin(elapsedSeconds * 2.8 + marker.glowPhase) * 0.09 : 0;
        marker.head.position.y = marker.headBaseY + bob;
        marker.ring.position.y = marker.ringBaseY + bob * 0.7;
        marker.glow.position.y = marker.ringBaseY;
        marker.ring.rotation.y += deltaSeconds * (active ? 3.2 : hovered ? 1.8 : 0.55);

        const targetEmissive = !selectable ? 0.22 : active ? 2.3 : hovered ? 1.55 : 1.0;
        marker.headMaterial.emissiveIntensity = damp(
          marker.headMaterial.emissiveIntensity,
          targetEmissive,
          9,
          deltaSeconds,
        );

        const targetGlow = !selectable ? 0.1 : active ? 0.8 : hovered ? 0.52 : 0.3;
        const glowMaterial = marker.glow.material as THREE.SpriteMaterial;
        glowMaterial.opacity = damp(glowMaterial.opacity, targetGlow, 9, deltaSeconds);
        const glowPulse = 1 + Math.sin(elapsedSeconds * 2.4 + marker.glowPhase) * (active ? 0.14 : 0.05);
        const glowScale = marker.glowBaseScale * marker.scale * glowPulse;
        marker.glow.scale.set(glowScale, glowScale, 1);

        const targetLabelOpacity = selectable ? 1 : 0.55;
        marker.labelOpacity = damp(marker.labelOpacity, targetLabelOpacity, 8, deltaSeconds);
        marker.labelMaterial.opacity = marker.labelOpacity;
        marker.labelMaterial.color.copy(active ? marker.accent : WHITE);
        const hoverBoost = hovered && selectable ? 1.045 : 1;
        marker.label.scale.set(
          marker.labelBaseWidth * hoverBoost,
          marker.labelBaseHeight * hoverBoost,
          1,
        );

        const targetBaseRing = !selectable ? 0.06 : active ? 0.85 : hovered ? 0.5 : 0.22;
        marker.baseRingMaterial.opacity = damp(
          marker.baseRingMaterial.opacity,
          targetBaseRing,
          8,
          deltaSeconds,
        );
        const basePulse = active
          ? 1 + Math.sin(elapsedSeconds * 3.4 + marker.baseRingPhase) * 0.05
          : 1;
        marker.baseRing.scale.setScalar(basePulse);

        if (marker.lanternMaterial) {
          marker.lanternMaterial.emissiveIntensity =
            1.6 + Math.sin(elapsedSeconds * 2.1) * 0.35;
        }
      }
    },

    setHovered(marker: DestinationMarker | null): void {
      for (const internal of markers) {
        internal.state.hovered = marker !== null && internal === marker;
      }
    },

    markerForObject(object: THREE.Object3D): DestinationMarker | null {
      return markerByObject.get(object) ?? null;
    },
  };
}
