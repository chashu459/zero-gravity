import { describe, expect, it } from 'vitest';
import {
  BINDING_PRESETS,
  clearSlot,
  cloneBindings,
  DEFAULT_BINDINGS,
  detectPreset,
  formatBinding,
  formatKeyCode,
  INPUT_ACTIONS,
  rebindSlot,
  SHIFT_FORWARD_PRESET,
  W_FORWARD_PRESET,
} from '../src/input/bindings';

describe('presets', () => {
  it('W-forward is the default: WASD thrust, Space/Ctrl head/feet, Shift brake', () => {
    expect(DEFAULT_BINDINGS).toBe(W_FORWARD_PRESET.bindings);
    expect(DEFAULT_BINDINGS.thrustForward).toEqual(['KeyW', 'ArrowUp']);
    expect(DEFAULT_BINDINGS.thrustBackward).toEqual(['KeyS', 'ArrowDown']);
    expect(DEFAULT_BINDINGS.thrustHead).toEqual(['Space']);
    expect(DEFAULT_BINDINGS.thrustFeet).toEqual(['ControlLeft', 'ControlRight']);
    expect(DEFAULT_BINDINGS.thrustLeft).toEqual(['KeyA', 'ArrowLeft']);
    expect(DEFAULT_BINDINGS.thrustRight).toEqual(['KeyD', 'ArrowRight']);
    expect(DEFAULT_BINDINGS.brake).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(DEFAULT_BINDINGS.interact).toEqual(['KeyF']);
  });

  it('Shift-forward preset: Shift forward, C back, WASD/arrows side, Space stop', () => {
    expect(SHIFT_FORWARD_PRESET.bindings.thrustForward).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(SHIFT_FORWARD_PRESET.bindings.thrustBackward).toEqual(['KeyC']);
    expect(SHIFT_FORWARD_PRESET.bindings.thrustHead).toEqual(['KeyW', 'ArrowUp']);
    expect(SHIFT_FORWARD_PRESET.bindings.brake).toEqual(['Space']);
  });

  it('no key is bound to two actions in any preset, max two keys each', () => {
    for (const preset of BINDING_PRESETS) {
      const seen = new Set<string>();
      for (const action of INPUT_ACTIONS) {
        expect(preset.bindings[action].length).toBeLessThanOrEqual(2);
        for (const code of preset.bindings[action]) {
          expect(seen.has(code)).toBe(false);
          seen.add(code);
        }
      }
    }
  });

  it('detectPreset identifies presets and custom bindings', () => {
    expect(detectPreset(cloneBindings(SHIFT_FORWARD_PRESET.bindings))).toBe('shift-forward');
    expect(detectPreset(cloneBindings(W_FORWARD_PRESET.bindings))).toBe('w-forward');
    const custom = rebindSlot(DEFAULT_BINDINGS, 'rollLeft', 0, 'KeyZ');
    expect(detectPreset(custom)).toBe('custom');
  });
});

describe('dual-slot rebinding', () => {
  it('sets one slot and keeps the other', () => {
    const next = rebindSlot(DEFAULT_BINDINGS, 'thrustForward', 1, 'KeyT');
    expect(next.thrustForward).toEqual(['KeyW', 'KeyT']);
    // Original untouched (pure function).
    expect(DEFAULT_BINDINGS.thrustForward).toEqual(['KeyW', 'ArrowUp']);
  });

  it('fills an empty second slot', () => {
    const next = rebindSlot(DEFAULT_BINDINGS, 'interact', 1, 'KeyB');
    expect(next.interact).toEqual(['KeyF', 'KeyB']);
  });

  it('steals the key from its previous action', () => {
    const next = rebindSlot(DEFAULT_BINDINGS, 'brake', 0, 'KeyW');
    expect(next.brake).toEqual(['KeyW', 'ShiftRight']);
    expect(next.thrustForward).toEqual(['ArrowUp']);
  });

  it('clearing a slot compacts the remaining key', () => {
    const next = clearSlot(DEFAULT_BINDINGS, 'thrustForward', 0);
    expect(next.thrustForward).toEqual(['ArrowUp']);
    expect(clearSlot(next, 'thrustForward', 0).thrustForward).toEqual([]);
    expect(formatBinding(clearSlot(next, 'thrustForward', 0), 'thrustForward')).toBe('Unbound');
  });

  it('clone is independent of the original', () => {
    const copy = cloneBindings(DEFAULT_BINDINGS);
    copy.thrustForward = ['KeyZ'];
    expect(DEFAULT_BINDINGS.thrustForward).toEqual(['KeyW', 'ArrowUp']);
  });
});

describe('key labels', () => {
  it('formats codes for display', () => {
    expect(formatKeyCode('Space')).toBe('Space');
    expect(formatKeyCode('KeyW')).toBe('W');
    expect(formatKeyCode('ControlLeft')).toBe('Ctrl');
    expect(formatKeyCode('Backquote')).toBe('`');
    expect(formatKeyCode('Digit3')).toBe('3');
    expect(formatKeyCode('ArrowUp')).toBe('↑');
  });

  it('collapses left/right modifier pairs', () => {
    expect(formatBinding(DEFAULT_BINDINGS, 'brake')).toBe('Shift');
    expect(formatBinding(DEFAULT_BINDINGS, 'thrustForward')).toBe('W / ↑');
  });
});
