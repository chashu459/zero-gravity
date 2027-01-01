/**
 * The movement test environment.
 *
 * Layout intent: a cubical central chamber with one tunnel on EACH of its
 * six faces — every direction is equally a way out, and no face is a floor
 * or ceiling. Openings are offset from face centres in a rotationally
 * symmetric pattern, so arriving somewhere never tells you which way is
 * "up" (there isn't one). Tunnels lead to smaller chambers, some of which
 * branch again. Obstacles float freely: beams run along all three axes,
 * spheres and frame gates sit at varied positions and orientations.
 *
 * Directions are identified by colour + symbol (see materials.ts):
 *   +X amber ▲   −X cyan ●   +Y violet ◆   −Y green ■   +Z rose ✚   −Z blue ⬢
 * A sign beside each opening names the direction you travel through it.
 */

import * as THREE from 'three';
import { vec3 } from '../core/vec3';
import worldData from './worldData.json';
import type { Collider } from '../physics/colliders';
import { WorldBuilder } from './components';
import { GridBuilder } from './gridBuilder';
import { DIRECTIONS, DARK_STRUCTURE_COLOR, STRUCTURE_COLOR } from './materials';

/** Uniform ship scale: rooms/tunnels/spacing all grow together so the
 * layout proportions stay exactly as designed, just vaster. Central
 * chamber 22 m -> ~31 m, tunnels 4 m -> 5.6 m across. Salvage/gravity/
 * deposit positions in worldData.json are pre-scaled to match. */
export const SHIP_SCALE = 1.4;

const scaleCollider = (collider: Collider): Collider =>
  collider.kind === 'aabb'
    ? {
        ...collider,
        min: vec3(collider.min.x * SHIP_SCALE, collider.min.y * SHIP_SCALE, collider.min.z * SHIP_SCALE),
        max: vec3(collider.max.x * SHIP_SCALE, collider.max.y * SHIP_SCALE, collider.max.z * SHIP_SCALE),
      }
    : {
        ...collider,
        center: vec3(
          collider.center.x * SHIP_SCALE,
          collider.center.y * SHIP_SCALE,
          collider.center.z * SHIP_SCALE,
        ),
        radius: collider.radius * SHIP_SCALE,
      };

export interface TestEnvironment {
  group: THREE.Group;
  colliders: readonly Collider[];
}

