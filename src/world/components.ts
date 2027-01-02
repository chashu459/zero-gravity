/**
 * Reusable environment components: boxes, rooms with openings, tunnels,
 * frame gates, and sphere obstacles.
 *
 * Every solid component registers a matching collider with the builder, so
 * visuals and collision can never drift apart. Rooms/tunnels are assembled
 * from wall panels (boxes); an opening is simply the absence of panel where
 * the hole is, framed by accent trim.
 *
 * Face frames: each room face has a normal axis and two in-plane axes
 * (u, v). Openings are positioned in u/v coordinates relative to the face
 * centre. All six faces are treated identically — no face is a floor.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { vec3, type AxisIndex, type Vec3 } from '../core/vec3';
import {
  aabbFromCenterSize,
  type Collider,
  type SurfaceType,
} from '../physics/colliders';
import {
  accentMaterial,
  panelMaterial,
  labelMaterial,
  signMaterial,
  surfaceMaterial,
  DIRECTIONS,
  type DirectionIdentity,
  type FaceId,
} from './materials';

export const WALL_THICKNESS = 0.6;

interface FaceFrame {
  axis: AxisIndex;
  sign: 1 | -1;
  uAxis: AxisIndex;
  vAxis: AxisIndex;
}

export const FACE_FRAMES: Record<FaceId, FaceFrame> = {
  px: { axis: 0, sign: 1, uAxis: 2, vAxis: 1 },
  nx: { axis: 0, sign: -1, uAxis: 2, vAxis: 1 },
  py: { axis: 1, sign: 1, uAxis: 0, vAxis: 2 },
  ny: { axis: 1, sign: -1, uAxis: 0, vAxis: 2 },
  pz: { axis: 2, sign: 1, uAxis: 0, vAxis: 1 },
  nz: { axis: 2, sign: -1, uAxis: 0, vAxis: 1 },
};

const FACE_IDS: Record<AxisIndex, { positive: FaceId; negative: FaceId }> = {
  0: { positive: 'px', negative: 'nx' },
  1: { positive: 'py', negative: 'ny' },
  2: { positive: 'pz', negative: 'nz' },
};

export const faceIdFor = (axis: AxisIndex, sign: 1 | -1): FaceId =>
  sign > 0 ? FACE_IDS[axis].positive : FACE_IDS[axis].negative;

/** Shared edge-outline material (shared so outlines merge into one draw). */
const EDGE_MATERIAL = new THREE.LineBasicMaterial({
  color: 0x141a21,
  transparent: true,
  opacity: 0.35,
});

/** Builds a Vec3 from per-axis coordinates. */
const fromAxes = (coords: readonly [number, number, number]): Vec3 =>
  vec3(coords[0], coords[1], coords[2]);

const axisUnitVec = (axis: AxisIndex, sign: number): THREE.Vector3 => {
  const v = new THREE.Vector3();
  v.setComponent(axis, sign);
  return v;
};

export interface OpeningSpec {
  face: FaceId;
  /** Offset from face centre along the face's u axis. */
  u: number;
  /** Offset from face centre along the face's v axis. */
  v: number;
  width: number;
  height: number;
  /** Accent trim + direction sign around the opening. Default true. */
  marked?: boolean;
}

export interface RoomSpec {
  center: Vec3;
  /** Interior dimensions. Walls sit outside these bounds. */
  size: Vec3;
  openings?: readonly OpeningSpec[];
  wallThickness?: number;
  /** Faces to not build — for room-to-room shared walls, where the
   * neighbour already built the wall. Building both puts two coplanar
   * panels in the same plane, which z-fights/flashes. */
  omitFaces?: readonly FaceId[];
}

export interface TunnelSpec {
  axis: AxisIndex;
  /** Midpoint of the tunnel's interior volume. */
  center: Vec3;
  length: number;
  /** Interior cross-section along the tunnel's u axis. */
  width: number;
  /** Interior cross-section along the tunnel's v axis. */
  height: number;
  /** Direction identity used for guide strips/rings (direction of travel). */
  identity: DirectionIdentity;
  /** Spacing of accent ring frames; 0 disables. Default 4. */
  ringEvery?: number;
  /** Surface type of the ring frames. Default 'panel'. */
  ringSurface?: SurfaceType;
  wallThickness?: number;
}

