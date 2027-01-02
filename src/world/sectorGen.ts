/**
 * Procedural sectors beyond the ship. Deterministic from sector index,
 * shared by client (meshes) and server (colliders) so both agree.
 * Sector 0 is the ship; sectors 1+ are generated clusters far apart.
 */

export interface SectorBox {
  center: [number, number, number];
  size: [number, number, number];
}
export interface SectorSphere {
  center: [number, number, number];
  radius: number;
  bouncy: boolean;
}
export interface SectorData {
  index: number;
  origin: [number, number, number];
  boxes: SectorBox[];
  spheres: SectorSphere[];
  checkpoint: [number, number, number];
}

export function sectorOrigin(index: number): [number, number, number] {
  // Far apart so sectors never overlap; written into the map once found.
  return [index * 1400, ((index * 733) % 900) - 450, ((index * 1049) % 1100) - 550];
}

function rng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function generateSector(index: number, originOverride?: [number, number, number]): SectorData {
  const origin = originOverride ?? sectorOrigin(index);
  const rand = rng(index * 2654435761);
  const boxes: SectorBox[] = [];
  const spheres: SectorSphere[] = [];
  const moduleCount = 7 + Math.floor(rand() * 6);
  for (let i = 0; i < moduleCount; i++) {
    const cx = origin[0] + (rand() - 0.5) * 90;
    const cy = origin[1] + (rand() - 0.5) * 70;
    const cz = origin[2] + (rand() - 0.5) * 90;
    if (rand() < 0.3) {
      spheres.push({
        center: [cx, cy, cz],
        radius: 2 + rand() * 4,
        bouncy: rand() < 0.5,
      });
    } else {
      boxes.push({
        center: [cx, cy, cz],
        size: [4 + rand() * 14, 3 + rand() * 10, 4 + rand() * 14],
      });
    }
  }
  // A 田 frame in every sector, rotated by seed — the signature.
  const frame = 26 + rand() * 14;
  const t = 1.4;
  boxes.push(
    { center: [origin[0], origin[1] + frame / 2, origin[2]], size: [frame, t, t] },
    { center: [origin[0], origin[1] - frame / 2, origin[2]], size: [frame, t, t] },
    { center: [origin[0] - frame / 2, origin[1], origin[2]], size: [t, frame, t] },
    { center: [origin[0] + frame / 2, origin[1], origin[2]], size: [t, frame, t] },
    { center: [origin[0], origin[1], origin[2]], size: [frame, t * 0.8, t * 0.8] },
    { center: [origin[0], origin[1], origin[2]], size: [t * 0.8, frame, t * 0.8] },
  );
  spheres.push({ center: [...origin], radius: 2.4, bouncy: true });
  return {
    index,
    origin,
    boxes,
    spheres,
    checkpoint: [origin[0] - frame / 2 - 6, origin[1], origin[2]],
  };
}
