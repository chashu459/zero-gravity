/**
 * Collision shapes, surface types, and sphere-vs-world resolution.
 *
 * The player is treated as a sphere. The environment is built from
 * axis-aligned boxes (walls, beams, crates, frames, pads) and spheres
 * (floating obstacles), and every solid visual registers a matching
 * collider, so what you see is what you bump into.
 *
 * Surfaces:
 *  - `panel`  — standard hull panel: inelastic, frictionless slide.
 *  - `bouncy` — rubber pad: reflects the into-surface velocity scaled by
 *               restitution (small impacts settle instead of jittering).
 *  - `padded` — foam mat: absorbs the impact and strongly damps sliding.
 *  - `boost`  — launch pad: sets the away-from-surface velocity to the
 *               configured boost speed, tangential velocity preserved.
 *
 * Resolution is positional: push the sphere out of penetration, then apply
 * the surface response to velocity. The strongest impact of the step is
 * reported as a CollisionEvent (material + impact speed) for sound/HUD.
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

export type SurfaceType = 'panel' | 'bouncy' | 'padded' | 'boost' | 'hazard' | 'dark';

export type Collider =
  | { kind: 'aabb'; min: Vec3; max: Vec3; surface: SurfaceType }
  | { kind: 'sphere'; center: Vec3; radius: number; surface: SurfaceType };

export const aabbFromCenterSize = (
  center: Vec3,
  size: Vec3,
  surface: SurfaceType = 'panel',
): Collider => ({
  kind: 'aabb',
  min: vec3(center.x - size.x / 2, center.y - size.y / 2, center.z - size.z / 2),
  max: vec3(center.x + size.x / 2, center.y + size.y / 2, center.z + size.z / 2),
  surface,
});

export interface CollisionEvent {
  surface: SurfaceType;
  /** Speed into the surface at impact, m/s (boost pads report boost speed). */
  impactSpeed: number;
  /** Surface normal pointing away from the surface, toward the player. */
  normal: Vec3;
  position: Vec3;
}

export interface CollisionOptions {
  /** Bouncy-surface restitution, 0..1 (fraction of impact speed reflected). */
  bounceRestitution: number;
  /** Panel (hull metal) restitution: metal-on-metal clang bounce. */
  panelRestitution: number;
  /** Boost-pad launch speed away from the surface, m/s. */
  boostSpeed: number;
  /** Timestep, for padded-surface sliding friction. */
  dt: number;
}

export const DEFAULT_COLLISION_OPTIONS: CollisionOptions = {
  bounceRestitution: 0.72,
  panelRestitution: 0.45,
  boostSpeed: 9,
  dt: 1 / 120,
};

/** Impacts slower than this are scrapes, not events (no sound). */
export const IMPACT_EVENT_THRESHOLD = 0.3;
/** Bouncy impacts slower than this settle instead of reflecting. */
const BOUNCE_SETTLE_SPEED = 0.8;

export interface CollisionResult {
  position: Vec3;
  velocity: Vec3;
  /** True if the player touched anything during resolution. */
  hit: boolean;
  /** Strongest impact this resolution, if it clears the event threshold. */
  event: CollisionEvent | null;
}

interface SurfaceResponse {
  velocity: Vec3;
  impactSpeed: number;
}

function applySurfaceResponse(
  velocity: Vec3,
  normal: Vec3,
  surface: SurfaceType,
  options: CollisionOptions,
): SurfaceResponse {
  const normalSpeed = dot(velocity, normal); // < 0 means moving into surface
  const impactSpeed = Math.max(0, -normalSpeed);
  const tangential = sub(velocity, scale(normal, normalSpeed));

  switch (surface) {
    case 'bouncy':
      if (impactSpeed > BOUNCE_SETTLE_SPEED) {
        return {
          velocity: add(tangential, scale(normal, impactSpeed * options.bounceRestitution)),
          impactSpeed,
        };
      }
      return { velocity: normalSpeed < 0 ? tangential : velocity, impactSpeed };
    case 'padded': {
      // Hard impact: most sliding speed is absorbed too. Sustained contact:
      // strong friction over time.
      const tangentialScale =
        impactSpeed > IMPACT_EVENT_THRESHOLD ? 0.45 : Math.exp(-5 * options.dt);
      const damped = scale(tangential, tangentialScale);
      return { velocity: normalSpeed < 0 ? damped : add(damped, scale(normal, normalSpeed)), impactSpeed };
    }
    case 'boost':
      return {
        velocity: add(tangential, scale(normal, options.boostSpeed)),
        impactSpeed: Math.max(impactSpeed, options.boostSpeed),
      };
    case 'panel':
    default: {
      // Hull metal: springy clang, slight tangential scrape loss on hard
      // hits, gentle contacts settle so you can still rest against a wall.
      if (impactSpeed > 0.4) {
        const scraped = scale(tangential, 0.92);
        return {
          velocity: add(scraped, scale(normal, impactSpeed * options.panelRestitution)),
          impactSpeed,
        };
      }
      return { velocity: normalSpeed < 0 ? tangential : velocity, impactSpeed };
    }
  }
}

