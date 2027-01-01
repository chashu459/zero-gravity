/**
 * Zero-gravity movement integration.
 *
 * Rules of this world, in order of importance:
 *  1. Velocity persists. Nothing decays it except thrust, braking, and
 *     bumping into geometry. There is no drag and no gravity.
 *  2. Orientation and velocity are independent. Rotating (mouse or roll)
 *     never changes velocity; thrust is the only coupling, and it uses the
 *     orientation at the moment of the step.
 *  3. Thrust is acceleration, not a velocity set. Releasing the keys
 *     leaves the player drifting at whatever velocity they built up.
 *  4. Braking cancels only your OWN momentum (thrust, bumps, boosts),
 *     whatever direction you're facing. Velocity imparted by gravity is
 *     tracked separately and braking cannot touch it — in a gravity well
 *     you keep falling; escape takes thrust, not brake.
 *
 * This module has no Three.js or DOM dependency and is unit-tested directly.
 */

import type { MovementConfig } from '../config/movementConfig';
import { gravityAcceleration, type GravityNode } from './gravity';
import { add, length, normalize, scale, sub, vec3, type Vec3 } from '../core/vec3';
import { applyLocalRotation, playerBasis, type PlayerState } from '../player/playerState';
import {
  resolveCollisions,
  type Collider,
  type CollisionEvent,
} from './colliders';

/**
 * What the player is asking for this step, in player-local terms.
 * Each thrust axis is -1, 0, or 1 (opposing keys cancel).
 */
export interface MovementIntent {
  /** +1 = thrust along looking direction, -1 = backward. */
  forward: number;
  /** +1 = thrust to the player's right, -1 = left. */
  right: number;
  /** +1 = thrust toward the top of the player's head, -1 = toward the feet. */
  head: number;
  /** +1 = roll left (Q), -1 = roll right (E), 0 = no roll. */
  roll: number;
  /** True while the brake control is held. */
  braking: boolean;
}

/** Newly-activated thrust axes vs previous step, as a normalised local
 * direction (x right, y head, z backward), or null. Simultaneous diagonal
 * presses normalise to one impulse; adding an axis later kicks only that
 * axis; sign flips count as new. Shared by sim (impulse) and client
 * (feedback) so they agree on when a kick happened. */
export function thrustKickDirection(
  prev: { forward: number; right: number; head: number },
  intent: { forward: number; right: number; head: number },
): Vec3 | null {
  const fresh = (now: number, before: number) => (now !== 0 && now !== before ? now : 0);
  const local = vec3(
    fresh(intent.right, prev.right),
    fresh(intent.head, prev.head),
    -fresh(intent.forward, prev.forward),
  );
  const magnitude = length(local);
  return magnitude > 0 ? scale(local, 1 / magnitude) : null;
}

/** Weighted initial-impulse vector (local space, m/s) for newly-activated
 * axes: forward gets the strong primary kick, lateral/vertical the small
 * adjustment kick, backward 60% of forward. Total magnitude is capped at
 * the forward impulse so diagonals don't multiply it. */
export function thrustKickVector(
  prev: { forward: number; right: number; head: number },
  intent: { forward: number; right: number; head: number },
  config: MovementConfig,
): Vec3 | null {
  const fresh = (now: number, before: number) => (now !== 0 && now !== before ? now : 0);
  const fwd = fresh(intent.forward, prev.forward);
  const local = vec3(
    fresh(intent.right, prev.right) * config.lateralImpulse,
    fresh(intent.head, prev.head) * config.lateralImpulse,
    -fwd * config.forwardImpulse * (fwd > 0 ? 1 : 0.6),
  );
  const magnitude = length(local);
  if (magnitude === 0) return null;
  const cap = Math.max(config.forwardImpulse, config.lateralImpulse);
  return magnitude > cap ? scale(local, cap / magnitude) : local;
}

export const NEUTRAL_INTENT: MovementIntent = {
  forward: 0,
  right: 0,
  head: 0,
  roll: 0,
  braking: false,
};

/**
 * Advances the player by one fixed timestep.
 *
 * Order within the step: roll → thrust acceleration → braking → position
 * integration → collision resolution (surface response) → speed cap.
 * Braking is applied after thrust so that holding brake reliably wins over
 * a thrust key held at the same time (given brake strength > acceleration,
 * as in the defaults). Returns the strongest collision event of the step
 * (for sound), or null.
 */
