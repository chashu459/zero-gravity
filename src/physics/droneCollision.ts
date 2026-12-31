/**
 * Player-vs-remote-drone collision.
 *
 * Each drone is a sphere. The local player is pushed out of overlap and
 * takes a share of the collision impulse; the rest is reported so it can
 * be relayed (via the server) to the other drone's client, which applies
 * it to its own velocity. The other drone counts as half the local mass
 * (OTHER_MASS_RATIO), so ramming feels like bowling, not hitting a wall:
 * you plough on at reduced speed and they launch. Head-on, both rebound.
 */

import { add, dot, length, scale, sub, vec3, type Vec3 } from '../core/vec3';
import type { CollisionEvent } from './colliders';

/** Other drone's mass relative to yours for impulse splitting. */
export const OTHER_MASS_RATIO = 0.5;

export interface DroneBody {
  /** Remote player id, when known (for impulse relay). */
  id?: number;
  position: Vec3;
  velocity: Vec3;
  radius: number;
}

/** Impulse to relay to the other drone's client. */
export interface DroneImpulse {
  targetId: number;
  /** Velocity change for the target drone. */
  deltaVelocity: Vec3;
  approachSpeed: number;
}

export interface DroneCollisionResult {
  position: Vec3;
  velocity: Vec3;
  event: CollisionEvent | null;
  impulses: DroneImpulse[];
}

export function collideWithDrones(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  drones: readonly DroneBody[],
  restitution: number,
): DroneCollisionResult {
  let pos = position;
  let vel = velocity;
  let strongest: CollisionEvent | null = null;
  const impulses: DroneImpulse[] = [];

  for (const drone of drones) {
    const delta = sub(pos, drone.position);
    const minDist = radius + drone.radius;
    const dist = length(delta);
    if (dist >= minDist) continue;

    const normal = dist > 1e-9 ? scale(delta, 1 / dist) : vec3(1, 0, 0);
    // Positional separation so drones never interpenetrate.
    pos = add(drone.position, scale(normal, minDist));

    // Relative velocity along the normal; negative means approaching.
    const relative = sub(vel, drone.velocity);
    const approachSpeed = -dot(relative, normal);
    if (approachSpeed > 0) {
      const totalImpulse = approachSpeed * (1 + restitution);
      const selfShare = OTHER_MASS_RATIO / (1 + OTHER_MASS_RATIO); // 1/3
      const otherShare = 1 / (1 + OTHER_MASS_RATIO); // 2/3
      vel = add(vel, scale(normal, totalImpulse * selfShare));
      if (drone.id !== undefined) {
        impulses.push({
          targetId: drone.id,
          deltaVelocity: scale(normal, -totalImpulse * otherShare),
          approachSpeed,
        });
      }
      if (!strongest || approachSpeed > strongest.impactSpeed) {
        strongest = {
          surface: 'bouncy',
          impactSpeed: approachSpeed,
          normal,
          position: pos,
        };
      }
    }
  }

  return { position: pos, velocity: vel, event: strongest, impulses };
}