/** Cross-section axes for a tunnel along `axis` (matches face frames). */
const tunnelAxes = (axis: AxisIndex): { uAxis: AxisIndex; vAxis: AxisIndex } =>
  axis === 0 ? { uAxis: 2, vAxis: 1 } : axis === 1 ? { uAxis: 0, vAxis: 2 } : { uAxis: 0, vAxis: 1 };

export class WorldBuilder {
  readonly group = new THREE.Group();
  readonly colliders: Collider[] = [];

  /**
   * `visuals: false` builds colliders only (no meshes/materials/canvas) —
   * the authoritative server uses this to simulate the exact same ship.
   */
  constructor(private readonly visuals = true) {}

  /** Axis-aligned box. Registers an AABB collider unless `solid: false`. */
  box(
    center: Vec3,
    size: Vec3,
    color: number,
    options: { solid?: boolean; accent?: boolean; edges?: boolean; surface?: SurfaceType } = {},
  ): THREE.Mesh {
    if (!this.visuals) {
      if (options.solid !== false) {
        this.colliders.push(aabbFromCenterSize(center, size, options.surface ?? 'panel'));
      }
      return new THREE.Mesh();
    }
    const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
    const surface = options.surface ?? 'panel';
    const faceMaterial = (w: number, h: number) =>
      surface === 'panel' ? panelMaterial(color, w, h) : surfaceMaterial(surface, w, h);
    const materials = options.accent
      ? accentMaterial(color)
      : [
          faceMaterial(size.z, size.y), // +X
          faceMaterial(size.z, size.y), // -X
          faceMaterial(size.x, size.z), // +Y
          faceMaterial(size.x, size.z), // -Y
          faceMaterial(size.x, size.y), // +Z
          faceMaterial(size.x, size.y), // -Z
        ];
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.position.set(center.x, center.y, center.z);
    this.group.add(mesh);

    if (options.edges !== false && !options.accent) {
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), EDGE_MATERIAL);
      edges.position.copy(mesh.position);
      this.group.add(edges);
    }

    if (options.solid !== false) {
      this.colliders.push(aabbFromCenterSize(center, size, surface));
    }
    return mesh;
  }

  /**
   * A surface pad (bouncy / padded / boost): a box whose visual material
   * and collision response both come from its surface type. Mount it flush
   * against a wall (slightly embedded) or floating as an obstacle.
   */
  pad(center: Vec3, size: Vec3, surface: Exclude<SurfaceType, 'panel'>): void {
    this.box(center, size, 0xffffff, { surface, edges: false });
  }

  /** Floating sphere obstacle with accent great-circle rings. */
  sphere(
    center: Vec3,
    radius: number,
    color: number,
    accent: number,
    surface: SurfaceType = 'panel',
  ): void {
    if (!this.visuals) {
      this.colliders.push({ kind: 'sphere', center, radius, surface });
      return;
    }
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 32, 22),
      surface === 'panel'
        ? panelMaterial(color, radius * 4, radius * 2)
        : surfaceMaterial(surface, radius * 4, radius * 2),
    );
    mesh.position.set(center.x, center.y, center.z);
    this.group.add(mesh);

    // Rings in all three planes: a sphere with no preferred axis.
    for (const rotation of [
      new THREE.Euler(0, 0, 0),
      new THREE.Euler(Math.PI / 2, 0, 0),
      new THREE.Euler(0, Math.PI / 2, 0),
    ]) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 1.01, Math.max(0.03, radius * 0.025), 8, 48),
        accentMaterial(accent),
      );
      ring.position.copy(mesh.position);
      ring.rotation.copy(rotation);
      this.group.add(ring);
    }

    this.colliders.push({ kind: 'sphere', center, radius, surface });
  }

  /**
   * Square frame to fly through, in the plane perpendicular to `normalAxis`.
   * `size` is the outer dimension; bars are solid.
   */
  frameGate(
    center: Vec3,
    normalAxis: AxisIndex,
    size: number,
    color: number,
    barThickness = 0.35,
    depth = 0.5,
    surface: SurfaceType = 'panel',
  ): void {
    const { uAxis, vAxis } = tunnelAxes(normalAxis);
    const offset = size / 2 - barThickness / 2;
    for (const sign of [1, -1] as const) {
      // Bars running along v, offset in u.
      const c1: [number, number, number] = [center.x, center.y, center.z];
      c1[uAxis] += sign * offset;
      const s1: [number, number, number] = [depth, depth, depth];
      s1[normalAxis] = depth;
      s1[uAxis] = barThickness;
      s1[vAxis] = size;
      this.box(fromAxes(c1), fromAxes(s1), color, { surface });
      // Bars running along u, offset in v (between the first pair).
      const c2: [number, number, number] = [center.x, center.y, center.z];
      c2[vAxis] += sign * offset;
      const s2: [number, number, number] = [depth, depth, depth];
      s2[normalAxis] = depth;
      s2[uAxis] = size - 2 * barThickness;
      s2[vAxis] = barThickness;
      this.box(fromAxes(c2), fromAxes(s2), color, { surface });
    }
  }

  /**
   * A room: six walls (each tinted by its direction identity), with
   * rectangular openings cut into whichever faces are specified.
   */
  room(spec: RoomSpec): void {
    const t = spec.wallThickness ?? WALL_THICKNESS;
    const openingsByFace = new Map<FaceId, OpeningSpec[]>();
    for (const opening of spec.openings ?? []) {
      const list = openingsByFace.get(opening.face) ?? [];
      list.push(opening);
      openingsByFace.set(opening.face, list);
    }

    for (const face of Object.keys(FACE_FRAMES) as FaceId[]) {
      if (spec.omitFaces?.includes(face)) continue;
      const frame = FACE_FRAMES[face];
      const identity = DIRECTIONS[face];
      const centerCoords: [number, number, number] = [
        spec.center.x,
        spec.center.y,
        spec.center.z,
      ];
      const sizeCoords: [number, number, number] = [spec.size.x, spec.size.y, spec.size.z];
      const wallU = sizeCoords[frame.uAxis] ?? 0;
      const wallV = sizeCoords[frame.vAxis] ?? 0;
      const normalCoord =
        (centerCoords[frame.axis] ?? 0) +
        frame.sign * ((sizeCoords[frame.axis] ?? 0) / 2 + t / 2);

      const addPanel = (uCenter: number, vCenter: number, uSize: number, vSize: number) => {
        if (uSize <= 0.01 || vSize <= 0.01) return;
        const c: [number, number, number] = [...centerCoords];
        const s: [number, number, number] = [t, t, t];
        c[frame.axis] = normalCoord;
        c[frame.uAxis] = (centerCoords[frame.uAxis] ?? 0) + uCenter;
        c[frame.vAxis] = (centerCoords[frame.vAxis] ?? 0) + vCenter;
        s[frame.axis] = t;
        s[frame.uAxis] = uSize;
        s[frame.vAxis] = vSize;
        this.box(fromAxes(c), fromAxes(s), identity.wall, { edges: false });
      };

      const openings = openingsByFace.get(face) ?? [];
      if (openings.length === 0) {
        addPanel(0, 0, wallU + 2 * t, wallV + 2 * t);
        continue;
      }
      // One opening per face is all this prototype needs; decompose the
      // wall into up to four panels around the hole.
      const opening = openings[0];
      if (!opening) continue;
      const holeUMin = opening.u - opening.width / 2;
      const holeUMax = opening.u + opening.width / 2;
      const holeVMin = opening.v - opening.height / 2;
      const holeVMax = opening.v + opening.height / 2;
      const uMin = -wallU / 2 - t;
      const uMax = wallU / 2 + t;
      const vMin = -wallV / 2 - t;
      const vMax = wallV / 2 + t;
      // Strips beside the hole (full height), then above/below the hole.
      addPanel((uMin + holeUMin) / 2, 0, holeUMin - uMin, vMax - vMin);
      addPanel((holeUMax + uMax) / 2, 0, uMax - holeUMax, vMax - vMin);
      addPanel(opening.u, (vMin + holeVMin) / 2, opening.width, holeVMin - vMin);
      addPanel(opening.u, (holeVMax + vMax) / 2, opening.width, vMax - holeVMax);

      if (opening.marked !== false) {
        this.openingTrimAndSign(spec, frame, identity, opening);
      }
    }
  }

  private openingTrimAndSign(
    spec: RoomSpec,
    frame: FaceFrame,
    identity: DirectionIdentity,
    opening: OpeningSpec,
  ): void {
    const centerCoords: [number, number, number] = [spec.center.x, spec.center.y, spec.center.z];
    const sizeCoords: [number, number, number] = [spec.size.x, spec.size.y, spec.size.z];
    const innerFaceCoord =
      (centerCoords[frame.axis] ?? 0) + frame.sign * ((sizeCoords[frame.axis] ?? 0) / 2);
    const bar = 0.18;
    // Trim protrudes 0.12 into the room and embeds 0.06 into the wall.
    // Ending exactly flush with the wall face caused z-fighting flicker.
    const depth = 0.18;
    const embed = 0.06;

    const addTrim = (uCenter: number, vCenter: number, uSize: number, vSize: number) => {
      const c: [number, number, number] = [...centerCoords];
      const s: [number, number, number] = [depth, depth, depth];
      c[frame.axis] = innerFaceCoord - frame.sign * (depth / 2 - embed);
      c[frame.uAxis] = (centerCoords[frame.uAxis] ?? 0) + uCenter;
      c[frame.vAxis] = (centerCoords[frame.vAxis] ?? 0) + vCenter;
      s[frame.axis] = depth;
      s[frame.uAxis] = uSize;
      s[frame.vAxis] = vSize;
      this.box(fromAxes(c), fromAxes(s), identity.accent, { accent: true, edges: false });
    };

    const halfW = opening.width / 2;
    const halfH = opening.height / 2;
    // Bars butt against each other, never overlap: overlapping trim
    // volumes share coplanar front faces at the corners, which flashes.
    addTrim(opening.u - halfW - bar / 2, opening.v, bar, opening.height);
    addTrim(opening.u + halfW + bar / 2, opening.v, bar, opening.height);
    addTrim(opening.u, opening.v - halfH - bar / 2, opening.width + 2 * bar, bar);
    addTrim(opening.u, opening.v + halfH + bar / 2, opening.width + 2 * bar, bar);

    // Sign beside the opening, on whichever side has more wall.
    const wallU = sizeCoords[frame.uAxis] ?? 0;
    const roomOnPositiveSide = wallU / 2 - (opening.u + halfW);
    const side = roomOnPositiveSide > wallU / 2 + (opening.u - halfW) ? 1 : -1;
    const signU = opening.u + side * (halfW + 1.5);
    if (Math.abs(signU) + 1.2 > wallU / 2) return; // no room for a sign

    if (!this.visuals) return;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 1.2),
      signMaterial(identity),
    );
    const pos: [number, number, number] = [...centerCoords];
    pos[frame.axis] = innerFaceCoord - frame.sign * 0.07;
    pos[frame.uAxis] = (centerCoords[frame.uAxis] ?? 0) + signU;
    pos[frame.vAxis] = (centerCoords[frame.vAxis] ?? 0) + opening.v;
    sign.position.set(pos[0], pos[1], pos[2]);

    // Orient the plane facing into the room, text unmirrored.
    const planeZ = axisUnitVec(frame.axis, -frame.sign);
    const planeY = axisUnitVec(frame.vAxis, 1);
    const planeX = new THREE.Vector3().crossVectors(planeY, planeZ);
    const basis = new THREE.Matrix4().makeBasis(planeX, planeY, planeZ);
    sign.quaternion.setFromRotationMatrix(basis);
    this.group.add(sign);
  }

  /**
   * Wall marking where a sign used to hang: flush accent bars in a
   * motif hashed from the section name, so each place has a learnable
   * pattern instead of floating text. No collider, sits on the wall.
   */
  label(text: string, position: Vec3, face: FaceId, accent: number, width = 5.5): void {
    if (!this.visuals) return;
    const frame = FACE_FRAMES[face];
    let hash = 0;
    for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const bars = 2 + (hash % 3); // 2-4 bars
    const group = new THREE.Group();
    for (let i = 0; i < bars; i++) {
      const length = width * (0.45 + ((hash >> (i * 3)) % 5) * 0.13);
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(length, 0.28, 0.05),
        accentMaterial(accent),
      );
      bar.position.set(-width / 2 + length / 2, (i - (bars - 1) / 2) * 0.55, 0);
      group.add(bar);
    }
    // End dot: motif anchor.
    const dot = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.05), accentMaterial(accent));
    dot.position.set(width / 2 - 0.2, 0, 0);
    group.add(dot);
    const planeZ = axisUnitVec(frame.axis, -frame.sign);
    const planeY = axisUnitVec(frame.vAxis, 1);
    const planeX = new THREE.Vector3().crossVectors(planeY, planeZ);
    group.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(planeX, planeY, planeZ),
    );
    group.position.set(
      position.x + planeZ.x * 0.04,
      position.y + planeZ.y * 0.04,
      position.z + planeZ.z * 0.04,
    );
    this.group.add(group);
  }

  /**
   * A straight tunnel between two openings. Walls are tinted by the
   * direction each wall sits in; guide strips run along the centre of all
   * four walls (no wall is the floor, so all four get strips), and accent
   * ring frames mark distance travelled.
   */
  tunnel(spec: TunnelSpec): void {
    const t = spec.wallThickness ?? WALL_THICKNESS;
    const { uAxis, vAxis } = tunnelAxes(spec.axis);
    const centerCoords: [number, number, number] = [
      spec.center.x,
      spec.center.y,
      spec.center.z,
    ];

    // Tunnel walls sit slightly outside the nominal cross-section. Without
    // this clearance their inner surfaces are exactly coplanar with the
    // opening reveal in the room walls at each end, which z-fights
    // (visible as flashing door frames). The 4 cm step reads as a frame.
    const clearance = 0.04;
    const addWall = (
      offsetAxis: AxisIndex,
      sign: 1 | -1,
      crossSize: number,
      spanSize: number,
    ) => {
      const c: [number, number, number] = [...centerCoords];
      const s: [number, number, number] = [t, t, t];
      const otherAxis = offsetAxis === uAxis ? vAxis : uAxis;
      c[offsetAxis] =
        (centerCoords[offsetAxis] ?? 0) + sign * (crossSize / 2 + clearance + t / 2);
      // Walls end mid-wall-thickness (0.3 into each room's wall): flush
      // with the room, nothing sticks out, and the end faces are buried
      // inside the wall panels. Ending exactly at the inner face put
      // them coplanar with that wall around the opening — flashing.
      s[spec.axis] = spec.length + 0.6;
      s[offsetAxis] = t;
      s[otherAxis] = spanSize;
      const identity = DIRECTIONS[faceIdFor(offsetAxis, sign)];
      this.box(fromAxes(c), fromAxes(s), identity.wall, { edges: false });
    };

    addWall(uAxis, 1, spec.width, spec.height + 2 * t + 2 * clearance);
    addWall(uAxis, -1, spec.width, spec.height + 2 * t + 2 * clearance);
    addWall(vAxis, 1, spec.height, spec.width + 2 * clearance);
    addWall(vAxis, -1, spec.height, spec.width + 2 * clearance);

    // Guide light strips on all four walls, embedded flush in the wall
    // surface (5 mm proud only to avoid z-fighting) — not raised bars.
    const strip = 0.12;
    const addStrip = (offsetAxis: AxisIndex, sign: 1 | -1, crossSize: number) => {
      const c: [number, number, number] = [...centerCoords];
      const s: [number, number, number] = [strip, strip, strip];
      c[offsetAxis] =
        (centerCoords[offsetAxis] ?? 0) + sign * (crossSize / 2 + clearance + 0.015);
      s[spec.axis] = spec.length + 0.6;
      s[offsetAxis] = 0.04;
      const otherAxis = offsetAxis === uAxis ? vAxis : uAxis;
      s[otherAxis] = strip;
      this.box(fromAxes(c), fromAxes(s), spec.identity.accent, {
        accent: true,
        solid: false,
        edges: false,
      });
    };
    addStrip(uAxis, 1, spec.width);
    addStrip(uAxis, -1, spec.width);
    addStrip(vAxis, 1, spec.height);
    addStrip(vAxis, -1, spec.height);

    // Ring light frames, embedded flush in the walls like the strips.
    const ringEvery = spec.ringEvery ?? 4;
    if (ringEvery > 0) {
      const bar = 0.06;
      const inset = -clearance + 0.02;
      for (
        let along = -spec.length / 2 + ringEvery;
        along < spec.length / 2 - 0.5;
        along += ringEvery
      ) {
        const ringCenter: [number, number, number] = [...centerCoords];
        ringCenter[spec.axis] = (centerCoords[spec.axis] ?? 0) + along;
        for (const sign of [1, -1] as const) {
          const c1: [number, number, number] = [...ringCenter];
          const s1: [number, number, number] = [bar, bar, bar];
          c1[uAxis] = (ringCenter[uAxis] ?? 0) + sign * (spec.width / 2 - inset - bar / 2);
          s1[spec.axis] = 0.18;
          s1[uAxis] = bar;
          s1[vAxis] = spec.height - 2 * inset;
          this.box(fromAxes(c1), fromAxes(s1), spec.identity.accent, {
            accent: !spec.ringSurface || spec.ringSurface === 'panel',
            surface: spec.ringSurface ?? 'panel',
            edges: false,
          });
          const c2: [number, number, number] = [...ringCenter];
          const s2: [number, number, number] = [bar, bar, bar];
          c2[vAxis] = (ringCenter[vAxis] ?? 0) + sign * (spec.height / 2 - inset - bar / 2);
          s2[spec.axis] = 0.18;
          s2[uAxis] = spec.width - 2 * inset - 2 * bar;
          s2[vAxis] = bar;
          this.box(fromAxes(c2), fromAxes(s2), spec.identity.accent, {
            accent: !spec.ringSurface || spec.ringSurface === 'panel',
            surface: spec.ringSurface ?? 'panel',
            edges: false,
          });
        }
      }
    }
  }

  /**
   * Merges all static geometry by material into a handful of meshes.
   * Components are authored as hundreds of small panels/bars for clarity;
   * merging keeps draw calls low without changing how the world is built.
   * Colliders are unaffected. Call once after building the environment.
   *
   * Note: box meshes carry a 6-material array (one per face, for panel
   * grid scaling). Those are split per face here using geometry groups,
   * then merged with everything else sharing that material.
   */
  finalize(): void {
    if (!this.visuals) return;
    const buckets = new Map<string, { material: THREE.Material; geometries: THREE.BufferGeometry[]; lines: boolean }>();
    const addToBucket = (
      material: THREE.Material,
      geometry: THREE.BufferGeometry,
      lines: boolean,
    ) => {
      const key = `${lines ? 'lines' : 'mesh'}:${material.uuid}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { material, geometries: [], lines };
        buckets.set(key, bucket);
      }
      bucket.geometries.push(geometry);
    };

    for (const child of [...this.group.children]) {
      child.updateMatrix();
      if (child instanceof THREE.LineSegments) {
        const geometry = child.geometry.clone().applyMatrix4(child.matrix);
        addToBucket(child.material as THREE.Material, geometry, true);
      } else if (child instanceof THREE.Mesh) {
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        if (materials.length === 1) {
          const geometry = child.geometry.clone().applyMatrix4(child.matrix);
          addToBucket(materials[0] as THREE.Material, geometry, false);
        } else {
          // Split grouped geometry (box faces) by material.
          const source = child.geometry;
          const index = source.getIndex();
          if (!index) continue;
          for (const group of source.groups) {
            const material = materials[group.materialIndex];
            if (!material) continue;
            const faceGeometry = new THREE.BufferGeometry();
            for (const name of Object.keys(source.attributes)) {
              const attribute = source.getAttribute(name);
              if (attribute) faceGeometry.setAttribute(name, attribute.clone());
            }
            const faceIndex = index.array.slice(group.start, group.start + group.count);
            faceGeometry.setIndex(new THREE.BufferAttribute(faceIndex as Uint16Array, 1));
            faceGeometry.applyMatrix4(child.matrix);
            addToBucket(material, faceGeometry, false);
          }
        }
      }
    }

    this.group.clear();
    for (const bucket of buckets.values()) {
      const merged =
        bucket.geometries.length === 1
          ? bucket.geometries[0]
          : mergeGeometries(bucket.geometries, false);
      if (!merged) continue;
      const object = bucket.lines
        ? new THREE.LineSegments(merged, bucket.material)
        : new THREE.Mesh(merged, bucket.material);
      // Merged geometry spans the whole world; skip per-object culling.
      object.frustumCulled = false;
      if (!bucket.lines) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
      this.group.add(object);
    }
  }
}
