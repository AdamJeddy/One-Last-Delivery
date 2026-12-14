/**
 * Six chapter destinations as distinct low-poly buildings plus the shared
 * marker furniture (label, beacon, selection ring, raycast target).
 *
 * The scene never reads simulation internals: it maps the immutable
 * `ChapterSnapshot` orders onto store ids and shows waiting / selected /
 * delivering / delivered state. Clicking a marker only reports the intent
 * through `SceneCallbacks.onDestinationSelect`.
 */

import * as THREE from 'three';
import type { ChapterSnapshot } from '../shared/first-lift';
import type { PrimitiveFactory } from './primitives';
import { buildLighthouse } from './markers';
import { createGlowTexture, createLabelTexture } from './textures';
import {
  STORE_LAYOUTS,
  groundAt,
  requireChapterAnchor,
  type StoreKind,
  type StoreLayout,
} from './chapter-layout';
import { damp, type DisposableBag } from './utils';

type MarkerSnapshot = Pick<ChapterSnapshot, 'orders' | 'selected' | 'stage'>;

export interface ChapterMarkerState {
  selectable: boolean;
  selected: boolean;
  delivering: boolean;
  delivered: boolean;
  hovered: boolean;
}

export interface ChapterMarker {
  readonly storeId: string;
  readonly name: string;
  readonly accentHex: string;
  readonly state: ChapterMarkerState;
}

export interface ChapterMarkerLayer {
  readonly markers: readonly ChapterMarker[];
  readonly hitTargets: readonly THREE.Object3D[];
  update(snapshot: MarkerSnapshot, elapsedSeconds: number, deltaSeconds: number): void;
  setHovered(marker: ChapterMarker | null): void;
  markerForObject(object: THREE.Object3D): ChapterMarker | null;
}

interface SmokePuff {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  readonly baseY: number;
  readonly drift: number;
  readonly phase: number;
}

interface BuildingVisual {
  readonly group: THREE.Group;
  /** Height of the roof peak above the building base, used to lift the beacon. */
  readonly roofHeight: number;
  readonly lanternMaterial: THREE.MeshStandardMaterial | null;
  readonly smoke: readonly SmokePuff[];
}

/** Terrain height at a local offset, expressed relative to the marker anchor. */
type GroundSampler = (localX: number, localZ: number) => number;

interface StoreMarkerInternal extends ChapterMarker {
  readonly root: THREE.Group;
  readonly hitMesh: THREE.Mesh;
  readonly head: THREE.Mesh;
  readonly headMaterial: THREE.MeshStandardMaterial;
  readonly headBaseY: number;
  readonly ring: THREE.Mesh;
  readonly ringBaseY: number;
  readonly glow: THREE.Sprite;
  readonly glowMaterial: THREE.SpriteMaterial;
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
  readonly lanternMaterial: THREE.MeshStandardMaterial | null;
  readonly smoke: readonly SmokePuff[];
  scale: number;
  labelOpacity: number;
}

const SHOP_SERIF = 'Georgia, "Times New Roman", serif';
const SHOP_SANS = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';
const WHITE = new THREE.Color(0xffffff);
const WARM_WINDOW = 0xffd9a0;

function place<T extends THREE.Object3D>(
  parent: THREE.Object3D,
  object: T,
  x: number,
  y: number,
  z: number,
): T {
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

/* ------------------------------------------------------------------------- */
/* Retro shopfront art, signage and shared market fittings                   */
/* ------------------------------------------------------------------------- */

interface SignArt {
  readonly texture: THREE.CanvasTexture;
  readonly aspect: number;
}

function shopCanvas(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to create a 2D canvas context for shop signage.');
  return context;
}

function finishSignArt(context: CanvasRenderingContext2D, anisotropy: number): SignArt {
  const texture = new THREE.CanvasTexture(context.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, aspect: context.canvas.width / context.canvas.height };
}

function shopRoundRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.arcTo(x + width, y, x + width, y + r, r);
  context.lineTo(x + width, y + height - r);
  context.arcTo(x + width, y + height, x + width - r, y + height, r);
  context.lineTo(x + r, y + height);
  context.arcTo(x, y + height, x, y + height - r, r);
  context.lineTo(x, y + r);
  context.arcTo(x, y, x + r, y, r);
  context.closePath();
}

/** Painted boat-plank backdrop shared by the two main shop boards. */
function paintSignPlanks(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  stops: readonly [string, string, string],
  seamTint: string,
  grainTint: string,
): void {
  const backdrop = context.createLinearGradient(0, 0, 0, height);
  backdrop.addColorStop(0, stops[0]);
  backdrop.addColorStop(0.52, stops[1]);
  backdrop.addColorStop(1, stops[2]);
  context.fillStyle = backdrop;
  context.fillRect(0, 0, width, height);
  for (const seam of [height * 0.34, height * 0.67]) {
    context.fillStyle = seamTint;
    context.fillRect(0, seam, width, 3);
    context.fillStyle = grainTint;
    context.fillRect(0, seam + 3, width, 1);
  }
  for (let index = 0; index < 14; index += 1) {
    const y = 18 + ((index * 37) % (height - 36));
    context.strokeStyle = grainTint;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(24, y);
    context.bezierCurveTo(width * 0.3, y + 6, width * 0.68, y - 7, width - 24, y + 2);
    context.stroke();
  }
}

