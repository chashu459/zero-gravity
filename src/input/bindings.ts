/**
 * Configurable keyboard bindings.
 *
 * Values are `KeyboardEvent.code` strings (physical key positions), so the
 * layout stays under the same fingers on AZERTY/Dvorak etc. Multiple codes
 * per action are allowed in the defaults (e.g. both Shift keys brake).
 *
 * Two presets ship as starting points (Shift-forward, the default, and
 * W-forward); rebinding anything switches to Custom. Each action has two
 * key slots. Players rebind from the debug panel (press `, Esc to release
 * the mouse, click a slot, press a key). Binding a key removes it from
 * any other action, so a key never triggers two actions. Bindings persist
 * in localStorage.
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
  | 'interact'
  | 'lookBack'
  | 'toggleDebug'
  | 'resetPlayer';

export type KeyBindings = Record<InputAction, readonly string[]>;

export const INPUT_ACTIONS: readonly InputAction[] = [
  'thrustForward',
  'thrustBackward',
  'thrustHead',
  'thrustFeet',
  'thrustLeft',
  'thrustRight',
  'rollLeft',
  'rollRight',
  'brake',
  'interact',
  'lookBack',
  'resetPlayer',
  'toggleDebug',
];

export const ACTION_LABELS: Record<InputAction, string> = {
  thrustForward: 'Thrust forward',
  thrustBackward: 'Thrust backward',
  thrustHead: 'Thrust toward head',
  thrustFeet: 'Thrust toward feet',
  thrustLeft: 'Thrust left',
  thrustRight: 'Thrust right',
  rollLeft: 'Roll left',
  rollRight: 'Roll right',
  brake: 'Brake (hold)',
  interact: 'Grab / release salvage',
  lookBack: 'Flip camera around',
  resetPlayer: 'Reset to spawn',
  toggleDebug: 'Show / hide panel',
};

/** Each action can have up to two keys bound. */
export const MAX_KEYS_PER_ACTION = 2;

export type BindingPresetId = 'shift-forward' | 'w-forward';
export type BindingPresetSelection = BindingPresetId | 'custom';

export interface BindingPreset {
  id: BindingPresetId;
  label: string;
  description: string;
  bindings: KeyBindings;
}

/**
 * Alternate preset: Shift is the main engine. WASD + arrow keys cover
 * the side thrusters (head/feet/left/right), C thrusts backward, and
 * Space is the brake — the big key stops you.
 */
export const SHIFT_FORWARD_PRESET: BindingPreset = {
  id: 'shift-forward',
  label: 'Shift forward',
  description: 'Shift = forward, C = back, WASD/arrows = side thrusters, Space = stop',
  bindings: {
    thrustForward: ['ShiftLeft', 'ShiftRight'],
    thrustBackward: ['KeyC'],
    thrustHead: ['KeyW', 'ArrowUp'],
    thrustFeet: ['KeyS', 'ArrowDown'],
    thrustLeft: ['KeyA', 'ArrowLeft'],
    thrustRight: ['KeyD', 'ArrowRight'],
    rollLeft: ['KeyQ'],
    rollRight: ['KeyE'],
    brake: ['Space'],
    interact: ['KeyF'],
    lookBack: ['KeyV'],
    toggleDebug: ['Backquote'],
    resetPlayer: ['KeyR'],
  },
};

/**
 * Preset 2 (default): the conventional scheme — WASD thrusts
 * forward/back/left/right, Space/Ctrl thrusts toward head/feet, Q/E
 * rolls, Shift brakes.
 */
export const W_FORWARD_PRESET: BindingPreset = {
  id: 'w-forward',
  label: 'W forward',
  description: 'WASD = thrust, Space/Ctrl = head/feet, Q/E = roll, Shift = brake',
  bindings: {
    thrustForward: ['KeyW', 'ArrowUp'],
    thrustBackward: ['KeyS', 'ArrowDown'],
    thrustHead: ['Space'],
    thrustFeet: ['ControlLeft', 'ControlRight'],
    thrustLeft: ['KeyA', 'ArrowLeft'],
    thrustRight: ['KeyD', 'ArrowRight'],
    rollLeft: ['KeyQ'],
    rollRight: ['KeyE'],
    brake: ['ShiftLeft', 'ShiftRight'],
    interact: ['KeyF'],
    lookBack: ['KeyV'],
    toggleDebug: ['Backquote'],
    resetPlayer: ['KeyR'],
  },
};

export const BINDING_PRESETS: readonly BindingPreset[] = [
  W_FORWARD_PRESET,
  SHIFT_FORWARD_PRESET,
];

export const DEFAULT_BINDINGS: KeyBindings = W_FORWARD_PRESET.bindings;

export function cloneBindings(bindings: KeyBindings): KeyBindings {
  const copy = {} as Record<InputAction, string[]>;
  for (const action of INPUT_ACTIONS) {
    copy[action] = [...bindings[action]];
  }
  return copy;
}

const sameCodes = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((code) => b.includes(code));

