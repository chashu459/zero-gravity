/**
 * Multiplayer server for the zero-gravity salvage prototype.
 *
 * Authoritative model: the server is the source of truth and simulates
 * everything — player movement (thrust/brake/gravity/wall surfaces),
 * drone-vs-drone momentum, salvage drift and dragging, deposits.
 * Clients send only input intent + look orientation (and their tuning
 * config) and render the state the server broadcasts at 30 Hz. A paused
 * or hidden client therefore can't freeze its drone for everyone else:
 * its intent expires and the drone keeps drifting here.
 *
 * The simulation code is the client's own TypeScript physics/world
 * modules, compiled to server-dist/ (`npm run build:server`), so server
 * and client can never disagree about the ship or the rules.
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
import { timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';

const require = createRequire(import.meta.url);
const { buildColliders } = require('../server-dist/world/shipEnvironment.js');
const { stepMovement, NEUTRAL_INTENT } = require('../server-dist/physics/movement.js');
const { collideWithDrones } = require('../server-dist/physics/droneCollision.js');
const { gravityPulseScale } = require('../server-dist/physics/gravity.js');
const { resolveCollisions, DEFAULT_COLLISION_OPTIONS } = require('../server-dist/physics/colliders.js');
const { playerBasis, createPlayerState } = require('../server-dist/player/playerState.js');
const { DEFAULT_MOVEMENT_CONFIG } = require('../server-dist/config/movementConfig.js');

const COLLIDERS = buildColliders();
const { generateSector, sectorOrigin } = require('../server-dist/world/sectorGen.js');
const sectorColliderCache = new Map();
const sectorOrigins = new Map([[0, [0, 0, 0]]]);
function collidersForSector(index) {
  if (!index) return COLLIDERS;
  if (!sectorColliderCache.has(index)) {
    const data = generateSector(index, sectorOrigins.get(index));
    const extra = [];
    for (const box of data.boxes) {
      extra.push({
        kind: 'aabb',
        min: { x: box.center[0] - box.size[0] / 2, y: box.center[1] - box.size[1] / 2, z: box.center[2] - box.size[2] / 2 },
        max: { x: box.center[0] + box.size[0] / 2, y: box.center[1] + box.size[1] / 2, z: box.center[2] + box.size[2] / 2 },
        surface: 'panel',
      });
    }
    for (const sphere of data.spheres) {
      extra.push({
        kind: 'sphere',
        center: { x: sphere.center[0], y: sphere.center[1], z: sphere.center[2] },
        radius: sphere.radius,
        surface: sphere.bouncy ? 'bouncy' : 'panel',
      });
    }
    sectorColliderCache.set(index, [...COLLIDERS, ...extra]);
  }
  return sectorColliderCache.get(index);
}
const SALVAGE_RADIUS = 0.4;
/** Salvage collides with the same ship geometry as drones. */
const MATERIAL_RESTITUTION = { metal: 0.45, glass: 0.55, rubber: 0.78, foam: 0.08 };
function collideSalvage(item, dt, bounceScale = 1) {
  const restitution = Math.min(
    0.95,
    (MATERIAL_RESTITUTION[item.material] ?? 0.45) * bounceScale,
  );
  const result = resolveCollisions(
    { x: item.position[0], y: item.position[1], z: item.position[2] },
    { x: item.velocity[0], y: item.velocity[1], z: item.velocity[2] },
    SALVAGE_RADIUS,
    COLLIDERS,
    {
      ...DEFAULT_COLLISION_OPTIONS,
      dt,
      panelRestitution: restitution,
      bounceRestitution: Math.max(restitution, DEFAULT_COLLISION_OPTIONS.bounceRestitution * bounceScale),
    },
  );
  item.position = [result.position.x, result.position.y, result.position.z];
  item.velocity = [result.velocity.x, result.velocity.y, result.velocity.z];
  // Collision sound for nearby players, throttled per item.
  if (result.event && result.event.impactSpeed > 0.8) {
    const now = Date.now();
    if (now - (item.lastCollisionSoundAt ?? 0) > 150) {
      item.lastCollisionSoundAt = now;
      broadcast({
        type: 'salvageCollision',
        material: item.material ?? 'metal',
        surface: result.event.surface,
        impactSpeed: result.event.impactSpeed,
        position: item.position,
      });
    }
  }
}
const TICK_DT = 1 / 60;
import { ADMIN_PAGE } from './adminPage.mjs';
import worldData from '../src/world/worldData.json' with { type: 'json' };

const PORT = Number(process.env.PORT ?? 8787);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? '';
const startedAt = Date.now();
const chatLog = []; // ring buffer for the admin portal
function logChat(from, text, system = false) {
  chatLog.push({ from, text, system, at: new Date().toISOString() });
  if (chatLog.length > 100) chatLog.shift();
}
const DIST_DIR = fileURLToPath(new URL('../dist', import.meta.url));
const GRAB_RANGE = 5.5;
const TOW_BREAK_RANGE = 9; // held item/drone drops past this distance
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
    heldBy: null,
    mass: item.mass ?? 1,
    material: item.material ?? 'metal',
    lastTouchedBy: null,
  }));
}
let salvage = freshSalvage();
const collectedCount = () => salvage.filter((item) => item.collected).length;

