/**
 * Application orchestration: input → simulation → camera/HUD, plus
 * multiplayer (remote drones, chat, shared salvage).
 *
 * The simulation runs on a fixed timestep (120 Hz) with an accumulator,
 * decoupled from the render rate. Mouse look is applied once per rendered
 * frame; roll/thrust/gravity/braking/collision happen inside the fixed
 * step. The simulation keeps running when the pointer is unlocked (Esc /
 * chat) — you keep drifting, you just can't thrust — because in
 * multiplayer the world does not pause for you.
 *
 * Networking model: each client simulates its own drone and sends state
 * at ~20 Hz; the server relays player states, owns salvage objects, and
 * relays chat. Remote drones are interpolated toward their latest state.
 * With no server reachable the game runs single-player and reconnects
 * automatically (see net/multiplayer.ts, server/server.mjs).
 */

import * as THREE from 'three';
import { CollisionSound } from './audio/collisionSound';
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
  BINDING_PRESETS,
  clearSavedBindings,
  clearSlot,
  cloneBindings,
  DEFAULT_BINDINGS,
  formatBinding,
  loadBindings,
  rebindSlot,
  saveBindings,
  type KeyBindings,
} from './input/bindings';
import { InputManager } from './input/inputManager';
import {
  MultiplayerClient,
  type RemotePlayerState,
} from './net/multiplayer';
import { gravityStrengthAt, type GravityNode } from './physics/gravity';
import { collideWithDrones } from './physics/droneCollision';
import { NEUTRAL_INTENT, stepMovement } from './physics/movement';
import {
  applyMouseLook,
  createPlayerState,
  resetPlayerState,
  type PlayerState,
} from './player/playerState';
import { DebugPanel } from './ui/debugPanel';
import { GameHud } from './ui/gameHud';
import { Hud } from './ui/hud';
import { createDroneModel } from './world/droneModel';
import { SalvageObjects } from './world/salvageObjects';
import { buildScene } from './world/shipEnvironment';
import worldData from './world/worldData.json';

interface RemoteDrone {
  model: THREE.Group;
  name: string;
  color: number;
  targetPosition: THREE.Vector3;
  targetOrientation: THREE.Quaternion;
  velocity: THREE.Vector3;
}

const NAME_STORAGE_KEY = 'zero-gravity-salvage:player-name';

function loadPlayerName(): string {
  try {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    if (saved) return saved;
  } catch {
    // ignore
  }
  return `Drone-${Math.floor(100 + Math.random() * 900)}`;
}

export class App {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly colliders: ReturnType<typeof buildScene>['colliders'];
  private readonly gravityNodeGroup: THREE.Group;
  private readonly config: MovementConfig;
  private bindings: KeyBindings;
  private readonly player: PlayerState;
  private readonly input: InputManager;
  private readonly hud: Hud;
  private readonly gameHud: GameHud;
  private readonly debugPanel: DebugPanel;
  private readonly collisionSound = new CollisionSound();
  private readonly salvageObjects: SalvageObjects;
  private readonly multiplayer: MultiplayerClient;
  private readonly remoteDrones = new Map<number, RemoteDrone>();
  private latestPlayers: RemotePlayerState[] = [];
  private nearestSalvage: { id: string; name: string } | null = null;

  private accumulator = 0;
  private lastFrameTime = performance.now();
  private lastReadoutTime = 0;
  private lastStateSendTime = 0;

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
    this.gravityNodeGroup = built.gravityNodeGroup;
    this.camera = createFirstPersonCamera(this.config.fieldOfView);

    this.salvageObjects = new SalvageObjects(worldData.salvage);
    this.scene.add(this.salvageObjects.group);

