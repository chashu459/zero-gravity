# Zero-Gravity Salvage

A cooperative, first-person, zero-gravity exploration and salvage game
prototype. You are a small spherical drone sent into an abandoned
spacecraft to search for and retrieve objects — together with other
players, in a ship where **there is no up**: orientation is a quaternion
with no world-up reference anywhere in the system, rooms connect in every
direction, and directions are identified by colour and symbol, never by
floor/ceiling/up/down. Velocity and facing are fully independent — drift
one way while looking another; rotating never changes your velocity.

## Running it

Requires Node.js 20+.

**Play (single command, serves client + multiplayer):**

```bash
npm install
npm run play       # builds the client, starts the server on :8787
# open http://localhost:8787 — open it in several tabs/browsers for co-op
```

**Development (hot reload):**

```bash
npm run server     # multiplayer server on :8787 (terminal 1)
npm run dev        # Vite dev server (terminal 2), open the printed URL
```

Vite proxies the `/ws` WebSocket to the multiplayer server. If no server
is reachable the game still runs single-player and reconnects
automatically. Other players on your LAN can join via your machine's IP
(`npm run play`, then `http://<your-ip>:8787`).

**Split hosting (e.g. client on Vercel):** Vercel can't run the
multiplayer server (long-lived WebSocket process, in-memory state), so
host `server/server.mjs` somewhere persistent — Render (free tier
works; `render.yaml` blueprint included — dashboard → New → Blueprint →
this repo; note it sleeps after ~15 min idle and wakes on first
connection), Fly.io (`fly.toml` + `Dockerfile`, `fly deploy`), Railway,
or any VPS/home server with a public HTTPS endpoint. Then set the client's build env:

```
VITE_MULTIPLAYER_URL=wss://your-server.example.com/ws
```

(`wss://` is required — an HTTPS page can't open a plain `ws://`
socket.) For a quick test without rebuilding, append
`?server=wss://your-server.example.com/ws` to the page URL.

**Admin portal + alive check** live on the server host, whatever serves
the client: `GET /health` (alive check, players online), and `/admin`
(management portal: live players/positions, salvage progress, recent
chat, reset salvage, kick, broadcast). The portal is disabled until you
set an `ADMIN_TOKEN` environment variable on the server; the page asks
for it once and keeps it in your browser's localStorage.

Other scripts:

```bash
npm run build      # typecheck + production build into dist/
npm run typecheck  # tsc --noEmit (strict)
npm test           # vitest unit tests for the simulation core
```

Click the overlay to capture the mouse (pointer lock) and fly. `Esc`
releases the mouse (you keep drifting — the world doesn't pause).
`Enter` opens chat. Fly up to a glowing salvage object and press `F`
when prompted to retrieve it; progress is shared by everyone.

## The ship

One handcrafted, interconnected spacecraft: a central **cargo bay** with
corridors branching in all six directions to **engineering** (with the
artificial gravity node), **crew**, **observation**, **storage**, the
**spine** (debris-obstructed), and **docking**, plus further rooms beyond
several of those. 15 salvage objects drift throughout; one orbits the
gravity node. The node pulls drones and loose objects toward it,
stronger as you approach — thrust can resist or escape it. Everywhere
else is pure zero-G.

## Controls

Two presets ship as starting points; rebinding anything switches to
**Custom**. Default preset ("W forward"):

| Input | Action |
|---|---|
| Mouse | Look — yaw/pitch about your own head/right axes |
| `W`/`S` (or `↑`/`↓`) | Thrust forward / backward |
| `A`/`D` (or `←`/`→`) | Thrust left / right |
| `Space` / `Ctrl` | Thrust toward head / toward feet |
| `Q` / `E` | Roll left / right |
| `Shift` (hold) | Brake — kills velocity regardless of facing |
| `F` | Retrieve salvage (when prompted) |
| `Enter` | Chat |
| `R` | Reset to spawn |
| `` ` `` | Show/hide the tuning + controls panel |
| `Esc` | Release mouse |

The alternate "Shift forward" preset puts the main engine on `Shift`
(`C` backward, `WASD`/arrows as side thrusters, `Space` to stop).

**Controls are customizable:** open the panel (`` ` ``), press `Esc` to
release the mouse, pick a preset, or click either of an action's two key
slots and press a key (two keys can be bound per action). `Esc` cancels a
rebind, `Backspace` clears the slot. Binding a key that's already in use
steals it from its previous action, so a key never does two things.
Bindings persist in `localStorage`; the HUD/overlay control reference
always reflects the live bindings.

Thrust is **acceleration**, not a velocity set: releasing the keys leaves you
drifting at whatever velocity you built up. Braking removes speed along your
velocity vector and never reverses it. Diagonal thrust is normalised so it
isn't faster than single-axis thrust.

