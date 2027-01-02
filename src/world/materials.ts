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
import type { SurfaceType } from '../physics/colliders';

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
  px: { face: 'px', label: '+X', symbol: '▲', accent: 0xffa726, wall: 0x7d7468 },
  nx: { face: 'nx', label: '−X', symbol: '●', accent: 0x26c6da, wall: 0x66757a },
  py: { face: 'py', label: '+Y', symbol: '◆', accent: 0xab7df8, wall: 0x716a7d },
  ny: { face: 'ny', label: '−Y', symbol: '■', accent: 0x66d17a, wall: 0x67756a },
  pz: { face: 'pz', label: '+Z', symbol: '✚', accent: 0xf06292, wall: 0x77666e },
  nz: { face: 'nz', label: '−Z', symbol: '⬢', accent: 0x5c8dff, wall: 0x646e80 },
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
  // One texture tile per 1 m grid cell, exact (no rounding) so seams
  // align across merged wall panels that start on integer coordinates.
  const repeatX = Math.max(0.25, faceWidth);
  const repeatY = Math.max(0.25, faceHeight);
  const key = `${color}:${repeatX.toFixed(2)}x${repeatY.toFixed(2)}`;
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
 * Text is always aligned to the face's v axis (never rotated within the
 * sign — rotated text clipped against the sign bounds and read as broken).
 * Which way that appears "up" depends on the player's own orientation,
 * which is exactly as it should be here.
 */
export function signMaterial(identity: DirectionIdentity): THREE.MeshBasicMaterial {
  const key = identity.face;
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
  ctx.fillText(`${identity.symbol} ${identity.label}`, 128, 66);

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

/**
 * Surface-type materials. Each non-panel surface has an unmistakable look
 * so the player can predict the collision response before touching it:
 *  - bouncy: hot orange with magenta chevrons (rubber pad)
 *  - padded: deep teal quilting (foam mat)
 *  - boost:  dark navy with cyan chevrons (launch pad)
 */
export const SURFACE_LEGEND: readonly {
  surface: SurfaceType;
  label: string;
  swatch: string;
  description: string;
}[] = [
  { surface: 'panel', label: 'Panel', swatch: '#8a97a5', description: 'slides, no bounce' },
  { surface: 'bouncy', label: 'Bouncy pad', swatch: '#ff7a1a', description: 'reflects you' },
  { surface: 'padded', label: 'Padded mat', swatch: '#14665e', description: 'absorbs impact + slide' },
  { surface: 'boost', label: 'Boost pad', swatch: '#123a5e', description: 'launches you away' },
  { surface: 'hazard', label: 'Hazard', swatch: '#c62828', description: 'destroys your drone' },
];

const surfaceTextureCache = new Map<SurfaceType, THREE.CanvasTexture>();
const surfaceMaterialCache = new Map<string, THREE.MeshStandardMaterial>();

function getSurfaceTexture(surface: SurfaceType): THREE.CanvasTexture {
  const cached = surfaceTextureCache.get(surface);
  if (cached) return cached;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for surface texture');

  if (surface === 'bouncy') {
    ctx.fillStyle = '#ff7a1a';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#d81b8c';
    ctx.lineWidth = 26;
    for (const offset of [-64, 64, 192, 320]) {
      ctx.beginPath();
      ctx.moveTo(offset - 64, size + 20);
      ctx.lineTo(offset + 64, -20);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(60,20,0,0.65)';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, size - 10, size - 10);
  } else if (surface === 'padded') {
    ctx.fillStyle = '#14665e';
    ctx.fillRect(0, 0, size, size);
    // Quilted squares with button dots.
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        const x = col * 64;
        const y = row * 64;
        ctx.fillStyle = (row + col) % 2 === 0 ? '#176f66' : '#125c54';
        ctx.fillRect(x + 3, y + 3, 58, 58);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath();
        ctx.arc(x + 32, y + 32, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, size - 4, size - 4);
  } else if (surface === 'hazard') {
    ctx.fillStyle = '#1a0505';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#e53935';
    ctx.lineWidth = 30;
    for (const offset of [-64, 64, 192, 320]) {
      ctx.beginPath();
      ctx.moveTo(offset - 64, size + 20);
      ctx.lineTo(offset + 64, -20);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,80,80,0.9)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, size - 8, size - 8);
  } else if (surface === 'dark') {
    ctx.fillStyle = '#060607';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#0d0d0f';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, size - 4, size - 4);
  } else {
    // boost
    ctx.fillStyle = '#123a5e';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#37e0ff';
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    for (const y of [52, 128, 204]) {
      ctx.beginPath();
      ctx.moveTo(48, y + 34);
      ctx.lineTo(128, y - 34);
      ctx.lineTo(208, y + 34);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(55,224,255,0.8)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, size - 8, size - 8);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  surfaceTextureCache.set(surface, texture);
  return texture;
}

export function surfaceMaterial(
  surface: SurfaceType,
  faceWidth: number,
  faceHeight: number,
): THREE.MeshStandardMaterial {
  // One texture tile per 1 m grid cell, exact (no rounding) so seams
  // align across merged wall panels that start on integer coordinates.
  const repeatX = Math.max(0.25, faceWidth);
  const repeatY = Math.max(0.25, faceHeight);
  const key = `${surface}:${repeatX}x${repeatY}`;
  const cached = surfaceMaterialCache.get(key);
  if (cached) return cached;
  const texture = getSurfaceTexture(surface).clone();
  texture.repeat.set(repeatX, repeatY);
  texture.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: surface === 'padded' ? 1 : 0.55,
    metalness: 0.05,
    emissive: surface === 'boost' ? 0x0a2e44 : surface === 'bouncy' ? 0x331100 : surface === 'hazard' ? 0x330000 : 0x000000,
  });
  surfaceMaterialCache.set(key, material);
  return material;
}

const labelCache = new Map<string, THREE.MeshBasicMaterial>();

/** A flat text label (section name) for landmarks inside the ship. */
export function labelMaterial(text: string, accent: number): THREE.MeshBasicMaterial {
  const key = `${text}:${accent}`;
  const cached = labelCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for label texture');
  ctx.fillStyle = 'rgba(8,12,18,0.9)';
  ctx.fillRect(0, 0, 512, 96);
  const accentCss = `#${accent.toString(16).padStart(6, '0')}`;
  ctx.strokeStyle = accentCss;
  ctx.lineWidth = 5;
  ctx.strokeRect(3, 3, 506, 90);
  ctx.fillStyle = '#e8eef4';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 50);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  labelCache.set(key, material);
  return material;
}
