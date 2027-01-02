import * as THREE from 'three';

export interface TrialCheckpoint {
  name: string;
  position: [number, number, number];
}

interface TrialCourse {
  id: string;
  name: string;
  checkpoints: TrialCheckpoint[];
  /** Flyable route, design coords (x1.4). */
  route: Array<[number, number, number]>;
  routeCheckpointIndex: number[];
}

const d = (x: number, y: number, z: number): [number, number, number] => [
  x * 1.4,
  y * 1.4,
  z * 1.4,
];

export const TRIAL_COURSES: TrialCourse[] = [
  {
    id: 'grand-tour',
    name: 'Grand Tour',
    checkpoints: [
      { name: 'Cavern start', position: [19.6, 23.8, 65.8] },
      { name: 'Grid Loft', position: [28, 9.8, 72.8] },
      { name: 'Hangar', position: [21, -5.6, 58.8] },
      { name: 'Spine', position: [5.6, -5.6, 33.6] },
      { name: 'Cargo Bay corner', position: [-8.4, 8.4, -8.4] },
      { name: 'Crew', position: [-25.2, -5.6, 5.6] },
      { name: 'Atrium', position: [-21, 28, 2.8] },
      { name: 'Observation', position: [-5.6, 25.2, 0] },
      { name: 'Salvage Dock finish', position: [-4.2, -8, 4.2] },
    ],
    route: [
      [14,17,47],[16,16,50],[19.5,16,51.5],[19.5,12,51.5],[20,7,52],[19.5,2,51.5],
      [17,-4,50],[18.5,-3.5,46],[18.5,-3.5,42],[15,-4,42],[15.5,-3.5,30],[15.5,-3.5,26],
      [14,-1,24],[13,-3.5,23.5],[10,-3.5,23.5],[4,-4,24],[3,-4,17],[1.5,-3.5,11],
      [1.5,-3.5,4],[-6,2,-6],[-6,6,-6],[-6,1,-1],[-9,-2.5,2.5],[-11,-2.5,2.5],[-18,-4,4],
      [-17.5,3,3.5],[-17.5,9,4],[-17.5,13,2.5],[-15,20,2],[-15,17.5,0.5],[-11,17.5,0.5],
      [-4,15.5,0],[-4,18,0],[-3.5,11,1.5],[-3.5,4,1.5],[-3,-5.7,3],
    ],
    routeCheckpointIndex: [0, 4, 9, 15, 20, 24, 28, 32, 35],
  },
  {
    id: 'gravity-hall',
    name: 'Gravity Hall',
    checkpoints: [
      { name: 'Junction start', position: d(34, -4, 55) },
      { name: 'Weak well', position: d(34, 14, 42) },
      { name: 'Strong well', position: d(36, 20, 44) },
      { name: 'Repulsor', position: d(44, 16, 52) },
      { name: 'Junction finish', position: d(34, -4, 55) },
    ],
    route: [
      [34,-4,55],[36.5,2,49],[36.5,8,47.5],[34,14,42],[36,20,44],[40,18,48],
      [44,16,52],[40,8,50],[36.5,2,49],[34,-4,55],
    ],
    routeCheckpointIndex: [0, 3, 4, 6, 9],
  },
  {
    id: 'dark-hallways',
    name: 'Dark Hallways',
    checkpoints: [
      { name: 'West Wing start', position: d(-10, -4, 16) },
      { name: 'Maze entry', position: d(-8.5, -3.5, 25.5) },
      { name: 'Far corner', position: d(-28.5, -3.5, 25.5) },
      { name: 'Deep corner', position: d(-28.5, -3.5, 41.5) },
      { name: 'Maze exit', position: d(-8.5, -3.5, 41.5) },
    ],
    route: [
      [-10,-4,16],[-10.5,-3.5,22],[-8.5,-3.5,25.5],[-18,-3.5,25.5],[-28.5,-3.5,25.5],
      [-28.5,-3.5,33.5],[-28.5,-3.5,41.5],[-18,-3.5,41.5],[-8.5,-3.5,41.5],
    ],
    routeCheckpointIndex: [0, 2, 4, 6, 8],
  },
  {
    id: 'hazard-course',
    name: 'Hazard Course',
    checkpoints: [
      { name: 'Dark Bay start', position: d(6, -4, 40) },
      { name: 'First gap', position: d(9, -2, 59) },
      { name: 'Second gap', position: d(3, -2, 65) },
      { name: 'Under the slab', position: d(6, -5, 70) },
    ],
    route: [
      [6,-4,40],[6,-3.5,46],[9,-3,52],[9,-2,59],[6,-2,62],[3,-2,65],[4,-4,68],[6,-5,70],
    ],
    routeCheckpointIndex: [0, 3, 5, 7],
  },
];

