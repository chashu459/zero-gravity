/**
 * Central movement tuning. Every value here can be changed at runtime from
 * the debug panel (press ` to show/hide it); edits are persisted to
 * localStorage so a tuning session survives reloads. The defaults below are
 * the starting point for a fresh browser / after "Reset defaults".
 *
 * Units: metres, seconds, radians. The world is built at roughly human
 * scale (the central chamber is a 22 m cube).
 */

export interface MovementConfig {
  /** Forward (primary propulsion) acceleration, m/s². Backward thrust
   * uses 60% of this. */
  forwardAcceleration: number;
  /** Lateral/vertical adjustment-thruster acceleration, m/s². */
  lateralAcceleration: number;
  /** Speed cap in m/s. Ignored when `maxSpeedUncapped` is true. */
  maxSpeed: number;
  /** When true, thrust can accelerate the player without a speed limit. */
  maxSpeedUncapped: boolean;
  /**
   * Braking deceleration in m/s². Braking removes speed along the current
   * velocity vector (independent of where the player is looking) and never
   * reverses it. Tuned independently from thrust acceleration.
   */
  brakeStrength: number;
  /** Mouse look sensitivity in radians per pixel of mouse movement. */
  mouseSensitivity: number;
  /** Roll speed in radians per second while Q/E is held. */
  rollSpeed: number;
  /** Camera field of view in degrees (vertical). */
  fieldOfView: number;
  /** Player collision sphere radius in metres. */
  playerRadius: number;
  /** Bouncy-surface restitution, 0..1 (fraction of impact speed reflected). */
  bounceRestitution: number;
  panelRestitution: number;
  /** Boost-pad launch speed away from the pad, m/s. */
  boostSpeed: number;
  /** Collision sound volume, 0..1. */
  soundVolume: number;
  /** Collision sound mute. */
  soundMuted: boolean;
  showFriendTrackers: boolean;
  showRearCamera: boolean;
  /** Drone-knock approach speed (m/s) that stuns the victim. */
  stunThreshold: number;
  /** Stun seconds per m/s of approach above threshold (plus base). */
  stunDurationScale: number;
  /** Gravity node strength μ (acceleration = μ / (d² + 4), capped). */
  gravityStrength: number;
  /** Gravity node field radius, metres. */
  gravityRadius: number;
  /** Drone-vs-drone bounce restitution, 0..1. */
  droneRestitution: number;
  /** Scales every salvage item's mass (tow lag / swing). */
  salvageMassScale: number;
  /** Scales salvage material restitution (how bouncy items are). */
  salvageBounceScale: number;
  /** Ambient music volume, 0..1 (0 = off). */
  musicVolume: number;
  /** Initial impulse (m/s) when forward thrust begins. 0 = off. */
  forwardImpulse: number;
  /** Initial impulse (m/s) when a lateral/vertical thruster begins. */
  lateralImpulse: number;
  /** Camera/HUD/sound thrust feedback intensity, 0..2. */
  thrustFeedback: number;
  /** How much thrust control a grabbed drone keeps, 0..1 (0 = vulnerable). */
  heldControl: number;
  /** Spray paint colour; 0 = own drone colour. */
  paintColor: number;
}

export const DEFAULT_MOVEMENT_CONFIG: MovementConfig = {
  forwardAcceleration: 3.2,
  lateralAcceleration: 1.4,
  maxSpeed: 14,
  maxSpeedUncapped: false,
  brakeStrength: 16,
  mouseSensitivity: 0.0005,
  rollSpeed: 1.7,
  fieldOfView: 75,
  playerRadius: 0.35,
  bounceRestitution: 0.72,
  panelRestitution: 0.45,
  boostSpeed: 9,
  soundVolume: 0.8,
  soundMuted: false,
  showFriendTrackers: true,
  showRearCamera: true,
  stunThreshold: 2.5,
  stunDurationScale: 0.18,
  gravityStrength: 130,
  gravityRadius: 22.4,
  droneRestitution: 0.85,
  salvageMassScale: 1,
  salvageBounceScale: 1,
  musicVolume: 0.35,
  forwardImpulse: 0.45,
  lateralImpulse: 0.12,
  thrustFeedback: 1,
  heldControl: 0,
  paintColor: 0,
};

