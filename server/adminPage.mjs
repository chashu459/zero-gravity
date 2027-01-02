/**
 * Admin portal page, served by the multiplayer server at /admin.
 * Plain HTML/JS, no build step. Talks to /admin/api/* with the admin
 * token (kept in localStorage on the admin's machine only).
 */

export const ADMIN_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Zero-Gravity Salvage — Admin</title>
<style>
  body { font-family: system-ui, sans-serif; background: #0a0f16; color: #e8eef4;
         margin: 0; padding: 24px; max-width: 1100px; margin-inline: auto; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: #93a3b5; font-size: 13px; margin-bottom: 20px; }
  section { background: #111927; border: 1px solid #22314a; border-radius: 12px;
            padding: 16px; margin-bottom: 16px; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .08em;
       color: #93a3b5; margin: 0 0 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  td, th { text-align: left; padding: 5px 8px; border-bottom: 1px solid #1c2940; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%;
         margin-right: 7px; }
  button { background: #1c2c47; color: #e8eef4; border: 1px solid #2e4468;
           border-radius: 7px; padding: 6px 14px; cursor: pointer; font-size: 13px; }
  button:hover { background: #25395c; }
  button.danger { border-color: #7a3535; }
  input { background: #0d1521; color: #e8eef4; border: 1px solid #2e4468;
          border-radius: 7px; padding: 7px 10px; font-size: 14px; }
  #chat-log { font-size: 13px; line-height: 1.55; max-height: 240px; overflow-y: auto; }
  .system { color: #93a3b5; font-style: italic; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  #status-line { font-size: 14px; }
  #error { color: #f0a35e; min-height: 18px; font-size: 13px; }
  .mono { font-family: ui-monospace, monospace; font-size: 12.5px; color: #b9c7d8; }
</style>
</head>
<body>
<h1>Zero-Gravity Salvage — Admin</h1>
<div class="sub">Multiplayer server management. Token stays in this browser.</div>
<div id="error"></div>

<section id="auth-section">
  <h2>Admin token</h2>
  <div class="row">
    <input id="token" type="password" placeholder="ADMIN_TOKEN" size="36" />
    <button id="save-token">Connect</button>
  </div>
</section>

<section>
  <h2>Server</h2>
  <div id="status-line">Not connected.</div>
  <div class="row" style="margin-top:12px">
    <button id="reset-salvage">Reset salvage</button>
    <input id="broadcast-text" placeholder="Broadcast message…" size="34" />
    <button id="broadcast">Broadcast</button>
  </div>
</section>

<section>
  <h2>Ship map — live</h2>
  <div id="map-wrap" style="height:520px;border-radius:8px;overflow:hidden;background:#05070c;position:relative">
    <div id="map-hint" style="position:absolute;left:10px;bottom:8px;color:#93a3b5;font-size:12px;z-index:2">
      drag orbit · scroll zoom · right-drag pan · blips = players</div>
  </div>
</section>

<section>
  <h2>Players</h2>
  <table><thead><tr><th>Drone</th><th>Position</th><th>Speed</th><th></th></tr></thead>
  <tbody id="players"><tr><td colspan="4">—</td></tr></tbody></table>
</section>

<section>
  <h2>Salvage</h2>
  <div id="salvage">—</div>
</section>

<section>
  <h2>Recent chat</h2>
  <div id="chat-log">—</div>
</section>

<script>
const $ = (id) => document.getElementById(id);
let token = localStorage.getItem('zg-admin-token') ?? '';
$('token').value = token;

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-admin-token': token },
  });
  if (!res.ok) throw new Error(res.status + ' ' + (await res.text()));
  return res.json();
}

const fmtPos = (p) => p.map((v) => v.toFixed(1)).join(', ');
const speed = (v) => Math.hypot(...v).toFixed(1);
const esc = (s) => s.replaceAll('&','&amp;').replaceAll('<','&lt;');

async function refresh() {
  if (!token) return;
  try {
    const s = await api('/admin/api/status');
    $('error').textContent = '';
    $('status-line').textContent =
      'Uptime ' + Math.floor(s.uptimeSeconds / 60) + 'm ' + (s.uptimeSeconds % 60) + 's · ' +
      s.players.length + ' online · salvage ' + s.collected + '/' + s.total;
    $('players').innerHTML = s.players.length
      ? s.players.map((p) =>
          '<tr><td><span class="dot" style="background:#' +
          p.color.toString(16).padStart(6, '0') + '"></span>' + esc(p.name) +
          '</td><td class="mono">' + fmtPos(p.position) + '</td><td>' +
          speed(p.velocity) + ' m/s</td>' +
          '<td><button class="danger" data-kick="' + p.id + '">Kick</button></td></tr>'
        ).join('')
      : '<tr><td colspan="4">Nobody online</td></tr>';
    $('salvage').innerHTML = s.salvage.map((item) =>
      (item.collected ? '✅ ' : '⬜ ') + esc(item.name) +
      (item.collectedBy ? ' <span class="mono">by ' + esc(item.collectedBy) + '</span>' : '')
    ).join('<br>');
    $('chat-log').innerHTML = s.chatLog.map((entry) =>
      entry.system
        ? '<div class="system">' + esc(entry.text) + '</div>'
        : '<div><strong>' + esc(entry.from) + '</strong> ' + esc(entry.text) + '</div>'
    ).join('') || '—';
    document.querySelectorAll('[data-kick]').forEach((button) => {
      button.addEventListener('click', async () => {
        await api('/admin/api/kick', { method: 'POST', body: JSON.stringify({ id: Number(button.dataset.kick) }) });
        refresh();
      });
    });
  } catch (error) {
    $('error').textContent = 'Admin API error: ' + error.message;
  }
}

$('save-token').addEventListener('click', () => {
  token = $('token').value.trim();
  localStorage.setItem('zg-admin-token', token);
  refresh();
});
$('reset-salvage').addEventListener('click', async () => {
  await api('/admin/api/reset-salvage', { method: 'POST', body: '{}' });
  refresh();
});
$('broadcast').addEventListener('click', async () => {
  const text = $('broadcast-text').value.trim();
  if (!text) return;
  await api('/admin/api/broadcast', { method: 'POST', body: JSON.stringify({ text }) });
  $('broadcast-text').value = '';
  refresh();
});

window.__zgApi = api;
window.__zgToken = () => token;
refresh();
setInterval(refresh, 2000);
</script>

<script type="importmap">
{"imports":{"three":"https://unpkg.com/three@0.160.0/build/three.module.js"}}
</script>
<script type="module">
import * as THREE from 'three';
const wrap = document.getElementById('map-wrap');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
wrap.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070c);
const camera = new THREE.PerspectiveCamera(55, 2, 0.1, 600);
// Simple orbit control.
let theta = 0.7, phi = 1.05, radius = 150;
const target = new THREE.Vector3(0, 0, 10);
function placeCamera() {
  camera.position.set(
    target.x + radius * Math.sin(phi) * Math.sin(theta),
    target.y + radius * Math.cos(phi),
    target.z + radius * Math.sin(phi) * Math.cos(theta),
  );
  camera.lookAt(target);
}
let dragging = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = { x: e.clientX, y: e.clientY, button: e.button };
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
  dragging.x = e.clientX; dragging.y = e.clientY;
  if (dragging.button === 2) {
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
    target.addScaledVector(right, -dx * radius / 600).addScaledVector(up, dy * radius / 600);
  } else {
    theta -= dx * 0.006;
    phi = Math.max(0.08, Math.min(Math.PI - 0.08, phi - dy * 0.006));
  }
});
renderer.domElement.addEventListener('pointerup', () => { dragging = null; });
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('wheel', (e) => {
  e.preventDefault();
  radius = Math.max(12, Math.min(320, radius * (e.deltaY > 0 ? 1.12 : 0.89)));
}, { passive: false });