const GRAVITY = worldData.gravityNode;
const GRAVITY_NODES = worldData.gravityNodes ?? [];
const SPAWN_CHECKPOINTS = worldData.spawnCheckpoints ?? [];
const DEPOSIT = worldData.depositZone;

function collectSalvage(item, byName) {
  item.collected = true;
  item.collectedBy = byName;
  item.heldBy = null;
  logChat('Ship', `${byName} deposited ${item.name}`, true);
  console.log(`[server] ${byName} deposited ${item.name} (${collectedCount()}/${salvage.length})`);
  broadcast({
    type: 'salvageCollected',
    objectId: item.id,
    name: item.name,
    byName,
    collected: collectedCount(),
    total: salvage.length,
    paintMarks: paintMarks.slice(-600),
  });
  broadcast({ type: 'salvage', salvage: publicSalvage(), collected: collectedCount(), total: salvage.length });
}

function checkDeposit(item, byName) {
  if (item.collected) return false;
  const dist = Math.hypot(
    item.position[0] - DEPOSIT.position[0],
    item.position[1] - DEPOSIT.position[1],
    item.position[2] - DEPOSIT.position[2],
  );
  if (dist > DEPOSIT.radius) return false;
  collectSalvage(item, byName ?? item.lastTouchedBy ?? 'Ship');
  return true;
}
function stepSalvage(dt) {
  for (const item of salvage) {
    if (item.collected || item.heldBy !== null) continue;
    if (checkDeposit(item)) continue; // thrown into the deposit ring
    const [x, y, z] = item.position;
    const nodes = [
      { position: GRAVITY.position, strength: GRAVITY.strength * gravityPulseScale(Date.now() / 1000), radius: GRAVITY.radius },
      ...GRAVITY_NODES,
    ];
    for (const node of nodes) {
      const [gx, gy, gz] = node.position;
      const dx = gx - x;
      const dy = gy - y;
      const dz = gz - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < node.radius && dist > 1e-6) {
        const raw = node.strength / (dist * dist + 4);
        const accel = Math.sign(raw) * Math.min(Math.abs(raw), 14);
        item.velocity[0] += (dx / dist) * accel * dt;
        item.velocity[1] += (dy / dist) * accel * dt;
        item.velocity[2] += (dz / dist) * accel * dt;
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      item.position[axis] += item.velocity[axis] * dt;
    }
    collideSalvage(item, dt);
  }
}

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
const publicSalvage = (items = salvage) =>
  items.map((item) => ({
    id: item.id,
    name: item.name,
    position: item.position.map(round2),
    collected: item.collected,
    ...(item.collectedBy ? { collectedBy: item.collectedBy } : {}),
    heldBy: item.heldBy,
  }));

// ---------------------------------------------------------------- players
let nextId = 1;
const players = new Map();
const paintMarks = [];
const trialBests = new Map(); // spray-paint splats, capped
const MAX_PAINT_MARKS = 2000; // id -> {id,name,color,position,velocity,orientation,ws}

const publicPlayer = (player) => ({
  id: player.id,
  name: player.name,
  color: player.color,
  position: [
    round2(player.state.position.x),
    round2(player.state.position.y),
    round2(player.state.position.z),
  ],
  velocity: [
    round2(player.state.velocity.x),
    round2(player.state.velocity.y),
    round2(player.state.velocity.z),
  ],
  ...(Date.now() < player.stunnedUntil ? { stunned: true } : {}),
  ...(player.dead ? { dead: true } : {}),
  heldBy: player.heldBy ?? null,
  orientation: [
    round3(player.state.orientation.x),
    round3(player.state.orientation.y),
    round3(player.state.orientation.z),
    round3(player.state.orientation.w),
  ],
});

const clamp = (value, min, max, fallback) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

