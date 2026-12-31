/**
 * Player-vs-remote-drone collision.
 *
 * Each drone is a sphere. The local player is pushed out of overlap and
 * their velocity component along the contact normal is reflected relative
 * to the other drone's velocity (restitution < 1, so it's springy but
 * loses a little energy). A fast drone hitting a stationary one bounces
 * off; two drones approaching head-on rebound from each other. The remote
 * drone itself is not moved — its own client owns its state — so both
 * players feel the bump from their own side.
 */

import { add, dot, length, scale, sub, vec3, type Vec3 } from '../core/vec3';
import type { CollisionEvent } from './colliders';

export interface DroneBody {
  position: Vec3;
  velocity: Vec3;
  radius: number;
}

export interface DroneCollisionResult {
  position: Vec3;
  velocity: Vec3;
  event: CollisionEvent | null;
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
      // Reflect the normal component of relative velocity, scaled by
      // restitution, then convert back to world velocity.
      const impulse = scale(normal, approachSpeed * (1 + restitution));
      vel = add(vel, impulse);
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

  return { position: pos, velocity: vel, event: strongest };
}