function drawFishIcon(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  color: string,
  facing = 1,
): void {
  context.save();
  context.translate(x, y);
  context.scale(scale * facing, scale);
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(-58, 0);
  context.bezierCurveTo(-36, -31, 16, -34, 42, -4);
  context.bezierCurveTo(46, 4, 46, 12, 42, 16);
  context.bezierCurveTo(16, 34, -36, 31, -58, 0);
  context.closePath();
  context.fill();
  context.beginPath();
  context.moveTo(38, 0);
  context.lineTo(68, -25);
  context.lineTo(60, -4);
  context.lineTo(68, 25);
  context.closePath();
  context.fill();
  context.beginPath();
  context.moveTo(-14, -23);
  context.bezierCurveTo(0, -42, 16, -39, 24, -26);
  context.closePath();
  context.fill();
  context.fillStyle = 'rgba(10, 34, 40, 0.94)';
  context.beginPath();
  context.arc(-38, -7, 5, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = 'rgba(10, 34, 40, 0.72)';
  context.lineWidth = 4;
  context.beginPath();
  context.arc(-27, -2, 14, -1.2, 1.15);
  context.stroke();
  context.restore();
}

function drawPretzelIcon(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  color: string,
): void {
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  context.strokeStyle = color;
  context.lineWidth = 13;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(0, 8);
  context.bezierCurveTo(-18, 35, -56, 29, -54, -5);
  context.bezierCurveTo(-52, -44, -12, -48, 0, -22);
  context.bezierCurveTo(12, -48, 52, -44, 54, -5);
  context.bezierCurveTo(56, 29, 18, 35, 0, 8);
  context.stroke();
  context.beginPath();
  context.moveTo(-30, -30);
  context.bezierCurveTo(-8, -14, 8, 12, 0, 34);
  context.moveTo(30, -30);
  context.bezierCurveTo(8, -14, -8, 12, 0, 34);
  context.stroke();
  context.fillStyle = 'rgba(255, 246, 224, 0.92)';
  for (const [sx, sy] of [[-38, 5], [36, 5], [-24, -27], [26, -25], [0, 21], [-13, 27], [15, 28]] as const) {
    context.beginPath();
    context.arc(sx, sy, 3.1, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function drawLoafIcon(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  crust: string,
  highlight: string,
): void {
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  context.fillStyle = crust;
  context.beginPath();
  context.ellipse(0, 0, 58, 34, 0, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = highlight;
  context.beginPath();
  context.ellipse(-4, -11, 38, 12, 0, Math.PI, Math.PI * 2);
  context.fill();
  context.strokeStyle = 'rgba(86, 46, 22, 0.86)';
  context.lineWidth = 5;
  context.lineCap = 'round';
  for (const offset of [-28, 0, 28]) {
    context.beginPath();
    context.moveTo(offset - 10, -15);
    context.quadraticCurveTo(offset, -3, offset + 10, 8);
    context.stroke();
  }
  context.restore();
}

function createFishMarketSignArt(anisotropy: number): SignArt {
  const width = 1024;
  const height = 224;
  const context = shopCanvas(width, height);
  paintSignPlanks(
    context,
    width,
    height,
    ['#215c64', '#164751', '#0f343d'],
    'rgba(7, 24, 29, 0.4)',
    'rgba(238, 214, 168, 0.09)',
  );
  shopRoundRect(context, 11, 11, width - 22, height - 22, 20);
  context.strokeStyle = '#ecd6a8';
  context.lineWidth = 9;
  context.stroke();
  shopRoundRect(context, 25, 25, width - 50, height - 50, 12);
  context.strokeStyle = 'rgba(237, 190, 120, 0.72)';
  context.lineWidth = 3;
  context.stroke();

  drawFishIcon(context, 98, 112, 1.04, '#f2dfb4', 1);
  drawFishIcon(context, 926, 112, 1.04, '#f2dfb4', -1);

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `800 86px ${SHOP_SERIF}`;
  context.fillStyle = 'rgba(5, 22, 27, 0.58)';
  context.fillText('FISH MARKET', 512, 100);
  context.fillStyle = '#f7e8c6';
  context.fillText('FISH MARKET', 512, 96);
  context.font = `700 25px ${SHOP_SANS}`;
  context.fillStyle = '#efc27a';
  context.fillText('FRESH FROM THE QUAY  ·  DAILY CATCH', 512, 166);

  context.fillStyle = '#dcb879';
  for (const [studX, studY] of [[38, 38], [width - 38, 38], [38, height - 38], [width - 38, height - 38]] as const) {
    context.beginPath();
    context.arc(studX, studY, 5, 0, Math.PI * 2);
    context.fill();
  }
  return finishSignArt(context, anisotropy);
}

function createBakerySignArt(anisotropy: number): SignArt {
  const width = 1024;
  const height = 240;
  const context = shopCanvas(width, height);
  paintSignPlanks(
    context,
    width,
    height,
    ['#6c3529', '#59291f', '#3f1c17'],
    'rgba(28, 10, 7, 0.42)',
    'rgba(244, 214, 166, 0.08)',
  );
  shopRoundRect(context, 11, 11, width - 22, height - 22, 20);
  context.strokeStyle = '#efd6a4';
  context.lineWidth = 9;
  context.stroke();
  shopRoundRect(context, 25, 25, width - 50, height - 50, 12);
  context.strokeStyle = 'rgba(238, 190, 120, 0.74)';
  context.lineWidth = 3;
  context.stroke();

  drawLoafIcon(context, 100, 118, 0.9, '#f0c98a', '#fbe8c2');
  drawPretzelIcon(context, 922, 114, 0.88, '#f1c680');

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `800 82px ${SHOP_SERIF}`;
  context.fillStyle = 'rgba(25, 8, 5, 0.58)';
  context.fillText('MARKET BAKERY', 512, 100);
  context.fillStyle = '#f9ebcc';
  context.fillText('MARKET BAKERY', 512, 96);
  context.font = `700 25px ${SHOP_SANS}`;
  context.fillStyle = '#f0c27a';
  context.fillText('STONE OVEN  ·  FRESH BAKES  ·  DAILY', 512, 168);

  context.fillStyle = '#e2bd7d';
  for (const [studX, studY] of [[38, 38], [width - 38, 38], [38, height - 38], [width - 38, height - 38]] as const) {
    context.beginPath();
    context.arc(studX, studY, 5, 0, Math.PI * 2);
    context.fill();
  }
  return finishSignArt(context, anisotropy);
}

function createFishPlaqueArt(anisotropy: number): SignArt {
  const width = 384;
  const height = 448;
  const context = shopCanvas(width, height);
  context.clearRect(0, 0, width, height);
  shopRoundRect(context, 16, 16, width - 32, height - 38, 32);
  const panel = context.createLinearGradient(0, 16, 0, height - 22);
  panel.addColorStop(0, '#225b63');
  panel.addColorStop(1, '#123d47');
  context.fillStyle = panel;
  context.fill();
  context.strokeStyle = '#eddcb6';
  context.lineWidth = 10;
  context.stroke();
  shopRoundRect(context, 31, 31, width - 62, height - 68, 22);
  context.strokeStyle = 'rgba(238, 193, 122, 0.7)';
  context.lineWidth = 3;
  context.stroke();

  context.fillStyle = '#123d47';
  context.beginPath();
  context.arc(width / 2, 40, 11, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = '#eddcb6';
  context.lineWidth = 5;
  context.stroke();

  drawFishIcon(context, 192, 152, 1.4, '#f7e8c6', 1);
  context.strokeStyle = 'rgba(237, 190, 120, 0.82)';
  context.lineWidth = 5;
  context.lineCap = 'round';
  for (const [waveY, amplitude] of [[232, 8], [254, 6]] as const) {
    context.beginPath();
    for (let x = 74; x <= 310; x += 4) {
      const y = waveY + Math.sin((x - 74) / 22) * amplitude;
      if (x === 74) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#f7e8c6';
  context.font = `800 48px ${SHOP_SERIF}`;
  context.fillText('DAILY', width / 2, 302);
  context.fillStyle = '#efc27a';
  context.font = `800 58px ${SHOP_SERIF}`;
  context.fillText('CATCH', width / 2, 356);
  context.fillStyle = '#f2dfb4';
  context.font = `700 20px ${SHOP_SANS}`;
  context.fillText('FRESH OFF THE BOAT', width / 2, 400);
  return finishSignArt(context, anisotropy);
}

function createBakeryPlaqueArt(anisotropy: number): SignArt {
  const width = 420;
  const height = 420;
  const context = shopCanvas(width, height);
  context.clearRect(0, 0, width, height);
  const center = width / 2;
  const radius = 184;
  const disc = context.createRadialGradient(center - 40, 140, 20, center, 210, radius);
  disc.addColorStop(0, '#fbf0d4');
  disc.addColorStop(0.65, '#f3dfb6');
  disc.addColorStop(1, '#e4c48d');
  context.fillStyle = disc;
  context.beginPath();
  context.arc(center, 208, radius, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = '#78392b';
  context.lineWidth = 14;
  context.stroke();
  context.strokeStyle = 'rgba(201, 151, 78, 0.9)';
  context.lineWidth = 4;
  context.beginPath();
  context.arc(center, 208, radius - 15, 0, Math.PI * 2);
  context.stroke();

  context.fillStyle = '#f3dfb6';
  context.beginPath();
  context.arc(center, 42, 13, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = '#78392b';
  context.lineWidth = 6;
  context.stroke();

  drawPretzelIcon(context, center, 158, 1.18, '#8d4a2b');
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#6b3125';
  context.font = `800 44px ${SHOP_SERIF}`;
  context.fillText('FRESH', center, 286);
  context.fillStyle = '#8d4a2b';
  context.font = `800 46px ${SHOP_SERIF}`;
  context.fillText('BAKES', center, 334);
  context.fillStyle = 'rgba(107, 49, 37, 0.8)';
  context.font = `700 17px ${SHOP_SANS}`;
  context.fillText('· STONE OVEN ·', center, 372);
  return finishSignArt(context, anisotropy);
}

type ChalkboardTheme = 'fish-catch' | 'bakery-menu';

function createChalkboardArt(theme: ChalkboardTheme, anisotropy: number): SignArt {
  const width = 360;
  const height = theme === 'bakery-menu' ? 468 : 432;
  const context = shopCanvas(width, height);
  context.fillStyle = '#1f2f2b';
  context.fillRect(0, 0, width, height);
  const glow = context.createRadialGradient(width / 2, height * 0.45, 24, width / 2, height * 0.5, height * 0.7);
  glow.addColorStop(0, 'rgba(236, 228, 204, 0.13)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);
  shopRoundRect(context, 16, 16, width - 32, height - 32, 14);
  context.strokeStyle = 'rgba(243, 233, 207, 0.86)';
  context.lineWidth = 5;
  context.stroke();
  shopRoundRect(context, 28, 28, width - 56, height - 56, 8);
  context.strokeStyle = 'rgba(243, 233, 207, 0.38)';
  context.lineWidth = 2;
  context.stroke();

  const chalk = '#f4e9cf';
  const chalkSoft = 'rgba(244, 233, 207, 0.82)';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = chalk;
  if (theme === 'bakery-menu') {
    drawLoafIcon(context, width / 2, 80, 0.7, 'rgba(244, 233, 207, 0.9)', 'rgba(244, 233, 207, 0.5)');
    context.font = `800 44px ${SHOP_SERIF}`;
    context.fillText('FRESH BREAD', width / 2, 142);
    context.font = `700 25px ${SHOP_SANS}`;
    context.fillStyle = chalkSoft;
    context.fillText('BAKED DAILY', width / 2, 184);
    context.strokeStyle = chalkSoft;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(72, 208);
    context.lineTo(width - 72, 208);
    context.stroke();
    context.fillStyle = chalk;
    context.font = `700 25px ${SHOP_SANS}`;
    context.fillText('SOURDOUGH · ROLLS', width / 2, 248);
    context.fillText('PIES & PASTRIES', width / 2, 288);
    context.fillText('STILL WARM!', width / 2, 328);
    context.fillStyle = chalkSoft;
    context.font = `700 20px ${SHOP_SANS}`;
    context.fillText('COME IN — FRESH FROM THE OVEN', width / 2, 394);
  } else {
    drawFishIcon(context, width / 2, 78, 0.66, 'rgba(244, 233, 207, 0.9)', 1);
    context.font = `800 41px ${SHOP_SERIF}`;
    context.fillText("TODAY'S CATCH", width / 2, 136);
    context.font = `700 23px ${SHOP_SANS}`;
    context.fillStyle = chalkSoft;
    context.fillText('FRESH OFF THE BOAT', width / 2, 176);
    context.strokeStyle = chalkSoft;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(72, 200);
    context.lineTo(width - 72, 200);
    context.stroke();
    context.fillStyle = chalk;
    context.font = `700 24px ${SHOP_SANS}`;
    context.fillText('COD · MACKEREL', width / 2, 240);
    context.fillText('SALMON · PRAWNS', width / 2, 280);
    context.fillText('LEMONS & HERBS', width / 2, 320);
    context.fillStyle = chalkSoft;
    context.font = `700 20px ${SHOP_SANS}`;
    context.fillText('ASK AT THE COUNTER', width / 2, 382);
  }
  return finishSignArt(context, anisotropy);
}

/** Thick framed board with a painted, self-lit sign face. */
function addSignBoard(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  bag: DisposableBag,
  art: SignArt,
  options: {
    readonly width: number;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly frame: number;
    readonly trim: number;
  },
): number {
  bag.add(art.texture);
  const height = options.width / art.aspect;
  const faceMaterial = bag.add(
    new THREE.MeshBasicMaterial({ map: art.texture, toneMapped: false }),
  );
  const face = factory.plane(options.width, height, faceMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  face.position.set(options.x, options.y, options.z + 0.075);
  parent.add(face);

  place(
    parent,
    factory.box(options.width + 0.22, height + 0.18, 0.12, options.frame, { roughness: 0.9 }),
    options.x,
    options.y,
    options.z,
  );
  place(
    parent,
    factory.box(options.width + 0.38, 0.1, 0.2, options.trim, { roughness: 0.86 }),
    options.x,
    options.y + height / 2 + 0.14,
    options.z + 0.01,
  );
  place(
    parent,
    factory.box(options.width + 0.38, 0.09, 0.18, options.trim, { roughness: 0.86 }),
    options.x,
    options.y - height / 2 - 0.14,
    options.z + 0.01,
  );
  for (const side of [-1, 1]) {
    place(
      parent,
      factory.box(0.1, height + 0.16, 0.17, options.trim, { roughness: 0.86 }),
      options.x + side * (options.width / 2 + 0.13),
      options.y,
      options.z + 0.01,
    );
    for (const vertical of [-1, 1]) {
      place(
        parent,
        factory.sphere(0.045, 6, 4, options.trim, { roughness: 0.45, metalness: 0.35 }),
        options.x + side * (options.width / 2 + 0.13),
        options.y + vertical * (height / 2 + 0.14),
        options.z + 0.11,
      ).castShadow = false;
    }
  }
  return height;
}

/** Bracketed double-sided hanging plaque, cut to the shape of its artwork. */
function addHangingSign(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  bag: DisposableBag,
  art: SignArt,
  options: {
    readonly x: number;
    readonly wallX: number;
    readonly z: number;
    readonly wallZ: number;
    readonly topY: number;
    readonly width: number;
    readonly bracketY: number;
    readonly metal: number;
    readonly rope: number;
  },
): void {
  bag.add(art.texture);
  const height = options.width / art.aspect;
  const centerY = options.topY - height / 2;
  const plaqueMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      map: art.texture,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const plaque = factory.plane(options.width, height, plaqueMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  plaque.position.set(options.x, centerY, options.z);
  parent.add(plaque);

  const armLength = options.z - options.wallZ;
  place(
    parent,
    factory.box(0.055, 0.055, armLength, options.metal, { roughness: 0.55, metalness: 0.42 }),
    options.x,
    options.bracketY,
    options.wallZ + armLength / 2,
  );
  place(
    parent,
    factory.box(0.08, 0.28, 0.08, options.metal, { roughness: 0.55, metalness: 0.42 }),
    options.wallX,
    options.bracketY - 0.08,
    options.wallZ + 0.03,
  );
  if (Math.abs(options.wallX - options.x) > 0.03) {
    place(
      parent,
      factory.box(
        Math.abs(options.wallX - options.x) + 0.09,
        0.055,
        0.055,
        options.metal,
        { roughness: 0.55, metalness: 0.42 },
      ),
      (options.wallX + options.x) / 2,
      options.bracketY,
      options.wallZ + 0.09,
    );
  }
  const braceRun = armLength * 0.55;
  const braceRise = 0.28;
  const braceLength = Math.hypot(braceRun, braceRise);
  const brace = factory.box(0.04, 0.04, braceLength, options.metal, {
    roughness: 0.55,
    metalness: 0.42,
  });
  brace.position.set(options.x, options.bracketY - braceRise / 2, options.wallZ + braceRun / 2);
  brace.rotation.x = -Math.atan2(braceRise, braceRun);
  parent.add(brace);
  place(
    parent,
    factory.sphere(0.06, 6, 4, options.metal, { roughness: 0.5, metalness: 0.42 }),
    options.x,
    options.bracketY + 0.03,
    options.z + 0.02,
  ).castShadow = false;

  for (const side of [-1, 1]) {
    const ropeLength = Math.max(0.08, options.bracketY - options.topY + 0.02);
    place(
      parent,
      factory.cylinder(0.016, 0.016, ropeLength, 4, options.rope, { roughness: 0.92 }),
      options.x + side * options.width * 0.23,
      options.bracketY - ropeLength / 2 + 0.01,
      options.z,
    ).castShadow = false;
  }
}

interface StripedAwningOptions {
  readonly centerX: number;
  readonly width: number;
  readonly wallZ: number;
  readonly frontZ: number;
  readonly wallY: number;
  readonly drop: number;
  readonly stripes: number;
  readonly colorA: number;
  readonly colorB: number;
  readonly trim: number;
  readonly metal: number;
}

/** Sloped canvas awning with alternating stripes, scalloped valance and end brackets. */
function addStripedAwning(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  options: StripedAwningOptions,
): void {
  const { centerX, width, wallZ, frontZ, wallY, drop, stripes, colorA, colorB, trim, metal } = options;
  const frontY = wallY - drop;
  const span = frontZ - wallZ;
  const angle = Math.atan2(drop, span);
  const slopeLength = Math.hypot(span, drop);
  const stripeWidth = width / stripes;
  for (let index = 0; index < stripes; index += 1) {
    const x = centerX - width / 2 + (index + 0.5) * stripeWidth;
    const color = index % 2 === 0 ? colorA : colorB;
    const panel = new THREE.Mesh(
      factory.boxGeometry(stripeWidth + 0.015, 0.06, slopeLength + 0.05),
      factory.standard(color, { roughness: 0.9 }),
    );
    panel.position.set(x, wallY - drop / 2, wallZ + span / 2);
    panel.rotation.x = angle;
    panel.castShadow = true;
    panel.receiveShadow = true;
    parent.add(panel);
    place(
      parent,
      factory.box(stripeWidth * 0.94, 0.17, 0.045, color, { roughness: 0.9 }),
      x,
      frontY - 0.1,
      frontZ + 0.025,
    );
    place(
      parent,
      factory.box(stripeWidth * 0.46, 0.1, 0.045, index % 2 === 0 ? colorB : colorA, { roughness: 0.9 }),
      x,
      frontY - 0.23,
      frontZ + 0.025,
    );
  }
  place(
    parent,
    factory.box(width + 0.16, 0.11, 0.13, trim, { roughness: 0.9 }),
    centerX,
    wallY + 0.02,
    wallZ + 0.02,
  );
  const rail = factory.cylinder(0.028, 0.028, width + 0.12, 6, metal, {
    metalness: 0.45,
    roughness: 0.45,
  });
  rail.rotation.z = Math.PI / 2;
  rail.position.set(centerX, frontY - 0.01, frontZ + 0.06);
  rail.castShadow = false;
  parent.add(rail);

  for (const side of [-1, 1]) {
    const x = centerX + side * (width / 2 - 0.05);
    const startY = wallY - 0.42;
    const startZ = wallZ + 0.04;
    const endY = frontY + 0.04;
    const endZ = frontZ - 0.06;
    const braceRun = endZ - startZ;
    const braceRise = endY - startY;
    const braceLength = Math.hypot(braceRun, braceRise);
    const brace = factory.box(0.055, 0.055, braceLength, trim, { roughness: 0.9 });
    brace.position.set(x, (startY + endY) / 2, (startZ + endZ) / 2);
    brace.rotation.x = -Math.atan2(braceRise, braceRun);
    brace.castShadow = true;
    parent.add(brace);
    place(parent, factory.box(0.09, 0.34, 0.09, trim, { roughness: 0.9 }), x, startY - 0.08, wallZ + 0.04);
    place(
      parent,
      factory.sphere(0.055, 6, 4, metal, { metalness: 0.45, roughness: 0.5 }),
      x,
      frontY + 0.05,
      frontZ + 0.08,
    ).castShadow = false;
  }
}

/** Wall-mounted iron lantern with warm glass that shares the storefront's flicker. */
function addWallLantern(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  wallZ: number,
  lanternMaterial: THREE.MeshStandardMaterial,
): void {
  const iron = 0x343b3c;
  const ironOptions = { roughness: 0.55, metalness: 0.42 } as const;
  const z = wallZ + 0.34;
  place(parent, factory.box(0.08, 0.3, 0.07, iron, ironOptions), x, y + 0.16, wallZ + 0.035);
  place(parent, factory.box(0.055, 0.055, 0.36, iron, ironOptions), x, y + 0.26, wallZ + 0.18);
  place(parent, factory.cylinder(0.017, 0.017, 0.14, 4, iron, ironOptions), x, y + 0.19, z);
  const cap = factory.cone(0.18, 0.13, 4, iron, ironOptions);
  cap.position.set(x, y + 0.2, z);
  cap.rotation.y = Math.PI / 4;
  parent.add(cap);
  place(parent, factory.box(0.28, 0.04, 0.28, iron, ironOptions), x, y + 0.125, z);
  const glass = new THREE.Mesh(factory.boxGeometry(0.22, 0.28, 0.22), lanternMaterial);
  glass.position.set(x, y, z);
  glass.castShadow = false;
  glass.receiveShadow = false;
  parent.add(glass);
  for (const sideX of [-1, 1]) {
    for (const sideZ of [-1, 1]) {
      place(
        parent,
        factory.box(0.03, 0.3, 0.03, iron, ironOptions),
        x + sideX * 0.12,
        y,
        z + sideZ * 0.12,
      );
    }
  }
  place(parent, factory.box(0.28, 0.04, 0.28, iron, ironOptions), x, y - 0.16, z);
  place(parent, factory.octahedron(0.055, iron, ironOptions), x, y - 0.23, z).castShadow = false;
  const ring = new THREE.Mesh(factory.torusGeometry(0.045, 0.014), factory.standard(iron, ironOptions));
  ring.position.set(x, y + 0.31, z);
  ring.castShadow = false;
  parent.add(ring);
}

function addPendantLamp(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  z: number,
  ceilingY: number,
  lanternMaterial: THREE.MeshStandardMaterial,
  shadeColor: number,
): void {
  place(
    parent,
    factory.cylinder(0.014, 0.014, 0.2, 4, 0x352d25, { roughness: 0.8 }),
    x,
    ceilingY - 0.1,
    z,
  );
  const shade = factory.cylinder(0.075, 0.21, 0.16, 8, shadeColor, {
    roughness: 0.55,
    metalness: 0.3,
    emissive: shadeColor,
    emissiveIntensity: 0.14,
  });
  shade.position.set(x, ceilingY - 0.27, z);
  parent.add(shade);
  const bulb = new THREE.Mesh(factory.sphereGeometry(0.072, 7, 5), lanternMaterial);
  bulb.position.set(x, ceilingY - 0.35, z);
  bulb.castShadow = false;
  parent.add(bulb);
}

function addChimneySmoke(
  group: THREE.Group,
  factory: PrimitiveFactory,
  baseY: number,
  count: number,
): SmokePuff[] {
  const smoke: SmokePuff[] = [];
  const smokeGeometry = factory.sphereGeometry(0.16, 6, 4);
  for (let index = 0; index < count; index += 1) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xf4ecdf,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(smokeGeometry, material);
    mesh.position.set(1.05, baseY, -0.7);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    smoke.push({
      mesh,
      material,
      baseY,
      drift: 0.22 + index * 0.04,
      phase: index * 1.27,
    });
  }
  return smoke;
}

/** Triangular gable end walls, both building flanks in one mesh. */
function createGableGeometry(
  frontZ: number,
  backZ: number,
  eaveY: number,
  ridgeY: number,
  gableX: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const triangle = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
  ): void => {
    positions.push(...a, ...b, ...c);
    uvs.push(0, 0, 0.5, 1, 1, 0);
  };
  triangle([gableX, eaveY, backZ], [gableX, ridgeY, 0], [gableX, eaveY, frontZ]);
  triangle([-gableX, eaveY, backZ], [-gableX, eaveY, frontZ], [-gableX, ridgeY, 0]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

interface GableRoofOptions {
  readonly width: number;
  readonly gableX: number;
  readonly frontZ: number;
  readonly backZ: number;
  readonly eaveY: number;
  readonly ridgeY: number;
  readonly overhang: number;
  readonly roofColor: number;
  readonly ridgeColor: number;
  readonly trimColor: number;
  readonly gableColor: number;
}

/** Two-slope slate roof with ridgeline, eave fascias, shingle courses and gable ends. */
function addGableRoof(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  bag: DisposableBag,
  options: GableRoofOptions,
): void {
  const {
    width,
    gableX,
    frontZ,
    backZ,
    eaveY,
    ridgeY,
    overhang,
    roofColor,
    ridgeColor,
    trimColor,
    gableColor,
  } = options;
  const roofMaterial = factory.standard(roofColor, { roughness: 0.86 });
  const rise = ridgeY - eaveY;
  const slopes = [
    { side: 1 as const, run: frontZ + overhang, wallRun: frontZ },
    { side: -1 as const, run: -backZ + overhang, wallRun: -backZ },
  ];
  for (const slope of slopes) {
    const drop = rise * (slope.run / slope.wallRun);
    const eave = ridgeY - drop;
    const angle = Math.atan2(drop, slope.run);
    const length = Math.hypot(slope.run, drop);
    const slab = new THREE.Mesh(factory.boxGeometry(width + 0.26, 0.16, length + 0.1), roofMaterial);
    slab.position.set(0, (ridgeY + eave) / 2 + 0.02, (slope.side * slope.run) / 2);
    slab.rotation.x = slope.side * angle;
    slab.castShadow = true;
    slab.receiveShadow = true;
    parent.add(slab);
    for (const fraction of [0.38, 0.72]) {
      const band = factory.box(width + 0.24, 0.035, 0.085, ridgeColor, { roughness: 0.82 });
      band.position.set(0, ridgeY - drop * fraction + 0.085, slope.side * slope.run * fraction);
      band.rotation.x = slope.side * angle;
      band.castShadow = false;
      band.receiveShadow = true;
      parent.add(band);
    }
    const fascia = factory.box(width + 0.3, 0.1, 0.11, trimColor, { roughness: 0.84 });
    fascia.position.set(0, eave - 0.06, slope.side * (slope.run - 0.02));
    fascia.castShadow = true;
    parent.add(fascia);
  }
  place(parent, factory.box(width + 0.36, 0.16, 0.24, ridgeColor, { roughness: 0.82 }), 0, ridgeY + 0.07, 0);
  const cap = factory.cylinder(0.08, 0.08, width + 0.34, 6, ridgeColor, { roughness: 0.8 });
  cap.rotation.z = Math.PI / 2;
  cap.position.set(0, ridgeY + 0.17, 0);
  cap.castShadow = true;
  parent.add(cap);
  const gableGeometry = createGableGeometry(frontZ, backZ, eaveY, ridgeY, gableX);
  bag.add(gableGeometry);
  const gable = new THREE.Mesh(gableGeometry, factory.standard(gableColor, { roughness: 0.92 }));
  gable.castShadow = true;
  gable.receiveShadow = true;
  parent.add(gable);
}

interface ProduceCrateOptions {
  readonly wood: number;
  readonly produce: readonly number[];
  readonly rows?: number;
  readonly columns?: number;
  readonly radius?: number;
  readonly rotationY?: number;
}

/** Slatted market crate, optionally heaped with produce. */
function addProduceCrate(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  options: ProduceCrateOptions,
): void {
  const group = new THREE.Group();
  group.position.set(x, baseY, z);
  group.rotation.y = options.rotationY ?? 0;
  parent.add(group);
  const body = factory.box(width, height, depth, options.wood, { roughness: 0.92 });
  body.position.y = height / 2;
  group.add(body);
  for (const railY of [height * 0.24, height * 0.76]) {
    const rail = factory.box(width + 0.025, 0.055, 0.035, 0xc69a62, { roughness: 0.88 });
    rail.position.set(0, railY, depth / 2 + 0.012);
    group.add(rail);
  }
  for (const side of [-1, 1]) {
    const post = factory.box(0.06, height + 0.05, depth + 0.04, 0x765331, { roughness: 0.92 });
    post.position.set(side * (width / 2 - 0.03), height / 2, 0);
    group.add(post);
  }
  if (options.produce.length === 0) return;
  const rows = options.rows ?? 2;
  const columns = options.columns ?? 3;
  const radius = options.radius ?? Math.min(width / (columns * 2.4), depth / (rows * 2.4), 0.088);
  const produceY = height + radius * 0.55;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const color = options.produce[(row * columns + column) % options.produce.length]!;
      const item = factory.sphere(radius, 6, 4, color, { roughness: 0.8 });
      item.position.set(
        -width * 0.32 + (column * width * 0.64) / Math.max(columns - 1, 1) + (row % 2) * 0.025,
        produceY + (row % 2) * 0.018,
        -depth * 0.26 + (row * depth * 0.52) / Math.max(rows - 1, 1),
      );
      group.add(item);
    }
  }
}

function addFlowerBox(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  width: number,
): void {
  place(parent, factory.box(width, 0.22, 0.24, 0x7a4f33, { roughness: 0.9 }), x, baseY + 0.11, z);
  place(parent, factory.box(width + 0.08, 0.05, 0.28, 0x95643f, { roughness: 0.88 }), x, baseY + 0.215, z);
  place(parent, factory.box(width - 0.08, 0.03, 0.18, 0x3c2e22, { roughness: 1 }), x, baseY + 0.24, z);
  const leafMaterial = factory.standard(0x4e8244, { roughness: 0.88 });
  const bloomColors = [0xe8738e, 0xf2b34f, 0xf5e3c0, 0xcf5a5a];
  for (let index = 0; index < 8; index += 1) {
    const bx = x - width / 2 + 0.11 + (index / 7) * (width - 0.22);
    const bz = z + (index % 2 === 0 ? 0.045 : -0.035);
    const leaf = new THREE.Mesh(factory.sphereGeometry(0.078, 6, 4), leafMaterial);
    leaf.scale.set(1.15, 0.72, 0.95);
    leaf.position.set(bx + (index % 2 === 0 ? 0.035 : -0.03), baseY + 0.3, bz);
    leaf.castShadow = true;
    parent.add(leaf);
    const bloom = factory.sphere(0.048, 6, 4, bloomColors[index % bloomColors.length]!, { roughness: 0.8 });
    bloom.position.set(bx, baseY + 0.37 + (index % 3) * 0.028, bz + 0.05);
    bloom.castShadow = true;
    parent.add(bloom);
  }
}

function addChalkboardEasel(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  bag: DisposableBag,
  art: SignArt,
  x: number,
  baseY: number,
  z: number,
  rotationY: number,
): void {
  bag.add(art.texture);
  const faceMaterial = bag.add(
    new THREE.MeshBasicMaterial({ map: art.texture, toneMapped: false }),
  );
  const wood = 0x7a5433;
  const darkWood = 0x5a3d27;
  const group = new THREE.Group();
  group.position.set(x, baseY, z);
  group.rotation.y = rotationY;
  parent.add(group);

  for (const side of [1, -1] as const) {
    const panel = new THREE.Group();
    panel.position.set(0, 0.48, side * 0.14);
    panel.rotation.x = -side * 0.28;
    group.add(panel);
    place(panel, factory.box(0.7, 0.88, 0.05, wood, { roughness: 0.9 }), 0, 0, 0);
    for (const railY of [-0.44, 0.44]) {
      place(panel, factory.box(0.76, 0.075, 0.075, darkWood, { roughness: 0.88 }), 0, railY, 0.025);
    }
    for (const railX of [-0.34, 0.34]) {
      place(panel, factory.box(0.075, 0.88, 0.075, darkWood, { roughness: 0.88 }), railX, 0, 0.025);
    }
    if (side === 1) {
      const face = factory.plane(0.56, 0.56 / art.aspect, faceMaterial, {
        castShadow: false,
        receiveShadow: false,
      });
      face.position.set(0, 0, 0.031);
      panel.add(face);
    } else {
      place(panel, factory.box(0.56, 0.72, 0.012, darkWood, { roughness: 0.9 }), 0, 0, 0.031);
    }
  }
  place(group, factory.box(0.78, 0.07, 0.17, darkWood, { roughness: 0.88 }), 0, 0.96, 0);
  for (const side of [-1, 1]) {
    place(
      group,
      factory.cylinder(0.028, 0.034, 0.08, 6, 0x3a332c, { roughness: 0.6, metalness: 0.3 }),
      side * 0.29,
      0.065,
      0.25,
    );
    place(
      group,
      factory.cylinder(0.028, 0.034, 0.08, 6, 0x3a332c, { roughness: 0.6, metalness: 0.3 }),
      side * 0.29,
      0.065,
      -0.25,
    );
  }
}

/**
 * Retro quay fish market: an open timber shopfront with a tiled, lamp-lit
 * interior, iced catch counter, boat-plank sign, striped teal awning, hanging
 * fish plaque and produce crates. Pavement props hug the facade or sit at the
 * far corners, leaving the delivery mat and quay lane clear.
 */
function buildFishMarketHall(
  factory: PrimitiveFactory,
  ground: GroundSampler,
  bag: DisposableBag,
  anisotropy: number,
): BuildingVisual {
  const group = new THREE.Group();
  const plaster = 0xdcc9a5;
  const timber = 0x60462f;
  const timberDark = 0x453224;
  const teal = 0x2f807c;
  const tealDark = 0x235f5d;
  const cream = 0xf1e2bf;
  const stone = 0x8f8777;
  const slate = 0x3b5a61;
  const brass = 0xc9a35a;
  const iron = 0x343b3c;

  const lanternMaterial = bag.add(
    new THREE.MeshStandardMaterial({
      color: 0xffe2a8,
      roughness: 0.34,
      emissive: 0xffad4d,
      emissiveIntensity: 1.8,
    }),
  );

  // Footing, stone course and the cut-out shopfront shell.
  place(group, factory.box(5.1, 0.36, 3.6, stone, { roughness: 0.96 }), 0, 0.18, -0.1);
  for (const [blockX, tone] of [[-1.95, 0xa19886], [-0.65, 0x8d8576], [0.65, 0x9b9382], [1.95, 0x918979]] as const) {
    place(group, factory.box(1.1, 0.26, 0.12, tone, { roughness: 0.95 }), blockX, 0.2, 1.64);
  }
  place(group, factory.box(4.94, 0.11, 0.14, 0xa89f8c, { roughness: 0.93 }), 0, 0.38, 1.65);
  place(group, factory.box(4.56, 2.69, 2.2, plaster, { roughness: 0.93 }), 0, 1.705, -0.55);
  for (const side of [-1, 1]) {
    place(group, factory.box(0.2, 2.69, 1.0, plaster, { roughness: 0.93 }), side * 2.18, 1.705, 1.05);
    place(group, factory.box(0.06, 0.12, 3.2, timber, { roughness: 0.9 }), side * 2.3, 1.18, -0.05);
    place(group, factory.box(0.06, 0.1, 3.2, timber, { roughness: 0.9 }), side * 2.3, 2.46, -0.05);
    place(group, factory.box(0.14, 2.62, 0.12, timber, { roughness: 0.9 }), side * 2.22, 1.72, 1.58);
  }
  place(group, factory.box(4.56, 0.66, 0.2, plaster, { roughness: 0.93 }), 0, 2.72, 1.45);
  place(group, factory.box(1.66, 0.59, 0.2, plaster, { roughness: 0.93 }), -1.25, 0.655, 1.45);
  place(group, factory.box(0.96, 0.59, 0.2, plaster, { roughness: 0.93 }), 1.6, 0.655, 1.45);
  place(group, factory.box(0.36, 2.03, 0.2, plaster, { roughness: 0.93 }), -0.24, 1.375, 1.45);
  place(group, factory.box(0.26, 2.03, 0.2, plaster, { roughness: 0.93 }), 0.99, 1.375, 1.45);
  place(group, factory.box(1.5, 0.42, 0.05, tealDark, { roughness: 0.84 }), -1.25, 0.66, 1.57);
  place(group, factory.box(1.56, 0.06, 0.07, cream, { roughness: 0.86 }), -1.25, 0.45, 1.58);
  place(group, factory.box(1.56, 0.06, 0.07, cream, { roughness: 0.86 }), -1.25, 0.87, 1.58);
  place(group, factory.box(4.5, 0.14, 0.14, timber, { roughness: 0.9 }), 0, 2.42, 1.59);
  place(group, factory.box(4.5, 0.1, 0.12, timberDark, { roughness: 0.9 }), 0, 2.98, 1.58);

  // Gabled slate roof, exposed king-post gables and smoking brick stack.
  addGableRoof(group, factory, bag, {
    width: 4.8,
    gableX: 2.27,
    frontZ: 1.55,
    backZ: -1.65,
    eaveY: 3.05,
    ridgeY: 4.35,
    overhang: 0.42,
    roofColor: slate,
    ridgeColor: 0x2d4850,
    trimColor: timberDark,
    gableColor: plaster,
  });
  for (const side of [-1, 1]) {
    place(group, factory.box(0.06, 0.96, 0.14, timber, { roughness: 0.9 }), side * 2.29, 3.56, 0);
    place(group, factory.box(0.06, 0.1, 1.5, timber, { roughness: 0.9 }), side * 2.29, 3.57, 0);
  }
  place(group, factory.box(0.54, 1.5, 0.54, 0x8b5a43, { roughness: 0.94 }), 1.05, 4.35, -0.7);
  place(group, factory.box(0.6, 0.12, 0.6, 0x9c6a50, { roughness: 0.93 }), 1.05, 4.85, -0.7);
  place(group, factory.box(0.72, 0.1, 0.72, 0x6b4737, { roughness: 0.9 }), 1.05, 5.06, -0.7);
  place(group, factory.box(0.66, 0.08, 0.66, 0x9a6a51, { roughness: 0.92 }), 1.05, 5.15, -0.7);
  place(group, factory.cylinder(0.1, 0.13, 0.28, 7, 0x8a5a44, { roughness: 0.9 }), 1.05, 5.31, -0.7);
  const smoke = addChimneySmoke(group, factory, 5.58, 4);

  // Framed openings: open display bay, open delivery door and warm side window.
  for (const frameX of [-2.04, -0.44]) {
    place(group, factory.box(0.1, 1.44, 0.12, timber, { roughness: 0.9 }), frameX, 1.67, 1.58);
  }
  place(group, factory.box(1.72, 0.1, 0.12, timber, { roughness: 0.9 }), -1.24, 2.33, 1.58);
  for (const frameX of [-0.06, 0.86]) {
    place(group, factory.box(0.1, 2.01, 0.13, timber, { roughness: 0.9 }), frameX, 1.385, 1.58);
  }
  place(group, factory.box(1.02, 0.1, 0.13, timber, { roughness: 0.9 }), 0.4, 2.33, 1.58);
  place(group, factory.box(1.08, 0.06, 0.22, 0x9a9384, { roughness: 0.92 }), 0.4, 0.39, 1.62);
  for (const frameX of [1.14, 2.06]) {
    place(group, factory.box(0.08, 1.4, 0.12, timber, { roughness: 0.9 }), frameX, 1.66, 1.58);
  }
  for (const frameY of [0.99, 2.33]) {
    place(group, factory.box(0.92, 0.08, 0.12, timber, { roughness: 0.9 }), 1.6, frameY, 1.58);
  }
  place(group, factory.box(0.055, 1.34, 0.1, timber, { roughness: 0.9 }), 1.6, 1.66, 1.58);
  place(group, factory.box(0.86, 0.055, 0.1, timber, { roughness: 0.9 }), 1.6, 1.64, 1.58);
  place(group, factory.box(1.04, 0.09, 0.2, timber, { roughness: 0.9 }), 1.6, 0.91, 1.63);
  const glassMaterial = factory.standard(0xcfe8e6, {
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const windowGlass = factory.plane(0.88, 1.32, glassMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  windowGlass.position.set(1.6, 1.66, 1.52);
  windowGlass.renderOrder = 2;
  group.add(windowGlass);

  // Open delivery door leaf folded back into the shop.
  const doorPivot = new THREE.Group();
  doorPivot.position.set(0.86, 0.38, 1.45);
  doorPivot.rotation.y = -1.72;
  group.add(doorPivot);
  place(doorPivot, factory.box(0.86, 1.92, 0.06, 0x6d4a2d, { roughness: 0.9 }), -0.43, 0.98, 0);
  place(doorPivot, factory.box(0.6, 0.58, 0.035, 0x7d5a39, { roughness: 0.9 }), -0.43, 0.68, 0.035);
  place(doorPivot, factory.box(0.56, 0.54, 0.035, 0xf3c884, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 0.9,
  }), -0.43, 1.4, 0.035);
  place(doorPivot, factory.box(0.035, 0.54, 0.045, 0x6d4a2d, { roughness: 0.9 }), -0.43, 1.4, 0.045);
  place(doorPivot, factory.box(0.56, 0.035, 0.045, 0x6d4a2d, { roughness: 0.9 }), -0.43, 1.4, 0.045);
  place(doorPivot, factory.box(0.74, 0.14, 0.035, 0xb8934d, { roughness: 0.45, metalness: 0.35 }), -0.43, 0.2, 0.035);
  place(doorPivot, factory.sphere(0.05, 7, 5, brass, { roughness: 0.35, metalness: 0.5 }), -0.78, 1.02, 0.07);

  // Tiled interior room visible through all three openings.
  place(group, factory.box(4.14, 1.94, 0.06, 0xe6d0a8, {
    roughness: 0.9,
    emissive: 0x6f4728,
    emissiveIntensity: 0.16,
  }), 0, 1.4, 0.6);
  place(group, factory.box(4.14, 0.64, 0.06, 0x2e7370, { roughness: 0.78 }), 0, 0.79, 0.64);
  for (const groutY of [0.68, 0.92]) {
    place(group, factory.box(4.12, 0.018, 0.015, 0xcfc5a8, { roughness: 0.9 }), 0, groutY, 0.675);
  }
  for (let groutX = -1.8; groutX <= 1.8; groutX += 0.45) {
    place(group, factory.box(0.018, 0.64, 0.015, 0xcfc5a8, { roughness: 0.9 }), groutX, 0.79, 0.675);
  }
  place(group, factory.box(4.14, 0.1, 1.0, 0x7d5b3c, { roughness: 0.9 }), 0, 0.41, 1.05);
  place(group, factory.box(4.14, 0.07, 1.04, 0x3d2f24, { roughness: 0.9 }), 0, 2.42, 1.07);
  for (const beamX of [-1.35, 0, 1.35]) {
    place(group, factory.box(0.09, 0.12, 1.04, 0x33261d, { roughness: 0.9 }), beamX, 2.34, 1.07);
  }

  // Back-wall shelves with jars, tins and bottles.
  for (const [unitX, unitWidth] of [[-1.3, 1.3], [1.52, 0.84]] as const) {
    for (const uprightX of [unitX - unitWidth / 2, unitX + unitWidth / 2]) {
      place(group, factory.box(0.07, 1.86, 0.28, 0x6a4b32, { roughness: 0.92 }), uprightX, 1.42, 0.78);
    }
    for (const shelfY of [1.12, 1.56, 2.0]) {
      place(group, factory.box(unitWidth + 0.08, 0.06, 0.28, 0x8a6542, { roughness: 0.9 }), unitX, shelfY, 0.78);
    }
  }
  const addJar = (x: number, baseY: number, z: number, color: number, scale = 1): void => {
    place(group, factory.cylinder(0.06 * scale, 0.066 * scale, 0.16 * scale, 7, color, { roughness: 0.62 }), x, baseY + 0.08 * scale, z);
    place(group, factory.cylinder(0.048 * scale, 0.048 * scale, 0.035 * scale, 7, 0xb48a52, { roughness: 0.5, metalness: 0.25 }), x, baseY + 0.175 * scale, z);
  };
  const addTin = (x: number, baseY: number, z: number, color: number): void => {
    place(group, factory.cylinder(0.075, 0.075, 0.14, 8, color, { roughness: 0.55, metalness: 0.15 }), x, baseY + 0.07, z);
    place(group, factory.cylinder(0.078, 0.078, 0.022, 8, 0xd8c7a2, { roughness: 0.6 }), x, baseY + 0.14, z);
  };
  const addBottle = (x: number, baseY: number, z: number, color: number, scale = 1): void => {
    place(group, factory.cylinder(0.045 * scale, 0.05 * scale, 0.18 * scale, 7, color, { roughness: 0.35 }), x, baseY + 0.09 * scale, z);
    place(group, factory.cylinder(0.022 * scale, 0.028 * scale, 0.09 * scale, 6, color, { roughness: 0.35 }), x, baseY + 0.225 * scale, z);
    place(group, factory.cylinder(0.026 * scale, 0.026 * scale, 0.025 * scale, 6, 0xc9a35a, { roughness: 0.5, metalness: 0.2 }), x, baseY + 0.285 * scale, z);
  };
  addJar(-1.82, 1.15, 0.78, 0xd9a441);
  addJar(-1.62, 1.15, 0.78, 0x3f8e88, 0.88);
  addJar(-1.42, 1.15, 0.78, 0xe9dfc7, 0.78);
  addTin(-1.18, 1.15, 0.78, 0xb84c3e);
  addTin(-0.98, 1.15, 0.78, 0x2f7d7b);
  place(group, factory.box(0.2, 0.22, 0.2, 0x9a7448, { roughness: 0.9 }), -0.78, 1.26, 0.78);
  addTin(-1.82, 1.59, 0.78, 0xc7a24e);
  addTin(-1.6, 1.59, 0.78, 0x9b4a3d);
  addBottle(-1.36, 1.59, 0.78, 0x5a7f56);
  addBottle(-1.16, 1.59, 0.78, 0x8a5a3a);
  addJar(-0.92, 1.59, 0.78, 0x3f8e88, 0.92);
  place(group, factory.box(0.22, 0.18, 0.2, 0x8d6a45, { roughness: 0.9 }), -0.75, 1.74, 0.78);
  addJar(-1.82, 2.03, 0.78, 0xd9a441, 0.8);
  addJar(-1.6, 2.03, 0.78, 0xe9dfc7, 0.86);
  addTin(-1.34, 2.03, 0.78, 0x2f7d7b);
  addTin(-1.12, 2.03, 0.78, 0xb84c3e);
  addBottle(-0.86, 2.03, 0.78, 0x6f8a5a, 0.9);
  addTin(1.24, 1.15, 0.78, 0xb84c3e);
  addTin(1.44, 1.15, 0.78, 0xd9a441);
  addJar(1.66, 1.15, 0.78, 0x3f8e88, 0.9);
  addJar(1.84, 1.15, 0.78, 0xe9dfc7, 0.78);
  addBottle(1.24, 1.59, 0.78, 0x8a5a3a);
  addBottle(1.43, 1.59, 0.78, 0x5a7f56);
  addJar(1.64, 1.59, 0.78, 0xd9a441, 0.82);
  addJar(1.83, 1.59, 0.78, 0x3f8e88, 0.88);
  addTin(1.25, 2.03, 0.78, 0x2f7d7b);
  addTin(1.45, 2.03, 0.78, 0xc7a24e);
  addJar(1.67, 2.03, 0.78, 0xe9dfc7, 0.8);
  place(group, factory.box(0.2, 0.2, 0.2, 0x9a7448, { roughness: 0.9 }), 1.85, 2.13, 0.78);

  // Interior fish counter, catch and a brass counter scale.
  const fishSilver = factory.standard(0xa9bcc2, { roughness: 0.58, metalness: 0.16 });
  const fishBlue = factory.standard(0x789aa4, { roughness: 0.62, metalness: 0.12 });
  const salmon = factory.standard(0xd98a6a, { roughness: 0.66 });
  const eyeMaterial = factory.standard(0x273437, { roughness: 0.4, metalness: 0.2 });

  const addFish = (
    x: number,
    y: number,
    z: number,
    length: number,
    material: THREE.Material,
    rotationY = 0,
    tilt = 0,
  ): void => {
    const fish = new THREE.Group();
    fish.position.set(x, y, z);
    fish.rotation.y = rotationY;
    fish.rotation.z = tilt;
    group.add(fish);
    const body = new THREE.Mesh(factory.sphereGeometry(0.1, 7, 5), material);
    body.scale.set(length / 0.2, 0.58, 0.86);
    body.castShadow = true;
    fish.add(body);
    const tail = new THREE.Mesh(factory.coneGeometry(0.07, 0.15, 4), material);
    tail.rotation.z = Math.PI / 2;
    tail.scale.set(1, 1, 0.55);
    tail.position.set(-length / 2 - 0.025, 0, 0);
    tail.castShadow = true;
    fish.add(tail);
    const eye = new THREE.Mesh(factory.sphereGeometry(0.018, 5, 3), eyeMaterial);
    eye.position.set(length * 0.32, 0.035, 0.082);
    fish.add(eye);
  };

  place(group, factory.box(1.34, 0.66, 0.36, 0x8a6844, { roughness: 0.9 }), -1.28, 0.75, 1.08);
  place(group, factory.box(1.46, 0.09, 0.5, 0xd8c7a2, { roughness: 0.85 }), -1.28, 1.1, 1.08);
  place(group, factory.box(1.22, 0.08, 0.34, 0xd9eef0, { roughness: 0.35 }), -1.28, 1.18, 1.08);
  addFish(-1.68, 1.27, 1.08, 0.34, fishSilver, 0.2);
  addFish(-1.34, 1.27, 1.1, 0.36, fishBlue, -0.2);
  addFish(-1.02, 1.27, 1.06, 0.32, salmon, 0.3);
  place(group, factory.sphere(0.055, 6, 4, 0xeccb4a, { roughness: 0.7 }), -0.91, 1.25, 1.02);
  place(group, factory.cylinder(0.14, 0.16, 0.05, 8, brass, { roughness: 0.4, metalness: 0.45 }), -0.7, 1.2, 1.02);
  place(group, factory.cylinder(0.018, 0.018, 0.34, 5, brass, { roughness: 0.4, metalness: 0.45 }), -0.7, 1.39, 1.02);
  place(group, factory.box(0.4, 0.035, 0.035, brass, { roughness: 0.4, metalness: 0.45 }), -0.7, 1.58, 1.02);
  for (const panX of [-0.88, -0.52]) {
    place(group, factory.cylinder(0.01, 0.01, 0.18, 4, brass, { roughness: 0.45, metalness: 0.4 }), panX, 1.49, 1.02);
    place(group, factory.cylinder(0.1, 0.085, 0.025, 8, brass, { roughness: 0.4, metalness: 0.45 }), panX, 1.4, 1.02);
  }
  place(group, factory.sphere(0.06, 6, 4, 0xeccb4a, { roughness: 0.7 }), -0.88, 1.43, 1.02);
  place(group, factory.sphere(0.05, 6, 4, 0x7f9a68, { roughness: 0.75 }), -0.52, 1.42, 1.02);

  // Framed "Today's Catch" chalkboard on the back wall.
  const menuArt = createChalkboardArt('fish-catch', anisotropy);
  bag.add(menuArt.texture);
  const menuMaterial = bag.add(new THREE.MeshBasicMaterial({ map: menuArt.texture, toneMapped: false }));
  const menuWidth = 0.62;
  const menuHeight = menuWidth / menuArt.aspect;
  place(group, factory.box(menuWidth + 0.13, menuHeight + 0.13, 0.05, 0x5a3f2a, { roughness: 0.9 }), 0.27, 1.86, 0.665);
  place(group, factory.box(menuWidth + 0.17, 0.06, 0.07, 0x7b5736, { roughness: 0.88 }), 0.27, 1.86 + menuHeight / 2 + 0.075, 0.68);
  const menuFace = factory.plane(menuWidth, menuHeight, menuMaterial, { castShadow: false, receiveShadow: false });
  menuFace.position.set(0.27, 1.86, 0.695);
  group.add(menuFace);

  // Interior barrel, iced crate and two hanging fish in the side window.
  place(group, factory.cylinder(0.24, 0.27, 0.56, 9, 0x7a5433, { roughness: 0.92 }), 1.52, 0.74, 1.08);
  for (const hoopY of [0.6, 0.88]) {
    place(group, factory.cylinder(0.255, 0.275, 0.045, 9, 0x4b3b2e, { roughness: 0.8 }), 1.52, hoopY, 1.08);
  }
  place(group, factory.box(0.44, 0.28, 0.36, 0x9a7448, { roughness: 0.9 }), 1.52, 1.16, 1.08);
  place(group, factory.box(0.36, 0.07, 0.28, 0xd9eef0, { roughness: 0.35 }), 1.52, 1.32, 1.08);
  addFish(1.52, 1.4, 1.08, 0.3, fishSilver, 0.25);
  for (const [fishX, fishY] of [[1.32, 1.98], [1.5, 1.92]] as const) {
    addFish(fishX, fishY, 1.25, 0.27, fishSilver, 0.1, -Math.PI / 2);
    place(group, factory.cylinder(0.01, 0.01, 0.26, 4, 0xb59a6a, { roughness: 0.92 }), fishX, fishY + 0.28, 1.25);
  }

  // Warm pendant lamps and the shop's hidden point light.
  addPendantLamp(group, factory, -1.12, 1.12, 2.4, lanternMaterial, 0x2f5553);
  addPendantLamp(group, factory, 1.14, 1.12, 2.4, lanternMaterial, 0x2f5553);
  const glow = new THREE.PointLight(0xffc27a, 3.4, 6.6, 2);
  glow.position.set(-0.35, 2.0, 1.15);
  group.add(glow);

  // Striped teal awning with scalloped valance and warm bracket lanterns on the sign rail.
  addStripedAwning(group, factory, {
    centerX: -0.59,
    width: 3.3,
    wallZ: 1.58,
    frontZ: 2.36,
    wallY: 2.78,
    drop: 0.46,
    stripes: 6,
    colorA: teal,
    colorB: cream,
    trim: timber,
    metal: brass,
  });
  addWallLantern(group, factory, -1.78, 2.44, 2.24, lanternMaterial);
  addWallLantern(group, factory, 1.48, 2.44, 2.24, lanternMaterial);

  // Painted boat-plank main sign with a brass fish topper.
  const signX = -0.15;
  const signArt = createFishMarketSignArt(anisotropy);
  addSignBoard(group, factory, bag, signArt, {
    width: 3.52,
    x: signX,
    y: 3.14,
    z: 2.14,
    frame: 0x6d4c31,
    trim: 0xd9b36a,
  });
  for (const side of [-1, 1]) {
    place(group, factory.box(0.09, 0.09, 0.6, timberDark, { roughness: 0.9 }), signX + side * 1.05, 2.78, 1.82);
  }
  const fishGold = factory.standard(0xd9b36a, { roughness: 0.45, metalness: 0.35 });
  const fishTopper = new THREE.Group();
  fishTopper.position.set(signX, 3.9, 2.13);
  group.add(fishTopper);
  const topperBody = new THREE.Mesh(factory.sphereGeometry(0.1, 7, 5), fishGold);
  topperBody.scale.set(3.5, 1.35, 0.75);
  topperBody.castShadow = true;
  fishTopper.add(topperBody);
  const topperTail = new THREE.Mesh(factory.coneGeometry(0.085, 0.2, 4), fishGold);
  topperTail.rotation.z = Math.PI / 2;
  topperTail.scale.set(1, 1, 0.55);
  topperTail.position.set(-0.42, 0, 0);
  topperTail.castShadow = true;
  fishTopper.add(topperTail);
  const topperFin = new THREE.Mesh(factory.coneGeometry(0.085, 0.17, 4), fishGold);
  topperFin.position.set(0, 0.16, 0);
  topperFin.rotation.z = -0.35;
  fishTopper.add(topperFin);
  const topperEye = new THREE.Mesh(factory.sphereGeometry(0.024, 6, 4), eyeMaterial);
  topperEye.position.set(0.25, 0.035, 0.075);
  fishTopper.add(topperEye);
  place(group, factory.box(0.3, 0.08, 0.12, timberDark, { roughness: 0.85 }), signX, 3.74, 2.13);

  // Bracketed fish plaque and a painted crate of produce at the left corner.
  addHangingSign(group, factory, bag, createFishPlaqueArt(anisotropy), {
    x: 2.14,
    wallX: 2.2,
    z: 2.42,
    wallZ: 1.6,
    topY: 2.92,
    width: 0.76,
    bracketY: 3.02,
    metal: iron,
    rope: 0xb59a6a,
  });

  // Iced counter hard against the bay, entirely clear of the mat.
  const counterX = -1.32;
  const counterZ = 1.79;
  const counterBase = ground(counterX, 1.82);
  place(group, factory.box(1.42, 0.78, 0.46, 0x8a6844, { roughness: 0.9 }), counterX, counterBase + 0.39, counterZ);
  place(group, factory.box(1.52, 0.1, 0.56, 0xd8c7a2, { roughness: 0.85 }), counterX, counterBase + 0.82, counterZ + 0.01);
  place(group, factory.box(1.26, 0.48, 0.04, tealDark, { roughness: 0.84 }), counterX, counterBase + 0.46, counterZ + 0.245);
  for (const slatX of [-0.42, 0, 0.42]) {
    place(group, factory.box(0.055, 0.5, 0.045, cream, { roughness: 0.86 }), counterX + slatX, counterBase + 0.46, counterZ + 0.255);
  }
  place(group, factory.box(1.36, 0.1, 0.42, 0xd9eef0, { roughness: 0.35 }), counterX, counterBase + 0.9, counterZ);
  for (const [cubeX, cubeZ] of [[-1.94, 1.94], [-1.72, 1.66], [-1.34, 1.96], [-0.98, 1.67], [-0.72, 1.92]] as const) {
    const cube = factory.box(0.11, 0.07, 0.1, 0xe4f4f4, { roughness: 0.28 });
    cube.position.set(cubeX, counterBase + 0.96, cubeZ);
    cube.rotation.y = cubeX * 1.7;
    group.add(cube);
  }
  addFish(-1.83, counterBase + 1.02, 1.76, 0.4, fishSilver, 0.34);
  addFish(-1.5, counterBase + 1.04, 1.88, 0.42, fishBlue, -0.12);
  addFish(-1.15, counterBase + 1.02, 1.74, 0.36, fishSilver, 0.18);
  addFish(-0.82, counterBase + 1.04, 1.86, 0.38, fishSilver, -0.32);
  addFish(-1.62, counterBase + 1.04, 1.72, 0.34, salmon, 0.24);
  for (const [filletX, filletZ, angle] of [[-1.32, 1.92, 0.18], [-0.97, 1.72, -0.22]] as const) {
    const fillet = factory.box(0.27, 0.065, 0.16, 0xe0926d, { roughness: 0.64 });
    fillet.position.set(filletX, counterBase + 1.06, filletZ);
    fillet.rotation.y = angle;
    group.add(fillet);
    for (const stripe of [-0.07, 0.01, 0.09]) {
      place(group, factory.box(0.02, 0.075, 0.15, 0xf3d2b4, { roughness: 0.7 }), filletX + stripe * Math.cos(angle), counterBase + 1.065, filletZ - stripe * Math.sin(angle)).rotation.y = angle;
    }
  }
  for (const [prawnX, prawnZ, angle] of [[-0.74, 1.98, 0.2], [-0.7, 1.82, -0.4], [-0.86, 1.66, 0.5]] as const) {
    const prawn = factory.sphere(0.065, 6, 4, 0xe58b73, { roughness: 0.7 });
    prawn.scale.set(1.35, 0.55, 0.8);
    prawn.position.set(prawnX, counterBase + 1.02, prawnZ);
    prawn.rotation.y = angle;
    group.add(prawn);
  }
  place(group, factory.sphere(0.065, 6, 4, 0xeccb4a, { roughness: 0.7 }), -1.98, counterBase + 1.0, 1.87);
  place(group, factory.sphere(0.062, 6, 4, 0xeccb4a, { roughness: 0.7 }), -0.66, counterBase + 1.01, 1.9);
  place(group, factory.cylinder(0.05, 0.05, 0.035, 7, 0xf7e6a2, { roughness: 0.7 }), -1.94, counterBase + 1.02, 1.68);
  for (const [herbX, herbZ, scale] of [[-1.3, 1.64, 1], [-0.88, 1.98, 0.8], [-1.72, 1.94, 0.85]] as const) {
    const sprig = factory.sphere(0.07 * scale, 6, 4, 0x4f8344, { roughness: 0.88 });
    sprig.scale.set(1.7, 0.55, 0.85);
    sprig.position.set(herbX, counterBase + 1.02, herbZ);
    sprig.rotation.y = herbX * 1.9;
    group.add(sprig);
  }
  // Glass sneeze guard, brass posts and little handwritten price cards.
  const guard = factory.plane(1.34, 0.3, glassMaterial, { castShadow: false, receiveShadow: false });
  guard.position.set(counterX, counterBase + 1.18, counterZ + 0.27);
  guard.rotation.x = -0.32;
  guard.renderOrder = 2;
  group.add(guard);
  for (const postX of [-1.99, -0.65]) {
    place(group, factory.cylinder(0.018, 0.018, 0.47, 5, brass, { roughness: 0.4, metalness: 0.45 }), postX, counterBase + 1.07, counterZ + 0.25);
  }
  for (const [cardX, cardTone] of [[-1.72, 0xd95b43], [-1.02, 0x2f7d7b]] as const) {
    place(group, factory.box(0.2, 0.13, 0.025, 0xf3e6c8, { roughness: 0.9 }), cardX, counterBase + 0.93, counterZ + 0.29).rotation.z = -0.04;
    place(group, factory.box(0.15, 0.025, 0.03, cardTone, { roughness: 0.8 }), cardX, counterBase + 0.965, counterZ + 0.3).rotation.z = -0.04;
    place(group, factory.box(0.12, 0.018, 0.03, 0x6a5a45, { roughness: 0.9 }), cardX, counterBase + 0.915, counterZ + 0.3).rotation.z = -0.04;
  }
  // Morning catch strung on ropes under the awning, above the display.
  for (const [fishX, fishZ, fishLength] of [[-1.88, 2.12, 0.34], [-1.6, 2.12, 0.32], [-1.32, 2.12, 0.36]] as const) {
    place(group, factory.cylinder(0.011, 0.011, 0.42, 4, 0xb59a6a, { roughness: 0.92 }), fishX, 2.25, fishZ).castShadow = false;
    addFish(fishX, 1.86, fishZ, fishLength, fishSilver, 0.08, -Math.PI / 2);
  }

  // Slatted fish crates tucked under the side window, clear of the doorway.
  const crateBase = ground(1.84, 1.56);
  const addFishCrate = (
    crateX: number,
    baseY: number,
    crateZ: number,
    width: number,
    height: number,
    depth: number,
    rotation: number,
    stocked: boolean,
  ): void => {
    const crate = new THREE.Group();
    crate.position.set(crateX, baseY, crateZ);
    crate.rotation.y = rotation;
    group.add(crate);
    const body = factory.box(width, height, depth, 0x9a7448, { roughness: 0.92 });
    body.position.y = height / 2;
    crate.add(body);
    for (const railY of [height * 0.26, height * 0.78]) {
      const rail = factory.box(width + 0.025, 0.055, 0.035, 0xc59a63, { roughness: 0.88 });
      rail.position.set(0, railY, depth / 2 + 0.012);
      crate.add(rail);
    }
    for (const side of [-1, 1]) {
      const post = factory.box(0.06, height + 0.04, depth + 0.035, 0x765331, { roughness: 0.92 });
      post.position.set(side * (width / 2 - 0.03), height / 2, 0);
      crate.add(post);
    }
    if (stocked) {
      const ice = factory.box(width - 0.12, 0.08, depth - 0.12, 0xd8eef0, { roughness: 0.35 });
      ice.position.y = height + 0.01;
      crate.add(ice);
    }
  };
  addFishCrate(1.84, crateBase, 1.56, 0.58, 0.38, 0.44, -0.06, false);
  addFishCrate(1.86, crateBase + 0.38, 1.57, 0.5, 0.3, 0.38, 0.08, true);
  addFish(1.86, crateBase + 0.84, 1.57, 0.32, fishSilver, 0.18);
  place(group, factory.sphere(0.055, 6, 4, 0xeccb4a, { roughness: 0.7 }), 1.7, crateBase + 0.82, 1.66);

  // Produce crates at the far left corner and barrels along the side walls.
  const produceBase = ground(-2.86, 1.42);
  addProduceCrate(group, factory, -2.86, produceBase, 1.42, 0.56, 0.34, 0.44, {
    wood: 0x8a6844,
    produce: [],
    rotationY: -0.05,
  });
  addProduceCrate(group, factory, -2.83, produceBase + 0.34, 1.44, 0.5, 0.3, 0.4, {
    wood: 0x9a7448,
    produce: [0xe8c547, 0xd95b43, 0x7fa84f],
    rows: 2,
    columns: 3,
    radius: 0.078,
    rotationY: 0.09,
  });
  for (const [barrelX, barrelZ, tone] of [[-2.92, 0.78, 0x7a5433], [2.93, 0.78, 0x765133]] as const) {
    const barrelBase = ground(barrelX, barrelZ);
    place(group, factory.cylinder(0.29, 0.33, 0.68, 10, tone, { roughness: 0.92 }), barrelX, barrelBase + 0.34, barrelZ);
    for (const hoopY of [0.18, 0.5]) {
      place(group, factory.cylinder(0.305, 0.335, 0.045, 10, 0x4b3b2e, { roughness: 0.8 }), barrelX, barrelBase + hoopY, barrelZ);
    }
    const lid = factory.cylinder(0.27, 0.27, 0.04, 10, 0x9a7448, { roughness: 0.88 });
    lid.position.set(barrelX, barrelBase + 0.7, barrelZ);
    group.add(lid);
  }
  const ropeCoil = new THREE.Mesh(factory.torusGeometry(0.16, 0.045), factory.standard(0xb59a6a, { roughness: 0.92 }));
  ropeCoil.rotation.x = Math.PI / 2;
  ropeCoil.position.set(2.93, ground(2.93, 0.78) + 0.75, 0.78);
  group.add(ropeCoil);

  return { group, roofHeight: 4.42, lanternMaterial, smoke };
}

function buildChandlery(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const timber = 0x8a7660;
  const slate = 0x496b78;

  place(group, factory.box(4.8, 0.4, 3.8, 0x8f887c, { roughness: 0.95 }), 0, 0.2, 0);
  place(group, factory.box(4.3, 2.7, 3.3, timber, { roughness: 0.92 }), 0, 1.75, 0);

  // Gable roof made of two sloped slabs with a ridge beam.
  for (const side of [-1, 1]) {
    const slab = new THREE.Mesh(factory.boxGeometry(4.85, 0.16, 2.15), factory.standard(slate, { roughness: 0.85 }));
    slab.position.set(0, 3.45, side * 0.86);
    slab.rotation.x = side * 0.62;
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
  }
  place(group, factory.box(4.9, 0.16, 0.2, 0x39515c, { roughness: 0.8 }), 0, 4.06, 0);
  place(group, factory.box(4.35, 0.2, 0.22, 0x5e4a35, { roughness: 0.9 }), 0, 3.1, 1.7);

  // Double doors, warm office window, hanging sign.
  place(group, factory.box(0.24, 2.0, 0.16, 0x4d3c2c, { roughness: 0.9 }), 0.86, 1.32, 1.68);
  place(group, factory.box(1.24, 1.86, 0.14, 0x6b4a2f, { roughness: 0.9 }), 0.86, 1.24, 1.74);
  const windowMaterial = factory.standard(WARM_WINDOW, {
    roughness: 0.4,
    emissive: 0xffb45c,
    emissiveIntensity: 1.1,
  });
  place(group, new THREE.Mesh(factory.boxGeometry(1.0, 0.85, 0.16), windowMaterial), -1.1, 1.9, 1.7);

  const sign = place(group, factory.box(1.45, 0.46, 0.1, 0x5e4a35, { roughness: 0.9 }), -1.05, 2.5, 1.82);
  sign.rotation.z = 0.02;
  place(group, factory.box(1.15, 0.3, 0.12, 0x6fb6e8, {
    roughness: 0.6,
    emissive: 0x6fb6e8,
    emissiveIntensity: 0.35,
  }), -1.05, 2.5, 1.88);

  // Pulley beam with a hanging crate of rope coils.
  place(group, factory.box(0.16, 0.16, 1.5, 0x5e4a35, { roughness: 0.9 }), -1.9, 3.0, 1.8);
  place(group, factory.cylinder(0.025, 0.025, 0.9, 4, 0x4a4036, { roughness: 0.8 }), -1.9, 2.55, 2.42);
  const crate = place(group, factory.box(0.6, 0.48, 0.52, 0xa9793f, { roughness: 0.92 }), -1.9, 1.9, 2.42);
  crate.rotation.y = 0.3;
  const ropeMaterial = factory.standard(0xd8c7a2, { roughness: 0.95 });
  for (let coil = 0; coil < 2; coil += 1) {
    const rope = new THREE.Mesh(factory.torusGeometry(0.26, 0.07), ropeMaterial);
    rope.rotation.x = -Math.PI / 2;
    rope.position.set(-1.9, 2.16 + coil * 0.09, 2.42);
    group.add(rope);
  }

  // Barrels and crates beside the door.
  const barrel = place(group, factory.cylinder(0.34, 0.36, 0.72, 9, 0x7a5433, { roughness: 0.92 }), -2.0, 0.76, 1.35);
  barrel.rotation.y = 0.4;
  place(group, factory.box(0.62, 0.5, 0.56, 0x9fc9cf, { roughness: 0.85 }), 1.9, 0.65, 1.5);
  place(group, factory.box(0.5, 0.4, 0.48, 0xa9b8a2, { roughness: 0.88 }), 2.35, 1.12, 1.42);

  // A salvage anchor propped against the shopfront corner.
  const anchor = new THREE.Group();
  anchor.position.set(-2.15, ground(-2.15, 2.1) + 0.1, 2.1);
  anchor.rotation.set(0.08, 0.5, 0.34);
  group.add(anchor);
  const ironMaterial = factory.standard(0x59626a, { roughness: 0.6, metalness: 0.35 });
  const anchorShaft = new THREE.Mesh(factory.cylinderGeometry(0.05, 0.06, 1.3, 6), ironMaterial);
  anchorShaft.position.y = 0.65;
  anchorShaft.castShadow = true;
  anchor.add(anchorShaft);
  const anchorStock = new THREE.Mesh(factory.boxGeometry(0.78, 0.07, 0.07), ironMaterial);
  anchorStock.position.y = 1;
  anchorStock.castShadow = true;
  anchor.add(anchorStock);
  for (const side of [-1, 1]) {
    const anchorArm = new THREE.Mesh(factory.boxGeometry(0.07, 0.5, 0.07), ironMaterial);
    anchorArm.position.set(side * 0.22, 0.12, 0);
    anchorArm.rotation.z = side * 0.55;
    anchor.add(anchorArm);
  }

  return { group, roofHeight: 4.25, lanternMaterial: null, smoke: [] };
}

/**
 * Retro market bakery: a projecting bow window stacked with warm bread, an
 * open door onto a brick oven and flour-dusted worktable, a boat-plank sign
 * topped with a pretzel, striped rose awning, hanging round plaque, lanterns,
 * chalkboard easel, flower box and apple crate. The door mat and market lane
 * stay completely clear.
 */
function buildBakery(
  factory: PrimitiveFactory,
  ground: GroundSampler,
  bag: DisposableBag,
  anisotropy: number,
): BuildingVisual {
  const group = new THREE.Group();
  const cream = 0xf4e4c2;
  const plaster = 0xecd7ad;
  const rose = 0x9a4b3a;
  const roseDark = 0x763529;
  const timber = 0x68432c;
  const timberDark = 0x4c3020;
  const brick = 0x9a5c46;
  const stone = 0x8f887c;
  const brass = 0xd8b477;
  const copper = 0xc47a48;
  const iron = 0x3a3632;

  const lanternMaterial = bag.add(
    new THREE.MeshStandardMaterial({
      color: 0xffe0a4,
      roughness: 0.34,
      emissive: 0xffad4d,
      emissiveIntensity: 1.8,
    }),
  );
  const loafMaterial = factory.standard(0xc98a4b, { roughness: 0.88 });
  const loafDark = factory.standard(0xb0793d, { roughness: 0.88 });
  const scoreMaterial = factory.standard(0xf1d6a4, { roughness: 0.92 });
  const basketMaterial = factory.standard(0xa9773f, { roughness: 0.93 });
  const sackMaterial = factory.standard(0xe8dec8, { roughness: 0.96 });
  const greenMaterial = factory.standard(0x4e8244, { roughness: 0.88 });
  const copperMaterial = factory.standard(copper, { roughness: 0.42, metalness: 0.4 });
  const pretzelMaterial = factory.standard(0xbd7f41, { roughness: 0.82 });
  const pretzelGeometry = bag.add(new THREE.TorusKnotGeometry(0.22, 0.065, 44, 8, 2, 3));

  // Footing, stone course and cut-out shopfront shell.
  place(group, factory.box(4.25, 0.36, 3.55, stone, { roughness: 0.96 }), 0, 0.18, -0.08);
  for (const [blockX, tone] of [[-1.55, 0xa19886], [-0.52, 0x8d8576], [0.52, 0x9b9382], [1.55, 0x918979]] as const) {
    place(group, factory.box(0.98, 0.26, 0.12, tone, { roughness: 0.95 }), blockX, 0.2, 1.64);
  }
  place(group, factory.box(4.08, 0.11, 0.14, 0xa89f8c, { roughness: 0.93 }), 0, 0.38, 1.65);
  place(group, factory.box(4.0, 2.64, 2.2, plaster, { roughness: 0.93 }), 0, 1.68, -0.55);
  for (const side of [-1, 1]) {
    place(group, factory.box(0.2, 2.64, 1.0, plaster, { roughness: 0.93 }), side * 1.9, 1.68, 1.05);
    place(group, factory.box(0.06, 0.12, 3.2, timber, { roughness: 0.9 }), side * 2.01, 1.18, -0.05);
    place(group, factory.box(0.06, 0.1, 3.2, timber, { roughness: 0.9 }), side * 2.01, 2.46, -0.05);
    place(group, factory.box(0.14, 2.58, 0.12, timber, { roughness: 0.9 }), side * 1.95, 1.7, 1.58);
  }
  place(group, factory.box(4.0, 0.67, 0.2, plaster, { roughness: 0.93 }), 0, 2.665, 1.45);
  place(group, factory.box(1.38, 0.59, 0.2, plaster, { roughness: 0.93 }), -1.1, 0.655, 1.45);
  place(group, factory.box(0.49, 1.97, 0.2, plaster, { roughness: 0.93 }), -0.165, 1.345, 1.45);
  place(group, factory.box(0.14, 1.97, 0.2, plaster, { roughness: 0.93 }), 1.09, 1.345, 1.45);
  place(group, factory.box(0.56, 0.59, 0.2, plaster, { roughness: 0.93 }), 1.44, 0.655, 1.45);
  place(group, factory.box(0.08, 1.97, 0.2, plaster, { roughness: 0.93 }), 1.76, 1.345, 1.45);
  place(group, factory.box(3.96, 0.13, 0.14, timber, { roughness: 0.9 }), 0, 2.38, 1.59);
  place(group, factory.box(3.96, 0.1, 0.12, timberDark, { roughness: 0.9 }), 0, 2.96, 1.58);
  place(group, factory.box(1.16, 0.44, 0.05, 0xa85848, { roughness: 0.86 }), -1.1, 0.64, 1.57);
  place(group, factory.box(1.22, 0.06, 0.07, cream, { roughness: 0.86 }), -1.1, 0.44, 1.58);
  place(group, factory.box(1.22, 0.06, 0.07, cream, { roughness: 0.86 }), -1.1, 0.84, 1.58);

  // Rose gabled roof with collar beams, warm round attic lights and chimney.
  addGableRoof(group, factory, bag, {
    width: 4.24,
    gableX: 1.99,
    frontZ: 1.55,
    backZ: -1.65,
    eaveY: 3.0,
    ridgeY: 4.4,
    overhang: 0.4,
    roofColor: 0x8f4a3c,
    ridgeColor: roseDark,
    trimColor: timberDark,
    gableColor: 0xe6d2a8,
  });
  const atticPaneMaterial = factory.standard(WARM_WINDOW, {
    roughness: 0.4,
    emissive: 0xffb266,
    emissiveIntensity: 0.95,
  });
  const atticRimMaterial = factory.standard(timberDark, { roughness: 0.88 });
  for (const side of [-1, 1]) {
    place(group, factory.box(0.06, 0.1, 1.5, timber, { roughness: 0.9 }), side * 2.01, 3.32, 0);
    const pane = factory.mesh(factory.circleGeometry(0.19, 16), atticPaneMaterial);
    pane.rotation.y = side * Math.PI / 2;
    pane.position.set(side * 2.035, 3.72, 0);
    pane.castShadow = false;
    group.add(pane);
    const rim = factory.mesh(factory.torusGeometry(0.21, 0.045), atticRimMaterial);
    rim.rotation.y = side * Math.PI / 2;
    rim.position.set(side * 2.045, 3.72, 0);
    group.add(rim);
  }
  place(group, factory.box(0.54, 1.55, 0.54, 0x8e5944, { roughness: 0.94 }), 1.05, 4.33, -0.7);
  place(group, factory.box(0.6, 0.12, 0.6, 0x9f6b51, { roughness: 0.93 }), 1.05, 4.86, -0.7);
  place(group, factory.box(0.72, 0.1, 0.72, 0x6b4737, { roughness: 0.9 }), 1.05, 5.14, -0.7);
  place(group, factory.box(0.66, 0.08, 0.66, 0x9a6a51, { roughness: 0.92 }), 1.05, 5.23, -0.7);
  place(group, factory.cylinder(0.1, 0.13, 0.28, 7, 0x8a5a44, { roughness: 0.9 }), 1.05, 5.39, -0.7);
  const smoke = addChimneySmoke(group, factory, 5.62, 5);

  // Projecting bay window with timber frame and fragile glass.
  const glassMaterial = factory.standard(0xd6ece8, {
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  place(group, factory.box(1.42, 0.14, 0.42, 0xd8c7a2, { roughness: 0.86 }), -1.1, 0.93, 1.68);
  place(group, factory.box(1.48, 0.12, 0.44, 0xd8c7a2, { roughness: 0.86 }), -1.1, 2.28, 1.68);
  place(group, factory.box(1.44, 0.07, 0.08, timberDark, { roughness: 0.88 }), -1.1, 2.22, 1.88);
  for (const sideX of [-1.75, -0.45]) {
    place(group, factory.box(0.08, 1.26, 0.32, 0xe6d2a8, { roughness: 0.9 }), sideX, 1.62, 1.7);
  }
  for (const postX of [-1.74, -0.46]) {
    place(group, factory.box(0.08, 1.22, 0.09, timber, { roughness: 0.9 }), postX, 1.62, 1.87);
  }
  for (const railY of [1.03, 2.19]) {
    place(group, factory.box(1.36, 0.08, 0.09, timber, { roughness: 0.9 }), -1.1, railY, 1.87);
  }
  place(group, factory.box(0.055, 1.16, 0.085, timber, { roughness: 0.9 }), -1.1, 1.61, 1.87);
  place(group, factory.box(1.28, 0.055, 0.085, timber, { roughness: 0.9 }), -1.1, 1.96, 1.87);
  const bayGlass = factory.plane(1.24, 1.16, glassMaterial, { castShadow: false, receiveShadow: false });
  bayGlass.position.set(-1.1, 1.61, 1.855);
  bayGlass.renderOrder = 2;
  group.add(bayGlass);

  // Door frame and left-hinged door folded open against the bay pier.
  for (const frameX of [0.08, 1.02]) {
    place(group, factory.box(0.1, 1.95, 0.13, timber, { roughness: 0.9 }), frameX, 1.355, 1.58);
  }
  place(group, factory.box(1.04, 0.1, 0.13, timber, { roughness: 0.9 }), 0.55, 2.29, 1.58);
  place(group, factory.box(1.1, 0.06, 0.22, 0x9a9384, { roughness: 0.92 }), 0.55, 0.39, 1.62);
  const doorPivot = new THREE.Group();
  doorPivot.position.set(0.08, 0.38, 1.45);
  doorPivot.rotation.y = 1.52;
  group.add(doorPivot);
  place(doorPivot, factory.box(0.92, 1.9, 0.06, 0x6d4a2d, { roughness: 0.9 }), 0.46, 0.96, 0);
  place(doorPivot, factory.box(0.64, 0.56, 0.035, 0x7d5a39, { roughness: 0.9 }), 0.46, 0.67, 0.035);
  place(doorPivot, factory.box(0.6, 0.58, 0.035, WARM_WINDOW, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 0.9,
  }), 0.46, 1.39, 0.035);
  place(doorPivot, factory.box(0.035, 0.58, 0.045, 0x6d4a2d, { roughness: 0.9 }), 0.46, 1.39, 0.045);
  place(doorPivot, factory.box(0.6, 0.035, 0.045, 0x6d4a2d, { roughness: 0.9 }), 0.46, 1.39, 0.045);
  place(doorPivot, factory.box(0.78, 0.14, 0.035, 0xb8934d, { roughness: 0.45, metalness: 0.35 }), 0.46, 0.2, 0.035);
  place(doorPivot, factory.sphere(0.05, 7, 5, brass, { roughness: 0.35, metalness: 0.5 }), 0.83, 1.04, 0.07);

  // Right narrow window frame, glass, sill and a little terracotta pot.
  for (const frameX of [1.18, 1.7]) {
    place(group, factory.box(0.07, 1.32, 0.12, timber, { roughness: 0.9 }), frameX, 1.66, 1.58);
  }
  for (const frameY of [1.02, 2.3]) {
    place(group, factory.box(0.5, 0.08, 0.12, timber, { roughness: 0.9 }), 1.44, frameY, 1.58);
  }
  place(group, factory.box(0.05, 1.24, 0.1, timber, { roughness: 0.9 }), 1.44, 1.66, 1.58);
  place(group, factory.box(0.46, 0.05, 0.1, timber, { roughness: 0.9 }), 1.44, 1.88, 1.58);
  place(group, factory.box(0.62, 0.09, 0.2, timber, { roughness: 0.9 }), 1.44, 0.91, 1.63);
  const sideGlass = factory.plane(0.46, 1.2, glassMaterial, { castShadow: false, receiveShadow: false });
  sideGlass.position.set(1.44, 1.66, 1.52);
  sideGlass.renderOrder = 2;
  group.add(sideGlass);
  place(group, factory.cylinder(0.07, 0.095, 0.16, 8, 0xa85c3d, { roughness: 0.88 }), 1.6, 1.035, 1.67);
  for (const [leafX, leafZ, leafY] of [[1.56, 1.66, 1.16], [1.64, 1.68, 1.18], [1.6, 1.62, 1.22]] as const) {
    const leaf = new THREE.Mesh(factory.sphereGeometry(0.07, 6, 4), greenMaterial);
    leaf.scale.set(1.1, 0.8, 0.9);
    leaf.position.set(leafX, leafY, leafZ);
    group.add(leaf);
  }
  for (const [bloomX, bloomZ, tone] of [[1.57, 1.69, 0xe8738e], [1.65, 1.69, 0xf2b34f], [1.61, 1.64, 0xf5e3c0]] as const) {
    place(group, factory.sphere(0.042, 6, 4, tone, { roughness: 0.8 }), bloomX, 1.27, bloomZ);
  }

  // Interior room: warm plaster, panelled dado, floor and timber ceiling.
  place(group, factory.box(3.64, 1.9, 0.06, 0xe8d1a6, {
    roughness: 0.9,
    emissive: 0x6f4728,
    emissiveIntensity: 0.15,
  }), 0, 1.4, 0.6);
  place(group, factory.box(3.64, 0.55, 0.06, 0x7d5a3b, { roughness: 0.9 }), 0, 0.74, 0.64);
  place(group, factory.box(3.64, 0.06, 0.07, 0x5a3f2a, { roughness: 0.9 }), 0, 1.02, 0.64);
  place(group, factory.box(3.64, 0.1, 1.0, 0x87613f, { roughness: 0.9 }), 0, 0.41, 1.05);
  place(group, factory.box(3.64, 0.07, 1.04, 0x3d2f24, { roughness: 0.9 }), 0, 2.36, 1.07);
  for (const beamX of [-0.95, 0, 0.95]) {
    place(group, factory.box(0.09, 0.12, 1.04, 0x33261d, { roughness: 0.9 }), beamX, 2.28, 1.07);
  }

  // Local bakery helpers.
  const addJar = (x: number, baseY: number, z: number, color: number, scale = 1): void => {
    place(group, factory.cylinder(0.06 * scale, 0.066 * scale, 0.16 * scale, 7, color, { roughness: 0.62 }), x, baseY + 0.08 * scale, z);
    place(group, factory.cylinder(0.048 * scale, 0.048 * scale, 0.035 * scale, 7, 0xb48a52, { roughness: 0.5, metalness: 0.25 }), x, baseY + 0.175 * scale, z);
  };
  const addBottle = (x: number, baseY: number, z: number, color: number, scale = 1): void => {
    place(group, factory.cylinder(0.045 * scale, 0.05 * scale, 0.18 * scale, 7, color, { roughness: 0.35 }), x, baseY + 0.09 * scale, z);
    place(group, factory.cylinder(0.022 * scale, 0.028 * scale, 0.09 * scale, 6, color, { roughness: 0.35 }), x, baseY + 0.225 * scale, z);
    place(group, factory.cylinder(0.026 * scale, 0.026 * scale, 0.025 * scale, 6, 0xc9a35a, { roughness: 0.5, metalness: 0.2 }), x, baseY + 0.285 * scale, z);
  };
  const addLoaf = (x: number, baseY: number, z: number, scale = 1, rotation = 0, material: THREE.Material = loafMaterial): void => {
    const loaf = new THREE.Group();
    loaf.position.set(x, baseY, z);
    loaf.rotation.y = rotation;
    group.add(loaf);
    const body = new THREE.Mesh(factory.sphereGeometry(0.11, 7, 5), material);
    body.scale.set(1.58 * scale, 0.82 * scale, 0.98 * scale);
    body.position.y = 0.088 * scale;
    body.castShadow = true;
    loaf.add(body);
    for (const offset of [-0.09, 0, 0.09]) {
      const score = new THREE.Mesh(factory.boxGeometry(0.032 * scale, 0.012, 0.13 * scale), scoreMaterial);
      score.position.set(offset * scale, 0.168 * scale, 0);
      score.castShadow = false;
      loaf.add(score);
    }
  };
  const addBaguette = (
    x: number,
    y: number,
    z: number,
    length: number,
    rotationY = 0,
    elevation = 0,
    material: THREE.Material = loafMaterial,
  ): void => {
    const loaf = new THREE.Group();
    loaf.position.set(x, y, z);
    loaf.rotation.set(elevation, rotationY, 0);
    group.add(loaf);
    const body = new THREE.Mesh(factory.sphereGeometry(0.1, 7, 5), material);
    body.scale.set(0.78, 0.68, length / 0.2);
    body.castShadow = true;
    loaf.add(body);
    for (const offset of [-0.26, 0, 0.26]) {
      const score = new THREE.Mesh(factory.boxGeometry(0.115, 0.012, 0.035), scoreMaterial);
      score.position.set(0, 0.064, offset * length);
      score.castShadow = false;
      loaf.add(score);
    }
  };
  const addPretzel = (x: number, y: number, z: number, scale: number): void => {
    const mesh = new THREE.Mesh(pretzelGeometry, pretzelMaterial);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(scale);
    mesh.castShadow = true;
    group.add(mesh);
  };
  const addCake = (x: number, baseY: number, z: number, scale = 1): void => {
    place(group, factory.cylinder(0.16 * scale, 0.17 * scale, 0.13 * scale, 10, 0xe8c88a, { roughness: 0.82 }), x, baseY + 0.065 * scale, z);
    place(group, factory.cylinder(0.17 * scale, 0.17 * scale, 0.045 * scale, 10, 0xf8ecd6, { roughness: 0.7 }), x, baseY + 0.15 * scale, z);
    for (let index = 0; index < 5; index += 1) {
      const angle = (index / 5) * Math.PI * 2;
      place(group, factory.sphere(0.03 * scale, 5, 3, 0xf8ecd6, { roughness: 0.7 }), x + Math.cos(angle) * 0.13 * scale, baseY + 0.185 * scale, z + Math.sin(angle) * 0.13 * scale);
    }
    place(group, factory.sphere(0.038 * scale, 6, 4, 0xb93a32, { roughness: 0.65 }), x, baseY + 0.215 * scale, z);
  };
  const addPie = (x: number, baseY: number, z: number, scale = 1, filling = 0xb84c36): void => {
    place(group, factory.cylinder(0.18 * scale, 0.16 * scale, 0.06 * scale, 10, 0xd9a55e, { roughness: 0.86 }), x, baseY + 0.03 * scale, z);
    place(group, factory.cylinder(0.15 * scale, 0.15 * scale, 0.035 * scale, 10, filling, { roughness: 0.6 }), x, baseY + 0.07 * scale, z);
    const crust = new THREE.Mesh(factory.torusGeometry(0.15 * scale, 0.026 * scale), basketMaterial);
    crust.rotation.x = Math.PI / 2;
    crust.position.set(x, baseY + 0.088 * scale, z);
    group.add(crust);
    for (const angle of [0.5, -0.5]) {
      place(group, factory.box(0.28 * scale, 0.02 * scale, 0.035 * scale, 0xd9a55e, { roughness: 0.86 }), x, baseY + 0.09 * scale, z).rotation.y = angle;
    }
  };
  const addBreadBasket = (x: number, baseY: number, z: number, scale = 1): void => {
    place(group, factory.cylinder(0.22 * scale, 0.16 * scale, 0.2 * scale, 10, 0xa9773f, { roughness: 0.93 }), x, baseY + 0.1 * scale, z);
    for (const bandY of [0.065, 0.145]) {
      place(group, factory.cylinder(0.21 * scale, 0.19 * scale, 0.025 * scale, 10, 0xc59a63, { roughness: 0.9 }), x, baseY + bandY * scale, z);
    }
    const rim = new THREE.Mesh(factory.torusGeometry(0.215 * scale, 0.026 * scale), basketMaterial);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(x, baseY + 0.2 * scale, z);
    group.add(rim);
    place(group, factory.cylinder(0.175 * scale, 0.15 * scale, 0.035 * scale, 10, 0xf2e3c6, { roughness: 0.95 }), x, baseY + 0.2 * scale, z);
    addBaguette(x - 0.06 * scale, baseY + 0.28 * scale, z - 0.01, 0.52 * scale, 0.22, -1.08);
    addBaguette(x + 0.02 * scale, baseY + 0.31 * scale, z + 0.02, 0.56 * scale, -0.05, -1.16);
    addBaguette(x + 0.09 * scale, baseY + 0.27 * scale, z - 0.02, 0.48 * scale, -0.32, -0.98);
    addLoaf(x - 0.1 * scale, baseY + 0.18 * scale, z + 0.07 * scale, 0.62 * scale, 0.2, loafDark);
    addLoaf(x + 0.11 * scale, baseY + 0.16 * scale, z + 0.06 * scale, 0.56 * scale, -0.35);
  };
  const addSack = (x: number, baseY: number, z: number, scale = 1, lean = 0): void => {
    const body = new THREE.Mesh(factory.sphereGeometry(0.22, 7, 5), sackMaterial);
    body.scale.set(scale, 1.22 * scale, 0.86 * scale);
    body.position.set(x, baseY + 0.27 * scale, z);
    body.rotation.z = lean;
    body.castShadow = true;
    group.add(body);
    const neck = new THREE.Mesh(factory.cylinderGeometry(0.075 * scale, 0.11 * scale, 0.15 * scale, 7), sackMaterial);
    neck.position.set(x - Math.sin(lean) * 0.23 * scale, baseY + 0.53 * scale, z);
    neck.rotation.z = lean;
    neck.castShadow = true;
    group.add(neck);
    const tie = new THREE.Mesh(factory.cylinderGeometry(0.082 * scale, 0.082 * scale, 0.03 * scale, 7), basketMaterial);
    tie.position.set(x - Math.sin(lean) * 0.25 * scale, baseY + 0.56 * scale, z);
    tie.rotation.z = lean;
    group.add(tie);
  };

  // Back-wall bread shelves filled with loaves, jars and bottles.
  for (const uprightX of [-1.55, -0.35]) {
    place(group, factory.box(0.07, 1.86, 0.28, 0x6a4b32, { roughness: 0.92 }), uprightX, 1.42, 0.78);
  }
  for (const shelfY of [1.12, 1.56, 2.0]) {
    place(group, factory.box(1.28, 0.06, 0.28, 0x8a6542, { roughness: 0.9 }), -0.95, shelfY, 0.78);
  }
  addLoaf(-1.44, 1.15, 0.79, 0.62, 0.1);
  addLoaf(-1.2, 1.15, 0.79, 0.58, -0.15);
  addLoaf(-0.96, 1.15, 0.79, 0.5, 0.2, loafDark);
  addJar(-0.72, 1.15, 0.79, 0xd9a441, 0.9);
  addJar(-0.52, 1.15, 0.79, 0x3f8e88, 0.82);
  addLoaf(-1.42, 1.59, 0.79, 0.55, 0);
  addLoaf(-1.18, 1.59, 0.79, 0.5, 0.15, loafDark);
  addJar(-0.92, 1.59, 0.79, 0xe9dfc7, 0.88);
  addJar(-0.68, 1.59, 0.79, 0x3f8e88, 0.9);
  addBottle(-0.48, 1.59, 0.79, 0x8a5a3a);
  addJar(-1.44, 2.03, 0.79, 0xd9a441, 0.82);
  addJar(-1.22, 2.03, 0.79, 0xe9dfc7, 0.76);
  addBottle(-0.98, 2.03, 0.79, 0x5a7f56, 0.9);
  addJar(-0.7, 2.03, 0.79, 0x3f8e88, 0.86);
  place(group, factory.box(0.2, 0.18, 0.2, 0x8d6a45, { roughness: 0.9 }), -0.48, 2.12, 0.79);

  // Bay window risers and the bread display, visible through the glass.
  place(group, factory.box(1.26, 0.06, 0.38, 0xd8c7a2, { roughness: 0.86 }), -1.1, 1.02, 1.68);
  place(group, factory.box(1.1, 0.1, 0.18, 0xc9a578, { roughness: 0.88 }), -1.1, 1.13, 1.59);
  place(group, factory.box(0.92, 0.1, 0.18, 0xc9a578, { roughness: 0.88 }), -1.1, 1.29, 1.48);
  addLoaf(-1.28, 1.05, 1.76, 0.76, 0.1);
  addPie(-1.02, 1.05, 1.74, 0.62, 0xb84c36);
  addLoaf(-0.78, 1.05, 1.76, 0.66, -0.15, loafDark);
  addPretzel(-0.58, 1.16, 1.74, 0.34);
  addLoaf(-1.36, 1.18, 1.6, 0.74, -0.05);
  addLoaf(-1.1, 1.18, 1.6, 0.72, 0.12);
  addLoaf(-0.84, 1.18, 1.6, 0.66, -0.1, loafDark);
  addPretzel(-0.62, 1.29, 1.58, 0.34);
  addLoaf(-1.24, 1.34, 1.5, 0.66, 0.06);
  addLoaf(-0.99, 1.34, 1.5, 0.62, -0.08, loafDark);
  addCake(-0.74, 1.34, 1.5, 0.62);

  // Brick oven with glowing arched mouth, flue pipe and a low oven light.
  place(group, factory.box(1.02, 0.98, 0.55, brick, { roughness: 0.93 }), 1.18, 0.93, 0.84);
  for (const stripeY of [0.62, 0.88, 1.14]) {
    place(group, factory.box(1.03, 0.035, 0.57, 0x7d4637, { roughness: 0.92 }), 1.18, stripeY, 0.84);
  }
  const dome = factory.cylinder(0.5, 0.5, 0.56, 12, brick, { roughness: 0.93 });
  dome.rotation.x = Math.PI / 2;
  dome.position.set(1.18, 1.42, 0.84);
  group.add(dome);
  place(group, factory.box(0.52, 0.46, 0.06, 0x2a1c16, { roughness: 0.9 }), 1.18, 1.05, 1.125);
  const arch = new THREE.Mesh(factory.torusGeometry(0.27, 0.075), factory.standard(0x6b4032, { roughness: 0.88 }));
  arch.position.set(1.18, 1.09, 1.15);
  group.add(arch);
  place(group, factory.box(0.38, 0.26, 0.04, 0xff7b2e, {
    roughness: 0.5,
    emissive: 0xff5e1f,
    emissiveIntensity: 2.2,
  }), 1.18, 1.03, 1.17);
  for (const [emberX, emberY] of [[1.07, 0.98], [1.26, 1.0], [1.16, 0.95]] as const) {
    place(group, factory.sphere(0.035, 5, 3, 0xffc26a, {
      roughness: 0.5,
      emissive: 0xff7b2e,
      emissiveIntensity: 2.4,
    }), emberX, emberY, 1.19);
  }
  place(group, factory.cylinder(0.085, 0.085, 1.02, 8, 0x4c4640, { roughness: 0.6, metalness: 0.25 }), 1.48, 1.94, 0.78);

  // Window shelf with cake and pie, flour sacks, worktable and copper pans.
  place(group, factory.box(0.54, 0.06, 0.24, 0x8a6542, { roughness: 0.9 }), 1.44, 0.97, 1.37);
  for (const bracketX of [1.22, 1.66]) {
    place(group, factory.box(0.05, 0.16, 0.06, 0x6a4b32, { roughness: 0.9 }), bracketX, 0.89, 1.42);
  }
  addCake(1.35, 1.0, 1.37, 0.62);
  addPie(1.54, 1.0, 1.38, 0.6, 0xd9a441);
  addJar(1.25, 1.0, 1.38, 0xd9a441, 0.7);
  addSack(1.6, 0.46, 1.16, 0.74, 0.08);
  addSack(1.45, 0.46, 1.2, 0.6, -0.06);

  place(group, factory.box(0.74, 0.08, 0.42, 0x9a7448, { roughness: 0.9 }), -0.4, 0.98, 1.12);
  for (const legX of [-0.72, -0.08]) {
    for (const legZ of [0.96, 1.28]) {
      place(group, factory.box(0.06, 0.52, 0.06, 0x6a4b32, { roughness: 0.92 }), legX, 0.72, legZ);
    }
  }
  place(group, factory.sphere(0.13, 7, 5, 0xf2deb0, { roughness: 0.9 }), -0.5, 1.08, 1.12);
  const rollingPin = factory.cylinder(0.032, 0.032, 0.4, 7, 0xd8c7a2, { roughness: 0.85 });
  rollingPin.rotation.z = Math.PI / 2;
  rollingPin.position.set(-0.3, 1.06, 1.16);
  rollingPin.rotation.y = 0.25;
  group.add(rollingPin);
  place(group, factory.box(0.24, 0.012, 0.18, 0xf3e8cf, { roughness: 0.95 }), -0.46, 1.03, 1.18).rotation.y = 0.2;
  place(group, factory.cylinder(0.12, 0.15, 0.18, 9, 0xa9773f, { roughness: 0.93 }), -0.17, 1.11, 1.13);
  for (const pan of [[0.08, 1.82, 0.13, 0.68], [0.37, 1.55, 0.1, 0.68]] as const) {
    const [panX, panY, panRadius] = pan;
    const disc = new THREE.Mesh(factory.cylinderGeometry(panRadius, panRadius, 0.035, 12), copperMaterial);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(panX, panY, 0.67);
    disc.castShadow = true;
    group.add(disc);
    place(group, factory.box(0.035, 0.2, 0.035, 0x5a3d27, { roughness: 0.76, metalness: 0.2 }), panX, panY + panRadius + 0.08, 0.68);
  }

  // Warm pendants, oven glow and hanging pretzels.
  addPendantLamp(group, factory, -1.1, 1.18, 2.36, lanternMaterial, 0x7f4b32);
  addPendantLamp(group, factory, 0.52, 1.12, 2.36, lanternMaterial, 0x7f4b32);
  for (const [pretzelX, pretzelY] of [[-0.62, 1.92], [-0.4, 1.86], [-0.18, 1.9]] as const) {
    addPretzel(pretzelX, pretzelY, 1.22, 0.36);
    place(group, factory.cylinder(0.01, 0.01, 0.26, 4, 0xb59a6a, { roughness: 0.92 }), pretzelX, pretzelY + 0.27, 1.22).castShadow = false;
  }
  const glow = new THREE.PointLight(0xffc27a, 3.1, 6.2, 2);
  glow.position.set(-0.1, 2.0, 1.12);
  group.add(glow);
  const ovenGlow = new THREE.PointLight(0xff8a3c, 1.3, 2.8, 2);
  ovenGlow.position.set(1.18, 1.22, 1.16);
  group.add(ovenGlow);

  // Striped rose awning, bracket lanterns and the big Market Bakery board.
  addStripedAwning(group, factory, {
    centerX: -0.46,
    width: 3.08,
    wallZ: 1.58,
    frontZ: 2.36,
    wallY: 2.78,
    drop: 0.46,
    stripes: 6,
    colorA: rose,
    colorB: cream,
    trim: timber,
    metal: brass,
  });
  addWallLantern(group, factory, -1.42, 2.44, 2.24, lanternMaterial);
  addWallLantern(group, factory, 1.18, 2.44, 2.24, lanternMaterial);

  const signX = -0.12;
  addSignBoard(group, factory, bag, createBakerySignArt(anisotropy), {
    width: 2.95,
    x: signX,
    y: 3.14,
    z: 2.14,
    frame: 0x5a3d27,
    trim: brass,
  });
  for (const side of [-1, 1]) {
    place(group, factory.box(0.09, 0.09, 0.42, timberDark, { roughness: 0.9 }), signX + side * 0.92, 2.76, 1.95);
  }
  // Sculpted golden pretzel crowning the sign.
  addPretzel(signX, 3.86, 2.13, 1.15);
  place(group, factory.box(0.32, 0.08, 0.14, timberDark, { roughness: 0.85 }), signX, 3.72, 2.13);
  place(group, factory.sphere(0.06, 6, 4, brass, { roughness: 0.42, metalness: 0.45 }), signX - 0.25, 3.88, 2.13);
  place(group, factory.sphere(0.06, 6, 4, brass, { roughness: 0.42, metalness: 0.45 }), signX + 0.25, 3.88, 2.13);

  // Round pretzel plaque, A-frame chalkboard, flower box and apple crate.
  addHangingSign(group, factory, bag, createBakeryPlaqueArt(anisotropy), {
    x: -2.08,
    wallX: -1.9,
    z: 2.44,
    wallZ: 1.6,
    topY: 2.92,
    width: 0.86,
    bracketY: 3.02,
    metal: iron,
    rope: 0xb59a6a,
  });
  addChalkboardEasel(
    group,
    factory,
    bag,
    createChalkboardArt('bakery-menu', anisotropy),
    -2.62,
    ground(-2.62, 1.68),
    1.68,
    0.3,
  );
  addFlowerBox(group, factory, -1.1, 0.56, 1.94, 1.05);
  const appleBase = ground(-1.94, 1.44);
  addProduceCrate(group, factory, -1.94, appleBase, 1.44, 0.48, 0.32, 0.4, {
    wood: 0x8a6844,
    produce: [0xc94e3e, 0xd9a441, 0x7fa84f],
    rows: 2,
    columns: 2,
    radius: 0.08,
    rotationY: 0.12,
  });

  // Bread basket on a crate and a flour sack at the right corner.
  const basketBase = ground(1.86, 1.42);
  place(group, factory.box(0.46, 0.3, 0.38, 0x8a6844, { roughness: 0.92 }), 1.86, basketBase + 0.15, 1.42);
  place(group, factory.box(0.49, 0.055, 0.035, 0xc69a62, { roughness: 0.88 }), 1.86, basketBase + 0.26, 1.61);
  addBreadBasket(1.86, basketBase + 0.3, 1.42, 0.95);
  addSack(2.06, ground(2.06, 1.06), 1.06, 0.8, -0.14);

  return { group, roofHeight: 4.48, lanternMaterial, smoke };
}

function buildGeneralStore(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const plaster = 0xcbb083;
  const roofColor = 0x5e6b52;

  place(group, factory.box(4.4, 0.32, 3.6, 0x8f887c, { roughness: 0.95 }), 0, 0.16, 0);
  place(group, factory.box(4.0, 2.6, 3.15, plaster, { roughness: 0.93 }), 0, 1.6, 0);
  place(group, factory.box(4.2, 0.28, 3.35, roofColor, { roughness: 0.85 }), 0, 3.0, 0);
  place(group, factory.box(4.3, 0.16, 0.18, 0x44503c, { roughness: 0.8 }), 0, 3.2, 1.62);

  // Deep porch over the shopfront with two timber posts.
  place(group, factory.box(4.3, 0.14, 1.5, 0x6b4a2f, { roughness: 0.9 }), 0, 2.55, 2.05).rotation.x = -0.16;
  for (const side of [-1, 1]) {
    place(group, factory.cylinder(0.1, 0.12, 2.5, 6, 0x6b4a2f, { roughness: 0.9 }), side * 1.75, 1.32, 2.62);
  }

  // Green-and-cream striped awning.
  for (let stripe = 0; stripe < 6; stripe += 1) {
    place(
      group,
      factory.box(0.68, 0.07, 1.15, stripe % 2 === 0 ? 0x4b8c6d : 0xf0e2bf, { roughness: 0.85 }),
      -1.7 + stripe * 0.68,
      2.72,
      2.05,
    ).rotation.x = -0.3;
  }

  place(group, factory.box(1.1, 1.9, 0.14, 0x4d3c2c, { roughness: 0.9 }), 0.55, 1.25, 1.58);
  const glassMaterial = factory.standard(WARM_WINDOW, {
    roughness: 0.35,
    emissive: 0xffb45c,
    emissiveIntensity: 1.15,
  });
  place(group, new THREE.Mesh(factory.boxGeometry(1.5, 1.0, 0.16), glassMaterial), -0.9, 1.8, 1.58);

  const sign = place(group, factory.box(1.6, 0.42, 0.1, 0x5e4a35, { roughness: 0.9 }), -0.15, 2.28, 2.9);
  sign.rotation.z = 0.02;
  place(group, factory.box(1.3, 0.24, 0.12, 0x8fd17a, {
    roughness: 0.6,
    emissive: 0x8fd17a,
    emissiveIntensity: 0.3,
  }), -0.15, 2.28, 2.96);

  // Produce crates and a barrel out on the pavement.
  const crateColors = [0x9fc9cf, 0xa9793f, 0xb08a5c];
  for (let index = 0; index < 3; index += 1) {
    place(group, factory.box(0.66, 0.4, 0.54, crateColors[index]!, { roughness: 0.9 }), -1.85, 0.46 + index * 0.4, 2.35);
  }
  place(group, factory.cylinder(0.32, 0.34, 0.68, 9, 0x7a5433, { roughness: 0.92 }), 1.75, 0.72, 2.3);
  const appleMaterial = factory.standard(0xc75b45, { roughness: 0.8 });
  for (const offset of [-0.18, 0.18]) {
    const apple = new THREE.Mesh(factory.sphereGeometry(0.1, 6, 4), appleMaterial);
    apple.position.set(1.75 + offset, 1.11, 2.3);
    group.add(apple);
  }

  // Tiered produce stand tucked between the porch post and the delivery door.
  const standX = -1;
  const standGround = ground(standX, 2.55);
  place(group, factory.box(1.2, 0.1, 0.72, 0x9a7448, { roughness: 0.9 }), standX, standGround + 0.78, 2.55);
  for (const legX of [-0.46, 0.46]) {
    place(group, factory.box(0.08, 0.76, 0.08, 0x6b4a2f, { roughness: 0.9 }), standX + legX, standGround + 0.38, 2.55);
  }
  for (let tray = 0; tray < 3; tray += 1) {
    const trayX = standX - 0.38 + tray * 0.38;
    place(group, factory.box(0.36, 0.16, 0.62, 0x8a6844, { roughness: 0.9 }), trayX, standGround + 0.9, 2.55);
    const produceMaterial = factory.standard([0xc75b45, 0x7fa84f, 0xb08a5c][tray]!, { roughness: 0.8 });
    for (let piece = 0; piece < 4; piece += 1) {
      const produce = new THREE.Mesh(factory.sphereGeometry(0.085, 6, 4), produceMaterial);
      produce.position.set(trayX - 0.08 + (piece % 2) * 0.16, standGround + 1.06, 2.44 + Math.floor(piece / 2) * 0.2);
      group.add(produce);
    }
  }
  const porchLamp = factory.standard(0xffd9a0, {
    roughness: 0.4,
    emissive: 0xffb45c,
    emissiveIntensity: 1.25,
  });
  place(group, factory.cylinder(0.015, 0.015, 0.34, 4, 0x4a4036, { roughness: 0.8 }), -1.3, 2.42, 2.2);
  place(group, new THREE.Mesh(factory.boxGeometry(0.17, 0.2, 0.17), porchLamp), -1.3, 2.22, 2.2);

  return { group, roofHeight: 3.45, lanternMaterial: null, smoke: [] };
}

function buildPostOffice(factory: PrimitiveFactory, ground: GroundSampler): BuildingVisual {
  const group = new THREE.Group();
  const stone = 0xd9d2c2;

  place(group, factory.box(4.2, 0.4, 3.7, 0x8f887c, { roughness: 0.95 }), 0, 0.2, 0);
  place(group, factory.box(3.7, 3.0, 3.15, stone, { roughness: 0.92 }), 0, 1.9, 0);
  place(group, factory.box(3.95, 0.2, 3.35, 0xb9b1a0, { roughness: 0.9 }), 0, 3.5, 0);

  // Shallow pyramid roof.
  const roof = new THREE.Mesh(factory.coneGeometry(2.85, 1.15, 4), factory.standard(0x54606b, { roughness: 0.82 }));
  roof.rotation.y = Math.PI / 4;
  roof.position.set(0, 4.1, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);
  place(group, factory.cylinder(0.07, 0.07, 0.9, 4, 0x3d4145, { metalness: 0.3, roughness: 0.6 }), 0, 4.9, 0);

  // Three steps up to the portico.
  for (let step = 0; step < 3; step += 1) {
    place(group, factory.box(3.0 - step * 0.3, 0.16, 0.4, 0xb4ada0, { roughness: 0.94 }), 0, 0.08 + step * 0.16, 2.65 - step * 0.3);
  }
  for (const side of [-1, 1]) {
    place(group, factory.cylinder(0.14, 0.16, 2.2, 8, 0xe6dfd0, { roughness: 0.85 }), side * 0.95, 1.68, 2.05);
  }
  place(group, factory.box(2.5, 0.36, 0.36, 0xcfc7b6, { roughness: 0.88 }), 0, 2.95, 2.05);
  place(group, factory.box(1.2, 1.95, 0.16, 0x4d3c2c, { roughness: 0.9 }), 0, 1.33, 1.58);

  // Clock face and hands above the door.
  const faceMaterial = factory.basic(0xf6efdc, { toneMapped: false });
  const face = new THREE.Mesh(factory.circleGeometry(0.55, 22), faceMaterial);
  face.position.set(0, 2.62, 1.6);
  group.add(face);
  const rim = new THREE.Mesh(factory.torusGeometry(0.57, 0.06), factory.standard(0x3d4145, { metalness: 0.3, roughness: 0.6 }));
  rim.position.set(0, 2.62, 1.63);
  group.add(rim);
  const handMaterial = factory.basic(0x2c3436, { toneMapped: false });
  const hourHand = new THREE.Mesh(factory.boxGeometry(0.06, 0.3, 0.03), handMaterial);
  hourHand.position.set(0, 2.74, 1.65);
  group.add(hourHand);
  const minuteHand = new THREE.Mesh(factory.boxGeometry(0.05, 0.42, 0.03), handMaterial);
  minuteHand.position.set(0.06, 2.63, 1.66);
  minuteHand.rotation.z = -0.9;
  group.add(minuteHand);

  // Red pillar box beside the steps.
  place(group, factory.box(0.55, 0.85, 0.5, 0xb33a2c, { roughness: 0.75 }), 1.9, 0.6, 2.2);
  place(group, factory.cylinder(0.28, 0.28, 0.18, 10, 0xa83226, { roughness: 0.7 }), 1.9, 1.1, 2.2);
  place(group, factory.box(0.4, 0.07, 0.02, 0x2c1a16, { roughness: 0.6 }), 1.9, 0.92, 2.46);

  // Flagpole with a small pennant.
  place(group, factory.cylinder(0.05, 0.05, 2.4, 6, 0x4a4036, { roughness: 0.6 }), -2.15, 2.1, 1.6);
  place(group, factory.box(0.7, 0.34, 0.03, 0xe8705f, { roughness: 0.7 }), -1.8, 3.05, 1.6);

  // Mail sacks waiting beside the steps.
  const parcelMaterial = factory.standard(0xd8c7a2, { roughness: 0.95 });
  for (const [x, z, scale] of [[-2.35, 2.35, 1], [-2.75, 2, 0.8]] as const) {
    const sack = new THREE.Mesh(factory.sphereGeometry(0.26, 7, 5), parcelMaterial);
    sack.scale.set(scale, scale * 1.15, scale);
    sack.position.set(x, ground(x, z) + 0.26 * scale * 1.15, z);
    sack.castShadow = true;
    group.add(sack);
  }
  return { group, roofHeight: 4.6, lanternMaterial: null, smoke: [] };
}

function buildStoreKind(
  factory: PrimitiveFactory,
  layout: StoreLayout,
  ground: GroundSampler,
  bag: DisposableBag,
  anisotropy: number,
): BuildingVisual {
  switch (layout.kind) {
    case 'fish-market':
      return buildFishMarketHall(factory, ground, bag, anisotropy);
    case 'chandlery':
      return buildChandlery(factory, ground);
    case 'bakery':
      return buildBakery(factory, ground, bag, anisotropy);
    case 'general-store':
      return buildGeneralStore(factory, ground);
    case 'post-office':
      return buildPostOffice(factory, ground);
    case 'lighthouse': {
      const built = buildLighthouse(factory);
      return {
        group: built.structure,
        roofHeight: 7.05,
        lanternMaterial: built.lanternMaterial,
        smoke: [],
      };
    }
  }
}

/** Small rotation per store kind so the six buildings do not read as clones. */
const STORE_ROTATION: Record<StoreKind, number> = {
  'fish-market': 0.12,
  chandlery: 0.24,
  bakery: -0.14,
  'general-store': 0.08,
  'post-office': -0.05,
  lighthouse: -0.35,
};

export function deliveryDoor(id: string): { x: number; z: number } {
  const layout = STORE_LAYOUTS.find((store) => store.id === id);
  if (!layout) throw new Error(`Unknown delivery door: ${id}`);
  const { x, z } = requireChapterAnchor(id).position;
  const { x: doorX, z: doorZ } = layout.doorOffset;
  const rotation = STORE_ROTATION[layout.kind];
  return {
    x: x + doorX * Math.cos(rotation) + doorZ * Math.sin(rotation),
    z: z - doorX * Math.sin(rotation) + doorZ * Math.cos(rotation),
  };
}

function createStoreMarker(
  factory: PrimitiveFactory,
  bag: DisposableBag,
  layout: StoreLayout,
  index: number,
  glowTexture: THREE.Texture,
  anisotropy: number,
): StoreMarkerInternal {
  const anchor = requireChapterAnchor(layout.id);
  const x = anchor.position.x;
  const z = anchor.position.z;
  const groundY = groundAt(x, z);

  const root = new THREE.Group();
  root.name = `chapter-marker:${layout.id}`;
  root.position.set(x, groundY, z);
  const rotationY = STORE_ROTATION[layout.kind];
  root.rotation.y = rotationY;

  // Local terrain sampler: pavement props follow the real terraced slope
  // instead of hovering at the building's anchor height.
  const ground: GroundSampler = (localX, localZ) => {
    const worldX = x + localX * Math.cos(rotationY) + localZ * Math.sin(rotationY);
    const worldZ = z - localX * Math.sin(rotationY) + localZ * Math.cos(rotationY);
    return groundAt(worldX, worldZ) - groundY;
  };

  const building = buildStoreKind(factory, layout, ground, bag, anisotropy);
  building.group.name = 'permanent-storefront';
  root.add(building.group);

  // Door apron + parcel drop ring, placed on the real ground height at the door.
  const doorX = layout.doorOffset.x;
  const doorZ = layout.doorOffset.z;
  const door = deliveryDoor(layout.id);
  const doorGround = groundAt(door.x, door.z);
  const apron = new THREE.Mesh(
    factory.boxGeometry(1.8, 0.14, 1.3),
    factory.standard(0x234c51, { roughness: 0.95 }),
  );
  apron.position.set(doorX, doorGround - groundY + 0.06, doorZ);
  apron.castShadow = false;
  apron.receiveShadow = true;

  root.add(apron);
  if (layout.id === 'lighthouse') {
    const locker = factory.box(1.12, 1.25, .65, 0x23515a);
    locker.position.set(0, apron.position.y + .6, doorZ - 1);
    const slot = factory.box(.78, .13, .06, 0xf4c36e);
    slot.position.set(0, .25, .34);
    locker.add(slot);
    root.add(locker);
  }
  for (const side of [-1, 1]) {
    const stripe = factory.box(.09, .015, 1.25, 0xffc05c);
    stripe.position.set(doorX + side * .79, apron.position.y + .078, doorZ);
    root.add(stripe);
  }

  const doorGlowMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: layout.accent,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const doorRing = new THREE.Mesh(factory.torusGeometry(0.52, 0.06), doorGlowMaterial);
  doorRing.rotation.x = -Math.PI / 2;
  doorRing.position.set(doorX, apron.position.y + .09, doorZ);
  root.add(doorRing);

  // Floating marker furniture above the roof.
  const beaconBaseY = building.roofHeight + 0.55;
  const beacon = new THREE.Group();
  beacon.position.y = beaconBaseY;
  root.add(beacon);

  const pole = factory.cylinder(0.06, 0.09, 1.45, 6, 0xe8ddc8, {
    roughness: 0.5,
    metalness: 0.2,
  });
  pole.position.y = 0.72;
  beacon.add(pole);

  const accentColor = new THREE.Color(layout.accent);
  const headMaterial = bag.add(
    factory
      .standard(layout.accent, {
        roughness: 0.35,
        metalness: 0.15,
        emissive: layout.accent,
        emissiveIntensity: 1.0,
      })
      .clone(),
  );
  const headGeometry =
    layout.kind === 'lighthouse'
      ? factory.sphereGeometry(0.52, 14, 10)
      : factory.octahedronGeometry(0.56);
  const head = new THREE.Mesh(headGeometry, headMaterial);
  head.position.y = 1.58;
  head.castShadow = true;
  beacon.add(head);

  const ringMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: layout.accent,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const ring = new THREE.Mesh(factory.torusGeometry(0.95, 0.065), ringMaterial);
  ring.position.y = 1.58;
  ring.castShadow = false;
  beacon.add(ring);

  const glowMaterial = bag.add(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: layout.accent,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    }),
  );
  const glow = new THREE.Sprite(glowMaterial);
  glow.position.y = 1.58;
  glow.scale.set(4.0, 4.0, 1);
  beacon.add(glow);

  const label = createLabelTexture(layout.name, layout.accentHex, layout.labelKicker, anisotropy);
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
  const labelHeight = 2.75;
  const labelWidth = labelHeight * label.aspect;
  labelSprite.scale.set(labelWidth, labelHeight, 1);
  labelSprite.position.y = beaconBaseY + 3.6;
  root.add(labelSprite);

  const baseRingMaterial = bag.add(
    new THREE.MeshBasicMaterial({
      color: layout.accent,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  const baseRing = new THREE.Mesh(factory.torusGeometry(2.55, 0.1), baseRingMaterial);
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.y = 0.16;
  baseRing.castShadow = false;
  root.add(baseRing);

  // Generous invisible pick target spanning the building and its label.
  const hitMaterial = bag.add(new THREE.MeshBasicMaterial({ visible: false }));
  const hitHeight = beaconBaseY + 4.6;
  const hitMesh = new THREE.Mesh(factory.cylinderGeometry(2.7, 2.7, hitHeight, 8), hitMaterial);
  hitMesh.position.y = hitHeight / 2;
  hitMesh.castShadow = false;
  hitMesh.receiveShadow = false;
  root.add(hitMesh);

  return {
    storeId: layout.id,
    name: layout.name,
    accentHex: layout.accentHex,
    accent: accentColor,
    state: { selectable: false, selected: false, delivering: false, delivered: false, hovered: false },
    root,
    hitMesh,
    head,
    headMaterial,
    headBaseY: 1.58,
    ring,
    ringBaseY: 1.58,
    glow,
    glowMaterial,
    glowBaseScale: 4.0,
    glowPhase: index * 1.7,
    label: labelSprite,
    labelMaterial,
    labelBaseWidth: labelWidth,
    labelBaseHeight: labelHeight,
    baseRing,
    baseRingMaterial,
    baseRingPhase: index * 1.1,
    lanternMaterial: building.lanternMaterial,
    smoke: building.smoke,
    scale: 1,
    labelOpacity: 1,
  };
}

/** Maps orders onto the six markers; unknown store ids are ignored defensively. */
function applyOrderState(marker: StoreMarkerInternal, snapshot: MarkerSnapshot): void {
  const orders = snapshot.orders ?? [];
  const selectedIds = new Set(snapshot.selected ?? []);
  let waiting = 0;
  let selected = 0;
  let delivered = 0;
  let delivering = false;
  let total = 0;
  for (const order of orders) {
    if (order.stopId !== marker.storeId) continue;
    total += 1;
    if (order.status === 'waiting') waiting += 1;
    if (order.status === 'selected' || selectedIds.has(order.id)) selected += 1;
    if (order.status === 'delivered') delivered += 1;
    if (order.status === 'in-transit' || order.status === 'at-landing') delivering = true;
  }

  marker.state.selectable =
    snapshot.stage !== 'complete' && !delivering && (waiting > 0 || selected > 0);
  marker.state.selected = selected > 0;
  marker.state.delivering = delivering;
  marker.state.delivered = total > 0 && delivered === total;
}

function animateMarker(
  marker: StoreMarkerInternal,
  elapsedSeconds: number,
  deltaSeconds: number,
  showNameplate: boolean,
): void {
  const { state } = marker;
  const active = state.selected || state.delivering;
  const hovered = state.hovered;
  const selectable = state.selectable;
  const quiet = state.delivered && !active;

  const targetScale = active ? 1.13 : hovered ? 1.06 : 1;
  marker.scale = damp(marker.scale, targetScale, 10, deltaSeconds);
  marker.head.scale.setScalar(marker.scale);
  marker.ring.scale.setScalar(marker.scale * (active ? 1.15 : 1));

  const bob = active ? Math.sin(elapsedSeconds * 2.8 + marker.glowPhase) * 0.1 : 0;
  marker.head.position.y = marker.headBaseY + bob;
  marker.ring.position.y = marker.ringBaseY + bob * 0.7;
  marker.glow.position.y = marker.ringBaseY + bob * 0.6;
  marker.ring.rotation.y += deltaSeconds * (active ? 3.2 : hovered ? 1.8 : 0.55);

  const targetEmissive = quiet ? 0.2 : !selectable && !active ? 0.45 : active ? 2.4 : hovered ? 1.7 : 1.1;
  marker.headMaterial.emissiveIntensity = damp(
    marker.headMaterial.emissiveIntensity,
    targetEmissive,
    9,
    deltaSeconds,
  );

  const targetGlow = quiet ? 0.08 : active ? 0.8 : hovered ? 0.55 : selectable ? 0.34 : 0.18;
  marker.glowMaterial.opacity = damp(marker.glowMaterial.opacity, targetGlow, 9, deltaSeconds);
  const pulse = 1 + Math.sin(elapsedSeconds * 2.4 + marker.glowPhase) * (active ? 0.15 : 0.05);
  const glowScale = marker.glowBaseScale * marker.scale * pulse;
  marker.glow.scale.set(glowScale, glowScale, 1);

  const showLabel = showNameplate && (selectable || active || hovered);
  const targetLabelOpacity = showLabel ? 1 : 0;
  marker.label.visible = showNameplate && (showLabel || marker.labelOpacity > 0.02);
  marker.labelOpacity = damp(marker.labelOpacity, targetLabelOpacity, 8, deltaSeconds);
  marker.labelMaterial.opacity = marker.labelOpacity;
  marker.labelMaterial.color.copy(active ? marker.accent : WHITE);
  const hoverBoost = hovered && selectable ? 1.05 : 1;
  marker.label.scale.set(
    marker.labelBaseWidth * hoverBoost,
    marker.labelBaseHeight * hoverBoost,
    1,
  );

  const targetBaseRing = quiet ? 0.05 : active ? 0.85 : hovered ? 0.5 : selectable ? 0.24 : 0.1;
  marker.baseRingMaterial.opacity = damp(
    marker.baseRingMaterial.opacity,
    targetBaseRing,
    8,
    deltaSeconds,
  );
  const basePulse = active ? 1 + Math.sin(elapsedSeconds * 3.4 + marker.baseRingPhase) * 0.05 : 1;
  marker.baseRing.scale.setScalar(basePulse);

  if (marker.lanternMaterial !== null) {
    marker.lanternMaterial.emissiveIntensity = 1.6 + Math.sin(elapsedSeconds * 2.1) * 0.35;
  }

  for (const puff of marker.smoke) {
    const life = ((elapsedSeconds * puff.drift + puff.phase) % 2.4) / 2.4;
    puff.mesh.position.y = puff.baseY + life * 1.9;
    puff.mesh.position.x = 1.05 + Math.sin(life * 6 + puff.phase) * 0.16;
    puff.mesh.position.z = -0.7 + Math.cos(life * 5 + puff.phase) * 0.14;
    const size = 0.5 + life * 1.5;
    puff.mesh.scale.setScalar(size);
    puff.material.opacity = 0.22 * (1 - life) * (1 - life);
  }
}

export function buildChapterMarkers(
  scene: THREE.Scene,
  bag: DisposableBag,
  factory: PrimitiveFactory,
  anisotropy: number,
  stops?: ReadonlySet<string>,
): ChapterMarkerLayer {
  const glowTexture = bag.add(createGlowTexture());
  const markers: StoreMarkerInternal[] = [];
  const markerByObject = new Map<THREE.Object3D, StoreMarkerInternal>();

  for (let index = 0; index < STORE_LAYOUTS.length; index += 1) {
    const layout = STORE_LAYOUTS[index];
    if (stops && !stops.has(layout.id)) continue;
    const marker = createStoreMarker(factory, bag, layout, index, glowTexture, anisotropy);
    for (const puff of marker.smoke) bag.add(puff.material);
    markers.push(marker);
    scene.add(marker.root);
    markerByObject.set(marker.label, marker);
    markerByObject.set(marker.hitMesh, marker);
  }

  const hitTargets: THREE.Object3D[] = [];
  for (const marker of markers) {
    hitTargets.push(marker.label, marker.hitMesh);
  }

  return {
    markers,
    hitTargets,

    update(snapshot: MarkerSnapshot, elapsedSeconds: number, deltaSeconds: number): void {
      for (const marker of markers) {
        applyOrderState(marker, snapshot);
        animateMarker(marker, elapsedSeconds, deltaSeconds, !stops);
      }
    },

    setHovered(marker: ChapterMarker | null): void {
      for (const internal of markers) {
        internal.state.hovered = marker !== null && internal === marker;
      }
    },

    markerForObject(object: THREE.Object3D): ChapterMarker | null {
      return markerByObject.get(object) ?? null;
    },
  };
}
