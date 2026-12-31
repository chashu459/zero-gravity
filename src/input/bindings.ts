/**
 * Configurable keyboard bindings.
 *
 * Values are `KeyboardEvent.code` strings (physical key positions), so the
 * layout stays under the same fingers on AZERTY/Dvorak etc. Multiple codes
 * per action are allowed in the defaults (e.g. both Shift keys brake).
 *
 * Players can rebind every action from the debug panel (press `, Esc to
 * release the mouse, click a binding, press a key). Rebinding an action
 * replaces its codes with the single new key and removes that key from any
 * other action, so a key never triggers two actions. Custom bindings
 * persist in localStorage; "Reset controls" restores the defaults below.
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
  resetPlayer: 'Reset to spawn',
  toggleDebug: 'Show / hide panel',
};

/**
 * Default scheme: Space thrusts forward (the big key is the main engine),
 * Ctrl/C thrusts backward, and W/S thrust toward head/feet — so the WASD
 * cluster covers the head/feet + left/right plane while Space/Ctrl cover
 * the forward/back axis.
 */
export const DEFAULT_BINDINGS: KeyBindings = {
  thrustForward: ['Space'],
  // C is a fallback because Ctrl+W and friends are browser shortcuts that
  // cannot be intercepted.
  thrustBackward: ['ControlLeft', 'ControlRight', 'KeyC'],
  thrustHead: ['KeyW'],
  thrustFeet: ['KeyS'],
  thrustLeft: ['KeyA'],
  thrustRight: ['KeyD'],
  rollLeft: ['KeyQ'],
  rollRight: ['KeyE'],
  brake: ['ShiftLeft', 'ShiftRight'],
  toggleDebug: ['Backquote'],
  resetPlayer: ['KeyR'],
};

export function cloneBindings(bindings: KeyBindings): KeyBindings {
  const copy = {} as Record<InputAction, string[]>;
  for (const action of INPUT_ACTIONS) {
    copy[action] = [...bindings[action]];
  }
  return copy;
}

/**
 * Returns new bindings with `action` bound to exactly `code`, and `code`
 * removed from every other action (which may leave it unbound). Pure
 * function so the conflict rule is unit-testable.
 */
export function rebindAction(
  bindings: KeyBindings,
  action: InputAction,
  code: string,
): KeyBindings {
  const next = cloneBindings(bindings);
  for (const other of INPUT_ACTIONS) {
    if (other !== action) {
      next[other] = next[other].filter((existing) => existing !== code);
    }
  }
  next[action] = [code];
  return next;
}

/** Returns new bindings with `action` unbound. */
export function unbindAction(bindings: KeyBindings, action: InputAction): KeyBindings {
  const next = cloneBindings(bindings);
  next[action] = [];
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
    { keys: `${formatBinding(bindings, 'brake')} (hold)`, action: 'Brake — kill velocity, any facing' },
    { keys: formatBinding(bindings, 'resetPlayer'), action: 'Reset to spawn' },
    { keys: formatBinding(bindings, 'toggleDebug'), action: 'Show / hide tuning + controls panel' },
    { keys: 'Esc', action: 'Release mouse / pause' },
  ];
}

const STORAGE_KEY = 'zero-gravity-prototype:key-bindings:v1';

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
        bindings[action] = value;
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
