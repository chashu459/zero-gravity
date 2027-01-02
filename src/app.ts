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
import { AmbientMusic } from './audio/ambientMusic';
import { ThrustSound } from './audio/thrustSound';
import { createFirstPersonCamera, projectDirection, syncCameraToPlayer } from './camera/firstPersonCamera';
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
import { gravityPulseScale, gravityStrengthAt, type GravityNode } from './physics/gravity';
import { NEUTRAL_INTENT, stepMovement, thrustKickVector } from './physics/movement';
import {
  applyMouseLook,
  createPlayerState,
  applyLocalRotation,
  resetPlayerState,
  type PlayerState,
} from './player/playerState';
import type { Vec3 } from './core/vec3';
import { orientationBasis } from './core/quaternion';
import { DebugPanel } from './ui/debugPanel';
import { GameHud } from './ui/gameHud';
import { Hud } from './ui/hud';
import { createDroneModel } from './world/droneModel';
import { SalvageObjects } from './world/salvageObjects';
import { SmokeTrails } from './world/trail';
import { TimeTrial } from './world/timeTrial';
import { CheckpointSound } from './audio/checkpointSound';
import { buildScene } from './world/shipEnvironment';
import { generateSector, sectorOrigin } from './world/sectorGen';
import { aabbFromCenterSize, type Collider } from './physics/colliders';
import { vec3 } from './core/vec3';
import worldData from './world/worldData.json';

interface RemoteDrone {
  model: THREE.Group;
  name: string;
  color: number;
  targetPosition: THREE.Vector3;
  targetOrientation: THREE.Quaternion;
  velocity: THREE.Vector3;
  lastUpdate: number;
  stunned: boolean;
  heldBy: number | null;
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

const tmpVecA = new THREE.Vector3();
const tmpVecB = new THREE.Vector3();
const paintGeometry = new THREE.CircleGeometry(0.08, 12);
const paintMaterials = new Map<number, THREE.MeshBasicMaterial>();

function snapDirection60(dir: THREE.Vector3): THREE.Vector3 {
  let best = new THREE.Vector3(1, 0, 0);
  let bestDot = -Infinity;
  for (let az = 0; az < 360; az += 60) {
    for (let el = -60; el <= 60; el += 60) {
      const azRad = (az * Math.PI) / 180;
      const elRad = (el * Math.PI) / 180;
      const candidate = new THREE.Vector3(
        Math.cos(elRad) * Math.cos(azRad),
        Math.sin(elRad),
        Math.cos(elRad) * Math.sin(azRad),
      );
      const dot = candidate.dot(dir);
      if (dot > bestDot) {
        bestDot = dot;
        best = candidate;
      }
    }
  }
  // Poles.
  for (const pole of [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0)]) {
    const dot = pole.dot(dir);
    if (dot > bestDot) best = pole;
  }
  return best.normalize();
}

export class App {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rearCamera: THREE.PerspectiveCamera;
  private colliders: Collider[];
  private readonly baseColliders: Collider[];
  private sector = 0;
  private sectorGroup: THREE.Group | null = null;
  private sectorCheckpoint: { name: string; position: [number, number, number] } | null = null;
  private entryDir: [number, number, number] = [1, 0, 0];
  private sectorExits: Record<number, Array<{ dir: [number, number, number]; target: number }>> = {};
  private nextSectorId = 1;
  private sectorOrigins: Record<number, [number, number, number]> = { 0: [0, 0, 0] };
  private readonly gravityNodeGroup: THREE.Group;
  private readonly checkpointBeacons: Map<string, THREE.Mesh>;
  private nearCheckpoint: { id: string; name: string } | null = null;
  private readonly config: MovementConfig;
  private bindings: KeyBindings;
  private readonly player: PlayerState;
  private readonly input: InputManager;
  private readonly hud: Hud;
  private readonly gameHud: GameHud;
  private readonly debugPanel: DebugPanel;
  private readonly collisionSound = new CollisionSound();
  private readonly ambientMusic = new AmbientMusic();
  private readonly thrustSound = new ThrustSound();
  private prevIntent = { forward: 0, right: 0, head: 0, braking: false };
  private cameraKick = { x: 0, y: 0, z: 0 }; // local-space offset, decays
  private fovKick = 0;
  private warpFov = 0;
  private readonly salvageObjects: SalvageObjects;
  private readonly multiplayer: MultiplayerClient;
  private readonly remoteDrones = new Map<number, RemoteDrone>();
  private latestPlayers: RemotePlayerState[] = [];
  private nearestSalvage: { id: string; name: string } | null = null;
  private heldSalvage: { id: string; name: string } | null = null;
  private nearestDrone: { id: number; name: string } | null = null;
  private heldDrone: { id: number; name: string } | null = null;
  private grabbedByName: string | null = null;
  private heldByMouse = false;
  /** Latest authoritative self state from the server (render target). */
  private serverSelf: { position: Vec3; velocity: Vec3 } | null = null;
  private stunnedUntil = 0;
  private lookBackWasDown = false;
  private readonly tractorBeams = new Map<string, THREE.Group>();
  private readonly smokeTrails = new SmokeTrails();
  private readonly timeTrial = new TimeTrial();
  private readonly checkpointSound = new CheckpointSound();
  private lastTrialIndex = -1;
  private dead = false;
  private deadYaw = 0;
  private deadPitch = 0.35;
  private spawnName: string | null = null;
  private spawnPoint: { x: number; y: number; z: number } | null = null;
  private wreck: THREE.Group | null = null;
  private beacon: THREE.Group | null = null;
  private beaconPos: THREE.Vector3 | null = null;
  private transitionStarted = 0;
  private transitionCount = 0;
  private lastTransition = 'none';
  private shipLostAt = 0;
  private signalVisible = false;
  private faintLight: THREE.Group | null = null;
  private buoyCooldownUntil = 0;
  private prevDriftDist = 0;
  private transitionArmed = true;
  private shootingStars: { line: THREE.Line; life: number; velocity: THREE.Vector3 }[] = [];
  private debris: Array<{
    mesh: THREE.Mesh;
    velocity: THREE.Vector3;
    spin: THREE.Vector3;
  }> = [];
  private ownColor = 0x9fd8ff;
  private spraying = false;
  private sprayCooldown = 0;
  private lastSprayPoint: THREE.Vector3 | null = null;
  private lastSprayNormal: THREE.Vector3 | null = null;
  private fpsEma = 60;
  private worstFrameMs = 0;
  private readonly paintGroup = new THREE.Group();
  private readonly headlamp = new THREE.SpotLight(0xfff2e0, 26, 24, 0.62, 0.65, 1.6);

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
    this.baseColliders = [...built.colliders];
    try {
      const saved = localStorage.getItem('zero-gravity:sector-map');
      if (saved) {
        const parsed = JSON.parse(saved) as {
          exits: Record<number, Array<{ dir: [number, number, number]; target: number }>>;
          next: number;
          origins?: Record<number, [number, number, number]>;
        };
        this.sectorExits = parsed.exits ?? {};
        this.nextSectorId = parsed.next ?? 1;
        this.sectorOrigins = parsed.origins ?? { 0: [0, 0, 0] };
      }
    } catch { /* fresh map */ }
    this.colliders = this.baseColliders;
    this.gravityNodeGroup = built.gravityNodeGroup;
    this.checkpointBeacons = built.checkpointBeacons;
    this.camera = createFirstPersonCamera(this.config.fieldOfView);
    this.rearCamera = createFirstPersonCamera(90);

