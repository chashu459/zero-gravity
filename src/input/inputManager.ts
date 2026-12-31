/**
 * Keyboard + pointer-lock mouse input.
 *
 * Responsibilities: track which bound actions are held, accumulate mouse
 * movement while pointer-locked, and report lock changes. It knows nothing
 * about physics — it only produces a MovementIntent and mouse deltas.
 */

import type { MovementIntent } from '../physics/movement';
import { DEFAULT_BINDINGS, type InputAction, type KeyBindings } from './bindings';

export interface InputCallbacks {
  onToggleDebug?: () => void;
  onResetPlayer?: () => void;
  onInteract?: () => void;
  onPointerLockChange?: (locked: boolean) => void;
}

export class InputManager {
  private readonly pressedCodes = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private locked = false;

  constructor(
    private readonly lockElement: HTMLElement,
    private bindings: KeyBindings = DEFAULT_BINDINGS,
    private readonly callbacks: InputCallbacks = {},
  ) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  get isPointerLocked(): boolean {
    return this.locked;
  }

  /** Replaces the active bindings (custom controls). Takes effect immediately. */
  setBindings(bindings: KeyBindings): void {
    this.bindings = bindings;
    this.pressedCodes.clear();
  }

  requestPointerLock(): void {
    // Browsers throttle re-locking right after Esc; a rejected promise here
    // just means the user clicks again. Swallow it to avoid console noise.
    const result = this.lockElement.requestPointerLock() as unknown as
      | Promise<void>
      | undefined;
    result?.catch(() => undefined);
  }

  private isActionDown(action: InputAction): boolean {
    return this.bindings[action].some((code) => this.pressedCodes.has(code));
  }

  /** Current held-key intent, in player-local terms. */
  intent(): MovementIntent {
    const axis = (positive: InputAction, negative: InputAction): number =>
      (this.isActionDown(positive) ? 1 : 0) - (this.isActionDown(negative) ? 1 : 0);
    return {
      forward: axis('thrustForward', 'thrustBackward'),
      right: axis('thrustRight', 'thrustLeft'),
      head: axis('thrustHead', 'thrustFeet'),
      roll: axis('rollLeft', 'rollRight'),
      braking: this.isActionDown('brake'),
    };
  }

  /** Returns and clears accumulated mouse movement since the last call. */
  consumeMouseDelta(): { x: number; y: number } {
    const delta = { x: this.mouseDeltaX, y: this.mouseDeltaY };
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return delta;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    // Typing in chat/panel inputs must not fly the drone.
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    // Keep Space/Ctrl etc. from scrolling the page or triggering browser UI
    // while flying. (Ctrl+W-style shortcuts still cannot be intercepted.)
    if (event.code === 'Space' || event.code === 'Tab') event.preventDefault();

    const wasPressed = this.pressedCodes.has(event.code);
    this.pressedCodes.add(event.code);
    if (wasPressed || event.repeat) return;

    if (this.bindings.toggleDebug.includes(event.code)) {
      this.callbacks.onToggleDebug?.();
    }
    if (this.bindings.resetPlayer.includes(event.code)) {
      this.callbacks.onResetPlayer?.();
    }
    if (this.bindings.interact.includes(event.code)) {
      this.callbacks.onInteract?.();
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.pressedCodes.delete(event.code);
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.locked) return;
    this.mouseDeltaX += event.movementX;
    this.mouseDeltaY += event.movementY;
  };

  private readonly handleBlur = (): void => {
    this.pressedCodes.clear();
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
  };

  private readonly handlePointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.lockElement;
    if (!this.locked) {
      // Pausing: drop held keys/deltas so nothing lurches on resume.
      this.pressedCodes.clear();
      this.mouseDeltaX = 0;
      this.mouseDeltaY = 0;
    }
    this.callbacks.onPointerLockChange?.(this.locked);
  };
}
