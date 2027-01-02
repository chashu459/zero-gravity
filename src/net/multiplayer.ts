/**
 * Multiplayer client: WebSocket connection to the salvage server.
 *
 * Model: each client simulates its own drone and sends state at ~20 Hz;
 * the server relays all player states, owns the salvage objects, and
 * relays chat. Remote drones are interpolated locally (see app.ts).
 * If the server is unreachable the game still runs single-player, with a
 * status note in the chat panel, and reconnects automatically.
 */

export interface RemotePlayerState {
  id: number;
  name: string;
  color: number;
  position: [number, number, number];
  velocity: [number, number, number];
  orientation: [number, number, number, number];
  stunned?: boolean;
  dead?: boolean;
  heldBy?: number | null;
}

export interface SalvageObjectState {
  id: string;
  name: string;
  position: [number, number, number];
  collected: boolean;
  collectedBy: string | null;
  heldBy: number | null;
}

export interface PaintMark {
  position: [number, number, number];
  normal: [number, number, number];
  color: number;
  scale: number;
  rotation: number;
  stretch?: number;
  tangent?: [number, number, number];
}

export interface MultiplayerCallbacks {
  onWelcome: (id: number, color: number) => void;
  onPlayers: (players: RemotePlayerState[]) => void;
  onPlayerLeft: (id: number) => void;
  onChat: (from: string, color: number, text: string, system: boolean) => void;
  onSalvage: (objects: SalvageObjectState[], collected: number, total: number) => void;
  onSalvageCollected: (name: string, byName: string, collected: number, total: number) => void;
  onStatus: (connected: boolean) => void;
  onCollision: (surface: string, impactSpeed: number) => void;
  onSalvageCollision: (material: string, surface: string, impactSpeed: number, position: number[]) => void;
  onStunned: (seconds: number) => void;
  onDestroyed: () => void;
  onCheckpointSet: (name: string) => void;
  onGrabDenied: (objectId: string) => void;
  onGrabbed: (byName: string) => void;
  onDropped: (kind: string, name: string) => void;
  onServerOutdated: () => void;
  onPaint: (mark: PaintMark) => void;
  onPaintMarks: (marks: PaintMark[]) => void;
}

export class MultiplayerClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  localId: number | null = null;

  constructor(
    private readonly playerName: string,
    private readonly callbacks: MultiplayerCallbacks,
  ) {}

  get connected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN && this.localId !== null;
  }

  connect(): void {
    // Split hosting (e.g. client on Vercel, server on Fly.io): set
    // VITE_MULTIPLAYER_URL=wss://your-server.example.com/ws at build time.
    // A ?server=wss://... query param overrides it for quick tests.
    const override = new URLSearchParams(window.location.search).get('server');
    const configured = import.meta.env['VITE_MULTIPLAYER_URL'] as string | undefined;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = override ?? configured ?? `${protocol}//${window.location.host}/ws`;
    try {
      this.socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket.addEventListener('open', () => {
      this.callbacks.onStatus(true);
      this.send({ type: 'hello', name: this.playerName });
    });
    this.socket.addEventListener('message', (event) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      switch (message['type']) {
        case 'welcome': {
          const features = message['features'] as string[] | undefined;
          if (!features?.includes('authoritative')) {
            this.callbacks.onServerOutdated();
          }
          this.localId = message['id'] as number;
          this.callbacks.onWelcome(this.localId, message['color'] as number);
          this.callbacks.onPlayers(message['players'] as RemotePlayerState[]);
          this.callbacks.onSalvage(
            message['salvage'] as SalvageObjectState[],
            message['collected'] as number,
            message['total'] as number,
          );
          this.callbacks.onPaintMarks((message['paintMarks'] as PaintMark[] | undefined) ?? []);
          break;
        }
        case 'paint':
          this.callbacks.onPaint(message['mark'] as PaintMark);
          break;
        case 'playerJoined':
          this.callbacks.onPlayers([message['player'] as RemotePlayerState]);
          break;
        case 'playerLeft':
          this.callbacks.onPlayerLeft(message['id'] as number);
          break;
        case 'players':
          this.callbacks.onPlayers(message['players'] as RemotePlayerState[]);
          break;
        case 'chat':
          this.callbacks.onChat(
            message['from'] as string,
            message['color'] as number,
            message['text'] as string,
            Boolean(message['system']),
          );
          break;
        case 'salvage':
          this.callbacks.onSalvage(
            message['salvage'] as SalvageObjectState[],
            message['collected'] as number,
            message['total'] as number,
          );
          break;
        case 'grabDenied':
          this.callbacks.onGrabDenied(message['objectId'] as string);
          break;
        case 'dropped':
          this.callbacks.onDropped(String(message.kind ?? ''), String(message.name ?? ''));
          break;
        case 'grabbed':
          this.callbacks.onGrabbed(String(message.byName ?? 'someone'));
          break;
        case 'stunned':
          this.callbacks.onStunned(message['seconds'] as number);
          break;
        case 'checkpointSet':
          this.callbacks.onCheckpointSet(String(message.name ?? 'checkpoint'));
          break;
        case 'destroyed':
          this.callbacks.onDestroyed();
          break;
        case 'collision':
          this.callbacks.onCollision(
            message['surface'] as string,
            message['impactSpeed'] as number,
          );
          break;
        case 'salvageCollision':
          this.callbacks.onSalvageCollision(
            message['material'] as string,
            message['surface'] as string,
            message['impactSpeed'] as number,
            message['position'] as number[],
          );
          break;
        case 'salvageCollected':
          this.callbacks.onSalvageCollected(
            message['name'] as string,
            message['byName'] as string,
            message['collected'] as number,
            message['total'] as number,
          );
          break;
        default:
          break;
      }
    });
    this.socket.addEventListener('close', () => {
      this.localId = null;
      this.callbacks.onStatus(false);
      this.scheduleReconnect();
    });
    this.socket.addEventListener('error', () => {
      this.socket?.close();
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 3000);
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  sendInput(
    intent: { forward: number; right: number; head: number; braking: boolean },
    orientation: [number, number, number, number],
  ): void {
    this.send({ type: 'input', intent, orientation });
  }

  sendConfig(config: unknown): void {
    this.send({ type: 'config', config });
  }

  sectorTransition(target: number, dir: [number, number, number], origin: [number, number, number], entry: [number, number, number]): void {
    this.send({ type: 'sectorTransition', target, dir, origin, entry });
  }

  setSpawn(id: string): void {
    this.send({ type: 'setSpawn', id });
  }

  resetPlayer(): void {
    this.send({ type: 'resetPlayer' });
  }

  sendChat(text: string): void {
    this.send({ type: 'chat', text });
  }

  sendTrialFinish(seconds: number): void {
    this.send({ type: 'trialFinish', seconds });
  }

  sendPaint(mark: PaintMark): void {
    this.send({ type: 'paint', mark });
  }

  grabStart(objectId: string): void {
    this.send({ type: 'grabStart', objectId });
  }

  release(objectId: string): void {
    this.send({ type: 'release', objectId });
  }

  grabDrone(playerId: number): void {
    this.send({ type: 'grabDrone', playerId });
  }

  releaseDrone(): void {
    this.send({ type: 'releaseDrone' });
  }

  resetSalvage(): void {
    this.send({ type: 'resetSalvage' });
  }

  rename(name: string): void {
    this.send({ type: 'rename', name });
  }
}