interface CourseVisuals {
  orbs: THREE.Mesh[];
  arrows: THREE.InstancedMesh;
  outlines: THREE.InstancedMesh;
  arrowData: Array<{ position: THREE.Vector3; direction: THREE.Vector3; leg: number }>;
}

export class TimeTrial {
  readonly group = new THREE.Group();
  private readonly visuals: CourseVisuals[] = [];
  /** -1 idle, otherwise index of next checkpoint on the active course. */
  nextIndex = -1;
  activeCourse = 0;
  private startTime = 0;
  private readonly bests = new Map<string, number>();

  constructor() {
    for (const course of TRIAL_COURSES) {
      const stored = Number(localStorage.getItem(`zero-gravity:trial-best:${course.id}`));
      if (stored > 0) this.bests.set(course.id, stored);
      const orbs: THREE.Mesh[] = [];
      course.checkpoints.forEach((checkpoint, index) => {
        const isStart = index === 0;
        const isFinish = index === course.checkpoints.length - 1;
        const color = isStart ? 0x66ff88 : isFinish ? 0xffd54f : 0x26c6da;
        const orb = new THREE.Mesh(
          new THREE.SphereGeometry(0.55, 24, 18),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }),
        );
        orb.position.set(...checkpoint.position);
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
        orb.add(halo);
        orbs.push(orb);
        this.group.add(orb);
      });