/** Deterministic RNG so the environment is identical every run. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

export function buildShipEnvironment(visuals = true): TestEnvironment {
  const b = new WorldBuilder(visuals);
  const rand = seededRandom(20261230);

  // ------------------------------------------------------------------
  // Central chamber: a 22 m cube. Equal in all axes on purpose.
  // ------------------------------------------------------------------
  b.room({
    center: vec3(0, 0, 0),
    size: vec3(22, 22, 22),
    openings: [
      { face: 'px', u: -4, v: 3, width: 4, height: 4 },
      { face: 'nx', u: 4, v: -3, width: 4, height: 4 },
      { face: 'py', u: -4, v: 3, width: 4, height: 4 },
      { face: 'ny', u: 4, v: -3, width: 4, height: 4 },
      { face: 'pz', u: 3, v: -4, width: 4, height: 4 },
      // Narrower opening: tests precision threading.
      { face: 'nz', u: -3, v: 4, width: 3, height: 3 },
    ],
  });

  // Central obstacles: beams along each axis, spheres, gates, a big block.
  b.box(vec3(0, 7, 0), vec3(16, 0.8, 0.8), STRUCTURE_COLOR); // beam along X
  b.box(vec3(7, 0, -7), vec3(0.8, 16, 0.8), STRUCTURE_COLOR); // beam along Y
  b.box(vec3(-7, -7, 0), vec3(0.8, 0.8, 16), STRUCTURE_COLOR); // beam along Z
  b.box(vec3(6, -6, -6), vec3(4, 4, 4), DARK_STRUCTURE_COLOR);
  b.sphere(vec3(-6, 5, -5), 2.2, STRUCTURE_COLOR, DIRECTIONS.nz.accent, 'bouncy');
  b.sphere(vec3(-2, -6, 6), 1.5, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'padded');

  // Surface pads on the central chamber walls, one or two per face, clear
  // of the openings. Bouncy reflects, padded absorbs, boost launches.
  b.pad(vec3(-5.5, -4.5, -10.92), vec3(6, 6, 0.35), 'bouncy'); // -Z wall
  b.pad(vec3(10.92, -5, 4), vec3(0.35, 6, 6), 'bouncy'); // +X wall
  b.pad(vec3(-4, 4, 10.92), vec3(6, 6, 0.35), 'padded'); // +Z wall
  b.pad(vec3(-10.92, 5, -4), vec3(0.35, 6, 6), 'padded'); // -X wall
  b.pad(vec3(-4, -10.92, 4), vec3(5, 0.35, 5), 'boost'); // -Y wall, launches +Y
  b.pad(vec3(5, 10.92, -4), vec3(5, 0.35, 5), 'boost'); // +Y wall, launches -Y
  b.frameGate(vec3(0, -2, -7), 2, 6, DIRECTIONS.nz.accent);
  b.frameGate(vec3(-7, 2, 2), 0, 5, DIRECTIONS.nx.accent);
  b.frameGate(vec3(2, 7, -2), 1, 5, DIRECTIONS.py.accent);

  // Small floating cubes as drift references (kept clear of spawn).
  for (let i = 0; i < 14; i++) {
    const pos = vec3((rand() - 0.5) * 18, (rand() - 0.5) * 18, (rand() - 0.5) * 18);
    if (Math.hypot(pos.x, pos.y, pos.z) < 4.5) continue;
    const s = 0.5 + rand() * 0.7;
    b.box(pos, vec3(s, s, s), DARK_STRUCTURE_COLOR);
  }

  // ------------------------------------------------------------------
  // +X (amber ▲): tunnel to a chamber, then a branch along +Y.
  // ------------------------------------------------------------------
  b.tunnel({
    axis: 0,
    center: vec3(18, 3, -4),
    length: 14,
    width: 4,
    height: 4,
    identity: DIRECTIONS.px,
  });
  b.room({
    center: vec3(30, 3, -4),
    size: vec3(10, 10, 10),
    openings: [
      { face: 'nx', u: 0, v: 0, width: 4, height: 4 },
      { face: 'py', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.sphere(vec3(32, 0, -6), 1.6, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'bouncy');
  b.box(vec3(28, 6, -1), vec3(3, 0.7, 0.7), STRUCTURE_COLOR);
  b.tunnel({
    axis: 1,
    center: vec3(30, 12, -4),
    length: 8,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.py,
  });
  b.room({
    center: vec3(30, 20, -4),
    size: vec3(8, 8, 8),
    openings: [
      { face: 'ny', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  // Engineering: the artificial gravity node room. The node itself is
  // added in buildScene (animated); its collider is registered there too.
  b.label('ENGINEERING', vec3(30, 23.4, -7.9), 'nz', DIRECTIONS.py.accent);
  b.label('GRAVITY NODE', vec3(33.9, 17, -4), 'px', 0xffd54f, 4.5);

  // ------------------------------------------------------------------
  // −X (cyan ●): tunnel to a junction chamber with three branches.
  // ------------------------------------------------------------------
  b.tunnel({
    axis: 0,
    center: vec3(-17, -3, 4),
    length: 12,
    width: 4,
    height: 4,
    identity: DIRECTIONS.nx,
  });
  b.room({
    center: vec3(-27.5, -3, 4),
    size: vec3(9, 9, 9),
    openings: [
      { face: 'px', u: 0, v: 0, width: 4, height: 4 },
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'nz', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'py', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'pz', u: 0, v: 0, width: 4, height: 4 },
    ],
  });
  b.pad(vec3(-27.5, -3, 4), vec3(1.2, 1.2, 1.2), 'padded');
  // Branch continuing −X.
  b.tunnel({
    axis: 0,
    center: vec3(-36, -3, 4),
    length: 8,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.nx,
  });
  b.room({
    center: vec3(-44.5, -3, 4),
    size: vec3(9, 9, 9),
    openings: [
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'ny', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.sphere(vec3(-44.5, -3, 4), 2.4, STRUCTURE_COLOR, DIRECTIONS.nx.accent);
  // Branch along −Z.
  b.tunnel({
    axis: 2,
    center: vec3(-27.5, -3, -5.5),
    length: 10,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.nz,
  });
  b.room({
    center: vec3(-27.5, -3, -14.5),
    size: vec3(8, 8, 8),
    openings: [{ face: 'pz', u: 0, v: 0, width: 3.5, height: 3.5 }],
  });
  b.box(vec3(-27.5, -5.5, -14.5), vec3(0.7, 5, 0.7), STRUCTURE_COLOR);
  b.box(vec3(-25, -1, -16), vec3(2, 2, 2), DARK_STRUCTURE_COLOR);
  // Branch along +Y.
  b.tunnel({
    axis: 1,
    center: vec3(-27.5, 5.5, 4),
    length: 8,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.py,
  });
  b.room({
    center: vec3(-27.5, 13, 4),
    size: vec3(7, 7, 7),
    openings: [
      { face: 'ny', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'py', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.frameGate(vec3(-27.5, 13, 4), 0, 4, DIRECTIONS.py.accent);

  // ------------------------------------------------------------------
  // +Y (violet ◆): tunnel to a chamber, then a branch along +Z.
  // ------------------------------------------------------------------
  b.tunnel({
    axis: 1,
    center: vec3(-4, 18, 3),
    length: 14,
    width: 4,
    height: 4,
    identity: DIRECTIONS.py,
  });
  b.room({
    center: vec3(-4, 30, 3),
    size: vec3(10, 10, 10),
    openings: [
      { face: 'ny', u: 0, v: 0, width: 4, height: 4 },
      { face: 'pz', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'px', u: 0, v: 0, width: 4, height: 4 },
      { face: 'nx', u: 1, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.frameGate(vec3(-4, 30, 3), 1, 6, DIRECTIONS.py.accent);
  b.sphere(vec3(-7, 33, 0), 1.3, STRUCTURE_COLOR, DIRECTIONS.py.accent);
  b.sphere(vec3(-1, 27, 6), 1.0, STRUCTURE_COLOR, DIRECTIONS.py.accent);
  b.tunnel({
    axis: 2,
    center: vec3(-4, 30, 12),
    length: 8,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.pz,
  });
  b.room({
    center: vec3(-4, 30, 20),
    size: vec3(8, 8, 8),
    openings: [
      { face: 'nz', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'py', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.box(vec3(-4, 30, 20), vec3(5, 0.7, 0.7), STRUCTURE_COLOR);

  // ------------------------------------------------------------------
  // −Y (green ■): tunnel to a chamber with a branch along −X.
  // ------------------------------------------------------------------
  b.tunnel({
    axis: 1,
    center: vec3(4, -17, -3),
    length: 12,
    width: 4,
    height: 4,
    identity: DIRECTIONS.ny,
  });
  b.room({
    center: vec3(4, -27.5, -3),
    size: vec3(9, 9, 9),
    openings: [
      { face: 'py', u: 0, v: 0, width: 4, height: 4 },
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'pz', u: 0, v: 0, width: 4, height: 4 },
    ],
  });
  b.sphere(vec3(6.5, -25, -5), 1.8, STRUCTURE_COLOR, DIRECTIONS.ny.accent, 'padded');
  b.box(vec3(1.5, -30, -1), vec3(2.5, 2.5, 2.5), DARK_STRUCTURE_COLOR);
  b.pad(vec3(4, -31.92, -3), vec3(7, 0.35, 7), 'padded');
  b.pad(vec3(8.42, -27.5, -3), vec3(0.35, 7, 7), 'padded');
  b.tunnel({
    axis: 0,
    center: vec3(-4.5, -27.5, -3),
    length: 8,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.nx,
  });
  b.room({
    center: vec3(-12, -27.5, -3),
    size: vec3(7, 7, 7),
    openings: [{ face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 }],
  });
  b.frameGate(vec3(-12, -27.5, -3), 2, 4, DIRECTIONS.ny.accent);

  // ------------------------------------------------------------------
  // +Z (rose ✚): long tunnel to a larger chamber, branch along +X.
  // ------------------------------------------------------------------
  // Spine tunnel in two segments: a junction chamber splits it midway.
  b.tunnel({
    axis: 2,
    center: vec3(3, -4, 13.25),
    length: 4.5,
    width: 4,
    height: 4,
    identity: DIRECTIONS.pz,
  });
  b.tunnel({
    axis: 2,
    center: vec3(3, -4, 24.75),
    length: 4.5,
    width: 4,
    height: 4,
    identity: DIRECTIONS.pz,
  });
  b.room({
    center: vec3(3, -4, 32.5),
    size: vec3(11, 11, 11),
    openings: [
      { face: 'nz', u: 0, v: 0, width: 4, height: 4 },
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.box(vec3(0, -4, 32.5), vec3(0.8, 9, 0.8), STRUCTURE_COLOR);
  b.box(vec3(6, -1, 35), vec3(7, 0.8, 0.8), STRUCTURE_COLOR);
  b.sphere(vec3(6, -7, 29.5), 1.4, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  // Boost pad on the far wall: launches you back toward the tunnel.
  b.pad(vec3(3, -4, 37.92), vec3(6, 6, 0.35), 'boost');
  b.tunnel({
    axis: 0,
    center: vec3(12.5, -4, 32.5),
    length: 8,
    width: 3.5,
    height: 3.5,
    identity: DIRECTIONS.px,
  });
  b.room({
    center: vec3(20.5, -4, 32.5),
    size: vec3(8, 8, 8),
    openings: [
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'pz', u: 0, v: 0, width: 4, height: 4 },
      { face: 'nz', u: -2.5, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.sphere(vec3(20.5, -4, 32.5), 1.9, STRUCTURE_COLOR, DIRECTIONS.px.accent);

  // ------------------------------------------------------------------
  // −Z (blue ⬢): narrow, long tunnel — the precision test.
  // ------------------------------------------------------------------
  b.tunnel({
    axis: 2,
    center: vec3(-3, 4, -13.875),
    length: 5.75,
    width: 3,
    height: 3,
    identity: DIRECTIONS.nz,
    ringEvery: 3,
    ringSurface: 'bouncy',
  });
  b.tunnel({
    axis: 2,
    center: vec3(-3, 4, -26.125),
    length: 5.75,
    width: 3,
    height: 3,
    identity: DIRECTIONS.nz,
    ringEvery: 3,
    ringSurface: 'bouncy',
  });
  b.room({
    center: vec3(-3, 4, -33),
    size: vec3(8, 8, 8),
    openings: [
      { face: 'pz', u: 0, v: 0, width: 3, height: 3 },
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.frameGate(vec3(-3, 4, -33), 2, 4.5, DIRECTIONS.nz.accent);
  b.box(vec3(-5.5, 6.5, -35), vec3(1.8, 1.8, 1.8), DARK_STRUCTURE_COLOR);

  // ------------------------------------------------------------------
  // Outer sections (map expansion): each extends a former dead end.
  // ------------------------------------------------------------------
  // Reactor Annex, beyond engineering (+X).
  b.tunnel({ axis: 0, center: vec3(37.5, 20, -4), length: 7, width: 3.5, height: 3.5, identity: DIRECTIONS.px });
  b.room({
    center: vec3(45.5, 20, -4),
    size: vec3(9, 9, 9),
    openings: [
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'ny', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.sphere(vec3(45.5, 20, -4), 2.0, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'bouncy');
  b.pad(vec3(49.92, 20, -4), vec3(0.35, 6, 6), 'boost');
  b.label('REACTOR ANNEX', vec3(45.5, 23.9, -8.4), 'nz', DIRECTIONS.px.accent);

  // Life Support, beyond crew far room (−Y).
  b.tunnel({ axis: 1, center: vec3(-44.5, -11, 4), length: 7, width: 3.5, height: 3.5, identity: DIRECTIONS.ny });
  b.room({
    center: vec3(-44.5, -18.5, 4),
    size: vec3(8, 8, 8),
    openings: [{ face: 'py', u: 0, v: 0, width: 3.5, height: 3.5 }],
  });
  b.box(vec3(-44.5, -18.5, 4), vec3(0.8, 0.8, 6), STRUCTURE_COLOR);
  b.sphere(vec3(-47, -16, 6), 1.2, STRUCTURE_COLOR, DIRECTIONS.ny.accent, 'padded');
  b.label('LIFE SUPPORT', vec3(-44.5, -15.1, -0.1), 'nz', DIRECTIONS.ny.accent);

  // Comms, beyond observation branch (+Y).
  b.tunnel({ axis: 1, center: vec3(-4, 37.5, 20), length: 7, width: 3.5, height: 3.5, identity: DIRECTIONS.py });
  b.room({
    center: vec3(-4, 45.5, 20),
    size: vec3(8, 8, 8),
    openings: [{ face: 'ny', u: 0, v: 0, width: 3.5, height: 3.5 }],
  });
  b.frameGate(vec3(-4, 45.5, 20), 1, 5, DIRECTIONS.py.accent);
  b.box(vec3(-6, 48, 22), vec3(2, 2, 2), DARK_STRUCTURE_COLOR);
  b.label('COMMS', vec3(-4, 48.9, 15.9), 'nz', DIRECTIONS.py.accent);

  // Hangar, beyond spine branch (+Z): the big outer room.
  b.tunnel({ axis: 2, center: vec3(20.5, -4, 39.5), length: 6, width: 4, height: 4, identity: DIRECTIONS.pz });
  b.room({
    center: vec3(20.5, -4, 48.5),
    size: vec3(12, 12, 12),
    openings: [
      { face: 'nz', u: 0, v: 0, width: 4, height: 4 },
      { face: 'pz', u: 0, v: 0, width: 3, height: 3 },
    ],
  });
  b.box(vec3(20.5, -4, 48.5), vec3(8, 0.8, 0.8), STRUCTURE_COLOR);
  b.box(vec3(20.5, -4, 48.5), vec3(0.8, 8, 0.8), STRUCTURE_COLOR);
  b.sphere(vec3(16, 0, 52), 1.6, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.pad(vec3(20.5, -9.92, 48.5), vec3(7, 0.35, 7), 'boost');
  b.label('HANGAR', vec3(20.5, 1.4, 42.4), 'nz', DIRECTIONS.pz.accent, 6);

  // Airlock, beyond docking (−X).
  b.tunnel({ axis: 0, center: vec3(-10.5, 4, -33), length: 7, width: 3.5, height: 3.5, identity: DIRECTIONS.nx });
  b.room({
    center: vec3(-18, 4, -33),
    size: vec3(8, 8, 8),
    openings: [
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'pz', u: 2, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.frameGate(vec3(-18, 4, -33), 0, 4.5, DIRECTIONS.nx.accent);
  b.pad(vec3(-21.92, 4, -33), vec3(0.35, 5, 5), 'padded');
  b.label('AIRLOCK', vec3(-18, 7.4, -36.9), 'nz', DIRECTIONS.nx.accent);

  // ------------------------------------------------------------------
  // Room-to-room mediums + interconnect loops. Not everything is
  // room-tunnel-room: these share walls or close loops between branches.
  // ------------------------------------------------------------------
  // Med Bay: shares the crew junction's +Z wall directly.
  b.room({
    center: vec3(-27.5, -3, 13),
    size: vec3(9, 9, 9),
    omitFaces: ['nz'], // shared wall built by crew junction
  });
  b.box(vec3(-30, -3, 15), vec3(3, 0.7, 1.6), STRUCTURE_COLOR);
  b.box(vec3(-25, -3, 15), vec3(3, 0.7, 1.6), STRUCTURE_COLOR);
  b.sphere(vec3(-27.5, 0, 11), 1.1, STRUCTURE_COLOR, DIRECTIONS.nx.accent, 'padded');
  b.label('MED BAY', vec3(-27.5, 0.8, 17.4), 'pz', DIRECTIONS.nx.accent);

  // Hydroponics: shares observation's +X wall directly.
  b.room({
    center: vec3(6.5, 30, 3),
    size: vec3(11, 11, 11),
    omitFaces: ['nx'], // shared wall built by observation
  });
  b.box(vec3(6.5, 26.5, 3), vec3(7, 0.6, 2), STRUCTURE_COLOR);
  b.box(vec3(6.5, 33.5, 3), vec3(7, 0.6, 2), STRUCTURE_COLOR);
  b.sphere(vec3(9, 30, 6), 1.4, STRUCTURE_COLOR, DIRECTIONS.py.accent, 'bouncy');
  b.sphere(vec3(4, 30, 0), 1.0, STRUCTURE_COLOR, DIRECTIONS.py.accent);
  b.label('HYDROPONICS', vec3(6.5, 34.9, -2.4), 'nz', DIRECTIONS.py.accent);

  // Workshop: shares storage's +Z wall directly.
  b.room({
    center: vec3(4, -27.5, 6),
    size: vec3(9, 9, 9),
    omitFaces: ['nz'], // shared wall built by storage
  });
  b.box(vec3(1, -30, 8), vec3(2.4, 2.4, 2.4), DARK_STRUCTURE_COLOR);
  b.box(vec3(7, -25, 4), vec3(1.8, 1.8, 1.8), STRUCTURE_COLOR);
  b.frameGate(vec3(4, -27.5, 6), 2, 4.5, DIRECTIONS.ny.accent);
  b.pad(vec3(4, -31.92, 6), vec3(6, 0.35, 6), 'bouncy');
  b.label('WORKSHOP', vec3(4, -23.6, 10.4), 'pz', DIRECTIONS.ny.accent);

  // Atrium loop: crew +Y room up to a medium atrium, across into
  // observation — the -X and +Y branches now connect without the bay.
  b.tunnel({ axis: 1, center: vec3(-27.5, 20.25, 4), length: 7.5, width: 3.5, height: 3.5, identity: DIRECTIONS.py });
  b.room({
    center: vec3(-23, 30, 4),
    size: vec3(12, 12, 12),
    openings: [
      { face: 'ny', u: -4.5, v: 0, width: 3.5, height: 3.5 },
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.sphere(vec3(-23, 30, 4), 2.2, STRUCTURE_COLOR, DIRECTIONS.py.accent, 'bouncy');
  b.box(vec3(-26, 34, 7), vec3(3, 0.7, 0.7), STRUCTURE_COLOR);
  b.label('ATRIUM', vec3(-23, 35.4, -1.9), 'nz', DIRECTIONS.py.accent);
  b.tunnel({ axis: 0, center: vec3(-13, 30, 4), length: 8, width: 3.5, height: 3.5, identity: DIRECTIONS.px });

  // Coolant Loop: reactor annex down to a medium room, back into the +X
  // chamber — engineering gains a second way in/out that skips the node.
  b.tunnel({ axis: 1, center: vec3(45.5, 12, -4), length: 7, width: 3.5, height: 3.5, identity: DIRECTIONS.ny });
  b.room({
    center: vec3(45.5, 3, -4),
    size: vec3(10, 10, 10),
    openings: [
      { face: 'py', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.box(vec3(45.5, 3, -4), vec3(0.8, 7, 0.8), STRUCTURE_COLOR);
  b.sphere(vec3(48, 6, -1), 1.3, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'padded');
  b.label('COOLANT LOOP', vec3(45.5, 7.4, -8.9), 'nz', DIRECTIONS.px.accent);
  b.tunnel({ axis: 0, center: vec3(37.75, 3, -4), length: 5.5, width: 3.5, height: 3.5, identity: DIRECTIONS.nx });

  // ------------------------------------------------------------------
  // Tunnel splits: junction chambers where a tunnel forks.
  // ------------------------------------------------------------------
  // Spine junction: tunnel forks +X to the Fuel Depot, which loops +Z
  // into the hangar-branch room.
  b.room({
    center: vec3(3, -4, 19),
    size: vec3(7, 7, 7),
    openings: [
      { face: 'nz', u: 0, v: 0, width: 4, height: 4 },
      { face: 'pz', u: 0, v: 0, width: 4, height: 4 },
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.sphere(vec3(1, -1.5, 21), 1.0, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.tunnel({ axis: 0, center: vec3(10, -4, 19), length: 7, width: 3.5, height: 3.5, identity: DIRECTIONS.px });
  b.room({
    center: vec3(18, -4, 19),
    size: vec3(9, 9, 9),
    openings: [
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'pz', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.box(vec3(18, -4, 19), vec3(0.8, 0.8, 6), STRUCTURE_COLOR);
  b.sphere(vec3(20.5, -1.5, 16.5), 1.2, STRUCTURE_COLOR, DIRECTIONS.pz.accent);
  b.label('FUEL DEPOT', vec3(18, -0.1, 14.9), 'nz', DIRECTIONS.pz.accent);
  b.tunnel({ axis: 2, center: vec3(18, -4, 26), length: 5, width: 3.5, height: 3.5, identity: DIRECTIONS.pz });

  // Docking junction: the narrow tunnel forks -X to the Cargo Hold,
  // which loops -Z into the airlock.
  b.room({
    center: vec3(-3, 4, -20),
    size: vec3(6.5, 6.5, 6.5),
    openings: [
      { face: 'pz', u: 0, v: 0, width: 3, height: 3 },
      { face: 'nz', u: 0, v: 0, width: 3, height: 3 },
      { face: 'nx', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.tunnel({ axis: 0, center: vec3(-9.25, 4, -20), length: 6, width: 3.5, height: 3.5, identity: DIRECTIONS.nx });
  b.room({
    center: vec3(-16, 4, -20),
    size: vec3(8, 8, 8),
    openings: [
      { face: 'px', u: 0, v: 0, width: 3.5, height: 3.5 },
      { face: 'nz', u: 0, v: 0, width: 3.5, height: 3.5 },
    ],
  });
  b.box(vec3(-18, 6, -22), vec3(2.2, 2.2, 2.2), DARK_STRUCTURE_COLOR);
  b.box(vec3(-14, 2, -18), vec3(1.6, 1.6, 1.6), STRUCTURE_COLOR);
  b.label('CARGO HOLD', vec3(-16, 7.4, -23.9), 'nz', DIRECTIONS.nz.accent);
  b.tunnel({ axis: 2, center: vec3(-16, 4, -26.5), length: 5, width: 3.5, height: 3.5, identity: DIRECTIONS.nz });

  // ------------------------------------------------------------------
  // Grid wing (prototype): 1 m cells beyond the hangar. Carved volumes,
  // auto-walls, door blocks, a tunnel split. See gridBuilder.ts.
  // ------------------------------------------------------------------
  const grid = new GridBuilder();
  grid
    // Entry tunnel from hangar (3x3 bore).
    .carve([19, -6, 54], [22, -3, 58])
    // Room A: 8 m cube.
    .carve([16, -8, 58], [24, 0, 66])
    // Room B: adjacent, shares A's +X wall.
    .carve([24, -8, 58], [30, -2, 64])
    // Tunnel split upward from A (3x3 bore).
    .carve([19, 0, 60], [22, 4, 63])
    // Room C above.
    .carve([16, 4, 58], [24, 10, 66])
    // Door block A->B: 2x2 hole offset in the shared wall (x=24 plane,
    // cells on A's side are x=23).
    .doorBlock(0, 23, [-6, -4], [60, 62], 'px')
    // Entry bore mouth: omit the auto-wall where it meets the hangar.
    .doorBlock(2, 54, [19, 22], [-6, -3], 'nz');
  grid.build(b);
  b.sphere(vec3(20, -4, 62), 1.6, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.box(vec3(27, -5, 61), vec3(2, 2, 2), DARK_STRUCTURE_COLOR);
  b.frameGate(vec3(20, 7, 62), 1, 5, DIRECTIONS.py.accent);
  b.pad(vec3(20, 9.85, 62), vec3(5, 0.3, 5), 'boost');
  b.label('GRID WING', vec3(20, -1.2, 65.8), 'pz', DIRECTIONS.pz.accent);
  b.label('GRID WING →', vec3(20.5, -0.5, 54.4), 'pz', DIRECTIONS.pz.accent, 4);
  b.label('GRID ANNEX', vec3(27, -2.8, 63.8), 'pz', DIRECTIONS.px.accent);
  b.label('GRID LOFT', vec3(20, 9.2, 65.8), 'pz', DIRECTIONS.py.accent);

  // ------------------------------------------------------------------
  // Ship dressing: section labels, cargo, damaged passage.
  // ------------------------------------------------------------------
  b.label('CARGO BAY', vec3(0, 8.5, -10.9), 'nz', DIRECTIONS.nz.accent, 7);
  b.label('CREW', vec3(-27.5, 0.8, -0.4), 'nz', DIRECTIONS.nx.accent);
  b.label('OBSERVATION', vec3(-4, 34.4, -1.9), 'nz', DIRECTIONS.py.accent);
  b.label('STORAGE', vec3(4, -23.6, -7.4), 'nz', DIRECTIONS.ny.accent);
  b.label('SPINE', vec3(3, 0.9, 26.9), 'nz', DIRECTIONS.pz.accent);
  b.label('DOCKING', vec3(-3, 7.4, -36.9), 'nz', DIRECTIONS.nz.accent);

  // Cargo crates stacked in the bay corners (solid).
  for (const [x, y, z, size] of [
    [-9, -9, -9, 3.4], [-9, -5.4, -9, 3], [-5.8, -9.2, -9, 3],
    [9, 9, 9, 3.4], [9, 5.6, 9, 3], [5.8, 9.2, 9, 3],
    [-9, 9, 8.5, 3], [9, -9, -8.5, 3],
  ] as const) {
    b.box(vec3(x, y, z), vec3(size, size, size), DARK_STRUCTURE_COLOR);
  }

  // Damaged passage: debris partially obstructing the +Z spine tunnel,
  // leaving a gap to thread through.
  b.box(vec3(1.6, -5.4, 19), vec3(2.6, 2.2, 1.4), DARK_STRUCTURE_COLOR);
  b.box(vec3(4.6, -2.8, 20.5), vec3(1.8, 2.6, 1.2), DARK_STRUCTURE_COLOR);
  b.box(vec3(2.2, -3.2, 17.5), vec3(1.4, 1.4, 1.4), STRUCTURE_COLOR);
  b.pad(vec3(4.9, -5.6, 18.2), vec3(1.6, 1.6, 1.6), 'padded');

  b.finalize(); // merge static geometry by material (draw-call reduction)
  b.group.scale.setScalar(SHIP_SCALE);
  return { group: b.group, colliders: b.colliders.map(scaleCollider) };
}

/**
 * Scene assembly: environment + symmetric lighting + dust motes.
 *
 * Lighting is deliberately directionless: ambient fill plus point lights at
 * chamber centres. No directional/"sky" light — light does not come from
 * "above" here, because there is no above.
 */