The HUD shows speed, the velocity vector (world XYZ and decomposed into
forward/right/head), a **prograde marker** (⊙, direction of travel) and a
**retrograde marker** (⊗, opposite — where to aim thrust to slow down by
hand). Markers clamp to the screen edge when the direction is off-screen or
behind you.

Binding defaults and the rebind/conflict logic live in
`src/input/bindings.ts` (physical key codes, so layout is position-based).

## Tuning movement

Press `` ` `` for the debug panel. It exposes, live:

- **Acceleration** (m/s²), **max speed** (m/s, plus a "no cap" toggle),
  **brake strength** (m/s²) — tuned independently
- **Mouse sensitivity** (rad/px), **roll speed** (rad/s)
- **Field of view**, **player radius**, **bouncy restitution**, **boost pad speed**, **collision sound volume** (+ mute)

It also displays position, velocity, the forward/head/right basis vectors,
and the orientation quaternion. Changes persist in `localStorage`;
"Reset defaults" restores the values in `src/config/movementConfig.ts`,
which is also where the defaults are defined for a fresh start.

Note: to drag sliders you must release the mouse with `Esc` (which pauses
the simulation); click to resume flying with the new values.

## The test environment

A 22 m cubical central chamber with one tunnel on **each** face, openings
offset from face centres so no arrival orientation feels canonical:

| Direction | Colour | Symbol | What's there |
|---|---|---|---|
| +X | amber | ▲ | Chamber, then a +Y branch |
| −X | cyan | ● | Junction chamber with three branches (−X, −Z, +Y) |
| +Y | violet | ◆ | Chamber, then a +Z branch |
| −Y | green | ■ | Chamber, then a −X branch |
| +Z | rose | ✚ | Long tunnel to a larger chamber, +X branch |
| −Z | blue | ⬢ | Narrow (3 m) long tunnel — precision threading |

A sign beside each opening names the direction you travel through it.
Tunnel walls are tinted by the direction each wall sits in, guide strips run
along all four walls, and accent rings mark distance. Obstacles (beams along
all three axes, spheres with great-circle rings, frame gates, floating
cubes) are placed to test braking, threading, and reorienting mid-drift.
Lighting is ambient + point lights at chamber centres — nothing shines from
"above", because there is no above. Dust motes in the central chamber make
slow drift perceptible.

### Surface types

Not every wall responds the same way. Each surface has an unmistakable
look (legend in the panel) and its own collision response + sound:

| Surface | Look | Response |
|---|---|---|
| Panel | direction-tinted grid | inelastic slide, no bounce |
| Bouncy pad | orange / magenta chevrons | reflects you (restitution tunable, default 0.72) |
| Padded mat | teal quilting | absorbs impact and most sliding speed |
| Boost pad | navy / cyan chevrons | launches you away at boost speed (default 9 m/s) |

Bouncy/padded/boost pads are mounted on the central chamber walls; the
+X branch's far room is a bounce room, the −Y chamber is padded, the +Z
chamber's far wall has a boost pad that fires you back toward the tunnel,
and the narrow −Z tunnel's ring frames are bouncy. Some floating spheres
are bouncy or padded too.

Collision sound is synthesized (no audio assets): each material has its
own timbre — metallic thunk, rubber spring, foam thud, launch whoosh —
and impact speed drives volume, brightness, and pitch. Volume/mute are in
the panel.

Rooms, tunnels, openings, and obstacles are reusable components
(`src/world/components.ts`); the ship layout in `src/world/shipEnvironment.ts` is
just composition. Every solid visual registers a matching collider, so what
you see is what you bump into.

## Architecture

```
src/
  core/        vec3 + quaternion math (no Three.js, no DOM)
  config/      movement parameters, defaults, localStorage persistence
  player/      player state (position/velocity/orientation), mouse look
  physics/     movement, collision surfaces, gravity fields (no Three.js)
  input/       key bindings/presets + keyboard/pointer-lock manager
  camera/      projects player state into the Three.js camera; HUD markers
  world/       materials, components, ship layout, drone + salvage models,
               worldData.json (salvage spawns + gravity node, shared with server)
  net/         multiplayer WebSocket client
  audio/       synthesized collision sound
  ui/          HUD, game HUD (chat/players/objective), debug panel, styles
  app.ts       orchestration: fixed-timestep loop wiring it all together
  main.ts      entry point
server/
  server.mjs   multiplayer server (players, chat, salvage sim) + static host