    this.hud = new Hud(this.bindings);
    const gameHudContainer = document.querySelector<HTMLElement>('#game-hud');
    if (!gameHudContainer) throw new Error('Game HUD container missing');
    this.gameHud = new GameHud(gameHudContainer, {
      onSendChat: (text) => this.multiplayer.sendChat(text),
      onChatOpenChange: (open) => {
        if (open && document.pointerLockElement) document.exitPointerLock();
      },
    });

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
      onResetSalvage: () => this.multiplayer.resetSalvage(),
    });

    this.collisionSound.setVolume(this.config.soundVolume);
    this.collisionSound.setMuted(this.config.soundMuted);

    this.input = new InputManager(this.renderer.domElement, this.bindings, {
      onToggleDebug: () => this.debugPanel.toggle(),
      onResetPlayer: () => resetPlayerState(this.player),
      onInteract: () => {
        if (this.nearestSalvage) this.multiplayer.grab(this.nearestSalvage.id);
      },
      onPointerLockChange: (locked) => {
        this.hud.setPointerLocked(locked);
        if (locked) this.collisionSound.ensureStarted();
      },
    });

    // Enter opens chat (and releases the mouse so you can type).
    window.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.code === 'Enter' && !this.gameHud.chatOpen) {
        event.preventDefault();
        this.gameHud.openChat();
      }
    });

    this.multiplayer = new MultiplayerClient(loadPlayerName(), {
      onWelcome: (id) => {
        // Stagger spawns in the cargo bay so drones don't overlap.
        this.player.position.x = ((id % 5) - 2) * 2.5;
        this.player.position.y = ((id % 3) - 1) * 2;
      },
      onPlayers: (players) => this.applyPlayerStates(players),
      onPlayerLeft: (id) => {
        const drone = this.remoteDrones.get(id);
        if (drone) {
          this.scene.remove(drone.model);
          this.remoteDrones.delete(id);
        }
        this.latestPlayers = this.latestPlayers.filter((player) => player.id !== id);
        this.gameHud.setPlayers(this.latestPlayers, this.multiplayer.localId);
      },
      onChat: (from, color, text, system) => this.gameHud.addChat(from, color, text, system),
      onSalvage: (objects, collected, total) => {
        this.salvageObjects.applyState(objects);
        this.gameHud.setObjective(collected, total);
      },
      onSalvageCollected: (name, byName) => {
        this.gameHud.addChat('Ship', 0xffd54f, `${byName} retrieved ${name}`, true);
      },
      onStatus: (connected) => this.gameHud.setStatus(connected),
      onImpulse: (deltaVelocity, approachSpeed) => {
        this.player.velocity.x += deltaVelocity[0];
        this.player.velocity.y += deltaVelocity[1];
        this.player.velocity.z += deltaVelocity[2];
        this.collisionSound.play({
          surface: 'bouncy',
          impactSpeed: approachSpeed,
          normal: { x: 0, y: 0, z: 0 },
          position: this.player.position,
        });
      },
    });
    this.multiplayer.connect();

    document.querySelector('#overlay')?.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('#debug-panel')) return;
      if ((event.target as HTMLElement).closest('#chat-panel')) return;
      this.input.requestPointerLock();
    });
    this.renderer.domElement.addEventListener('click', () => {
      if (!this.input.isPointerLocked && !this.gameHud.chatOpen) {
        this.input.requestPointerLock();
      }
    });

    window.addEventListener('resize', this.handleResize);
    this.handleResize();

    if (import.meta.env.DEV) {
      (window as unknown as { __zeroG?: unknown }).__zeroG = {
        player: this.player,
        config: this.config,
        renderer: this.renderer,
        scene: this.scene,
        getBindings: () => this.bindings,
        reset: () => resetPlayerState(this.player),
        multiplayer: this.multiplayer,
        remoteDroneCount: () => this.remoteDrones.size,
        nearestSalvage: () => this.nearestSalvage,
      };
    }

    requestAnimationFrame(this.frame);
  }

  private applyPlayerStates(players: RemotePlayerState[]): void {
    // Merge: full list from 'players', single entry from 'playerJoined'.
    if (players.length === 1 && this.latestPlayers.length > 1) {
      const incoming = players[0];
      if (incoming && !this.latestPlayers.some((player) => player.id === incoming.id)) {
        this.latestPlayers = [...this.latestPlayers, incoming];
      }
    } else if (players.length > 0) {
      this.latestPlayers = players;
    }
    this.gameHud.setPlayers(this.latestPlayers, this.multiplayer.localId);

    for (const state of players) {
      if (state.id === this.multiplayer.localId) continue;
      let drone = this.remoteDrones.get(state.id);
      if (!drone || drone.name !== state.name || drone.color !== state.color) {
        if (drone) this.scene.remove(drone.model);
        const model = createDroneModel(state.color, state.name);
        model.position.set(state.position[0], state.position[1], state.position[2]);
        this.scene.add(model);
        drone = {
          model,
          name: state.name,
          color: state.color,
          targetPosition: new THREE.Vector3(...state.position),
          targetOrientation: new THREE.Quaternion(...state.orientation),
          velocity: new THREE.Vector3(...state.velocity),
        };
        this.remoteDrones.set(state.id, drone);
      }
      drone.targetPosition.set(state.position[0], state.position[1], state.position[2]);
      drone.targetOrientation.set(
        state.orientation[0],
        state.orientation[1],
        state.orientation[2],
        state.orientation[3],
      );
      drone.velocity.set(state.velocity[0], state.velocity[1], state.velocity[2]);
    }
  }

  private applyBindings(): void {
    this.input.setBindings(this.bindings);
    this.debugPanel.refreshBindings(this.bindings);
    this.hud.refreshControls(this.bindings);
  }

  private gravityNode(): GravityNode {
    const [x = 0, y = 0, z = 0] = worldData.gravityNode.position;
    return {
      position: { x, y, z },
      strength: this.config.gravityStrength,
      radius: this.config.gravityRadius,
    };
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
    const frameDt = Math.min((now - this.lastFrameTime) / 1000, 0.1);
    this.lastFrameTime = now;

    const locked = this.input.isPointerLocked;
    if (locked) {
      const mouse = this.input.consumeMouseDelta();
      applyMouseLook(this.player, mouse.x, mouse.y, this.config.mouseSensitivity);
    } else {
      this.input.consumeMouseDelta();
    }

    // Simulation always runs; input only counts while pointer-locked.
    this.accumulator += frameDt;
    const intent = locked ? this.input.intent() : NEUTRAL_INTENT;
    let steps = 0;
    let strongestEvent = null as ReturnType<typeof stepMovement>;
    const gravityNodes = [this.gravityNode()];
    while (this.accumulator >= FIXED_TIMESTEP && steps < 24) {
      const event = stepMovement(
        this.player,
        intent,
        this.config,
        this.colliders,
        FIXED_TIMESTEP,
        gravityNodes,
      );
      if (event && (!strongestEvent || event.impactSpeed > strongestEvent.impactSpeed)) {
        strongestEvent = event;
      }
      // Drone-vs-drone collision: springy bump off other players.
      if (this.remoteDrones.size > 0) {
        const bodies = [...this.remoteDrones.entries()].map(([id, drone]) => ({
          id,
          position: {
            x: drone.model.position.x,
            y: drone.model.position.y,
            z: drone.model.position.z,
          },
          velocity: { x: drone.velocity.x, y: drone.velocity.y, z: drone.velocity.z },
          radius: 0.35,
        }));
        const bump = collideWithDrones(
          this.player.position,
          this.player.velocity,
          this.config.playerRadius,
          bodies,
          this.config.droneRestitution,
        );
        this.player.position = bump.position;
        this.player.velocity = bump.velocity;
        for (const impulse of bump.impulses) {
          this.multiplayer.sendBump(
            impulse.targetId,
            [
              impulse.deltaVelocity.x,
              impulse.deltaVelocity.y,
              impulse.deltaVelocity.z,
            ],
            impulse.approachSpeed,
          );
        }
        if (
          bump.event &&
          (!strongestEvent || bump.event.impactSpeed > strongestEvent.impactSpeed)
        ) {
          strongestEvent = bump.event;
        }
      }
      this.accumulator -= FIXED_TIMESTEP;
      steps++;
    }
    if (strongestEvent && locked) this.collisionSound.play(strongestEvent);
    if (steps >= 24) this.accumulator = 0;

    // Remote drones: smooth toward latest server state.
    const blend = 1 - Math.exp(-10 * frameDt);
    for (const drone of this.remoteDrones.values()) {
      drone.model.position.lerp(drone.targetPosition, blend);
      drone.model.quaternion.slerp(drone.targetOrientation, blend);
    }

    // Gravity node rings counter-rotate.
    this.gravityNodeGroup.children.forEach((child, index) => {
      if (child.name === 'gravity-ring') {
        child.rotation.z += frameDt * (0.4 + index * 0.25) * (index % 2 === 0 ? 1 : -1);
        child.rotation.y += frameDt * 0.3;
      }
    });

    this.salvageObjects.update(frameDt);
    const nearest = this.salvageObjects.nearestWithin(this.player.position, 3.2);
    this.nearestSalvage = nearest ? { id: nearest.id, name: nearest.name } : null;
    this.gameHud.setPrompt(
      nearest
        ? `${formatBinding(this.bindings, 'interact')} — retrieve ${nearest.name}`
        : null,
    );

    // Send local state at ~20 Hz.
    if (now - this.lastStateSendTime > 50) {
      this.lastStateSendTime = now;
      const p = this.player;
      this.multiplayer.sendState(
        [p.position.x, p.position.y, p.position.z],
        [p.velocity.x, p.velocity.y, p.velocity.z],
        [p.orientation.x, p.orientation.y, p.orientation.z, p.orientation.w],
      );
    }

    syncCameraToPlayer(this.camera, this.player, this.config.fieldOfView);
    this.renderer.render(this.scene, this.camera);
    this.hud.update(this.player, this.config, this.camera.aspect);

    if (now - this.lastReadoutTime > 100) {
      this.lastReadoutTime = now;
      this.debugPanel.updateReadouts(
        this.player,
        gravityStrengthAt(this.player.position, this.gravityNode()),
      );
    }
  };
}