/** Client tuning config, clamped to sane ranges (server stays in charge). */
function sanitizeConfig(raw) {
  const d = DEFAULT_MOVEMENT_CONFIG;
  if (!raw || typeof raw !== 'object') return { ...d };
  return {
    ...d,
    forwardAcceleration: clamp(raw.forwardAcceleration, 0.1, 12, d.forwardAcceleration),
    lateralAcceleration: clamp(raw.lateralAcceleration, 0.1, 8, d.lateralAcceleration),
    maxSpeed: clamp(raw.maxSpeed, 1, 60, d.maxSpeed),
    maxSpeedUncapped: raw.maxSpeedUncapped === true,
    brakeStrength: clamp(raw.brakeStrength, 0.5, 60, d.brakeStrength),
    rollSpeed: clamp(raw.rollSpeed, 0.1, 6, d.rollSpeed),
    bounceRestitution: clamp(raw.bounceRestitution, 0, 1.5, d.bounceRestitution),
    panelRestitution: clamp(raw.panelRestitution, 0, 1.5, d.panelRestitution),
    boostSpeed: clamp(raw.boostSpeed, 0, 30, d.boostSpeed),
    gravityStrength: clamp(raw.gravityStrength, 0, 400, d.gravityStrength),
    gravityRadius: clamp(raw.gravityRadius, 0, 40, d.gravityRadius),
    droneRestitution: clamp(raw.droneRestitution, 0, 1.5, d.droneRestitution),
    stunThreshold: clamp(raw.stunThreshold, 0.5, 10, d.stunThreshold),
    salvageMassScale: clamp(raw.salvageMassScale, 0.2, 3, d.salvageMassScale),
    salvageBounceScale: clamp(raw.salvageBounceScale, 0, 2, d.salvageBounceScale),
    forwardImpulse: clamp(raw.forwardImpulse, 0, 1.2, d.forwardImpulse),
    lateralImpulse: clamp(raw.lateralImpulse, 0, 0.6, d.lateralImpulse),
    stunDurationScale: clamp(raw.stunDurationScale, 0, 1, d.stunDurationScale),
    heldControl: clamp(raw.heldControl, 0, 1, d.heldControl),
  };
}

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

function isAdminAuthorized(req) {
  if (!ADMIN_TOKEN) return false;
  const provided = req.headers['x-admin-token'];
  if (typeof provided !== 'string') return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handleAdminApi(req, res, urlPath) {
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (!ADMIN_TOKEN) return json(503, { error: 'ADMIN_TOKEN not set' });
  if (!isAdminAuthorized(req)) return json(401, { error: 'bad admin token' });

  let body = {};
  if (req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    } catch {
      return json(400, { error: 'invalid JSON' });
    }
  }

  switch (urlPath) {
    case '/admin/api/status':
      return json(200, {
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        players: [...players.values()].map(publicPlayer),
        salvage: publicSalvage(),
        collected: collectedCount(),
        total: salvage.length,
        chatLog,
      });
    case '/admin/api/map':
      return json(200, {
        colliders: COLLIDERS,
        gravity: GRAVITY,
        deposit: DEPOSIT,
      });
    case '/admin/api/reset-salvage': {
      salvage = freshSalvage();
      broadcast({ type: 'salvage', salvage: publicSalvage(), collected: 0, total: salvage.length });
      broadcast({ type: 'chat', from: 'Ship', color: 0x9aa3ad, text: 'Salvage objective reset by admin', system: true });
      logChat('Ship', 'Salvage objective reset by admin', true);
      return json(200, { ok: true });
    }
    case '/admin/api/kick': {
      const target = players.get(body.id);
      if (!target) return json(404, { error: 'no such player' });
      logChat('Ship', `${target.name} kicked by admin`, true);
      target.ws.close(4001, 'kicked by admin');
      return json(200, { ok: true });
    }
    case '/admin/api/broadcast': {
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 300) : '';
      if (!text) return json(400, { error: 'empty text' });
      broadcast({ type: 'chat', from: 'Admin', color: 0xffd54f, text });
      logChat('Admin', text);
      return json(200, { ok: true });
    }
    default:
      return json(404, { error: 'unknown admin endpoint' });
  }
}