/** Which preset the bindings match exactly, or 'custom' if neither. */
export function detectPreset(bindings: KeyBindings): BindingPresetSelection {
  for (const preset of BINDING_PRESETS) {
    if (INPUT_ACTIONS.every((action) => sameCodes(bindings[action], preset.bindings[action]))) {
      return preset.id;
    }
  }
  return 'custom';
}

/**
 * Returns new bindings with `code` in `action`'s slot (0 or 1), removed
 * from every other action/slot so a key never triggers two actions.
 * Empty slots are compacted away. Pure function for unit tests.
 */
export function rebindSlot(
  bindings: KeyBindings,
  action: InputAction,
  slot: number,
  code: string,
): KeyBindings {
  const next = cloneBindings(bindings);
  for (const other of INPUT_ACTIONS) {
    next[other] = next[other].filter((existing) => existing !== code);
  }
  const codes = [...next[action]];
  while (codes.length < slot) codes.push('');
  codes[slot] = code;
  next[action] = codes.filter(Boolean).slice(0, MAX_KEYS_PER_ACTION);
  return next;
}

/** Returns new bindings with one slot of `action` cleared. */
export function clearSlot(
  bindings: KeyBindings,
  action: InputAction,
  slot: number,
): KeyBindings {
  const next = cloneBindings(bindings);
  next[action] = next[action].filter((_, index) => index !== slot);
  return next;
}

const CODE_LABELS: Record<string, string> = {
  Space: 'Space',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl (right)',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift (right)',
  AltLeft: 'Alt',
  AltRight: 'Alt (right)',
  MetaLeft: 'Meta',
  MetaRight: 'Meta (right)',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Enter: 'Enter',
  Tab: 'Tab',
  CapsLock: 'Caps',
};

/** Human-readable label for a KeyboardEvent.code. */
export function formatKeyCode(code: string): string {
  const known = CODE_LABELS[code];
  if (known) return known;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

/** Display string for an action's binding(s), e.g. "Ctrl / C" or "Unbound". */
export function formatBinding(bindings: KeyBindings, action: InputAction): string {
  const codes = bindings[action];
  if (codes.length === 0) return 'Unbound';
  // Collapse left/right modifier pairs for display.
  const labels: string[] = [];
  for (const code of codes) {
    const label = formatKeyCode(code);
    const base = label.replace(' (right)', '');
    if (!labels.includes(base)) labels.push(base);
  }
  return labels.join(' / ');
}

/** Control reference rows for the HUD/overlay, generated from live bindings. */
export function controlReference(
  bindings: KeyBindings,
): readonly { keys: string; action: string }[] {
  const pair = (a: InputAction, b: InputAction): string =>
    `${formatBinding(bindings, a)} / ${formatBinding(bindings, b)}`;
  return [
    { keys: 'Mouse', action: 'Look (yaw / pitch, about your own axes)' },
    { keys: pair('thrustForward', 'thrustBackward'), action: 'Thrust forward / backward' },
    { keys: pair('thrustHead', 'thrustFeet'), action: 'Thrust toward head / feet' },
    { keys: pair('thrustLeft', 'thrustRight'), action: 'Thrust left / right' },
    { keys: pair('rollLeft', 'rollRight'), action: 'Roll left / right' },
    { keys: `${formatBinding(bindings, 'brake')} (hold)`, action: 'Brake — kill your own momentum (gravity still pulls)' },
    { keys: formatBinding(bindings, 'interact'), action: 'Grab / release salvage (or hold mouse)' },
    { keys: formatBinding(bindings, 'lookBack'), action: 'Flip camera around (toggle rear view)' },
    { keys: formatBinding(bindings, 'resetPlayer'), action: 'Reset to spawn' },
    { keys: formatBinding(bindings, 'toggleDebug'), action: 'Show / hide tuning + controls panel' },
    { keys: 'Esc', action: 'Release mouse / pause' },
  ];
}

// v2: presets + dual slots replaced the single-binding scheme; old saved
// bindings are intentionally not carried over.
const STORAGE_KEY = 'zero-gravity-prototype:key-bindings:v3';

/** Loads persisted custom bindings, falling back to defaults per action. */
export function loadBindings(): KeyBindings {
  const bindings = cloneBindings(DEFAULT_BINDINGS);
  try {
    if (typeof localStorage === 'undefined') return bindings;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return bindings;
    const parsed = JSON.parse(raw) as Partial<Record<InputAction, unknown>>;
    for (const action of INPUT_ACTIONS) {
      const value = parsed[action];
      if (Array.isArray(value) && value.every((code) => typeof code === 'string')) {
        bindings[action] = value.slice(0, MAX_KEYS_PER_ACTION);
      }
    }
  } catch {
    // Corrupt/unavailable storage: defaults are fine.
  }
  return bindings;
}

export function saveBindings(bindings: KeyBindings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Storage unavailable — bindings just won't persist.
  }
}

export function clearSavedBindings(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
}
