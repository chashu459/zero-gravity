import { describe, expect, it } from 'vitest';
import {
  cloneBindings,
  DEFAULT_BINDINGS,
  formatBinding,
  formatKeyCode,
  rebindAction,
  unbindAction,
} from '../src/input/bindings';

describe('default control scheme', () => {
  it('Space thrusts forward, Ctrl/C backward, W/S head/feet', () => {
    expect(DEFAULT_BINDINGS.thrustForward).toEqual(['Space']);
    expect(DEFAULT_BINDINGS.thrustBackward).toContain('ControlLeft');
    expect(DEFAULT_BINDINGS.thrustBackward).toContain('KeyC');
    expect(DEFAULT_BINDINGS.thrustHead).toEqual(['KeyW']);
    expect(DEFAULT_BINDINGS.thrustFeet).toEqual(['KeyS']);
    expect(DEFAULT_BINDINGS.thrustLeft).toEqual(['KeyA']);
    expect(DEFAULT_BINDINGS.thrustRight).toEqual(['KeyD']);
  });

  it('no key is bound to two actions by default', () => {
    const seen = new Set<string>();
    for (const codes of Object.values(DEFAULT_BINDINGS)) {
      for (const code of codes) {
        expect(seen.has(code)).toBe(false);
        seen.add(code);
      }
    }
  });
});

describe('rebinding', () => {
  it('rebinds an action to exactly the new key', () => {
    const next = rebindAction(DEFAULT_BINDINGS, 'thrustForward', 'KeyF');
    expect(next.thrustForward).toEqual(['KeyF']);
    // Original untouched (pure function).
    expect(DEFAULT_BINDINGS.thrustForward).toEqual(['Space']);
  });

  it('steals the key from its previous action', () => {
    // Bind brake to Space: forward loses Space and becomes unbound.
    const next = rebindAction(DEFAULT_BINDINGS, 'brake', 'Space');
    expect(next.brake).toEqual(['Space']);
    expect(next.thrustForward).toEqual([]);
    expect(formatBinding(next, 'thrustForward')).toBe('Unbound');
  });

  it('removes only the stolen code from multi-key actions', () => {
    const next = rebindAction(DEFAULT_BINDINGS, 'resetPlayer', 'ControlLeft');
    expect(next.resetPlayer).toEqual(['ControlLeft']);
    expect(next.thrustBackward).toEqual(['ControlRight', 'KeyC']);
  });

  it('unbinds an action', () => {
    const next = unbindAction(DEFAULT_BINDINGS, 'rollLeft');
    expect(next.rollLeft).toEqual([]);
    expect(next.rollRight).toEqual(['KeyE']);
  });

  it('clone is independent of the original', () => {
    const copy = cloneBindings(DEFAULT_BINDINGS);
    copy.thrustForward = ['KeyZ'];
    expect(DEFAULT_BINDINGS.thrustForward).toEqual(['Space']);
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
    expect(formatBinding(DEFAULT_BINDINGS, 'thrustBackward')).toBe('Ctrl / C');
  });
});
