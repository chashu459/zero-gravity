import { describe, expect, it } from 'vitest';
import { DEFAULT_MOVEMENT_CONFIG, type MovementConfig } from '../src/config/movementConfig';
import { length, vec3 } from '../src/core/vec3';
import { aabbFromCenterSize } from '../src/physics/colliders';
import { NEUTRAL_INTENT, stepMovement, type MovementIntent } from '../src/physics/movement';
import {
  applyLocalRotation,
  applyMouseLook,
  createPlayerState,
  playerBasis,
} from '../src/player/playerState';

const config: MovementConfig = {
  ...DEFAULT_MOVEMENT_CONFIG,
  forwardAcceleration: 9, // pinned: expectations below use a = 9 m/s²
  lateralAcceleration: 9,
  forwardImpulse: 0, // pinned off except in the impulse tests
  lateralImpulse: 0,
};
const DT = 1 / 120;

const intent = (partial: Partial<MovementIntent>): MovementIntent => ({
  ...NEUTRAL_INTENT,
  ...partial,
});

const run = (
  state: ReturnType<typeof createPlayerState>,
  partial: Partial<MovementIntent>,
  seconds: number,
  colliders: Parameters<typeof stepMovement>[3] = [],
  cfg: MovementConfig = config,
) => {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) stepMovement(state, intent(partial), cfg, colliders, DT);
};

describe('initial thrust impulse', () => {
  const impulseConfig = { ...config, forwardImpulse: 0.45, lateralImpulse: 0.12 };

  it('kicks once when input begins, not while held', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, 0.5, [], impulseConfig);
    // 0.45 impulse + 9 * 0.5 sustained = 4.95, not repeated kicks.
    expect(length(player.velocity)).toBeCloseTo(4.95, 5);
  });

  it('re-pressing after release kicks again', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, DT, [], impulseConfig);
    run(player, {}, DT, [], impulseConfig);
    const before = length(player.velocity);
    run(player, { forward: 1 }, DT, [], impulseConfig);
    expect(length(player.velocity) - before).toBeCloseTo(0.45 + 9 * DT, 5);
  });

  it('simultaneous diagonal press is one normalised impulse', () => {
    const player = createPlayerState();
    run(player, { forward: 1, right: 1, head: 1 }, DT, [], impulseConfig);
    // Impulse capped at 0.45 total (not 0.45+0.12+0.12), thrust capped
    // at 9: combined magnitude stays under the single-axis sum.
    expect(length(player.velocity)).toBeLessThan(0.45 + 9 * DT);
    expect(length(player.velocity)).toBeGreaterThan(0.45);
  });

  it('adding an axis while holding another kicks only the new axis', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, DT, [], impulseConfig);
    const vz = player.velocity.z;
    run(player, { forward: 1, right: 1 }, DT, [], impulseConfig);
    expect(player.velocity.x).toBeCloseTo(0.12 + (9 * DT) / Math.SQRT2, 5);
    expect(player.velocity.z).toBeLessThan(vz); // sustained thrust only
  });
});

describe('per-axis propulsion', () => {
  const axisConfig = {
    ...config,
    forwardAcceleration: 3.2,
    lateralAcceleration: 1.4,
    forwardImpulse: 0.45,
    lateralImpulse: 0.12,
  };

  it('forward thrust is stronger than lateral, impulse included', () => {
    const fwd = createPlayerState();
    run(fwd, { forward: 1 }, 0.5, [], axisConfig);
    expect(length(fwd.velocity)).toBeCloseTo(0.45 + 3.2 * 0.5, 5);
    const side = createPlayerState();
    run(side, { right: 1 }, 0.5, [], axisConfig);
    expect(length(side.velocity)).toBeCloseTo(0.12 + 1.4 * 0.5, 5);
  });

  it('combined forward+lateral is capped at forward acceleration', () => {
    const player = createPlayerState();
    run(player, { forward: 1, right: 1 }, 1, [], { ...axisConfig, forwardImpulse: 0, lateralImpulse: 0 });
    expect(length(player.velocity)).toBeCloseTo(3.2, 5);
  });

  it('backward thrust is 60% of forward', () => {
    const player = createPlayerState();
    run(player, { forward: -1 }, 0.5, [], axisConfig);
    expect(length(player.velocity)).toBeCloseTo(0.45 * 0.6 + 3.2 * 0.6 * 0.5, 5);
    expect(player.velocity.z).toBeGreaterThan(0);
  });

  it('reversing while moving kicks in the new direction', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, 0.5, [], axisConfig);
    const before = player.velocity.z;
    run(player, { forward: -1 }, DT, [], axisConfig);
    expect(player.velocity.z - before).toBeCloseTo(0.45 * 0.6 + 3.2 * 0.6 * DT, 5);
  });
});

