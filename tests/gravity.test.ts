import { describe, expect, it } from 'vitest';
import { DEFAULT_MOVEMENT_CONFIG } from '../src/config/movementConfig';
import { length, vec3 } from '../src/core/vec3';
import { gravityAcceleration, gravityPulseScale, gravityStrengthAt, type GravityNode } from '../src/physics/gravity';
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

describe('gravity pulse', () => {
  it('full strength, ramps down, off window, ramps up', () => {
    expect(gravityPulseScale(0)).toBe(1);
    expect(gravityPulseScale(8.9)).toBe(1);
    expect(gravityPulseScale(9.5)).toBeCloseTo(0.5, 5);
    expect(gravityPulseScale(11)).toBe(0);
    expect(gravityPulseScale(12.9)).toBe(0);
    expect(gravityPulseScale(13.5)).toBeCloseTo(0.5, 5);
    expect(gravityPulseScale(14)).toBe(1);
  });

  it('a trapped drone escapes during the off window', () => {
    // Resting 2 m from the core facing it; thrust backward (away) the
    // whole time. At full strength gravity wins; the pulse lets go.
    const player = createPlayerState();
    player.position = vec3(0, 0, 2);
    const intent = { ...NEUTRAL_INTENT, forward: -1 };
    let escapedAt = -1;
    for (let i = 0; i < 60 * 30; i++) {
      const t = i / 60;
      stepMovement(player, intent, DEFAULT_MOVEMENT_CONFIG, [], 1 / 60, [node], gravityPulseScale(t));
      if (length(player.position) > 10) { escapedAt = t; break; }
    }
    expect(escapedAt).toBeGreaterThan(9); // not before the first let-go
    expect(escapedAt).toBeLessThan(20);
  });
});
