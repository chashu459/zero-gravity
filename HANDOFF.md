# Zero-Gravity Salvage — handoff / current state

Last updated: 2026-12-31 ~02:10 CST, build **2026-12-30.30** (`edfc251`), branch `main`.
Repo: https://github.com/chashu459/zero-gravity
Local: `~/workspace/your_files/zero-gravity-prototype`
(symlink to `~/workspace/goals/zero-gravity-exploration-prototype/files/zero-gravity-prototype`)

## What it is

Co-op first-person zero-gravity salvage game. Spherical drones explore a
handcrafted abandoned spacecraft, drag 15 salvage items to the deposit ring
in the cargo bay. Started 2026-12-30 as a movement prototype; core design
principle (Chashu's emphasis): **no fixed up** — quaternion orientation only,
yaw/pitch/roll about local axes, no floor/ceiling language, no sky lighting,
spawn plain identity (forced starting roll was declined).

Stack: TypeScript strict, Three.js, Vite, plain Node `ws` server. No game
framework. Simulation core (`src/core`, `src/player`, `src/physics`) is
Three-free and unit-tested (44 tests).

## Hosting / deployment

- Client on **Vercel**, server on **Render free tier**
  (`zero-gravity-salvage.onrender.com`). Chashu wants it free.
- Vercel env: `VITE_MULTIPLAYER_URL=wss://zero-gravity-salvage.onrender.com/ws`
  (`?server=wss://...` query overrides for tests).
- Render auto-deploys on push to `main`. **Blueprint (`render.yaml`) changes
  may need manual sync** in the Render dashboard; stale server = client warns
  in chat ("server is running an older build").
- Render free tier sleeps after ~15 min idle: first connect can wait ~1 min,
  sleep disconnects everyone and resets salvage (in-memory state).
- Server routes: `/ws` multiplayer, `/health` alive check (`ok N online`),
  `/admin` token-gated portal (players, kick, reset salvage, broadcast, chat
  log). **Still TODO: Chashu sets `ADMIN_TOKEN` in Render dashboard** — portal
  returns 503 until then. Render also builds/serves the client itself as a
  fallback.
- `Dockerfile` + `fly.toml` exist from the earlier Fly.io option; not used.
- Never touch Chashu's NAS/remote infra. Deployment there would be his.

## Architecture

- **Authoritative server** (60 Hz sim, 30 Hz broadcast): players, gravity,
  wall surfaces, drone momentum, stun, salvage, towing, deposits. Clients
  send intent + look orientation + tuning config; render broadcast state.
  Look/roll is client-owned. No client prediction — Render latency feel is
  Chashu's to judge; prediction is the known next lever if it feels laggy.
- Server runs the client's own TS physics/world modules compiled to
  `server-dist/` (`npm run build:server`, gitignored). `WorldBuilder(visuals:
  false)` builds identical colliders headlessly (507).
- Offline fallback: local sim if server unreachable, auto-reconnect 3 s.
- Key files: `src/app.ts` (orchestration), `src/physics/*` (movement,
  colliders, gravity, droneCollision), `src/input/bindings.ts` (presets,
  dual-slot rebind), `src/world/shipEnvironment.ts` (ship),
  `src/world/worldData.json` (salvage spawns/mass/material, gravity, deposit
  — shared client+server), `src/net/multiplayer.ts`, `src/ui/*` (HUD,
  trackers, debug panel), `src/audio/*` (collision synth, ambient music),
  `server/server.mjs`, `server/adminPage.mjs`.
- Dev: `npm run server` + `npm run dev` (Vite proxies `/ws`), or
  `npm run play` (build + serve all on :8787). Ports 5199/8787 — check for
  stale servers before testing; they caused false results twice.

## Gameplay state (all implemented + pushed)

- **Movement:** inertial thrust, velocity independent of facing, fixed
  timestep, diagonal normalised. Defaults: accel 2, mouse sens 0.0005,
  maxSpeed 14 (uncapped toggle), brake 16, roll 1.7 rad/s, FOV 75.
- **Brake kills own momentum only** — gravity component tracked separately
  (`gravityVelocity`), folds back outside the field. In the gravity well,
  brake won't hover; thrust out.
- **Controls:** rebindable, two keys/action, presets W-forward (default:
  WASD, Space/Ctrl head/feet, Shift brake) + Shift-forward (Shift engine,
  C back, WASD/arrows side, Space stop) + Custom auto-detected. F grab/
  release, hold mouse drag, **V flips drone 180°** (reorient, not view swap),
  Enter chat, R reset, backquote panel.
- **Ship:** cargo bay cube with tunnels on all six faces, colour/symbol-coded
  directions, corridors to engineering (gravity node), crew, observation,
  storage, spine, docking. Surface types: panel (metal bounce 0.45),
  bouncy 0.72, padded, boost 9 m/s — all with synthesized collision sound
  scaled by impact speed/material.
- **Gravity node:** point gravity μ/(d²+4) capped 14, radius 16, in
  engineering; affects drones + salvage.
- **Salvage:** 15 items, click-drag/F tow on a spring-damper (lag/swing,
  mass-scaled), tractor-beam cone + light, deposit ring in cargo bay,
  shared progress. Per-item **mass** (0.3 star chart → 3.0 reactor coil) and
  **material** (metal/glass/rubber/foam → restitution 0.45/0.55/0.78/0.08,
  collision sound voice). Full ship colliders, held and free. Panel sliders:
  salvage mass scale, bounce scale. Grab-denied feedback; offline tow works.
- **Drone collision:** server-resolved momentum, rammed drone counts half
  mass (victim takes 2/3 impulse), restitution 0.85. Hard knocks **stun**
  (approach ≥2.5 m/s; slower drone stunned, both if head-on; 0.6 s +
  0.18 s per m/s over, cap 2.5 s; no thrust/brake, drops salvage, 💫 banner).
- **Awareness:** friend tracker = one arrow orbiting screen edge out of view
  (incl. behind), pulsing highlight ring in view; deposit marker same rule.
  Rear PiP mirror bottom-right (toggleable). Prograde/retrograde markers.
- **Audio:** synthesized collision sounds (surface + salvage material,
  distance-attenuated), generative ambient music (pad chords + sub + sparse
  plucks), volume sliders. Timbre/mood are Chashu's to judge — Muse can't
  hear it.
- **Chat, player list, colours, name sprites, join/leave** all working.

## Verification status

- Typecheck clean, 44/44 unit tests, client + server builds pass.
- Headless-verified at various points: movement/drift/roll, presets/rebind,
  surfaces, two-client multiplayer, chat, tracker, drag-to-deposit,
  authoritative sim, admin auth, rear PiP screenshot, server drag via bot
  client (item towed to 2.6 m ahead).
- **Not verified / Chashu's call:** real-GPU frame feel, Render latency
  without prediction, sound timbre, music mood, gravity escapable-but-
  dangerous?, 15-item haul fun vs tedious, stun/wall/restitution tuning,
  door-frame flashing in motion (z-fighting fix applied).

## Known limitations

- No client prediction/rollback, auth, persistence, or scalability design.
- Sphere-vs-AABB/sphere collision only; extreme uncapped speeds can tunnel.
- Ctrl+W browser shortcuts can't be intercepted (Ctrl = feet thrust).
- No touch/gamepad. Debug panel unusable while pointer-locked.
- Panel gravity sliders affect player sim, not server salvage gravity.
- Rear PiP = second render pass.
- Source zip in `~/workspace/your_files/` is stale (pre-.7); regenerate if
  delivering.

## Working agreements

- Chashu playtests live (often with a friend) and iterates in small pushes;
  bump `BUILD_STAMP` in `src/config/buildInfo.ts` every push.
- Push via GitHub connector `push-files`, UTF-8 source only (exclude
  `node_modules/`, `dist/`, `server-dist/`), NUL-delimited manifest in
  `/tmp/zg-paths.txt` (regenerate — /tmp gets cleaned). Check remote head
  after interruptions. Append exact SHA to
  `~/workspace/goals/zero-gravity-exploration-prototype/files/zero-gravity-prototype.muse-github-snapshot-sync.json`
  (entries current through .20; .21–.30 pushes were not all recorded).
- Report exactly what was verified vs what needs his playtest. Don't add
  unrequested features; offer separately. Arms on remote drones were offered,
  not accepted. Client prediction, NAS hosting, Fly migration: discussed,
  not agreed — don't start unasked.
- Sparring-partner mode for rough ideas (3–5 angles, challenge assumptions);
  direct implementation requests just get built + verified.

## Open threads / next candidates

1. Chashu sets `ADMIN_TOKEN` on Render; confirm blueprint synced so server
   runs current build.
2. Playtest verdicts: latency/prediction need, gravity feel, haul loop,
   music mood, tuning values.
3. Possible next features (only if he asks): client prediction, remote-drone
   arms reaching toward towed item, reactive music (gravity/stun/complete),
   salvage-detonation or other objectives, more ship.

## Ideas parked 2027-01-02 (Chashu)
- Dark hallways grid reads as 田 from above — leave as is, maybe play with kanji-shaped tunnels later (空 suggested).
- Flying outside the ship is fun: exterior flight could become part of the game.
- Larger structure: fly around it, infiltrate, get out (heist loop). Or a different world flying around buildings.
- Patrolling drones as guards (infiltration obstacles).

## Parked: lattice universe (2027-01-02)
Pre-seeded sector centers on an FCC ("triangular") lattice, invisible —
no visible buoy markers; structure's own light is the only distant cue.
Concern: wrong heading might miss everything. On hold; evaluating the
current heading-created sector method first.