describe('zero-gravity movement', () => {
  it('thrust accelerates rather than setting velocity', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, 0.5);
    // a = 9 m/s² for 0.5 s → 4.5 m/s, toward -Z at identity orientation.
    expect(length(player.velocity)).toBeCloseTo(4.5, 5);
    expect(player.velocity.z).toBeCloseTo(-4.5, 5);
    expect(player.position.z).toBeLessThan(0);
  });

  it('velocity persists after thrust is released (no drag, no gravity)', () => {
    const player = createPlayerState();
    run(player, { forward: 1, head: 1 }, 0.5);
    const velocityAfterThrust = { ...player.velocity };
    const positionBeforeDrift = { ...player.position };
    run(player, {}, 2);
    expect(player.velocity).toEqual(velocityAfterThrust);
    expect(player.position.z).toBeLessThan(positionBeforeDrift.z);
    expect(player.position.y).toBeGreaterThan(positionBeforeDrift.y);
  });

  it('rotating never changes velocity', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, 0.5);
    const velocity = { ...player.velocity };
    applyMouseLook(player, 400, -250, config.mouseSensitivity);
    run(player, { roll: 1 }, 1); // roll for a full second, no thrust
    expect(player.velocity).toEqual(velocity);
  });

  it('thrust follows current orientation, not world axes', () => {
    const player = createPlayerState();
    // Roll 90° left: head axis now points toward world -X, right toward +Y.
    applyLocalRotation(player, vec3(0, 0, 1), Math.PI / 2);
    const basis = playerBasis(player);
    expect(basis.head.x).toBeCloseTo(-1, 5);
    expect(basis.right.y).toBeCloseTo(1, 5);

    run(player, { head: 1 }, 0.5); // thrust "toward head" → world -X
    expect(player.velocity.x).toBeCloseTo(-4.5, 5);
    expect(Math.abs(player.velocity.y)).toBeLessThan(1e-9);
  });

  it('can face one way while travelling another', () => {
    const player = createPlayerState();
    run(player, { forward: 1 }, 0.5); // travelling toward -Z
    applyMouseLook(player, Math.PI / config.mouseSensitivity, 0, config.mouseSensitivity);
    // Now facing +Z, still travelling -Z.
    expect(playerBasis(player).forward.z).toBeCloseTo(1, 5);
    expect(player.velocity.z).toBeCloseTo(-4.5, 5);
    run(player, {}, 1);
    expect(player.velocity.z).toBeCloseTo(-4.5, 5);
  });

  it('braking reduces speed to zero without reversing, any facing', () => {
    const player = createPlayerState();
    player.velocity = vec3(3, -4, 0); // speed 5
    applyMouseLook(player, 700, 300, config.mouseSensitivity); // face elsewhere
    run(player, { braking: true }, 0.1);
    expect(length(player.velocity)).toBeCloseTo(5 - config.brakeStrength * 0.1, 5);
    // Direction preserved while braking.
    expect(player.velocity.x / player.velocity.y).toBeCloseTo(3 / -4, 5);
    run(player, { braking: true }, 2);
    expect(player.velocity).toEqual(vec3(0, 0, 0));
  });

  it('diagonal thrust is not faster than single-axis thrust', () => {
    const single = createPlayerState();
    const diagonal = createPlayerState();
    run(single, { forward: 1 }, 0.5);
    run(diagonal, { forward: 1, right: 1, head: 1 }, 0.5);
    expect(length(diagonal.velocity)).toBeCloseTo(length(single.velocity), 5);
  });

  it('max speed cap preserves direction; uncapped removes the cap', () => {
    const capped = createPlayerState();
    run(capped, { forward: 1 }, 10);
    expect(length(capped.velocity)).toBeCloseTo(config.maxSpeed, 5);

    const uncapped = createPlayerState();
    run(uncapped, { forward: 1 }, 3, [], { ...config, maxSpeedUncapped: true });
    expect(length(uncapped.velocity)).toBeCloseTo(config.forwardAcceleration * 3, 5);
  });

  it('roll is about the local axis and has no upright to return to', () => {
    const player = createPlayerState();
    run(player, { roll: 1 }, Math.PI / config.rollSpeed); // ~180° roll
    const basis = playerBasis(player);
    expect(basis.head.y).toBeCloseTo(-1, 4); // head now points toward world -Y
    expect(basis.forward.z).toBeCloseTo(-1, 4); // still facing -Z
    run(player, {}, 1); // no correction over time
    expect(playerBasis(player).head.y).toBeCloseTo(-1, 4);
  });

  it('collision bounces off a metal wall, sliding mostly preserved', () => {
    const player = createPlayerState();
    player.position = vec3(0, 0, 0);
    player.velocity = vec3(2, 0, -6); // drifting toward a wall at z = -2
    const wall = aabbFromCenterSize(vec3(0, 0, -2.3), vec3(10, 10, 0.6));
    run(player, {}, 1, [wall]);
    expect(player.position.z).toBeGreaterThanOrEqual(-2 + config.playerRadius - 1e-9);
    expect(player.velocity.z).toBeCloseTo(6 * config.panelRestitution, 5); // metal bounce
    expect(player.velocity.x).toBeCloseTo(2 * 0.92, 9); // tangential, slight scrape loss
  });

  it('sphere obstacles push the player out', () => {
    const player = createPlayerState();
    player.position = vec3(0, 0, 0);
    player.velocity = vec3(0, 0, -5);
    const sphere = { kind: 'sphere' as const, center: vec3(0, 0, -3), radius: 1, surface: 'panel' as const };
    run(player, {}, 1, [sphere]);
    const dist = Math.hypot(
      player.position.x - 0,
      player.position.y - 0,
      player.position.z - -3,
    );
    expect(dist).toBeGreaterThanOrEqual(1 + config.playerRadius - 1e-9);
    expect(player.velocity.z).toBeCloseTo(5 * config.panelRestitution, 5);
  });
});

