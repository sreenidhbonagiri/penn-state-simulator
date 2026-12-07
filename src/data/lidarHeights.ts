import type { LidarHeights, WorldBuilding, WorldData } from './WorldData';

/**
 * Measured heights from the Penn State OPP 2022 campus LiDAR
 * (public/data/lidar-heights.json, tools/geo/lidar_derive.py).
 *
 * Building roofs replace the storey and type estimates; mapped OSM trees take
 * their measured height and crown; unmapped crowns become trees of their own
 * (VegetationGenerator). The file is optional: without it the estimates stand.
 */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate lidar-heights.json, dropping malformed entries. Null if unusable. */
export function parseLidarHeights(json: unknown): LidarHeights | null {
  const j = json as Partial<Record<keyof LidarHeights, unknown>> | null;
  if (!j || typeof j !== 'object') return null;
  const c = j.coverage as Record<string, unknown> | undefined;
  if (!c || !finite(c.minX) || !finite(c.maxX) || !finite(c.minZ) || !finite(c.maxZ)) return null;
  const buildings: Record<string, number> = {};
  for (const [id, h] of Object.entries((j.buildings as Record<string, unknown>) ?? {})) {
    if (finite(h) && h > 0 && h < 200) buildings[id] = h;
  }
  const trees: Record<string, [number, number]> = {};
  for (const [id, v] of Object.entries((j.trees as Record<string, unknown>) ?? {})) {
    if (Array.isArray(v) && finite(v[0]) && finite(v[1]) && v[0] > 0 && v[0] < 60) trees[id] = [v[0], v[1]];
  }
  const treetops: Array<[number, number, number, number]> = [];
  for (const v of Array.isArray(j.treetops) ? j.treetops : []) {
    if (Array.isArray(v) && v.length >= 4 && v.slice(0, 4).every(finite) && v[2] > 0 && v[2] < 60) {
      treetops.push([v[0], v[1], v[2], v[3]]);
    }
  }
  return { coverage: { minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ }, buildings, trees, treetops };
}

/** True when (x, z) lies inside the survey bounds. */
export function inLidarCoverage(lidar: LidarHeights | undefined, x: number, z: number): boolean {
  if (!lidar) return false;
  const c = lidar.coverage;
  return x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ;
}

/**
 * Apply measured heights in place. `isProtected` keeps hand-built landmarks
 * (and their parts) at their modelled heights. Canopies (`building=roof`)
 * keep their own clearance rules, and parts of stacked compositions keep
 * their mapped tiers. Returns how many buildings and trees changed.
 */
export function applyLidarHeights(
  data: WorldData,
  isProtected: (b: WorldBuilding) => boolean = () => false,
): { buildings: number; trees: number } {
  const lidar = data.lidar;
  if (!lidar) return { buildings: 0, trees: 0 };
  // Outlines whose parts stack (a part with its own floor): a lower part
  // under a tower would measure the tower, so the mapped tiers stand.
  const stacked = new Set<string>();
  for (const b of data.buildings) if (b.parentId && b.minHeight > 0) stacked.add(b.parentId);
  let buildings = 0;
  for (const b of data.buildings) {
    const h = lidar.buildings[b.id];
    if (h === undefined || isProtected(b)) continue;
    if (b.parentId && stacked.has(b.parentId)) continue;
    if ((b.building ?? b.tags?.building) === 'roof') continue;
    // A stacked part must still rise above its own floor.
    if (h < b.minHeight + 1) continue;
    if (b.height !== h || b.heightSource !== 'lidar') {
      b.height = h;
      b.heightSource = 'lidar';
      buildings += 1;
    }
  }
  let trees = 0;
  for (const t of data.trees) {
    const v = lidar.trees[t.id];
    if (!v) continue;
    t.height = v[0];
    t.crown = v[1];
    t.heightSource = 'lidar';
    trees += 1;
  }
  return { buildings, trees };
}