    const shipBuoy = this.createBuoy();
    shipBuoy.position.set(-252, 100, -224);
    shipBuoy.name = 'sector-buoy';
    this.scene.add(shipBuoy);
    this.salvageObjects = new SalvageObjects(worldData.salvage);
    this.scene.add(this.salvageObjects.group);
    this.scene.add(createDepositZone());
    this.scene.add(this.smokeTrails.points);
    this.scene.add(this.timeTrial.group);
    this.scene.add(this.paintGroup);
    this.scene.add(this.headlamp);
    this.scene.add(this.headlamp.target);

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
        this.multiplayer?.sendConfig(this.config);
        this.collisionSound.setVolume(this.config.soundVolume);
        this.collisionSound.setMuted(this.config.soundMuted);
        this.ambientMusic.setVolume(this.config.musicVolume);
        this.thrustSound.setVolume(this.config.soundVolume);
        this.thrustSound.setMuted(this.config.soundMuted);
      },
      onResetPlayer: () => {
        this.dead = false;
        if (this.wreck) this.wreck.visible = false;
        this.clearDebris();
        document.querySelector('#death-banner')?.classList.add('hidden');
        if (this.multiplayer.connected) this.multiplayer.resetPlayer();
        else {
          resetPlayerState(this.player);
          if (this.spawnPoint) this.player.position = { ...this.spawnPoint };
        }
      },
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
      onResetSectors: () => {
        this.sectorExits = {};
        this.sectorOrigins = { 0: [0, 0, 0] };
        this.nextSectorId = 1;
        this.transitionCount = 0;
        this.lastTransition = 'none';
        try { localStorage.removeItem('zero-gravity:sector-map'); } catch { /* ignore */ }
        this.buildSector(0);
        this.spawnName = null;
        this.spawnPoint = null;
        this.gameHud.setSpawn(null);
        this.player.position = { x: 0, y: 0, z: 0 };
        this.player.velocity = { x: 0, y: 0, z: 0 };
        if (this.multiplayer.connected) this.multiplayer.resetPlayer();
        this.gameHud.addChat('Ship', 0x4fc3f7, 'Sectors reset — map cleared, back at the ship.', true);
      },
    });

    this.collisionSound.setVolume(this.config.soundVolume);
    this.collisionSound.setMuted(this.config.soundMuted);
    this.ambientMusic.setVolume(this.config.musicVolume);

    this.input = new InputManager(this.renderer.domElement, this.bindings, {
      onToggleDebug: () => this.debugPanel.toggle(),
      onResetPlayer: () => {
        this.dead = false;
        if (this.wreck) this.wreck.visible = false;
        this.clearDebris();
        document.querySelector('#death-banner')?.classList.add('hidden');
        if (this.multiplayer.connected) this.multiplayer.resetPlayer();
        else {
          resetPlayerState(this.player);
          if (this.spawnPoint) this.player.position = { ...this.spawnPoint };
        }
      },
      onInteract: () => {
        if (this.heldSalvage || this.heldDrone) this.releaseHeld();
        else if (this.nearestDrone) this.startDragDrone(this.nearestDrone, false);
        else if (this.nearestSalvage) this.startDrag(this.nearestSalvage, false);
        else if (this.nearCheckpoint && this.nearCheckpoint.name !== this.spawnName) {
          if (this.multiplayer.connected) {
            this.multiplayer.setSpawn(this.nearCheckpoint.id);
          } else {
            const checkpoint = worldData.spawnCheckpoints.find(
              (c) => c.id === this.nearCheckpoint?.id,
            );
            if (checkpoint) {
              this.spawnName = checkpoint.name;
              this.spawnPoint = {
                x: checkpoint.position[0] ?? 0,
                y: checkpoint.position[1] ?? 0,
                z: checkpoint.position[2] ?? 0,
              };
              this.gameHud.setSpawn(checkpoint.name);
              this.gameHud.addChat('Ship', 0x4fc3f7, `Spawn set: ${checkpoint.name} — R respawns here`, true);
              for (const [beaconName, beacon] of this.checkpointBeacons) {
                const material = beacon.material as THREE.MeshBasicMaterial;
                material.color.set(beaconName === checkpoint.name ? 0x66ff88 : 0xbfe3ff);
              }
            }
          }
        }
      },
      onPointerLockChange: (locked) => {
        this.hud.setPointerLocked(locked);
        if (locked) {
          this.collisionSound.ensureStarted();
          this.ambientMusic.setVolume(this.config.musicVolume);
          this.ambientMusic.ensureStarted();
          this.thrustSound.ensureStarted();
        }
      },
    });

    // Click-and-drag salvage: hold mouse to tow the item in front of the
    // drone (it follows your aim), release to drop/throw it.
    window.addEventListener('mousedown', (event) => {
      if (event.button !== 0 || !document.pointerLockElement) return;
      if (!this.heldSalvage && !this.heldDrone) {
        if (this.nearestDrone) this.startDragDrone(this.nearestDrone, true);
        else if (this.nearestSalvage) this.startDrag(this.nearestSalvage, true);
      }
    });
    window.addEventListener('contextmenu', (event) => event.preventDefault());
    window.addEventListener('mousedown', (event) => {
      if (event.button === 2 && document.pointerLockElement) this.spraying = true;
    });
    window.addEventListener('mouseup', (event) => {
      if (event.button === 2) { this.spraying = false; this.lastSprayPoint = null; }
      // Only a mouse-drag releases on mouseup; F-toggle stays held.
      if (event.button === 0 && (this.heldSalvage || this.heldDrone) && this.heldByMouse) this.releaseHeld();
    });

    // Enter opens chat (and releases the mouse so you can type).
    window.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.code === 'KeyC' && document.pointerLockElement) {
        const palette = [0, 0xff5252, 0xffa726, 0xffd54f, 0x66bb6a, 0x26c6da, 0x5c8dff, 0xab7df8, 0xf06292, 0xffffff];
        const index = palette.indexOf(this.config.paintColor);
        this.config.paintColor = palette[(index + 1) % palette.length] ?? 0;
        saveMovementConfig(this.config);
      }
      if (event.code === 'KeyM') {
        this.toggleSectorMap();
      }
      if (event.code === 'Enter' && !this.gameHud.chatOpen) {
        event.preventDefault();
        this.gameHud.openChat();
      }
    });

    this.multiplayer = new MultiplayerClient(loadPlayerName(), {
      onWelcome: (_id, color) => {
        this.ownColor = color;
        // Server owns spawn + simulation; send our tuning config.
        this.multiplayer.sendConfig(this.config);
      },
      onPaint: (mark) => this.addPaintMark(mark),
      onPaintMarks: (marks) => {
        this.paintGroup.clear();
        for (const mark of marks) this.addPaintMark(mark);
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
        this.gameHud.addChat('Ship', 0xffd54f, `${byName} deposited ${name}`, true);
        if (this.heldSalvage?.name === name) this.heldSalvage = null;
      },
      onStatus: (connected) => this.gameHud.setStatus(connected),
      onServerOutdated: () => {
        this.gameHud.addChat(
          'Ship',
          0xf0a35e,
          'Connected server is running an older build — authoritative simulation needs a server redeploy.',
          true,
        );
      },
      onGrabDenied: (objectId) => {
        if (this.heldSalvage?.id === objectId) this.heldSalvage = null;
        if (objectId === `drone:${this.heldDrone?.id}`) this.heldDrone = null;
      },
      onGrabbed: (byName) => {
        this.grabbedByName = byName;
        this.heldSalvage = null;
        this.heldDrone = null;
      },
      onDropped: (kind, name) => {
        if (kind === 'salvage') {
          this.heldSalvage = null;
          this.gameHud.addChat('Ship', 0xf0a35e, `Tow snapped — dropped ${name}`, true);
        } else if (kind === 'drone') {
          this.heldDrone = null;
          this.gameHud.addChat('Ship', 0xf0a35e, `${name} slipped free`, true);
        } else if (kind === 'escaped') {
          this.grabbedByName = null;
          this.gameHud.addChat('Ship', 0x66bb6a, `You slipped free of ${name}`, true);
        }
      },
      onCheckpointSet: (name) => {
        this.spawnName = name;
        this.gameHud.setSpawn(name);
        this.gameHud.addChat('Ship', 0x4fc3f7, `Spawn set: ${name} — R respawns here`, true);
        this.checkpointSound.checkpoint(3, this.config.soundMuted ? 0 : this.config.soundVolume);
        for (const [beaconName, beacon] of this.checkpointBeacons) {
          const material = beacon.material as THREE.MeshBasicMaterial;
          material.color.set(beaconName === name ? 0x66ff88 : 0xbfe3ff);
        }
      },
      onDestroyed: () => {
        this.dead = true;
        this.heldSalvage = null;
        this.heldDrone = null;
        document.querySelector('#death-banner')?.classList.remove('hidden');
        if (!this.wreck) {
          this.wreck = createDroneModel(this.ownColor, '');
          this.scene.add(this.wreck);
        }
        this.wreck.visible = true;
        this.spawnDebris();
      },
      onStunned: (seconds) => {
        this.stunnedUntil = performance.now() + seconds * 1000;
        this.heldSalvage = null;
        this.heldDrone = null;
      },
      onSalvageCollision: (material, surface, impactSpeed, position) => {
        const dist = Math.hypot(
          (position[0] ?? 0) - this.player.position.x,
          (position[1] ?? 0) - this.player.position.y,
          (position[2] ?? 0) - this.player.position.z,
        );
        if (dist > 30) return;
        // Material picks the voice; distance attenuates.
        const voice =
          surface === 'boost'
            ? 'boost'
            : material === 'rubber'
              ? 'bouncy'
              : material === 'foam'
                ? 'padded'
                : 'panel';
        const brightness = material === 'glass' ? 1.5 : 1;
        this.collisionSound.play({
          surface: voice as 'panel' | 'bouncy' | 'padded' | 'boost',
          impactSpeed: (impactSpeed * brightness) / (1 + dist / 7),
          normal: { x: 0, y: 0, z: 0 },
          position: this.player.position,
        });
      },
      onCollision: (surface, impactSpeed) => {
        if (this.dead) return;
        this.collisionSound.play({
          surface: surface as 'panel' | 'bouncy' | 'padded' | 'boost',
          impactSpeed,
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
    // Background tab: rAF stops, which would freeze this drone for
    // everyone else. Keep simulating + sending state on a timer instead;
    // the drone keeps drifting while you're away, as it should in zero-G.
    window.setInterval(() => {
      if (document.hidden) this.frame(performance.now(), true);
    }, 100);
  }

  private startDrag(item: { id: string; name: string }, byMouse: boolean): void {
    this.heldSalvage = item;
    this.heldByMouse = byMouse;
    this.multiplayer.grabStart(item.id);
  }

  private startDragDrone(drone: { id: number; name: string }, byMouse: boolean): void {
    this.heldDrone = drone;
    this.heldByMouse = byMouse;
    this.multiplayer.grabDrone(drone.id);
  }

  private releaseHeld(): void {
    if (this.heldDrone) {
      this.multiplayer.releaseDrone();
      this.heldDrone = null;
    }
    if (!this.heldSalvage) return;
    this.multiplayer.release(this.heldSalvage.id);
    this.heldSalvage = null;
  }

  /** Thrust/brake initiation feedback: camera nudge, FOV pulse, engine
   * glow flash, synth sound. Purely presentational — the impulse itself
   * is simulated authoritatively in stepMovement. */
  private updateThrustFeedback(
    intent: { forward: number; right: number; head: number; braking: boolean },
    frameDt: number,
  ): void {
    const intensity = this.config.thrustFeedback;
    const kick = thrustKickVector(this.prevIntent, intent, this.config);
    if (kick && intensity > 0) {
      // Feedback proportional to impulse: forward engine is prominent,
      // side thrusters are a whisper.
      const magnitude = Math.hypot(kick.x, kick.y, kick.z);
      const prominence = Math.min(1, magnitude / Math.max(0.01, this.config.forwardImpulse));
      const dir = { x: kick.x / magnitude, y: kick.y / magnitude, z: kick.z / magnitude };
      const kickScale = 0.04 * intensity * (0.3 + 0.7 * prominence);
      this.cameraKick = {
        x: -dir.x * kickScale,
        y: -dir.y * kickScale,
        z: -dir.z * kickScale,
      };
      this.fovKick = Math.min(2.4, 1.9 * intensity) * Math.abs(dir.z) * prominence;
      this.thrustSound.playThrust(intensity, prominence);
      const flash = document.querySelector<HTMLElement>('#thrust-flash');
      if (flash) {
        flash.style.transition = 'none';
        flash.style.opacity = String(Math.min(0.9, 0.65 * intensity * (0.3 + 0.7 * prominence)));
        flash.style.transform = `translate(${-dir.x * 30 * prominence}px, ${dir.y * 30 * prominence}px)`;
        requestAnimationFrame(() => {
          flash.style.transition = 'opacity 260ms ease-out, transform 260ms ease-out';
          flash.style.opacity = '0';
          flash.style.transform = 'translate(0px, 0px)';
        });
      }
    }
    if (intent.braking && !this.prevIntent.braking && intensity > 0) {
      this.fovKick = -Math.min(1.6, 1.2 * intensity);
      this.thrustSound.playBrake(intensity);
    }
    this.prevIntent = { ...intent };
    const decay = Math.exp(-9 * frameDt);
    this.cameraKick.x *= decay;
    this.cameraKick.y *= decay;
    this.cameraKick.z *= decay;
    this.fovKick *= Math.exp(-7 * frameDt);
    if (Math.abs(this.fovKick) < 0.01) this.fovKick = 0;
  }

  /** In-view friends get a pulsing ring; out-of-view get the edge arrow. */
  private sprayPaint(): void {
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // Ray vs AABB colliders (slab method) — cheap, no mesh raycast.
    let bestT = 3.5;
    let bestNormal: THREE.Vector3 | null = null;
    for (const collider of this.colliders) {
      if (collider.kind !== 'aabb') continue;
      const { min, max } = collider;
      let tMin = 0;
      let tMax = bestT;
      let axis = -1;
      let sign = 1;
      let ok = true;
      const o = [origin.x, origin.y, origin.z];
      const d = [dir.x, dir.y, dir.z];
      const lo = [min.x, min.y, min.z];
      const hi = [max.x, max.y, max.z];
      for (let a = 0; a < 3; a++) {
        const oa = o[a] ?? 0;
        const da = d[a] ?? 0;
        if (Math.abs(da) < 1e-9) {
          if (oa < (lo[a] ?? 0) || oa > (hi[a] ?? 0)) { ok = false; break; }
          continue;
        }
        let t1 = ((lo[a] ?? 0) - oa) / da;
        let t2 = ((hi[a] ?? 0) - oa) / da;
        let s = -1;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
        if (t1 > tMin) { tMin = t1; axis = a; sign = s; }
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) { ok = false; break; }
      }
      if (ok && axis >= 0 && tMin < bestT && tMin > 0.05) {
        bestT = tMin;
        bestNormal = new THREE.Vector3();
        bestNormal.setComponent(axis, sign);
      }
    }
    if (!bestNormal) return;
    const point = origin.addScaledVector(dir, bestT);
    // Oval splat: stretch along spray direction projected on the wall.
    const cosAngle = Math.max(0.2, -dir.dot(bestNormal));
    const stretch = Math.min(3, 1 / cosAngle);
    const tangent = dir.clone().addScaledVector(bestNormal, -dir.dot(bestNormal));
    if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
    tangent.normalize();
    const mark = {
      position: [
        point.x + bestNormal.x * 0.03,
        point.y + bestNormal.y * 0.03,
        point.z + bestNormal.z * 0.03,
      ] as [number, number, number],
      normal: [bestNormal.x, bestNormal.y, bestNormal.z] as [number, number, number],
      color: this.config.paintColor || this.ownColor,
      scale: 0.85 + Math.random() * 0.3,
      rotation: Math.random() * Math.PI * 2,
      stretch,
      tangent: [tangent.x, tangent.y, tangent.z] as [number, number, number],
    };
    // Fill gaps so fast strokes are continuous lines, not dots.
    if (
      this.lastSprayPoint &&
      this.lastSprayNormal &&
      this.lastSprayNormal.dot(bestNormal) > 0.9
    ) {
      const dist = this.lastSprayPoint.distanceTo(point);
      const steps = Math.min(12, Math.floor(dist / 0.14));
      for (let i = 1; i < steps; i++) {
        const mid = this.lastSprayPoint.clone().lerp(point, i / steps);
        const fill = {
          ...mark,
          position: [
            mid.x + bestNormal.x * 0.03,
            mid.y + bestNormal.y * 0.03,
            mid.z + bestNormal.z * 0.03,
          ] as [number, number, number],
        };
        this.addPaintMark(fill);
        this.multiplayer.sendPaint(fill);
      }
    }
    this.lastSprayPoint = point.clone();
    this.lastSprayNormal = bestNormal.clone();
    this.addPaintMark(mark);
    this.multiplayer.sendPaint(mark);
  }

  private addPaintMark(mark: {
    position: [number, number, number];
    normal: [number, number, number];
    color: number;
    scale: number;
    rotation: number;
    stretch?: number;
    tangent?: [number, number, number];
  }): void {
    let material = paintMaterials.get(mark.color);
    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color: mark.color,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      paintMaterials.set(mark.color, material);
    }
    const splat = new THREE.Mesh(paintGeometry, material);
    splat.scale.set(mark.scale * (mark.stretch ?? 1), mark.scale, 1);
    splat.position.set(mark.position[0], mark.position[1], mark.position[2]);
    const normalVec = new THREE.Vector3(mark.normal[0], mark.normal[1], mark.normal[2]);
    if (mark.tangent && (mark.stretch ?? 1) > 1.05) {
      const xAxis = new THREE.Vector3(...mark.tangent).normalize();
      const yAxis = new THREE.Vector3().crossVectors(normalVec, xAxis).normalize();
      const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, normalVec);
      splat.quaternion.setFromRotationMatrix(basis);
    } else {
      splat.lookAt(splat.position.clone().add(normalVec));
      splat.rotateZ(mark.rotation);
    }
    this.paintGroup.add(splat);
    if (this.paintGroup.children.length > 2000) {
      const oldest = this.paintGroup.children[0];
      if (oldest) this.paintGroup.remove(oldest);
    }
  }

  private updateDroneHighlights(): void {
    const aspect = window.innerWidth / window.innerHeight;
    const pulse = 1 + Math.sin(performance.now() / 280) * 0.08;
    for (const drone of this.remoteDrones.values()) {
      const ring = drone.model.getObjectByName('highlight-ring');
      if (!ring) continue;
      const toDrone = {
        x: drone.model.position.x - this.player.position.x,
        y: drone.model.position.y - this.player.position.y,
        z: drone.model.position.z - this.player.position.z,
      };
      const projected = projectDirection(toDrone, this.player, this.config.fieldOfView, aspect);
      ring.visible = this.config.showFriendTrackers && !projected.clamped && !projected.behind;
      if (ring.visible) {
        ring.lookAt(this.camera.position);
        ring.scale.setScalar(pulse);
      }
    }
  }

  /** Repo-style tractor beam: glowing cone + light from holder to item. */
  private updateTractorBeams(): void {
    const held = [
      ...this.salvageObjects.heldItems(),
      ...[...this.remoteDrones.entries()]
        .filter(([, drone]) => drone.heldBy !== null)
        .map(([id, drone]) => ({
          id: `drone:${id}`,
          heldBy: drone.heldBy as number,
          position: drone.model.position.clone(),
        })),
    ];
    const seen = new Set<string>();
    for (const item of held) {
      seen.add(item.id);
      let beam = this.tractorBeams.get(item.id);
      if (!beam) {
        beam = new THREE.Group();
        const cone = new THREE.Mesh(
          new THREE.CylinderGeometry(0.45, 0.05, 1, 20, 1, true),
          new THREE.MeshBasicMaterial({
            color: 0x7fd8ff,
            transparent: true,
            opacity: 0.16,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
        );
        cone.name = 'beam-cone';
        beam.add(cone);
        const light = new THREE.PointLight(0x7fd8ff, 14, 7);
        light.name = 'beam-light';
        beam.add(light);
        this.scene.add(beam);
        this.tractorBeams.set(item.id, beam);
      }
      const holderPos =
        item.heldBy === this.multiplayer.localId
          ? new THREE.Vector3(this.player.position.x, this.player.position.y, this.player.position.z)
          : this.remoteDrones.get(item.heldBy)?.model.position.clone();
      if (!holderPos) continue;
      const cone = beam.getObjectByName('beam-cone') as THREE.Mesh;
      const light = beam.getObjectByName('beam-light') as THREE.PointLight;
      const direction = item.position.clone().sub(holderPos);
      const length = Math.max(direction.length(), 0.001);
      cone.position.copy(holderPos).addScaledVector(direction, 0.5);
      cone.scale.set(1, length, 1);
      cone.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        direction.normalize(),
      );
      light.position.copy(item.position);
    }
    for (const [id, beam] of this.tractorBeams) {
      if (!seen.has(id)) {
        this.scene.remove(beam);
        this.tractorBeams.delete(id);
      }
    }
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
      if (state.id === this.multiplayer.localId) {
        this.serverSelf = {
          position: { x: state.position[0], y: state.position[1], z: state.position[2] },
          velocity: { x: state.velocity[0], y: state.velocity[1], z: state.velocity[2] },
        };
        continue;
      }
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
          lastUpdate: performance.now(),
          stunned: false,
          heldBy: null,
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
      drone.lastUpdate = performance.now();
      drone.stunned = state.stunned === true;
      drone.heldBy = state.heldBy ?? null;
    }
  }

  private applyBindings(): void {
    this.input.setBindings(this.bindings);
    this.debugPanel.refreshBindings(this.bindings);
    this.hud.refreshControls(this.bindings);
  }

  private spawnDebris(): void {
    this.clearDebris();
    const center = new THREE.Vector3(
      this.player.position.x, this.player.position.y, this.player.position.z,
    );
    for (let i = 0; i < 10; i++) {
      const size = 0.08 + Math.random() * 0.22;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(size, size * 0.6, size * 1.4),
        new THREE.MeshStandardMaterial({
          color: i % 3 === 0 ? this.ownColor : 0x8d99a6,
          roughness: 0.6,
          metalness: 0.4,
          emissive: i % 4 === 0 ? 0xff6d00 : 0x000000,
          emissiveIntensity: 0.7,
        }),
      );
      mesh.position.copy(center);
      this.scene.add(mesh);
      this.debris.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3.2,
          (Math.random() - 0.5) * 3.2,
          (Math.random() - 0.5) * 3.2,
        ).add(new THREE.Vector3(
          this.player.velocity.x * 0.4,
          this.player.velocity.y * 0.4,
          this.player.velocity.z * 0.4,
        )),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 6,
        ),
      });
    }
  }

  private clearDebris(): void {
    for (const piece of this.debris) this.scene.remove(piece.mesh);
    this.debris = [];
  }

  private sectorMapEl: HTMLDivElement | null = null;

  private toggleSectorMap(): void {
    if (!this.sectorMapEl) {
      this.sectorMapEl = document.createElement('div');
      this.sectorMapEl.id = 'sector-map';
      this.sectorMapEl.innerHTML =
        '<div class="sector-map-title">Sector map — top view (X/Z), dot size = height (Y). M to close.</div>' +
        '<canvas width="720" height="520"></canvas>';
      document.body.appendChild(this.sectorMapEl);
    }
    const showing = this.sectorMapEl.style.display !== 'none' && this.sectorMapEl.style.display !== '';
    this.sectorMapEl.style.display = showing ? 'none' : 'block';
    if (!showing) this.drawSectorMap();
  }

  private drawSectorMap(): void {
    const canvas = this.sectorMapEl?.querySelector('canvas');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const origins = Object.entries(this.sectorOrigins).map(([id, origin]) => ({
      id: Number(id), origin,
    }));
    const points = [
      ...origins.map((entry) => entry.origin),
      [this.player.position.x, this.player.position.y, this.player.position.z] as [number, number, number],
    ];
    const minX = Math.min(...points.map((p) => p[0])) - 200;
    const maxX = Math.max(...points.map((p) => p[0])) + 200;
    const minZ = Math.min(...points.map((p) => p[2])) - 200;
    const maxZ = Math.max(...points.map((p) => p[2])) + 200;
    const scale = Math.min(
      canvas.width / Math.max(1, maxX - minX),
      canvas.height / Math.max(1, maxZ - minZ),
    );
    const project = (p: [number, number, number]): [number, number] => [
      (p[0] - minX) * scale,
      (p[2] - minZ) * scale,
    ];
    // Exit lines.
    ctx.strokeStyle = 'rgba(159,216,255,0.55)';
    ctx.lineWidth = 1.5;
    for (const [fromText, exits] of Object.entries(this.sectorExits)) {
      const from = this.sectorOrigins[Number(fromText)];
      if (!from) continue;
      for (const exit of exits) {
        const to = this.sectorOrigins[exit.target];
        if (!to) continue;
        const [x1, y1] = project(from);
        const [x2, y2] = project(to);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
    // Sector nodes.
    for (const { id, origin } of origins) {
      const [x, y] = project(origin);
      const radius = 7 + Math.max(0, Math.min(10, (origin[1] + 500) / 100));
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = id === this.sector ? '#66ff88' : id === 0 ? '#ffd54f' : '#9fd8ff';
      ctx.fill();
      ctx.fillStyle = '#eef3f8';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText(
        id === 0 ? 'Ship' : `Sector ${id}`,
        x + radius + 4,
        y + 4,
      );
      ctx.fillStyle = 'rgba(238,243,248,0.65)';
      ctx.fillText(
        `(${origin.map((v) => v.toFixed(0)).join(', ')})`,
        x + radius + 4,
        y + 19,
      );
    }
    // Player.
    const [px, py] = project([
      this.player.position.x, this.player.position.y, this.player.position.z,
    ]);
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#ff5252';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#eef3f8';
    ctx.fillText('you', px + 8, py + 4);
  }

  private createBuoy(): THREE.Group {
    const buoy = new THREE.Group();
    const hull = new THREE.MeshStandardMaterial({
      color: 0x8d99a6, roughness: 0.45, metalness: 0.6,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, 2.2, 6, 14), hull);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.4, 8), hull);
    mast.position.y = 2.6;
    const dish = new THREE.Mesh(new THREE.ConeGeometry(1.5, 0.8, 20, 1, true), hull);
    dish.position.y = 4.2;
    dish.rotation.x = Math.PI;
    const lamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    lamp.name = 'buoy-lamp';
    lamp.position.y = 1.9;
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(1.7, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0x9fd8ff, transparent: true, opacity: 0.3,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    halo.name = 'buoy-halo';
    halo.position.y = 1.9;
    const ringA = new THREE.Mesh(
      new THREE.TorusGeometry(2.1, 0.07, 8, 36),
      new THREE.MeshBasicMaterial({ color: 0xffd54f }),
    );
    ringA.rotation.x = Math.PI / 2.3;
    const light = new THREE.PointLight(0xbfe3ff, 900, 200, 1.4);
    light.position.y = 1.9;
    buoy.add(body, mast, dish, lamp, halo, ringA, light);
    return buoy;
  }

  private buildSector(index: number): void {
    if (this.sectorGroup) this.scene.remove(this.sectorGroup);
    this.sector = index;
    if (index === 0) {
      this.sectorGroup = null;
      this.sectorCheckpoint = null;
      this.colliders = this.baseColliders;
      return;
    }
    const data = generateSector(index, this.sectorOrigins[index]);
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color: 0x5a6a7a, roughness: 0.6, metalness: 0.4,
    });
    const accentMaterial = new THREE.MeshBasicMaterial({ color: 0xffd54f });
    const colliders: Collider[] = [...this.baseColliders];
    for (const box of data.boxes) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(box.size[0], box.size[1], box.size[2]), material,
      );
      mesh.position.set(box.center[0], box.center[1], box.center[2]);
      group.add(mesh);
      colliders.push(aabbFromCenterSize(
        vec3(box.center[0], box.center[1], box.center[2]),
        vec3(box.size[0], box.size[1], box.size[2]),
      ));
    }
    for (const sphere of data.spheres) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(sphere.radius, 20, 14), material,
      );
      mesh.position.set(sphere.center[0], sphere.center[1], sphere.center[2]);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(sphere.radius * 1.15, 0.08, 8, 36), accentMaterial,
      );
      ring.position.copy(mesh.position);
      ring.rotation.x = Math.PI / 2.4;
      group.add(mesh, ring);
      colliders.push({
        kind: 'sphere',
        center: vec3(sphere.center[0], sphere.center[1], sphere.center[2]),
        radius: sphere.radius,
        surface: sphere.bouncy ? 'bouncy' : 'panel',
      });
    }
    const light = new THREE.PointLight(0xffe0b2, 1600, 320, 1.5);
    light.position.set(data.origin[0], data.origin[1] + 30, data.origin[2]);
    group.add(light);
    // Sector checkpoint beacon.
    const beaconMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xbfe3ff }),
    );
    beaconMesh.position.set(data.checkpoint[0], data.checkpoint[1], data.checkpoint[2]);
    const beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.07, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0x4fc3f7 }),
    );
    beaconRing.position.copy(beaconMesh.position);
    group.add(beaconMesh, beaconRing);
    this.sectorCheckpoint = {
      name: `Sector ${index}`,
      position: data.checkpoint,
    };
    const buoy = this.createBuoy();
    buoy.position.set(data.origin[0], data.origin[1] + 16, data.origin[2]);
    buoy.name = 'sector-buoy';
    group.add(buoy);
    group.traverse((obj) => { obj.frustumCulled = false; });
    this.sectorGroup = group;
    this.colliders = colliders;
    this.scene.add(group);
  }

  private gravityNode(): GravityNode {
    const [x = 0, y = 0, z = 0] = worldData.gravityNode.position;
    return {
      position: { x, y, z },
      strength: this.config.gravityStrength * gravityPulseScale(Date.now() / 1000),
      radius: this.config.gravityRadius,
    };
  }

  private gravityNodes(): GravityNode[] {
    return [
      this.gravityNode(),
      ...worldData.gravityNodes.map((node) => ({
        position: { x: node.position[0] ?? 0, y: node.position[1] ?? 0, z: node.position[2] ?? 0 },
        strength: node.strength,
        radius: node.radius,
      })),
    ];
  }

  private readonly handleResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };

  private readonly frame = (now: number, fromTimer = false): void => {
    if (!fromTimer) requestAnimationFrame(this.frame);
    const frameDt = Math.min((now - this.lastFrameTime) / 1000, 0.1);
    if (frameDt > 0) {
      this.fpsEma = this.fpsEma * 0.95 + (1 / frameDt) * 0.05;
      this.worstFrameMs = Math.max(this.worstFrameMs, frameDt * 1000);
    }
    this.lastFrameTime = now;

    const locked = this.input.isPointerLocked;
    if (locked) {
      const mouse = this.input.consumeMouseDelta();
      if (this.dead) {
        // Death cam: mouse orbits the wreck instead of turning it.
        this.deadYaw -= mouse.x * 0.005;
        this.deadPitch = Math.max(
          -1.2,
          Math.min(1.2, this.deadPitch + mouse.y * 0.005),
        );
      } else {
        applyMouseLook(this.player, mouse.x, mouse.y, this.config.mouseSensitivity);
      }
    } else {
      this.input.consumeMouseDelta();
    }

    const intent = locked && !this.dead ? this.input.intent() : NEUTRAL_INTENT;
    if (this.dead && !this.multiplayer.connected) {
      // Wreck settles instead of bouncing between walls forever.
      const damp = Math.exp(-2.5 * frameDt);
      this.player.velocity = {
        x: this.player.velocity.x * damp,
        y: this.player.velocity.y * damp,
        z: this.player.velocity.z * damp,
      };
      if (Math.hypot(this.player.velocity.x, this.player.velocity.y, this.player.velocity.z) < 0.08) {
        this.player.velocity = { x: 0, y: 0, z: 0 };
      }
    }
    this.updateThrustFeedback(intent, frameDt);
    if (this.multiplayer.connected) {
      // Authoritative: server simulates; we send intent + look orientation
      // and render the state it broadcasts. Roll is look, applied locally.
      if (locked && intent.roll !== 0) {
        applyLocalRotation(
          this.player,
          { x: 0, y: 0, z: 1 },
          intent.roll * this.config.rollSpeed * frameDt,
        );
      }
      if (this.serverSelf) {
        const blend = 1 - Math.exp(-18 * frameDt);
        this.player.position = {
          x: this.player.position.x + (this.serverSelf.position.x - this.player.position.x) * blend,
          y: this.player.position.y + (this.serverSelf.position.y - this.player.position.y) * blend,
          z: this.player.position.z + (this.serverSelf.position.z - this.player.position.z) * blend,
        };
        this.player.velocity = this.serverSelf.velocity;
      }
      if (now - this.lastStateSendTime > 33) {
        this.lastStateSendTime = now;
        const q = this.player.orientation;
        this.multiplayer.sendInput(
          {
            forward: intent.forward,
            right: intent.right,
            head: intent.head,
            braking: intent.braking,
          },
          [q.x, q.y, q.z, q.w],
        );
      }
    } else {
      // Offline fallback: local simulation until a server is reachable.
      this.accumulator += frameDt;
      let steps = 0;
      let strongestEvent = null as ReturnType<typeof stepMovement>;
      const gravityNodes = this.gravityNodes();
      while (this.accumulator >= FIXED_TIMESTEP && steps < 24) {
        const event = stepMovement(
          this.player,
          intent,
          this.config,
          this.colliders,
          FIXED_TIMESTEP,
          gravityNodes,
          1,
        );
        if (event && (!strongestEvent || event.impactSpeed > strongestEvent.impactSpeed)) {
          strongestEvent = event;
        }
        this.accumulator -= FIXED_TIMESTEP;
        steps++;
      }
      if (strongestEvent && locked && !this.dead) this.collisionSound.play(strongestEvent);
      if (strongestEvent?.surface === 'hazard' && !this.dead) {
        this.dead = true;
        document.querySelector('#death-banner')?.classList.remove('hidden');
        if (!this.wreck) {
          this.wreck = createDroneModel(this.ownColor, '');
          this.scene.add(this.wreck);
        }
        this.wreck.visible = true;
        this.spawnDebris();
      }
    }

    // Remote drones: smooth toward latest server state.
    const blend = 1 - Math.exp(-10 * frameDt);
    for (const drone of this.remoteDrones.values()) {
      // Dead reckoning: if their updates stall (paused/hidden tab), keep
      // the drone drifting on its last velocity instead of freezing it.
      if (now - drone.lastUpdate > 150) {
        drone.targetPosition.addScaledVector(drone.velocity, frameDt);
      }
      drone.model.position.lerp(drone.targetPosition, blend);
      drone.model.quaternion.slerp(drone.targetOrientation, blend);
    }

    // Gravity node rings counter-rotate; spin + glow track the pulse so
    // the escape window is readable: bright/fast = pulling, dim/slow = off.
    const pulse = gravityPulseScale(Date.now() / 1000);
    this.gravityNodeGroup.children.forEach((child, index) => {
      if (child.name === 'gravity-ring') {
        const speed = 0.15 + 0.85 * pulse;
        child.rotation.z += frameDt * (0.4 + index * 0.25) * speed * (index % 2 === 0 ? 1 : -1);
        child.rotation.y += frameDt * 0.3 * speed;
      } else if (child instanceof THREE.Mesh) {
        const material = child.material as THREE.MeshStandardMaterial;
        if (material.emissiveIntensity !== undefined) {
          material.emissiveIntensity = 0.25 + 1.5 * pulse;
        }
      } else if (child instanceof THREE.PointLight) {
        child.intensity = 40 + 240 * pulse;
      }
    });

    if (!this.multiplayer.connected) {
      const basis = orientationBasis(this.player.orientation);
      const collected = this.salvageObjects.simulateOffline(
        frameDt,
        this.colliders,
        this.gravityNodes(),
        this.heldSalvage?.id ?? null,
        this.heldSalvage
          ? {
              x: this.player.position.x + basis.forward.x * 2.6,
              y: this.player.position.y + basis.forward.y * 2.6,
              z: this.player.position.z + basis.forward.z * 2.6,
            }
          : null,
        worldData.depositZone,
      );
      for (const name of collected) {
        this.gameHud.addChat('Ship', 0xffd54f, `You deposited ${name}`, true);
        if (this.heldSalvage?.name === name) this.heldSalvage = null;
      }
      if (collected.length > 0) {
        this.gameHud.setObjective(
          this.salvageObjects.collectedCount(),
          this.salvageObjects.totalCount(),
        );
      }
    }
    this.salvageObjects.update(frameDt);
    // Warp: FOV widens with open-space cruise speed.
    {
      const speed = Math.hypot(
        this.player.velocity.x, this.player.velocity.y, this.player.velocity.z,
      );
      const target = Math.max(0, Math.min(1, (speed - 14) / 46)) * 12;
      this.warpFov += (target - this.warpFov) * Math.min(1, frameDt * 3.5);
      if (Math.abs(this.warpFov) < 0.05) this.warpFov = 0;
    }
    // Shooting stars: occasional streaks across the sky shell.
    if (Math.random() < frameDt * 0.12 && this.shootingStars.length < 3) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const start = new THREE.Vector3(
        this.player.position.x + 340 * Math.sin(phi) * Math.cos(theta),
        this.player.position.y + 340 * Math.cos(phi),
        this.player.position.z + 340 * Math.sin(phi) * Math.sin(theta),
      );
      const velocity = new THREE.Vector3(
        Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5,
      ).normalize().multiplyScalar(260);
      const geo = new THREE.BufferGeometry().setFromPoints([
        start, start.clone().addScaledVector(velocity, -0.14),
      ]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.9, fog: false,
      }));
      line.frustumCulled = false;
      this.scene.add(line);
      this.shootingStars.push({ line, life: 0.9, velocity });
    }
    for (let i = this.shootingStars.length - 1; i >= 0; i--) {
      const star = this.shootingStars[i];
      if (!star) continue;
      star.life -= frameDt;
      star.line.position.addScaledVector(star.velocity, frameDt);
      (star.line.material as THREE.LineBasicMaterial).opacity =
        Math.max(0, star.life / 0.9) * 0.9;
      if (star.life <= 0) {
        this.scene.remove(star.line);
        this.shootingStars.splice(i, 1);
      }
    }
    const stars = this.scene.getObjectByName('sky');
    if (stars) {
      stars.position.set(
        this.player.position.x, this.player.position.y, this.player.position.z,
      );
    }
    for (const piece of this.debris) {
      piece.velocity.multiplyScalar(Math.exp(-0.25 * frameDt));
      piece.mesh.position.addScaledVector(piece.velocity, frameDt);
      piece.mesh.rotation.x += piece.spin.x * frameDt;
      piece.mesh.rotation.y += piece.spin.y * frameDt;
      piece.mesh.rotation.z += piece.spin.z * frameDt;
    }
    this.updateTractorBeams();
    this.updateDroneHighlights();
    // Smoke trails for every drone, local included.
    tmpVecA.set(this.player.position.x, this.player.position.y, this.player.position.z);
    tmpVecB.set(this.player.velocity.x, this.player.velocity.y, this.player.velocity.z);
    this.smokeTrails.emit('local', tmpVecA, tmpVecB, 0x9fd8ff, frameDt);
    for (const [id, drone] of this.remoteDrones) {
      this.smokeTrails.emit(`drone:${id}`, drone.model.position, drone.velocity, drone.color, frameDt);
    }
    this.smokeTrails.update(frameDt, this.camera.position);
    // Headlamp follows the camera (dark rooms).
    this.headlamp.position.copy(this.camera.position);
    this.camera.getWorldDirection(tmpVecA);
    this.headlamp.target.position.copy(this.camera.position).addScaledVector(tmpVecA, 12);
    // Spray paint while right mouse held.
    this.sprayCooldown -= frameDt;
    if (this.spraying && document.pointerLockElement && this.sprayCooldown <= 0) {
      this.sprayCooldown = 0.03;
      this.sprayPaint();
    }
    if (this.heldSalvage && this.salvageObjects.isCollected(this.heldSalvage.id)) {
      this.heldSalvage = null;
    }
    const nearest = this.heldSalvage || this.heldDrone
      ? null
      : this.salvageObjects.nearestWithin(this.player.position, 5.5);
    this.nearestSalvage = nearest ? { id: nearest.id, name: nearest.name } : null;
    // Nearest grabbable drone; whichever target is closer wins the click.
    let nearestDrone: { id: number; name: string; dist: number } | null = null;
    if (!this.heldSalvage && !this.heldDrone) {
      for (const [id, drone] of this.remoteDrones) {
        if (drone.heldBy !== null) continue;
        const dist = drone.model.position.distanceTo(
          new THREE.Vector3(this.player.position.x, this.player.position.y, this.player.position.z),
        );
        if (dist <= 5.5 && (!nearestDrone || dist < nearestDrone.dist)) {
          nearestDrone = { id, name: drone.name, dist };
        }
      }
    }
    const salvageDist = nearest ? nearest.distance : Infinity;
    if (nearestDrone && nearestDrone.dist > salvageDist) nearestDrone = null;
    this.nearestDrone = nearestDrone ? { id: nearestDrone.id, name: nearestDrone.name } : null;
    if (this.nearestDrone) this.nearestSalvage = null;
    this.nearCheckpoint = null;
    if (!this.dead && this.sectorCheckpoint) {
      const [cx, cy, cz] = this.sectorCheckpoint.position;
      if (Math.hypot(this.player.position.x - cx, this.player.position.y - cy, this.player.position.z - cz) < 4) {
        this.nearCheckpoint = { id: `sector-${this.sector}`, name: this.sectorCheckpoint.name };
      }
    }
    if (!this.dead && !this.nearCheckpoint) {
      for (const checkpoint of worldData.spawnCheckpoints) {
        const [cx = 0, cy = 0, cz = 0] = checkpoint.position;
        if (Math.hypot(this.player.position.x - cx, this.player.position.y - cy, this.player.position.z - cz) < 3.2) {
          this.nearCheckpoint = { id: checkpoint.id, name: checkpoint.name };
          break;
        }
      }
    }
    const sectorOriginNow = this.sectorOrigins[this.sector] ?? sectorOrigin(this.sector);
    // Open-space cruise: far from any structure the speed cap rises
    // so inter-sector flight is a drift, not a commute.
    {
      const origin = this.sectorOrigins[this.sector] ?? [0, 0, 0];
      const distToCenter = Math.hypot(
        this.player.position.x - origin[0],
        this.player.position.y - origin[1],
        this.player.position.z - origin[2],
      );
      const cruise = distToCenter > 260 ? 60
        : distToCenter > 140 ? 14 + (distToCenter - 140) / 120 * 46
        : 14;
      if (Math.abs(cruise - this.config.maxSpeed) > 2) {
        this.config.maxSpeed = cruise;
        if (this.multiplayer.connected) this.multiplayer.sendConfig(this.config);
      }
    }
    const driftDist = Math.hypot(
      this.player.position.x - sectorOriginNow[0],
      this.player.position.y - sectorOriginNow[1],
      this.player.position.z - sectorOriginNow[2],
    );
    // Faint signal: a distant pulsing light at the derelict (sector 0).
    this.signalVisible = this.sector === 0 && driftDist > 290;
    if (this.signalVisible && !this.faintLight) {
      this.faintLight = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(1.4, 14, 10),
        new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.9 }),
      );
      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(4.5, 16, 12),
        new THREE.MeshBasicMaterial({
          color: 0xffd54f, transparent: true, opacity: 0.22,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      this.faintLight.add(core, halo);
      this.faintLight.position.set(-252, 84, -224);
      this.scene.add(this.faintLight);
    }
    if (this.faintLight) {
      this.faintLight.visible = this.signalVisible;
      const pulse = 0.55 + 0.45 * Math.sin(performance.now() / 450);
      this.faintLight.scale.setScalar(pulse);
    }
    // Sector buoy blink (part of the sector structure).
    const sectorBuoy = this.sectorGroup?.getObjectByName('sector-buoy') ?? this.scene.getObjectByName('sector-buoy');
    if (sectorBuoy) {
      const blink = Math.sin(performance.now() / 260) > 0.2 ? 1 : 0.15;
      const lamp = sectorBuoy.getObjectByName('buoy-lamp');
      const halo = sectorBuoy.getObjectByName('buoy-halo');
      if (lamp) lamp.scale.setScalar(blink);
      if (halo) halo.scale.setScalar(0.6 + blink * 0.7);
      sectorBuoy.rotation.y += frameDt * 0.25;
    }
    // Drift transition: far enough from the sector, streaming swaps
    // in the next one. No spawned object, no message.
    const movingAway = driftDist > this.prevDriftDist;
    this.prevDriftDist = driftDist;
    if (driftDist < 220) this.transitionArmed = true;
    if (driftDist > 320 && movingAway && this.transitionArmed && !this.dead) {
      {
        // Resolve target by angle: a known exit within ~35 degrees
        // returns there; off-angle branches to a new sector.
        const vel = new THREE.Vector3(
          this.player.velocity.x, this.player.velocity.y, this.player.velocity.z,
        );
        const dirVec = vel.lengthSq() > 0.5 ? vel.normalize() : new THREE.Vector3(1, 0, 0);
        const dir: [number, number, number] = [dirVec.x, dirVec.y, dirVec.z];
        const exits = this.sectorExits[this.sector] ?? [];
        const known = exits.find(
          (exit) => exit.dir[0] * dir[0] + exit.dir[1] * dir[1] + exit.dir[2] * dir[2] > 0.82,
        );
        let target: number;
        if (known) {
          target = known.target;
        } else {
          // Spacing rule: a new sector must sit far from every
          // existing sector. Candidate origin is 1400m along dir;
          // if that lands near a known sector, it IS that sector.
          const here = this.sectorOrigins[this.sector] ?? [0, 0, 0];
          const candidate: [number, number, number] = [
            here[0] + dir[0] * 1400,
            here[1] + dir[1] * 1400,
            here[2] + dir[2] * 1400,
          ];
          let nearest: number | null = null;
          let nearestDist = Infinity;
          for (const [idText, origin] of Object.entries(this.sectorOrigins)) {
            const dist = Math.hypot(
              candidate[0] - origin[0], candidate[1] - origin[1], candidate[2] - origin[2],
            );
            if (dist < nearestDist) {
              nearestDist = dist;
              nearest = Number(idText);
            }
          }
          if (nearest !== null && nearestDist < 1000 && nearest !== this.sector) {
            target = nearest;
          } else {
            target = this.nextSectorId;
            this.nextSectorId += 1;
            this.sectorOrigins[target] = candidate;
          }
          exits.push({ dir, target });
          this.sectorExits[this.sector] = exits;
          const back = this.sectorExits[target] ?? [];
          if (!back.some((exit) => exit.target === this.sector)) {
            back.push({ dir: [-dir[0], -dir[1], -dir[2]], target: this.sector });
            this.sectorExits[target] = back;
          }
        }
        try {
          localStorage.setItem(
            'zero-gravity:sector-map',
            JSON.stringify({ exits: this.sectorExits, next: this.nextSectorId, origins: this.sectorOrigins }),
          );
        } catch { /* map memory is best-effort */ }
        this.transitionCount += 1;
        this.transitionArmed = false;
        this.lastTransition =
          `transition ${this.transitionCount}: sector ${this.sector} -> ${target} ` +
          `(${known ? 'known exit' : 'new sector'}, ${this.multiplayer.connected ? 'online' : 'offline'}) ` +
          `heading (${dir.map((v) => v.toFixed(2)).join(', ')}) ` +
          `center (${(this.sectorOrigins[target] ?? [0, 0, 0]).map((v) => v.toFixed(0)).join(', ')})`;
        this.beaconPos = null;
        this.entryDir = dir;
        // No teleport: the sector streams in at its real coordinates
        // and you fly the gap yourself.
        this.buildSector(target);
        const dest = this.sectorOrigins[target] ?? sectorOrigin(target);
        const entry: [number, number, number] = [
          this.player.position.x, this.player.position.y, this.player.position.z,
        ];
        if (this.multiplayer.connected) {
          this.multiplayer.sectorTransition(target, dir, dest, entry);
        }
        if (target > 0 && this.sectorCheckpoint) {
          this.spawnName = this.sectorCheckpoint.name;
          this.spawnPoint = {
            x: this.sectorCheckpoint.position[0],
            y: this.sectorCheckpoint.position[1],
            z: this.sectorCheckpoint.position[2],
          };
          this.gameHud.setSpawn(this.sectorCheckpoint.name);
        }
      }
    }
    this.gameHud.setPrompt(
      this.nearCheckpoint && !this.heldSalvage && !this.heldDrone
        ? this.nearCheckpoint.name === this.spawnName
          ? `✓ Spawn checkpoint: ${this.nearCheckpoint.name} (active — you respawn here)`
          : `F — set spawn to ${this.nearCheckpoint.name} checkpoint`
        : this.heldDrone
        ? `Dragging ${this.heldDrone.name} — they're vulnerable, release to let go`
        : this.heldSalvage
          ? `Dragging ${this.heldSalvage.name} — tow it into the green DEPOSIT ring in the cargo bay, release to drop`
          : this.nearestDrone
            ? `Hold click — grab ${this.nearestDrone.name}`
            : nearest
              ? `Hold click — drag ${nearest.name}`
              : null,
    );

    const selfState = this.latestPlayers.find((p) => p.id === this.multiplayer.localId);
    const amHeld = (selfState?.heldBy ?? null) !== null;
    if (!amHeld) this.grabbedByName = null;
    const banner = document.querySelector('#stunned-banner');
    if (banner) {
      const stunned = performance.now() < this.stunnedUntil;
      banner.textContent = amHeld
        ? this.config.heldControl >= 0.5
          ? `🪝 RIDING — grabbed by ${this.grabbedByName ?? 'someone'}`
          : `🪝 VULNERABLE — grabbed by ${this.grabbedByName ?? 'someone'}`
        : '💫 STUNNED';
      banner.classList.toggle('hidden', !stunned && !amHeld);
    }
    const lookBackDown = locked && this.input.isActionDown('lookBack');
    if (lookBackDown && !this.lookBackWasDown) {
      // Flip around: rotate the drone 180° about its head axis. View,
      // thrust, and mouse all continue from the new facing.
      applyLocalRotation(this.player, { x: 0, y: 1, z: 0 }, Math.PI);
    }
    this.lookBackWasDown = lookBackDown;
    const lookingBack = false;
    syncCameraToPlayer(
      this.camera,
      this.player,
      this.config.fieldOfView + this.fovKick + this.warpFov,
      lookingBack,
    );
    if (this.cameraKick.x !== 0 || this.cameraKick.y !== 0 || this.cameraKick.z !== 0) {
      const basis = orientationBasis(this.player.orientation);
      this.camera.position.x +=
        basis.right.x * this.cameraKick.x + basis.head.x * this.cameraKick.y + basis.forward.x * -this.cameraKick.z;
      this.camera.position.y +=
        basis.right.y * this.cameraKick.x + basis.head.y * this.cameraKick.y + basis.forward.y * -this.cameraKick.z;
      this.camera.position.z +=
        basis.right.z * this.cameraKick.x + basis.head.z * this.cameraKick.y + basis.forward.z * -this.cameraKick.z;
    }
    if (this.dead && this.wreck) {
      const t = performance.now() / 1000;
      const center = new THREE.Vector3(
        this.player.position.x, this.player.position.y, this.player.position.z,
      );
      this.wreck.position.copy(center);
      this.wreck.rotation.set(t * 0.7, t * 0.45, t * 0.3);
      const dir = new THREE.Vector3(
        Math.cos(this.deadPitch) * Math.cos(this.deadYaw),
        Math.sin(this.deadPitch),
        Math.cos(this.deadPitch) * Math.sin(this.deadYaw),
      );
      // Clamp orbit distance so the camera never enters a wall.
      let dist = 4.5;
      for (const collider of this.colliders) {
        let hit = Infinity;
        if (collider.kind === 'aabb') {
          let tMin = 0;
          let tMax = dist;
          let ok = true;
          const origin = [center.x, center.y, center.z];
          const direction = [dir.x, dir.y, dir.z];
          const mins = [collider.min.x, collider.min.y, collider.min.z];
          const maxs = [collider.max.x, collider.max.y, collider.max.z];
          for (let axis = 0; axis < 3; axis++) {
            const o = origin[axis] ?? 0;
            const dd = direction[axis] ?? 0;
            if (Math.abs(dd) < 1e-8) {
              if (o < (mins[axis] ?? 0) || o > (maxs[axis] ?? 0)) { ok = false; break; }
            } else {
              let t1 = ((mins[axis] ?? 0) - o) / dd;
              let t2 = ((maxs[axis] ?? 0) - o) / dd;
              if (t1 > t2) [t1, t2] = [t2, t1];
              tMin = Math.max(tMin, t1);
              tMax = Math.min(tMax, t2);
              if (tMin > tMax) { ok = false; break; }
            }
          }
          if (ok && tMin > 0) hit = tMin;
        } else {
          const oc = center.clone().sub(
            new THREE.Vector3(collider.center.x, collider.center.y, collider.center.z),
          );
          const b = oc.dot(dir);
          const c = oc.lengthSq() - collider.radius * collider.radius;
          const disc = b * b - c;
          if (disc >= 0) {
            const tHit = -b - Math.sqrt(disc);
            if (tHit > 0) hit = tHit;
          }
        }
        if (hit < dist) dist = Math.max(0.7, hit - 0.35);
      }
      this.camera.position.copy(center).addScaledVector(dir, dist);
      this.camera.lookAt(center);
    }
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    this.renderer.render(this.scene, this.camera);

    // Rear PiP removed for now (perf): single render pass.
    const pip = document.querySelector<HTMLElement>('#rear-pip');
    if (pip && !pip.classList.contains('hidden')) pip.classList.add('hidden');
    this.hud.update(this.player, this.config, this.camera.aspect);
    {
      const finished = this.timeTrial.update(
        new THREE.Vector3(this.player.position.x, this.player.position.y, this.player.position.z),
        performance.now(),
      );
      if (this.timeTrial.nextIndex !== this.lastTrialIndex) {
        const volume = this.config.soundMuted ? 0 : this.config.soundVolume;
        if (finished !== null) this.checkpointSound.finish(volume);
        else if (this.lastTrialIndex === -1 && this.timeTrial.running)
          this.checkpointSound.start(volume);
        else if (this.timeTrial.running)
          this.checkpointSound.checkpoint(this.timeTrial.nextIndex, volume);
        this.lastTrialIndex = this.timeTrial.nextIndex;
      }
      if (finished !== null) {
        this.multiplayer.sendTrialFinish(finished);
        this.gameHud.addChat('⏱', 0xffd54f, `Time trial finished: ${finished.toFixed(1)}s`, true);
      }
      this.gameHud.setTrial(this.timeTrial.hudText(performance.now()));
    }
    this.hud.updateTrackers(
      this.player,
      this.config,
      this.camera.aspect,
      [
        ...(this.timeTrial.running
          ? [
              {
                id: -2,
                name: `⏱ ${this.timeTrial.nextCheckpoint()?.name ?? 'orb'}`,
                color: 0x66ff88,
                position: {
                  x: this.timeTrial.nextCheckpoint()?.position[0] ?? 0,
                  y: this.timeTrial.nextCheckpoint()?.position[1] ?? 0,
                  z: this.timeTrial.nextCheckpoint()?.position[2] ?? 0,
                },
              },
            ]
          : []),
        ...(this.beaconPos
          ? [
              {
                id: -4,
                name: '✦',
                color: 0xffffff,
                position: { x: this.beaconPos.x, y: this.beaconPos.y, z: this.beaconPos.z },
              },
            ]
          : []),
        ...(this.heldSalvage
          ? [
              {
                id: -1,
                name: 'DEPOSIT',
                color: 0x66bb6a,
                position: {
                  x: worldData.depositZone.position[0] ?? 0,
                  y: worldData.depositZone.position[1] ?? 0,
                  z: worldData.depositZone.position[2] ?? 0,
                },
              },
            ]
          : []),
        ...[...this.remoteDrones.entries()].map(([id, drone]) => ({
        id,
        name: drone.heldBy !== null ? `🪝 ${drone.name}` : drone.stunned ? `💫 ${drone.name}` : drone.name,
        color: drone.color,
        position: {
          x: drone.model.position.x,
          y: drone.model.position.y,
          z: drone.model.position.z,
        },
        })),
      ],
    );

    if (now - this.lastReadoutTime > 100) {
      this.lastReadoutTime = now;
      this.debugPanel.updateReadouts(
        this.player,
        gravityStrengthAt(this.player.position, this.gravityNode()) *
          gravityPulseScale(Date.now() / 1000),
        this.fpsEma,
        this.worstFrameMs,
        `sector&nbsp;${this.sector} &nbsp;transitions ${this.transitionCount} &nbsp;buoy ${this.beaconPos ? 'active' : '—'} &nbsp;known exits ${(this.sectorExits[this.sector] ?? []).length}<br>` +
          `last&nbsp;&nbsp;${this.lastTransition}`,
      );
      this.worstFrameMs = 0;
    }
  };
}