export interface BuiltScene {
  scene: THREE.Scene;
  colliders: readonly Collider[];
  /** Animated gravity-node visual (rotate each frame). */
  gravityNodeGroup: THREE.Group;
}

export function buildScene(): BuiltScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070c);
  scene.fog = new THREE.Fog(0x05070c, 60, 155);

  const environment = buildShipEnvironment();
  scene.add(environment.group);

  scene.add(new THREE.AmbientLight(0xffffff, 0.72));

  // Kept few on purpose: in a forward renderer every point light is
  // evaluated for every fragment. Ambient fill + unlit accent trim carry
  // the smaller chambers and tunnels; these give the big spaces depth.
  const lightPositions: readonly [number, number, number][] = [
    [0, 0, 0], // central chamber
    [30, 3, -4], // +X chamber
    [-27.5, -3, 4], // -X junction
    [-4, 30, 3], // +Y chamber
    [4, -27.5, -3], // -Y chamber
    [3, -4, 32.5], // +Z chamber
    [-3, 4, -33], // -Z end chamber
    [20.5, -4, 48.5], // hangar
    [45.5, 20, -4], // reactor annex
  ];
  for (const [x, y, z] of lightPositions) {
    const light = new THREE.PointLight(0xfff2e0, 650, 60, 2);
    light.position.set(x * SHIP_SCALE, y * SHIP_SCALE, z * SHIP_SCALE);
    scene.add(light);
  }

  // Dust motes: tiny static points that make drift/rotation perceptible
  // even in open space. Concentrated in and around the central chamber.
  const rand = seededRandom(987654);
  const dustCount = 900;
  const positions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    positions[i * 3] = (rand() - 0.5) * 34;
    positions[i * 3 + 1] = (rand() - 0.5) * 34;
    positions[i * 3 + 2] = (rand() - 0.5) * 34;
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const dust = new THREE.Points(
    dustGeometry,
    new THREE.PointsMaterial({
      color: 0xbfd4e6,
      size: 0.055,
      transparent: true,
      opacity: 0.55,
      sizeAttenuation: true,
    }),
  );
  scene.add(dust);

  // Artificial gravity node: glowing core + counter-rotating rings.
  const gravityNodeGroup = new THREE.Group();
  const [gx = 0, gy = 0, gz = 0] = worldData.gravityNode.position;
  gravityNodeGroup.position.set(gx, gy, gz);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(1.05, 32, 22),
    new THREE.MeshStandardMaterial({
      color: 0x2a1e05,
      emissive: 0xffb300,
      emissiveIntensity: 1.6,
      roughness: 0.35,
    }),
  );
  gravityNodeGroup.add(core);
  for (const [radius, tilt] of [[1.55, 0], [1.85, Math.PI / 3], [2.15, -Math.PI / 4]] as const) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.045, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xffd54f }),
    );
    ring.rotation.x = tilt;
    ring.name = 'gravity-ring';
    gravityNodeGroup.add(ring);
  }
  const nodeLight = new THREE.PointLight(0xffc266, 260, 26, 2);
  gravityNodeGroup.add(nodeLight);
  scene.add(gravityNodeGroup);

  const colliders: Collider[] = [
    ...environment.colliders,
    {
      kind: 'sphere',
      center: vec3(gx, gy, gz),
      radius: 1.1,
      surface: 'bouncy',
    },
  ];
  return { scene, colliders, gravityNodeGroup };
}


/**
 * Colliders only, no visuals — the authoritative server simulates the
 * exact same ship the client renders.
 */
export function buildColliders(): Collider[] {
  const environment = buildShipEnvironment(false);
  const [gx = 0, gy = 0, gz = 0] = worldData.gravityNode.position;
  return [
    ...environment.colliders,
    { kind: 'sphere', center: vec3(gx, gy, gz), radius: 1.1, surface: 'bouncy' },
  ];
}
