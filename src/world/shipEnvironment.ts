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
  emptyCells: [number, number, number][];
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
  const g = new GridBuilder();

  // ------------------------------------------------------------------
  // Grid ship: 1 m cells, carved volumes, auto-walls built once per
  // face. Rooms are empty-cell clusters; tunnels are narrow carved
  // chains (bores); doorways between adjacent rooms are door blocks
  // (removed wall faces, offset wherever). Props sit on top.
  // Coordinates are cell units; SHIP_SCALE applies on top.
  // ------------------------------------------------------------------
  g
    // Central cargo bay: 16 m cube, bore out of every face.
    .carve([-8, -8, -8], [8, 8, 8])
    // +X amber: bore -> chamber -> engineering (gravity) -> reactor,
    // coolant loop below closing back to the chamber.
    .carve([8, 0, -5], [14, 3, -2])
    .carve([14, -5, -8], [22, 3, 0])
    .carve([16, 3, -5], [19, 8, -2])
    .carve([14, 8, -8], [22, 16, 0])
    .carve([22, 10, -5], [26, 13, -2])
    .carve([26, 8, -8], [34, 16, 0])
    .carve([26, 0, -8], [34, 8, 0])
    .carve([22, 0, -5], [26, 3, -2])
    .doorBlock(1, 8, [28, 31], [-5, -2], 'py')
    // -X cyan: bore -> crew junction, med bay adjacent, three branches,
    // life support below the far room.
    .carve([-14, -4, 1], [-8, -1, 4])
    .carve([-22, -8, 0], [-14, 0, 8])
    .carve([-22, -8, 8], [-14, 0, 16])
    .doorBlock(2, 7, [-19, -16], [-5, -2], 'pz')
    .carve([-28, -4, 2], [-22, -1, 5])
    .carve([-36, -8, 0], [-28, 0, 8])
    .carve([-36, -16, 0], [-28, -8, 8])
    .doorBlock(1, -9, [-34, -31], [2, 5], 'py')
    .carve([-19, -4, -6], [-16, -1, 0])
    .carve([-22, -8, -14], [-14, 0, -6])
    .carve([-19, 0, 2], [-16, 6, 5])
    .carve([-22, 6, 0], [-14, 12, 8])
    // Atrium loop: crew top -> atrium -> observation.
    .carve([-19, 12, 1], [-16, 14, 4])
    .carve([-22, 14, -4], [-14, 22, 4])
    .carve([-14, 16, -1], [-8, 19, 2])
    // +Y violet: bore -> observation, hydroponics adjacent, branch,
    // comms above the branch.
    .carve([-5, 8, 0], [-2, 14, 3])
    .carve([-8, 14, -4], [0, 22, 4])
    .carve([0, 14, -4], [8, 22, 4])
    .doorBlock(0, -1, [16, 19], [-1, 2], 'px')
    .carve([-5, 16, 4], [-2, 19, 8])
    .carve([-8, 14, 8], [0, 22, 16])
    .carve([-8, 22, 8], [0, 30, 16])
    .doorBlock(1, 21, [-6, -3], [10, 13], 'py')
    // -Y green: bore -> storage, workshop adjacent, branch.
    .carve([1, -14, -4], [4, -8, -1])
    .carve([0, -22, -8], [8, -14, 0])
    .carve([0, -22, 0], [8, -14, 8])
    .doorBlock(2, -1, [2, 5], [-19, -16], 'pz')
    .carve([-6, -19, -4], [0, -16, -1])
    .carve([-14, -22, -8], [-6, -14, 0])
    // +Z rose: bore -> spine junction (split to fuel depot, loop into
    // branch room) -> spine chamber -> branch -> hangar -> grid rooms.
    .carve([0, -5, 8], [3, -2, 14])
    .carve([0, -8, 14], [6, -2, 20])
    .carve([6, -5, 15], [12, -2, 18])
    .carve([12, -8, 12], [20, 0, 20])
    .doorBlock(2, 19, [14, 17], [-5, -2], 'pz')
    .carve([0, -8, 20], [8, 0, 28])
    .carve([8, -5, 22], [12, -2, 25])
    .carve([12, -8, 20], [20, 0, 28])
    .carve([14, -5, 28], [17, -2, 32])
    .carve([12, -8, 32], [24, 4, 44])
    .carve([17, -5, 44], [20, -2, 48])
    .carve([16, -8, 48], [24, 0, 56])
    .carve([24, -8, 48], [30, -2, 54])
    .doorBlock(0, 23, [-6, -4], [50, 52], 'px')
    .carve([18, 0, 50], [21, 4, 53])
    .carve([16, 4, 48], [24, 10, 56])
    // -Z blue: narrow bore -> junction (split to cargo hold, loop to
    // airlock) -> docking, airlock adjacent.
    .carve([-4, 1, -18], [-2, 3, -8])
    .carve([-6, -2, -24], [0, 6, -18])
    .carve([-4, 1, -28], [-1, 4, -24])
    .carve([-8, -2, -36], [0, 6, -28])
    .carve([-16, -2, -36], [-8, 6, -28])
    .doorBlock(0, -9, [1, 4], [-34, -31], 'px')
    .carve([-8, 1, -22], [-6, 4, -19])
    .carve([-16, -2, -24], [-8, 6, -16])
    .carve([-13, 1, -28], [-10, 4, -24])
    // Expansion: cavern above the loft, dark vault below storage,
    // dark bay beside the hangar, dark machine room behind engineering,
    // west wing off the spine junction looping to the cargo hold.
    .carve([18, 10, 50], [21, 14, 53])
    .carve([12, 14, 44], [28, 26, 60])
    .carve([2, -26, -5], [5, -22, -2])
    .carve([0, -34, -8], [8, -26, 0])
    .carve([0, -8, 32], [12, 4, 44])
    .doorBlock(0, 12, [-5, -2], [36, 39], 'nx')
    .carve([14, 8, -16], [22, 16, -8])
    .doorBlock(2, -8, [16, 19], [10, 13], 'nz')
    .carve([-6, -5, 15], [0, -2, 18])
    .carve([-14, -8, 12], [-6, 0, 20])
    .carve([-12, -2, -16], [-9, 1, 12])
    // ---- Expansion 2: second hub, gravity hall, hazard course,
    // dark identical hallways, maze rooms. ----
    // Second hub (Junction) east of the grid annex, two entrances in
    // the same shared wall face.
    .carve([30, -8, 44], [44, 6, 58])
    .doorBlock(0, 29, [-7, -5], [49, 52], 'px')
    .doorBlock(0, 29, [-4, -2], [49, 52], 'px')
    // Gravity hall above the hub; bore from hub and from the cavern.
    .carve([30, 10, 38], [46, 26, 54])
    .carve([35, 6, 46], [38, 10, 49])
    .carve([28, 18, 48], [30, 21, 51])
    // Hazard course south of the Dark Bay: three entrances in the
    // same wall face, lanes inside.
    .carve([0, -8, 48], [12, 4, 72])
    .carve([1, -5, 44], [3, -2, 48])
    .carve([5, -5, 44], [7, -2, 48])
    .carve([9, -5, 44], [11, -2, 48])
    // Dark identical hallways: uniform corridor grid west/south.
    .carve([-12, -5, 20], [-9, -2, 24])
    .carve([-30, -5, 24], [-6, -2, 27])
    .carve([-30, -5, 32], [-6, -2, 35])
    .carve([-30, -5, 40], [-6, -2, 43])
    .carve([-30, -5, 24], [-27, -2, 43])
    .carve([-20, -5, 24], [-17, -2, 43])
    .carve([-10, -5, 24], [-7, -2, 43])
    // Maze rooms east + below spine, loops back to hub/fuel depot.
    .carve([24, -8, 12], [32, 0, 20])
    .carve([20, -5, 14], [24, -2, 17])
    .carve([24, -8, 20], [34, 2, 32])
    .doorBlock(2, 19, [26, 29], [-5, -2], 'pz')
    .carve([30, -4, 32], [33, -1, 44])
    .carve([0, -16, 20], [8, -8, 28])
    .doorBlock(1, -8, [2, 5], [22, 25], 'ny')
    .carve([2, -14, 28], [5, -11, 36])
    .carve([0, -16, 36], [8, -8, 44])
    // Dark maze, upper layer (y 1..4) + shafts from the main layer.
    .carve([-28, 1, 25], [-8, 4, 28])
    .carve([-28, 1, 37], [-8, 4, 40])
    .carve([-28, 1, 25], [-25, 4, 40])
    .carve([-16, 1, 25], [-13, 4, 40])
    .carve([-27, -2, 25], [-24, 1, 28])
    .carve([-15, -2, 37], [-12, 1, 40])
    // Dark maze, lower layer (y -11..-8) + shafts down.
    .carve([-26, -11, 28], [-10, -8, 31])
    .carve([-26, -11, 40], [-10, -8, 43])
    .carve([-26, -11, 28], [-23, -8, 43])
    .carve([-25, -8, 28], [-22, -5, 31])
    .carve([-13, -8, 40], [-10, -5, 43])
    // Exterior airlock: bore out of the airlock's west wall, opening
    // to space (door faces removed on the outer end).
    .carve([-20, 0, -34], [-16, 3, -31])
    .doorBlock(0, -20, [0, 3], [-34, -31], 'nx')
    // Hazard + dark wall typing for whole regions.
    .surfaceRegion([0, -8, 48], [12, 4, 72], 'hazard')
    .surfaceRegion([-30, -11, 20], [-6, 4, 43], 'dark')
    // Surface walls: typed faces, texture + response from the wall.
    .surfaceBlock(2, -8, [-6, -1], [-5, 0], 'nz', 'bouncy')
    .surfaceBlock(0, 7, [-5, 0], [1, 6], 'px', 'bouncy')
    .surfaceBlock(2, 7, [-5, 0], [1, 6], 'pz', 'padded')
    .surfaceBlock(0, -8, [2, 7], [-5, 0], 'nx', 'padded')
    .surfaceBlock(1, -8, [-7, -4], [-3, 1], 'ny', 'boost')
    .surfaceBlock(1, 7, [2, 6], [-5, -1], 'py', 'boost')
    .surfaceBlock(0, 33, [10, 15], [-6, -1], 'px', 'boost')
    .surfaceBlock(1, -22, [1, 7], [-7, -1], 'ny', 'padded')
    .surfaceBlock(1, -22, [2, 7], [2, 7], 'ny', 'bouncy')
    .surfaceBlock(2, 27, [2, 7], [-6, -1], 'pz', 'boost')
    .surfaceBlock(1, -8, [15, 21], [35, 41], 'ny', 'boost')
    .surfaceBlock(1, 9, [18, 23], [50, 55], 'py', 'boost')
    .surfaceBlock(0, -16, [0, 5], [-34, -29], 'nx', 'padded');
  g.build(b);

  // ---- Props, pads, labels (free-placed inside the grid) ----
  // Cargo bay: beams along each axis, spheres, pads, crates.
  b.box(vec3(0, 5, 0), vec3(16, 0.7, 0.7), STRUCTURE_COLOR);
  b.box(vec3(5, 0, -5), vec3(0.7, 16, 0.7), STRUCTURE_COLOR);
  b.box(vec3(-5, -5, 0), vec3(0.7, 0.7, 16), STRUCTURE_COLOR);
  b.sphere(vec3(-4, 3, -4), 1.5, STRUCTURE_COLOR, DIRECTIONS.nz.accent, 'bouncy');
  b.sphere(vec3(4, -3, 4), 1.2, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'padded');
  b.box(vec3(6, -6, -6), vec3(3, 3, 3), DARK_STRUCTURE_COLOR);
  b.box(vec3(-6, 6, 6), vec3(2.4, 2.4, 2.4), DARK_STRUCTURE_COLOR);
  b.label('CARGO BAY', vec3(0, 6.5, -7.8), 'nz', DIRECTIONS.nz.accent, 6);

  // +X sections.
  b.sphere(vec3(20, -3, -6), 1.4, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'bouncy');
  b.label('ENGINEERING', vec3(18, 15.2, -7.8), 'nz', DIRECTIONS.py.accent);
  b.label('GRAVITY NODE', vec3(21.8, 10, -4), 'px', 0xffd54f, 4);
  b.sphere(vec3(30, 12, -4), 1.8, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'bouncy');
  b.label('REACTOR ANNEX', vec3(30, 15.2, -7.8), 'nz', DIRECTIONS.px.accent);
  b.box(vec3(30, 4, -4), vec3(0.7, 8, 0.7), STRUCTURE_COLOR);
  b.label('COOLANT LOOP', vec3(30, 7.2, -7.8), 'nz', DIRECTIONS.px.accent);

  // -X sections.
  b.label('CREW', vec3(-18, -1.2, 0.2), 'nz', DIRECTIONS.nx.accent);
  b.box(vec3(-20, -4, 12), vec3(2.6, 0.6, 1.4), STRUCTURE_COLOR);
  b.box(vec3(-16, -4, 12), vec3(2.6, 0.6, 1.4), STRUCTURE_COLOR);
  b.label('MED BAY', vec3(-18, -1.2, 15.8), 'pz', DIRECTIONS.nx.accent);
  b.sphere(vec3(-32, -4, 4), 2.1, STRUCTURE_COLOR, DIRECTIONS.nx.accent);
  b.box(vec3(-32, -12, 4), vec3(0.7, 0.7, 5), STRUCTURE_COLOR);
  b.label('LIFE SUPPORT', vec3(-32, -9.2, 0.2), 'nz', DIRECTIONS.ny.accent);
  b.box(vec3(-18, -6, -10), vec3(0.6, 4, 0.6), STRUCTURE_COLOR);
  b.frameGate(vec3(-18, 9, 4), 0, 3.6, DIRECTIONS.py.accent);
  b.sphere(vec3(-18, 18, 0), 1.9, STRUCTURE_COLOR, DIRECTIONS.py.accent, 'bouncy');
  b.label('ATRIUM', vec3(-18, 21.2, -3.8), 'nz', DIRECTIONS.py.accent);

  // +Y sections.
  b.frameGate(vec3(-4, 18, 0), 1, 5, DIRECTIONS.py.accent);
  b.sphere(vec3(-6, 20, -2), 1.1, STRUCTURE_COLOR, DIRECTIONS.py.accent);
  b.label('OBSERVATION', vec3(-4, 21.2, -3.8), 'nz', DIRECTIONS.py.accent);
  b.box(vec3(4, 15.5, 0), vec3(6, 0.5, 1.8), STRUCTURE_COLOR);
  b.box(vec3(4, 20.5, 0), vec3(6, 0.5, 1.8), STRUCTURE_COLOR);
  b.sphere(vec3(6, 18, 2), 1.2, STRUCTURE_COLOR, DIRECTIONS.py.accent, 'bouncy');
  b.label('HYDROPONICS', vec3(4, 21.2, -3.8), 'nz', DIRECTIONS.py.accent);
  b.box(vec3(-4, 18, 12), vec3(4.5, 0.6, 0.6), STRUCTURE_COLOR);
  b.frameGate(vec3(-4, 26, 12), 1, 4.5, DIRECTIONS.py.accent);
  b.label('COMMS', vec3(-4, 29.2, 8.2), 'nz', DIRECTIONS.py.accent);

  // -Y sections.
  b.sphere(vec3(6, -16, -5), 1.6, STRUCTURE_COLOR, DIRECTIONS.ny.accent, 'padded');
  b.label('STORAGE', vec3(4, -15.2, -7.8), 'nz', DIRECTIONS.ny.accent);
  b.box(vec3(2, -20, 5), vec3(2.2, 2.2, 2.2), DARK_STRUCTURE_COLOR);
  b.frameGate(vec3(4, -18, 4), 2, 4, DIRECTIONS.ny.accent);
  b.label('WORKSHOP', vec3(4, -15.2, 7.8), 'pz', DIRECTIONS.ny.accent);
  b.frameGate(vec3(-10, -18, -4), 2, 3.6, DIRECTIONS.ny.accent);

  // +Z sections.
  b.box(vec3(2, -4, 24), vec3(0.7, 7, 0.7), STRUCTURE_COLOR);
  b.sphere(vec3(6, -6, 26), 1.2, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.label('SPINE', vec3(4, -1.2, 20.2), 'nz', DIRECTIONS.pz.accent);
  b.box(vec3(16, -4, 16), vec3(0.7, 0.7, 5), STRUCTURE_COLOR);
  b.label('FUEL DEPOT', vec3(16, -1.2, 12.2), 'nz', DIRECTIONS.pz.accent);
  b.sphere(vec3(16, -4, 24), 1.7, STRUCTURE_COLOR, DIRECTIONS.px.accent);
  b.box(vec3(18, -2, 38), vec3(12, 0.7, 0.7), STRUCTURE_COLOR);
  b.box(vec3(18, -2, 38), vec3(0.7, 12, 0.7), STRUCTURE_COLOR);
  b.sphere(vec3(15, 1, 41), 1.4, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.label('HANGAR', vec3(18, 3.2, 32.2), 'nz', DIRECTIONS.pz.accent, 5);
  b.sphere(vec3(20, -4, 52), 1.4, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.label('GRID WING', vec3(20, -1.2, 55.8), 'pz', DIRECTIONS.pz.accent);
  b.box(vec3(27, -5, 51), vec3(1.8, 1.8, 1.8), DARK_STRUCTURE_COLOR);
  b.label('GRID ANNEX', vec3(27, -2.8, 53.8), 'pz', DIRECTIONS.px.accent);
  b.frameGate(vec3(20, 7, 52), 1, 4.5, DIRECTIONS.py.accent);
  b.label('GRID LOFT', vec3(20, 9.2, 55.8), 'pz', DIRECTIONS.py.accent);

  // -Z sections.
  b.frameGate(vec3(-4, 2, -32), 2, 4, DIRECTIONS.nz.accent);
  b.label('DOCKING', vec3(-4, 5.2, -35.8), 'nz', DIRECTIONS.nz.accent);
  b.label('AIRLOCK', vec3(-12, 5.2, -35.8), 'nz', DIRECTIONS.nx.accent);
  b.box(vec3(-14, 4, -21), vec3(2, 2, 2), DARK_STRUCTURE_COLOR);
  b.label('CARGO HOLD', vec3(-12, 5.2, -23.8), 'nz', DIRECTIONS.nz.accent);

  // Expansion dressing.
  b.sphere(vec3(20, 20, 52), 2.6, STRUCTURE_COLOR, DIRECTIONS.py.accent, 'bouncy');
  b.box(vec3(20, 20, 52), vec3(16, 0.8, 0.8), STRUCTURE_COLOR);
  b.label('CAVERN', vec3(20, 25.2, 44.2), 'nz', DIRECTIONS.py.accent, 6);
  b.box(vec3(4, -30, -4), vec3(8, 0.7, 0.7), DARK_STRUCTURE_COLOR);
  b.label('VAULT', vec3(4, -27.2, -7.8), 'nz', DIRECTIONS.ny.accent);
  b.box(vec3(6, -2, 38), vec3(0.8, 12, 0.8), DARK_STRUCTURE_COLOR);
  b.label('DARK BAY', vec3(6, 3.2, 32.2), 'nz', DIRECTIONS.pz.accent);
  b.box(vec3(18, 12, -12), vec3(8, 0.8, 0.8), DARK_STRUCTURE_COLOR);
  b.label('MACHINE ROOM', vec3(18, 15.2, -15.8), 'nz', DIRECTIONS.nz.accent);
  b.sphere(vec3(-10, -4, 16), 1.5, STRUCTURE_COLOR, DIRECTIONS.nx.accent, 'bouncy');
  b.label('WEST WING', vec3(-10, -1.2, 12.2), 'nz', DIRECTIONS.nx.accent);

  // ---- Obstacle clusters + new-area dressing ----
  // Hazard course barriers (hazard surface: touch = destroyed).
  b.box(vec3(3, -2, 56), vec3(6, 8, 0.8), 0xffffff, { surface: 'hazard', edges: false });
  b.box(vec3(9, -2, 62), vec3(6, 8, 0.8), 0xffffff, { surface: 'hazard', edges: false });
  b.box(vec3(6, 1, 68), vec3(12, 6, 0.8), 0xffffff, { surface: 'hazard', edges: false });
  b.sphere(vec3(6, -4, 59), 1.3, STRUCTURE_COLOR, 0xe53935, 'hazard');
  b.sphere(vec3(3, 0, 65), 1.1, STRUCTURE_COLOR, 0xe53935, 'hazard');
  // Junction hub: pillar cluster + gates + sphere chain.
  b.box(vec3(34, -1, 48), vec3(1, 14, 1), STRUCTURE_COLOR);
  b.box(vec3(40, -1, 54), vec3(1, 14, 1), STRUCTURE_COLOR);
  b.box(vec3(37, -1, 51), vec3(8, 1, 1), STRUCTURE_COLOR);
  b.frameGate(vec3(37, -1, 51), 2, 6, DIRECTIONS.pz.accent);
  b.sphere(vec3(32, 3, 56), 1.2, STRUCTURE_COLOR, DIRECTIONS.pz.accent, 'bouncy');
  b.sphere(vec3(42, -5, 46), 1.4, STRUCTURE_COLOR, DIRECTIONS.px.accent);
  // Gravity hall slalom pillars.
  b.box(vec3(34, 18, 46), vec3(0.9, 16, 0.9), STRUCTURE_COLOR);
  b.box(vec3(42, 18, 46), vec3(0.9, 16, 0.9), STRUCTURE_COLOR);
  b.frameGate(vec3(38, 18, 50), 0, 5, DIRECTIONS.py.accent);
  // Cargo bay + cavern + hangar clusters (less lonely).
  b.frameGate(vec3(-3, -3, 3), 0, 4.5, DIRECTIONS.nx.accent);
  b.box(vec3(3, 4, -3), vec3(0.8, 6, 0.8), STRUCTURE_COLOR);
  b.sphere(vec3(16, 22, 56), 1.3, STRUCTURE_COLOR, DIRECTIONS.py.accent, 'bouncy');
  b.sphere(vec3(24, 16, 48), 1.1, STRUCTURE_COLOR, DIRECTIONS.px.accent);
  b.box(vec3(20, 18, 58), vec3(10, 0.8, 0.8), STRUCTURE_COLOR);
  b.frameGate(vec3(18, -2, 42), 2, 5.5, DIRECTIONS.pz.accent);
  b.box(vec3(14, -6, 36), vec3(0.9, 5, 0.9), STRUCTURE_COLOR);
  b.box(vec3(22, 2, 36), vec3(0.9, 5, 0.9), STRUCTURE_COLOR);
  // Maze rooms dressing.
  b.sphere(vec3(28, -4, 16), 1.5, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'bouncy');
  b.frameGate(vec3(29, -3, 26), 1, 5, DIRECTIONS.pz.accent);
  b.box(vec3(4, -12, 40), vec3(1, 8, 1), STRUCTURE_COLOR);

  // ---- Exterior: floating modules around the hull ----
  b.box(vec3(-34, 6, -40), vec3(10, 8, 10), STRUCTURE_COLOR);
  b.box(vec3(-34, 6, -40), vec3(12, 1, 1), DIRECTIONS.nx.accent, { accent: true, solid: false });
  b.frameGate(vec3(-28, 2, -32), 0, 7, DIRECTIONS.nx.accent);
  b.sphere(vec3(-40, -6, -24), 3, STRUCTURE_COLOR, DIRECTIONS.nz.accent, 'bouncy');
  b.box(vec3(-26, 14, -48), vec3(1.2, 18, 1.2), STRUCTURE_COLOR);
  b.box(vec3(-26, 20, -48), vec3(8, 1, 1), STRUCTURE_COLOR);
  b.box(vec3(-48, 2, -44), vec3(6, 14, 6), STRUCTURE_COLOR);
  b.frameGate(vec3(-42, 10, -36), 1, 6, DIRECTIONS.py.accent);
  b.sphere(vec3(-30, -12, -44), 2, STRUCTURE_COLOR, DIRECTIONS.ny.accent);
  b.box(vec3(-20, -16, -30), vec3(14, 1, 1), STRUCTURE_COLOR);

  // Far derelict: 田-shaped frame station, found by drifting out.
  const dx = -180, dy = 60, dz = -160;
  b.box(vec3(dx, dy + 14, dz), vec3(30, 1.4, 1.4), STRUCTURE_COLOR);
  b.box(vec3(dx, dy - 14, dz), vec3(30, 1.4, 1.4), STRUCTURE_COLOR);
  b.box(vec3(dx - 14, dy, dz), vec3(1.4, 30, 1.4), STRUCTURE_COLOR);
  b.box(vec3(dx + 14, dy, dz), vec3(1.4, 30, 1.4), STRUCTURE_COLOR);
  b.box(vec3(dx, dy, dz), vec3(30, 1.1, 1.1), STRUCTURE_COLOR);
  b.box(vec3(dx, dy, dz), vec3(1.1, 30, 1.1), STRUCTURE_COLOR);
  b.sphere(vec3(dx, dy, dz), 2.2, STRUCTURE_COLOR, 0xffd54f, 'bouncy');
  b.frameGate(vec3(dx, dy + 7, dz), 2, 8, 0xffd54f);
  b.box(vec3(dx + 20, dy - 8, dz + 6), vec3(8, 6, 8), STRUCTURE_COLOR);

  // Sector 2 (reached via drift transition): module cluster.
  const sx = 430, sy = -80, sz = 260;
  b.box(vec3(sx, sy, sz), vec3(16, 12, 16), STRUCTURE_COLOR);
  b.box(vec3(sx + 18, sy + 6, sz - 10), vec3(8, 8, 8), STRUCTURE_COLOR);
  b.box(vec3(sx - 16, sy - 8, sz + 12), vec3(10, 6, 10), STRUCTURE_COLOR);
  b.sphere(vec3(sx + 10, sy - 12, sz + 14), 3.4, STRUCTURE_COLOR, DIRECTIONS.px.accent, 'bouncy');
  b.frameGate(vec3(sx, sy + 12, sz), 1, 9, DIRECTIONS.py.accent);
  b.box(vec3(sx, sy + 22, sz), vec3(1.2, 20, 1.2), STRUCTURE_COLOR);
  b.box(vec3(sx - 24, sy + 10, sz - 16), vec3(6, 16, 6), STRUCTURE_COLOR);

  b.finalize();
  b.group.scale.setScalar(SHIP_SCALE);
  return { group: b.group, colliders: b.colliders.map(scaleCollider), emptyCells: g.emptyCells() };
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
  checkpointBeacons: Map<string, THREE.Mesh>;
}

export function buildScene(): BuiltScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070c);
  scene.fog = new THREE.Fog(0x05070c, 350, 1600);

  const environment = buildShipEnvironment();
  environment.group.traverse((obj) => { obj.frustumCulled = false; });
  scene.add(environment.group);

  scene.add(new THREE.AmbientLight(0xffffff, 0.32));

  // Kept few on purpose: in a forward renderer every point light is
  // evaluated for every fragment. Ambient fill + unlit accent trim carry
  // the smaller chambers and tunnels; these give the big spaces depth.
  const lightPositions: readonly [number, number, number][] = [
    [0, 0, 0],
    [18, -1, -4],
    [-18, -4, 4],
    [-4, 18, 0],
    [4, -18, -4],
    [4, -4, 24],
    [18, -2, 38],
    [20, 20, 52],
    [37, -1, 51],
    [38, 18, 46],
  ];
  for (const [x, y, z] of lightPositions) {
    const light = new THREE.PointLight(0xfff2e0, 620, 34, 2);
    light.position.set(x * SHIP_SCALE, y * SHIP_SCALE, z * SHIP_SCALE);
    scene.add(light);
  }

  // Dust motes: tiny static points that make drift/rotation perceptible
  // even in open space. Concentrated in and around the central chamber.
  const rand = seededRandom(987654);
  // Dust only inside carved rooms/tunnels — sampled from empty cells,
  // so none drifts outside the hull or inside walls.
  const cells = environment.emptyCells;
  const dustCount = 2600;
  const positions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    const cell = cells[Math.floor(rand() * cells.length)] ?? [0, 0, 0];
    positions[i * 3] = (cell[0] + rand()) * SHIP_SCALE;
    positions[i * 3 + 1] = (cell[1] + rand()) * SHIP_SCALE;
    positions[i * 3 + 2] = (cell[2] + rand()) * SHIP_SCALE;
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
  dust.name = 'dust';
  scene.add(dust);

  // Stars: far shell of points, visible outside (and through the airlock).
  const starCount = 9000;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const radius = 380;
    starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = radius * Math.cos(phi);
    starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starColors = new Float32Array(starCount * 3);
  const palette = [
    [0.87, 0.92, 1], [1, 0.95, 0.85], [0.75, 0.85, 1], [1, 0.85, 0.7], [1, 1, 1],
  ];
  for (let i = 0; i < starCount; i++) {
    const color = palette[Math.floor(rand() * palette.length)] ?? [1, 1, 1];
    const brightness = 0.12 + rand() * 0.45;
    starColors[i * 3] = (color[0] ?? 1) * brightness;
    starColors[i * 3 + 1] = (color[1] ?? 1) * brightness;
    starColors[i * 3 + 2] = (color[2] ?? 1) * brightness;
  }
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starCanvas = document.createElement('canvas');
  starCanvas.width = 64;
  starCanvas.height = 64;
  const starCtx = starCanvas.getContext('2d');
  if (starCtx) {
    const gradient = starCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.85)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    starCtx.fillStyle = gradient;
    starCtx.fillRect(0, 0, 64, 64);
  }
  const stars = new THREE.Points(
    starGeometry,
    new THREE.PointsMaterial({
      size: 2.0, sizeAttenuation: false, vertexColors: true,
      map: new THREE.CanvasTexture(starCanvas),
      transparent: true, depthWrite: false, depthTest: true, fog: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  // Constellations: brighter pattern stars with faint connecting lines.
  const sky = new THREE.Group();
  sky.name = 'sky';
  sky.add(stars);
  // Milky Way: dense faint band along a great circle.
  const bandCount = 7000;
  const bandPositions = new Float32Array(bandCount * 3);
  const bandColors = new Float32Array(bandCount * 3);
  const bandNormal = new THREE.Vector3(0.42, 0.78, 0.46).normalize();
  const bandU = new THREE.Vector3(1, 0, 0).cross(bandNormal).normalize();
  const bandV = bandNormal.clone().cross(bandU).normalize();
  for (let i = 0; i < bandCount; i++) {
    const angle = rand() * Math.PI * 2;
    const spread = (rand() + rand() + rand() - 1.5) / 1.5 * 0.16;
    const dir = bandU.clone().multiplyScalar(Math.cos(angle))
      .addScaledVector(bandV, Math.sin(angle))
      .addScaledVector(bandNormal, spread).normalize();
    bandPositions[i * 3] = dir.x * 378;
    bandPositions[i * 3 + 1] = dir.y * 378;
    bandPositions[i * 3 + 2] = dir.z * 378;
    const b = 0.05 + rand() * 0.22;
    bandColors[i * 3] = b * 0.9;
    bandColors[i * 3 + 1] = b * 0.95;
    bandColors[i * 3 + 2] = b * 1.1;
  }
  const bandGeo = new THREE.BufferGeometry();
  bandGeo.setAttribute('position', new THREE.BufferAttribute(bandPositions, 3));
  bandGeo.setAttribute('color', new THREE.BufferAttribute(bandColors, 3));
  const band = new THREE.Points(bandGeo, new THREE.PointsMaterial({
    size: 2.4, sizeAttenuation: false, vertexColors: true,
    map: new THREE.CanvasTexture(starCanvas),
    transparent: true, depthWrite: false, fog: false,
    blending: THREE.AdditiveBlending,
  }));
  band.frustumCulled = false;
  sky.add(band);
  const constellationDefs: [number, number][][] = [
    [[0,0],[0.06,0.03],[0.12,0.02],[0.16,-0.04],[0.22,-0.02],[0.28,0.04]],
    [[0,0],[0.05,-0.06],[0.11,-0.05],[0.15,0.02],[0.2,0.01]],
    [[0,0.08],[0.04,0.02],[0.08,-0.05],[0.13,-0.02],[0.17,0.05],[0.21,0.03],[0.25,-0.03]],
    [[0,0],[0.07,0.05],[0.13,0.03],[0.18,-0.03]],
    [[0,-0.06],[0.06,0],[0.1,0.07],[0.16,0.04],[0.22,0.08]],
  ];
  for (const def of constellationDefs) {
    const baseTheta = rand() * Math.PI * 2;
    const basePhi = Math.acos(2 * rand() - 1);
    const points: THREE.Vector3[] = [];
    for (const [du, dv] of def) {
      const theta = baseTheta + (du ?? 0);
      const phi = Math.max(0.15, Math.min(Math.PI - 0.15, basePhi + (dv ?? 0)));
      points.push(new THREE.Vector3(
        375 * Math.sin(phi) * Math.cos(theta),
        375 * Math.cos(phi),
        375 * Math.sin(phi) * Math.sin(theta),
      ));
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({
      color: 0x5a7aa8, transparent: true, opacity: 0.35, fog: false,
    }));
    line.frustumCulled = false;
    sky.add(line);
    const brightGeo = new THREE.BufferGeometry().setFromPoints(points);
    const bright = new THREE.Points(brightGeo, new THREE.PointsMaterial({
      size: 4, sizeAttenuation: false, color: 0xeaf2ff,
      map: new THREE.CanvasTexture(starCanvas),
      transparent: true, depthWrite: false, fog: false,
      blending: THREE.AdditiveBlending,
    }));
    bright.frustumCulled = false;
    sky.add(bright);
  }
  // Distant planets: banded spheres on the sky shell.
  const planetDefs: [number, number, number, number][] = [
    [0.7, 1.1, 5.5, 0xc9a06a], [2.6, 2.0, 4, 0x7aa8c9],
    [4.4, 0.8, 7.5, 0xa87a9a], [5.5, 2.4, 3, 0x8ac9a8],
  ];
  for (const [theta, phi, radius, color] of planetDefs) {
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 32, 24),
      new THREE.MeshBasicMaterial({ color, fog: false }),
    );
    planet.position.set(
      360 * Math.sin(phi) * Math.cos(theta),
      360 * Math.cos(phi),
      360 * Math.sin(phi) * Math.sin(theta),
    );
    const shade = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.01, 32, 24),
      new THREE.MeshBasicMaterial({
        color: 0x05070c, transparent: true, opacity: 0.55, fog: false,
      }),
    );
    shade.position.copy(planet.position).multiplyScalar(0.995);
    shade.position.x += radius * 0.55;
    sky.add(planet, shade);
    if (radius > 6.5) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius * 1.4, radius * 2.1, 48),
        new THREE.MeshBasicMaterial({
          color: 0xd8c9a8, transparent: true, opacity: 0.4,
          side: THREE.DoubleSide, fog: false,
        }),
      );
      ring.position.copy(planet.position);
      ring.rotation.set(1.1, 0.4, 0);
      sky.add(ring);
    }
  }
  // Nebulas: soft additive colour clouds.
  const nebulaCanvas = document.createElement('canvas');
  nebulaCanvas.width = 256;
  nebulaCanvas.height = 256;
  const nebCtx = nebulaCanvas.getContext('2d');
  if (nebCtx) {
    for (let i = 0; i < 26; i++) {
      const x = 60 + rand() * 136;
      const y = 60 + rand() * 136;
      const r = 24 + rand() * 56;
      const grad = nebCtx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.16)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      nebCtx.fillStyle = grad;
      nebCtx.fillRect(0, 0, 256, 256);
    }
  }
  const nebulaTexture = new THREE.CanvasTexture(nebulaCanvas);
  const nebulaDefs: [number, number, number, number][] = [
    [1.4, 1.5, 110, 0x6a4a9a], [3.8, 1.0, 90, 0x2a6a8a],
    [5.9, 1.9, 130, 0x9a4a6a], [2.2, 2.6, 80, 0x3a7a6a],
  ];
  for (const [theta, phi, size, color] of nebulaDefs) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: nebulaTexture, color, transparent: true, opacity: 0.32,
      depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    sprite.position.set(
      370 * Math.sin(phi) * Math.cos(theta),
      370 * Math.cos(phi),
      370 * Math.sin(phi) * Math.sin(theta),
    );
    sprite.scale.set(size, size * 0.7, 1);
    sky.add(sprite);
  }
  stars.name = 'stars';
  stars.frustumCulled = false;
  stars.renderOrder = -1;
  scene.add(sky);
  const exteriorLight = new THREE.PointLight(0xcfe4ff, 900, 160, 1.6);
  exteriorLight.position.set(-50, 30, -60);
  scene.add(exteriorLight);
  const derelictLight = new THREE.PointLight(0xffd54f, 1200, 220, 1.5);
  derelictLight.position.set(-252, 84, -224);
  scene.add(derelictLight);
  const sectorLight = new THREE.PointLight(0x9fd8ff, 1400, 260, 1.5);
  sectorLight.position.set(602, -80, 364);
  scene.add(sectorLight);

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

  const checkpointBeacons = new Map<string, THREE.Mesh>();
  // Spawn checkpoint beacons: white-blue orb + ring.
  for (const checkpoint of worldData.spawnCheckpoints) {
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.9 }),
    );
    beacon.position.set(
      checkpoint.position[0] ?? 0,
      checkpoint.position[1] ?? 0,
      checkpoint.position[2] ?? 0,
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.85, 0.045, 8, 40),
      new THREE.MeshBasicMaterial({ color: 0x4fc3f7 }),
    );
    ring.rotation.x = Math.PI / 2;
    beacon.add(ring);
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 20, 14),
      new THREE.MeshBasicMaterial({
        color: 0x4fc3f7,
        transparent: true,
        opacity: 0.15,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    beacon.add(halo);
    checkpointBeacons.set(checkpoint.name, beacon);
    scene.add(beacon);
  }

  // Gravity hall balls: colour by strength, cyan = repulsive.
  for (const node of worldData.gravityNodes) {
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 28, 20),
      new THREE.MeshStandardMaterial({
        color: 0x111111,
        emissive: node.color,
        emissiveIntensity: 1.1,
        roughness: 0.35,
      }),
    );
    ball.position.set(node.position[0] ?? 0, node.position[1] ?? 0, node.position[2] ?? 0);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.35, 0.04, 8, 48),
      new THREE.MeshBasicMaterial({ color: node.color }),
    );
    ring.rotation.x = Math.PI / 3;
    ball.add(ring);
    scene.add(ball);
  }

  const colliders: Collider[] = [
    ...environment.colliders,
    {
      kind: 'sphere',
      center: vec3(gx, gy, gz),
      radius: 1.1,
      surface: 'bouncy',
    },
    ...worldData.gravityNodes.map((node) => ({
      kind: 'sphere' as const,
      center: vec3(node.position[0] ?? 0, node.position[1] ?? 0, node.position[2] ?? 0),
      radius: 0.95,
      surface: 'bouncy' as const,
    })),
  ];
  return { scene, colliders, gravityNodeGroup, checkpointBeacons };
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
    ...worldData.gravityNodes.map((node) => ({
      kind: 'sphere' as const,
      center: vec3(node.position[0] ?? 0, node.position[1] ?? 0, node.position[2] ?? 0),
      radius: 0.95,
      surface: 'bouncy' as const,
    })),
  ];
}
