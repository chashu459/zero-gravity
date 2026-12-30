/**
 * Collision shapes and sphere-vs-world resolution.
 *
 * The player is treated as a sphere. The environment is built from
 * axis-aligned boxes (walls, beams, crates, frames) and spheres (floating
 * obstacles), and every solid visual registers a matching collider, so what
 * you see is what you bump into.
 *
 * Resolution is positional and inelastic: push the sphere out of penetration
 * and remove the velocity component pointing into the surface. That gives
 * clean sliding along walls with no bounce and no friction — appropriate
 * for drifting in zero gravity.
 */

import {
  add,
  component,
  dot,
  length,
  lengthSquared,
  scale,
  sub,
  vec3,
  withComponent,
  AXES,
  type AxisIndex,
  type Vec3,
} from '../core/vec3';

export type Collider =
  | { kind: 'aabb'; min: Vec3; max: Vec3 }
  | { kind: 'sphere'; center: Vec3; radius: number };

export const aabbFromCenterSize = (center: Vec3, size: Vec3): Collider => ({
  kind: 'aabb',
  min: vec3(center.x - size.x / 2, center.y - size.y / 2, center.z - size.z / 2),
  max: vec3(center.x + size.x / 2, center.y + size.y / 2, center.z + size.z / 2),
});

export interface CollisionResult {
  position: Vec3;
  velocity: Vec3;
  /** True if the player touched anything during resolution. */
  hit: boolean;
}

const removeIntoSurfaceVelocity = (velocity: Vec3, normal: Vec3): Vec3 => {
  const into = dot(velocity, normal);
  return into < 0 ? sub(velocity, scale(normal, into)) : velocity;
};

function resolveAgainstAabb(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  min: Vec3,
  max: Vec3,
): CollisionResult {
  const closest = vec3(
    Math.min(Math.max(position.x, min.x), max.x),
    Math.min(Math.max(position.y, min.y), max.y),
    Math.min(Math.max(position.z, min.z), max.z),
  );
  const delta = sub(position, closest);
  const distSq = lengthSquared(delta);

  if (distSq > radius * radius) return { position, velocity, hit: false };

  if (distSq > 1e-12) {
    // Centre is outside the box: push out along the closest-point direction.
    const dist = Math.sqrt(distSq);
    const normal = scale(delta, 1 / dist);
    return {
      position: add(closest, scale(normal, radius)),
      velocity: removeIntoSurfaceVelocity(velocity, normal),
      hit: true,
    };
  }

  // Centre is inside the box (deep penetration, e.g. after a config change):
  // exit through the nearest face.
  let bestAxis: AxisIndex = 0;
  let bestSign: 1 | -1 = 1;
  let bestPenetration = Infinity;
  for (const axis of AXES) {
    const toMin = component(position, axis) - component(min, axis);
    const toMax = component(max, axis) - component(position, axis);
    if (toMin < bestPenetration) {
      bestPenetration = toMin;
      bestAxis = axis;
      bestSign = -1;
    }
    if (toMax < bestPenetration) {
      bestPenetration = toMax;
      bestAxis = axis;
      bestSign = 1;
    }
  }
  const normal = withComponent(vec3(), bestAxis, bestSign);
  const exitCoordinate =
    bestSign > 0
      ? component(max, bestAxis) + radius
      : component(min, bestAxis) - radius;
  return {
    position: withComponent(position, bestAxis, exitCoordinate),
    velocity: removeIntoSurfaceVelocity(velocity, normal),
    hit: true,
  };
}

function resolveAgainstSphere(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  center: Vec3,
  sphereRadius: number,
): CollisionResult {
  const delta = sub(position, center);
  const minDist = radius + sphereRadius;
  const dist = length(delta);
  if (dist >= minDist) return { position, velocity, hit: false };
  // Degenerate exact-centre case: pick an arbitrary exit direction.
  const normal = dist > 1e-12 ? scale(delta, 1 / dist) : vec3(1, 0, 0);
  return {
    position: add(center, scale(normal, minDist)),
    velocity: removeIntoSurfaceVelocity(velocity, normal),
    hit: true,
  };
}

/**
 * Resolves the player sphere against all colliders. A few relaxation passes
 * handle corners where two surfaces meet. With the fixed 120 Hz timestep
 * and the default speed cap the player moves ~0.12 m per step, far less
 * than wall thickness + radius, so tunnelling does not occur at sane
 * tuning values.
 */
export function resolveCollisions(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  colliders: readonly Collider[],
  passes = 3,
): CollisionResult {
  let pos = position;
  let vel = velocity;
  let hit = false;
  for (let pass = 0; pass < passes; pass++) {
    let passHit = false;
    for (const collider of colliders) {
      const result =
        collider.kind === 'aabb'
          ? resolveAgainstAabb(pos, vel, radius, collider.min, collider.max)
          : resolveAgainstSphere(pos, vel, radius, collider.center, collider.radius);
      if (result.hit) {
        pos = result.position;
        vel = result.velocity;
        passHit = true;
        hit = true;
      }
    }
    if (!passHit) break;
  }
  return { position: pos, velocity: vel, hit };
}
