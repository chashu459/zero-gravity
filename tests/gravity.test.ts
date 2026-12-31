import { describe, expect, it } from 'vitest';
import { DEFAULT_MOVEMENT_CONFIG } from '../src/config/movementConfig';
import { length, vec3 } from '../src/core/vec3';
import { gravityAcceleration, gravityStrengthAt, type GravityNode } from '../src/physics/gravity';
import { NEUTRAL_INTENT, stepMovement } from '../src/physics/movement';
import { createPlayerState } from '../src/player/playerState';

const node: GravityNode = { position: vec3(0, 0, 0), strength: 90, radius: 16 };

describe('gravity node', () => {
  it('pulls toward the node, stronger when closer', () => {
    const far = gravityAcceleration(vec3(10, 0, 0), node);
    const near = gravityAcceleration(vec3(3, 0, 0), node);
    expect(far.x).toBeLessThan(0);
    expect(length(near)).toBeGreaterThan(length(far));
    expect(gravityStrengthAt(vec3(10, 0, 0), node)).toBeCloseTo(90 / 104, 5);
  });

  it('has no effect outside its radius (ordinary areas stay zero-G)', () => {
    expect(length(gravityAcceleration(vec3(20, 0, 0), node))).toBe(0);
  });

  it('acceleration is capped near the centre so thrust can escape', () => {
    expect(length(gravityAcceleration(vec3(0.5, 0, 0), node))).toBeLessThanOrEqual(14);
  });

  it('drifting drone accelerates toward the node in the movement step', () => {
    const player = createPlayerState();
    player.position = vec3(8, 0, 0);
    const config = { ...DEFAULT_MOVEMENT_CONFIG, maxSpeedUncapped: true };
    for (let i = 0; i < 120; i++) {
      stepMovement(player, NEUTRAL_INTENT, config, [], 1 / 120, [node]);
    }
    expect(player.velocity.x).toBeLessThan(0);
    expect(player.position.x).toBeLessThan(8);
  });
});