/** Fixed simulation timestep. Rendering is decoupled from this. */
export const FIXED_TIMESTEP = 1 / 120;

// v2: defaults changed (acceleration 2, mouse sensitivity 0.0005) — old
// saved tuning is intentionally not carried over so the new defaults apply.
const STORAGE_KEY = 'zero-gravity-prototype:movement-config:v3';

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Loads persisted tuning, falling back to defaults for anything missing. */
export function loadMovementConfig(): MovementConfig {
  const config = { ...DEFAULT_MOVEMENT_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return config;
    const parsed = JSON.parse(raw) as Partial<Record<keyof MovementConfig, unknown>>;
    if (isFiniteNumber(parsed.forwardAcceleration)) config.forwardAcceleration = parsed.forwardAcceleration;
    if (isFiniteNumber(parsed.lateralAcceleration)) config.lateralAcceleration = parsed.lateralAcceleration;
    if (isFiniteNumber(parsed.maxSpeed)) config.maxSpeed = parsed.maxSpeed;
    if (typeof parsed.maxSpeedUncapped === 'boolean') {
      config.maxSpeedUncapped = parsed.maxSpeedUncapped;
    }
    if (isFiniteNumber(parsed.brakeStrength)) config.brakeStrength = parsed.brakeStrength;
    if (isFiniteNumber(parsed.mouseSensitivity)) {
      config.mouseSensitivity = parsed.mouseSensitivity;
    }
    if (isFiniteNumber(parsed.rollSpeed)) config.rollSpeed = parsed.rollSpeed;
    if (isFiniteNumber(parsed.fieldOfView)) config.fieldOfView = parsed.fieldOfView;
    if (isFiniteNumber(parsed.playerRadius)) config.playerRadius = parsed.playerRadius;
    if (isFiniteNumber(parsed.bounceRestitution)) {
      config.bounceRestitution = parsed.bounceRestitution;
    }
    if (isFiniteNumber(parsed.boostSpeed)) config.boostSpeed = parsed.boostSpeed;
    if (isFiniteNumber(parsed.soundVolume)) config.soundVolume = parsed.soundVolume;
    if (typeof parsed.soundMuted === 'boolean') config.soundMuted = parsed.soundMuted;
    if (typeof parsed.showFriendTrackers === 'boolean')
      config.showFriendTrackers = parsed.showFriendTrackers;
    if (typeof parsed.showRearCamera === 'boolean')
      config.showRearCamera = parsed.showRearCamera;
    if (typeof parsed.stunThreshold === 'number') config.stunThreshold = parsed.stunThreshold;
    if (typeof parsed.stunDurationScale === 'number')
      config.stunDurationScale = parsed.stunDurationScale;
    // 90 was the old default; treat it as unset so the stronger node applies.
    if (isFiniteNumber(parsed.gravityStrength) && parsed.gravityStrength !== 90)
      config.gravityStrength = parsed.gravityStrength;
    if (isFiniteNumber(parsed.gravityRadius)) config.gravityRadius = parsed.gravityRadius;
    if (isFiniteNumber(parsed.droneRestitution)) config.droneRestitution = parsed.droneRestitution;
    if (isFiniteNumber(parsed.salvageMassScale)) config.salvageMassScale = parsed.salvageMassScale;
    if (isFiniteNumber(parsed.salvageBounceScale)) config.salvageBounceScale = parsed.salvageBounceScale;
    if (isFiniteNumber(parsed.musicVolume)) config.musicVolume = parsed.musicVolume;
    if (isFiniteNumber(parsed.forwardImpulse)) config.forwardImpulse = parsed.forwardImpulse;
    if (isFiniteNumber(parsed.lateralImpulse)) config.lateralImpulse = parsed.lateralImpulse;
    if (isFiniteNumber(parsed.thrustFeedback)) config.thrustFeedback = parsed.thrustFeedback;
    if (isFiniteNumber(parsed.heldControl)) config.heldControl = parsed.heldControl;
    if (isFiniteNumber(parsed.paintColor)) config.paintColor = parsed.paintColor;
  } catch {
    // Corrupt/unavailable storage: defaults are fine.
  }
  return config;
}

export function saveMovementConfig(config: MovementConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Storage unavailable (private mode etc.) — tuning just won't persist.
  }
}

export function clearSavedMovementConfig(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
}
