import * as THREE from 'three';

/** Checkpoint time trial: start in a Cavern corner, thread the ship, finish at the dock. */
export const TRIAL_CHECKPOINTS: Array<{ name: string; position: [number, number, number] }> = [
  { name: 'Cavern start', position: [19.6, 23.8, 65.8] },
  { name: 'Grid Loft', position: [28, 9.8, 72.8] },
  { name: 'Hangar', position: [25.2, -2.8, 53.2] },
  { name: 'Spine', position: [5.6, -5.6, 33.6] },
  { name: 'Cargo Bay', position: [0, 0, 0] },
  { name: 'Crew', position: [-25.2, -5.6, 5.6] },
  { name: 'Atrium', position: [-25.2, 25.2, 0] },
  { name: 'Observation', position: [-5.6, 25.2, 0] },
  { name: 'Salvage Dock finish', position: [-4.2, -8, 4.2] },
];

export class TimeTrial {
  readonly group = new THREE.Group();
  private readonly rings: THREE.Mesh[] = [];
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
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1.8, 0.12, 10, 40),
        new THREE.MeshBasicMaterial({
          color: isStart ? 0x66ff88 : isFinish ? 0xffd54f : 0x26c6da,
          transparent: true,
          opacity: 0.35,
        }),
      );
      ring.position.set(...checkpoint.position);
      ring.rotation.set(index * 0.7, index * 1.1, 0);
      this.rings.push(ring);
      this.group.add(ring);
    });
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
      const material = ring.material as THREE.MeshBasicMaterial;
      const active = index === targetIndex;
      material.opacity = active ? 0.65 + 0.35 * Math.sin(now / 180) : 0.22;
      const scale = active ? 1 + 0.06 * Math.sin(now / 180) : 1;
      ring.scale.setScalar(scale);
      ring.rotation.z += active ? 0.01 : 0.002;
    });

    const target = TRIAL_CHECKPOINTS[targetIndex];
    if (!target) return null;
    const distance = playerPos.distanceTo(new THREE.Vector3(...target.position));
    if (distance > 2.4) return null;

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
        ? `⏱ Time trial best ${this.bestSeconds.toFixed(1)}s — start ring in the Cavern corner`
        : '⏱ Time trial: fly through the green ring in the Cavern corner';
    }
    const target = TRIAL_CHECKPOINTS[this.nextIndex];
    return `⏱ ${this.elapsed(now).toFixed(1)}s → ${target?.name ?? ''} (${this.nextIndex}/${TRIAL_CHECKPOINTS.length - 1})`;
  }
}