const makeEvent = (
  surface: SurfaceType,
  response: SurfaceResponse,
  normal: Vec3,
  position: Vec3,
): CollisionEvent | null =>
  surface === 'boost' || surface === 'hazard' || response.impactSpeed >= IMPACT_EVENT_THRESHOLD
    ? { surface, impactSpeed: response.impactSpeed, normal, position }
    : null;

function resolveAgainstAabb(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  collider: Extract<Collider, { kind: 'aabb' }>,
  options: CollisionOptions,
): CollisionResult {
  const { min, max } = collider;
  const closest = vec3(
    Math.min(Math.max(position.x, min.x), max.x),
    Math.min(Math.max(position.y, min.y), max.y),
    Math.min(Math.max(position.z, min.z), max.z),
  );
  const delta = sub(position, closest);
  const distSq = lengthSquared(delta);

  if (distSq > radius * radius) return { position, velocity, hit: false, event: null };

  if (distSq > 1e-12) {
    const dist = Math.sqrt(distSq);
    const normal = scale(delta, 1 / dist);
    const resolvedPosition = add(closest, scale(normal, radius));
    const response = applySurfaceResponse(velocity, normal, collider.surface, options);
    return {
      position: resolvedPosition,
      velocity: response.velocity,
      hit: true,
      event: makeEvent(collider.surface, response, normal, resolvedPosition),
    };
  }

  // Centre is inside the box (deep penetration): exit through nearest face.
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
    bestSign > 0 ? component(max, bestAxis) + radius : component(min, bestAxis) - radius;
  const resolvedPosition = withComponent(position, bestAxis, exitCoordinate);
  const response = applySurfaceResponse(velocity, normal, collider.surface, options);
  return {
    position: resolvedPosition,
    velocity: response.velocity,
    hit: true,
    event: makeEvent(collider.surface, response, normal, resolvedPosition),
  };
}

function resolveAgainstSphere(
  position: Vec3,
  velocity: Vec3,
  radius: number,
  collider: Extract<Collider, { kind: 'sphere' }>,
  options: CollisionOptions,
): CollisionResult {
  const delta = sub(position, collider.center);
  const minDist = radius + collider.radius;
  const dist = length(delta);
  if (dist >= minDist) return { position, velocity, hit: false, event: null };
  const normal = dist > 1e-12 ? scale(delta, 1 / dist) : vec3(1, 0, 0);
  const resolvedPosition = add(collider.center, scale(normal, minDist));
  const response = applySurfaceResponse(velocity, normal, collider.surface, options);
  return {
    position: resolvedPosition,
    velocity: response.velocity,
    hit: true,
    event: makeEvent(collider.surface, response, normal, resolvedPosition),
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
  options: CollisionOptions = DEFAULT_COLLISION_OPTIONS,
  passes = 3,
): CollisionResult {
  let pos = position;
  let vel = velocity;
  let hit = false;
  let strongest: CollisionEvent | null = null;
  for (let pass = 0; pass < passes; pass++) {
    let passHit = false;
    for (const collider of colliders) {
      const result =
        collider.kind === 'aabb'
          ? resolveAgainstAabb(pos, vel, radius, collider, options)
          : resolveAgainstSphere(pos, vel, radius, collider, options);
      if (result.hit) {
        pos = result.position;
        vel = result.velocity;
        passHit = true;
        hit = true;
        if (
          result.event &&
          (!strongest || result.event.impactSpeed > strongest.impactSpeed)
        ) {
          strongest = result.event;
        }
      }
    }
    if (!passHit) break;
  }
  return { position: pos, velocity: vel, hit, event: strongest };
}
