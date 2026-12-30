/**
 * Configurable keyboard bindings.
 *
 * Values are `KeyboardEvent.code` strings (physical key positions), so the
 * layout stays under the same fingers on AZERTY/Dvorak etc. To experiment
 * with a different scheme, edit this table — nothing else needs to change.
 * Multiple codes per action are allowed.
 */

export type InputAction =
  | 'thrustForward'
  | 'thrustBackward'
  | 'thrustLeft'
  | 'thrustRight'
  | 'thrustHead' // toward the top of the player's head (local +Y)
  | 'thrustFeet' // toward the player's feet (local -Y)
  | 'rollLeft'
  | 'rollRight'
  | 'brake'
  | 'toggleDebug'
  | 'resetPlayer';

export type KeyBindings = Record<InputAction, readonly string[]>;

export const DEFAULT_BINDINGS: KeyBindings = {
  thrustForward: ['KeyW'],
  thrustBackward: ['KeyS'],
  thrustLeft: ['KeyA'],
  thrustRight: ['KeyD'],
  thrustHead: ['Space'],
  // Ctrl is the requested baseline; C is a fallback because Ctrl+W and
  // friends are browser shortcuts that cannot be intercepted.
  thrustFeet: ['ControlLeft', 'ControlRight', 'KeyC'],
  rollLeft: ['KeyQ'],
  rollRight: ['KeyE'],
  brake: ['ShiftLeft', 'ShiftRight'],
  toggleDebug: ['Backquote'],
  resetPlayer: ['KeyR'],
};

/** Human-readable control reference shown in the HUD/overlay. */
export const CONTROL_REFERENCE: readonly { keys: string; action: string }[] = [
  { keys: 'Mouse', action: 'Look (yaw / pitch, about your own axes)' },
  { keys: 'Q / E', action: 'Roll left / right' },
  { keys: 'W / S', action: 'Thrust forward / backward' },
  { keys: 'A / D', action: 'Thrust left / right' },
  { keys: 'Space / Ctrl (or C)', action: 'Thrust toward head / feet' },
  { keys: 'Shift (hold)', action: 'Brake — kill velocity, any facing' },
  { keys: 'R', action: 'Reset to spawn' },
  { keys: '`', action: 'Show / hide debug panel' },
  { keys: 'Esc', action: 'Release mouse / pause' },
];