const httpServer = createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (urlPath === '/admin') {
    if (!ADMIN_TOKEN) {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('Admin portal disabled: set the ADMIN_TOKEN environment variable.');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(ADMIN_PAGE);
    return;
  }
  if (urlPath.startsWith('/admin/api/')) {
    await handleAdminApi(req, res, urlPath);
    return;
  }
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

const wss = new WebSocketServer({ server: httpServer, path: '/ws', perMessageDeflate: true });

wss.on('connection', (ws) => {
  const id = nextId++;
  const player = {
    id,
    name: `Drone-${id}`,
    color: PLAYER_COLORS[(id - 1) % PLAYER_COLORS.length],
    // Shared constructor so new PlayerState fields can never be missing
    // server-side (that crashed the sim twice: gravityVelocity-era and
    // prevThrust). Only the spawn position is staggered per player.
    state: {
      ...createPlayerState(),
      position: { x: ((id % 5) - 2) * 2.5, y: ((id % 3) - 1) * 2, z: 0 },
    },
    intent: { ...NEUTRAL_INTENT },
    stunnedUntil: 0,
    dead: false,
    respawn: null,
    spawnPoint: null,
    spawnName: null,
    heldBy: null,
    holdingDrone: null,
    config: { ...DEFAULT_MOVEMENT_CONFIG },
    lastInputAt: Date.now(),
    ws,
  };
  players.set(id, player);

  send(player, {
    type: 'welcome',
    features: ['authoritative', 'drag-salvage', 'admin'],
    id,
    color: player.color,
    players: [...players.values()].map(publicPlayer),
    salvage: publicSalvage(),
    collected: collectedCount(),
    total: salvage.length,
    paintMarks: paintMarks.slice(-600),
  });
  broadcast({ type: 'playerJoined', player: publicPlayer(player) }, id);
  broadcast({
    type: 'chat',
    from: 'Ship',
    color: 0x9aa3ad,
    text: `${player.name} connected`,
    system: true,
  });
  logChat('Ship', `${player.name} connected`, true);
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
      case 'input': {
        const intent = message.intent ?? {};
        const axis = (v) => clamp(Math.round(Number(v) || 0), -1, 1, 0);
        player.intent = {
          forward: axis(intent.forward),
          right: axis(intent.right),
          head: axis(intent.head),
          roll: 0, // look orientation (incl. roll) is client-owned
          braking: intent.braking === true,
        };
        if (Array.isArray(message.orientation) && message.orientation.length === 4) {
          const [x, y, z, w] = message.orientation.map((v) => Number(v) || 0);
          const len = Math.hypot(x, y, z, w) || 1;
          player.state.orientation = { x: x / len, y: y / len, z: z / len, w: w / len };
        }
        player.lastInputAt = Date.now();
        break;
      }
      case 'config': {
        player.config = sanitizeConfig(message.config);
        break;
      }
      case 'sectorTransition': {
        const pos = player.state.position;
        const current = player.sector ?? 0;
        const origin = sectorOrigins.get(current) ?? sectorOrigin(current);
        const dist = Math.hypot(pos.x - origin[0], pos.y - origin[1], pos.z - origin[2]);
        const target = Math.max(0, Math.min(999, Math.floor(message.target ?? current + 1)));
        const dir = Array.isArray(message.dir) ? message.dir : [1, 0, 0];
        const len = Math.hypot(dir[0] ?? 1, dir[1] ?? 0, dir[2] ?? 0) || 1;
        const d = [(dir[0] ?? 1) / len, (dir[1] ?? 0) / len, (dir[2] ?? 0) / len];
        if (dist > 400 && !player.dead && target !== current) {
          if (Array.isArray(message.origin)) {
            sectorOrigins.set(target, message.origin);
            sectorColliderCache.delete(target);
          }
          const dest = sectorOrigins.get(target) ?? sectorOrigin(target);
          // Appear in the distance, flying in — not on top of it.
          const entry = Array.isArray(message.entry) ? message.entry : null;
          player.state.position = entry
            ? { x: entry[0], y: entry[1], z: entry[2] }
            : {
                x: dest[0] - d[0] * 190,
                y: dest[1] - d[1] * 190,
                z: dest[2] - d[2] * 190,
              };
          const speed = Math.max(4, Math.hypot(
            player.state.velocity.x, player.state.velocity.y, player.state.velocity.z,
          ));
          player.state.velocity = { x: d[0] * speed, y: d[1] * speed, z: d[2] * speed };
          player.state.gravityVelocity = { x: 0, y: 0, z: 0 };
          player.sector = target;
          player.entryDir = d;
          if (target > 0) {
            const checkpoint = generateSector(target, dest).checkpoint;
            player.spawnPoint = { x: checkpoint[0], y: checkpoint[1], z: checkpoint[2] };
            player.spawnName = `Sector ${target}`;
          }
        }
        break;
      }
      case 'setSpawn': {
        const checkpoint = SPAWN_CHECKPOINTS.find((c) => c.id === message.id);
        if (checkpoint && !player.dead) {
          const [cx, cy, cz] = checkpoint.position;
          const pos = player.state.position;
          if (Math.hypot(pos.x - cx, pos.y - cy, pos.z - cz) < 4) {
            player.spawnPoint = { x: cx, y: cy, z: cz };
            player.spawnName = checkpoint.name;
            send(player, { type: 'checkpointSet', name: checkpoint.name });
          }
        }
        break;
      }
      case 'resetPlayer': {
        player.state.position = player.spawnPoint
          ? { ...player.spawnPoint }
          : player.dead && player.respawn
            ? { ...player.respawn }
            : { x: ((id % 5) - 2) * 2.5, y: ((id % 3) - 1) * 2, z: 0 };
        player.dead = false;
        player.respawn = null;
        player.state.velocity = { x: 0, y: 0, z: 0 };
        player.state.gravityVelocity = { x: 0, y: 0, z: 0 };
        player.stunnedUntil = 0;
        break;
      }
      case 'chat': {
        const text = typeof message.text === 'string' ? message.text.trim().slice(0, 300) : '';
        if (text) {
          broadcast({ type: 'chat', from: player.name, color: player.color, text });
          logChat(player.name, text);
        }
        break;
      }
      case 'trialFinish': {
        const seconds = Number(message.seconds);
        if (Number.isFinite(seconds) && seconds > 5 && seconds < 3600) {
          const best = trialBests.get(player.name);
          const isBest = best === undefined || seconds < best;
          if (isBest) trialBests.set(player.name, seconds);
          broadcast({
            type: 'chat', name: '⏱', color: 0xffd54f,
            text: `${player.name} finished the time trial in ${seconds.toFixed(1)}s${isBest ? ' — session best!' : ''}`,
          });
        }
        break;
      }
      case 'paint': {
        const mark = message.mark;
        if (
          mark &&
          Array.isArray(mark.position) && mark.position.length === 3 &&
          Array.isArray(mark.normal) && mark.normal.length === 3 &&
          mark.position.every((v) => Number.isFinite(v) && Math.abs(v) < 500)
        ) {
          const clean = {
            position: mark.position.map(Number),
            normal: mark.normal.map(Number),
            color: Number.isInteger(mark.color) && mark.color >= 0 && mark.color <= 0xffffff ? mark.color : player.color,
            scale: Math.min(2, Math.max(0.2, Number(mark.scale) || 1)),
            rotation: Number(mark.rotation) || 0,
            stretch: Math.min(3.5, Math.max(1, Number(mark.stretch) || 1)),
            tangent: Array.isArray(mark.tangent) && mark.tangent.length === 3
              ? mark.tangent.map(Number)
              : [1, 0, 0],
          };
          paintMarks.push(clean);
          if (paintMarks.length > MAX_PAINT_MARKS) paintMarks.shift();
          broadcast({ type: 'paint', mark: clean }, id);
        }
        break;
      }
      case 'grabStart': {
        const item = salvage.find((entry) => entry.id === message.objectId);
        if (!item || item.collected || item.heldBy !== null) {
          send(player, { type: 'grabDenied', objectId: message.objectId });
          break;
        }
        if (salvage.some((entry) => entry.heldBy === id) || player.holdingDrone !== null || player.heldBy !== null) {
          send(player, { type: 'grabDenied', objectId: message.objectId });
          break;
        }
        const dist = Math.hypot(
          item.position[0] - player.state.position.x,
          item.position[1] - player.state.position.y,
          item.position[2] - player.state.position.z,
        );
        if (dist > GRAB_RANGE) {
          send(player, { type: 'grabDenied', objectId: message.objectId });
          break;
        }
        item.heldBy = id;
        item.lastTouchedBy = player.name;
        broadcast({ type: 'salvage', salvage: publicSalvage(), collected: collectedCount(), total: salvage.length });
        break;
      }
      case 'release': {
        const item = salvage.find((entry) => entry.id === message.objectId);
        if (!item || item.heldBy !== id) break;
        item.heldBy = null;
        // Item keeps the velocity the server tracked while towing.
        if (!checkDeposit(item, player.name)) {
          broadcast({ type: 'salvage', salvage: publicSalvage(), collected: collectedCount(), total: salvage.length });
        }
        break;
      }
      case 'grabDrone': {
        const victim = players.get(message.playerId);
        const deny = () => send(player, { type: 'grabDenied', objectId: `drone:${message.playerId}` });
        if (!victim || victim.id === id || victim.heldBy !== null) { deny(); break; }
        if (player.holdingDrone !== null || salvage.some((e) => e.heldBy === id)) { deny(); break; }
        if (player.heldBy !== null || Date.now() < player.stunnedUntil) { deny(); break; }
        const dist = Math.hypot(
          victim.state.position.x - player.state.position.x,
          victim.state.position.y - player.state.position.y,
          victim.state.position.z - player.state.position.z,
        );
        if (dist > GRAB_RANGE) { deny(); break; }
        // Vulnerable: victim drops everything held (salvage and any drone
        // they were dragging — no chains), loses thrust/brake while held.
        for (const item of salvage) if (item.heldBy === victim.id) item.heldBy = null;
        const chained = players.get(victim.holdingDrone);
        if (chained && chained.heldBy === victim.id) chained.heldBy = null;
        victim.holdingDrone = null;
        victim.heldBy = id;
        player.holdingDrone = victim.id;
        send(victim, { type: 'grabbed', byName: player.name });
        broadcast({ type: 'chat', from: 'Ship', color: 0xf0a35e, text: `${player.name} grabbed ${victim.name}!`, system: true });
        break;
      }
      case 'releaseDrone': {
        const victim = players.get(player.holdingDrone);
        if (victim && victim.heldBy === id) victim.heldBy = null;
        player.holdingDrone = null;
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
    const heldVictim = players.get(player.holdingDrone);
    if (heldVictim && heldVictim.heldBy === id) heldVictim.heldBy = null;
    const holder = players.get(player.heldBy);
    if (holder && holder.holdingDrone === id) holder.holdingDrone = null;
    for (const item of salvage) {
      if (item.heldBy === id) {
        item.heldBy = null;
        item.velocity = [0, 0, 0];
      }
    }
    players.delete(id);
    broadcast({ type: 'playerLeft', id });
    broadcast({
      type: 'chat',
      from: 'Ship',
      color: 0x9aa3ad,
      text: `${player.name} disconnected`,
      system: true,
    });
    logChat('Ship', `${player.name} disconnected`, true);
    console.log(`[server] ${player.name} left (${players.size} online)`);
  });
});

