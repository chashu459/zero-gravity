/**
 * Salvage object visuals. State (position/collected) comes from the server;
 * this module only renders and interpolates. Objects are small glowing
 * crates/canisters so they read as "pick me up" from across a room.
 */

import * as THREE from 'three';
import type { SalvageObjectState } from '../net/multiplayer';
import { vec3, type Vec3 } from '../core/vec3';
import {
  resolveCollisions,
  DEFAULT_COLLISION_OPTIONS,
  type Collider,
} from '../physics/colliders';
import { gravityAcceleration, type GravityNode } from '../physics/gravity';

const SALVAGE_COLORS = [0xffd54f, 0x7fd8ff, 0xa5d6a7, 0xffab91, 0xce93d8];

interface SalvageVisual {
  group: THREE.Group;
  target: THREE.Vector3;
  collected: boolean;
  heldBy: number | null;
  name: string;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  velocity: THREE.Vector3;
}

export class SalvageObjects {
  readonly group = new THREE.Group();
  private readonly visuals = new Map<string, SalvageVisual>();

  constructor(initial: readonly { id: string; name: string; position: readonly number[] }[]) {
    initial.forEach((item, index) => {
      const color = SALVAGE_COLORS[index % SALVAGE_COLORS.length] ?? 0xffd54f;
      const group = new THREE.Group();
      const body =
        index % 2 === 0
          ? new THREE.Mesh(
              new THREE.BoxGeometry(0.55, 0.4, 0.4),
              new THREE.MeshStandardMaterial({ color: 0x8d99a6, roughness: 0.5, metalness: 0.4 }),
            )
          : new THREE.Mesh(
              new THREE.CylinderGeometry(0.22, 0.22, 0.6, 18),
              new THREE.MeshStandardMaterial({ color: 0x8d99a6, roughness: 0.5, metalness: 0.4 }),
            );
      group.add(body);
      const trim = new THREE.Mesh(
        new THREE.TorusGeometry(0.34, 0.035, 8, 28),
        new THREE.MeshBasicMaterial({ color }),
      );
      trim.rotation.x = Math.PI / 2;
      group.add(trim);
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.07, 12, 8),
        new THREE.MeshBasicMaterial({ color }),
      );
      beacon.position.y = 0.32;
      group.add(beacon);

      const [x = 0, y = 0, z = 0] = item.position;
      group.position.set(x, y, z);
      this.group.add(group);
      this.visuals.set(item.id, {
        group,
        target: new THREE.Vector3(x, y, z),
        collected: false,
        heldBy: null,
        name: item.name,
        spinAxis: new THREE.Vector3(
          Math.sin(index * 2.3),
          Math.cos(index * 1.7),
          Math.sin(index * 0.9),
        ).normalize(),
        spinSpeed: 0.25 + (index % 5) * 0.07,
        velocity: new THREE.Vector3(),
      });
    });
  }

  /** Applies authoritative server state (positions become lerp targets). */
  applyState(objects: readonly SalvageObjectState[]): void {
    for (const object of objects) {
      const visual = this.visuals.get(object.id);
      if (!visual) continue;
      visual.target.set(object.position[0], object.position[1], object.position[2]);
      visual.collected = object.collected;
      visual.heldBy = object.heldBy ?? null;
      visual.group.visible = !object.collected;
    }
  }

  /** Immediate local placement for the item this client is dragging. */
  setLocalPosition(id: string, position: Vec3): void {
    const visual = this.visuals.get(id);
    if (!visual) return;
    visual.group.position.set(position.x, position.y, position.z);
    visual.target.copy(visual.group.position);
  }

  heldItems(): { id: string; heldBy: number; position: THREE.Vector3 }[] {
    const held: { id: string; heldBy: number; position: THREE.Vector3 }[] = [];
    for (const [id, visual] of this.visuals) {
      if (!visual.collected && visual.heldBy !== null) {
        held.push({ id, heldBy: visual.heldBy, position: visual.group.position });
      }
    }
    return held;
  }

  isCollected(id: string): boolean {
    return this.visuals.get(id)?.collected ?? true;
  }

  /** Per-frame interpolation + gentle tumble. */
  update(dt: number): void {
    const blend = 1 - Math.exp(-8 * dt);
    for (const visual of this.visuals.values()) {
      if (visual.collected) continue;
      visual.group.position.lerp(visual.target, blend);
      visual.group.rotateOnAxis(visual.spinAxis, visual.spinSpeed * dt);
    }
  }

  /** Nearest uncollected object within `range`, for the interact prompt. */
  nearestWithin(
    position: Vec3,
    range: number,
  ): { id: string; name: string; distance: number } | null {
    let best: { id: string; name: string; distance: number } | null = null;
    for (const [id, visual] of this.visuals) {
      if (visual.collected) continue;
      const p = visual.group.position;
      const distance = Math.hypot(p.x - position.x, p.y - position.y, p.z - position.z);
      if (distance <= range && (!best || distance < best.distance)) {
        best = { id, name: visual.name, distance };
      }
    }
    return best;
  }

  /**
   * Offline simulation: gravity, spring tow for the held item, wall
   * collision, deposit detection. Returns names collected this step.
   */
  simulateOffline(
    dt: number,
    colliders: readonly Collider[],
    gravityNodes: readonly GravityNode[],
    heldId: string | null,
    heldTarget: Vec3 | null,
    deposit: { position: readonly number[]; radius: number },
  ): string[] {
    const collectedNow: string[] = [];
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    const stepDt = dt / steps;
    for (let step = 0; step < steps; step++) {
      for (const [id, visual] of this.visuals) {
        if (visual.collected) continue;
        const pos = visual.group.position;
        if (id === heldId && heldTarget) {
          const accel = new THREE.Vector3(
            heldTarget.x - pos.x,
            heldTarget.y - pos.y,
            heldTarget.z - pos.z,
          )
            .multiplyScalar(14)
            .addScaledVector(visual.velocity, -5);
          visual.velocity.addScaledVector(accel, stepDt);
        } else {
          for (const node of gravityNodes) {
            const a = gravityAcceleration(vec3(pos.x, pos.y, pos.z), node);
            visual.velocity.x += a.x * stepDt;
            visual.velocity.y += a.y * stepDt;
            visual.velocity.z += a.z * stepDt;
          }
        }
        if (visual.velocity.length() > 18) visual.velocity.setLength(18);
        pos.addScaledVector(visual.velocity, stepDt);
        const result = resolveCollisions(
          vec3(pos.x, pos.y, pos.z),
          vec3(visual.velocity.x, visual.velocity.y, visual.velocity.z),
          0.4,
          colliders,
          { ...DEFAULT_COLLISION_OPTIONS, dt: stepDt },
        );
        pos.set(result.position.x, result.position.y, result.position.z);
        visual.velocity.set(result.velocity.x, result.velocity.y, result.velocity.z);
        visual.target.copy(pos);
        const [dx = 0, dy = 0, dz = 0] = deposit.position;
        if (Math.hypot(pos.x - dx, pos.y - dy, pos.z - dz) < deposit.radius) {
          visual.collected = true;
          visual.group.visible = false;
          collectedNow.push(visual.name);
        }
      }
    }
    return collectedNow;
  }

  collectedCount(): number {
    let count = 0;
    for (const visual of this.visuals.values()) if (visual.collected) count++;
    return count;
  }

  totalCount(): number {
    return this.visuals.size;
  }

  /** Offline fallback: tow target set locally (server normally owns it). */
  setLocalTarget(id: string, position: Vec3): void {
    const visual = this.visuals.get(id);
    if (visual) visual.target.set(position.x, position.y, position.z);
  }

  positionOf(id: string): Vec3 | null {
    const visual = this.visuals.get(id);
    if (!visual) return null;
    const p = visual.group.position;
    return vec3(p.x, p.y, p.z);
  }
}