tests/         unit tests: movement, quaternion, bindings, surfaces, gravity
```

**Networking model.** The server is authoritative — the source of
truth. It simulates every drone (thrust, brake, gravity, wall surfaces,
drone momentum), salvage, and deposits at 60 Hz, using the same
TypeScript physics/world modules as the client (compiled to
`server-dist/` via `npm run build:server`). Clients send only input
intent + look orientation + tuning config, and render the state the
server broadcasts at 30 Hz. A paused/hidden client's intent expires
server-side and its drone keeps drifting. If no server is reachable,
the client falls back to local simulation until one is.
Drones collide with each other with real momentum transfer, resolved
on the server: the rammed drone counts as half mass, so you plough
through and they launch — drone bowling works. Bumps play the bouncy
collision sound on both sides. A hard knock (approach ≥ 2.5 m/s)
**stuns** the victim: thrust and brake die for ~0.6–2.5 s (scaled by
impact), towed salvage drops, and their tracker shows 💫. Braking
cancels only your own momentum — gravity-imparted velocity is tracked
separately and brake cannot touch it, so in the gravity well you keep
falling and escape takes thrust.

**Friend trackers:** every other drone gets a HUD marker (name,
distance, drone colour) that clamps to the screen edge with an arrow
when they're off-screen or behind you. Toggle in the tuning panel.

**Salvage is physical:** hold mouse click near an item to grab and tow
it (it rides in front of your drone, following your aim), release to
drop or throw it, and bank it by towing/throwing it into the green
SALVAGE DEPOSIT ring in the cargo bay. While dragging, a DEPOSIT
tracker marker points you home. Chat is relayed
with name/colour. No prediction/rollback — at LAN/localhost latency,
interpolation is smooth; this is a prototype model, not a scalable one.

Key separations:

- **Simulation vs rendering.** `core/`, `player/`, and `physics/` have no
  Three.js or DOM dependency and are unit-tested directly. The camera is a
  pure projection of player state (position + quaternion copied verbatim).
- **Input vs physics.** Input produces a `MovementIntent` in player-local
  terms; physics consumes it. Neither knows about the other's internals.
- **Fixed timestep.** Simulation steps at 120 Hz from an accumulator,
  decoupled from render rate. Mouse look is applied once per rendered frame
  (direct orientation control); roll/thrust/brake/collision happen inside
  the fixed step.
- **No global state.** `App` owns the config, player, input, and UI objects
  and passes them explicitly.

## Coordinate system and rotation conventions

- World space is right-handed; `+X/+Y/+Z` are arbitrary orthogonal axes used
  to build the environment. None of them is up, and the simulation never
  treats one specially.
- Player-local axes follow the Three.js camera convention: `+X` right,
  `+Y` toward the top of the head, `−Z` looking direction.
- Orientation is stored **only** as a unit quaternion `q` mapping local
  directions to world directions (`worldDir = q · localDir`). There is no
  Euler yaw/pitch/roll state.
- Yaw = rotation about local `+Y` (head axis), pitch = about local `+X`
  (right axis), roll = about local `+Z` (backward axis; `Q` rolls left).
  Local rotations compose as `q' = q · r`. Because every rotation is about
  the player's *current* axes, there is no gimbal lock and no upright pose
  to snap back to — a 180° roll just stays rolled.
- Thrust directions are the player's current basis vectors; braking acts on
  the velocity vector itself.
- Collision treats the player as a sphere (default radius 0.35 m) against
  axis-aligned boxes and spheres: push out of penetration, remove the
  into-surface velocity component, keep the tangential component (slide,
  no bounce, no friction).

## Known limitations

- **Ctrl shortcuts:** `Ctrl+W` and friends are browser shortcuts that can't
  be intercepted, so `C` is bound as an alternative backward-thrust key
  (and everything is rebindable if Ctrl annoys you). Holding Ctrl alone
  works fine.
- **Pointer lock re-entry:** browsers throttle re-locking immediately after
  `Esc`; if a click doesn't capture, click again.
- **No touch/gamepad controls** yet — mouse + keyboard only.
- **Collision is sphere-vs-AABB/sphere only.** Rotated geometry would need
  OBB colliders; all current geometry is axis-aligned by construction.
  Tunnelling is not a concern at default tuning (120 Hz steps move
  ~0.12 m at max speed vs 0.6 m walls), but extreme slider values
  (e.g. uncapped speed for a long burn) can eventually outrun it.
- **Draw calls:** components are authored as hundreds of small panels/bars,
  then merged by material at build time (`WorldBuilder.finalize()`), landing
  at ~200 draw calls. Merged geometry isn't frustum-culled per room, which
  is fine at this scale; a much larger world would want per-room merging.
- The debug panel can't be dragged while pointer-locked (by design — `Esc`
  pauses, adjust, click to resume).

## Out of scope (for now)

Procedural generation, story, inventory, puzzles, enemies, multiplayer,
progression, maps/navigation aids beyond the direction signs, polished art
and sound. Those come after the movement feels right.
