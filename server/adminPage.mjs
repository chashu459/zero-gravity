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
         margin: 0; padding: 24px; max-width: 860px; margin-inline: auto; }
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

refresh();
setInterval(refresh, 2000);
</script>
</body>
</html>`;
