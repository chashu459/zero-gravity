/**
 * Minimal 3D vector math for the simulation core.
 *
 * Deliberately independent of Three.js: the physics/player code works with
 * these plain objects so it can be unit-tested (or ported) without a renderer.
 *
 * Coordinate system (world space, right-handed):
 *   +X, +Y, +Z are just three orthogonal axes. None of them is "up" —
 *   the world has no privileged direction. Axes only exist so positions
 *   can be written down and so the test environment can be built.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => vec3(a.x * s, a.y * s, a.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

export const cross = (a: Vec3, b: Vec3): Vec3 =>
  vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

export const lengthSquared = (a: Vec3): number => dot(a, a);
export const length = (a: Vec3): number => Math.sqrt(lengthSquared(a));

/** Returns the zero vector for a (near-)zero input instead of NaNs. */
export const normalize = (a: Vec3): Vec3 => {
  const len = length(a);
  return len > 1e-12 ? scale(a, 1 / len) : vec3();
};

export const clone = (a: Vec3): Vec3 => vec3(a.x, a.y, a.z);

/** Axis access by index: 0 = x, 1 = y, 2 = z. Used by generic box code. */
export type AxisIndex = 0 | 1 | 2;
export const AXES: readonly AxisIndex[] = [0, 1, 2];

export const component = (a: Vec3, axis: AxisIndex): number =>
  axis === 0 ? a.x : axis === 1 ? a.y : a.z;

export const withComponent = (a: Vec3, axis: AxisIndex, value: number): Vec3 => {
  const out = clone(a);
  if (axis === 0) out.x = value;
  else if (axis === 1) out.y = value;
  else out.z = value;
  return out;
};

export const axisUnit = (axis: AxisIndex, sign: 1 | -1 = 1): Vec3 =>
  withComponent(vec3(), axis, sign);
