import * as THREE from 'three';

export interface LabelTexture {
  readonly texture: THREE.CanvasTexture;
  /** width / height of the generated canvas, for sizing label quads. */
  readonly aspect: number;
}

const FONT_STACK = '"Segoe UI", "Trebuchet MS", "Verdana", system-ui, sans-serif';

function createCanvasContext(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to create a 2D canvas context for generated textures.');
  return context;
}

function finishTexture(context: CanvasRenderingContext2D, anisotropy: number): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(context.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function roundedRect(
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

/**
 * Rounded dark label plate with a bold destination name and a small accent
 * kicker line. Rendered with system fonts only — no external assets needed.
 */
export function createLabelTexture(
  name: string,
  accent: string,
  kicker: string,
  anisotropy = 4,
): LabelTexture {
  const width = 768;
  const height = 192;
  const context = createCanvasContext(width, height);
  const label = name.toUpperCase();

  context.clearRect(0, 0, width, height);
  roundedRect(context, 8, 8, width - 16, height - 16, 38);
  context.fillStyle = 'rgba(9, 23, 31, 0.9)';
  context.fill();
  context.lineWidth = 7;
  context.strokeStyle = accent;
  context.stroke();

  // Accent diamond on the left.
  context.save();
  context.translate(66, height / 2);
  context.rotate(Math.PI / 4);
  context.fillStyle = accent;
  context.fillRect(-19, -19, 38, 38);
  context.restore();

  let fontSize = 78;
  context.font = `800 ${fontSize}px ${FONT_STACK}`;
  const maxWidth = width - 168;
  while (fontSize > 40 && context.measureText(label).width > maxWidth) {
    fontSize -= 4;
    context.font = `800 ${fontSize}px ${FONT_STACK}`;
  }

  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillStyle = '#f5fbff';
  context.fillText(label, 112, height / 2 - 20);

  context.font = `600 27px ${FONT_STACK}`;
  context.fillStyle = accent;
  context.fillText(kicker.toUpperCase(), 112, height / 2 + 42);

  return { texture: finishTexture(context, anisotropy), aspect: width / height };
}

/** Soft radial blob used for contact shadows under the cart and markers. */
export function createBlobShadowTexture(): THREE.CanvasTexture {
  const context = createCanvasContext(128, 128);
  const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(6, 16, 20, 0.6)');
  gradient.addColorStop(0.55, 'rgba(6, 16, 20, 0.32)');
  gradient.addColorStop(1, 'rgba(6, 16, 20, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return finishTexture(context, 2);
}

/** White radial glow; tinted per material so one texture serves sun, beacons, etc. */
export function createGlowTexture(): THREE.CanvasTexture {
  const context = createCanvasContext(128, 128);
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  gradient.addColorStop(0.35, 'rgba(255, 255, 255, 0.45)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return finishTexture(context, 2);
}

/** Repeating chevrons that point along +U; the route material scrolls them. */
export function createChevronTexture(anisotropy = 4): THREE.CanvasTexture {
  const context = createCanvasContext(128, 64);
  context.clearRect(0, 0, 128, 64);
  context.strokeStyle = '#ffffff';
  context.lineWidth = 15;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(30, 10);
  context.lineTo(92, 32);
  context.lineTo(30, 54);
  context.stroke();

  const texture = finishTexture(context, anisotropy);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}
