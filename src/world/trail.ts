/**
 * Smoke trails: soft puffs shed by moving drones, so paths, speed, and
 * who just flew where are readable at a glance. One Points cloud with a
 * ring buffer; particles drift, expand (via size attenuation + fade),
 * and die. Colour is the drone's colour, dimmed over life.
 */

import * as THREE from 'three';

const MAX_PARTICLES = 8000;
const LIFE = 12; // seconds

interface Particle {
  alive: boolean;
  age: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
}

const tmpColor = new THREE.Color();
const greyColor = new THREE.Color(0x8a929c);

export class SmokeTrails {
  readonly points: THREE.Points;
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    alive: false,
    age: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    r: 0,
    g: 0,
    b: 0,
  }));
  private cursor = 0;
  private spawnAccumulator = new Map<string, number>();

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    // Park dead particles far away.
    for (let i = 0; i < MAX_PARTICLES; i++) this.positions[i * 3 + 1] = -9999;
    const material = new THREE.PointsMaterial({
      size: 0.65,
      map: makePuffTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
  }

  /**
   * Emit for one drone this frame. Spawn rate scales with speed; slow
   * drift sheds almost nothing, a boost run leaves a dense ribbon.
   */
  emit(id: string, position: THREE.Vector3, velocity: THREE.Vector3, color: number, dt: number): void {
    const speed = velocity.length();
    if (speed < 0.8) return;
    const rate = Math.min(90, speed * 8); // particles per second
    const acc = (this.spawnAccumulator.get(id) ?? 0) + rate * dt;
    const count = Math.floor(acc);
    this.spawnAccumulator.set(id, acc - count);
    const c = tmpColor.setHex(color).lerp(greyColor, 0.15);
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      const p = this.particles[i];
      if (!p) continue;
      p.alive = true;
      p.age = 0;
      p.r = c.r;
      p.g = c.g;
      p.b = c.b;
      // Slight spread + inherit a little velocity, mostly left behind.
      const spread = 0.02;
      this.positions[i * 3] = position.x + (Math.random() - 0.5) * spread;
      this.positions[i * 3 + 1] = position.y + (Math.random() - 0.5) * spread;
      this.positions[i * 3 + 2] = position.z + (Math.random() - 0.5) * spread;
      p.vx = velocity.x * 0.05 + (Math.random() - 0.5) * 0.08;
      p.vy = velocity.y * 0.05 + (Math.random() - 0.5) * 0.08;
      p.vz = velocity.z * 0.05 + (Math.random() - 0.5) * 0.08;
    }
  }

  update(dt: number, cameraPosition?: THREE.Vector3): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p || !p.alive) continue;
      p.age += dt;
      if (p.age >= LIFE) {
        p.alive = false;
        this.positions[i * 3 + 1] = -9999;
        this.colors[i * 3] = 0;
        this.colors[i * 3 + 1] = 0;
        this.colors[i * 3 + 2] = 0;
        continue;
      }
      this.positions[i * 3] = (this.positions[i * 3] ?? 0) + p.vx * dt;
      this.positions[i * 3 + 1] = (this.positions[i * 3 + 1] ?? 0) + p.vy * dt;
      this.positions[i * 3 + 2] = (this.positions[i * 3 + 2] ?? 0) + p.vz * dt;
      const fade = 1 - p.age / LIFE;
      let dim = Math.sqrt(fade) * 0.55;
      if (cameraPosition) {
        // Don't blind the pilot turning into their own trail.
        const dx = (this.positions[i * 3] ?? 0) - cameraPosition.x;
        const dy = (this.positions[i * 3 + 1] ?? 0) - cameraPosition.y;
        const dz = (this.positions[i * 3 + 2] ?? 0) - cameraPosition.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 4) { const t = dist / 4; dim *= t * t * t; }
      }
      this.colors[i * 3] = p.r * dim;
      this.colors[i * 3 + 1] = p.g * dim;
      this.colors[i * 3 + 2] = p.b * dim;
    }
    const geometry = this.points.geometry;
    const positionAttr = geometry.getAttribute('position');
    const colorAttr = geometry.getAttribute('color');
    if (positionAttr) positionAttr.needsUpdate = true;
    if (colorAttr) colorAttr.needsUpdate = true;
  }
}

/** Soft round puff sprite (radial gradient), so points aren't squares. */
function makePuffTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,0.85)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.35)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(canvas);
}