/** Square loading dock in the cargo bay wall: tow salvage into the hole. */
function createDepositZone(): THREE.Group {
  const group = new THREE.Group();
  const [x = 0, y = 0, z = 0] = worldData.depositZone.position;
  group.position.set(x, y, z);
  const half = 2.6; // half-width of the square mouth
  const depth = 2.2;
  const frameMaterial = new THREE.MeshStandardMaterial({
    color: 0x37474f,
    roughness: 0.5,
    metalness: 0.6,
  });
  const glowMaterial = new THREE.MeshBasicMaterial({ color: 0x66bb6a });
  const darkMaterial = new THREE.MeshBasicMaterial({ color: 0x0a140c });
  // Recess: dark interior box (back + inner walls) below the mouth.
  const back = new THREE.Mesh(new THREE.BoxGeometry(half * 2, 0.2, half * 2), darkMaterial);
  back.position.y = -depth;
  group.add(back);
  for (const [px, pz, w, d] of [
    [0, -half, half * 2, 0.15],
    [0, half, half * 2, 0.15],
    [-half, 0, 0.15, half * 2],
    [half, 0, 0.15, half * 2],
  ] as const) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, depth, d), darkMaterial);
    wall.position.set(px, -depth / 2, pz);
    group.add(wall);
  }
  // Frame bars around the mouth + green glow strips on the inner edge.
  for (const [px, pz, w, d] of [
    [0, -half - 0.35, half * 2 + 1.4, 0.7],
    [0, half + 0.35, half * 2 + 1.4, 0.7],
    [-half - 0.35, 0, 0.7, half * 2],
    [half + 0.35, 0, 0.7, half * 2],
  ] as const) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d), frameMaterial);
    bar.position.set(px, 0.1, pz);
    group.add(bar);
  }
  for (const [px, pz, w, d] of [
    [0, -half + 0.06, half * 2, 0.12],
    [0, half - 0.06, half * 2, 0.12],
    [-half + 0.06, 0, 0.12, half * 2],
    [half - 0.06, 0, 0.12, half * 2],
  ] as const) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, d), glowMaterial);
    strip.position.set(px, 0.02, pz);
    group.add(strip);
  }
  const light = new THREE.PointLight(0x66bb6a, 26, 16);
  light.position.y = 1.2;
  group.add(light);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a5d6a7';
    ctx.fillText('SALVAGE DOCK', 256, 62);
  }
  const label = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true }),
  );
  label.scale.set(6, 1.1, 1);
  label.position.set(0, 1.6, -half - 1.2);
  group.add(label);
  return group;
}
