/**
 * Walk-in interiors for the two delivery stops that hand parcels across a
 * counter: the Quay Post Office and the Market Bakery.
 *
 * `buildInterior` appends one self-contained room to the scene at
 * (0, 0.2, -112) and returns the visibility switch. The host owns teleporting,
 * the walking simulation, terrain and HUD; this module only owns geometry.
 *
 * Room contract (all coordinates are local to the returned root):
 *   - floor top: y = 0 (world y = 0.2)
 *   - walls: x = +-5, z = +-4
 *   - camera eye: world y = 1.9 (local y = 1.7)
 *   - walkable rectangle: x = +-4, z = -1.5 .. 3.5
 *   - spawn: (0, 2.7), facing -Z
 *   - delivery counter: centred on (0, -2.4)
 *   - exit: south wall, (0, 4)
 *
 * Each stop has its own complete dressing set (`interior:post-office` and
 * `interior:bakery`). The shared shell, lamps, door, floor and counter base
 * live under `interior:shell`; switching the returned updater swaps the theme
 * sets and hides the whole room through `root.visible` when no stop matches.
 */

import * as THREE from 'three';
import type { MeshFlags, PrimitiveFactory, StandardMaterialOptions } from './primitives';
import { batchScenery } from './static-batches';
import type { DisposableBag } from './utils';

export const INTERIOR_CENTER = { x: 0, y: 0.2, z: -112 } as const;
export const INTERIOR_FLOOR_Y = 0.2;
export const INTERIOR_EYE_Y = 1.9;
export const INTERIOR_WALL_BOUNDS = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } as const;
export const INTERIOR_WALKABLE = { minX: -4, maxX: 4, minZ: -1.5, maxZ: 3.5 } as const;
export const INTERIOR_SPAWN = { x: 0, z: 2.7, yaw: 0 } as const;
export const INTERIOR_EXIT = { x: 0, z: 4 } as const;
export const INTERIOR_COUNTER = { x: 0, z: -2.4 } as const;
export const INTERIOR_STOPS = ['post-office', 'bakery'] as const;
export type InteriorStop = (typeof INTERIOR_STOPS)[number];

/** Handy bundle for the teleport / walking layer. */
export const INTERIOR = {
  center: INTERIOR_CENTER,
  floorY: INTERIOR_FLOOR_Y,
  eyeY: INTERIOR_EYE_Y,
  walls: INTERIOR_WALL_BOUNDS,
  walkable: INTERIOR_WALKABLE,
  spawn: INTERIOR_SPAWN,
  exit: INTERIOR_EXIT,
  counter: INTERIOR_COUNTER,
  stops: INTERIOR_STOPS,
} as const;

type MeshOptions = StandardMaterialOptions & MeshFlags;

const EYE_LOCAL_Y = INTERIOR_EYE_Y - INTERIOR_FLOOR_Y;
const WALL_H = 3.6;
const SIDE_SHELF_TOPS = [1.28, 1.73, 2.16] as const;
const SIDE_SHELF_BASE_TOP = 0.9;
const COUNTER_TOP = 1.045;
const BRASS = 0xc8a25e;

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------

