/**
 * Procedural materials for the test environment.
 *
 * Visual clarity over polish: a light panel texture with a grid (so motion
 * and rotation are easy to perceive) tinted per direction. Each of the six
 * world directions has its own colour + symbol. That is the navigation
 * language of the prototype — directions are identified by colour/symbol,
 * never by "up"/"down"/"floor"/"ceiling", because none of those exist here.
 */

import * as THREE from 'three';

export type FaceId = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';

export interface DirectionIdentity {
  face: FaceId;
  /** Display name, e.g. "+X". Coordinate names only — no up/down. */
  label: string;
  symbol: string;
  /** Saturated accent colour (trim, guide strips, signs). */
  accent: number;
  /** Muted wall tint. */
  wall: number;
}

export const DIRECTIONS: Record<FaceId, DirectionIdentity> = {
  px: { face: 'px', label: '+X', symbol: '▲', accent: 0xffa726, wall: 0x8a6a4a },
  nx: { face: 'nx', label: '−X', symbol: '●', accent: 0x26c6da, wall: 0x4a6a72 },
  py: { face: 'py', label: '+Y', symbol: '◆', accent: 0xab7df8, wall: 0x655a7d },
  ny: { face: 'ny', label: '−Y', symbol: '■', accent: 0x66d17a, wall: 0x4f7057 },
  pz: { face: 'pz', label: '+Z', symbol: '✚', accent: 0xf06292, wall: 0x7d5566 },
  nz: { face: 'nz', label: '−Z', symbol: '⬢', accent: 0x5c8dff, wall: 0x4d5d85 },
};

/** Neutral structure colour for obstacles/beams. */
export const STRUCTURE_COLOR = 0x9aa3ad;
export const DARK_STRUCTURE_COLOR = 0x5b636d;

let panelTexture: THREE.CanvasTexture | undefined;

function getPanelTexture(): THREE.CanvasTexture {
  if (panelTexture) return panelTexture;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for panel texture');

  ctx.fillStyle = '#cfd6dd';
  ctx.fillRect(0, 0, size, size);

  // Subtle deterministic speckle so large panels are not perfectly flat.
  let seed = 1234567;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < 900; i++) {
    const shade = 185 + Math.floor(rand() * 45);
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 9})`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Panel grid: one texture tile = one 2 m panel.
  ctx.strokeStyle = 'rgba(40,48,58,0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, size - 3, size - 3);
  ctx.strokeStyle = 'rgba(40,48,58,0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  // Corner rivets.
  ctx.fillStyle = 'rgba(40,48,58,0.6)';
  for (const [x, y] of [
    [18, 18],
    [size - 18, 18],
    [18, size - 18],
    [size - 18, size - 18],
  ] as const) {
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  panelTexture = new THREE.CanvasTexture(canvas);
  panelTexture.wrapS = THREE.RepeatWrapping;
  panelTexture.wrapT = THREE.RepeatWrapping;
  panelTexture.colorSpace = THREE.SRGBColorSpace;
  panelTexture.anisotropy = 4;
  return panelTexture;
}

const materialCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Panel material tinted `color`, with the grid repeated so panels stay
 * ~2 m regardless of the box face size. Cached by colour + repeat.
 */
export function panelMaterial(
  color: number,
  faceWidth: number,
  faceHeight: number,
): THREE.MeshStandardMaterial {
  const repeatX = Math.max(1, Math.round(faceWidth / 2));
  const repeatY = Math.max(1, Math.round(faceHeight / 2));
  const key = `${color}:${repeatX}x${repeatY}`;
  const cached = materialCache.get(key);
  if (cached) return cached;

  const texture = getPanelTexture().clone();
  texture.repeat.set(repeatX, repeatY);
  texture.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    color,
    map: texture,
    roughness: 0.85,
    metalness: 0.08,
  });
  materialCache.set(key, material);
  return material;
}

const accentCache = new Map<number, THREE.MeshBasicMaterial>();

/** Unlit accent material for trim/guide strips (readable in any light). */
export function accentMaterial(color: number): THREE.MeshBasicMaterial {
  const cached = accentCache.get(color);
  if (cached) return cached;
  const material = new THREE.MeshBasicMaterial({ color });
  accentCache.set(color, material);
  return material;
}

const signCache = new Map<string, THREE.MeshBasicMaterial>();

/**
 * A flat sign showing a direction's symbol + coordinate label, e.g. "▲ +X".
 * Symbols are rotationally unambiguous — they read the same as landmarks
 * whatever orientation the player is in. `rotationRad` lets each sign be
 * mounted at a different angle so no single reading orientation dominates.
 */
export function signMaterial(
  identity: DirectionIdentity,
  rotationRad: number,
): THREE.MeshBasicMaterial {
  const key = `${identity.face}:${rotationRad.toFixed(3)}`;
  const cached = signCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for sign texture');
  ctx.fillStyle = 'rgba(10,14,20,0.92)';
  ctx.fillRect(0, 0, 256, 128);
  const accentCss = `#${identity.accent.toString(16).padStart(6, '0')}`;
  ctx.strokeStyle = accentCss;
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 248, 120);
  ctx.fillStyle = accentCss;
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.translate(128, 64);
  ctx.rotate(rotationRad);
  ctx.fillText(`${identity.symbol} ${identity.label}`, 0, 2);
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: false,
    // Belt-and-braces against z-fighting with the wall behind the sign.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  signCache.set(key, material);
  return material;
}
