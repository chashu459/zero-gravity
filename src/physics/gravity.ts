/**
 * Point-gravity fields (artificial gravity nodes).
 *
 * A node attracts everything within its radius toward its position, with
 * strength growing as you approach (inverse-square with softening, capped
 * so the centre is escapable with thrust). Outside the radius: pure zero-G.
 * Structured as a list of fields so other gravity behaviours can be added
 * later without touching movement code.
 */

import { length, scale, sub, vec3, type Vec3 } from '../core/vec3';

export interface GravityNode {
  position: Vec3;
  /** Gravitational parameter μ: acceleration = μ / (d² + softening). */
  strength: number;
  /** Field radius in metres; no effect beyond it. */
  radius: number;
}

const SOFTENING = 4; // m², avoids singularity at the centre
const MAX_ACCELERATION = 14; // m/s² cap

/** Acceleration toward the node at a position, or zero outside the field. */
export function gravityAcceleration(position: Vec3, node: GravityNode): Vec3 {
  const delta = sub(node.position, position);
  const distance = length(delta);
  if (distance > node.radius || distance < 1e-6) return vec3();
  const raw = node.strength / (distance * distance + SOFTENING);
  const magnitude = Math.sign(raw) * Math.min(Math.abs(raw), MAX_ACCELERATION);
  return scale(delta, magnitude / distance);
}

/** Field strength (m/s²) at a position — for the debug readout. */
export function gravityStrengthAt(position: Vec3, node: GravityNode): number {
  return length(gravityAcceleration(position, node));
}

/**
 * The node pulses: full strength, ramps down, lets go entirely for a few
 * seconds (the escape window), ramps back up. Phase is derived from epoch
 * time so server simulation and client visuals agree without syncing.
 * Cycle 14 s: 9 on, 1 ramp down, 3 off, 1 ramp up.
 */
export const GRAVITY_PULSE_CYCLE = 14;
export function gravityPulseScale(epochSeconds: number): number {
  const t = ((epochSeconds % GRAVITY_PULSE_CYCLE) + GRAVITY_PULSE_CYCLE) % GRAVITY_PULSE_CYCLE;
  if (t < 9) return 1;
  if (t < 10) return 1 - (t - 9);
  if (t < 13) return 0;
  return t - 13;
}