const surfaceColors = { panel: 0x3d5a78, bouncy: 0xff8a3d, padded: 0x2ec4b6, boost: 0x38b6ff, hazard: 0xe53935, dark: 0x222226 };
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const materials = {};
for (const [name, color] of Object.entries(surfaceColors)) {
  materials[name] = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: name === 'panel' ? 0.16 : 0.55, depthWrite: false,
  });
}
let mapLoaded = false;
async function loadMap() {
  if (mapLoaded || !window.__zgToken()) return;
  try {
    const map = await window.__zgApi('/admin/api/map');
    for (const c of map.colliders) {
      if (c.kind === 'aabb') {
        const mesh = new THREE.Mesh(unitBox, materials[c.surface] ?? materials.panel);
        mesh.position.set((c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2);
        mesh.scale.set(c.max.x - c.min.x, c.max.y - c.min.y, c.max.z - c.min.z);
        scene.add(mesh);
      } else {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(c.radius, 14, 10),
          materials[c.surface] ?? materials.panel,
        );
        mesh.position.set(c.center.x, c.center.y, c.center.z);
        scene.add(mesh);
      }
    }
    const gravity = new THREE.Mesh(
      new THREE.SphereGeometry(1.4, 18, 12),
      new THREE.MeshBasicMaterial({ color: 0xffc266 }),
    );
    gravity.position.set(...map.gravity.position);
    scene.add(gravity);
    const dock = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 1.2, 5.2),
      new THREE.MeshBasicMaterial({ color: 0x66bb6a, transparent: true, opacity: 0.8 }),
    );
    dock.position.set(...map.deposit.position);
    scene.add(dock);
    mapLoaded = true;
  } catch (e) { /* retry next poll */ }
}

