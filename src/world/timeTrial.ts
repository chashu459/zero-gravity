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

/** Flyable route through bores/doorways (design coords x1.4), validated vs colliders. */
const ROUTE_DESIGN: Array<[number, number, number]> = [
  [14,17,47],[16,16,50],[19.5,16,51.5],[19.5,12,51.5],[20,7,52],[19.5,2,51.5],
  [17,-4,50],[18.5,-3.5,46],[18.5,-3.5,42],[15,-4,42],[15.5,-3.5,30],[15.5,-3.5,26],
  [14,-1,24],[13,-3.5,23.5],[10,-3.5,23.5],[4,-4,24],[3,-4,17],[1.5,-3.5,11],
  [1.5,-3.5,4],[-6,2,-6],[-6,6,-6],[-6,-2,-2],[-2,-2,0],[-11,-2.5,2.5],[-18,-4,4],
  [-17.5,3,3.5],[-17.5,9,4],[-17.5,13,2.5],[-15,20,2],[-15,17.5,0.5],[-11,17.5,0.5],
  [-4,15.5,0],[-4,18,0],[-3.5,11,1.5],[-3.5,4,1.5],[-3,-5.7,3],
];
/** Route index where each checkpoint sits. */
const ROUTE_CHECKPOINT_INDEX = [0, 4, 9, 15, 20, 24, 28, 32, 35];

export class TimeTrial {
  readonly group = new THREE.Group();
  private readonly rings: THREE.Mesh[] = [];
  private arrows: THREE.InstancedMesh | null = null;
  private arrowData: Array<{ position: THREE.Vector3; direction: THREE.Vector3; leg: number }> = [];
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
    // Arrow chevrons along the flyable route.
    const route = ROUTE_DESIGN.map(
      (point) => new THREE.Vector3(point[0] * 1.4, point[1] * 1.4, point[2] * 1.4),
    );
    for (let i = 0; i < route.length - 1; i++) {
      const from = route[i] as THREE.Vector3;
      const to = route[i + 1] as THREE.Vector3;
      const leg = ROUTE_CHECKPOINT_INDEX.findIndex((index) => index > i) - 1;
      const length = from.distanceTo(to);
      const steps = Math.max(1, Math.floor(length / 2.4));
      for (let step = 0; step < steps; step++) {
        this.arrowData.push({
          position: from.clone().lerp(to, (step + 0.5) / steps),
          direction: to.clone().sub(from).normalize(),
          leg: Math.max(0, leg),
        });
      }
    }
    const geometry = new THREE.ConeGeometry(0.22, 0.6, 4);
    geometry.rotateX(Math.PI / 2);
    geometry.scale(1, 0.45, 1);
    this.arrows = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshBasicMaterial({}),
      this.arrowData.length,
    );
    this.arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Instanced bounds don't cover the route; culling made chevrons vanish.
    this.arrows.frustumCulled = false;
    this.group.add(this.arrows);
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

    if (this.arrows) {
      this.arrows.visible = this.running;
      if (this.running) {
        const matrix = new THREE.Matrix4();
        const quaternion = new THREE.Quaternion();
        const forward = new THREE.Vector3(0, 0, 1);
        const color = new THREE.Color();
        this.arrowData.forEach((arrow, index) => {
          const current = arrow.leg === this.nextIndex - 1;
          const future = arrow.leg >= this.nextIndex;
          const scale = current ? 1.15 : future ? 0.9 : 0.0001;
          const offset = 0;
          quaternion.setFromUnitVectors(forward, arrow.direction);
          matrix.compose(
            arrow.position.clone().addScaledVector(arrow.direction, offset),
            quaternion,
            new THREE.Vector3(scale, scale, scale),
          );
          this.arrows?.setMatrixAt(index, matrix);
          const pulse = 0.8 + 0.4 * Math.sin(now / 160);
          if (current) color.setRGB(pulse, pulse * 0.8, pulse * 0.25);
          else color.setRGB(0.45, 0.38, 0.14);
          this.arrows?.setColorAt(index, color);
        });
        this.arrows.instanceMatrix.needsUpdate = true;
        if (this.arrows.instanceColor) this.arrows.instanceColor.needsUpdate = true;
      }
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
