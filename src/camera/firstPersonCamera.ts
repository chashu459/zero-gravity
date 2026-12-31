/**
 * First-person camera: a pure projection of player state into Three.js.
 *
 * The camera copies the player's position and orientation quaternion
 * verbatim. It applies no smoothing, no upright correction, and no
 * look-at target — in zero gravity there is nothing to correct toward.
 * (If camera feel experiments come later, this is the module to change;
 * the simulation should stay untouched.)
 */

import * as THREE from 'three';
import { dot, type Vec3 } from '../core/vec3';
import { playerBasis, type PlayerState } from '../player/playerState';

export function createFirstPersonCamera(fieldOfViewDeg: number): THREE.PerspectiveCamera {
  // Near/far kept tight for depth-buffer precision (z-fighting headroom);
  // the whole environment fits well inside 180 m from any interior point.
  const camera = new THREE.PerspectiveCamera(fieldOfViewDeg, 1, 0.1, 180);
  // Three.js cameras look down local -Z with local +Y toward the top of
  // the head — exactly the player-local convention, so the quaternion
  // transfers directly with no axis conversion.
  return camera;
}

const FLIP_Y = new THREE.Quaternion(0, 1, 0, 0); // 180° about head axis

export function syncCameraToPlayer(
  camera: THREE.PerspectiveCamera,
  player: PlayerState,
  fieldOfViewDeg: number,
  flipped = false,
): void {
  camera.position.set(player.position.x, player.position.y, player.position.z);
  const q = player.orientation;
  camera.quaternion.set(q.x, q.y, q.z, q.w);
  if (flipped) camera.quaternion.multiply(FLIP_Y);
  if (camera.fov !== fieldOfViewDeg) {
    camera.fov = fieldOfViewDeg;
    camera.updateProjectionMatrix();
  }
}

export interface ProjectedDirection {
  /** Normalised device coordinates, clamped to the screen edge. */
  ndcX: number;
  ndcY: number;
  /** Unclamped NDC — the true direction, for edge-arrow angle. */
  rawNdcX: number;
  rawNdcY: number;
  /** True when the direction points behind the player. */
  behind: boolean;
  /** True when the marker had to be clamped to the screen edge. */
  clamped: boolean;
}

/**
 * Projects a world-space direction (e.g. velocity) into screen space for
 * the prograde/retrograde HUD markers. Uses only the player's own basis —
 * again, no world-up reference.
 */
export function projectDirection(
  direction: Vec3,
  player: PlayerState,
  fieldOfViewDeg: number,
  aspect: number,
): ProjectedDirection {
  const basis = playerBasis(player);
  const x = dot(direction, basis.right);
  const y = dot(direction, basis.head);
  const z = dot(direction, basis.forward); // > 0 means in front

  const tanHalfFov = Math.tan((fieldOfViewDeg * Math.PI) / 360);
  // For behind-player directions, project the mirrored direction so the
  // marker hugs the edge nearest to where the direction actually is.
  const denom = Math.abs(z) < 1e-6 ? 1e-6 : Math.abs(z);
  let ndcX = x / denom / (tanHalfFov * aspect);
  let ndcY = y / denom / tanHalfFov;
  if (z < 0) {
    ndcX = -ndcX;
    ndcY = -ndcY;
  }
  // Directly behind: raw direction is ~zero and the marker would sit at
  // screen centre pointing nowhere. Push it to the bottom edge instead —
  // "turn around" reads as down-and-back.
  if (z <= 0 && Math.hypot(ndcX, ndcY) < 0.25) {
    ndcY = -1;
  }
  const limit = 0.92;
  const clamped = Math.abs(ndcX) > limit || Math.abs(ndcY) > limit || z <= 0;
  const rawNdcX = ndcX;
  const rawNdcY = ndcY;
  ndcX = Math.max(-limit, Math.min(limit, ndcX));
  ndcY = Math.max(-limit, Math.min(limit, ndcY));
  return { ndcX, ndcY, rawNdcX, rawNdcY, behind: z <= 0, clamped };
}
