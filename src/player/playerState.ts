/**
 * Player state and orientation control.
 *
 * The player is a point with a collision radius, a velocity, and an
 * orientation quaternion. Position, velocity, and orientation are fully
 * independent: rotating never changes velocity, and drifting never rotates
 * the player. There is no body simulation, angular momentum, or tumbling —
 * orientation is under direct control.
 */

import {
  orientationBasis,
  quatFromAxisAngle,
  quatIdentity,
  quatMultiply,
  quatNormalize,
  type OrientationBasis,
  type Quaternion,
} from '../core/quaternion';
import { vec3, type Vec3 } from '../core/vec3';

export interface PlayerState {
  position: Vec3;
  /** Total velocity (own momentum + gravity component). */
  velocity: Vec3;
  /**
   * The part of velocity imparted by gravity fields. Braking cancels only
   * your own momentum (velocity − gravityVelocity); gravity keeps pulling.
   * Folds back into own momentum once outside every gravity field.
   */
  gravityVelocity: Vec3;
  orientation: Quaternion;
  /** Previous step's thrust axes, for initial-thrust impulse edge detection. */
  prevThrust: { forward: number; right: number; head: number };
}

/**
 * Spawn pose: centre of the central chamber, identity orientation, at rest.
 * Identity is just a starting point, not an "upright" pose — nothing in the
 * system treats it as special or pulls the player back toward it.
 */
export function createPlayerState(): PlayerState {
  return {
    position: vec3(0, 0, 0),
    velocity: vec3(),
    gravityVelocity: vec3(),
    orientation: quatIdentity(),
    prevThrust: { forward: 0, right: 0, head: 0 },
  };
}

export function resetPlayerState(state: PlayerState): void {
  const fresh = createPlayerState();
  state.position = fresh.position;
  state.velocity = fresh.velocity;
  state.gravityVelocity = fresh.gravityVelocity;
  state.orientation = fresh.orientation;
  state.prevThrust = fresh.prevThrust;
}

export const playerBasis = (state: PlayerState): OrientationBasis =>
  orientationBasis(state.orientation);

/**
 * Rotates the player about one of their own local axes.
 * `localAxis` is expressed in player space: (1,0,0) right, (0,1,0) head,
 * (0,0,1) backward. This is the only way orientation ever changes.
 */
export function applyLocalRotation(
  state: PlayerState,
  localAxis: Vec3,
  angleRad: number,
): void {
  if (angleRad === 0) return;
  const rotation = quatFromAxisAngle(localAxis, angleRad);
  state.orientation = quatNormalize(quatMultiply(state.orientation, rotation));
}

/**
 * Mouse look: yaw about the local head axis (+Y), pitch about the local
 * right axis (+X). Moving the mouse right turns the view right relative to
 * the player's current orientation — whatever that happens to be. No world
 * axis is consulted, so this behaves identically in every orientation and
 * can never gimbal-lock or snap upright.
 */
export function applyMouseLook(
  state: PlayerState,
  deltaXPixels: number,
  deltaYPixels: number,
  sensitivityRadPerPixel: number,
): void {
  applyLocalRotation(state, vec3(0, 1, 0), -deltaXPixels * sensitivityRadPerPixel);
  applyLocalRotation(state, vec3(1, 0, 0), -deltaYPixels * sensitivityRadPerPixel);
}
