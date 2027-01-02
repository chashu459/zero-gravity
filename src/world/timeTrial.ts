import * as THREE from 'three';

/** Checkpoint time trial: start in a Cavern corner, thread the ship, finish at the dock. */
export const TRIAL_CHECKPOINTS: Array<{ name: string; position: [number, number, number] }> = [
  { name: 'Cavern start', position: [19.6, 23.8, 65.8] },
  { name: 'Grid Loft', position: [28, 9.8, 72.8] },
  { name: 'Hangar', position: [21, -5.6, 58.8] },
  { name: 'Spine', position: [5.6, -5.6, 33.6] },
  { name: 'Cargo Bay corner', position: [-8.4, 8.4, -8.4] },
  { name: 'Crew', position: [-25.2, -5.6, 5.6] },
  { name: 'Atrium', position: [-21, 28, 2.8] },
  { name: 'Observation', position: [-5.6, 25.2, 0] },
  { name: 'Salvage Dock finish', position: [-4.2, -8, 4.2] },
];

export class TimeTrial {
  readonly group = new THREE.Group();
  private readonly rings: THREE.Mesh[] = [];
  private pathPoints: THREE.Points | null = null;
  private pathSegmentOf: number[] = [];
  /** -1 idle, otherwise index of next checkpoint to hit (1..len-1 while running). */
  nextIndex = -1;
  private startTime = 0;
  bestSeconds: number | null = null;

  constructor() {
    const stored = Number(localStorage.getItem('zero-gravity:trial-best'));
    if (stored > 0) this.bestSeconds = stored;
    TRIAL_CHECKPOINTS.forEach((checkpoint, index) => {
      const isStart = index === 0;
      const isFinish = index === TRIAL_CHECKPOINTS.length - 1;
      const color = isStart ? 0x66ff88 : isFinish ? 0xffd54f : 0x26c6da;
      const ring = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 24, 18),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }),
      );
      ring.position.set(...checkpoint.position);
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(1.05, 24, 18),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.18,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.add(halo);
      this.rings.push(ring);
      this.group.add(ring);
    });
    // Dotted path tracing the rings in order.
    const positions: number[] = [];
    for (let i = 0; i < TRIAL_CHECKPOINTS.length - 1; i++) {
      const from = new THREE.Vector3(...(TRIAL_CHECKPOINTS[i]?.position ?? [0, 0, 0]));
      const to = new THREE.Vector3(...(TRIAL_CHECKPOINTS[i + 1]?.position ?? [0, 0, 0]));
      const steps = Math.max(2, Math.floor(from.distanceTo(to) / 1.4));
      for (let step = 1; step < steps; step++) {
        const point = from.clone().lerp(to, step / steps);
        positions.push(point.x, point.y, point.z);
        this.pathSegmentOf.push(i);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(new Array(positions.length).fill(0.4), 3),
    );
    this.pathPoints = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: 0.22,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    );
    this.group.add(this.pathPoints);
  }

  get running(): boolean {
    return this.nextIndex > 0;
  }

  elapsed(now: number): number {
    return this.running ? (now - this.startTime) / 1000 : 0;
  }

  /** Returns finish seconds when the trial completes this frame, else null. */
  update(playerPos: THREE.Vector3, now: number): number | null {
    // Highlight next target (or start pad when idle).
    const targetIndex = this.running ? this.nextIndex : 0;
    this.rings.forEach((ring, index) => {
      ring.visible = this.running || index === 0;
      const material = ring.material as THREE.MeshBasicMaterial;
      const active = index === targetIndex;
      material.opacity = active ? 0.65 + 0.35 * Math.sin(now / 180) : 0.22;
      const scale = active ? 1 + 0.06 * Math.sin(now / 180) : 1;
      ring.scale.setScalar(scale);

    });

    if (this.pathPoints) {
      const colors = this.pathPoints.geometry.getAttribute('color');
      const pulse = 0.75 + 0.45 * Math.sin(now / 160);
      for (let i = 0; i < this.pathSegmentOf.length; i++) {
        const segment = this.pathSegmentOf[i] ?? 0;
        let r = 0.25, g = 0.22, b = 0.1;
        if (this.running && segment === this.nextIndex - 1) {
          r = pulse; g = pulse * 0.8; b = pulse * 0.25;
        } else if (this.running && segment >= this.nextIndex) {
          r = 0.55; g = 0.45; b = 0.15;
        }
        colors.setXYZ(i, r, g, b);
      }
      colors.needsUpdate = true;
      (this.pathPoints.material as THREE.PointsMaterial).opacity = 0.9;
      this.pathPoints.visible = this.running;
    }

    const target = TRIAL_CHECKPOINTS[targetIndex];
    if (!target) return null;
    const distance = playerPos.distanceTo(new THREE.Vector3(...target.position));
    if (distance > 1.9) return null;

    if (!this.running) {
      this.nextIndex = 1;
      this.startTime = now;
      return null;
    }
    if (this.nextIndex >= TRIAL_CHECKPOINTS.length - 1) {
      const seconds = this.elapsed(now);
      this.nextIndex = -1;
      if (this.bestSeconds === null || seconds < this.bestSeconds) {
        this.bestSeconds = seconds;
        localStorage.setItem('zero-gravity:trial-best', String(seconds));
      }
      return seconds;
    }
    this.nextIndex += 1;
    return null;
  }

  cancel(): void {
    this.nextIndex = -1;
  }

  hudText(now: number): string {
    if (!this.running) {
      return this.bestSeconds
        ? `⏱ Time trial best ${this.bestSeconds.toFixed(1)}s — start orb in the Cavern corner`
        : '⏱ Time trial: touch the green orb in the Cavern corner';
    }
    const target = TRIAL_CHECKPOINTS[this.nextIndex];
    return `⏱ ${this.elapsed(now).toFixed(1)}s → ${target?.name ?? ''} (${this.nextIndex}/${TRIAL_CHECKPOINTS.length - 1})`;
  }
}
