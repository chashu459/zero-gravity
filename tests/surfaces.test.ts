import { describe, expect, it } from 'vitest';
import { impactGain, impactIntensity } from '../src/audio/collisionSound';
import { DEFAULT_MOVEMENT_CONFIG, type MovementConfig } from '../src/config/movementConfig';
import { vec3 } from '../src/core/vec3';
import { aabbFromCenterSize, type Collider, type SurfaceType } from '../src/physics/colliders';
import { NEUTRAL_INTENT, stepMovement } from '../src/physics/movement';
import { createPlayerState } from '../src/player/playerState';

const config: MovementConfig = { ...DEFAULT_MOVEMENT_CONFIG, maxSpeedUncapped: true };
const DT = 1 / 120;

/** Wall whose inner face is the plane z = -2, player drifting into it. */
const wall = (surface: SurfaceType): Collider =>
  aabbFromCenterSize(vec3(0, 0, -2.3), vec3(10, 10, 0.6), surface);

function collide(
  surface: SurfaceType,
  velocity: { x: number; y: number; z: number },
  seconds = 1,
) {
  const player = createPlayerState();
  player.velocity = vec3(velocity.x, velocity.y, velocity.z);
  let lastEvent = null as ReturnType<typeof stepMovement>;
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    const event = stepMovement(player, NEUTRAL_INTENT, config, [wall(surface)], DT);
    if (event) lastEvent = event;
  }
  return { player, event: lastEvent };
}

describe('surface responses', () => {
  it('panel: metal-on-metal bounce with scrape loss', () => {
    const { player, event } = collide('panel', { x: 2, y: 0, z: -6 });
    expect(player.velocity.z).toBeCloseTo(6 * config.panelRestitution, 5);
    expect(player.velocity.x).toBeCloseTo(2 * 0.92, 9);
    expect(event?.surface).toBe('panel');
    expect(event?.impactSpeed).toBeCloseTo(6, 5);
  });

  it('panel: gentle contact settles instead of jittering', () => {
    const { player } = collide('panel', { x: 0, y: 0, z: -0.3 }, 8);
    expect(player.velocity.z).toBeCloseTo(0, 9);
  });

  it('bouncy: reflects into-surface speed scaled by restitution', () => {
    const { player, event } = collide('bouncy', { x: 2, y: 0, z: -6 }, 0.5);
    expect(player.velocity.z).toBeCloseTo(6 * config.bounceRestitution, 5);
    expect(player.velocity.x).toBeCloseTo(2, 9); // tangential preserved
    expect(event?.surface).toBe('bouncy');
    expect(event?.impactSpeed).toBeCloseTo(6, 5);
  });

  it('bouncy: gentle contact settles instead of jittering', () => {
    const { player } = collide('bouncy', { x: 0, y: 0, z: -0.5 }, 4);
    expect(player.velocity.z).toBeCloseTo(0, 9);
  });

  it('padded: absorbs impact and most sliding speed', () => {
    const { player, event } = collide('padded', { x: 4, y: 0, z: -6 }, 0.5);
    expect(player.velocity.z).toBeCloseTo(0, 9);
    expect(player.velocity.x).toBeLessThan(4 * 0.5);
    expect(player.velocity.x).toBeGreaterThan(0);
    expect(event?.surface).toBe('padded');
  });

  it('boost: launches away at boost speed, tangential preserved', () => {
    const { player, event } = collide('boost', { x: 1.5, y: 0, z: -3 }, 1);
    expect(player.velocity.z).toBeCloseTo(config.boostSpeed, 5);
    expect(player.velocity.x).toBeCloseTo(1.5, 9);
    expect(event?.surface).toBe('boost');
  });

  it('scrapes below the threshold produce no event', () => {
    const { event } = collide('panel', { x: 3, y: 0, z: -0.1 });
    expect(event).toBeNull();
  });
});

describe('collision sound mapping', () => {
  it('intensity scales with impact speed and clamps', () => {
    expect(impactIntensity(0)).toBe(0);
    expect(impactIntensity(6)).toBeCloseTo(0.5, 9);
    expect(impactIntensity(30)).toBe(1);
  });

  it('gain grows with intensity without clipping range', () => {
    expect(impactGain(0)).toBeGreaterThan(0);
    expect(impactGain(0.5)).toBeGreaterThan(impactGain(0.1));
    expect(impactGain(1)).toBeLessThanOrEqual(0.55);
  });
});

describe('thin wall tunnelling', () => {
  it('fast drone at server tick rate does not clip through a grid wall', () => {
    // 0.42 m panel (grid wall in-world), 14 m/s, 60 Hz server tick.
    const thin = aabbFromCenterSize(vec3(0, 0, -2.21), vec3(10, 10, 0.42), 'panel');
    const player = createPlayerState();
    player.velocity = vec3(0, 0, -14);
    for (let i = 0; i < 60; i++) {
      stepMovement(player, NEUTRAL_INTENT, config, [thin], 1 / 60);
      expect(player.position.z).toBeGreaterThan(-2.21);
    }
  });
});
