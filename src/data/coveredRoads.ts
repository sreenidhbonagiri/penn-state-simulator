import type { WorldData, WorldPathLike } from './WorldData';

/**
 * Roads tagged covered=yes run under a building (North Atherton Street under
 * Westgate). The data pipeline clipped every road against building outlines,
 * which left only slivers of these, so the street stopped at the building.
 * Rebuild each covered way's surface from its centreline: one rectangle per
 * segment, replacing the clipped fragments.
 */
export function restoreCoveredRoads(data: WorldData): number {
  const byBase = new Map<string, WorldPathLike[]>();
  for (const road of data.roads) {
    if (road.tags?.covered !== 'yes') continue;
    const base = road.id.split('#')[0]!;
    const list = byBase.get(base);
    if (list) list.push(road);
    else byBase.set(base, [road]);
  }
  if (byBase.size === 0) return 0;

  const drop = new Set<WorldPathLike>();
  const added: WorldPathLike[] = [];
  for (const [base, fragments] of byBase) {
    const src = fragments[0]!;
    const line = src.centerline;
    if (!line || line.length < 2) continue;
    const half = Math.max(1, src.width / 2);
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const nx = (-dz / len) * half;
      const nz = (dx / len) * half;
      added.push({
        ...src,
        id: `${base}#covered${i}`,
        polygon: {
          outer: [
            [a[0]! + nx, a[1]! + nz],
            [b[0]! + nx, b[1]! + nz],
            [b[0]! - nx, b[1]! - nz],
            [a[0]! - nx, a[1]! - nz],
          ],
          holes: [],
        },
      });
    }
    for (const f of fragments) drop.add(f);
  }
  data.roads = [...data.roads.filter((r) => !drop.has(r)), ...added];
  return added.length;
}