// ------------------------------------------------------------------ tick
// Authoritative simulation at 60 Hz; state broadcast at 30 Hz.
let tickCount = 0;
// Drone <-> salvage collision: sphere-sphere momentum exchange using the
// item's mass (drone mass = 1) and material restitution. The holder is
// exempt for their own towed item (the spring owns that relationship);
// anyone else can knock a held item around.
function collideDronesWithSalvage() {
  for (const player of players.values()) {
    for (const item of salvage) {
      if (item.collected || item.heldBy === player.id) continue;
      const p = player.state.position;
      const dx = item.position[0] - p.x;
      const dy = item.position[1] - p.y;
      const dz = item.position[2] - p.z;
      const minDist = player.config.playerRadius + SALVAGE_RADIUS;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= minDist || dist < 1e-6) continue;
      const nx = dx / dist, ny = dy / dist, nz = dz / dist;
      const pv = player.state.velocity;
      const rvx = item.velocity[0] - pv.x;
      const rvy = item.velocity[1] - pv.y;
      const rvz = item.velocity[2] - pv.z;
      const vn = rvx * nx + rvy * ny + rvz * nz;
      // Separate positionally, split by inverse mass.
      const itemMass = Math.max(0.1, item.mass ?? 1);
      const overlap = minDist - dist;
      const playerShare = itemMass / (1 + itemMass);
      p.x -= nx * overlap * playerShare;
      p.y -= ny * overlap * playerShare;
      p.z -= nz * overlap * playerShare;
      item.position[0] += nx * overlap * (1 - playerShare);
      item.position[1] += ny * overlap * (1 - playerShare);
      item.position[2] += nz * overlap * (1 - playerShare);
      if (vn >= 0) continue; // already separating
      const restitution = MATERIAL_RESTITUTION[item.material] ?? 0.45;
      const impulse = (-(1 + restitution) * vn) / (1 + 1 / itemMass);
      pv.x -= impulse * nx;
      pv.y -= impulse * ny;
      pv.z -= impulse * nz;
      item.velocity[0] += (impulse / itemMass) * nx;
      item.velocity[1] += (impulse / itemMass) * ny;
      item.velocity[2] += (impulse / itemMass) * nz;
      if (-vn > 0.8) {
        send(player, { type: 'collision', surface: 'bouncy', impactSpeed: -vn });
        broadcast({
          type: 'salvageCollision',
          material: item.material ?? 'metal',
          surface: 'panel',
          impactSpeed: -vn,
          position: item.position,
        });
      }
    }
  }
}

