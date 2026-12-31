/**
 * Multiplayer server for the zero-gravity salvage prototype.
 *
 * Simple model, chosen for reliability over scalability:
 *  - Clients simulate their own drone (position/orientation) and send state
 *    at ~20 Hz; the server relays everyone's state to everyone.
 *  - The server owns shared world state: the salvage objects (simulated
 *    here: drift + gravity-node pull + bounce inside their home room) and
 *    the collected count. Grabs are validated against the player's last
 *    known position.
 *  - Chat is relayed verbatim with the sender's name/colour.
 *
 * Also serves the built client from ../dist when present, so
 * `npm run build && npm run server` is a complete deployment. In dev,
 * Vite proxies /ws here (see vite.config.ts).
 *
 * Run: npm run server   (PORT env var, default 8787)
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import worldData from '../src/world/worldData.json' with { type: 'json' };

const PORT = Number(process.env.PORT ?? 8787);
const DIST_DIR = fileURLToPath(new URL('../dist', import.meta.url));
const GRAB_RANGE = 3.5;
const PLAYER_COLORS = [
  0xffa726, 0x26c6da, 0xab7df8, 0x66d17a,
  0xf06292, 0x5c8dff, 0xffd54f, 0x4db6ac,
];

// ---------------------------------------------------------------- salvage
function freshSalvage() {
  return worldData.salvage.map((item) => ({
    id: item.id,
    name: item.name,
    position: [...item.position],
    velocity: [...item.velocity],
    bounds: item.bounds,
    collected: false,
    collectedBy: null,
  }));
}
let salvage = freshSalvage();
const collectedCount = () => salvage.filter((item) => item.collected).length;

const GRAVITY = worldData.gravityNode;
function stepSalvage(dt) {
  for (const item of salvage) {
    if (item.collected) continue;
    const [x, y, z] = item.position;
    const [gx, gy, gz] = GRAVITY.position;
    const dx = gx - x;
    const dy = gy - y;
    const dz = gz - z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < GRAVITY.radius && dist > 1e-6) {
      const accel = Math.min(GRAVITY.strength / (dist * dist + 4), 14);
      item.velocity[0] += (dx / dist) * accel * dt;
      item.velocity[1] += (dy / dist) * accel * dt;
      item.velocity[2] += (dz / dist) * accel * dt;
    }
    for (let axis = 0; axis < 3; axis++) {
      item.position[axis] += item.velocity[axis] * dt;
      const [min, max] = [item.bounds[0][axis], item.bounds[1][axis]];
      if (item.position[axis] < min) {
        item.position[axis] = min;
        item.velocity[axis] = Math.abs(item.velocity[axis]) * 0.72;
      } else if (item.position[axis] > max) {
        item.position[axis] = max;
        item.velocity[axis] = -Math.abs(item.velocity[axis]) * 0.72;
      }
    }
    // Bounce off the gravity node core itself.
    if (dist < 1.45 && dist > 1e-6) {
      const nx = -dx / dist;
      const ny = -dy / dist;
      const nz = -dz / dist;
      const vn = item.velocity[0] * nx + item.velocity[1] * ny + item.velocity[2] * nz;
      if (vn < 0) {
        item.velocity[0] -= 1.72 * vn * nx;
        item.velocity[1] -= 1.72 * vn * ny;
        item.velocity[2] -= 1.72 * vn * nz;
      }
    }
  }
}

const publicSalvage = () =>
  salvage.map((item) => ({
    id: item.id,
    name: item.name,
    position: item.position,
    collected: item.collected,
    collectedBy: item.collectedBy,
  }));

// ---------------------------------------------------------------- players
let nextId = 1;
const lastBumpAt = new Map(); // pair key -> timestamp, bump dedupe
const players = new Map(); // id -> {id,name,color,position,velocity,orientation,ws}

const publicPlayer = (player) => ({
  id: player.id,
  name: player.name,
  color: player.color,
  position: player.position,
  velocity: player.velocity,
  orientation: player.orientation,
});

function broadcast(message, exceptId = null) {
  const text = JSON.stringify(message);
  for (const player of players.values()) {
    if (player.id !== exceptId && player.ws.readyState === 1) {
      player.ws.send(text);
    }
  }
}

function send(player, message) {
  if (player.ws.readyState === 1) player.ws.send(JSON.stringify(message));
}

// ------------------------------------------------------------------- http
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const httpServer = createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (urlPath === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`ok ${players.size} online`);
    return;
  }
  const relative = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  const filePath = normalize(join(DIST_DIR, relative));
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { 'content-type': MIME[extname(filePath)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end(
      '<h1>Zero-Gravity Salvage server</h1>' +
        `<p>Multiplayer server is running (${players.size} online). ` +
        'The game client is not built on this host — open the client ' +
        'deployment, or build it here with <code>npm run build</code>.</p>',
    );
  }
});

const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

wss.on('connection', (ws) => {
  const id = nextId++;
  const player = {
    id,
    name: `Drone-${id}`,
    color: PLAYER_COLORS[(id - 1) % PLAYER_COLORS.length],
    position: [0, 0, 0],
    velocity: [0, 0, 0],
    orientation: [0, 0, 0, 1],
    ws,
  };
  players.set(id, player);

  send(player, {
    type: 'welcome',
    id,
    color: player.color,
    players: [...players.values()].map(publicPlayer),
    salvage: publicSalvage(),
    collected: collectedCount(),
    total: salvage.length,
  });
  broadcast({ type: 'playerJoined', player: publicPlayer(player) }, id);
  broadcast({
    type: 'chat',
    from: 'Ship',
    color: 0x9aa3ad,
    text: `${player.name} connected`,
    system: true,
  });
  console.log(`[server] ${player.name} joined (${players.size} online)`);

  ws.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (message.type) {
      case 'hello':
      case 'rename': {
        if (typeof message.name === 'string' && message.name.trim()) {
          player.name = message.name.trim().slice(0, 24);
          broadcast({ type: 'playerJoined', player: publicPlayer(player) }, id);
          send(player, { type: 'renamed', name: player.name });
        }
        break;
      }
      case 'state': {
        if (Array.isArray(message.position)) player.position = message.position;
        if (Array.isArray(message.velocity)) player.velocity = message.velocity;
        if (Array.isArray(message.orientation)) player.orientation = message.orientation;
        break;
      }
      case 'chat': {
        const text = typeof message.text === 'string' ? message.text.trim().slice(0, 300) : '';
        if (text) {
          broadcast({ type: 'chat', from: player.name, color: player.color, text });
        }
        break;
      }
      case 'grab': {
        const item = salvage.find((entry) => entry.id === message.objectId);
        if (!item || item.collected) break;
        const dist = Math.hypot(
          item.position[0] - player.position[0],
          item.position[1] - player.position[1],
          item.position[2] - player.position[2],
        );
        if (dist > GRAB_RANGE) break;
        item.collected = true;
        item.collectedBy = player.name;
        console.log(`[server] ${player.name} retrieved ${item.name} (${collectedCount()}/${salvage.length})`);
        broadcast({
          type: 'salvageCollected',
          objectId: item.id,
          name: item.name,
          byName: player.name,
          collected: collectedCount(),
          total: salvage.length,
        });
        broadcast({ type: 'salvage', salvage: publicSalvage(), collected: collectedCount(), total: salvage.length });
        break;
      }
      case 'bump': {
        // Drone-vs-drone impulse relay. Both clients detect the same bump,
        // so dedupe per pair for 300 ms or the shove would double.
        const target = players.get(message.targetId);
        const delta = message.deltaVelocity;
        if (!target || target.id === id || !Array.isArray(delta)) break;
        const magnitude = Math.hypot(delta[0] ?? 0, delta[1] ?? 0, delta[2] ?? 0);
        if (!Number.isFinite(magnitude) || magnitude === 0 || magnitude > 20) break;
        const dist = Math.hypot(
          target.position[0] - player.position[0],
          target.position[1] - player.position[1],
          target.position[2] - player.position[2],
        );
        if (dist > 2.5) break; // not actually touching (generous for latency)
        const pairKey = [id, target.id].sort((a, b) => a - b).join(':');
        const now = Date.now();
        if (now - (lastBumpAt.get(pairKey) ?? 0) < 300) break;
        lastBumpAt.set(pairKey, now);
        send(target, {
          type: 'impulse',
          deltaVelocity: delta,
          fromName: player.name,
          approachSpeed: message.approachSpeed ?? magnitude,
        });
        break;
      }
      case 'resetSalvage': {
        salvage = freshSalvage();
        broadcast({ type: 'salvage', salvage: publicSalvage(), collected: 0, total: salvage.length });
        broadcast({
          type: 'chat',
          from: 'Ship',
          color: 0x9aa3ad,
          text: `${player.name} reset the salvage objective`,
          system: true,
        });
        break;
      }
      default:
        break;
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ type: 'playerLeft', id });
    broadcast({
      type: 'chat',
      from: 'Ship',
      color: 0x9aa3ad,
      text: `${player.name} disconnected`,
      system: true,
    });
    console.log(`[server] ${player.name} left (${players.size} online)`);
  });
});

// Relay player states at 20 Hz; simulate + relay salvage at 10 Hz.
setInterval(() => {
  if (players.size === 0) return;
  broadcast({ type: 'players', players: [...players.values()].map(publicPlayer) });
}, 50);

let lastSalvageTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.25, (now - lastSalvageTick) / 1000);
  lastSalvageTick = now;
  stepSalvage(dt);
  if (players.size > 0) {
    broadcast({
      type: 'salvage',
      salvage: publicSalvage(),
      collected: collectedCount(),
      total: salvage.length,
    });
  }
}, 100);

httpServer.listen(PORT, () => {
  console.log(`[server] zero-gravity salvage server on http://localhost:${PORT} (ws path /ws)`);
});
