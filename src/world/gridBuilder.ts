/**
 * Grid-cell architecture prototype.
 *
 * The world is 1 m cells. You carve empty volumes (rooms, tunnels);
 * walls are generated on every face between an empty cell and a
 * non-empty one, built exactly once — adjacent rooms share faces, so
 * there are no overlapping/coplanar panels to flash. A doorway is a
 * set of wall faces removed (a "door block" spanning several cells,
 * hole offset wherever you like). Tunnels are just narrow carved
 * chains; a split is a chain that forks.
 *
 * Props (spheres, pads, labels, salvage) stay free-placed on top.
 */

import { vec3, type AxisIndex } from '../core/vec3';
import type { WorldBuilder } from './components';
import type { SurfaceType } from '../physics/colliders';
import { DIRECTIONS, type FaceId } from './materials';

export const CELL = 1;
const WALL = 0.3;

type CellKey = string;
const key = (x: number, y: number, z: number): CellKey => `${x},${y},${z}`;

const FACES: { face: FaceId; axis: AxisIndex; sign: 1 | -1; d: [number, number, number] }[] = [
  { face: 'px', axis: 0, sign: 1, d: [1, 0, 0] },
  { face: 'nx', axis: 0, sign: -1, d: [-1, 0, 0] },
  { face: 'py', axis: 1, sign: 1, d: [0, 1, 0] },
  { face: 'ny', axis: 1, sign: -1, d: [0, -1, 0] },
  { face: 'pz', axis: 2, sign: 1, d: [0, 0, 1] },
  { face: 'nz', axis: 2, sign: -1, d: [0, 0, -1] },
];

export class GridBuilder {
  private readonly empty = new Set<CellKey>();
  /** Wall faces to omit, keyed by the empty cell + face. */
  private readonly doorFaces = new Set<string>();
  /** Typed wall faces: key cell:face -> surface (bouncy/padded/boost). */
  private readonly surfaceFaces = new Map<string, SurfaceType>();

  /** Carve an empty box volume, cell coords [min, max) per axis. */
  carve(min: [number, number, number], max: [number, number, number]): this {
    for (let x = min[0]; x < max[0]; x++)
      for (let y = min[1]; y < max[1]; y++)
        for (let z = min[2]; z < max[2]; z++) this.empty.add(key(x, y, z));
    return this;
  }

  /**
   * Remove wall faces for a doorway. `cells` are the empty cells on one
   * side of the wall; the face is the side the hole opens through.
   * Span several cells for a door block; offset is wherever you put it.
   */
  door(cells: [number, number, number][], face: FaceId): this {
    for (const [x, y, z] of cells) this.doorFaces.add(`${key(x, y, z)}:${face}`);
    return this;
  }

  /** Door block helper: rectangular hole in a wall plane. */
  doorBlock(
    axis: AxisIndex,
    planeCoord: number,
    uRange: [number, number],
    vRange: [number, number],
    face: FaceId,
  ): this {
    const cells: [number, number, number][] = [];
    for (let u = uRange[0]; u < uRange[1]; u++)
      for (let v = vRange[0]; v < vRange[1]; v++) {
        const c: [number, number, number] = [0, 0, 0];
        c[axis] = planeCoord;
        const others = ([0, 1, 2] as AxisIndex[]).filter((a) => a !== axis);
        c[others[0] ?? 0] = u;
        c[others[1] ?? 0] = v;
        cells.push(c);
      }
    return this.door(cells, face);
  }

  /**
   * Type a rectangular patch of wall faces as a surface (bouncy /
   * padded / boost). The wall itself carries the texture + collision
   * response, facing the given direction — not a pad stuck on it.
   */
  surfaceBlock(
    axis: AxisIndex,
    planeCoord: number,
    uRange: [number, number],
    vRange: [number, number],
    face: FaceId,
    surface: Exclude<SurfaceType, 'panel'>,
  ): this {
    for (let u = uRange[0]; u < uRange[1]; u++)
      for (let v = vRange[0]; v < vRange[1]; v++) {
        const c: [number, number, number] = [0, 0, 0];
        c[axis] = planeCoord;
        const others = ([0, 1, 2] as AxisIndex[]).filter((a) => a !== axis);
        c[others[0] ?? 0] = u;
        c[others[1] ?? 0] = v;
        this.surfaceFaces.set(`${key(c[0], c[1], c[2])}:${face}`, surface);
      }
    return this;
  }