// Salvage <-> salvage: equal treatment, masses decide who moves.
function collideSalvagePairs() {
  for (let i = 0; i < salvage.length; i++) {
    for (let j = i + 1; j < salvage.length; j++) {
      const a = salvage[i], b = salvage[j];
      if (a.collected || b.collected) continue;
      const dx = b.position[0] - a.position[0];
      const dy = b.position[1] - a.position[1];
      const dz = b.position[2] - a.position[2];
      const minDist = SALVAGE_RADIUS * 2;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= minDist || dist < 1e-6) continue;
      const nx = dx / dist, ny = dy / dist, nz = dz / dist;
      const ma = Math.max(0.1, a.mass ?? 1), mb = Math.max(0.1, b.mass ?? 1);
      const overlap = minDist - dist;
      const aShare = mb / (ma + mb);
      a.position[0] -= nx * overlap * aShare;
      a.position[1] -= ny * overlap * aShare;
      a.position[2] -= nz * overlap * aShare;
      b.position[0] += nx * overlap * (1 - aShare);
      b.position[1] += ny * overlap * (1 - aShare);
      b.position[2] += nz * overlap * (1 - aShare);
      const vn =
        (b.velocity[0] - a.velocity[0]) * nx +
        (b.velocity[1] - a.velocity[1]) * ny +
        (b.velocity[2] - a.velocity[2]) * nz;
      if (vn >= 0) continue;
      const restitution =
        ((MATERIAL_RESTITUTION[a.material] ?? 0.45) +
          (MATERIAL_RESTITUTION[b.material] ?? 0.45)) / 2;
      const impulse = (-(1 + restitution) * vn) / (1 / ma + 1 / mb);
      a.velocity[0] -= (impulse / ma) * nx;
      a.velocity[1] -= (impulse / ma) * ny;
      a.velocity[2] -= (impulse / ma) * nz;
      b.velocity[0] += (impulse / mb) * nx;
      b.velocity[1] += (impulse / mb) * ny;
      b.velocity[2] += (impulse / mb) * nz;
    }
  }
}