// Live markers.
const blipGroup = new THREE.Group();
scene.add(blipGroup);
const salvageGroup = new THREE.Group();
scene.add(salvageGroup);
function nameSprite(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#' + color.toString(16).padStart(6, '0');
  ctx.fillText(text, 128, 42);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false }));
  sprite.scale.set(9, 2.25, 1);
  return sprite;
}
const blips = new Map();
async function pollLive() {
  if (!window.__zgToken()) return;
  try {
    const s = await window.__zgApi('/admin/api/status');
    const seen = new Set();
    for (const p of s.players) {
      seen.add(p.id);
      let blip = blips.get(p.id);
      if (!blip) {
        const group = new THREE.Group();
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.9, 16, 12),
          new THREE.MeshBasicMaterial({ color: p.color, depthTest: false }),
        );
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.15, 1.45, 40),
          new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false }),
        );
        const label = nameSprite(p.name, p.color);
        label.position.y = 2.6;
        group.add(core, ring, label);
        blipGroup.add(group);
        blip = { group, ring, core };
        blips.set(p.id, blip);
      }
      blip.group.position.set(...p.position);
    }
    for (const [id, blip] of blips) {
      if (!seen.has(id)) { blipGroup.remove(blip.group); blips.delete(id); }
    }
    salvageGroup.clear();
    for (const item of s.salvage) {
      if (item.collected) continue;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 10, 8),
        new THREE.MeshBasicMaterial({ color: item.heldBy != null ? 0xffffff : 0xffd54f, depthTest: false }),
      );
      dot.position.set(...item.position);
      salvageGroup.add(dot);
    }
  } catch (e) { /* ignore */ }
}
loadMap();
pollLive();
setInterval(loadMap, 3000);
setInterval(pollLive, 500);

function resize() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
function animate(now) {
  requestAnimationFrame(animate);
  const t = now / 1000;
  for (const blip of blips.values()) {
    const pulse = (t % 1.1) / 1.1;
    blip.ring.scale.setScalar(1 + pulse * 2.6);
    blip.ring.material.opacity = 0.9 * (1 - pulse);
    blip.ring.lookAt(camera.position.clone().sub(blip.group.position).add(blip.ring.position));
    blip.core.scale.setScalar(1 + 0.25 * Math.sin(t * 5.7));
  }
  placeCamera();
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
</script>
</body>
</html>`;