      const route = course.route.map(
        (point) => new THREE.Vector3(point[0] * 1.4, point[1] * 1.4, point[2] * 1.4),
      );
      const curve = new THREE.CatmullRomCurve3(route, false, 'catmullrom', 0.1);
      const arrowData: CourseVisuals['arrowData'] = [];
      const arrowCount = Math.max(2, Math.floor(curve.getLength() / 1.4));
      for (let i = 0; i < arrowCount; i++) {
        const u = (i + 0.5) / arrowCount;
        const routeIndex = curve.getUtoTmapping(u, curve.getLength() * u) * (route.length - 1);
        const leg = course.routeCheckpointIndex.findIndex((index) => index > routeIndex) - 1;
        arrowData.push({
          position: curve.getPointAt(u),
          direction: curve.getTangentAt(u).normalize(),
          leg: Math.max(0, leg),
        });
      }
      const geometry = new THREE.ConeGeometry(0.16, 0.55, 4);
      geometry.rotateX(Math.PI / 2);
      geometry.scale(1, 0.3, 1);
      const arrows = new THREE.InstancedMesh(
        geometry,
        new THREE.MeshBasicMaterial({}),
        arrowData.length,
      );
      arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      arrows.frustumCulled = false;
      arrows.visible = false;
      const outlines = new THREE.InstancedMesh(
        geometry,
        new THREE.MeshBasicMaterial({ color: 0x06280f, side: THREE.BackSide }),
        arrowData.length,
      );
      outlines.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      outlines.frustumCulled = false;
      outlines.visible = false;
      this.group.add(outlines);
      this.group.add(arrows);
      this.visuals.push({ orbs, arrows, outlines, arrowData });
    }
  }

  get running(): boolean {
    return this.nextIndex > 0;
  }

  get course(): TrialCourse {
    return TRIAL_COURSES[this.activeCourse] as TrialCourse;
  }

  nextCheckpoint(): TrialCheckpoint | null {
    return this.running ? (this.course.checkpoints[this.nextIndex] ?? null) : null;
  }

  elapsed(now: number): number {
    return this.running ? (now - this.startTime) / 1000 : 0;
  }

  /** Returns finish seconds when a trial completes this frame, else null. */
  update(playerPos: THREE.Vector3, now: number): number | null {
    // Orb visibility: start orbs always, rest only on the active course.
    this.visuals.forEach((visual, courseIndex) => {
      const active = this.running && courseIndex === this.activeCourse;
      visual.orbs.forEach((orb, index) => {
        orb.visible = index === 0 || active;
        const material = orb.material as THREE.MeshBasicMaterial;
        const isTarget = active && index === this.nextIndex;
        material.opacity = isTarget || index === 0
          ? 0.65 + 0.35 * Math.sin(now / 180)
          : 0.22;
        orb.scale.setScalar(isTarget ? 1 + 0.06 * Math.sin(now / 180) : 1);
      });
      visual.arrows.visible = active;
      visual.outlines.visible = active;
      if (!active) return;
      const matrix = new THREE.Matrix4();
      const quaternion = new THREE.Quaternion();
      const forward = new THREE.Vector3(0, 0, 1);
      const color = new THREE.Color();
      visual.arrowData.forEach((arrow, index) => {
        const current = arrow.leg === this.nextIndex - 1;
        const future = arrow.leg >= this.nextIndex;
        const scale = current ? 1.15 : future ? 0.9 : 0.0001;
        quaternion.setFromUnitVectors(forward, arrow.direction);
        matrix.compose(
          arrow.position,
          quaternion,
          new THREE.Vector3(scale, scale, scale),
        );
        visual.arrows.setMatrixAt(index, matrix);
        const outlineScale = scale * 1.45;
        matrix.compose(
          arrow.position,
          quaternion,
          new THREE.Vector3(outlineScale, outlineScale, outlineScale),
        );
        visual.outlines.setMatrixAt(index, matrix);
        const pulse = 0.75 + 0.45 * Math.sin(now / 160);
        if (current) color.setRGB(pulse * 0.35, pulse, pulse * 0.45);
        else color.setRGB(0.12, 0.42, 0.18);
        visual.arrows.setColorAt(index, color);
      });
      visual.arrows.instanceMatrix.needsUpdate = true;
      visual.outlines.instanceMatrix.needsUpdate = true;
      if (visual.arrows.instanceColor) visual.arrows.instanceColor.needsUpdate = true;
    });

    if (!this.running) {
      for (let i = 0; i < TRIAL_COURSES.length; i++) {
        const start = TRIAL_COURSES[i]?.checkpoints[0];
        if (!start) continue;
        if (playerPos.distanceTo(new THREE.Vector3(...start.position)) <= 1.9) {
          this.activeCourse = i;
          this.nextIndex = 1;
          this.startTime = now;
          return null;
        }
      }
      return null;
    }

    const target = this.nextCheckpoint();
    if (!target) return null;
    if (playerPos.distanceTo(new THREE.Vector3(...target.position)) > 1.9) return null;
    if (this.nextIndex >= this.course.checkpoints.length - 1) {
      const seconds = this.elapsed(now);
      const best = this.bests.get(this.course.id);
      if (best === undefined || seconds < best) {
        this.bests.set(this.course.id, seconds);
        localStorage.setItem(`zero-gravity:trial-best:${this.course.id}`, String(seconds));
      }
      this.nextIndex = -1;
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
      return '⏱ Time trials: touch a green start orb (Cavern, Junction, West Wing, Dark Bay)';
    }
    const target = this.nextCheckpoint();
    const best = this.bests.get(this.course.id);
    return `⏱ ${this.course.name} ${this.elapsed(now).toFixed(1)}s → ${target?.name ?? ''} (${this.nextIndex}/${this.course.checkpoints.length - 1})${best ? ` best ${best.toFixed(1)}s` : ''}`;
  }
}