function addGroup(
  parent: THREE.Object3D,
  name: string,
  x = 0,
  y = 0,
  z = 0,
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

function addBox(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  width: number,
  height: number,
  depth: number,
  color: number,
  x: number,
  y: number,
  z: number,
  options: MeshOptions = {},
): THREE.Mesh {
  const mesh = factory.box(width, height, depth, color, options);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addCyl(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments: number,
  color: number,
  x: number,
  y: number,
  z: number,
  options: MeshOptions = {},
): THREE.Mesh {
  const mesh = factory.cylinder(radiusTop, radiusBottom, height, segments, color, options);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addSphere(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  radius: number,
  widthSegments: number,
  heightSegments: number,
  color: number,
  x: number,
  y: number,
  z: number,
  options: MeshOptions = {},
): THREE.Mesh {
  const mesh = factory.sphere(radius, widthSegments, heightSegments, color, options);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addCone(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  radius: number,
  height: number,
  segments: number,
  color: number,
  x: number,
  y: number,
  z: number,
  options: MeshOptions = {},
): THREE.Mesh {
  const mesh = factory.cone(radius, height, segments, color, options);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addRing(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  radius: number,
  tube: number,
  color: number,
  x: number,
  y: number,
  z: number,
  options: MeshOptions = {},
): THREE.Mesh {
  const mesh = factory.mesh(factory.torusGeometry(radius, tube), factory.standard(color, options), options);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Hand-painted canvas textures (guarded so headless tests never need a DOM)
// ---------------------------------------------------------------------------

type Painter = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';
const CHALK = '"Segoe Print", "Bradley Hand", "Comic Sans MS", Georgia, cursive';

function canvasTexture(width: number, height: number, paint: Painter): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    paint(ctx, width, height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  } catch {
    return null;
  }
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  weight: number | string,
  family: string,
  minimum = 16,
): number {
  let size = startSize;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > minimum && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

/** Centred letter-spaced text; works in every browser without `letterSpacing`. */
function drawTracked(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  tracking: number,
): void {
  const chars = [...text];
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total =
    widths.reduce((sum, width) => sum + width, 0) +
    tracking * Math.max(0, chars.length - 1);
  let x = centerX - total / 2;
  const previous = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let index = 0; index < chars.length; index += 1) {
    ctx.fillText(chars[index]!, x, y);
    x += widths[index]! + tracking;
  }
  ctx.textAlign = previous;
}

function drawDiamond(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = color;
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.restore();
}

function drawWheat(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  height: number,
  color: string,
  mirror = 1,
): void {
  ctx.save();
  ctx.translate(x, baseY);
  ctx.scale(mirror, 1);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, height * 0.035);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(height * 0.1, -height * 0.55, height * 0.04, -height);
  ctx.stroke();
  for (let index = 0; index < 6; index += 1) {
    const t = 0.42 + index * 0.095;
    const stemX = Math.sin(t * 2.2) * height * 0.055;
    const stemY = -height * t;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(stemX + side * height * 0.04, stemY);
      ctx.rotate(side * 0.62);
      ctx.beginPath();
      ctx.ellipse(0, 0, height * 0.075, height * 0.026, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

function paintPostSign(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#f2e4c4';
  ctx.fillRect(0, 0, width, height);
  for (let index = 0; index < 90; index += 1) {
    ctx.fillStyle = `rgba(115, 85, 45, ${0.012 + ((index * 17) % 9) * 0.0022})`;
    ctx.fillRect((index * 97) % width, (index * 53) % height, 34 + ((index * 29) % 110), 1.4);
  }
  ctx.strokeStyle = '#294b41';
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, width - 16, height - 16);
  ctx.strokeStyle = '#c59d59';
  ctx.lineWidth = 2;
  ctx.strokeRect(17, 17, width - 34, height - 34);

  // Post roundel on the left: envelope on deep green.
  ctx.save();
  ctx.translate(84, height / 2);
  ctx.fillStyle = '#2c5045';
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d5b571';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 29, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#f2e4c4';
  ctx.fillRect(-18, -12, 36, 24);
  ctx.strokeStyle = '#2c5045';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-18, -12);
  ctx.lineTo(0, 2);
  ctx.lineTo(18, -12);
  ctx.stroke();
  ctx.restore();

  // Date roundel on the right.
  ctx.save();
  ctx.translate(width - 84, height / 2);
  ctx.strokeStyle = '#a54132';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 32, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#a54132';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 14px ${SANS}`;
  ctx.fillText('QUAY', 0, -9);
  ctx.fillText('POST', 0, 9);
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#24453d';
  fitFont(ctx, 'POST OFFICE', width - 350, 88, 800, SERIF);
  ctx.fillText('POST OFFICE', width / 2, height * 0.43);

  ctx.font = `700 20px ${SANS}`;
  ctx.fillStyle = '#a54132';
  drawTracked(ctx, 'PARCELS  ·  LETTERS  ·  TELEGRAMS', width / 2, height * 0.755, 4.2);
  drawDiamond(ctx, 168, height * 0.755, 8, '#c59d59');
  drawDiamond(ctx, width - 168, height * 0.755, 8, '#c59d59');
}

function paintBakerySign(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#f9edd5');
  gradient.addColorStop(0.55, '#f6e7ca');
  gradient.addColorStop(1, '#eedcba');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  for (let index = 0; index < 80; index += 1) {
    ctx.fillStyle = `rgba(115, 82, 45, ${0.012 + ((index * 13) % 8) * 0.002})`;
    ctx.fillRect((index * 89) % width, (index * 47) % height, 40 + ((index * 31) % 100), 1.4);
  }
  ctx.strokeStyle = '#b6655c';
  ctx.lineWidth = 7;
  ctx.strokeRect(8, 8, width - 16, height - 16);
  ctx.strokeStyle = '#cba45f';
  ctx.lineWidth = 2;
  ctx.strokeRect(17, 17, width - 34, height - 34);

  drawWheat(ctx, 82, height - 28, height - 58, '#c5964f', 1);
  drawWheat(ctx, width - 82, height - 28, height - 58, '#c5964f', -1);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#573728';
  fitFont(ctx, 'BAKERY', width - 360, 94, 800, SERIF);
  ctx.fillText('BAKERY', width / 2, height * 0.42);

  ctx.font = `700 21px ${SANS}`;
  ctx.fillStyle = '#b06058';
  drawTracked(ctx, 'FRESH BREAD  ·  CAKES  ·  PASTRIES', width / 2, height * 0.755, 3.6);
  drawDiamond(ctx, 206, height * 0.755, 8, '#cba45f');
  drawDiamond(ctx, width - 206, height * 0.755, 8, '#cba45f');
}

function paintBakeryDaily(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#f8ecd5';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#b7675e';
  ctx.lineWidth = 6;
  ctx.strokeRect(7, 7, width - 14, height - 14);
  ctx.strokeStyle = '#cba45f';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, width - 28, height - 28);
  drawWheat(ctx, 54, height - 22, height - 42, '#c5964f', 1);
  drawWheat(ctx, width - 54, height - 22, height - 42, '#c5964f', -1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#593a2b';
  fitFont(ctx, 'FRESH BREAD DAILY', width - 160, 50, 800, SERIF);
  ctx.fillText('FRESH BREAD DAILY', width / 2, height * 0.43);
  ctx.font = `600 17px ${SANS}`;
  ctx.fillStyle = '#b06058';
  drawTracked(ctx, 'BAKED IN OUR OVEN EACH MORNING', width / 2, height * 0.74, 2.6);
}

function paintRateBoard(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#f4e8cd';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#33554b';
  ctx.lineWidth = 7;
  ctx.strokeRect(9, 9, width - 18, height - 18);
  ctx.strokeStyle = '#c59d59';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, width - 36, height - 36);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#274940';
  ctx.font = `800 40px ${SERIF}`;
  ctx.fillText('POSTAL RATES', width / 2, 62);
  ctx.fillStyle = '#c59d59';
  ctx.fillRect(104, 90, width - 208, 2);
  drawDiamond(ctx, width / 2, 91, 10, '#a54132');

  // Small red stamp in the corner.
  ctx.save();
  ctx.translate(width - 62, 58);
  ctx.rotate(-0.08);
  ctx.fillStyle = '#b34a3a';
  ctx.fillRect(-20, -25, 40, 50);
  ctx.fillStyle = '#f4e8cd';
  ctx.fillRect(-14, -19, 28, 38);
  ctx.fillStyle = '#b34a3a';
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const rows: readonly (readonly [string, string])[] = [
    ['LETTERS', '2d'],
    ['POSTCARDS', '1d'],
    ['PARCELS', '6d'],
    ['TELEGRAMS', '1s'],
    ['REGISTERED', '8d'],
  ];
  ctx.font = `700 25px ${SERIF}`;
  rows.forEach(([label, price], index) => {
    const y = 136 + index * 46;
    const labelWidth = ctx.measureText(label).width;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#2b4b42';
    ctx.fillText(label, 54, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#a54132';
    ctx.fillText(price, width - 54, y);
    const priceWidth = ctx.measureText(price).width;
    ctx.save();
    ctx.strokeStyle = 'rgba(51, 85, 75, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([2, 8]);
    ctx.beginPath();
    ctx.moveTo(54 + labelWidth + 14, y + 3);
    ctx.lineTo(width - 54 - priceWidth - 14, y + 3);
    ctx.stroke();
    ctx.restore();
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = '#a54132';
  ctx.font = `600 17px ${SANS}`;
  drawTracked(ctx, 'INQUIRE WITHIN', width / 2, height - 34, 3.2);
}

function paintBakeryMenu(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#263d35');
  gradient.addColorStop(0.55, '#21362f');
  gradient.addColorStop(1, '#2a4239');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  // Chalk dust and wiping streaks.
  for (let index = 0; index < 34; index += 1) {
    const x = (index * 113 + 31) % width;
    const y = (index * 67 + 23) % height;
    ctx.fillStyle = `rgba(241, 232, 206, ${0.014 + ((index * 7) % 5) * 0.006})`;
    ctx.fillRect(x, y, 30 + ((index * 43) % 90), 5 + ((index * 13) % 11));
  }
  ctx.strokeStyle = 'rgba(239, 228, 199, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, width - 32, height - 32);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f3e8cd';
  ctx.font = `700 39px ${CHALK}`;
  ctx.fillText("TODAY'S BAKE", width / 2, 60);
  ctx.strokeStyle = 'rgba(211, 178, 110, 0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 104, 86);
  ctx.quadraticCurveTo(width / 2, 95, width / 2 + 104, 86);
  ctx.stroke();

  drawWheat(ctx, 46, 108, 52, 'rgba(224, 203, 150, 0.68)', 1);
  drawWheat(ctx, width - 46, 108, 52, 'rgba(224, 203, 150, 0.68)', -1);

  const rows: readonly (readonly [string, string])[] = [
    ['SOURDOUGH', '4d'],
    ['BUTTER CROISSANT', '2d'],
    ['CINNAMON BUN', '2d'],
    ['SEEDED RYE', '3d'],
    ['SPONGE CAKE', '5d'],
    ['HONEY TART', '3d'],
  ];
  ctx.font = `600 24px ${CHALK}`;
  rows.forEach(([label, price], index) => {
    const y = 142 + index * 40;
    const labelWidth = ctx.measureText(label).width;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f1e5c8';
    ctx.fillText(label, 58, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e5be7a';
    ctx.fillText(price, width - 58, y);
    const priceWidth = ctx.measureText(price).width;
    ctx.save();
    ctx.strokeStyle = 'rgba(238, 226, 198, 0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 8]);
    ctx.beginPath();
    ctx.moveTo(58 + labelWidth + 12, y + 3);
    ctx.lineTo(width - 58 - priceWidth - 12, y + 3);
    ctx.stroke();
    ctx.restore();
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(239, 226, 196, 0.72)';
  ctx.font = `italic 600 18px ${SERIF}`;
  drawTracked(ctx, 'fresh from the oven', width / 2, height - 34, 1.8);
}

function paintPostCounter(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#f3e6c8';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#2c4e44';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, width - 12, height - 12);
  ctx.strokeStyle = '#c59d59';
  ctx.lineWidth = 2;
  ctx.strokeRect(13, 13, width - 26, height - 26);
  ctx.save();
  ctx.translate(58, height / 2);
  ctx.fillStyle = '#2c4e44';
  ctx.beginPath();
  ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f3e6c8';
  ctx.fillRect(-14, -9, 28, 18);
  ctx.strokeStyle = '#f3e6c8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-14, -9);
  ctx.lineTo(0, 2);
  ctx.lineTo(14, -9);
  ctx.stroke();
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#26473e';
  fitFont(ctx, 'PARCELS & POST', width - 240, 52, 800, SERIF);
  ctx.fillText('PARCELS & POST', width / 2 + 20, 52);
  ctx.font = `700 16px ${SANS}`;
  ctx.fillStyle = '#a54132';
  drawTracked(ctx, 'HANDLE WITH CARE  ·  QUAY POST', width / 2 + 20, 96, 2.8);
  drawDiamond(ctx, width - 48, height / 2, 10, '#c59d59');
}

function paintBakeryCounter(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#f8ecd5';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#b7675e';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, width - 12, height - 12);
  ctx.strokeStyle = '#cba45f';
  ctx.lineWidth = 2;
  ctx.strokeRect(13, 13, width - 26, height - 26);
  drawWheat(ctx, 50, height - 20, height - 40, '#c5964f', 1);
  drawWheat(ctx, width - 50, height - 20, height - 40, '#c5964f', -1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#593a2b';
  fitFont(ctx, 'ORDER HERE', width - 180, 54, 800, SERIF);
  ctx.fillText('ORDER HERE', width / 2, 58);
  ctx.font = `700 17px ${SANS}`;
  ctx.fillStyle = '#b06058';
  drawTracked(ctx, 'FRESH BREAD & PASTRIES', width / 2, 106, 3);
}

function paintOpenSign(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#f3e6c9';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#2c4e44';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, width - 16, height - 16);
  ctx.strokeStyle = '#c59d59';
  ctx.lineWidth = 2;
  ctx.strokeRect(17, 17, width - 34, height - 34);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#284a40';
  fitFont(ctx, 'OPEN', width - 140, 102, 800, SERIF);
  ctx.fillText('OPEN', width / 2, height * 0.44);
  ctx.font = `700 18px ${SANS}`;
  ctx.fillStyle = '#a54132';
  drawTracked(ctx, 'PLEASE COME IN', width / 2, height * 0.78, 3.4);
  drawDiamond(ctx, 52, height / 2, 9, '#c59d59');
  drawDiamond(ctx, width - 52, height / 2, 9, '#c59d59');
}

function paintExitSign(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#23443a';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#f0e2c2';
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, width - 12, height - 12);
  ctx.strokeStyle = '#c8a25e';
  ctx.lineWidth = 2;
  ctx.strokeRect(13, 13, width - 26, height - 26);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5e9cf';
  ctx.font = `800 78px ${SERIF}`;
  drawTracked(ctx, 'EXIT', width / 2, height * 0.45, 8);
  ctx.fillStyle = '#d6b370';
  ctx.font = `700 16px ${SANS}`;
  drawTracked(ctx, 'WAY OUT', width / 2, height * 0.79, 4.2);
}

function paintWindow(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#1c364a');
  sky.addColorStop(0.42, '#3f5968');
  sky.addColorStop(0.7, '#b07e68');
  sky.addColorStop(0.88, '#e8ac6d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Stars over the rooftops.
  for (let index = 0; index < 42; index += 1) {
    const x = (index * 137 + 29) % width;
    const y = 12 + ((index * 79 + 17) % 190);
    ctx.fillStyle = `rgba(255, 238, 202, ${0.3 + ((index * 11) % 7) * 0.08})`;
    ctx.fillRect(x, y, index % 5 === 0 ? 2.4 : 1.5, index % 5 === 0 ? 2.4 : 1.5);
  }

  // Warm street lamp halo behind the rooftops.
  const halo = ctx.createRadialGradient(470, 205, 4, 470, 205, 130);
  halo.addColorStop(0, 'rgba(255, 214, 138, 0.95)');
  halo.addColorStop(0.25, 'rgba(255, 184, 100, 0.42)');
  halo.addColorStop(1, 'rgba(255, 170, 90, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(300, 50, 340, 320);

  // Distant roofline.
  ctx.fillStyle = '#22373d';
  ctx.beginPath();
  ctx.moveTo(0, 336);
  ctx.lineTo(0, 256);
  ctx.lineTo(74, 256);
  ctx.lineTo(74, 226);
  ctx.lineTo(146, 192);
  ctx.lineTo(218, 226);
  ctx.lineTo(218, 264);
  ctx.lineTo(286, 264);
  ctx.lineTo(286, 236);
  ctx.lineTo(340, 206);
  ctx.lineTo(394, 238);
  ctx.lineTo(394, 250);
  ctx.lineTo(430, 250);
  ctx.lineTo(430, 228);
  ctx.lineTo(500, 228);
  ctx.lineTo(500, 210);
  ctx.lineTo(562, 178);
  ctx.lineTo(624, 210);
  ctx.lineTo(640, 210);
  ctx.lineTo(640, 336);
  ctx.closePath();
  ctx.fill();

  // Nearer shopfronts with lit windows.
  ctx.fillStyle = '#172a2f';
  ctx.beginPath();
  ctx.moveTo(0, 372);
  ctx.lineTo(0, 286);
  ctx.lineTo(92, 286);
  ctx.lineTo(92, 262);
  ctx.lineTo(170, 262);
  ctx.lineTo(170, 286);
  ctx.lineTo(268, 286);
  ctx.lineTo(268, 308);
  ctx.lineTo(356, 308);
  ctx.lineTo(356, 280);
  ctx.lineTo(448, 280);
  ctx.lineTo(448, 300);
  ctx.lineTo(548, 300);
  ctx.lineTo(548, 272);
  ctx.lineTo(640, 272);
  ctx.lineTo(640, 372);
  ctx.closePath();
  ctx.fill();

  const lit: readonly (readonly [number, number, number, number, string])[] = [
    [30, 306, 42, 36, '#ffd27d'],
    [112, 302, 34, 30, '#ffc56a'],
    [192, 304, 44, 34, '#ffd98c'],
    [286, 324, 34, 30, '#f7b85c'],
    [378, 302, 42, 36, '#ffd27d'],
    [474, 320, 38, 32, '#ffcd76'],
    [570, 294, 40, 36, '#ffd98c'],
  ];
  for (const [x, y, w, h, color] of lit) {
    const glow = ctx.createRadialGradient(x + w / 2, y + h / 2, 2, x + w / 2, y + h / 2, w * 1.3);
    glow.addColorStop(0, 'rgba(255, 212, 136, 0.55)');
    glow.addColorStop(1, 'rgba(255, 200, 120, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 30, y - 30, w + 60, h + 60);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(84, 48, 27, 0.55)';
    ctx.fillRect(x + w / 2 - 1.5, y, 3, h);
    ctx.fillRect(x, y + h / 2 - 1.5, w, 3);
  }

  // Street, cobbles and the lamp post.
  const street = ctx.createLinearGradient(0, 348, 0, height);
  street.addColorStop(0, '#4c4038');
  street.addColorStop(1, '#2d2925');
  ctx.fillStyle = street;
  ctx.fillRect(0, 348, width, height - 348);
  ctx.strokeStyle = 'rgba(255, 206, 136, 0.16)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 9; col += 1) {
      const x = col * 78 + (row % 2) * 34 - 20;
      const y = 364 + row * 24;
      ctx.beginPath();
      ctx.ellipse(x, y, 30, 8, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Lamp post on the right, with a warm halo.
  ctx.strokeStyle = '#122226';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(470, 380);
  ctx.lineTo(470, 194);
  ctx.stroke();
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(470, 200);
  ctx.lineTo(496, 188);
  ctx.stroke();
  ctx.fillStyle = '#122226';
  ctx.beginPath();
  ctx.ellipse(470, 384, 24, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd887';
  ctx.beginPath();
  ctx.ellipse(499, 189, 12, 15, 0, 0, Math.PI * 2);
  ctx.fill();
  const lampGlow = ctx.createRadialGradient(499, 189, 2, 499, 189, 64);
  lampGlow.addColorStop(0, 'rgba(255, 231, 174, 0.95)');
  lampGlow.addColorStop(0.3, 'rgba(255, 203, 122, 0.45)');
  lampGlow.addColorStop(1, 'rgba(255, 190, 100, 0)');
  ctx.fillStyle = lampGlow;
  ctx.fillRect(430, 120, 140, 140);

  // Soft falling flecks.
  for (let index = 0; index < 30; index += 1) {
    const x = (index * 97 + 41) % width;
    const y = 30 + ((index * 61 + 13) % 320);
    ctx.fillStyle = `rgba(255, 244, 222, ${0.16 + ((index * 3) % 5) * 0.05})`;
    ctx.beginPath();
    ctx.arc(x, y, 1.6 + (index % 3) * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintDoorGlass(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const base = ctx.createRadialGradient(width * 0.5, height * 0.52, 16, width * 0.5, height * 0.52, width * 0.72);
  base.addColorStop(0, '#ffe7b5');
  base.addColorStop(0.45, '#f2c581');
  base.addColorStop(1, '#b88657');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  const sheen = ctx.createLinearGradient(0, 0, width, height);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  sheen.addColorStop(0.36, 'rgba(255, 255, 255, 0)');
  sheen.addColorStop(0.68, 'rgba(255, 246, 222, 0.18)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, width, height);

  // Reeded glass grooves.
  for (let index = 0; index < 12; index += 1) {
    const x = ((index + 0.5) * width) / 12;
    ctx.fillStyle = 'rgba(98, 64, 34, 0.15)';
    ctx.fillRect(x - 1.6, 0, 3.2, height);
    ctx.fillStyle = 'rgba(255, 250, 232, 0.22)';
    ctx.fillRect(x + 1.6, 0, 2, height);
  }

  // Faint diamond leading.
  ctx.strokeStyle = 'rgba(255, 245, 222, 0.32)';
  ctx.lineWidth = 3;
  for (let index = -1; index < 4; index += 1) {
    ctx.beginPath();
    ctx.moveTo((index * width) / 3, 0);
    ctx.lineTo((index * width) / 3 + height, height);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(width - (index * width) / 3, 0);
    ctx.lineTo(width - (index * width) / 3 - height, height);
    ctx.stroke();
  }

  const bloom = ctx.createRadialGradient(width * 0.5, height * 0.55, 4, width * 0.5, height * 0.55, width * 0.4);
  bloom.addColorStop(0, 'rgba(255, 246, 216, 0.82)');
  bloom.addColorStop(1, 'rgba(255, 228, 170, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(80, 50, 25, 0.36)';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, width - 10, height - 10);
}

// ---------------------------------------------------------------------------
// Signage, glazing, clocks and lamps
// ---------------------------------------------------------------------------

interface SignSpec {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly rotationY?: number;
  readonly board: number;
  readonly frame?: number;
  readonly fallback?: number;
  readonly fallbackInk?: number;
  readonly depth?: number;
  readonly marginX?: number;
  readonly marginY?: number;
  readonly frameWidth?: number;
}

function addSign(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  texture: THREE.CanvasTexture | null,
  spec: SignSpec,
): THREE.Group {
  const group = addGroup(parent, spec.name, spec.x, spec.y, spec.z);
  group.rotation.y = spec.rotationY ?? 0;
  const depth = spec.depth ?? 0.08;
  const marginX = spec.marginX ?? 0.12;
  const marginY = spec.marginY ?? 0.1;
  const frameWidth = spec.frameWidth ?? 0.06;
  const frame = spec.frame ?? BRASS;
  const boardWidth = spec.width + marginX * 2;
  const boardHeight = spec.height + marginY * 2;

  addBox(group, factory, boardWidth, boardHeight, depth, spec.board, 0, 0, -depth * 0.5 - 0.015, {
    roughness: 0.72,
  });
  addBox(group, factory, spec.width + 0.04, spec.height + 0.04, 0.02, frame, 0, 0, -0.005, {
    roughness: 0.58,
    metalness: 0.2,
    castShadow: false,
  });

  if (texture) {
    const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
    const face = factory.plane(spec.width, spec.height, material, {
      castShadow: false,
      receiveShadow: false,
    });
    face.position.set(0, 0, 0.012);
    group.add(face);
  } else {
    const panelColor = spec.fallback ?? spec.board;
    const ink = spec.fallbackInk ?? 0xf1dfb8;
    addBox(group, factory, spec.width, spec.height, 0.02, panelColor, 0, 0, 0.008, {
      roughness: 0.82,
      castShadow: false,
    });
    addBox(group, factory, spec.width * 0.58, spec.height * 0.18, 0.015, ink, 0, spec.height * 0.13, 0.024, {
      roughness: 0.8,
      castShadow: false,
    });
    addBox(group, factory, spec.width * 0.36, spec.height * 0.1, 0.015, ink, 0, -spec.height * 0.15, 0.024, {
      roughness: 0.8,
      castShadow: false,
    });
    for (const side of [-1, 1]) {
      const ornament = addBox(
        group,
        factory,
        0.08,
        0.08,
        0.02,
        frame,
        side * (spec.width / 2 - 0.1),
        0,
        0.03,
        { roughness: 0.55, metalness: 0.25, castShadow: false },
      );
      ornament.rotation.z = Math.PI / 4;
    }
  }

  for (const side of [-1, 1]) {
    addBox(
      group,
      factory,
      boardWidth + 0.04,
      frameWidth,
      depth + 0.04,
      frame,
      0,
      side * (boardHeight / 2 + 0.015),
      -0.01,
      { roughness: 0.58, metalness: 0.2 },
    );
    addBox(
      group,
      factory,
      frameWidth,
      boardHeight + 0.04,
      depth + 0.04,
      frame,
      side * (boardWidth / 2 + 0.015),
      0,
      -0.01,
      { roughness: 0.58, metalness: 0.2 },
    );
  }
  return group;
}

function buildWindow(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  side: 'left' | 'right',
  glassMaterial: THREE.Material,
): void {
  const group = addGroup(parent, `interior:window-${side}`, x, 0, 4);
  group.userData = { window: true, localX: x };
  const glass = factory.plane(2.2, 1.46, glassMaterial, { castShadow: false, receiveShadow: false });
  glass.name = 'interior:window-glass';
  glass.rotation.y = Math.PI;
  glass.position.set(0, 1.97, -0.03);
  group.add(glass);

  const frame = 0x5a3f2c;
  const cream = 0xe9d8b7;
  // Deep casing.
  for (const sx of [-1, 1]) {
    addBox(group, factory, 0.14, 1.64, 0.16, frame, sx * 1.17, 1.97, -0.075, { roughness: 0.82 });
    addBox(group, factory, 0.035, 1.38, 0.055, cream, sx * 1.045, 1.97, -0.1, { roughness: 0.7, castShadow: false });
  }
  addBox(group, factory, 2.48, 0.14, 0.16, frame, 0, 2.79, -0.075, { roughness: 0.82 });
  addBox(group, factory, 2.56, 0.11, 0.24, frame, 0, 1.14, -0.11, { roughness: 0.8 });
  addBox(group, factory, 0.035, 0.035, 0.045, cream, 0, 1.25, -0.105, { roughness: 0.7, castShadow: false });
  addBox(group, factory, 2.12, 0.035, 0.045, cream, 0, 1.25, -0.105, { roughness: 0.7, castShadow: false });
  addBox(group, factory, 2.12, 0.035, 0.045, cream, 0, 2.69, -0.105, { roughness: 0.7, castShadow: false });
  // Mullions.
  addBox(group, factory, 0.06, 1.48, 0.075, frame, 0, 1.97, -0.095, { roughness: 0.82 });
  addBox(group, factory, 2.2, 0.06, 0.075, frame, 0, 1.97, -0.095, { roughness: 0.82 });
  // Small sill brackets.
  for (const sx of [-1, 1]) {
    addBox(group, factory, 0.1, 0.18, 0.08, frame, sx * 0.92, 1.02, -0.1, { roughness: 0.82 });
  }
}

function buildExitDoor(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  glassMaterial: THREE.Material,
  openTexture: THREE.CanvasTexture | null,
  exitTexture: THREE.CanvasTexture | null,
): THREE.Group {
  const door = addGroup(parent, 'interior:exit-door', 0, 0, 4);
  door.userData = { exit: true, localX: 0, localZ: 4 };
  const frame = 0x543b29;
  const leaf = 0x35554b;
  const leafDark = 0x29433b;

  // Jambs, header and architrave.
  for (const side of [-1, 1]) {
    addBox(door, factory, 0.16, 2.82, 0.2, frame, side * 0.96, 1.41, -0.08, { roughness: 0.82 });
    addBox(door, factory, 0.08, 2.88, 0.12, 0x4a3525, side * 1.08, 1.44, -0.12, { roughness: 0.84 });
  }
  addBox(door, factory, 2.08, 0.16, 0.2, frame, 0, 2.75, -0.08, { roughness: 0.82 });
  addBox(door, factory, 2.24, 0.08, 0.12, 0x4a3525, 0, 2.88, -0.12, { roughness: 0.84 });

  // Door leaf with raised stiles and two lower panels.
  addBox(door, factory, 1.76, 2.6, 0.09, leaf, 0, 1.33, -0.05, { roughness: 0.72 });
  for (const side of [-1, 1]) {
    addBox(door, factory, 0.075, 2.44, 0.022, leafDark, side * 0.815, 1.33, -0.102, { roughness: 0.7 });
    addBox(door, factory, 0.62, 0.94, 0.025, 0x3c6055, side * 0.39, 0.8, -0.105, { roughness: 0.66 });
    addBox(door, factory, 0.48, 0.8, 0.018, 0x34574c, side * 0.39, 0.8, -0.122, { roughness: 0.66 });
  }
  addBox(door, factory, 1.55, 0.075, 0.022, leafDark, 0, 2.54, -0.102, { roughness: 0.7 });
  addBox(door, factory, 1.55, 0.075, 0.022, leafDark, 0, 0.12, -0.102, { roughness: 0.7 });
  addBox(door, factory, 1.56, 0.18, 0.02, BRASS, 0, 0.2, -0.114, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });

  // Glazed upper half with cream mullions.
  const glass = factory.plane(1.08, 1.1, glassMaterial, { castShadow: false, receiveShadow: false });
  glass.name = 'interior:door-glass';
  glass.rotation.y = Math.PI;
  glass.position.set(0, 1.94, -0.112);
  door.add(glass);
  for (const side of [-1, 1]) {
    addBox(door, factory, 0.08, 1.24, 0.035, leafDark, side * 0.58, 1.94, -0.12, { roughness: 0.7 });
  }
  addBox(door, factory, 1.24, 0.08, 0.035, leafDark, 0, 2.54, -0.12, { roughness: 0.7 });
  addBox(door, factory, 1.24, 0.08, 0.035, leafDark, 0, 1.34, -0.12, { roughness: 0.7 });
  addBox(door, factory, 0.045, 1.12, 0.028, leafDark, 0, 1.94, -0.134, { roughness: 0.7 });
  addBox(door, factory, 1.1, 0.045, 0.028, leafDark, 0, 1.94, -0.134, { roughness: 0.7 });

  // Brass handle, keyhole and hinges.
  addBox(door, factory, 0.1, 0.28, 0.025, BRASS, 0.68, 1.3, -0.118, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });
  const knob = addCyl(door, factory, 0.048, 0.048, 0.075, 12, BRASS, 0.68, 1.3, -0.165, {
    metalness: 0.72,
    roughness: 0.3,
    castShadow: false,
  });
  knob.rotation.x = Math.PI / 2;
  addBox(door, factory, 0.028, 0.065, 0.014, 0x2a211a, 0.68, 1.08, -0.12, { castShadow: false });
  for (const y of [0.46, 1.34, 2.22]) {
    addBox(door, factory, 0.035, 0.14, 0.028, BRASS, -0.845, y, -0.11, {
      metalness: 0.7,
      roughness: 0.35,
      castShadow: false,
    });
  }

  // Threshold.
  addBox(door, factory, 1.96, 0.035, 0.26, 0x463222, 0, 0.018, -0.12, { roughness: 0.85 });
  addBox(door, factory, 1.78, 0.012, 0.07, BRASS, 0, 0.04, -0.11, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });

  // Open sign hangs in front of the glass.
  addSign(door, factory, openTexture, {
    name: 'interior:open-sign',
    x: 0,
    y: 2.13,
    z: -0.15,
    rotationY: Math.PI,
    width: 0.56,
    height: 0.56 * (224 / 512),
    board: 0x24453c,
    frame: BRASS,
    fallback: 0xf3e5c5,
    fallbackInk: 0x2b4e43,
    depth: 0.05,
    marginX: 0.06,
    marginY: 0.05,
    frameWidth: 0.04,
  });
  for (const side of [-1, 1]) {
    addBox(door, factory, 0.014, 0.12, 0.014, BRASS, side * 0.2, 2.36, -0.155, {
      metalness: 0.7,
      roughness: 0.35,
      castShadow: false,
    });
  }

  // EXIT plaque over the door.
  addSign(door, factory, exitTexture, {
    name: 'interior:exit-sign',
    x: 0,
    y: 3.06,
    z: -0.07,
    rotationY: Math.PI,
    width: 0.86,
    height: 0.86 * (160 / 512),
    board: 0x214137,
    frame: BRASS,
    fallback: 0x24453c,
    fallbackInk: 0xf3e5c5,
    depth: 0.06,
    marginX: 0.08,
    marginY: 0.07,
    frameWidth: 0.045,
  });
  return door;
}

function addWallClock(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  rotationY: number,
  palette: { readonly rim: number; readonly face: number; readonly ink: number; readonly accent: number },
  name: string,
): THREE.Group {
  const group = addGroup(parent, name, x, y, z);
  group.rotation.y = rotationY;
  const rim = addCyl(group, factory, 0.31, 0.31, 0.055, 22, palette.rim, 0, 0, -0.012, {
    metalness: 0.65,
    roughness: 0.34,
  });
  rim.rotation.x = Math.PI / 2;
  const face = addCyl(group, factory, 0.265, 0.265, 0.022, 22, palette.face, 0, 0, 0.02, {
    roughness: 0.72,
    castShadow: false,
  });
  face.rotation.x = Math.PI / 2;

  for (let tick = 0; tick < 12; tick += 1) {
    const angle = (tick / 12) * Math.PI * 2;
    const major = tick % 3 === 0;
    const mark = addBox(group, factory, major ? 0.022 : 0.014, major ? 0.062 : 0.036, 0.012, palette.ink, 0, 0, 0, {
      roughness: 0.7,
      castShadow: false,
    });
    const radius = 0.205;
    mark.position.set(Math.sin(angle) * radius, Math.cos(angle) * radius, 0.038);
    mark.rotation.z = -angle;
  }

  const hour = addGroup(group, `${name}:hour`, 0, 0, 0.05);
  hour.rotation.z = Math.PI / 3;
  addBox(hour, factory, 0.028, 0.13, 0.012, palette.ink, 0, 0.065, 0, { roughness: 0.7, castShadow: false });
  const minute = addGroup(group, `${name}:minute`, 0, 0, 0.058);
  minute.rotation.z = -Math.PI / 3;
  addBox(minute, factory, 0.02, 0.2, 0.012, palette.ink, 0, 0.1, 0, { roughness: 0.7, castShadow: false });
  const second = addGroup(group, `${name}:second`, 0, 0, 0.064);
  second.rotation.z = 2.35;
  addBox(second, factory, 0.009, 0.225, 0.01, palette.accent, 0, 0.105, 0, { roughness: 0.6, castShadow: false });
  addSphere(group, factory, 0.032, 10, 8, palette.rim, 0, 0, 0.072, {
    metalness: 0.65,
    roughness: 0.34,
    castShadow: false,
  });
  return group;
}

function addPendant(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  z: number,
  index: number,
): void {
  const group = addGroup(parent, `interior:pendant-lamp-${index}`, x, 0, z);
  group.userData = { kind: 'warm-lamp', lightIntensity: 8.5 };
  addCyl(group, factory, 0.22, 0.25, 0.045, 16, 0xe6d6b8, 0, 3.545, 0, {
    roughness: 0.86,
    castShadow: false,
  });
  addCyl(group, factory, 0.075, 0.1, 0.07, 12, BRASS, 0, 3.5, 0, {
    metalness: 0.65,
    roughness: 0.34,
    castShadow: false,
  });
  addCyl(group, factory, 0.016, 0.016, 0.46, 8, 0x3c2e23, 0, 3.23, 0, {
    roughness: 0.82,
    castShadow: false,
  });
  addCyl(group, factory, 0.09, 0.11, 0.08, 12, BRASS, 0, 3.01, 0, {
    metalness: 0.65,
    roughness: 0.34,
  });
  addCyl(group, factory, 0.1, 0.33, 0.24, 18, 0x35574d, 0, 2.86, 0, {
    roughness: 0.42,
    metalness: 0.12,
  });
  addCyl(group, factory, 0.335, 0.34, 0.035, 18, BRASS, 0, 2.735, 0, {
    metalness: 0.65,
    roughness: 0.32,
    castShadow: false,
  });
  addCyl(group, factory, 0.28, 0.3, 0.02, 18, 0xffe1ac, 0, 2.723, 0, {
    roughness: 0.4,
    emissive: 0xffbe72,
    emissiveIntensity: 1.7,
    castShadow: false,
  });
  addSphere(group, factory, 0.085, 12, 8, 0xffe3b0, 0, 2.69, 0, {
    roughness: 0.28,
    emissive: 0xffc36f,
    emissiveIntensity: 2.6,
    castShadow: false,
  }).name = 'interior:lamp-bulb';
  const light = new THREE.PointLight(0xffc17a, 8.5, 10, 2);
  light.name = 'interior:pendant-light';
  light.position.set(0, 2.5, 0);
  light.castShadow = false;
  group.add(light);
}

function addSconce(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  side: -1 | 1,
  z: number,
  index: number,
): void {
  const group = addGroup(parent, `interior:sconce-${index}`, side * 4.94, 2.64, z);
  group.userData = { kind: 'warm-lamp', lightIntensity: 4.5 };
  addBox(group, factory, 0.06, 0.24, 0.16, BRASS, 0, 0, 0, {
    metalness: 0.65,
    roughness: 0.35,
  });
  addBox(group, factory, 0.22, 0.05, 0.055, BRASS, -side * 0.12, 0.02, 0, {
    metalness: 0.65,
    roughness: 0.35,
  });
  addCyl(group, factory, 0.07, 0.15, 0.15, 14, 0xf2d29a, -side * 0.23, 0.03, 0, {
    roughness: 0.36,
    emissive: 0xffb765,
    emissiveIntensity: 1.3,
    castShadow: false,
  });
  addCyl(group, factory, 0.16, 0.16, 0.025, 14, BRASS, -side * 0.23, -0.055, 0, {
    metalness: 0.65,
    roughness: 0.35,
    castShadow: false,
  });
  addSphere(group, factory, 0.055, 10, 8, 0xffe4b5, -side * 0.23, -0.01, 0, {
    roughness: 0.3,
    emissive: 0xffc06d,
    emissiveIntensity: 2.4,
    castShadow: false,
  }).name = 'interior:sconce-bulb';
  const light = new THREE.PointLight(0xffbd78, 4.5, 6.5, 2);
  light.name = 'interior:sconce-light';
  light.position.set(-side * 0.28, -0.05, 0);
  light.castShadow = false;
  group.add(light);
}

// ---------------------------------------------------------------------------
// Shared joinery
// ---------------------------------------------------------------------------

interface ShelfPalette {
  readonly base: number;
  readonly back: number;
  readonly wood: number;
  readonly woodDark: number;
  readonly trim: number;
  readonly panel: number;
  readonly brass?: number;
}

interface SideShelfLayout {
  readonly group: THREE.Group;
  readonly goods: THREE.Group;
  readonly side: -1 | 1;
  readonly itemX: number;
  readonly facing: number;
  readonly baseTop: number;
  readonly shelves: readonly number[];
}

function buildSideShelfFrame(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  side: -1 | 1,
  palette: ShelfPalette,
  name: string,
): SideShelfLayout {
  const group = addGroup(parent, name);
  const xBack = side * 4.965;
  const xCabinet = side * 4.67;
  const xTop = side * 4.66;
  // Base cabinet, recessed kick, counter top and back panel.
  addBox(group, factory, 0.56, 0.82, 4.58, palette.base, xCabinet, 0.43, -0.15, { roughness: 0.86 });
  addBox(group, factory, 0.07, 0.12, 4.5, 0x2f241b, side * 4.405, 0.06, -0.15, { roughness: 0.92 });
  addBox(group, factory, 0.6, 0.06, 4.74, palette.wood, xTop, 0.87, -0.15, { roughness: 0.8 });
  addBox(group, factory, 0.05, 0.075, 4.72, palette.trim, side * 4.375, 0.845, -0.15, { roughness: 0.8 });
  addBox(group, factory, 0.035, 2.44, 4.84, palette.back, xBack, 1.24, -0.15, { roughness: 0.9 });

  // End uprights.
  for (const z of [-2.55, 2.25]) {
    addBox(group, factory, 0.09, 1.54, 0.11, palette.wood, side * 4.44, 1.66, z, { roughness: 0.8 });
    addBox(group, factory, 0.12, 0.09, 0.16, palette.woodDark, side * 4.42, 2.385, z, { roughness: 0.78 });
  }

  // Three shelves with a raised nosing.
  for (const top of SIDE_SHELF_TOPS) {
    addBox(group, factory, 0.42, 0.055, 4.7, palette.wood, side * 4.72, top - 0.0275, -0.15, {
      roughness: 0.8,
    });
    addBox(group, factory, 0.04, 0.07, 4.7, palette.trim, side * 4.495, top - 0.035, -0.15, {
      roughness: 0.78,
    });
  }

  // Cornice.
  addBox(group, factory, 0.52, 0.1, 4.94, palette.woodDark, side * 4.72, 2.44, -0.15, {
    roughness: 0.78,
  });
  addBox(group, factory, 0.3, 0.05, 4.96, palette.trim, side * 4.69, 2.5, -0.15, {
    roughness: 0.76,
    castShadow: false,
  });

  // Painted base panels with brass pulls.
  for (const bayZ of [-1.65, -0.15, 1.35]) {
    addBox(group, factory, 0.035, 0.54, 1.3, palette.panel, side * 4.376, 0.46, bayZ, {
      roughness: 0.74,
    });
    addBox(group, factory, 0.045, 0.04, 1.2, palette.trim, side * 4.36, 0.71, bayZ, {
      roughness: 0.78,
      castShadow: false,
    });
    addBox(group, factory, 0.045, 0.04, 1.2, palette.trim, side * 4.36, 0.215, bayZ, {
      roughness: 0.78,
      castShadow: false,
    });
    const pull = addBox(group, factory, 0.03, 0.035, 0.24, palette.brass ?? BRASS, side * 4.335, 0.55, bayZ, {
      metalness: 0.68,
      roughness: 0.34,
      castShadow: false,
    });
    pull.name = 'interior:brass-pull';
  }

  const goods = addGroup(group, `${name}:displays`);
  return {
    group,
    goods,
    side,
    itemX: side * 4.7,
    facing: -side * Math.PI * 0.5,
    baseTop: SIDE_SHELF_BASE_TOP,
    shelves: SIDE_SHELF_TOPS,
  };
}

interface BackShelfLayout {
  readonly group: THREE.Group;
  readonly goods: THREE.Group;
  readonly centerX: number;
  readonly itemZ: number;
  readonly baseTop: number;
  readonly shelves: readonly number[];
}

function buildBackShelfFrame(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  centerX: number,
  width: number,
  palette: ShelfPalette,
  name: string,
): BackShelfLayout {
  const group = addGroup(parent, name);
  // Cabinet, kick, top and back.
  addBox(group, factory, width, 0.82, 0.42, palette.base, centerX, 0.43, -3.78, { roughness: 0.86 });
  addBox(group, factory, width - 0.12, 0.12, 0.06, 0x2f241b, centerX, 0.06, -3.59, { roughness: 0.92 });
  addBox(group, factory, width + 0.06, 0.06, 0.46, palette.wood, centerX, 0.87, -3.77, { roughness: 0.8 });
  addBox(group, factory, width + 0.04, 0.05, 0.04, palette.trim, centerX, 0.845, -3.555, { roughness: 0.8 });
  addBox(group, factory, width, 2.44, 0.035, palette.back, centerX, 1.24, -3.975, { roughness: 0.9 });

  // Uprights, shelves and cornice.
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.09, 1.54, 0.11, palette.wood, centerX + side * (width / 2 - 0.05), 1.66, -3.6, {
      roughness: 0.8,
    });
  }
  for (const top of SIDE_SHELF_TOPS) {
    addBox(group, factory, width - 0.18, 0.055, 0.4, palette.wood, centerX, top - 0.0275, -3.78, {
      roughness: 0.8,
    });
    addBox(group, factory, width - 0.22, 0.065, 0.04, palette.trim, centerX, top - 0.035, -3.57, {
      roughness: 0.78,
    });
  }
  addBox(group, factory, width + 0.08, 0.1, 0.48, palette.woodDark, centerX, 2.44, -3.77, {
    roughness: 0.78,
  });
  addBox(group, factory, width + 0.06, 0.05, 0.44, palette.trim, centerX, 2.5, -3.76, {
    roughness: 0.76,
    castShadow: false,
  });

  // Three painted base panels.
  const bay = (width - 0.16) / 3;
  for (let index = 0; index < 3; index += 1) {
    const panelX = centerX - (width - 0.16) / 2 + bay * (index + 0.5);
    addBox(group, factory, bay - 0.1, 0.54, 0.035, palette.panel, panelX, 0.46, -3.552, {
      roughness: 0.74,
    });
    addBox(group, factory, 0.2, 0.035, 0.028, palette.brass ?? BRASS, panelX, 0.55, -3.528, {
      metalness: 0.68,
      roughness: 0.34,
      castShadow: false,
    });
  }

  const goods = addGroup(group, `${name}:displays`);
  return {
    group,
    goods,
    centerX,
    itemZ: -3.74,
    baseTop: SIDE_SHELF_BASE_TOP,
    shelves: SIDE_SHELF_TOPS,
  };
}

function buildCounterBase(parent: THREE.Object3D, factory: PrimitiveFactory): THREE.Group {
  const counter = addGroup(parent, 'interior:delivery-counter', INTERIOR_COUNTER.x, 0, INTERIOR_COUNTER.z);
  counter.userData = {
    kind: 'delivery-counter',
    localX: INTERIOR_COUNTER.x,
    localZ: INTERIOR_COUNTER.z,
    topY: COUNTER_TOP,
    width: 4.58,
    depth: 1.02,
  };
  // Body, end posts, top and kick.
  addBox(counter, factory, 4.32, 0.92, 0.8, 0x59402c, 0, 0.5, 0, { roughness: 0.84 });
  for (const side of [-1, 1]) {
    addBox(counter, factory, 0.08, 0.96, 0.9, 0x493324, side * 2.2, 0.52, 0, { roughness: 0.82 });
    addBox(counter, factory, 0.1, 0.12, 0.94, 0x3c2b1e, side * 2.2, 0.06, 0, { roughness: 0.86 });
  }
  addBox(counter, factory, 4.58, 0.09, 1.02, 0xdcd0b6, 0, 1.0, 0, { roughness: 0.46 });
  addBox(counter, factory, 4.6, 0.032, 0.035, BRASS, 0, 0.962, 0.495, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });
  addBox(counter, factory, 4.16, 0.13, 0.06, 0x2a2019, 0, 0.085, 0.34, { roughness: 0.92 });

  // Brass foot rail and brackets.
  const rail = addCyl(counter, factory, 0.027, 0.027, 3.92, 10, BRASS, 0, 0.25, 0.57, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });
  rail.rotation.z = Math.PI / 2;
  for (const x of [-1.65, 0, 1.65]) {
    addBox(counter, factory, 0.05, 0.19, 0.22, BRASS, x, 0.145, 0.45, {
      metalness: 0.7,
      roughness: 0.34,
      castShadow: false,
    });
    addBox(counter, factory, 0.09, 0.04, 0.14, BRASS, x, 0.25, 0.53, {
      metalness: 0.7,
      roughness: 0.34,
      castShadow: false,
    });
  }
  return counter;
}

// ---------------------------------------------------------------------------
// Shared room shell
// ---------------------------------------------------------------------------

function buildRoomShell(root: THREE.Group, factory: PrimitiveFactory): void {
  const shell = addGroup(root, 'interior:shell');

  // --- Checker-tile floor with a deep-green border ------------------------
  const floor = addGroup(shell, 'interior:floor');
  floor.userData = { floorY: INTERIOR_FLOOR_Y };
  addBox(floor, factory, 10.5, 0.18, 8.5, 0x2b2119, 0, -0.1, 0, { roughness: 0.95, castShadow: false });
  const tiles = addGroup(floor, 'interior:floor-tiles');
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 10; col += 1) {
      const border = col === 0 || col === 9 || row === 0 || row === 7;
      const color = border ? 0x405c52 : (col + row) % 2 === 0 ? 0xe8dabf : 0x6d8a7f;
      addBox(tiles, factory, 0.972, 0.014, 0.972, color, -4.5 + col, -0.007, -3.5 + row, {
        roughness: 0.82,
        castShadow: false,
      });
    }
  }

  // --- Walls, wainscot, chair rail, crown --------------------------------
  const wallLeft = addBox(shell, factory, 0.28, WALL_H, 8.56, 0xe7d8b9, -5.14, WALL_H / 2, 0, {
    roughness: 0.94,
  });
  wallLeft.name = 'interior:wall-left';
  wallLeft.userData = { innerFace: -5 };
  const wallRight = addBox(shell, factory, 0.28, WALL_H, 8.56, 0xe7d8b9, 5.14, WALL_H / 2, 0, {
    roughness: 0.94,
  });
  wallRight.name = 'interior:wall-right';
  wallRight.userData = { innerFace: 5 };
  const wallNorth = addBox(shell, factory, 10.56, WALL_H, 0.28, 0xdfd0b0, 0, WALL_H / 2, -4.14, {
    roughness: 0.94,
  });
  wallNorth.name = 'interior:wall-north';
  wallNorth.userData = { innerFace: -4 };
  const wallSouth = addBox(shell, factory, 10.56, WALL_H, 0.28, 0xdfd0b0, 0, WALL_H / 2, 4.14, {
    roughness: 0.94,
  });
  wallSouth.name = 'interior:wall-south';
  wallSouth.userData = { innerFace: 4 };

  const wainscot = 0x456157;
  const wainscotGroove = 0x3b564c;
  const trim = 0x5b402c;

  // Side wainscot, stiles, chair rail and skirting.
  for (const side of [-1, 1] as const) {
    addBox(shell, factory, 0.045, 1.08, 7.78, wainscot, side * 4.975, 0.62, 0, { roughness: 0.86 });
    for (const z of [-3.35, -2.25, -1.15, -0.05, 1.05, 2.15, 3.25]) {
      addBox(shell, factory, 0.055, 1.0, 0.075, wainscotGroove, side * 4.94, 0.62, z, {
        roughness: 0.86,
        castShadow: false,
      });
    }
    addBox(shell, factory, 0.085, 0.085, 7.9, trim, side * 4.95, 1.22, 0, { roughness: 0.8 });
    addBox(shell, factory, 0.07, 0.22, 7.92, trim, side * 4.955, 0.11, 0, { roughness: 0.82 });
  }

  // South wall wainscot broken around the door.
  for (const side of [-1, 1] as const) {
    addBox(shell, factory, 3.82, 1.08, 0.045, wainscot, side * 3.04, 0.62, 3.975, { roughness: 0.86 });
    for (const x of [1.75, 2.85, 3.95]) {
      addBox(shell, factory, 0.075, 1.0, 0.055, wainscotGroove, side * x, 0.62, 3.94, {
        roughness: 0.86,
        castShadow: false,
      });
    }
    addBox(shell, factory, 3.86, 0.085, 0.085, trim, side * 3.04, 1.22, 3.95, { roughness: 0.8 });
    addBox(shell, factory, 3.86, 0.22, 0.07, trim, side * 3.04, 0.11, 3.955, { roughness: 0.82 });
  }

  // North wall wainscot (mostly behind the themed wall units).
  addBox(shell, factory, 9.8, 1.08, 0.045, wainscot, 0, 0.62, -3.975, { roughness: 0.86 });
  for (const x of [-4.2, -3.0, -1.8, -0.6, 0.6, 1.8, 3.0, 4.2]) {
    addBox(shell, factory, 0.075, 1.0, 0.055, wainscotGroove, x, 0.62, -3.94, {
      roughness: 0.86,
      castShadow: false,
    });
  }
  addBox(shell, factory, 9.86, 0.085, 0.085, trim, 0, 1.22, -3.95, { roughness: 0.8 });
  addBox(shell, factory, 9.86, 0.22, 0.07, trim, 0, 0.11, -3.955, { roughness: 0.82 });

  // Crown moulding.
  for (const side of [-1, 1] as const) {
    addBox(shell, factory, 0.12, 0.14, 7.96, trim, side * 4.94, 3.48, 0, { roughness: 0.8 });
  }
  addBox(shell, factory, 9.94, 0.14, 0.12, trim, 0, 3.48, -3.94, { roughness: 0.8 });
  addBox(shell, factory, 9.94, 0.14, 0.12, trim, 0, 3.48, 3.94, { roughness: 0.8 });

  // --- Ceiling, beams and pendant/ sconce lamps ---------------------------
  addBox(shell, factory, 10.5, 0.24, 8.5, 0xefe1c5, 0, 3.7, 0, {
    roughness: 0.9,
    castShadow: false,
  });
  for (const z of [-1.55, 1.35]) {
    addBox(shell, factory, 10.02, 0.16, 0.22, 0x59402c, 0, 3.49, z, { roughness: 0.85 });
  }
  addBox(shell, factory, 9.96, 0.1, 0.14, 0x6a4e36, 0, 3.38, 3.9, { roughness: 0.82 });
  addBox(shell, factory, 9.96, 0.1, 0.14, 0x6a4e36, 0, 3.38, -3.9, { roughness: 0.82 });

  const lamps = addGroup(shell, 'interior:lamps');
  addPendant(lamps, factory, -1.5, -2.35, 1);
  addPendant(lamps, factory, 1.5, -2.35, 2);
  addPendant(lamps, factory, 0, 0.55, 3);
  addSconce(lamps, factory, -1, 2.82, 1);
  addSconce(lamps, factory, 1, 2.82, 2);
  const fill = new THREE.AmbientLight(0xffdcb2, 0.28);
  fill.name = 'interior:warm-fill';
  shell.add(fill);

  // --- South glazing, exit door, doormat and counter ----------------------
  const windowTexture = canvasTexture(640, 460, paintWindow);
  const glassMaterial = windowTexture
    ? new THREE.MeshBasicMaterial({ map: windowTexture, toneMapped: true })
    : factory.standard(0xf1c17d, { roughness: 0.3, emissive: 0xffb05a, emissiveIntensity: 0.95 });
  buildWindow(shell, factory, -2.95, 'left', glassMaterial);
  buildWindow(shell, factory, 2.95, 'right', glassMaterial);

  const openTexture = canvasTexture(512, 224, paintOpenSign);
  const exitTexture = canvasTexture(512, 160, paintExitSign);
  const doorGlassTexture = canvasTexture(384, 384, paintDoorGlass);
  const doorGlassMaterial = doorGlassTexture
    ? new THREE.MeshBasicMaterial({ map: doorGlassTexture, toneMapped: true })
    : factory.standard(0xf1c17d, { roughness: 0.3, emissive: 0xffb05a, emissiveIntensity: 0.95 });
  buildExitDoor(shell, factory, doorGlassMaterial, openTexture, exitTexture);

  const mat = addGroup(shell, 'interior:doormat');
  addBox(mat, factory, 1.74, 0.022, 0.72, 0x4d3b2c, 0, 0.011, 3.58, {
    roughness: 0.96,
    castShadow: false,
  });
  addBox(mat, factory, 1.36, 0.008, 0.46, 0x5d4836, 0, 0.027, 3.58, {
    roughness: 0.96,
    castShadow: false,
  });
  for (const side of [-1, 1]) {
    addBox(mat, factory, 0.05, 0.01, 0.58, 0xc9b48a, side * 0.78, 0.025, 3.58, { castShadow: false });
  }
  for (const side of [-1, 1]) {
    addBox(mat, factory, 1.6, 0.01, 0.045, 0xc9b48a, 0, 0.025, 3.58 + side * 0.36, {
      castShadow: false,
    });
  }
  for (let index = -4; index <= 4; index += 1) {
    addBox(mat, factory, 0.06, 0.012, 0.09, 0xd8c49b, index * 0.19, 0.018, 3.95, {
      castShadow: false,
    });
  }

  buildCounterBase(shell, factory);
}

// ---------------------------------------------------------------------------
// Theme: Quay Post Office
// ---------------------------------------------------------------------------

function addParcel(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  color: number,
  options: {
    ribbon?: number;
    label?: number;
    rotation?: number;
    stamp?: number;
  } = {},
): THREE.Group {
  const group = addGroup(parent, 'interior:parcel', x, baseY, z);
  group.rotation.y = options.rotation ?? 0;
  const ribbon = options.ribbon ?? 0xe8d5ad;
  const label = options.label ?? 0xf5ead2;
  addBox(group, factory, width, height, depth, color, 0, height / 2, 0, { roughness: 0.9 });
  addBox(group, factory, width + 0.016, 0.022, depth + 0.016, ribbon, 0, height * 0.64, 0, {
    roughness: 0.9,
    castShadow: false,
  });
  addBox(group, factory, 0.022, height + 0.012, depth + 0.016, ribbon, 0, height / 2, 0, {
    roughness: 0.9,
    castShadow: false,
  });
  const labelWidth = Math.min(width * 0.44, 0.17);
  const labelHeight = Math.min(height * 0.42, 0.12);
  addBox(group, factory, labelWidth, labelHeight, 0.014, label, width * 0.14, height * 0.55, depth / 2 + 0.008, {
    roughness: 0.9,
    castShadow: false,
  });
  addBox(
    group,
    factory,
    0.055,
    0.04,
    0.016,
    options.stamp ?? 0xa54132,
    width * 0.14 + labelWidth * 0.27,
    height * 0.6,
    depth / 2 + 0.018,
    { roughness: 0.8, castShadow: false },
  );
  return group;
}

function addLetterBundle(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  options: {
    rotation?: number;
    color?: number;
    ribbon?: number;
    count?: number;
  } = {},
): THREE.Group {
  const group = addGroup(parent, 'interior:letter-bundle', x, baseY, z);
  group.rotation.y = options.rotation ?? 0;
  const count = options.count ?? 3;
  for (let index = 0; index < count; index += 1) {
    const envelope = addBox(
      group,
      factory,
      0.34 - index * 0.014,
      0.05,
      0.24,
      options.color ?? 0xf4e8cc,
      index % 2 === 0 ? -0.008 : 0.01,
      0.026 + index * 0.052,
      0,
      { roughness: 0.9, castShadow: index === count - 1 },
    );
    envelope.rotation.y = (index - 1) * 0.055;
  }
  addBox(group, factory, 0.07, count * 0.052 + 0.016, 0.252, options.ribbon ?? 0xa54132, -0.07, (count * 0.052) / 2 + 0.012, 0, {
    roughness: 0.86,
    castShadow: false,
  });
  return group;
}

function addMailSack(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  scale = 1,
  rotation = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:mail-sack', x, baseY, z);
  group.rotation.y = rotation;
  group.scale.setScalar(scale);
  const body = addSphere(group, factory, 0.26, 12, 9, 0xb99a6b, 0, 0.27, 0, { roughness: 0.96 });
  body.scale.set(1.05, 1.08, 0.86);
  addCyl(group, factory, 0.075, 0.15, 0.13, 10, 0xab8b5f, 0, 0.56, 0, { roughness: 0.95 });
  addCyl(group, factory, 0.14, 0.075, 0.1, 10, 0xb99a6b, 0, 0.63, 0, { roughness: 0.95 });
  addCyl(group, factory, 0.1, 0.1, 0.03, 10, 0x6b5033, 0, 0.6, 0, { roughness: 0.9, castShadow: false });
  addBox(group, factory, 0.19, 0.14, 0.018, 0xf1e2c2, 0, 0.36, 0.222, {
    roughness: 0.9,
    castShadow: false,
  });
  addBox(group, factory, 0.13, 0.035, 0.02, 0x3e5a63, 0, 0.385, 0.234, { castShadow: false });
  addBox(group, factory, 0.08, 0.028, 0.02, 0xa54132, 0, 0.34, 0.234, { castShadow: false });
  return group;
}

function addBankerLamp(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  yaw = 0,
  shade = 0x2f5a4b,
): THREE.Group {
  const group = addGroup(parent, 'interior:banker-lamp', x, y, z);
  group.rotation.y = yaw;
  group.userData = { kind: 'warm-lamp', light: 'banker' };
  addCyl(group, factory, 0.075, 0.115, 0.035, 14, BRASS, 0, 0.018, 0, {
    metalness: 0.7,
    roughness: 0.34,
  });
  addCyl(group, factory, 0.042, 0.06, 0.02, 12, 0x3c2c1f, 0, 0.045, 0, {
    roughness: 0.7,
    castShadow: false,
  });
  addCyl(group, factory, 0.015, 0.018, 0.28, 8, BRASS, 0, 0.18, 0, {
    metalness: 0.7,
    roughness: 0.34,
  });
  addSphere(group, factory, 0.026, 8, 6, BRASS, 0, 0.33, 0, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  addCyl(group, factory, 0.085, 0.17, 0.12, 16, shade, 0, 0.36, 0, {
    roughness: 0.38,
    metalness: 0.14,
  });
  addCyl(group, factory, 0.17, 0.175, 0.022, 16, BRASS, 0, 0.298, 0, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });
  addCyl(group, factory, 0.15, 0.16, 0.012, 16, 0xffe1ac, 0, 0.292, 0, {
    roughness: 0.4,
    emissive: 0xffbe72,
    emissiveIntensity: 2.1,
    castShadow: false,
  });
  addSphere(group, factory, 0.038, 10, 8, 0xffe6b8, 0, 0.285, 0, {
    roughness: 0.28,
    emissive: 0xffc36f,
    emissiveIntensity: 2.6,
    castShadow: false,
  });
  addCyl(group, factory, 0.055, 0.075, 0.045, 12, BRASS, 0, 0.435, 0, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  return group;
}

function addBalanceScale(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:balance-scale', x, y, z);
  group.rotation.y = yaw;
  addBox(group, factory, 0.36, 0.05, 0.24, 0x4a3525, 0, 0.025, 0, { roughness: 0.72 });
  addBox(group, factory, 0.31, 0.016, 0.2, BRASS, 0, 0.055, 0, {
    metalness: 0.68,
    roughness: 0.34,
  });
  addCyl(group, factory, 0.022, 0.032, 0.33, 10, BRASS, 0, 0.22, 0, {
    metalness: 0.7,
    roughness: 0.32,
  });
  addSphere(group, factory, 0.042, 10, 8, BRASS, 0, 0.405, 0, {
    metalness: 0.7,
    roughness: 0.3,
  });
  addBox(group, factory, 0.46, 0.028, 0.04, BRASS, 0, 0.41, 0, {
    metalness: 0.7,
    roughness: 0.32,
  });
  for (const side of [-1, 1]) {
    addCyl(group, factory, 0.008, 0.008, 0.14, 6, BRASS, side * 0.2, 0.335, 0, {
      metalness: 0.7,
      roughness: 0.35,
      castShadow: false,
    });
    addCyl(group, factory, 0.11, 0.085, 0.022, 14, BRASS, side * 0.2, 0.255, 0, {
      metalness: 0.68,
      roughness: 0.34,
    });
    addSphere(group, factory, 0.02, 8, 6, BRASS, side * 0.2, 0.238, 0, {
      metalness: 0.7,
      roughness: 0.3,
      castShadow: false,
    });
  }
  addBox(group, factory, 0.06, 0.045, 0.06, 0x3f3c36, -0.2, 0.285, 0, { roughness: 0.6 });
  addBox(group, factory, 0.045, 0.035, 0.045, 0x3f3c36, -0.2, 0.325, 0, {
    roughness: 0.6,
    castShadow: false,
  });
  return group;
}

function addTypewriter(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:typewriter', x, y, z);
  group.rotation.y = yaw;
  addBox(group, factory, 0.44, 0.045, 0.32, 0x2e3d36, 0, 0.0225, 0, { roughness: 0.65 });
  addBox(group, factory, 0.4, 0.12, 0.27, 0x3d5248, 0, 0.105, -0.005, { roughness: 0.58 });
  addBox(group, factory, 0.34, 0.035, 0.16, 0x2b3a34, 0, 0.185, 0.055, { roughness: 0.58 });
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      addCyl(
        group,
        factory,
        0.017,
        0.017,
        0.014,
        8,
        0xf1e3c5,
        -0.12 + col * 0.06,
        0.212 + row * 0.018,
        0.025 + row * 0.05,
        { roughness: 0.65, castShadow: false },
      ).name = 'interior:typewriter-key';
    }
  }
  const roller = addCyl(group, factory, 0.045, 0.045, 0.38, 12, 0x262c29, 0, 0.235, -0.07, {
    roughness: 0.7,
  });
  roller.rotation.z = Math.PI / 2;
  for (const side of [-1, 1]) {
    addCyl(group, factory, 0.035, 0.035, 0.035, 10, BRASS, side * 0.225, 0.235, -0.07, {
      metalness: 0.7,
      roughness: 0.34,
      castShadow: false,
    }).rotation.z = Math.PI / 2;
  }
  const paper = addBox(group, factory, 0.25, 0.11, 0.012, 0xf4e9d2, 0, 0.275, -0.1, {
    roughness: 0.9,
    castShadow: false,
  });
  paper.rotation.x = -0.18;
  for (let line = 0; line < 3; line += 1) {
    addBox(group, factory, 0.15, 0.008, 0.008, 0x6e6557, 0, 0.255 + line * 0.022, -0.124 - line * 0.004, {
      castShadow: false,
    });
  }
  addBox(group, factory, 0.012, 0.16, 0.014, BRASS, -0.245, 0.26, -0.07, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  return group;
}

function addPillarBox(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  z: number,
  rotationY = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:pillar-box', x, 0, z);
  group.rotation.y = rotationY;
  const red = 0xb03d2e;
  const redDark = 0x8f3024;
  addCyl(group, factory, 0.29, 0.32, 0.12, 18, 0x2b2a27, 0, 0.06, 0, { roughness: 0.75 });
  addCyl(group, factory, 0.25, 0.26, 0.86, 20, red, 0, 0.55, 0, { roughness: 0.52, metalness: 0.08 });
  addCyl(group, factory, 0.268, 0.268, 0.035, 20, redDark, 0, 0.17, 0, { roughness: 0.55 });
  addCyl(group, factory, 0.268, 0.268, 0.035, 20, redDark, 0, 0.93, 0, { roughness: 0.55 });
  addCyl(group, factory, 0.28, 0.25, 0.09, 20, red, 0, 1.03, 0, { roughness: 0.52 });
  const dome = addSphere(group, factory, 0.255, 18, 10, red, 0, 1.06, 0, { roughness: 0.52 });
  dome.scale.y = 0.58;
  addCyl(group, factory, 0.07, 0.09, 0.05, 14, BRASS, 0, 1.2, 0, {
    metalness: 0.65,
    roughness: 0.34,
    castShadow: false,
  });
  addSphere(group, factory, 0.045, 10, 8, BRASS, 0, 1.245, 0, {
    metalness: 0.65,
    roughness: 0.34,
    castShadow: false,
  });
  addBox(group, factory, 0.29, 0.1, 0.035, BRASS, 0, 0.82, 0.25, {
    metalness: 0.65,
    roughness: 0.34,
    castShadow: false,
  });
  addBox(group, factory, 0.22, 0.055, 0.035, 0x1e1a16, 0, 0.82, 0.272, {
    roughness: 0.8,
    castShadow: false,
  });
  addBox(group, factory, 0.2, 0.056, 0.012, 0xf1e4c8, 0, 0.66, 0.257, {
    roughness: 0.85,
    castShadow: false,
  });
  addBox(group, factory, 0.16, 0.012, 0.014, 0xa54132, 0, 0.67, 0.264, { castShadow: false });
  addBox(group, factory, 0.13, 0.012, 0.014, 0x2c4e44, 0, 0.645, 0.264, { castShadow: false });
  addBox(group, factory, 0.14, 0.1, 0.012, 0xf1e4c8, 0, 0.47, 0.257, {
    roughness: 0.85,
    castShadow: false,
  });
  addBox(group, factory, 0.2, 0.03, 0.035, BRASS, 0, 0.98, 0.25, {
    metalness: 0.65,
    roughness: 0.34,
    castShadow: false,
  });
  return group;
}

function addPostEmblem(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  tilt = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:post-office:emblem', x, y, z);
  addBox(group, factory, 1.04, 0.76, 0.07, 0x2f5147, 0, 0, -0.03, { roughness: 0.72 });
  for (const side of [-1, 1]) {
    addBox(group, factory, 1.12, 0.065, 0.11, 0x5b402c, 0, side * 0.375, 0, { roughness: 0.78 });
    addBox(group, factory, 0.065, 0.82, 0.11, 0x5b402c, side * 0.515, 0, 0, { roughness: 0.78 });
    addBox(group, factory, 0.45, 0.026, 0.02, BRASS, 0, side * 0.305, 0.014, {
      metalness: 0.62,
      roughness: 0.4,
      castShadow: false,
    });
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const stud = addBox(group, factory, 0.065, 0.065, 0.02, BRASS, sx * 0.39, sy * 0.255, 0.02, {
        metalness: 0.62,
        roughness: 0.4,
        castShadow: false,
      });
      stud.rotation.z = Math.PI / 4;
    }
  }
  const envelope = addGroup(group, 'interior:post-office:envelope', 0, -0.02, 0.03);
  envelope.rotation.z = tilt;
  addBox(envelope, factory, 0.58, 0.36, 0.045, 0xf2e5c7, 0, 0, 0, { roughness: 0.82 });
  for (const side of [-1, 1]) {
    const flap = addBox(envelope, factory, 0.315, 0.018, 0.012, 0xc7a66a, side * 0.135, 0.08, 0.03, {
      roughness: 0.7,
      castShadow: false,
    });
    flap.rotation.z = side * 0.535;
  }
  const seal = addSphere(envelope, factory, 0.058, 12, 8, 0xa54132, 0, 0.005, 0.048, {
    roughness: 0.55,
    castShadow: false,
  });
  seal.scale.set(1, 0.88, 0.45);
  addSphere(envelope, factory, 0.022, 8, 6, 0xd5b571, 0, 0.005, 0.072, {
    roughness: 0.5,
    castShadow: false,
  });
  return group;
}

function addStampBoard(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  name: string,
): THREE.Group {
  const group = addGroup(parent, name, 4.93, 2.95, -0.5);
  group.rotation.y = -Math.PI / 2;
  addBox(group, factory, 1.04, 0.78, 0.06, 0x4b3525, 0, 0, -0.03, { roughness: 0.78 });
  addBox(group, factory, 0.92, 0.66, 0.025, 0xf2e5c8, 0, 0, 0.008, { roughness: 0.86 });
  const colors = [0xa54132, 0x3f6781, 0x3f6b59, 0xc59343, 0x6e547f, 0x2f7b78, 0xc46d4a, 0x51617d];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const stampColor = colors[(row * 4 + col) % colors.length]!;
      const stampX = -0.3 + col * 0.2;
      const stampY = -0.17 + row * 0.18;
      addBox(group, factory, 0.15, 0.155, 0.016, stampColor, stampX, stampY, 0.028, {
        roughness: 0.82,
        castShadow: false,
      });
      addBox(group, factory, 0.09, 0.085, 0.008, 0xf7eedb, stampX, stampY + 0.008, 0.039, {
        roughness: 0.85,
        castShadow: false,
      });
      addBox(group, factory, 0.04, 0.04, 0.006, stampColor, stampX, stampY + 0.012, 0.045, {
        castShadow: false,
      });
    }
  }
  addBox(group, factory, 0.72, 0.026, 0.02, 0x5b402c, 0, -0.385, 0.0, { roughness: 0.75 });
  for (const side of [-1, 1]) {
    addBox(group, factory, 0.065, 0.86, 0.11, BRASS, side * 0.535, 0, 0, {
      metalness: 0.62,
      roughness: 0.4,
    });
    addBox(group, factory, 1.12, 0.065, 0.11, BRASS, 0, side * 0.395, 0, {
      metalness: 0.62,
      roughness: 0.4,
    });
  }
  return group;
}

function buildPostOffice(parent: THREE.Object3D, factory: PrimitiveFactory): THREE.Group {
  const group = addGroup(parent, 'interior:post-office');
  group.userData = { stop: 'post-office', theme: 'post-office' };

  const green = 0x35584d;
  const greenDeep = 0x2b463e;
  const wood = 0x6a4c33;
  const woodDark = 0x4c3525;
  const trim = 0xead9b7;
  const paper = 0xf4e8cc;
  const kraft = 0xb88758;
  const kraftLight = 0xc99a68;
  const red = 0xa54132;

  const mainTexture = canvasTexture(1280, 184, paintPostSign);
  const rateTexture = canvasTexture(640, 420, paintRateBoard);
  const counterTexture = canvasTexture(960, 128, paintPostCounter);

  // --- Sorting wall: a full bank of oak pigeonholes ------------------------
  const sorting = addGroup(group, 'interior:post-office:pigeonholes');
  addBox(sorting, factory, 7.9, 0.82, 0.44, 0x5a402b, 0, 0.43, -3.78, { roughness: 0.84 });
  addBox(sorting, factory, 7.8, 0.12, 0.06, 0x2f241b, 0, 0.06, -3.6, { roughness: 0.92 });
  addBox(sorting, factory, 8.0, 0.06, 0.5, wood, 0, 0.87, -3.77, { roughness: 0.8 });
  for (let index = 0; index < 6; index += 1) {
    const panelX = -3.25 + index * 1.3;
    addBox(sorting, factory, 1.18, 0.54, 0.035, green, panelX, 0.46, -3.552, { roughness: 0.74 });
    addBox(sorting, factory, 0.23, 0.035, 0.028, BRASS, panelX, 0.58, -3.528, {
      metalness: 0.68,
      roughness: 0.34,
      castShadow: false,
    });
  }
  // Back board and carcass.
  addBox(sorting, factory, 7.86, 1.56, 0.04, 0x243c35, 0, 1.73, -3.955, { roughness: 0.9 });
  for (const side of [-1, 1]) {
    addBox(sorting, factory, 0.1, 1.56, 0.36, wood, side * 3.9, 1.73, -3.75, { roughness: 0.8 });
  }
  addBox(sorting, factory, 7.9, 0.1, 0.38, wood, 0, 2.47, -3.75, { roughness: 0.8 });
  addBox(sorting, factory, 7.9, 0.12, 0.38, wood, 0, 1.0, -3.75, { roughness: 0.8 });
  addBox(sorting, factory, 7.66, 0.045, 0.32, wood, 0, 1.4, -3.73, { roughness: 0.8 });
  addBox(sorting, factory, 7.66, 0.045, 0.32, wood, 0, 1.74, -3.73, { roughness: 0.8 });
  addBox(sorting, factory, 7.66, 0.045, 0.32, wood, 0, 2.08, -3.73, { roughness: 0.8 });
  for (let divider = 1; divider < 12; divider += 1) {
    addBox(sorting, factory, 0.045, 1.36, 0.32, wood, -3.84 + divider * 0.64, 1.74, -3.73, {
      roughness: 0.8,
    });
  }
  // Little brass index strips on the top rail.
  for (let index = 0; index < 6; index += 1) {
    addBox(sorting, factory, 0.3, 0.04, 0.02, BRASS, -3.02 + index * 1.21, 2.47, -3.552, {
      metalness: 0.65,
      roughness: 0.36,
      castShadow: false,
    });
  }
  // Fill the 48 cubbies.
  const rowBases = [1.06, 1.4225, 1.7625, 2.1025];
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 12; col += 1) {
      const cellX = -3.52 + col * 0.64;
      const baseY = rowBases[row]!;
      const kind = (row * 12 + col * 5 + row * col) % 10;
      if (kind === 0 || kind === 5) {
        addBox(sorting, factory, 0.26, 0.17, 0.028, paper, cellX, baseY + 0.115, -3.66, {
          roughness: 0.9,
          castShadow: false,
        });
        addBox(sorting, factory, 0.055, 0.045, 0.012, red, cellX + 0.08, baseY + 0.14, -3.642, {
          roughness: 0.82,
          castShadow: false,
        });
        addBox(sorting, factory, 0.12, 0.012, 0.008, 0x9a886c, cellX - 0.02, baseY + 0.09, -3.642, {
          castShadow: false,
        });
        if (kind === 5) {
          addBox(sorting, factory, 0.26, 0.022, 0.012, 0xa54132, cellX, baseY + 0.2, -3.642, {
            castShadow: false,
          });
          addBox(sorting, factory, 0.26, 0.022, 0.012, 0x3f6781, cellX, baseY + 0.03, -3.642, {
            castShadow: false,
          });
        }
      } else if (kind === 1 || kind === 6) {
        addBox(sorting, factory, 0.3, 0.19, 0.22, kraft, cellX, baseY + 0.105, -3.71, {
          roughness: 0.9,
          castShadow: false,
        });
        addBox(sorting, factory, 0.31, 0.018, 0.23, 0xe8d5ad, cellX, baseY + 0.15, -3.71, {
          roughness: 0.9,
          castShadow: false,
        });
        addBox(sorting, factory, 0.018, 0.2, 0.23, 0xe8d5ad, cellX, baseY + 0.105, -3.71, {
          roughness: 0.9,
          castShadow: false,
        });
        addBox(sorting, factory, 0.12, 0.085, 0.014, paper, cellX + 0.04, baseY + 0.12, -3.592, {
          roughness: 0.9,
          castShadow: false,
        });
        if (kind === 6) {
          addBox(sorting, factory, 0.24, 0.13, 0.16, kraftLight, cellX - 0.01, baseY + 0.265, -3.72, {
            roughness: 0.9,
            castShadow: false,
          });
        }
      } else if (kind === 2) {
        addBox(sorting, factory, 0.28, 0.12, 0.17, paper, cellX, baseY + 0.08, -3.69, {
          roughness: 0.9,
          castShadow: false,
        });
        addBox(sorting, factory, 0.06, 0.132, 0.18, 0x3f6781, cellX - 0.06, baseY + 0.08, -3.69, {
          roughness: 0.86,
          castShadow: false,
        });
      } else if (kind === 3) {
        const roll = addCyl(sorting, factory, 0.032, 0.032, 0.28, 8, paper, cellX, baseY + 0.06, -3.68, {
          roughness: 0.9,
          castShadow: false,
        });
        roll.rotation.z = Math.PI / 2;
        const rollTwo = addCyl(sorting, factory, 0.032, 0.032, 0.28, 8, 0xeadbb8, cellX, baseY + 0.125, -3.72, {
          roughness: 0.9,
          castShadow: false,
        });
        rollTwo.rotation.z = Math.PI / 2;
      } else if (kind === 7) {
        addBox(sorting, factory, 0.22, 0.22, 0.06, col % 2 === 0 ? 0x3e5a54 : 0x4b5d6a, cellX, baseY + 0.13, -3.7, {
          roughness: 0.82,
          castShadow: false,
        });
        addBox(sorting, factory, 0.16, 0.03, 0.014, BRASS, cellX, baseY + 0.17, -3.665, {
          metalness: 0.6,
          roughness: 0.4,
          castShadow: false,
        });
      } else if (kind === 9) {
        addBox(sorting, factory, 0.24, 0.15, 0.07, kraftLight, cellX, baseY + 0.09, -3.68, {
          roughness: 0.9,
          castShadow: false,
        });
        addBox(sorting, factory, 0.1, 0.06, 0.012, paper, cellX, baseY + 0.1, -3.64, {
          castShadow: false,
        });
      }
    }
  }
  addBox(sorting, factory, 8.08, 0.09, 0.48, woodDark, 0, 2.47, -3.74, { roughness: 0.78 });

  // Main sign and pair of postal emblems above the sorting wall.
  addSign(group, factory, mainTexture, {
    name: 'interior:post-office:sign-main',
    x: 0,
    y: 2.95,
    z: -3.93,
    width: 4.24,
    height: 4.24 * (184 / 1280),
    board: 0x563c29,
    frame: BRASS,
    fallback: 0xf2e4c4,
    fallbackInk: 0x294b41,
    marginX: 0.14,
    marginY: 0.1,
    frameWidth: 0.055,
  });
  addPostEmblem(group, factory, -3.22, 2.95, -3.93, -0.08);
  addPostEmblem(group, factory, 3.22, 2.95, -3.93, 0.08);

  // --- Side shelving ------------------------------------------------------
  const postPalette: ShelfPalette = {
    base: 0x5a402b,
    back: greenDeep,
    wood,
    woodDark: 0x3c2b1f,
    trim: 0xd8c5a2,
    panel: green,
    brass: BRASS,
  };
  const left = buildSideShelfFrame(group, factory, -1, postPalette, 'interior:post-office:parcels-shelves');
  const right = buildSideShelfFrame(group, factory, 1, postPalette, 'interior:post-office:stationery-shelves');
  const lg = left.goods;
  const lx = left.itemX;
  const lf = left.facing;
  const rg = right.goods;
  const rx = right.itemX;
  const rf = right.facing;

  // Left wall: parcels, mail sacks, letter bundles.
  addParcel(lg, factory, lx, left.baseTop, -2.12, 0.38, 0.2, 0.3, kraft, { rotation: lf + 0.04 });
  addParcel(lg, factory, lx, left.baseTop + 0.2, -2.12, 0.3, 0.11, 0.26, kraftLight, { rotation: lf - 0.08 });
  addMailSack(lg, factory, lx, left.baseTop, -1.55, 0.5, lf + 0.28);
  addParcel(lg, factory, lx, left.baseTop, -0.96, 0.34, 0.2, 0.28, kraft, { rotation: lf - 0.05 });
  addParcel(lg, factory, lx, left.baseTop + 0.2, -0.96, 0.28, 0.11, 0.24, kraftLight, { rotation: lf + 0.1 });
  const tray = addGroup(lg, 'interior:post-office:letter-tray', lx, 0, -0.36);
  tray.rotation.y = lf;
  addBox(tray, factory, 0.46, 0.06, 0.32, wood, 0, 0.93, 0, { roughness: 0.82 });
  addBox(tray, factory, 0.4, 0.016, 0.26, 0x3c2b1f, 0, 0.966, 0, { roughness: 0.86, castShadow: false });
  for (let index = 0; index < 4; index += 1) {
    const letter = addBox(tray, factory, 0.4, 0.035, 0.26, index % 2 === 0 ? paper : 0xf8eed8, 0, 0.988 + index * 0.036, 0, {
      roughness: 0.9,
      castShadow: false,
    });
    letter.rotation.y = (index - 1.5) * 0.05;
  }
  addParcel(lg, factory, lx, left.baseTop, 0.28, 0.36, 0.2, 0.28, kraftLight, { rotation: lf + 0.02 });
  addMailSack(lg, factory, lx, left.baseTop, 0.95, 0.5, lf - 0.32);
  addParcel(lg, factory, lx, left.baseTop, 1.55, 0.36, 0.18, 0.3, kraft, { rotation: lf + 0.06 });
  addLetterBundle(lg, factory, lx, left.baseTop + 0.18, 1.55, { rotation: lf + 0.1 });
  addParcel(lg, factory, lx, left.baseTop, 2.04, 0.28, 0.18, 0.26, kraftLight, { rotation: lf - 0.08 });

  // Left shelf one.
  addParcel(lg, factory, lx, left.shelves[0]!, -2.1, 0.38, 0.2, 0.28, kraft, { rotation: lf + 0.04 });
  addParcel(lg, factory, lx, left.shelves[0]!, -1.55, 0.32, 0.17, 0.26, kraftLight, { rotation: lf - 0.08 });
  addParcel(lg, factory, lx, left.shelves[0]! + 0.17, -1.55, 0.26, 0.13, 0.22, kraft, { rotation: lf + 0.1 });
  addParcel(lg, factory, lx, left.shelves[0]!, -0.94, 0.4, 0.14, 0.28, kraft, { rotation: lf - 0.02 });
  addLetterBundle(lg, factory, lx, left.shelves[0]!, -0.35, { rotation: lf + 0.04 });
  addMailSack(lg, factory, lx, left.shelves[0]!, 0.24, 0.56, lf + 0.3);
  addParcel(lg, factory, lx, left.shelves[0]!, 0.86, 0.34, 0.18, 0.28, kraftLight, { rotation: lf + 0.02 });
  addParcel(lg, factory, lx, left.shelves[0]! + 0.18, 0.86, 0.28, 0.14, 0.24, kraft, { rotation: lf - 0.08 });
  for (const offset of [0, 0.11]) {
    addCyl(lg, factory, 0.045, 0.05, 0.34, 8, offset === 0 ? kraftLight : 0xead8b5, lx, left.shelves[0]! + 0.17, 1.39 + offset, {
      roughness: 0.9,
      castShadow: false,
    });
  }
  addLetterBundle(lg, factory, lx, left.shelves[0]!, 1.9, { rotation: lf - 0.06, count: 2 });

  // Left shelf two.
  addParcel(lg, factory, lx, left.shelves[1]!, -2.06, 0.4, 0.2, 0.3, kraft, { rotation: lf + 0.05 });
  addParcel(lg, factory, lx, left.shelves[1]! + 0.2, -2.06, 0.3, 0.15, 0.26, kraftLight, { rotation: lf - 0.06 });
  addParcel(lg, factory, lx, left.shelves[1]!, -1.4, 0.36, 0.16, 0.28, kraftLight, { rotation: lf - 0.02 });
  addBox(lg, factory, 0.26, 0.24, 0.24, 0x4b5d6a, lx, left.shelves[1]! + 0.12, -0.8, { roughness: 0.82 });
  addParcel(lg, factory, lx, left.shelves[1]!, -0.2, 0.34, 0.18, 0.26, kraft, { rotation: lf + 0.04 });
  addMailSack(lg, factory, lx, left.shelves[1]!, 0.48, 0.54, lf - 0.25);
  addParcel(lg, factory, lx, left.shelves[1]!, 1.08, 0.32, 0.2, 0.28, kraftLight, { rotation: lf + 0.02 });
  addLetterBundle(lg, factory, lx, left.shelves[1]!, 1.63, { rotation: lf + 0.08 });
  addParcel(lg, factory, lx, left.shelves[1]!, 2.0, 0.24, 0.16, 0.24, kraft, { rotation: lf - 0.05 });

  // Left shelf three.
  addParcel(lg, factory, lx, left.shelves[2]!, -2.08, 0.3, 0.16, 0.26, kraftLight, { rotation: lf - 0.04 });
  addLetterBundle(lg, factory, lx, left.shelves[2]!, -1.55, { rotation: lf + 0.02, count: 2 });
  addCyl(lg, factory, 0.045, 0.05, 0.2, 8, 0xead8b5, lx, left.shelves[2]! + 0.1, -1.0, {
    roughness: 0.9,
    castShadow: false,
  });
  addParcel(lg, factory, lx, left.shelves[2]!, -0.48, 0.28, 0.14, 0.24, kraft, { rotation: lf + 0.04 });
  addLetterBundle(lg, factory, lx, left.shelves[2]!, 0.08, { rotation: lf - 0.04 });
  addBox(lg, factory, 0.26, 0.16, 0.22, 0x3f6781, lx, left.shelves[2]! + 0.08, 0.64, { roughness: 0.78 });
  addParcel(lg, factory, lx, left.shelves[2]!, 1.2, 0.26, 0.15, 0.24, kraftLight, { rotation: lf + 0.06 });
  addMailSack(lg, factory, lx, left.shelves[2]!, 1.74, 0.32, lf + 0.24);

  // Right wall: stationery, stamp albums, ledgers and a typewriter.
  for (let index = 0; index < 3; index += 1) {
    addBox(rg, factory, 0.34, 0.055, 0.25, [0x3f5c54, 0x8e3d31, 0x3f6781][index]!, rx, right.baseTop + 0.03 + index * 0.058, -2.14 + index * 0.015, {
      roughness: 0.78,
    });
    addBox(rg, factory, 0.25, 0.012, 0.18, 0xf1e3c5, rx, right.baseTop + 0.062 + index * 0.058, -2.14 + index * 0.015, {
      castShadow: false,
    });
  }
  const cardRack = addGroup(rg, 'interior:post-office:card-rack', rx, right.baseTop, -1.56);
  cardRack.rotation.y = rf;
  addBox(cardRack, factory, 0.42, 0.055, 0.24, wood, 0, 0.0275, 0, { roughness: 0.82 });
  addBox(cardRack, factory, 0.42, 0.3, 0.045, woodDark, 0, 0.18, -0.1, { roughness: 0.82 });
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      addBox(cardRack, factory, 0.085, 0.075, 0.016, [0xf1e3c5, 0xd9bf92, 0x4f7180, 0xb35a4b][(row + col) % 4]!, -0.142 + col * 0.095, 0.085 + row * 0.082, 0.02, {
        roughness: 0.85,
        castShadow: false,
      });
    }
  }
  for (let index = 0; index < 3; index += 1) {
    addBox(rg, factory, 0.32 - index * 0.03, 0.075, 0.24, [0xf2e5c8, 0x4f7180, 0xd9bf92][index]!, rx, right.baseTop + 0.038 + index * 0.077, -0.94 + index * 0.012, {
      roughness: 0.82,
    });
    addBox(rg, factory, 0.08, 0.052, 0.014, red, rx, right.baseTop + 0.038 + index * 0.077, -0.94 + 0.125 + index * 0.012, {
      castShadow: false,
    });
  }
  // Ledger stack and inkstand.
  addBox(rg, factory, 0.36, 0.06, 0.27, 0x4a3525, rx, right.baseTop + 0.03, -0.34, { roughness: 0.8 });
  addBox(rg, factory, 0.33, 0.055, 0.24, 0xefe1c4, rx, right.baseTop + 0.088, -0.33, { roughness: 0.86 });
  addBox(rg, factory, 0.36, 0.06, 0.27, 0x3f5c54, rx, right.baseTop + 0.145, -0.35, { roughness: 0.8 });
  addCyl(rg, factory, 0.038, 0.045, 0.09, 10, 0x263c40, rx + 0.08, right.baseTop + 0.045, -0.05, {
    roughness: 0.35,
    metalness: 0.2,
  });
  addCyl(rg, factory, 0.03, 0.03, 0.02, 10, BRASS, rx + 0.08, right.baseTop + 0.1, -0.05, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  const quill = addCone(rg, factory, 0.035, 0.22, 6, 0xf3e7cc, rx + 0.02, right.baseTop + 0.2, -0.05, {
    roughness: 0.85,
    castShadow: false,
  });
  quill.rotation.z = 0.55;
  addCyl(rg, factory, 0.008, 0.008, 0.22, 5, 0x4a3525, rx + 0.03, right.baseTop + 0.11, -0.05, {
    roughness: 0.8,
    castShadow: false,
  });
  // Compact typewriter in the open bay.
  addTypewriter(rg, factory, rx - 0.02, right.baseTop, 0.56, rf);
  // Stamp tray with a magnifying glass.
  const stampTray = addGroup(rg, 'interior:post-office:stamp-tray', rx, right.baseTop, 1.34);
  stampTray.rotation.y = rf;
  addBox(stampTray, factory, 0.44, 0.055, 0.28, wood, 0, 0.0275, 0, { roughness: 0.82 });
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      addBox(stampTray, factory, 0.075, 0.012, 0.09, [0xa54132, 0x3f6781, 0x3f6b59, 0xc59343][(row + col) % 4]!, -0.15 + col * 0.1, 0.062, -0.05 + row * 0.1, {
        castShadow: false,
        roughness: 0.82,
      });
    }
  }
  const lens = addRing(stampTray, factory, 0.065, 0.012, BRASS, 0.14, 0.1, 0.07, {
    metalness: 0.7,
    roughness: 0.32,
    castShadow: false,
  });
  lens.rotation.x = -0.35;
  const lensGlass = addCyl(stampTray, factory, 0.058, 0.058, 0.008, 16, 0xbfd9d7, 0.14, 0.1, 0.07, {
    roughness: 0.15,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    castShadow: false,
  });
  lensGlass.rotation.x = Math.PI / 2 - 0.35;
  const lensHandle = addCyl(stampTray, factory, 0.014, 0.018, 0.17, 8, 0x4a3525, 0.26, 0.085, 0.13, {
    roughness: 0.72,
    castShadow: false,
  });
  lensHandle.rotation.set(0.35, 0, -1.1);
  // Telegram forms and envelopes.
  addLetterBundle(rg, factory, rx, right.baseTop, 1.94, { rotation: rf + 0.04, color: 0xf6e7c6, ribbon: 0x3f6781, count: 4 });

  // Right shelf one.
  const bookColors = [0x3f5c54, 0x8e3d31, 0x3f6781, 0xc59343, 0x5a4030];
  for (let index = 0; index < 5; index += 1) {
    addBox(rg, factory, 0.05, 0.23 + (index % 2) * 0.03, 0.2, bookColors[index]!, rx, right.shelves[0]! + 0.12 + (index % 2) * 0.015, -2.18 + index * 0.052, {
      roughness: 0.82,
    });
    addBox(rg, factory, 0.012, 0.055, 0.13, BRASS, rx - 0.096, right.shelves[0]! + 0.16, -2.18 + index * 0.052, {
      metalness: 0.58,
      roughness: 0.42,
      castShadow: false,
    });
  }
  addBox(rg, factory, 0.34, 0.055, 0.27, 0x5a4030, rx, right.shelves[0]! + 0.03, -1.53, { roughness: 0.8 });
  addBox(rg, factory, 0.32, 0.05, 0.25, 0xd9bf92, rx, right.shelves[0]! + 0.083, -1.53, { roughness: 0.85 });
  addBox(rg, factory, 0.3, 0.045, 0.23, 0x3f6781, rx, right.shelves[0]! + 0.132, -1.52, { roughness: 0.82 });
  // Leaning stamp board.
  const leanBoard = addGroup(rg, 'interior:post-office:stamp-board-small', rx, right.shelves[0]! + 0.02, -0.86);
  leanBoard.rotation.y = rf;
  leanBoard.rotation.x = -0.14;
  addBox(leanBoard, factory, 0.42, 0.34, 0.045, woodDark, 0, 0.17, -0.03, { roughness: 0.8 });
  addBox(leanBoard, factory, 0.34, 0.26, 0.02, 0xf2e5c8, 0, 0.17, 0.0, { roughness: 0.86 });
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      addBox(leanBoard, factory, 0.085, 0.09, 0.012, bookColors[(row * 3 + col) % 4]!, -0.11 + col * 0.11, 0.1 + row * 0.12, 0.016, {
        castShadow: false,
      });
    }
  }
  addBox(rg, factory, 0.38, 0.055, 0.26, 0xf2e5c8, rx, right.shelves[0]! + 0.03, -0.25, { roughness: 0.86 });
  addBox(rg, factory, 0.36, 0.05, 0.24, 0x4f7180, rx, right.shelves[0]! + 0.082, -0.24, { roughness: 0.82 });
  addParcel(rg, factory, rx, right.shelves[0]!, 0.45, 0.34, 0.18, 0.26, kraft, { rotation: rf + 0.04 });
  addParcel(rg, factory, rx, right.shelves[0]! + 0.18, 0.45, 0.28, 0.13, 0.22, kraftLight, { rotation: rf - 0.08 });
  const envelopeTray = addGroup(rg, 'interior:post-office:envelope-tray', rx, right.shelves[0]!, 1.06);
  envelopeTray.rotation.y = rf;
  addBox(envelopeTray, factory, 0.42, 0.05, 0.3, wood, 0, 0.025, 0, { roughness: 0.82 });
  for (let index = 0; index < 4; index += 1) {
    addBox(envelopeTray, factory, 0.36, 0.03, 0.24, index % 2 === 0 ? paper : 0xeadbb8, 0, 0.06 + index * 0.032, 0, {
      roughness: 0.9,
      castShadow: false,
    });
  }
  for (let index = 0; index < 3; index += 1) {
    addCyl(rg, factory, 0.035, 0.042, 0.09, 8, [0x263c40, 0x3f6781, 0x7a4d33][index]!, rx, right.shelves[0]! + 0.05, 1.62 + index * 0.11, {
      roughness: 0.45,
      castShadow: false,
    });
    addCyl(rg, factory, 0.028, 0.028, 0.018, 8, BRASS, rx, right.shelves[0]! + 0.105, 1.62 + index * 0.11, {
      metalness: 0.68,
      roughness: 0.34,
      castShadow: false,
    });
  }
  addLetterBundle(rg, factory, rx, right.shelves[0]!, 1.98, { rotation: rf - 0.04, count: 2 });

  // Right shelf two.
  for (let index = 0; index < 2; index += 1) {
    addBox(rg, factory, 0.36 - index * 0.04, 0.15, 0.26 - index * 0.03, [0x8e3d31, 0x3f6b59][index]!, rx, right.shelves[1]! + 0.075 + index * 0.15, -2.08, {
      roughness: 0.78,
    });
    addBox(rg, factory, 0.26, 0.035, 0.03, BRASS, rx, right.shelves[1]! + 0.09 + index * 0.15, -1.94, {
      metalness: 0.62,
      roughness: 0.4,
      castShadow: false,
    });
  }
  for (let index = 0; index < 4; index += 1) {
    addBox(rg, factory, 0.055, 0.25, 0.2, bookColors[(index + 1) % bookColors.length]!, rx, right.shelves[1]! + 0.125, -1.42 + index * 0.058, {
      roughness: 0.82,
    });
  }
  // Small globe.
  const globe = addGroup(rg, 'interior:post-office:globe', rx, right.shelves[1]!, -0.78);
  addCyl(globe, factory, 0.07, 0.09, 0.035, 12, woodDark, 0, 0.018, 0, { roughness: 0.76 });
  addCyl(globe, factory, 0.015, 0.02, 0.13, 8, BRASS, 0, 0.09, 0, { metalness: 0.68, roughness: 0.34 });
  const world = addSphere(globe, factory, 0.115, 14, 10, 0x567e86, 0, 0.21, 0, { roughness: 0.6 });
  world.scale.set(1, 1, 1);
  addSphere(globe, factory, 0.072, 10, 8, 0x6f8c60, 0.06, 0.24, 0.045, { roughness: 0.7, castShadow: false }).scale.set(1.1, 0.7, 0.4);
  addSphere(globe, factory, 0.06, 10, 8, 0x6f8c60, -0.055, 0.17, 0.05, { roughness: 0.7, castShadow: false }).scale.set(1, 0.8, 0.4);
  const meridian = addRing(globe, factory, 0.13, 0.012, BRASS, 0, 0.21, 0, {
    metalness: 0.68,
    roughness: 0.34,
    castShadow: false,
  });
  meridian.rotation.y = Math.PI / 2;
  addBox(rg, factory, 0.38, 0.055, 0.26, 0x3f6781, rx, right.shelves[1]! + 0.03, -0.18, { roughness: 0.78 });
  addBox(rg, factory, 0.36, 0.05, 0.24, 0xd9bf92, rx, right.shelves[1]! + 0.083, -0.18, { roughness: 0.84 });
  addParcel(rg, factory, rx, right.shelves[1]!, 0.42, 0.34, 0.17, 0.26, kraftLight, { rotation: rf + 0.03 });
  addBox(rg, factory, 0.32, 0.22, 0.24, 0xefe1c4, rx, right.shelves[1]! + 0.11, 0.98, { roughness: 0.85 });
  addBox(rg, factory, 0.32, 0.03, 0.24, 0x8e3d31, rx, right.shelves[1]! + 0.12, 0.99, { roughness: 0.8, castShadow: false });
  for (let index = 0; index < 3; index += 1) {
    addCyl(rg, factory, 0.035, 0.042, 0.09, 8, [0x263c40, 0x7a4d33, 0x3f6b59][index]!, rx, right.shelves[1]! + 0.05, 1.55 + index * 0.12, {
      roughness: 0.45,
      castShadow: false,
    });
    addCyl(rg, factory, 0.028, 0.028, 0.018, 8, BRASS, rx, right.shelves[1]! + 0.105, 1.55 + index * 0.12, {
      metalness: 0.68,
      roughness: 0.34,
      castShadow: false,
    });
  }
  addParcel(rg, factory, rx, right.shelves[1]!, 2.0, 0.26, 0.15, 0.22, kraft, { rotation: rf - 0.02 });

  // Right shelf three.
  addBox(rg, factory, 0.32, 0.17, 0.22, 0x3f6b59, rx, right.shelves[2]! + 0.085, -2.06, { roughness: 0.78 });
  addBox(rg, factory, 0.26, 0.03, 0.18, 0xf1e3c5, rx, right.shelves[2]! + 0.11, -2.06, { castShadow: false });
  for (let index = 0; index < 3; index += 1) {
    addBox(rg, factory, 0.05, 0.2, 0.18, bookColors[(index + 2) % bookColors.length]!, rx, right.shelves[2]! + 0.1, -1.55 + index * 0.055, {
      roughness: 0.82,
    });
  }
  addBox(rg, factory, 0.3, 0.14, 0.24, 0xf2e5c8, rx, right.shelves[2]! + 0.07, -1.0, { roughness: 0.86 });
  addBox(rg, factory, 0.1, 0.04, 0.26, red, rx, right.shelves[2]! + 0.145, -1.0, { castShadow: false });
  addLetterBundle(rg, factory, rx, right.shelves[2]!, -0.38, { rotation: rf + 0.03, count: 2 });
  addCyl(rg, factory, 0.04, 0.045, 0.13, 8, 0x263c40, rx, right.shelves[2]! + 0.065, 0.22, {
    roughness: 0.4,
    castShadow: false,
  });
  addCyl(rg, factory, 0.032, 0.032, 0.02, 8, BRASS, rx, right.shelves[2]! + 0.14, 0.22, {
    metalness: 0.68,
    roughness: 0.34,
    castShadow: false,
  });
  addParcel(rg, factory, rx, right.shelves[2]!, 0.8, 0.28, 0.15, 0.24, kraftLight, { rotation: rf - 0.04 });
  addBox(rg, factory, 0.28, 0.17, 0.22, 0x3f6781, rx, right.shelves[2]! + 0.085, 1.42, { roughness: 0.78 });
  addLetterBundle(rg, factory, rx, right.shelves[2]!, 1.94, { rotation: rf + 0.06, count: 2 });

  // --- Wall pieces --------------------------------------------------------
  addSign(group, factory, rateTexture, {
    name: 'interior:post-office:rate-board',
    x: -4.915,
    y: 2.95,
    z: -0.52,
    rotationY: Math.PI / 2,
    width: 0.92,
    height: 0.92 * (420 / 640),
    board: 0x3b2b1f,
    frame: BRASS,
    fallback: 0xf4e8cd,
    fallbackInk: 0x274940,
    marginX: 0.12,
    marginY: 0.09,
    frameWidth: 0.05,
  });
  addStampBoard(group, factory, 'interior:post-office:stamp-wall-board');
  addWallClock(
    group,
    factory,
    4.93,
    2.95,
    1.32,
    -Math.PI / 2,
    { rim: BRASS, face: 0xf3e7cb, ink: 0x2b3f38, accent: red },
    'interior:post-office:clock',
  );

  // --- Counter dressing ----------------------------------------------------
  const counterDressing = addGroup(group, 'interior:post-office:counter-dressing');
  addBox(counterDressing, factory, 4.06, 0.68, 0.035, green, 0, 0.58, -1.978, { roughness: 0.72 });
  addBox(counterDressing, factory, 4.1, 0.055, 0.04, trim, 0, 0.915, -1.95, { roughness: 0.74 });
  addBox(counterDressing, factory, 4.1, 0.055, 0.04, trim, 0, 0.235, -1.95, { roughness: 0.74 });
  for (const side of [-1, 1]) {
    addBox(counterDressing, factory, 0.055, 0.7, 0.04, trim, side * 1.995, 0.58, -1.95, { roughness: 0.74 });
    for (const dx of [-0.21, 0.21]) {
      const dot = addBox(counterDressing, factory, 0.08, 0.08, 0.02, dx < 0 ? 0xead9b7 : BRASS, side * 1.55 + dx, 0.58, -1.958, {
        roughness: dx < 0 ? 0.7 : 0.4,
        metalness: dx < 0 ? 0 : 0.6,
        castShadow: false,
      });
      dot.rotation.z = Math.PI / 4;
    }
  }
  addSign(group, factory, counterTexture, {
    name: 'interior:post-office:counter-sign',
    x: 0,
    y: 0.6,
    z: -1.9,
    width: 2.0,
    height: 2.0 * (128 / 960),
    board: 0x25463d,
    frame: BRASS,
    fallback: 0xf3e6c8,
    fallbackInk: 0x2c4e44,
    depth: 0.05,
    marginX: 0.06,
    marginY: 0.04,
    frameWidth: 0.035,
  });

  // Counter top: banker lamp, parcels, letter tray, ledger, bell and scales.
  addBankerLamp(group, factory, -1.92, COUNTER_TOP, -2.68, 0.22);
  addParcel(group, factory, -1.42, COUNTER_TOP, -2.3, 0.4, 0.26, 0.32, kraft, { rotation: 0.18 });
  addParcel(group, factory, -1.44, COUNTER_TOP + 0.26, -2.31, 0.32, 0.18, 0.27, kraftLight, { rotation: -0.13 });
  addParcel(group, factory, -1.34, COUNTER_TOP, -2.72, 0.34, 0.22, 0.28, kraftLight, { rotation: 0.08 });
  const counterTray = addGroup(group, 'interior:post-office:counter-letter-tray', -0.86, COUNTER_TOP, -2.44);
  counterTray.rotation.y = 0.12;
  addBox(counterTray, factory, 0.48, 0.055, 0.34, wood, 0, 0.0275, 0, { roughness: 0.82 });
  addBox(counterTray, factory, 0.42, 0.014, 0.28, 0x3c2b1f, 0, 0.06, 0, { roughness: 0.86, castShadow: false });
  for (let index = 0; index < 4; index += 1) {
    const letter = addBox(counterTray, factory, 0.4, 0.034, 0.26, index % 2 === 0 ? paper : 0xf8eed8, 0, 0.082 + index * 0.035, 0, {
      roughness: 0.9,
      castShadow: false,
    });
    letter.rotation.y = (index - 1.5) * 0.055;
  }
  const bell = addGroup(group, 'interior:post-office:service-bell', 0.3, COUNTER_TOP, -2.16);
  addCyl(bell, factory, 0.1, 0.12, 0.03, 16, 0x4b3525, 0, 0.015, 0, { roughness: 0.7 });
  addCyl(bell, factory, 0.085, 0.105, 0.025, 16, BRASS, 0, 0.042, 0, { metalness: 0.7, roughness: 0.32 });
  const bellDome = addSphere(bell, factory, 0.08, 14, 10, BRASS, 0, 0.085, 0, { metalness: 0.72, roughness: 0.28 });
  bellDome.scale.set(1, 0.75, 1);
  addCyl(bell, factory, 0.015, 0.02, 0.04, 8, BRASS, 0, 0.155, 0, { metalness: 0.7, roughness: 0.3, castShadow: false });
  addSphere(bell, factory, 0.024, 10, 8, BRASS, 0, 0.18, 0, { metalness: 0.7, roughness: 0.3, castShadow: false });
  // Open ledger, ink bottle and pen.
  const ledger = addGroup(group, 'interior:post-office:ledger', 0.7, COUNTER_TOP, -2.43);
  ledger.rotation.y = -0.08;
  addBox(ledger, factory, 0.58, 0.024, 0.38, 0x3f2c1e, 0, 0.012, 0, { roughness: 0.8 });
  for (const side of [-1, 1]) {
    addBox(ledger, factory, 0.25, 0.03, 0.34, paper, side * 0.13, 0.04, 0, { roughness: 0.9 });
    for (let line = 0; line < 4; line += 1) {
      addBox(ledger, factory, 0.17, 0.006, 0.008, 0x9a8a72, side * 0.13, 0.057, -0.1 + line * 0.065, {
        castShadow: false,
      });
    }
  }
  addBox(ledger, factory, 0.025, 0.035, 0.36, 0xa54132, 0, 0.045, 0, { roughness: 0.85, castShadow: false });
  addCyl(group, factory, 0.04, 0.05, 0.085, 10, 0x263c40, 1.0, COUNTER_TOP + 0.043, -2.62, {
    roughness: 0.35,
    metalness: 0.2,
  });
  addCyl(group, factory, 0.03, 0.03, 0.02, 10, BRASS, 1.0, COUNTER_TOP + 0.098, -2.62, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  const counterQuill = addCone(group, factory, 0.032, 0.2, 6, 0xf4e8cc, 0.94, COUNTER_TOP + 0.2, -2.56, {
    roughness: 0.86,
    castShadow: false,
  });
  counterQuill.rotation.z = 0.62;
  addCyl(group, factory, 0.007, 0.007, 0.2, 5, 0x4a3525, 0.95, COUNTER_TOP + 0.11, -2.57, {
    roughness: 0.8,
    castShadow: false,
  });
  addBalanceScale(group, factory, 1.55, COUNTER_TOP, -2.47, -0.12);
  addLetterBundle(group, factory, -0.2, COUNTER_TOP, -2.72, { rotation: 0.04, count: 2 });

  // --- Entrance corner, pillar box, parcel piles and runner ---------------
  addPillarBox(group, factory, -4.52, 3.36, 2.2);
  addParcel(group, factory, 4.42, 0, 3.48, 0.36, 0.3, 0.32, kraft, { rotation: 0.35 });
  addParcel(group, factory, 4.44, 0.3, 3.46, 0.28, 0.19, 0.26, kraftLight, { rotation: -0.2 });
  addMailSack(group, factory, -4.46, 0, -3.52, 1, 0.55);
  addParcel(group, factory, 4.38, 0, -3.48, 0.42, 0.34, 0.36, kraft, { rotation: -0.2 });
  addParcel(group, factory, 4.38, 0.34, -3.46, 0.32, 0.22, 0.28, kraftLight, { rotation: 0.3 });
  addParcel(group, factory, 4.6, 0, -3.4, 0.3, 0.26, 0.3, 0xd1a06c, { rotation: 0.15 });

  const runner = addGroup(group, 'interior:post-office:runner');
  addBox(runner, factory, 1.68, 0.014, 4.12, 0x2e4b42, 0, 0.008, 1.01, {
    roughness: 0.96,
    castShadow: false,
  });
  for (const side of [-1, 1]) {
    addBox(runner, factory, 0.1, 0.016, 4.0, 0xe8d8b8, side * 0.68, 0.011, 1.01, {
      roughness: 0.95,
      castShadow: false,
    });
    addBox(runner, factory, 0.045, 0.016, 4.0, red, side * 0.54, 0.011, 1.01, {
      roughness: 0.95,
      castShadow: false,
    });
  }
  for (const end of [-1, 1]) {
    addBox(runner, factory, 1.36, 0.016, 0.09, 0xe8d8b8, 0, 0.011, 1.01 + end * 1.98, {
      roughness: 0.95,
      castShadow: false,
    });
  }
  for (const size of [0.42, 0.24, 0.1]) {
    const diamond = addBox(runner, factory, size, 0.018, size, size > 0.3 ? 0xe8d8b8 : size > 0.2 ? red : 0xe8d8b8, 0, 0.013, 0.95, {
      roughness: 0.95,
      castShadow: false,
    });
    diamond.rotation.y = Math.PI / 4;
  }
  for (let index = -4; index <= 4; index += 1) {
    for (const end of [-1, 1]) {
      addBox(runner, factory, 0.05, 0.012, 0.12, 0xe8d8b8, index * 0.19, 0.007, 1.01 + end * 2.12, {
        castShadow: false,
      });
    }
  }

  return group;
}

// ---------------------------------------------------------------------------
// Theme: Market Bakery
// ---------------------------------------------------------------------------

function addBasket(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  radius = 0.2,
  height = 0.17,
  color = 0xa97644,
  rotation = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:basket', x, baseY, z);
  group.rotation.y = rotation;
  addCyl(group, factory, radius * 0.84, radius * 0.66, height, 12, color, 0, height / 2, 0, {
    roughness: 0.95,
  });
  const rim = addRing(group, factory, radius * 0.84, 0.022, 0x8d6036, 0, height, 0, {
    roughness: 0.9,
    castShadow: false,
  });
  rim.rotation.x = Math.PI / 2;
  addCyl(group, factory, radius * 0.86, radius * 0.86, 0.028, 12, 0x8d6036, 0, height * 0.66, 0, {
    roughness: 0.9,
    castShadow: false,
  });
  for (const side of [-1, 1]) {
    const handle = addRing(group, factory, radius * 0.36, 0.018, 0x8d6036, side * radius * 0.78, height * 0.78, 0, {
      roughness: 0.9,
      castShadow: false,
    });
    handle.rotation.y = Math.PI / 2;
  }
  return group;
}

function addBoule(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  radius = 0.13,
  color = 0xc88a4d,
  scoreColor = 0xf0d6a4,
  rotation = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:boule', x, baseY, z);
  group.rotation.y = rotation;
  const loaf = addSphere(group, factory, radius, 12, 9, color, 0, radius * 0.62, 0, { roughness: 0.84 });
  loaf.scale.set(1.14, 0.62, 1);
  for (const side of [-1, 1]) {
    const score = addBox(group, factory, radius * 1.2, 0.014, 0.024, scoreColor, 0, radius * 1.2, 0, {
      roughness: 0.86,
      castShadow: false,
    });
    score.rotation.y = side * 0.62;
  }
  return group;
}

function addBaguette(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  y: number,
  z: number,
  length = 0.56,
  color = 0xcd914f,
  options: { yaw?: number; lean?: number; score?: number } = {},
): THREE.Group {
  const group = addGroup(parent, 'interior:baguette', x, y, z);
  group.rotation.y = options.yaw ?? 0;
  group.rotation.z = options.lean ?? 0;
  const body = addCyl(group, factory, 0.05, 0.062, length, 10, color, 0, 0.062, 0, {
    roughness: 0.84,
  });
  body.rotation.z = Math.PI / 2;
  for (const side of [-1, 1]) {
    addSphere(group, factory, 0.051, 8, 6, color, side * (length / 2), 0.062, 0, {
      roughness: 0.84,
      castShadow: false,
    });
  }
  for (let index = 0; index < 4; index += 1) {
    const score = addBox(group, factory, 0.06, 0.014, 0.085, options.score ?? 0xf1d8aa, -length * 0.32 + index * length * 0.21, 0.116, 0, {
      roughness: 0.86,
      castShadow: false,
    });
    score.rotation.y = 0.45;
  }
  return group;
}

function addCroissant(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  scale = 1,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:croissant', x, baseY, z);
  group.rotation.y = yaw;
  group.scale.setScalar(scale);
  const body = addSphere(group, factory, 0.085, 10, 8, 0xd18c46, 0, 0.075, 0, { roughness: 0.8 });
  body.scale.set(1.35, 0.72, 0.9);
  for (const side of [-1, 1]) {
    const shoulder = addSphere(group, factory, 0.062, 8, 6, 0xc47f3d, side * 0.1, 0.055, 0, {
      roughness: 0.82,
    });
    shoulder.scale.set(1.1, 0.7, 0.8);
    shoulder.rotation.z = side * 0.4;
    const tip = addSphere(group, factory, 0.036, 8, 6, 0xb97736, side * 0.148, 0.038, 0, {
      roughness: 0.84,
      castShadow: false,
    });
    tip.scale.set(1.1, 0.7, 0.75);
  }
  for (const side of [-1, 1]) {
    const stripe = addBox(group, factory, 0.018, 0.012, 0.11, 0xf0c98d, side * 0.045, 0.13, 0, {
      castShadow: false,
      roughness: 0.82,
    });
    stripe.rotation.z = side * 0.35;
  }
  return group;
}

function addCupcake(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  wrapper = 0xc97b72,
  frosting = 0xf7e8d0,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:cupcake', x, baseY, z);
  group.rotation.y = yaw;
  addCyl(group, factory, 0.058, 0.042, 0.06, 10, wrapper, 0, 0.03, 0, { roughness: 0.8 });
  addCyl(group, factory, 0.052, 0.05, 0.016, 10, 0xb5685f, 0, 0.012, 0, {
    roughness: 0.85,
    castShadow: false,
  });
  const swirl = addSphere(group, factory, 0.058, 10, 8, frosting, 0, 0.085, 0, { roughness: 0.72 });
  swirl.scale.set(1, 0.72, 1);
  addSphere(group, factory, 0.04, 8, 6, frosting, 0, 0.122, 0, { roughness: 0.72, castShadow: false });
  addSphere(group, factory, 0.022, 8, 6, 0xc74c4b, 0, 0.155, 0, { roughness: 0.55, castShadow: false });
  return group;
}

function addCinnamonRoll(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:cinnamon-roll', x, baseY, z);
  group.rotation.y = yaw;
  addCyl(group, factory, 0.085, 0.095, 0.058, 12, 0xc78b4d, 0, 0.029, 0, { roughness: 0.84 });
  const swirl = addRing(group, factory, 0.046, 0.013, 0xf3dfb8, 0, 0.064, 0, {
    roughness: 0.82,
    castShadow: false,
  });
  swirl.rotation.x = Math.PI / 2;
  addSphere(group, factory, 0.02, 8, 6, 0xf3dfb8, 0, 0.068, 0, { roughness: 0.82, castShadow: false });
  return group;
}

function addPretzel(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:pretzel', x, baseY, z);
  group.rotation.y = yaw;
  group.rotation.x = -0.18;
  const loop = addRing(group, factory, 0.088, 0.028, 0xb8743c, 0, 0.115, 0, { roughness: 0.84 });
  loop.name = 'interior:pretzel-loop';
  for (const side of [-1, 1]) {
    const twist = addCyl(group, factory, 0.02, 0.02, 0.2, 8, 0xb8743c, side * 0.045, 0.115, 0.018, {
      roughness: 0.84,
      castShadow: false,
    });
    twist.rotation.z = side * 0.6;
  }
  for (let index = 0; index < 4; index += 1) {
    addSphere(group, factory, 0.011, 6, 5, 0xf7edd8, -0.06 + index * 0.04, 0.155 + (index % 2) * 0.02, 0.03, {
      roughness: 0.9,
      castShadow: false,
    });
  }
  return group;
}

function addJar(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  radius: number,
  height: number,
  contents: number,
  lid = BRASS,
  rotation = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:jar', x, baseY, z);
  group.rotation.y = rotation;
  addCyl(group, factory, radius * 0.72, radius * 0.72, height * 0.62, 10, contents, 0, height * 0.35, 0, {
    roughness: 0.82,
    castShadow: false,
  });
  for (let index = 0; index < 4; index += 1) {
    const lump = addSphere(group, factory, radius * 0.3, 7, 5, contents, Math.cos(index * 1.7) * radius * 0.34, height * 0.45 + (index % 2) * height * 0.2, Math.sin(index * 1.7) * radius * 0.34, {
      roughness: 0.82,
      castShadow: false,
    });
    lump.scale.set(1, 0.72, 1);
  }
  const glassMaterial = factory.standard(0xd9e5df, {
    roughness: 0.16,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });
  const body = factory.mesh(factory.cylinderGeometry(radius, radius * 0.92, height, 12), glassMaterial, {
    castShadow: false,
    receiveShadow: false,
  });
  body.position.set(0, height / 2 + 0.01, 0);
  group.add(body);
  addCyl(group, factory, radius * 1.04, radius * 1.04, 0.042, 12, lid, 0, height + 0.03, 0, {
    roughness: 0.42,
    metalness: 0.25,
  });
  addSphere(group, factory, radius * 0.28, 8, 6, lid, 0, height + 0.07, 0, {
    roughness: 0.42,
    metalness: 0.25,
    castShadow: false,
  });
  addBox(group, factory, radius * 0.9, radius * 0.6, 0.012, 0xf5ead4, 0, height * 0.45, radius * 0.93 + 0.008, {
    roughness: 0.86,
    castShadow: false,
  });
  addBox(group, factory, radius * 0.64, radius * 0.18, 0.014, 0xc07a70, 0, height * 0.45, radius * 0.93 + 0.014, {
    roughness: 0.86,
    castShadow: false,
  });
  return group;
}

function addTart(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  filling = 0xf0c45f,
  topping = 0xc94e46,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:tart', x, baseY, z);
  group.rotation.y = yaw;
  addCyl(group, factory, 0.1, 0.112, 0.028, 14, 0xc99457, 0, 0.014, 0, { roughness: 0.86 });
  addCyl(group, factory, 0.088, 0.095, 0.032, 14, filling, 0, 0.038, 0, { roughness: 0.75 });
  for (let index = 0; index < 3; index += 1) {
    addSphere(group, factory, 0.022, 7, 5, topping, Math.cos(index * 2.1) * 0.045, 0.062 + (index % 2) * 0.008, Math.sin(index * 2.1) * 0.045, {
      roughness: 0.55,
      castShadow: false,
    });
  }
  addSphere(group, factory, 0.016, 6, 5, 0xfbf1de, 0, 0.068, 0, { roughness: 0.7, castShadow: false });
  return group;
}

function addPie(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  filling = 0x8c3c33,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:pie', x, baseY, z);
  group.rotation.y = yaw;
  addCyl(group, factory, 0.128, 0.145, 0.048, 16, 0xc79355, 0, 0.024, 0, { roughness: 0.86 });
  addCyl(group, factory, 0.12, 0.128, 0.04, 16, filling, 0, 0.058, 0, { roughness: 0.8 });
  const dome = addSphere(group, factory, 0.118, 14, 8, 0xcd9a5a, 0, 0.078, 0, { roughness: 0.84 });
  dome.scale.set(1, 0.36, 1);
  for (const offset of [-0.075, 0, 0.075]) {
    const strip = addBox(group, factory, 0.025, 0.012, 0.22, 0xe8c88e, offset, 0.12, 0, {
      roughness: 0.84,
      castShadow: false,
    });
    strip.rotation.y = 0.5;
  }
  for (const offset of [-0.07, 0.07]) {
    const strip = addBox(group, factory, 0.23, 0.012, 0.025, 0xe8c88e, 0, 0.126, offset, {
      roughness: 0.84,
      castShadow: false,
    });
    strip.rotation.y = -0.5;
  }
  for (let index = 0; index < 4; index += 1) {
    addSphere(group, factory, 0.014, 6, 5, 0xf7edd8, Math.cos(index * 1.6) * 0.06, 0.14, Math.sin(index * 1.6) * 0.06, {
      roughness: 0.9,
      castShadow: false,
    });
  }
  return group;
}

function addLayerCake(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  flavor = 0,
  yaw = 0,
): THREE.Group {
  const palettes = [
    { sponge: 0xf0d49c, icing: 0xfaf0dc, berry: 0xc74c4b },
    { sponge: 0x6a4330, icing: 0xf1dcc4, berry: 0xc74c4b },
    { sponge: 0xe8b9a6, icing: 0xfbeeda, berry: 0xc94e5b },
  ] as const;
  const palette = palettes[flavor % palettes.length]!;
  const group = addGroup(parent, 'interior:layer-cake', x, baseY, z);
  group.rotation.y = yaw;
  addCyl(group, factory, 0.16, 0.18, 0.02, 18, 0xf3ead8, 0, 0.01, 0, { roughness: 0.6 });
  addCyl(group, factory, 0.13, 0.142, 0.14, 18, palette.sponge, 0, 0.09, 0, { roughness: 0.86 });
  addCyl(group, factory, 0.136, 0.144, 0.032, 18, palette.icing, 0, 0.162, 0, { roughness: 0.8 });
  for (let index = 0; index < 6; index += 1) {
    const angle = (index / 6) * Math.PI * 2;
    addSphere(group, factory, 0.024, 8, 6, index % 2 === 0 ? palette.icing : 0xf4e2d0, Math.cos(angle) * 0.1, 0.193, Math.sin(angle) * 0.1, {
      roughness: 0.7,
      castShadow: false,
    });
  }
  for (let index = 0; index < 3; index += 1) {
    const angle = 0.8 + index * 2.1;
    addSphere(group, factory, 0.027, 8, 6, palette.berry, Math.cos(angle) * 0.045, 0.205, Math.sin(angle) * 0.045, {
      roughness: 0.55,
      castShadow: false,
    });
  }
  return group;
}

function addCakePedestal(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:bakery:celebration-cake', x, baseY, z);
  group.rotation.y = yaw;
  const porcelain = 0xf3ead8;
  addCyl(group, factory, 0.17, 0.21, 0.032, 18, porcelain, 0, 0.016, 0, { roughness: 0.58 });
  addCyl(group, factory, 0.055, 0.075, 0.14, 14, porcelain, 0, 0.1, 0, { roughness: 0.58 });
  addCyl(group, factory, 0.28, 0.31, 0.035, 22, porcelain, 0, 0.19, 0, { roughness: 0.56 });
  const plateTop = 0.2075;

  // Lower tier.
  addCyl(group, factory, 0.215, 0.24, 0.2, 22, 0xf1ddb9, 0, plateTop + 0.1, 0, { roughness: 0.86 });
  addCyl(group, factory, 0.238, 0.238, 0.03, 22, 0xfaf0dc, 0, plateTop + 0.195, 0, {
    roughness: 0.8,
    castShadow: false,
  });
  const baseSwirl = addRing(group, factory, 0.235, 0.016, 0xfaf0dc, 0, plateTop + 0.025, 0, {
    roughness: 0.78,
    castShadow: false,
  });
  baseSwirl.rotation.x = Math.PI / 2;
  for (let index = 0; index < 10; index += 1) {
    const angle = (index / 10) * Math.PI * 2;
    addSphere(group, factory, 0.026, 8, 6, index % 2 === 0 ? 0xfaf0dc : 0xe9b5ad, Math.cos(angle) * 0.205, plateTop + 0.23, Math.sin(angle) * 0.205, {
      roughness: 0.68,
      castShadow: false,
    });
  }
  for (let index = 0; index < 5; index += 1) {
    const angle = 0.35 + index * 1.25;
    addSphere(group, factory, 0.034, 8, 6, 0xc74c4b, Math.cos(angle) * 0.21, plateTop + 0.25, Math.sin(angle) * 0.21, {
      roughness: 0.55,
      castShadow: false,
    });
  }

  // Upper tier.
  addCyl(group, factory, 0.14, 0.158, 0.15, 20, 0xf7e7c9, 0, plateTop + 0.275, 0, { roughness: 0.86 });
  addCyl(group, factory, 0.158, 0.158, 0.028, 20, 0xfaf0dc, 0, plateTop + 0.345, 0, {
    roughness: 0.8,
    castShadow: false,
  });
  const topSwirl = addRing(group, factory, 0.153, 0.014, 0xfaf0dc, 0, plateTop + 0.225, 0, {
    roughness: 0.78,
    castShadow: false,
  });
  topSwirl.rotation.x = Math.PI / 2;
  for (let index = 0; index < 7; index += 1) {
    const angle = (index / 7) * Math.PI * 2 + 0.2;
    addSphere(group, factory, 0.024, 8, 6, index % 2 === 0 ? 0xfaf0dc : 0xe9b5ad, Math.cos(angle) * 0.115, plateTop + 0.375, Math.sin(angle) * 0.115, {
      roughness: 0.68,
      castShadow: false,
    });
  }
  for (let index = 0; index < 4; index += 1) {
    const angle = 0.5 + index * 1.6;
    const strawberry = addSphere(group, factory, 0.036, 9, 7, 0xc74c4b, Math.cos(angle) * 0.07, plateTop + 0.415, Math.sin(angle) * 0.07, {
      roughness: 0.52,
      castShadow: false,
    });
    strawberry.scale.set(1, 1.12, 0.92);
    const leaf = addCone(group, factory, 0.02, 0.045, 5, 0x6f8c60, Math.cos(angle) * 0.07, plateTop + 0.455, Math.sin(angle) * 0.07, {
      roughness: 0.8,
      castShadow: false,
    });
    leaf.rotation.z = 0.3;
  }
  addSphere(group, factory, 0.04, 9, 7, 0xe9b5ad, 0, plateTop + 0.43, 0, { roughness: 0.66, castShadow: false });
  addSphere(group, factory, 0.022, 8, 6, 0xc74c4b, 0, plateTop + 0.47, 0, { roughness: 0.55, castShadow: false });
  return group;
}

function addTeapot(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  color = 0x6f8c7e,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:teapot', x, baseY, z);
  group.rotation.y = yaw;
  const body = addSphere(group, factory, 0.12, 14, 10, color, 0, 0.13, 0, { roughness: 0.48 });
  body.scale.set(1, 0.86, 1);
  addCyl(group, factory, 0.058, 0.072, 0.03, 12, color, 0, 0.236, 0, { roughness: 0.48 });
  addSphere(group, factory, 0.026, 8, 6, BRASS, 0, 0.268, 0, { roughness: 0.4, metalness: 0.4, castShadow: false });
  const spout = addCone(group, factory, 0.042, 0.16, 8, color, 0.145, 0.165, 0, { roughness: 0.48 });
  spout.rotation.z = -0.92;
  const handle = addRing(group, factory, 0.075, 0.016, color, -0.14, 0.15, 0, { roughness: 0.48 });
  handle.rotation.y = 0.2;
  addBox(group, factory, 0.2, 0.012, 0.14, 0xf3e8d2, 0.002, 0.008, 0, { roughness: 0.8, castShadow: false });
  return group;
}

function addFlourSack(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  scale = 1,
  rotation = 0,
  label = 0x4f7180,
): THREE.Group {
  const group = addGroup(parent, 'interior:flour-sack', x, baseY, z);
  group.rotation.y = rotation;
  group.scale.setScalar(scale);
  addCyl(group, factory, 0.17, 0.22, 0.42, 12, 0xd9c39e, 0, 0.21, 0, { roughness: 0.96 });
  addCyl(group, factory, 0.13, 0.17, 0.1, 12, 0xcbb28a, 0, 0.46, 0, { roughness: 0.95 });
  addCyl(group, factory, 0.07, 0.12, 0.08, 10, 0xd9c39e, 0, 0.55, 0, { roughness: 0.95 });
  const tie = addRing(group, factory, 0.095, 0.018, 0x7a5c38, 0, 0.5, 0, { roughness: 0.9, castShadow: false });
  tie.rotation.x = Math.PI / 2;
  addBox(group, factory, 0.22, 0.16, 0.018, 0xf4e8d0, 0, 0.29, 0.2, { roughness: 0.9, castShadow: false });
  addBox(group, factory, 0.16, 0.035, 0.02, label, 0, 0.33, 0.212, { roughness: 0.86, castShadow: false });
  addBox(group, factory, 0.2, 0.022, 0.02, 0xc07a70, 0, 0.26, 0.212, { roughness: 0.86, castShadow: false });
  return group;
}

function addCashRegister(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  yaw = 0,
): THREE.Group {
  const group = addGroup(parent, 'interior:cash-register', x, baseY, z);
  group.rotation.y = yaw;
  addBox(group, factory, 0.44, 0.085, 0.32, 0x574431, 0, 0.0425, 0, { roughness: 0.76 });
  addBox(group, factory, 0.4, 0.07, 0.03, 0x463525, 0, 0.05, 0.17, { roughness: 0.76 });
  const drawerHandle = addCyl(group, factory, 0.022, 0.022, 0.08, 8, BRASS, 0, 0.045, 0.19, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  drawerHandle.rotation.x = Math.PI / 2;
  addBox(group, factory, 0.4, 0.19, 0.27, 0x3d5147, 0, 0.18, -0.01, { roughness: 0.56 });
  addBox(group, factory, 0.34, 0.03, 0.15, 0x2f3f38, 0, 0.285, 0.045, { roughness: 0.56 });
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      addCyl(group, factory, 0.018, 0.018, 0.014, 8, 0xf3e5c6, -0.12 + col * 0.06, 0.3 + row * 0.016, 0.01 + row * 0.055, {
        roughness: 0.65,
        castShadow: false,
      });
    }
  }
  addBox(group, factory, 0.25, 0.14, 0.09, 0x36483f, 0, 0.36, -0.075, { roughness: 0.55 });
  addBox(group, factory, 0.19, 0.085, 0.014, 0xf3e8ce, 0, 0.365, -0.024, { roughness: 0.76, castShadow: false });
  for (let index = 0; index < 3; index += 1) {
    addBox(group, factory, 0.03, 0.012, 0.008, 0x4a4034, -0.05 + index * 0.05, 0.37, -0.014, { castShadow: false });
  }
  const crank = addCyl(group, factory, 0.022, 0.022, 0.07, 10, BRASS, 0.235, 0.23, 0.03, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  crank.rotation.z = Math.PI / 2;
  addBox(group, factory, 0.02, 0.07, 0.02, BRASS, 0.28, 0.235, 0.05, {
    metalness: 0.7,
    roughness: 0.34,
    castShadow: false,
  });
  addBox(group, factory, 0.06, 0.02, 0.05, 0x2f2b27, 0.28, 0.27, 0.05, { roughness: 0.7, castShadow: false });
  return group;
}

function addWheatStalk(
  parent: THREE.Object3D,
  factory: PrimitiveFactory,
  x: number,
  baseY: number,
  z: number,
  height = 0.3,
  lean = 0.08,
  color = 0xd8b36a,
): THREE.Group {
  const group = addGroup(parent, 'interior:wheat-stalk', x, baseY, z);
  group.rotation.z = lean;
  addCyl(group, factory, 0.006, 0.009, height, 6, 0xb99a54, 0, height / 2, 0, {
    roughness: 0.9,
    castShadow: false,
  });
  for (let index = 0; index < 5; index += 1) {
    const y = height * 0.78 + index * height * 0.045;
    for (const side of [-1, 1]) {
      const grain = addSphere(group, factory, 0.018, 6, 5, color, side * 0.02, y, 0, {
        roughness: 0.86,
        castShadow: false,
      });
      grain.scale.set(0.7, 1.5, 0.7);
      grain.rotation.z = side * 0.5;
    }
  }
  return group;
}

function addBakeryOven(parent: THREE.Object3D, factory: PrimitiveFactory): THREE.Group {
  const oven = addGroup(parent, 'interior:bakery:oven');
  oven.userData = { kind: 'oven', warmLamp: true };
  const mortar = 0x584136;
  const brick = [0xa56147, 0x95563f, 0xb06c50, 0x8e513b] as const;
  let brickIndex = 0;

  // Masonry backing, plinth and stone hearth.
  addBox(oven, factory, 2.46, 1.46, 0.34, mortar, 0, 1.73, -3.82, { roughness: 0.94 });
  addBox(oven, factory, 2.46, 0.96, 0.42, 0x5c4639, 0, 0.52, -3.78, { roughness: 0.94 });
  addBox(oven, factory, 2.6, 0.08, 0.6, 0x9a8b74, 0, 1.0, -3.72, { roughness: 0.9 });

  // Dark firebox with a glowing arch and fire.
  addBox(oven, factory, 0.96, 0.54, 0.04, 0x1c1410, 0, 1.49, -3.64, {
    roughness: 0.96,
    castShadow: false,
  });
  const darkArch = factory.mesh(
    factory.circleGeometry(0.48, 24),
    factory.standard(0x1c1410, { roughness: 0.96 }),
    { castShadow: false, receiveShadow: false },
  );
  darkArch.position.set(0, 1.74, -3.618);
  oven.add(darkArch);
  addBox(oven, factory, 0.64, 0.38, 0.02, 0xff9240, 0, 1.48, -3.6, {
    roughness: 0.9,
    emissive: 0xff6a20,
    emissiveIntensity: 1.7,
    castShadow: false,
  });
  const glowArch = factory.mesh(
    factory.circleGeometry(0.31, 20),
    factory.standard(0xffa24a, { roughness: 0.9, emissive: 0xff7b2f, emissiveIntensity: 1.8 }),
    { castShadow: false, receiveShadow: false },
  );
  glowArch.position.set(0, 1.72, -3.59);
  oven.add(glowArch);
  const hotCore = factory.mesh(
    factory.circleGeometry(0.2, 18),
    factory.standard(0xffc36a, { roughness: 0.9, emissive: 0xffa23f, emissiveIntensity: 2.2 }),
    { castShadow: false, receiveShadow: false },
  );
  hotCore.position.set(0, 1.64, -3.585);
  oven.add(hotCore);
  addCone(oven, factory, 0.085, 0.26, 8, 0xffb347, -0.2, 1.34, -3.575, {
    roughness: 0.8,
    emissive: 0xff8c2f,
    emissiveIntensity: 1.8,
    castShadow: false,
  });
  addCone(oven, factory, 0.1, 0.32, 8, 0xff8f3c, 0, 1.37, -3.57, {
    roughness: 0.8,
    emissive: 0xff6a22,
    emissiveIntensity: 2,
    castShadow: false,
  });
  addCone(oven, factory, 0.075, 0.22, 8, 0xffcf6a, 0.2, 1.33, -3.575, {
    roughness: 0.8,
    emissive: 0xffa23f,
    emissiveIntensity: 2,
    castShadow: false,
  });
  for (const [x, z, yaw] of [[-0.16, -3.55, 0.12], [0.17, -3.55, -0.14]] as const) {
    const log = addCyl(oven, factory, 0.05, 0.055, 0.58, 10, 0x4b3020, x, 1.095, z, {
      roughness: 0.94,
    });
    log.rotation.z = Math.PI / 2;
    log.rotation.y = yaw;
  }
  for (let index = 0; index < 5; index += 1) {
    addSphere(oven, factory, 0.026, 6, 5, 0xffb347, -0.25 + index * 0.12, 1.12, -3.52, {
      roughness: 0.8,
      emissive: 0xff7a2c,
      emissiveIntensity: 2,
      castShadow: false,
    });
  }

  // Brick piers either side of the mouth.
  for (let course = 0; course < 6; course += 1) {
    const courseY = 1.17 + course * 0.2;
    for (const side of [-1, 1]) {
      const shift = course % 2 === 0 ? 0 : 0.03;
      for (let piece = 0; piece < 2; piece += 1) {
        addBox(
          oven,
          factory,
          0.31,
          0.17,
          0.22,
          brick[brickIndex % brick.length]!,
          side * (1.03 - piece * 0.33 + shift),
          courseY,
          -3.54,
          { roughness: 0.92 },
        );
        brickIndex += 1;
      }
    }
  }

  // Voussoirs around the arch.
  const archCount = 11;
  for (let index = 0; index < archCount; index += 1) {
    const angle = 0.1 + (index / (archCount - 1)) * (Math.PI - 0.2);
    const voussoir = addBox(
      oven,
      factory,
      0.17,
      0.19,
      0.22,
      brick[(index + 1) % brick.length]!,
      Math.cos(angle) * 0.56,
      1.72 + Math.sin(angle) * 0.56,
      -3.535,
      { roughness: 0.92 },
    );
    voussoir.rotation.z = angle - Math.PI / 2;
  }
  addBox(oven, factory, 0.18, 0.24, 0.23, 0xb67357, 0, 2.31, -3.525, { roughness: 0.9 });
  for (let index = 0; index < 6; index += 1) {
    addBox(oven, factory, 0.37, 0.14, 0.22, brick[(index + 2) % brick.length]!, -1.0 + index * 0.4, 2.36, -3.54, {
      roughness: 0.92,
    });
  }

  // Oak mantel and corbels.
  addBox(oven, factory, 2.68, 0.1, 0.58, 0x6a4c33, 0, 2.45, -3.72, { roughness: 0.8 });
  addBox(oven, factory, 2.72, 0.035, 0.04, 0x8a6644, 0, 2.485, -3.445, {
    roughness: 0.76,
    castShadow: false,
  });
  for (const side of [-1, 1]) {
    addBox(oven, factory, 0.1, 0.14, 0.2, 0x5a402b, side * 1.08, 2.35, -3.47, { roughness: 0.82 });
  }

  const fire = new THREE.PointLight(0xff8c45, 7, 5.5, 2);
  fire.name = 'interior:bakery:oven-light';
  fire.position.set(0, 1.72, -3.1);
  fire.castShadow = false;
  oven.add(fire);
  return oven;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function buildBakery(parent: THREE.Object3D, factory: PrimitiveFactory): THREE.Group {
  const group = addGroup(parent, 'interior:bakery');
  group.userData = { stop: 'bakery', theme: 'bakery' };

  const cream = 0xf6ead2;
  const rose = 0xc67d73;
  const roseDeep = 0xb2645c;
  const sage = 0x6f8b77;
  const copper = 0xb97646;
  const wood = 0x9c6d44;
  const woodDark = 0x6b4a2f;

  const mainTexture = canvasTexture(1280, 184, paintBakerySign);
  const dailyTexture = canvasTexture(640, 180, paintBakeryDaily);
  const menuTexture = canvasTexture(640, 400, paintBakeryMenu);
  const counterTexture = canvasTexture(768, 144, paintBakeryCounter);

  // --- Brick oven, copper kettle and wheat jug ----------------------------
  addBakeryOven(group, factory);
  const kettle = addGroup(group, 'interior:bakery:copper-kettle', -1.12, 2.5, -3.72);
  const kettleBody = addSphere(kettle, factory, 0.13, 14, 10, copper, 0, 0.13, 0, {
    roughness: 0.38,
    metalness: 0.62,
  });
  kettleBody.scale.set(1, 0.86, 1);
  addCyl(kettle, factory, 0.078, 0.098, 0.026, 14, 0xc48450, 0, 0.238, 0, {
    roughness: 0.36,
    metalness: 0.62,
  });
  addSphere(kettle, factory, 0.026, 8, 6, BRASS, 0, 0.265, 0, {
    roughness: 0.4,
    metalness: 0.45,
    castShadow: false,
  });
  const kettleSpout = addCone(kettle, factory, 0.04, 0.16, 8, copper, 0.15, 0.16, 0, {
    roughness: 0.38,
    metalness: 0.62,
  });
  kettleSpout.rotation.z = -0.95;
  const kettleHandle = addRing(kettle, factory, 0.095, 0.015, 0x4a3525, 0, 0.22, 0, {
    roughness: 0.7,
  });
  kettleHandle.name = 'interior:bakery:kettle-handle';

  const jug = addGroup(group, 'interior:bakery:wheat-jug', 1.12, 2.5, -3.7);
  addCyl(jug, factory, 0.052, 0.07, 0.2, 12, 0xd8c7a4, 0, 0.1, 0, { roughness: 0.86 });
  addCyl(jug, factory, 0.04, 0.052, 0.055, 12, 0xd8c7a4, 0, 0.225, 0, { roughness: 0.86 });
  addCyl(jug, factory, 0.046, 0.046, 0.02, 12, 0xb79c72, 0, 0.258, 0, { roughness: 0.86, castShadow: false });
  const jugHandle = addRing(jug, factory, 0.05, 0.013, 0xd8c7a4, 0.065, 0.15, 0, { roughness: 0.86 });
  jugHandle.rotation.y = 0.2;
  addWheatStalk(jug, factory, -0.02, 0.22, 0.015, 0.24, 0.16);
  addWheatStalk(jug, factory, 0.025, 0.22, -0.01, 0.21, -0.12);
  addWheatStalk(jug, factory, 0.0, 0.22, 0.035, 0.19, 0.05);

  // Loaves cooling on the hearth.
  addBoule(group, factory, -0.72, 1.04, -3.27, 0.108, 0xc88a4d, 0xf0d6a4, 0.35);
  addBoule(group, factory, -0.46, 1.04, -3.31, 0.086, 0xc88a4d, 0xf0d6a4, -0.2);
  addBaguette(group, factory, 0.62, 1.103, -3.28, 0.56, 0xcd914f, { yaw: 0.12 });
  addBaguette(group, factory, 0.7, 1.103, -3.31, 0.5, 0xcd914f, { yaw: -0.24 });

  // --- Back shelving flanking the oven ------------------------------------
  const breadPalette: ShelfPalette = {
    base: 0xdec8a4,
    back: 0xead8b7,
    wood,
    woodDark,
    trim: 0xc79a62,
    panel: sage,
    brass: BRASS,
  };
  const cakePalette: ShelfPalette = {
    base: 0xe5cab8,
    back: 0xf0e1c5,
    wood: 0x95653e,
    woodDark,
    trim: 0xd5a092,
    panel: rose,
    brass: BRASS,
  };
  const leftBack = buildBackShelfFrame(group, factory, -2.8, 2.9, breadPalette, 'interior:bakery:bread-shelves');
  const rightBack = buildBackShelfFrame(group, factory, 2.8, 2.9, cakePalette, 'interior:bakery:cake-shelves');
  const lb = leftBack.goods;
  const rb = rightBack.goods;
  const bz = leftBack.itemZ;

  // Left back shelves: breads, baskets, crocks and flour.
  addBasket(lb, factory, -3.95, 0.9, bz, 0.22, 0.18);
  addBoule(lb, factory, -3.95, 1.05, bz, 0.11, 0xc88a4d, 0xf0d6a4, 0.25);
  addFlourSack(lb, factory, -3.42, 0.9, bz, 0.56, 0.12, 0x4f7180);
  addBasket(lb, factory, -2.98, 0.9, bz, 0.2, 0.16);
  for (let index = 0; index < 3; index += 1) {
    const roll = addSphere(lb, factory, 0.06, 8, 6, 0xcf9555, -2.98 + (index - 1) * 0.09, 1.08, bz + (index % 2 === 0 ? -0.03 : 0.04), {
      roughness: 0.84,
    });
    roll.scale.set(1.15, 0.7, 0.95);
  }
  addCyl(lb, factory, 0.105, 0.125, 0.22, 12, 0xcdb48c, -2.52, 1.01, bz, { roughness: 0.9 });
  addCyl(lb, factory, 0.112, 0.112, 0.028, 12, 0xb99d72, -2.52, 1.13, bz, {
    roughness: 0.86,
    castShadow: false,
  });
  const backSpoon = addCyl(lb, factory, 0.012, 0.016, 0.24, 6, 0x9a7045, -2.44, 1.13, bz + 0.03, {
    roughness: 0.86,
  });
  backSpoon.rotation.z = -0.3;
  addBoule(lb, factory, -2.08, 0.9, bz, 0.115, 0xc88a4d, 0xf0d6a4, 0.35);
  addBoule(lb, factory, -1.86, 0.9, bz + 0.04, 0.085, 0xc88a4d, 0xf0d6a4, -0.2);
  addBox(lb, factory, 0.32, 0.18, 0.26, 0x8f603a, -1.62, 0.99, bz, { roughness: 0.82 });
  addBox(lb, factory, 0.36, 0.035, 0.3, 0x7a5232, -1.62, 1.096, bz, { roughness: 0.8 });
  addBox(lb, factory, 0.11, 0.03, 0.04, BRASS, -1.62, 1.13, bz + 0.13, {
    metalness: 0.68,
    roughness: 0.34,
    castShadow: false,
  });

  addBaguette(lb, factory, -3.93, 1.343, bz, 0.56, 0xcd914f, { yaw: 0.04 });
  addBoule(lb, factory, -3.45, 1.28, bz, 0.13, 0xc88a4d, 0xf0d6a4, 0.3);
  addBoule(lb, factory, -3.08, 1.28, bz + 0.03, 0.105, 0xc88a4d, 0xf0d6a4, -0.15);
  addBasket(lb, factory, -2.72, 1.28, bz, 0.18, 0.15);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lb, factory, 0.052, 8, 6, 0xcf9555, -2.8 + index * 0.085, 1.455, bz + (index % 2 === 0 ? -0.02 : 0.03), {
      roughness: 0.84,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addBaguette(lb, factory, -2.24, 1.343, bz, 0.46, 0xcd914f, { yaw: -0.06 });
  addBoule(lb, factory, -1.86, 1.28, bz, 0.115, 0xc88a4d, 0xf0d6a4, 0.2);
  addJar(lb, factory, -1.58, 1.28, bz, 0.065, 0.17, 0xd9a05c, BRASS);

  addBasket(lb, factory, -3.95, 1.73, bz, 0.19, 0.15);
  addBoule(lb, factory, -3.95, 1.86, bz, 0.105, 0xc88a4d, 0xf0d6a4, -0.2);
  addFlourSack(lb, factory, -3.46, 1.73, bz, 0.48, 0.12, 0x4f7180);
  addCinnamonRoll(lb, factory, -3.0, 1.73, bz, 0.2);
  addCinnamonRoll(lb, factory, -2.78, 1.73, bz + 0.03, -0.2);
  addPretzel(lb, factory, -2.38, 1.73, bz, 0.08);
  addPretzel(lb, factory, -2.13, 1.73, bz + 0.04, -0.14);
  addBoule(lb, factory, -1.82, 1.73, bz, 0.11, 0xc88a4d, 0xf0d6a4, 0.28);
  addJar(lb, factory, -1.56, 1.73, bz, 0.06, 0.16, 0xc98f4f, BRASS);

  addBoule(lb, factory, -3.94, 2.16, bz, 0.085, 0xc88a4d, 0xf0d6a4, 0.2);
  addJar(lb, factory, -3.62, 2.16, bz, 0.055, 0.12, 0xf0c45f, BRASS);
  addBoule(lb, factory, -3.28, 2.16, bz, 0.07, 0xc88a4d, 0xf0d6a4, -0.1);
  addBoule(lb, factory, -3.1, 2.16, bz + 0.05, 0.065, 0xc88a4d, 0xf0d6a4, 0.4);
  addBasket(lb, factory, -2.72, 2.16, bz, 0.14, 0.1);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lb, factory, 0.038, 7, 5, 0xd59c5c, -2.79 + index * 0.07, 2.29, bz + (index % 2 === 0 ? -0.02 : 0.025), {
      roughness: 0.84,
      castShadow: false,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addCyl(lb, factory, 0.075, 0.09, 0.14, 10, 0xcdb48c, -2.33, 2.23, bz, { roughness: 0.9 });
  addJar(lb, factory, -2.02, 2.16, bz, 0.055, 0.12, 0x8c3c33, BRASS);
  addBoule(lb, factory, -1.68, 2.16, bz, 0.075, 0xc88a4d, 0xf0d6a4, 0.3);

  // Right back shelves: cakes, tarts, jars and tea.
  addLayerCake(rb, factory, 1.75, 0.9, bz, 0);
  addLayerCake(rb, factory, 2.2, 0.9, bz, 1);
  addJar(rb, factory, 2.68, 0.9, bz, 0.085, 0.21, 0xd9a05c, BRASS);
  addTeapot(rb, factory, 3.18, 0.9, bz, 0x6f8c7e);
  addCyl(rb, factory, 0.075, 0.08, 0.012, 12, 0xf3e8d2, 3.48, 0.906, bz + 0.02, {
    roughness: 0.7,
    castShadow: false,
  });
  addCyl(rb, factory, 0.05, 0.04, 0.055, 10, 0xf3e8d2, 3.48, 0.94, bz + 0.02, { roughness: 0.7 });
  addBox(rb, factory, 0.4, 0.16, 0.3, 0xf3e6ca, 3.86, 0.98, bz, { roughness: 0.84 });
  addBox(rb, factory, 0.05, 0.17, 0.31, rose, 3.86, 0.98, bz, { roughness: 0.82, castShadow: false });
  addBox(rb, factory, 0.36, 0.13, 0.26, 0xe8b3a8, 3.86, 1.125, bz, { roughness: 0.84 });
  addBox(rb, factory, 0.045, 0.14, 0.27, cream, 3.86, 1.125, bz, { roughness: 0.82, castShadow: false });

  addLayerCake(rb, factory, 1.72, 1.28, bz, 2);
  addTart(rb, factory, 2.18, 1.28, bz, 0xf0c45f, 0xc94e46, 0.2);
  addTart(rb, factory, 2.4, 1.28, bz, 0xe5a19b, 0xc94e46, -0.15);
  addTart(rb, factory, 2.62, 1.28, bz, 0xf0c45f, 0xc94e46, 0.1);
  addJar(rb, factory, 2.96, 1.28, bz, 0.08, 0.19, 0xd9a05c, BRASS);
  addPie(rb, factory, 3.42, 1.28, bz, 0x8c3c33, 0.15);
  addLayerCake(rb, factory, 3.9, 1.28, bz, 1);

  addBox(rb, factory, 0.48, 0.022, 0.3, 0xf3e8d2, 1.8, 1.742, bz, { roughness: 0.78, castShadow: false });
  addCupcake(rb, factory, 1.66, 1.753, bz, 0xc97b72, 0xf7e8d0);
  addCupcake(rb, factory, 1.8, 1.753, bz, 0xd9a05c, 0xfbeedd);
  addCupcake(rb, factory, 1.94, 1.753, bz, 0x8e3d31, 0xf7e8d0);
  addJar(rb, factory, 2.3, 1.73, bz, 0.075, 0.18, 0xc99a68, BRASS);
  addTeapot(rb, factory, 2.82, 1.73, bz, 0xe5a19b);
  addCyl(rb, factory, 0.065, 0.07, 0.012, 12, 0xf3e8d2, 3.12, 1.736, bz, { roughness: 0.7, castShadow: false });
  addCyl(rb, factory, 0.045, 0.036, 0.05, 10, 0xf3e8d2, 3.12, 1.768, bz, { roughness: 0.7 });
  addLayerCake(rb, factory, 3.5, 1.73, bz, 0);
  addJar(rb, factory, 3.92, 1.73, bz, 0.07, 0.17, 0xc98f4f, BRASS);

  addJar(rb, factory, 1.72, 2.16, bz, 0.055, 0.12, 0xd9a05c, BRASS);
  addJar(rb, factory, 2.05, 2.16, bz, 0.055, 0.12, 0x8c3c33, BRASS);
  addLayerCake(rb, factory, 2.52, 2.16, bz, 2);
  addBox(rb, factory, 0.26, 0.16, 0.2, 0x3f6b59, 3.02, 2.24, bz, { roughness: 0.78 });
  addBox(rb, factory, 0.28, 0.03, 0.22, BRASS, 3.02, 2.335, bz, {
    metalness: 0.66,
    roughness: 0.36,
    castShadow: false,
  });
  addJar(rb, factory, 3.45, 2.16, bz, 0.055, 0.12, 0xf0c45f, BRASS);
  addTart(rb, factory, 3.82, 2.16, bz, 0xf0c45f, 0xc94e46, 0.15);

  // --- Main sign, daily plaque, chalkboard, copper moulds and clock --------
  addSign(group, factory, mainTexture, {
    name: 'interior:bakery:sign-main',
    x: 0,
    y: 2.95,
    z: -3.93,
    width: 4.24,
    height: 4.24 * (184 / 1280),
    board: 0x704d31,
    frame: BRASS,
    fallback: 0xf7ead0,
    fallbackInk: 0x583829,
    marginX: 0.14,
    marginY: 0.1,
    frameWidth: 0.055,
  });
  addSign(group, factory, dailyTexture, {
    name: 'interior:bakery:sign-daily',
    x: -3.3,
    y: 2.95,
    z: -3.93,
    width: 1.48,
    height: 1.48 * (180 / 640),
    board: 0x6b4a2f,
    frame: BRASS,
    fallback: 0xf8ecd5,
    fallbackInk: 0x593a2b,
    marginX: 0.1,
    marginY: 0.07,
    frameWidth: 0.05,
  });
  const moulds = addGroup(group, 'interior:bakery:copper-moulds', 3.3, 2.95, -3.93);
  addBox(moulds, factory, 1.28, 0.74, 0.06, 0x5b402b, 0, 0, -0.03, { roughness: 0.78 });
  addBox(moulds, factory, 1.14, 0.6, 0.025, 0xe9d8b7, 0, 0, 0.006, { roughness: 0.86 });
  for (const [mx, radius] of [[-0.37, 0.13], [0, 0.12], [0.37, 0.105]] as const) {
    const mould = addRing(moulds, factory, radius, 0.026, copper, mx, 0.02, 0.042, {
      metalness: 0.72,
      roughness: 0.32,
    });
    mould.name = 'interior:bakery:copper-mould';
    addSphere(moulds, factory, 0.04, 10, 8, copper, mx, 0.02, 0.044, {
      metalness: 0.72,
      roughness: 0.34,
      castShadow: false,
    });
    addBox(moulds, factory, 0.05, 0.1, 0.026, copper, mx, radius + 0.09, 0.04, {
      metalness: 0.72,
      roughness: 0.34,
      castShadow: false,
    });
    addBox(moulds, factory, 0.035, 0.06, 0.025, BRASS, mx, 0.285, 0.028, {
      metalness: 0.68,
      roughness: 0.36,
      castShadow: false,
    });
  }
  addSign(group, factory, menuTexture, {
    name: 'interior:bakery:menu-board',
    x: -4.915,
    y: 2.95,
    z: -0.52,
    rotationY: Math.PI / 2,
    width: 0.92,
    height: 0.92 * (400 / 640),
    board: 0x6b4a2f,
    frame: 0x8a6039,
    fallback: 0x263d35,
    fallbackInk: 0xf1e5c8,
    marginX: 0.12,
    marginY: 0.09,
    frameWidth: 0.05,
  });
  addWallClock(
    group,
    factory,
    4.93,
    2.95,
    0.55,
    -Math.PI / 2,
    { rim: BRASS, face: 0xf7ecd6, ink: 0x5a3b2c, accent: roseDeep },
    'interior:bakery:clock',
  );

  // --- Striped window valances and herb pots ------------------------------
  for (const winX of [-2.95, 2.95]) {
    const rod = addCyl(group, factory, 0.015, 0.015, 2.56, 8, BRASS, winX, 2.86, 3.81, {
      metalness: 0.7,
      roughness: 0.34,
      castShadow: false,
    });
    rod.rotation.z = Math.PI / 2;
    for (const side of [-1, 1]) {
      addSphere(group, factory, 0.04, 8, 6, BRASS, winX + side * 1.3, 2.86, 3.81, {
        metalness: 0.7,
        roughness: 0.32,
        castShadow: false,
      });
    }
    for (let index = 0; index < 9; index += 1) {
      const stripeX = winX + (index - 4) * 0.252;
      const stripeColor = index % 2 === 0 ? 0xc98077 : 0xf5e6c8;
      addBox(group, factory, 0.25, 0.25, 0.055, stripeColor, stripeX, 2.68, 3.84, {
        roughness: 0.84,
        castShadow: false,
      });
      const scallop = addCyl(group, factory, 0.125, 0.125, 0.055, 14, stripeColor, stripeX, 2.545, 3.825, {
        roughness: 0.84,
        castShadow: false,
      });
      scallop.rotation.x = Math.PI / 2;
    }
    for (const side of [-1, 1]) {
      const potX = winX + side * 0.74;
      addCyl(group, factory, 0.085, 0.065, 0.13, 10, 0xb9653f, potX, 1.26, 3.82, { roughness: 0.9 });
      addCyl(group, factory, 0.092, 0.092, 0.025, 10, 0xa85836, potX, 1.33, 3.82, { roughness: 0.88 });
      addCyl(group, factory, 0.074, 0.074, 0.018, 10, 0x5d4732, potX, 1.34, 3.82, {
        roughness: 0.95,
        castShadow: false,
      });
      for (let leaf = 0; leaf < 4; leaf += 1) {
        const foliage = factory.icosahedron(0.072, leaf % 2 === 0 ? 0x5f8255 : 0x789962, {
          roughness: 0.9,
          castShadow: false,
        });
        foliage.position.set(
          potX + Math.cos(leaf * 1.6) * 0.045,
          1.41 + (leaf % 2) * 0.045,
          3.82 + Math.sin(leaf * 1.6) * 0.04,
        );
        foliage.scale.set(0.85, 1.25, 0.85);
        group.add(foliage);
      }
    }
  }

  // --- Side shelving ------------------------------------------------------
  const left = buildSideShelfFrame(group, factory, -1, breadPalette, 'interior:bakery:bread-wall');
  const right = buildSideShelfFrame(group, factory, 1, cakePalette, 'interior:bakery:cake-wall');
  const lg = left.goods;
  const lx = left.itemX;
  const lf = left.facing;
  const rg = right.goods;
  const rx = right.itemX;
  const rf = right.facing;

  // Left wall: daily breads and baskets.
  addBasket(lg, factory, lx, 0.9, -2.12, 0.22, 0.18);
  addBoule(lg, factory, lx, 1.05, -2.12, 0.11, 0xc88a4d, 0xf0d6a4, 0.2);
  addBaguette(lg, factory, lx - 0.07, 0.963, -1.52, 0.56, 0xcd914f, { yaw: lf + 0.03 });
  addBaguette(lg, factory, lx + 0.07, 0.963, -1.54, 0.56, 0xcd914f, { yaw: lf - 0.02 });
  addFlourSack(lg, factory, lx, 0.9, -0.95, 0.58, lf + 0.08, 0x4f7180);
  const breadBox = addGroup(lg, 'interior:bakery:bread-box', lx, 0.9, -0.38);
  breadBox.rotation.y = lf;
  addBox(breadBox, factory, 0.44, 0.24, 0.32, 0x8f603a, 0, 0.12, 0, { roughness: 0.82 });
  addBox(breadBox, factory, 0.48, 0.04, 0.36, 0x7a5232, 0, 0.26, 0, { roughness: 0.8 });
  addBox(breadBox, factory, 0.14, 0.035, 0.045, BRASS, 0, 0.3, 0.02, {
    metalness: 0.68,
    roughness: 0.34,
    castShadow: false,
  });
  addCyl(lg, factory, 0.1, 0.12, 0.22, 12, 0xcdb48c, lx, 1.01, 0.28, { roughness: 0.9 });
  addCyl(lg, factory, 0.108, 0.108, 0.028, 12, 0xb99d72, lx, 1.13, 0.28, {
    roughness: 0.86,
    castShadow: false,
  });
  const sideSpoon = addCyl(lg, factory, 0.012, 0.016, 0.22, 6, 0x9a7045, lx + 0.02, 1.11, 0.34, {
    roughness: 0.86,
  });
  sideSpoon.rotation.z = 0.2;
  addBasket(lg, factory, lx, 0.9, 0.9, 0.2, 0.16);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.06, 8, 6, 0xcf9555, lx, 1.08, 0.9 + (index - 1) * 0.09, {
      roughness: 0.84,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addBasket(lg, factory, lx, 0.9, 1.5, 0.19, 0.16);
  addBoule(lg, factory, lx, 1.03, 1.5, 0.1, 0xc88a4d, 0xf0d6a4, 0.1);
  addBasket(lg, factory, lx, 0.9, 2.0, 0.16, 0.14);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.045, 7, 5, 0xd59c5c, lx, 1.05, 2.0 + (index - 1) * 0.07, {
      roughness: 0.84,
      castShadow: false,
    }).scale.set(1.15, 0.7, 0.95);
  }

  addBaguette(lg, factory, lx - 0.07, 1.343, -2.02, 0.58, 0xcd914f, { yaw: lf + 0.03 });
  addBaguette(lg, factory, lx + 0.07, 1.343, -2.04, 0.58, 0xcd914f, { yaw: lf - 0.04 });
  addBoule(lg, factory, lx, 1.28, -1.38, 0.125, 0xc88a4d, 0xf0d6a4, 0.25);
  addBoule(lg, factory, lx, 1.28, -1.02, 0.1, 0xc88a4d, 0xf0d6a4, -0.2);
  addBasket(lg, factory, lx, 1.28, -0.58, 0.18, 0.15);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.052, 8, 6, 0xcf9555, lx, 1.455, -0.58 + (index - 1) * 0.085, {
      roughness: 0.84,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addCinnamonRoll(lg, factory, lx, 1.28, -0.06, lf);
  addCinnamonRoll(lg, factory, lx, 1.28, 0.12, lf);
  addPretzel(lg, factory, lx, 1.28, 0.55, lf);
  addBoule(lg, factory, lx, 1.28, 1.02, 0.105, 0xc88a4d, 0xf0d6a4, 0.15);
  addBaguette(lg, factory, lx, 1.343, 1.48, 0.48, 0xcd914f, { yaw: lf - 0.04 });
  addBasket(lg, factory, lx, 1.28, 1.92, 0.15, 0.13);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.045, 7, 5, 0xd59c5c, lx, 1.43, 1.92 + (index - 1) * 0.07, {
      roughness: 0.84,
      castShadow: false,
    }).scale.set(1.15, 0.7, 0.95);
  }

  addFlourSack(lg, factory, lx, 1.73, -2.06, 0.48, lf + 0.08, 0x4f7180);
  addBoule(lg, factory, lx, 1.73, -1.55, 0.12, 0xc88a4d, 0xf0d6a4, 0.2);
  addBoule(lg, factory, lx, 1.73, -1.2, 0.1, 0xc88a4d, 0xf0d6a4, -0.25);
  addBasket(lg, factory, lx, 1.73, -0.72, 0.18, 0.15);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.052, 8, 6, 0xcf9555, lx, 1.905, -0.72 + (index - 1) * 0.085, {
      roughness: 0.84,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addCinnamonRoll(lg, factory, lx, 1.73, -0.26, lf);
  addCinnamonRoll(lg, factory, lx, 1.73, -0.08, lf);
  addPretzel(lg, factory, lx, 1.73, 0.28, lf);
  addBoule(lg, factory, lx, 1.73, 0.68, 0.105, 0xc88a4d, 0xf0d6a4, 0.1);
  addBaguette(lg, factory, lx, 1.793, 1.1, 0.48, 0xcd914f, { yaw: lf + 0.03 });
  addBasket(lg, factory, lx, 1.73, 1.58, 0.16, 0.13);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.045, 7, 5, 0xd59c5c, lx, 1.88, 1.58 + (index - 1) * 0.07, {
      roughness: 0.84,
      castShadow: false,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addJar(lg, factory, lx, 1.73, 1.98, 0.06, 0.17, 0xd9a05c, BRASS, lf);

  addBoule(lg, factory, lx, 2.16, -2.08, 0.085, 0xc88a4d, 0xf0d6a4, 0.2);
  addJar(lg, factory, lx, 2.16, -1.76, 0.055, 0.12, 0xf0c45f, BRASS, lf);
  addBoule(lg, factory, lx, 2.16, -1.4, 0.078, 0xc88a4d, 0xf0d6a4, -0.1);
  addCyl(lg, factory, 0.07, 0.085, 0.13, 10, 0xcdb48c, lx, 2.225, -1.05, { roughness: 0.9 });
  addCinnamonRoll(lg, factory, lx, 2.16, -0.68, lf);
  addBasket(lg, factory, lx, 2.16, -0.32, 0.14, 0.1);
  for (let index = 0; index < 3; index += 1) {
    addSphere(lg, factory, 0.038, 7, 5, 0xd59c5c, lx, 2.29, -0.32 + (index - 1) * 0.06, {
      roughness: 0.84,
      castShadow: false,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addJar(lg, factory, lx, 2.16, 0.04, 0.055, 0.12, 0x8c3c33, BRASS, lf);
  addBoule(lg, factory, lx, 2.16, 0.4, 0.072, 0xc88a4d, 0xf0d6a4, 0.3);
  addBox(lg, factory, 0.2, 0.11, 0.12, 0x8f603a, lx, 2.215, 0.78, { roughness: 0.82 });
  addBasket(lg, factory, lx, 2.16, 1.16, 0.13, 0.1);
  for (let index = 0; index < 2; index += 1) {
    addSphere(lg, factory, 0.04, 7, 5, 0xd59c5c, lx, 2.28, 1.16 + (index - 0.5) * 0.07, {
      roughness: 0.84,
      castShadow: false,
    }).scale.set(1.15, 0.7, 0.95);
  }
  addJar(lg, factory, lx, 2.16, 1.52, 0.055, 0.12, 0xd9a05c, BRASS, lf);
  addBoule(lg, factory, lx, 2.16, 1.85, 0.075, 0xc88a4d, 0xf0d6a4, 0.1);

  // Right wall: cakes, tarts, cookies and tea things.
  addLayerCake(rg, factory, rx, 0.9, -2.08, 0, rf);
  addJar(rg, factory, rx, 0.9, -1.52, 0.085, 0.21, 0xd9a05c, BRASS, rf);
  addBox(rg, factory, 0.5, 0.025, 0.4, 0xf0e2c8, rx, 0.9125, -0.86, { roughness: 0.78, castShadow: false });
  addTeapot(rg, factory, rx, 0.925, -0.92, 0x6f8c7e, rf);
  addCyl(rg, factory, 0.07, 0.08, 0.012, 12, 0xf3e8d2, rx, 0.937, -0.73, {
    roughness: 0.7,
    castShadow: false,
  });
  addCyl(rg, factory, 0.05, 0.04, 0.055, 10, 0xf3e8d2, rx, 0.972, -0.73, { roughness: 0.7 });
  addBox(rg, factory, 0.4, 0.16, 0.34, 0xf3e6ca, rx, 0.98, -0.25, { roughness: 0.84 });
  addBox(rg, factory, 0.41, 0.17, 0.05, rose, rx, 0.98, -0.25, { roughness: 0.82, castShadow: false });
  addBox(rg, factory, 0.34, 0.13, 0.3, 0xe8b3a8, rx, 1.126, -0.25, { roughness: 0.84 });
  addBox(rg, factory, 0.35, 0.14, 0.045, cream, rx, 1.126, -0.25, { roughness: 0.82, castShadow: false });
  addLayerCake(rg, factory, rx, 0.9, 0.48, 2, rf);
  addJar(rg, factory, rx, 0.9, 1.02, 0.085, 0.21, 0xc99a68, BRASS, rf);
  addBox(rg, factory, 0.44, 0.022, 0.34, 0xf3e8d2, rx, 0.911, 1.56, { roughness: 0.78, castShadow: false });
  addCupcake(rg, factory, rx, 0.922, 1.44, 0xc97b72, 0xf7e8d0, rf);
  addCupcake(rg, factory, rx, 0.922, 1.56, 0xd9a05c, 0xfbeedd, rf);
  addCupcake(rg, factory, rx, 0.922, 1.68, 0x8e3d31, 0xf7e8d0, rf);
  addJar(rg, factory, rx, 0.9, 2.02, 0.07, 0.18, 0xf0c45f, BRASS, rf);

  addLayerCake(rg, factory, rx, 1.28, -2.08, 2, rf);
  addBox(rg, factory, 0.4, 0.02, 0.38, 0xf3e8d2, rx, 1.29, -1.34, { roughness: 0.78, castShadow: false });
  addTart(rg, factory, rx, 1.3, -1.55, 0xf0c45f, 0xc94e46, rf + 0.2);
  addTart(rg, factory, rx, 1.3, -1.34, 0xe5a19b, 0xc94e46, rf - 0.15);
  addTart(rg, factory, rx, 1.3, -1.13, 0xf0c45f, 0xc94e46, rf + 0.1);
  addJar(rg, factory, rx, 1.28, -0.78, 0.08, 0.19, 0xd9a05c, BRASS, rf);
  addPie(rg, factory, rx, 1.28, -0.34, 0x8c3c33, rf + 0.15);
  addLayerCake(rg, factory, rx, 1.28, 0.14, 0, rf);
  addCupcake(rg, factory, rx, 1.28, 0.62, 0x8e3d31, 0xfbeedd, rf);
  addCupcake(rg, factory, rx, 1.28, 0.8, 0xd9a05c, 0xf7e8d0, rf);
  addJar(rg, factory, rx, 1.28, 1.2, 0.07, 0.17, 0xc98f4f, BRASS, rf);
  addLayerCake(rg, factory, rx, 1.28, 1.66, 1, rf);
  addTart(rg, factory, rx, 1.28, 2.02, 0xf0c45f, 0xc94e46, rf);

  addTeapot(rg, factory, rx, 1.73, -2.04, 0xe5a19b, rf);
  addCyl(rg, factory, 0.07, 0.08, 0.012, 12, 0xf3e8d2, rx, 1.742, -1.66, {
    roughness: 0.7,
    castShadow: false,
  });
  addCyl(rg, factory, 0.05, 0.04, 0.055, 10, 0xf3e8d2, rx, 1.777, -1.66, { roughness: 0.7 });
  addJar(rg, factory, rx, 1.73, -1.36, 0.075, 0.18, 0xd9a05c, BRASS, rf);
  addLayerCake(rg, factory, rx, 1.73, -0.92, 0, rf);
  addBox(rg, factory, 0.4, 0.02, 0.34, 0xf3e8d2, rx, 1.74, -0.42, { roughness: 0.78, castShadow: false });
  addCupcake(rg, factory, rx, 1.752, -0.52, 0xc97b72, 0xf7e8d0, rf);
  addCupcake(rg, factory, rx, 1.752, -0.34, 0xe5a19b, 0xfbeedd, rf);
  addPie(rg, factory, rx, 1.73, 0.02, 0x8c3c33, rf);
  addJar(rg, factory, rx, 1.73, 0.48, 0.07, 0.17, 0xc98f4f, BRASS, rf);
  addLayerCake(rg, factory, rx, 1.73, 0.94, 2, rf);
  addJar(rg, factory, rx, 1.73, 1.38, 0.06, 0.17, 0xd9a05c, BRASS, rf);
  addLayerCake(rg, factory, rx, 1.73, 1.78, 1, rf);
  addTart(rg, factory, rx, 1.73, 2.06, 0xf0c45f, 0xc94e46, rf);

  addJar(rg, factory, rx, 2.16, -2.08, 0.055, 0.12, 0xf0c45f, BRASS, rf);
  addJar(rg, factory, rx, 2.16, -1.76, 0.055, 0.12, 0xd9a05c, BRASS, rf);
  addTart(rg, factory, rx, 2.16, -1.38, 0xf0c45f, 0xc94e46, rf);
  addTart(rg, factory, rx, 2.16, -1.12, 0xe5a19b, 0xc94e46, rf);
  addLayerCake(rg, factory, rx, 2.16, -0.62, 0, rf);
  addJar(rg, factory, rx, 2.16, -0.12, 0.055, 0.12, 0x8c3c33, BRASS, rf);
  addBox(rg, factory, 0.28, 0.15, 0.22, 0x3f6b59, rx, 2.235, 0.36, { roughness: 0.78 });
  addBox(rg, factory, 0.3, 0.03, 0.24, BRASS, rx, 2.33, 0.36, {
    metalness: 0.66,
    roughness: 0.36,
    castShadow: false,
  });
  addLayerCake(rg, factory, rx, 2.16, 0.82, 1, rf);
  addJar(rg, factory, rx, 2.16, 1.3, 0.055, 0.12, 0xc98f4f, BRASS, rf);
  addBox(rg, factory, 0.28, 0.14, 0.22, 0x8e3d31, rx, 2.23, 1.68, { roughness: 0.78 });
  addBox(rg, factory, 0.3, 0.03, 0.24, BRASS, rx, 2.325, 1.68, {
    metalness: 0.66,
    roughness: 0.36,
    castShadow: false,
  });
  addJar(rg, factory, rx, 2.16, 2.06, 0.05, 0.11, 0xd9a05c, BRASS, rf);

  // --- Counter dressing ----------------------------------------------------
  const counterDressing = addGroup(group, 'interior:bakery:counter-dressing');
  addBox(counterDressing, factory, 4.06, 0.68, 0.035, 0xc68177, 0, 0.58, -1.978, { roughness: 0.74 });
  for (let index = 0; index < 13; index += 1) {
    addBox(counterDressing, factory, 0.022, 0.6, 0.025, 0xf2e4c7, -1.86 + index * 0.31, 0.58, -1.955, {
      roughness: 0.76,
      castShadow: false,
    });
  }
  addBox(counterDressing, factory, 4.1, 0.055, 0.04, cream, 0, 0.915, -1.95, { roughness: 0.74 });
  addBox(counterDressing, factory, 4.1, 0.055, 0.04, cream, 0, 0.235, -1.95, { roughness: 0.74 });
  for (const side of [-1, 1]) {
    addBox(counterDressing, factory, 0.055, 0.7, 0.04, cream, side * 1.995, 0.58, -1.95, { roughness: 0.74 });
    const stud = addBox(counterDressing, factory, 0.09, 0.09, 0.02, BRASS, side * 1.46, 0.58, -1.945, {
      metalness: 0.68,
      roughness: 0.36,
      castShadow: false,
    });
    stud.rotation.z = Math.PI / 4;
  }
  addSign(group, factory, counterTexture, {
    name: 'interior:bakery:counter-sign',
    x: 0,
    y: 0.6,
    z: -1.9,
    width: 1.55,
    height: 1.55 * (144 / 768),
    board: 0xe9d7b8,
    frame: BRASS,
    fallback: 0xf8ecd5,
    fallbackInk: 0xb06058,
    depth: 0.05,
    marginX: 0.06,
    marginY: 0.045,
    frameWidth: 0.035,
  });

  // The glass pastry case, left of the service bell.
  const pastryCase = addGroup(group, 'interior:bakery:pastry-case', -1.25, COUNTER_TOP, -2.37);
  addBox(pastryCase, factory, 1.6, 0.075, 0.56, 0x8f603a, 0, 0.0375, 0, { roughness: 0.8 });
  addBox(pastryCase, factory, 1.5, 0.02, 0.46, 0xf4e9d3, 0, 0.085, 0, { roughness: 0.84, castShadow: false });
  const caseGlass = factory.standard(0xdcebe7, {
    roughness: 0.12,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const glassPane = (width: number, height: number, depth: number, gx: number, gy: number, gz: number): void => {
    const pane = factory.mesh(factory.boxGeometry(width, height, depth), caseGlass, {
      castShadow: false,
      receiveShadow: false,
    });
    pane.position.set(gx, gy, gz);
    pastryCase.add(pane);
  };
  glassPane(1.54, 0.44, 0.016, 0, 0.3, 0.265);
  glassPane(1.54, 0.44, 0.016, 0, 0.3, -0.265);
  glassPane(0.016, 0.44, 0.52, -0.77, 0.3, 0);
  glassPane(0.016, 0.44, 0.52, 0.77, 0.3, 0);
  glassPane(1.56, 0.016, 0.54, 0, 0.52, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(pastryCase, factory, 0.034, 0.46, 0.034, BRASS, sx * 0.78, 0.3, sz * 0.27, {
        metalness: 0.7,
        roughness: 0.32,
        castShadow: false,
      });
    }
    addBox(pastryCase, factory, 0.034, 0.034, 0.56, BRASS, sx * 0.79, 0.525, 0, {
      metalness: 0.7,
      roughness: 0.32,
      castShadow: false,
    });
  }
  for (const sz of [-1, 1]) {
    addBox(pastryCase, factory, 1.6, 0.034, 0.034, BRASS, 0, 0.525, sz * 0.27, {
      metalness: 0.7,
      roughness: 0.32,
      castShadow: false,
    });
    addBox(pastryCase, factory, 1.56, 0.03, 0.03, 0x6b4a2f, 0, 0.08, sz * 0.275, { roughness: 0.78, castShadow: false });
  }
  addCroissant(pastryCase, factory, -0.56, 0.095, -0.12, 0.82, 0.25);
  addCroissant(pastryCase, factory, -0.29, 0.095, -0.11, 0.82, -0.15);
  addCroissant(pastryCase, factory, -0.58, 0.095, 0.11, 0.78, 0.45);
  addCroissant(pastryCase, factory, -0.32, 0.095, 0.12, 0.78, -0.35);
  addCroissant(pastryCase, factory, -0.08, 0.095, 0.02, 0.72, 0.1);
  for (const px of [0.18, 0.44]) {
    addBox(pastryCase, factory, 0.21, 0.07, 0.11, 0xd99c55, px, 0.132, -0.13, { roughness: 0.82 });
    addBox(pastryCase, factory, 0.21, 0.018, 0.11, 0x5b3a2a, px, 0.176, -0.13, { roughness: 0.82, castShadow: false });
    addBox(pastryCase, factory, 0.05, 0.023, 0.112, 0xf0c98d, px - 0.055, 0.176, -0.13, { roughness: 0.84, castShadow: false });
    addBox(pastryCase, factory, 0.05, 0.023, 0.112, 0xf0c98d, px + 0.055, 0.176, -0.13, { roughness: 0.84, castShadow: false });
  }
  addTart(pastryCase, factory, 0.18, 0.095, 0.12, 0xf0c45f, 0xc94e46);
  addTart(pastryCase, factory, 0.46, 0.095, 0.12, 0xe5a19b, 0xc94e46);
  const priceCard = addBox(pastryCase, factory, 0.16, 0.09, 0.014, 0xf7ecd6, -0.07, 0.155, 0.21, {
    roughness: 0.86,
    castShadow: false,
  });
  priceCard.rotation.x = -0.28;
  const priceLine = addBox(pastryCase, factory, 0.1, 0.012, 0.008, 0x8a6a4c, -0.07, 0.16, 0.2, {
    castShadow: false,
  });
  priceLine.rotation.x = -0.28;

  // Paper bags and the service bell in the clear centre of the counter.
  for (let index = 0; index < 3; index += 1) {
    const bag = addBox(group, factory, 0.34 - index * 0.012, 0.024, 0.24, index % 2 === 0 ? 0xd8b384 : 0xcfaa7a, -0.16 + index * 0.01, COUNTER_TOP + 0.012 + index * 0.026, -2.68, {
      roughness: 0.92,
    });
    bag.rotation.y = index % 2 === 0 ? 0.07 : -0.05;
  }
  const bell = addGroup(group, 'interior:bakery:service-bell', 0.28, COUNTER_TOP, -2.16);
  addCyl(bell, factory, 0.1, 0.12, 0.03, 16, 0x4b3525, 0, 0.015, 0, { roughness: 0.7 });
  addCyl(bell, factory, 0.085, 0.105, 0.025, 16, BRASS, 0, 0.042, 0, { metalness: 0.7, roughness: 0.32 });
  const bellDome = addSphere(bell, factory, 0.08, 14, 10, BRASS, 0, 0.085, 0, { metalness: 0.72, roughness: 0.28 });
  bellDome.scale.set(1, 0.75, 1);
  addCyl(bell, factory, 0.015, 0.02, 0.04, 8, BRASS, 0, 0.155, 0, {
    metalness: 0.7,
    roughness: 0.3,
    castShadow: false,
  });
  addSphere(bell, factory, 0.024, 10, 8, BRASS, 0, 0.18, 0, {
    metalness: 0.7,
    roughness: 0.3,
    castShadow: false,
  });

  addCashRegister(group, factory, 0.78, COUNTER_TOP, -2.54, 0.05);
  addCakePedestal(group, factory, 1.35, COUNTER_TOP, -2.34, 0.12);
  addBasket(group, factory, 1.97, COUNTER_TOP, -2.67, 0.2, 0.22);
  addBaguette(group, factory, 1.97, COUNTER_TOP + 0.27, -2.67, 0.66, 0xcd914f, { yaw: 0.35, lean: -1.02 });
  addBaguette(group, factory, 1.93, COUNTER_TOP + 0.27, -2.72, 0.62, 0xcd914f, { yaw: 0.8, lean: -0.94 });
  addBaguette(group, factory, 2.01, COUNTER_TOP + 0.27, -2.63, 0.64, 0xcd914f, { yaw: 0.02, lean: -1.08 });
  const counterJug = addGroup(group, 'interior:bakery:counter-jug', 2.08, COUNTER_TOP, -2.16);
  addCyl(counterJug, factory, 0.055, 0.075, 0.17, 12, 0xd8c7a4, 0, 0.085, 0, { roughness: 0.86 });
  addCyl(counterJug, factory, 0.043, 0.055, 0.05, 12, 0xd8c7a4, 0, 0.195, 0, { roughness: 0.86 });
  const counterJugHandle = addRing(counterJug, factory, 0.05, 0.013, 0xd8c7a4, 0.06, 0.13, 0, { roughness: 0.86 });
  counterJugHandle.rotation.y = 0.25;
  addWheatStalk(counterJug, factory, 0.0, 0.19, 0.02, 0.22, 0.16);
  addWheatStalk(counterJug, factory, 0.025, 0.19, -0.015, 0.19, -0.12);

  // --- Entrance basket, flour sack, potted herb and gingham runner --------
  addBasket(group, factory, 4.55, 0, 3.32, 0.27, 0.3);
  addBaguette(group, factory, 4.55, 0.34, 3.32, 0.68, 0xcd914f, { yaw: 0.45, lean: -1.02 });
  addBaguette(group, factory, 4.51, 0.33, 3.3, 0.64, 0xcd914f, { yaw: 0.82, lean: -0.92 });
  addBaguette(group, factory, 4.6, 0.33, 3.34, 0.65, 0xcd914f, { yaw: 0.12, lean: -1.1 });
  addFlourSack(group, factory, 4.68, 0, 3.78, 0.7, -1.2, 0x4f7180);

  const plant = addGroup(group, 'interior:bakery:herb-pot', -4.5, 0, 3.42);
  addCyl(plant, factory, 0.18, 0.14, 0.3, 12, 0xb9653f, 0, 0.15, 0, { roughness: 0.9 });
  addCyl(plant, factory, 0.195, 0.195, 0.045, 12, 0xa85836, 0, 0.32, 0, { roughness: 0.88 });
  addCyl(plant, factory, 0.155, 0.155, 0.02, 12, 0x5d4732, 0, 0.34, 0, { roughness: 0.95, castShadow: false });
  addCyl(plant, factory, 0.022, 0.03, 0.34, 8, 0x6b5a3a, 0, 0.51, 0, { roughness: 0.9 });
  const foliageA = factory.icosahedron(0.21, 0x5b7e53, { roughness: 0.9 });
  foliageA.position.set(0, 0.74, 0);
  foliageA.scale.set(1, 1.15, 1);
  plant.add(foliageA);
  const foliageB = factory.icosahedron(0.16, 0x729361, { roughness: 0.9 });
  foliageB.position.set(-0.17, 0.66, 0.06);
  plant.add(foliageB);
  const foliageC = factory.icosahedron(0.15, 0x4f724b, { roughness: 0.9 });
  foliageC.position.set(0.16, 0.68, -0.06);
  plant.add(foliageC);

  const runner = addGroup(group, 'interior:bakery:runner');
  addBox(runner, factory, 1.76, 0.014, 4.12, 0xf0dfbe, 0, 0.008, 1.01, {
    roughness: 0.96,
    castShadow: false,
  });
  for (const x of [-0.82, -0.56, 0, 0.56, 0.82]) {
    addBox(runner, factory, x === -0.82 || x === 0.82 ? 0.12 : 0.28, 0.016, 4.0, 0xc57a70, x, 0.011, 1.01, {
      roughness: 0.95,
      castShadow: false,
    });
  }
  for (const z of [-0.38, 1.0, 2.38]) {
    addBox(runner, factory, 1.7, 0.016, 0.28, 0xc57a70, 0, 0.012, z, {
      roughness: 0.95,
      castShadow: false,
    });
  }
  for (let index = -4; index <= 4; index += 1) {
    for (const end of [-1, 1]) {
      addBox(runner, factory, 0.05, 0.012, 0.12, 0xf0dfbe, index * 0.19, 0.007, 1.01 + end * 2.12, {
        castShadow: false,
      });
    }
  }

  return group;
}

export function buildInterior(
  scene: THREE.Scene,
  factory: PrimitiveFactory,
  bag: DisposableBag,
): (stop: string | null) => void {
  const root = new THREE.Group();
  root.name = 'interior';
  root.position.set(INTERIOR_CENTER.x, INTERIOR_CENTER.y, INTERIOR_CENTER.z);
  root.visible = false;
  root.userData = {
    kind: 'interior',
    center: { x: INTERIOR_CENTER.x, y: INTERIOR_CENTER.y, z: INTERIOR_CENTER.z },
    floorY: INTERIOR_FLOOR_Y,
    eyeY: INTERIOR_EYE_Y,
    walls: { ...INTERIOR_WALL_BOUNDS },
    walkable: { ...INTERIOR_WALKABLE },
    spawn: { x: INTERIOR_SPAWN.x, z: INTERIOR_SPAWN.z, yaw: INTERIOR_SPAWN.yaw },
    exit: { x: INTERIOR_EXIT.x, z: INTERIOR_EXIT.z },
    deliveryCounter: { x: INTERIOR_COUNTER.x, z: INTERIOR_COUNTER.z },
    stops: [...INTERIOR_STOPS],
    activeStop: null as InteriorStop | null,
  };

  buildRoomShell(root, factory);
  const shell = root.getObjectByName('interior:shell') as THREE.Group;
  const postOffice = buildPostOffice(root, factory);
  const bakery = buildBakery(root, factory);
  // Batch each layer into itself so the visibility switch still controls it.
  for (const layer of [shell, postOffice, bakery]) {
    batchScenery(layer, [layer], bag);
  }
  postOffice.visible = false;
  bakery.visible = false;
  shell.visible = false;

  // Invisible anchors for the teleport / walking layer.
  const spawn = new THREE.Object3D();
  spawn.name = 'interior:spawn';
  spawn.position.set(INTERIOR_SPAWN.x, 0, INTERIOR_SPAWN.z);
  spawn.userData = {
    role: 'spawn',
    local: { x: INTERIOR_SPAWN.x, y: 0, z: INTERIOR_SPAWN.z },
    yaw: INTERIOR_SPAWN.yaw,
    facing: '-Z',
    eyeY: INTERIOR_EYE_Y,
  };
  root.add(spawn);

  const spawnEye = new THREE.Object3D();
  spawnEye.name = 'interior:spawn-eye';
  spawnEye.position.set(INTERIOR_SPAWN.x, EYE_LOCAL_Y, INTERIOR_SPAWN.z);
  spawnEye.userData = { role: 'camera-eye', localY: EYE_LOCAL_Y, worldY: INTERIOR_EYE_Y };
  root.add(spawnEye);

  const exit = new THREE.Object3D();
  exit.name = 'interior:exit';
  exit.position.set(INTERIOR_EXIT.x, 0, INTERIOR_EXIT.z);
  exit.userData = { role: 'exit', local: { x: INTERIOR_EXIT.x, z: INTERIOR_EXIT.z }, direction: 'south' };
  root.add(exit);

  const counterTop = new THREE.Object3D();
  counterTop.name = 'interior:counter-top';
  counterTop.position.set(INTERIOR_COUNTER.x, COUNTER_TOP, INTERIOR_COUNTER.z);
  counterTop.userData = {
    role: 'delivery-counter',
    local: { x: INTERIOR_COUNTER.x, z: INTERIOR_COUNTER.z },
    topY: COUNTER_TOP,
    worldTopY: INTERIOR_FLOOR_Y + COUNTER_TOP,
  };
  root.add(counterTop);

  const walkable = new THREE.Object3D();
  walkable.name = 'interior:walkable';
  walkable.position.set(0, 0, 0);
  walkable.userData = { role: 'walkable-bounds', ...INTERIOR_WALKABLE };
  root.add(walkable);

  scene.add(root);
  return (stop: string | null) => {
    const next: InteriorStop | null = stop === 'post-office' || stop === 'bakery' ? stop : null;
    root.userData.activeStop = next;
    root.visible = next !== null;
    shell.visible = next !== null;
    postOffice.visible = next === 'post-office';
    bakery.visible = next === 'bakery';
  };
}
