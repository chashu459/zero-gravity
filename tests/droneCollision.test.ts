import { describe, expect, it } from 'vitest';
import { vec3 } from '../src/core/vec3';
import { collideWithDrones, type DroneBody } from '../src/physics/droneCollision';

const stationary: DroneBody = { position: vec3(0, 0, 0), velocity: vec3(), radius: 0.35 };

describe('drone collision', () => {
  it('separates overlapping drones', () => {
    const result = collideWithDrones(vec3(0.3, 0, 0), vec3(), 0.35, [stationary], 0.85);
    expect(result.position.x).toBeCloseTo(0.7, 9);
  });

  it('equal masses split the impulse: half local, half relayed', () => {
    const withId: DroneBody = { ...stationary, id: 7 };
    const result = collideWithDrones(vec3(0.69, 0, 0), vec3(-4, 1, 0), 0.35, [withId], 0.85);
    // Local: -4 + 4*(1.85)/2 = -0.3 (ploughs on slowly, shoving the other)
    expect(result.velocity.x).toBeCloseTo(-4 + (4 * 1.85) / 2, 9);
    expect(result.velocity.y).toBeCloseTo(1, 9); // tangential preserved
    expect(result.event?.impactSpeed).toBeCloseTo(4, 9);
    // Relayed: the stationary drone gets shoved at -(4*1.85)/2
    expect(result.impulses).toHaveLength(1);
    expect(result.impulses[0]?.targetId).toBe(7);
    expect(result.impulses[0]?.deltaVelocity.x).toBeCloseTo(-(4 * 1.85) / 2, 9);
  });

  it('head-on approach rebounds relative to the other drone', () => {
    const incoming: DroneBody = {
      position: vec3(0, 0, 0),
      velocity: vec3(3, 0, 0),
      radius: 0.35,
    };
    // Player moving -3, other +3: relative approach 6, half impulse each.
    const result = collideWithDrones(vec3(0.69, 0, 0), vec3(-3, 0, 0), 0.35, [incoming], 0.85);
    expect(result.velocity.x).toBeCloseTo(-3 + (6 * 1.85) / 2, 9);
  });

  it('no bounce when already separating, no event when not touching', () => {
    const separating = collideWithDrones(vec3(0.69, 0, 0), vec3(2, 0, 0), 0.35, [stationary], 0.85);
    expect(separating.velocity.x).toBeCloseTo(2, 9);
    expect(separating.event).toBeNull();

    const far = collideWithDrones(vec3(5, 0, 0), vec3(-4, 0, 0), 0.35, [stationary], 0.85);
    expect(far.velocity.x).toBeCloseTo(-4, 9);
    expect(far.event).toBeNull();
  });
});
