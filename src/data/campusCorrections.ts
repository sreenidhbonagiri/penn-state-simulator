import type { WorldData } from './WorldData';

/**
 * Buildings still in the OpenStreetMap extract that no longer stand.
 *
 * Oswald Tower (w35837140): torn down from May 2025 as part of the Susan
 * Welch Liberal Arts Building project; its footprint between Pond Lab and the
 * Burrowes Building becomes a lawn with benches and walkways
 * (StateCollege.com, "Demolition ongoing at 2 Penn State buildings", 2025-05-20).
 */
export const DEMOLISHED_BUILDINGS: Readonly<Record<string, string>> = {
  w35837140: 'Oswald Tower, demolished 2025; site is a lawn',
};

/** Drop demolished outlines and their parts in place. Returns how many went. */
export function removeDemolished(data: WorldData): number {
  const before = data.buildings.length;
  data.buildings = data.buildings.filter(
    (b) => !(b.id in DEMOLISHED_BUILDINGS) && !(b.parentId && b.parentId in DEMOLISHED_BUILDINGS),
  );
  return before - data.buildings.length;
}

/**
 * Beaver Stadium West construction site, spring 2025 (the campus reference
 * date): the fence line read off the PASDA 2025 imagery, in the stadium's
 * field frame (u toward the South end zone, v toward the West side, metres
 * from the field centre), North end round to South end, open to the bowl.
 */
export const STADIUM_WEST_SITE_UV: ReadonlyArray<[number, number]> = [
  [-98.8, 84],
  [-85.1, 140],
  [-60.8, 174.4],
  [60, 175.9],
  [93.6, 142.7],
  [96.4, 98.1],
  [96.4, 83],
];
/** Beaver Stadium field frame (centre, +u, +v), as BeaverStadium derives it from r1637058. */
export const STADIUM_FIELD_FRAME = { cx: 621.08, cz: -1723.57, U: [0.6874, 0.7262], V: [-0.7262, 0.6874] } as const;

/** World XZ ring of each fenced construction site (closed across the bowl side). */
export function constructionSiteRings(): Array<Array<[number, number]>> {
  const { cx, cz, U, V } = STADIUM_FIELD_FRAME;
  return [STADIUM_WEST_SITE_UV.map(([u, v]) => [cx + u * U[0] + v * V[0], cz + u * U[1] + v * V[1]] as [number, number])];
}

function inRing(ring: ReadonlyArray<readonly number[]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]! as [number, number];
    const [xj, zj] = ring[j]! as [number, number];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Clear what the sites replaced: trees (OSM and LiDAR crowns), located props,
 * painted lines, site walls, recreation items and ground polygons centred
 * inside. Roads and lots that cross the fence stay under the site's gravel.
 * Returns how many items went.
 */
export function clearConstructionSites(data: WorldData): number {
  const rings = constructionSiteRings();
  const inside = (x: number, z: number) => rings.some((r) => inRing(r, x, z));
  const mid = (pts: number[][]) => {
    let x = 0;
    let z = 0;
    for (const p of pts) {
      x += p[0]!;
      z += p[1]!;
    }
    return inside(x / pts.length, z / pts.length);
  };
  let n = 0;
  const keep = <T>(list: T[] | undefined, out: (t: T) => boolean): T[] | undefined => {
    if (!list) return list;
    const kept = list.filter((t) => !out(t));
    n += list.length - kept.length;
    return kept;
  };
  data.trees = keep(data.trees, (t) => inside(t.x, t.z))!;
  if (data.props) data.props = keep(data.props, (p) => inside(p.x, p.z))!;
  if (data.lidar) data.lidar.treetops = keep(data.lidar.treetops, (t) => inside(t[0], t[1]))!;
  const g = data.gisSurfaces;
  if (g) {
    g.polygons = keep(g.polygons, (p) => mid(p.o))!;
    g.lines = keep(g.lines, (l) => mid(l.p))!;
    g.walls = keep(g.walls, (w) => mid(w.o))!;
    if (g.points) g.points = keep(g.points, (p) => inside(p.x, p.z))!;
    if (g.facilities) {
      g.facilities.equipment = keep(g.facilities.equipment, (e) => inside(e.x, e.z))!;
      g.facilities.fences = keep(g.facilities.fences, (f) => mid(f.p))!;
      g.facilities.stands = keep(g.facilities.stands, (s) => mid(s.o))!;
    }
  }
  return n;
}
