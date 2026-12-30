/**
 * Quaternion orientation math for the simulation core (Three.js-free).
 *
 * Orientation convention
 * ----------------------
 * The player's orientation is stored ONLY as a unit quaternion `q` that maps
 * player-local directions into world directions:
 *
 *   worldDir = q * localDir
 *
 * Player-local axes (matching the Three.js camera convention):
 *   +X = right,  +Y = toward the top of the head,  -Z = looking direction.
 *
 * There is no Euler yaw/pitch/roll state and no reference to any world
 * "up" vector anywhere in this system. Yaw, pitch, and roll are rotations
 * about the player's *current local* axes:
 *
 *   yaw   = rotation about local +Y (head axis)
 *   pitch = rotation about local +X (right axis)
 *   roll  = rotation about local +Z (backward axis; forward is -Z)
 *
 * A local rotation `r` is applied as `q' = q * r`. Because every rotation
 * is local, the player can end up in any orientation and nothing ever
 * pulls them back toward an upright pose — there is no upright.
 */

import { vec3, type Vec3 } from './vec3';

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const quatIdentity = (): Quaternion => ({ x: 0, y: 0, z: 0, w: 1 });

export const quatFromAxisAngle = (axis: Vec3, angleRad: number): Quaternion => {
  const half = angleRad / 2;
  const s = Math.sin(half);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(half) };
};

/** Hamilton product. `multiply(a, b)` applies `b` first, then `a`. */
export const quatMultiply = (a: Quaternion, b: Quaternion): Quaternion => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

export const quatNormalize = (q: Quaternion): Quaternion => {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len <= 1e-12) return quatIdentity();
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
};

/** Rotates a vector by a unit quaternion: v' = q * v * q^-1. */
export const quatRotateVec = (q: Quaternion, v: Vec3): Vec3 => {
  // Expanded form: v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v)
  const cx = q.y * v.z - q.z * v.y + q.w * v.x;
  const cy = q.z * v.x - q.x * v.z + q.w * v.y;
  const cz = q.x * v.y - q.y * v.x + q.w * v.z;
  return vec3(
    v.x + 2 * (q.y * cz - q.z * cy),
    v.y + 2 * (q.z * cx - q.x * cz),
    v.z + 2 * (q.x * cy - q.y * cx),
  );
};

/** The player's three local axes expressed in world space. */
export interface OrientationBasis {
  /** Local +X in world space. */
  right: Vec3;
  /** Local +Y in world space — toward the top of the player's head. Not "up". */
  head: Vec3;
  /** Local -Z in world space — the looking direction. */
  forward: Vec3;
}

export const orientationBasis = (q: Quaternion): OrientationBasis => ({
  right: quatRotateVec(q, vec3(1, 0, 0)),
  head: quatRotateVec(q, vec3(0, 1, 0)),
  forward: quatRotateVec(q, vec3(0, 0, -1)),
});