  /** Type every wall face of empty cells in a box (hazard course, dark maze). */
  surfaceRegion(
    min: [number, number, number],
    max: [number, number, number],
    surface: Exclude<SurfaceType, 'panel'>,
  ): this {
    for (let x = min[0]; x < max[0]; x++)
      for (let y = min[1]; y < max[1]; y++)
        for (let z = min[2]; z < max[2]; z++) {
          if (!this.empty.has(key(x, y, z))) continue;
          for (const { face } of FACES)
            this.surfaceFaces.set(`${key(x, y, z)}:${face}`, surface);
        }
    return this;
  }

  /** Generate wall panels + colliders into the world builder.
   * Coplanar adjacent panels merge into rectangles (greedy), so a big
   * flat wall is one panel/collider, not one per cell. */
  emptyCells(): [number, number, number][] {
    return [...this.empty].map((cellKey) => {
      const [x = 0, y = 0, z = 0] = cellKey.split(',').map(Number);
      return [x, y, z] as [number, number, number];
    });
  }

  build(b: WorldBuilder): void {
    // plane key -> set of "u,v" cells needing a panel
    const planes = new Map<string, { face: FaceId; axis: AxisIndex; sign: 1 | -1; coord: number; surface: SurfaceType; cells: Set<string> }>();
    for (const cellKey of this.empty) {
      const [x = 0, y = 0, z = 0] = cellKey.split(',').map(Number);
      const coords = [x, y, z];
      for (const { face, axis, sign, d } of FACES) {
        const neighbor = key(x + d[0], y + d[1], z + d[2]);
        if (this.empty.has(neighbor)) continue;
        if (this.doorFaces.has(`${cellKey}:${face}`)) continue;
        const planeCoord = (coords[axis] ?? 0) + (sign > 0 ? 1 : 0);
        const others = ([0, 1, 2] as AxisIndex[]).filter((a) => a !== axis);
        const u = coords[others[0] ?? 0] ?? 0;
        const v = coords[others[1] ?? 0] ?? 0;
        const surface = this.surfaceFaces.get(`${cellKey}:${face}`) ?? 'panel';
        const planeKey = `${axis}:${planeCoord}:${face}:${surface}`;
        let plane = planes.get(planeKey);
        if (!plane) {
          plane = { face, axis, sign, coord: planeCoord, surface, cells: new Set() };
          planes.set(planeKey, plane);
        }
        plane.cells.add(`${u},${v}`);
      }
    }

    for (const plane of planes.values()) {
      const others = ([0, 1, 2] as AxisIndex[]).filter((a) => a !== plane.axis);
      const remaining = new Set(plane.cells);
      while (remaining.size > 0) {
        const first = [...remaining][0] ?? '0,0';
        const [u0 = 0, v0 = 0] = first.split(',').map(Number);
        // Grow width along u, then height along v.
        let w = 1;
        while (remaining.has(`${u0 + w},${v0}`)) w++;
        let h = 1;
        grow: while (true) {
          for (let du = 0; du < w; du++) {
            if (!remaining.has(`${u0 + du},${v0 + h}`)) break grow;
          }
          h++;
        }
        for (let du = 0; du < w; du++)
          for (let dv = 0; dv < h; dv++) remaining.delete(`${u0 + du},${v0 + dv}`);
        const center: [number, number, number] = [0, 0, 0];
        const size: [number, number, number] = [CELL, CELL, CELL];
        center[plane.axis] = plane.coord;
        size[plane.axis] = WALL;
        center[others[0] ?? 0] = u0 + w / 2;
        size[others[0] ?? 0] = w * CELL;
        center[others[1] ?? 0] = v0 + h / 2;
        size[others[1] ?? 0] = h * CELL;
        b.box(
          vec3(center[0], center[1], center[2]),
          vec3(size[0], size[1], size[2]),
          DIRECTIONS[plane.face].wall,
          { edges: false, surface: plane.surface },
        );
      }
    }
  }
}