describe('brake vs gravity', () => {
  it('braking cancels own momentum but gravity keeps pulling', () => {
    const state = createPlayerState();
    state.position = vec3(5, 0, 0);
    state.velocity = vec3(0, 3, 0); // own momentum, sideways
    const node = { position: vec3(0, 0, 0), strength: 90, radius: 16 };
    const brake = { ...NEUTRAL_INTENT, braking: true };
    for (let i = 0; i < 60; i++) {
      stepMovement(state, brake, DEFAULT_MOVEMENT_CONFIG, [], 1 / 120, [node]);
    }
    // Own (y) momentum braked away; gravity (toward -x) accumulated.
    expect(Math.abs(state.velocity.y)).toBeLessThan(0.15);
    expect(state.velocity.x).toBeLessThan(-1);
    expect(state.gravityVelocity.x).toBeLessThan(-1);
  });

  it('gravity velocity folds back into own momentum outside the field', () => {
    const state = createPlayerState();
    state.position = vec3(100, 0, 0);
    state.velocity = vec3(-2, 0, 0);
    state.gravityVelocity = vec3(-2, 0, 0);
    const node = { position: vec3(0, 0, 0), strength: 90, radius: 16 };
    const brake = { ...NEUTRAL_INTENT, braking: true };
    for (let i = 0; i < 240; i++) {
      stepMovement(state, brake, DEFAULT_MOVEMENT_CONFIG, [], 1 / 120, [node]);
    }
    expect(length(state.velocity)).toBeLessThan(0.05);
  });
});