export function stepMovement(
  state: PlayerState,
  intent: MovementIntent,
  config: MovementConfig,
  colliders: readonly Collider[],
  dt: number,
  gravityNodes: readonly GravityNode[] = [],
  gravityScale = 1,
): CollisionEvent | null {
  // 1. Roll about the local backward axis (+Z). Positive roll (Q) tilts the
  //    head axis toward the player's left. Velocity is untouched.
  if (intent.roll !== 0) {
    applyLocalRotation(state, vec3(0, 0, 1), intent.roll * config.rollSpeed * dt);
  }

  // 2. Thrust, relative to the current orientation. The combined intent is
  //    normalised when diagonal so thrusting diagonally is not faster than
  //    thrusting along a single axis.
  const basis = playerBasis(state);
  const thrustLocal = vec3(intent.right, intent.head, -intent.forward);
  const thrustMagnitude = length(thrustLocal);
  // Initial thrust impulse: a small immediate kick when input begins, so
  // starting from rest feels responsive; sustained thrust is unchanged
  // acceleration and momentum rules are untouched.
  // Defensive: state objects built outside createPlayerState (server
  // spawn) may lack newer fields; never crash the sim over it.
  state.prevThrust ??= { forward: 0, right: 0, head: 0 };
  const kickLocal = thrustKickVector(state.prevThrust, intent, config);
  if (kickLocal) {
    const kickWorld = add(
      add(scale(basis.right, kickLocal.x), scale(basis.head, kickLocal.y)),
      scale(basis.forward, -kickLocal.z),
    );
    state.velocity = add(state.velocity, kickWorld);
  }
  state.prevThrust = { forward: intent.forward, right: intent.right, head: intent.head };
  if (thrustMagnitude > 0) {
    // Per-axis propulsion: forward is the primary engine, lateral/vertical
    // are weaker adjustment thrusters, backward is 60% of forward. The
    // combined vector is capped at forward acceleration so diagonals
    // steer the thrust rather than multiplying it.
    const accelLocal = vec3(
      intent.right * config.lateralAcceleration,
      intent.head * config.lateralAcceleration,
      -intent.forward *
        config.forwardAcceleration *
        (intent.forward > 0 ? 1 : 0.6),
    );
    const accelMagnitude = length(accelLocal);
    const capped =
      accelMagnitude > config.forwardAcceleration
        ? scale(accelLocal, config.forwardAcceleration / accelMagnitude)
        : accelLocal;
    const worldAccel = add(
      add(scale(basis.right, capped.x), scale(basis.head, capped.y)),
      scale(basis.forward, -capped.z),
    );
    state.velocity = add(state.velocity, scale(worldAccel, dt));
  }

  // 2b. Gravity fields pull regardless of orientation (zero elsewhere).
  // Tracked as its own velocity component so braking can't cancel it.
  let gravityAccel = vec3();
  for (const node of gravityNodes) {
    gravityAccel = add(gravityAccel, scale(gravityAcceleration(state.position, node), gravityScale));
  }
  if (length(gravityAccel) > 0) {
    const delta = scale(gravityAccel, dt);
    state.gravityVelocity = add(state.gravityVelocity, delta);
    state.velocity = add(state.velocity, delta);
  } else if (length(state.gravityVelocity) > 0) {
    // Outside every field, gravity-imparted velocity is just momentum
    // again — fold it into your own so braking works normally.
    state.gravityVelocity = vec3();
  }

  // 3. Braking: cancel your own momentum only (total − gravity part).
  if (intent.braking) {
    const own = sub(state.velocity, state.gravityVelocity);
    const ownSpeed = length(own);
    if (ownSpeed > 0) {
      const reduction = config.brakeStrength * dt;
      const reducedOwn =
        reduction >= ownSpeed ? vec3() : scale(own, (ownSpeed - reduction) / ownSpeed);
      state.velocity = add(state.gravityVelocity, reducedOwn);
    }
  }

  // 4. Integrate position, then resolve collisions with surface response
  //    (panel slide / bouncy reflect / padded absorb / boost launch).
  //    Substepped so a fast drone can never cross a thin wall panel's
  //    mid-plane in one step (the resolver would exit it through the
  //    far face — clipping through).
  const travel = length(state.velocity) * dt;
  const substeps = Math.max(1, Math.min(24, Math.ceil(travel / 0.07)));
  let strongestEvent: CollisionEvent | null = null;
  for (let i = 0; i < substeps; i++) {
    state.position = add(state.position, scale(state.velocity, dt / substeps));
    const resolved = resolveCollisions(state.position, state.velocity, config.playerRadius, colliders, {
      bounceRestitution: config.bounceRestitution,
      panelRestitution: config.panelRestitution,
      boostSpeed: config.boostSpeed,
      dt: dt / substeps,
    });
    state.position = resolved.position;
    state.velocity = resolved.velocity;
    if (resolved.event && (!strongestEvent || resolved.event.impactSpeed > strongestEvent.impactSpeed)) {
      strongestEvent = resolved.event;
    }
  }

  // 5. Optional speed cap (direction preserved), after collisions so a
  //    boost pad cannot exceed it either.
  if (!config.maxSpeedUncapped) {
    const speed = length(state.velocity);
    if (speed > config.maxSpeed && speed > 0) {
      state.velocity = scale(state.velocity, config.maxSpeed / speed);
    }
  }

  return strongestEvent;
}

/** Convenience for HUD/tests: current speed in m/s. */
export const playerSpeed = (state: PlayerState): number => length(state.velocity);

/** Unit velocity direction, or the zero vector when stationary. */
export const velocityDirection = (state: PlayerState): Vec3 =>
  normalize(state.velocity);