setInterval(() => {
  tickCount++;
  const now = Date.now();

  for (const player of players.values()) {
    // Intent expires: a paused/hidden client stops thrusting, but its
    // drone keeps drifting under server physics.
    let intent =
      now - player.lastInputAt > 600 || now < player.stunnedUntil || player.dead
        ? NEUTRAL_INTENT
        : player.intent;
    if (player.heldBy !== null && intent !== NEUTRAL_INTENT) {
      // Grabbed: thrust scaled by the victim's heldControl (0 = vulnerable,
      // 1 = full ride-along). Brake only comes back with most control.
      const c = player.config.heldControl ?? 0;
      intent = {
        forward: intent.forward * c,
        right: intent.right * c,
        head: intent.head * c,
        roll: intent.roll,
        braking: c >= 0.5 && intent.braking,
      };
    }
    const gravityNode = {
      position: {
        x: GRAVITY.position[0],
        y: GRAVITY.position[1],
        z: GRAVITY.position[2],
      },
      strength: player.config.gravityStrength * gravityPulseScale(Date.now() / 1000),
      radius: player.config.gravityRadius,
    };
    const hallNodes = GRAVITY_NODES.map((node) => ({
      position: { x: node.position[0], y: node.position[1], z: node.position[2] },
      strength: node.strength,
      radius: node.radius,
    }));
    if (player.dead) {
      const damp = Math.exp(-2.5 * TICK_DT);
      player.state.velocity.x *= damp;
      player.state.velocity.y *= damp;
      player.state.velocity.z *= damp;
      if (Math.hypot(player.state.velocity.x, player.state.velocity.y, player.state.velocity.z) < 0.08) {
        player.state.velocity = { x: 0, y: 0, z: 0 };
      }
    }
    const event = stepMovement(
      player.state,
      intent,
      player.config,
      collidersForSector(player.sector ?? 0),
      TICK_DT,
      [gravityNode, ...hallNodes],
      1,
    );
    if (event) {
      if (!player.dead) send(player, { type: 'collision', surface: event.surface, impactSpeed: event.impactSpeed });
      if (event.surface === 'hazard' && !player.dead) {
        player.dead = true;
        const pos = player.state.position;
        // Died in the hazard course (south of Dark Bay): respawn at its entrance.
        player.respawn = pos.z > 62 ? { x: 8.4, y: -4.9, z: 63 } : null;
        player.state.velocity = {
          x: player.state.velocity.x * 0.3,
          y: player.state.velocity.y * 0.3,
          z: player.state.velocity.z * 0.3,
        };
        send(player, { type: 'destroyed' });
        broadcast({ type: 'chat', name: '💥', color: 0xe53935, text: `${player.name}'s drone was destroyed` });
      }
    }
  }

  // Drone-vs-drone momentum, resolved once per pair on the server.
  const list = [...players.values()];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (a.holdingDrone === b.id || b.holdingDrone === a.id) continue;
      if (a.dead || b.dead) continue;
      const result = collideWithDrones(
        a.state.position,
        a.state.velocity,
        a.config.playerRadius,
        [{ id: b.id, position: b.state.position, velocity: b.state.velocity, radius: b.config.playerRadius }],
        (a.config.droneRestitution + b.config.droneRestitution) / 2,
      );
      a.state.position = result.position;
      a.state.velocity = result.velocity;
      for (const impulse of result.impulses) {
        b.state.velocity = {
          x: b.state.velocity.x + impulse.deltaVelocity.x,
          y: b.state.velocity.y + impulse.deltaVelocity.y,
          z: b.state.velocity.z + impulse.deltaVelocity.z,
        };
      }
      if (result.event) {
        // Hard knock stuns the victim: no thrust/brake, drops salvage.
        // Victim is the one who was moving slower into the hit (rammed),
        // or both on a true head-on.
        const approach = result.event.impactSpeed;
        const threshold = Math.min(a.config.stunThreshold, b.config.stunThreshold);
        if (approach >= threshold) {
          const aSpeed = Math.hypot(a.state.velocity.x, a.state.velocity.y, a.state.velocity.z);
          const bSpeed = Math.hypot(b.state.velocity.x, b.state.velocity.y, b.state.velocity.z);
          const victims =
            Math.abs(aSpeed - bSpeed) < 1 ? [a, b] : [aSpeed < bSpeed ? a : b];
          for (const victim of victims) {
            const duration =
              0.6 + (approach - threshold) * victim.config.stunDurationScale;
            victim.stunnedUntil = Math.max(
              victim.stunnedUntil,
              Date.now() + Math.min(2.5, duration) * 1000,
            );
            for (const item of salvage) {
              if (item.heldBy === victim.id) item.heldBy = null;
            }
            const dropped = players.get(victim.holdingDrone);
            if (dropped && dropped.heldBy === victim.id) dropped.heldBy = null;
            victim.holdingDrone = null;
            send(victim, { type: 'stunned', seconds: Math.min(2.5, duration) });
          }
        }
        for (const player of [a, b]) {
          send(player, {
            type: 'collision',
            surface: 'bouncy',
            impactSpeed: result.event.impactSpeed,
          });
        }
      }
    }
  }

  // Held salvage tows 2.6 m in front of its holder, server-side.
  for (const item of salvage) {
    if (item.collected || item.heldBy === null) continue;
    const holder = players.get(item.heldBy);
    if (!holder) {
      item.heldBy = null;
      continue;
    }
    const towDist = Math.hypot(
      item.position[0] - holder.state.position.x,
      item.position[1] - holder.state.position.y,
      item.position[2] - holder.state.position.z,
    );
    if (towDist > TOW_BREAK_RANGE) {
      item.heldBy = null;
      send(holder, { type: 'dropped', kind: 'salvage', name: item.name });
      broadcast({ type: 'salvage', salvage: publicSalvage(), collected: collectedCount(), total: salvage.length });
      continue;
    }
    const basis = playerBasis(holder.state);
    const target = [
      holder.state.position.x + basis.forward.x * 2.6,
      holder.state.position.y + basis.forward.y * 2.6,
      holder.state.position.z + basis.forward.z * 2.6,
    ];
    // Spring-damper tow: item lags and swings behind your aim instead of
    // being rigidly glued 2.6 m ahead. Underdamped on purpose.
    const mass = Math.max(0.1, (item.mass ?? 1) * (holder.config.salvageMassScale ?? 1));
    const SPRING_K = 16 / mass;
    const DAMPING = 5.5 / Math.sqrt(mass);
    for (let axis = 0; axis < 3; axis++) {
      const accel =
        SPRING_K * (target[axis] - item.position[axis]) - DAMPING * item.velocity[axis];
      item.velocity[axis] += accel * TICK_DT;
    }
    const speed = Math.hypot(...item.velocity);
    if (speed > 18) item.velocity = item.velocity.map((v) => (v / speed) * 18);
    // Substep so a fast tow can't tunnel through a thin wall panel.
    const subSteps = Math.max(1, Math.ceil((speed * TICK_DT) / 0.07));
    for (let i = 0; i < subSteps; i++) {
      item.position = item.position.map(
        (v, axis) => v + (item.velocity[axis] * TICK_DT) / subSteps,
      );
      collideSalvage(item, TICK_DT / subSteps, holder.config.salvageBounceScale ?? 1);
    }
    checkDeposit(item, holder.name);
  }

  // Held drones tow 2.6 m in front of their holder, spring-damper like
  // salvage. Victim intent is neutralised above (vulnerable).
  for (const holder of players.values()) {
    if (holder.holdingDrone === null) continue;
    const victim = players.get(holder.holdingDrone);
    if (!victim || victim.heldBy !== holder.id) { holder.holdingDrone = null; continue; }
    const droneDist = Math.hypot(
      victim.state.position.x - holder.state.position.x,
      victim.state.position.y - holder.state.position.y,
      victim.state.position.z - holder.state.position.z,
    );
    if (droneDist > TOW_BREAK_RANGE) {
      victim.heldBy = null;
      holder.holdingDrone = null;
      send(holder, { type: 'dropped', kind: 'drone', name: victim.name });
      send(victim, { type: 'dropped', kind: 'escaped', name: holder.name });
      continue;
    }
    const basis = playerBasis(holder.state);
    const target = {
      x: holder.state.position.x + basis.forward.x * 2.6,
      y: holder.state.position.y + basis.forward.y * 2.6,
      z: holder.state.position.z + basis.forward.z * 2.6,
    };
    const SPRING_K = 14;
    const DAMPING = 5;
    for (const axis of ['x', 'y', 'z']) {
      const accel = SPRING_K * (target[axis] - victim.state.position[axis]) - DAMPING * victim.state.velocity[axis];
      victim.state.velocity[axis] += accel * TICK_DT;
    }
    const speed = Math.hypot(victim.state.velocity.x, victim.state.velocity.y, victim.state.velocity.z);
    if (speed > 18) {
      victim.state.velocity.x *= 18 / speed;
      victim.state.velocity.y *= 18 / speed;
      victim.state.velocity.z *= 18 / speed;
    }
  }

  collideDronesWithSalvage();
  collideSalvagePairs();
  stepSalvage(TICK_DT);

  // Bandwidth: players at 20 Hz, salvage at 5 Hz (grab/collect events
  // broadcast immediately). Full state at 30 Hz was ~370 MB/hr/player.
  if (players.size > 0 && tickCount % 3 === 0) {
    broadcast({ type: 'players', players: [...players.values()].map(publicPlayer) });
  }
  if (players.size > 0 && tickCount % 6 === 0) {
    // Delta: only salvage that moved / changed state since last send.
    const changed = salvage.filter((item) => {
      const last = item.lastSent;
      const moved =
        !last ||
        Math.hypot(
          item.position[0] - last[0],
          item.position[1] - last[1],
          item.position[2] - last[2],
        ) > 0.03 ||
        item.collected !== item.lastCollected ||
        item.heldBy !== item.lastHeldBy;
      if (moved) {
        item.lastSent = [...item.position];
        item.lastCollected = item.collected;
        item.lastHeldBy = item.heldBy;
      }
      return moved;
    });
    if (changed.length > 0) {
      broadcast({
        type: 'salvage',
        salvage: publicSalvage(changed),
        collected: collectedCount(),
        total: salvage.length,
      });
    }
  }
}, 1000 / 60);

httpServer.listen(PORT, () => {
  console.log(`[server] zero-gravity salvage server on http://localhost:${PORT} (ws path /ws)`);
});
