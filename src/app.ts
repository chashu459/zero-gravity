/**
 * Application orchestration: wires input → simulation → camera/HUD.
 *
 * The simulation runs on a fixed timestep (120 Hz) with an accumulator,
 * decoupled from the render rate. Mouse look is applied once per rendered
 * frame (it is a direct orientation control, not a physics force), while
 * roll/thrust/braking/collision all happen inside the fixed step.
 *
 * When the pointer is not locked the simulation is paused (Esc = pause),
 * but rendering continues so the debug panel can be used against a live
 * scene.
 */

import * as THREE from 'three';
import { createFirstPersonCamera, syncCameraToPlayer } from './camera/firstPersonCamera';
import {
  clearSavedMovementConfig,
  DEFAULT_MOVEMENT_CONFIG,
  FIXED_TIMESTEP,
  loadMovementConfig,
  saveMovementConfig,
  type MovementConfig,
} from './config/movementConfig';
import {
  clearSavedBindings,
  cloneBindings,
  DEFAULT_BINDINGS,
  loadBindings,
  BINDING_PRESETS,
  clearSlot,
  rebindSlot,
  saveBindings,
  type KeyBindings,
} from './input/bindings';
import { CollisionSound } from './audio/collisionSound';
import { InputManager } from './input/inputManager';
import { stepMovement } from './physics/movement';
import {
  applyMouseLook,
  createPlayerState,
  resetPlayerState,
  type PlayerState,
} from './player/playerState';
import { DebugPanel } from './ui/debugPanel';
import { Hud } from './ui/hud';
import { buildScene } from './world/testEnvironment';

export class App {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly colliders: ReturnType<typeof buildScene>['colliders'];
  private readonly config: MovementConfig;
  private bindings: KeyBindings;
  private readonly player: PlayerState;
  private readonly input: InputManager;
  private readonly hud: Hud;
  private readonly debugPanel: DebugPanel;
  private readonly collisionSound = new CollisionSound();

  private accumulator = 0;
  private lastFrameTime = performance.now();
  private lastReadoutTime = 0;

  constructor(container: HTMLElement) {
    this.config = loadMovementConfig();
    this.bindings = loadBindings();
    this.player = createPlayerState();

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    const built = buildScene();
    this.scene = built.scene;
    this.colliders = built.colliders;
    this.camera = createFirstPersonCamera(this.config.fieldOfView);

    this.hud = new Hud(this.bindings);
    const debugContainer = document.querySelector<HTMLElement>('#debug-panel');
    if (!debugContainer) throw new Error('Debug panel container missing');
    this.debugPanel = new DebugPanel(debugContainer, this.config, this.bindings, {
      onConfigChange: () => {
        saveMovementConfig(this.config);
        this.collisionSound.setVolume(this.config.soundVolume);
        this.collisionSound.setMuted(this.config.soundMuted);
      },
      onResetPlayer: () => resetPlayerState(this.player),
      onResetDefaults: () => {
        Object.assign(this.config, DEFAULT_MOVEMENT_CONFIG);
        clearSavedMovementConfig();
        this.debugPanel.refresh();
      },
      onRebind: (action, slot, code) => {
        this.bindings =
          code === null
            ? clearSlot(this.bindings, action, slot)
            : rebindSlot(this.bindings, action, slot, code);
        this.applyBindings();
        saveBindings(this.bindings);
      },
      onSelectPreset: (presetId) => {
        const preset = BINDING_PRESETS.find((entry) => entry.id === presetId);
        if (!preset) return;
        this.bindings = cloneBindings(preset.bindings);
        this.applyBindings();
        saveBindings(this.bindings);
      },
      onResetControls: () => {
        this.bindings = cloneBindings(DEFAULT_BINDINGS);
        this.applyBindings();
        clearSavedBindings();
      },
    });

    this.collisionSound.setVolume(this.config.soundVolume);
    this.collisionSound.setMuted(this.config.soundMuted);

    this.input = new InputManager(this.renderer.domElement, this.bindings, {
      onToggleDebug: () => this.debugPanel.toggle(),
      onResetPlayer: () => resetPlayerState(this.player),
      onPointerLockChange: (locked) => {
        this.hud.setPointerLocked(locked);
        if (locked) this.collisionSound.ensureStarted();
      },
    });

    // Click anywhere except the debug panel to (re)enter pointer lock.
    document.querySelector('#overlay')?.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('#debug-panel')) return;
      this.input.requestPointerLock();
    });
    this.renderer.domElement.addEventListener('click', () => {
      if (!this.input.isPointerLocked) this.input.requestPointerLock();
    });

    window.addEventListener('resize', this.handleResize);
    this.handleResize();

    if (import.meta.env.DEV) {
      // Dev-only handle for automated smoke tests / console experimentation.
      (window as unknown as { __zeroG?: unknown }).__zeroG = {
        player: this.player,
        config: this.config,
        renderer: this.renderer,
        scene: this.scene,
        getBindings: () => this.bindings,
        reset: () => resetPlayerState(this.player),
      };
    }

    requestAnimationFrame(this.frame);
  }

  /** Pushes current bindings to input, panel, and HUD reference. */
  private applyBindings(): void {
    this.input.setBindings(this.bindings);
    this.debugPanel.refreshBindings(this.bindings);
    this.hud.refreshControls(this.bindings);
  }

  private readonly handleResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);

    // Clamp long frames (tab switch etc.) so the accumulator cannot spiral.
    const frameDt = Math.min((now - this.lastFrameTime) / 1000, 0.1);
    this.lastFrameTime = now;

    if (this.input.isPointerLocked) {
      const mouse = this.input.consumeMouseDelta();
      applyMouseLook(this.player, mouse.x, mouse.y, this.config.mouseSensitivity);

      this.accumulator += frameDt;
      const intent = this.input.intent();
      let steps = 0;
      let strongestEvent = null as ReturnType<typeof stepMovement>;
      while (this.accumulator >= FIXED_TIMESTEP && steps < 24) {
        const event = stepMovement(
          this.player,
          intent,
          this.config,
          this.colliders,
          FIXED_TIMESTEP,
        );
        if (event && (!strongestEvent || event.impactSpeed > strongestEvent.impactSpeed)) {
          strongestEvent = event;
        }
        this.accumulator -= FIXED_TIMESTEP;
        steps++;
      }
      if (strongestEvent) this.collisionSound.play(strongestEvent);
      if (steps >= 24) this.accumulator = 0; // drop backlog rather than spiral
    } else {
      this.input.consumeMouseDelta(); // discard; paused
      this.accumulator = 0;
    }

    syncCameraToPlayer(this.camera, this.player, this.config.fieldOfView);
    this.renderer.render(this.scene, this.camera);
    this.hud.update(this.player, this.config, this.camera.aspect);

    if (now - this.lastReadoutTime > 100) {
      this.lastReadoutTime = now;
      this.debugPanel.updateReadouts(this.player);
    }
  };
}
