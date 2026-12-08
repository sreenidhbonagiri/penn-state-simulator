import type { WorldBuilding, WorldData } from './WorldData';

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

/**
 * Buildings in the official layer that did not stand at the spring 2025
 * reference date (see SPATIAL.md). The Indoor Practice Structure next to
 * Jeffrey Field is an air-supported dome, 80 ft tall, put up from November
 * 2025 and taken down each spring and summer (opp.psu.edu, "Indoor practice
 * air-supported structure"); in spring 2025 its pad is open ground.
 */
export const NOT_STANDING: Readonly<Record<string, string>> = {
  'psu:0806011': 'Indoor Practice Structure: seasonal air dome, first up November 2025',
};

/** Drop demolished and not-yet-standing outlines and their parts in place. Returns how many went. */
export function removeDemolished(data: WorldData): number {
  const before = data.buildings.length;
  const gone = (id: string | null | undefined) => !!id && (id in DEMOLISHED_BUILDINGS || id in NOT_STANDING);
  data.buildings = data.buildings.filter((b) => !gone(b.id) && !gone(b.parentId));
  return before - data.buildings.length;
}

/**
 * Heights and materials set from references where neither source has them.
 * Applied before the type defaults, which would otherwise make every
 * OPP-only building a 17.5 m university block.
 *
 * Jeffrey Field Soccer Complex (psu:0806010): the two-storey soccer
 * operations centre, about 24,000 sq ft, substantially complete February
 * 2026 (OPP project page); in the 2025 imagery a roofed shell. Two storeys
 * of athletics building (4.1 m + ground 0.8 m) is 9.0 m.
 *
 * w450237028: an untagged 3 m square structure on the walk west of the
 * Steidle Building. With no height or levels it took the 10 m default for
 * `building=yes` and rose as a three-storey tower over the walk; LiDAR has no
 * height for something this small. Drawn at 4.5 m, a single storey.
 */
export const BUILDING_OVERRIDES: Readonly<Record<string, { height: number; levels: number; tags?: Record<string, string> }>> = {
  'psu:0806010': { height: 9.0, levels: 2, tags: { 'building:material': 'concrete' } },
  w450237028: { height: 4.5, levels: 1 },
};

/**
 * Buildings missing from both OpenStreetMap and the OPP building layer.
 *
 * Calder Way parking deck (south-west of the Elliott Building, downtown): the
 * 2025 imagery shows a white roof deck with three rows of parked cars, and
 * OPP's parking-stripe layer has those roof stalls (about 45 spaces at
 * 2.6 m) though its parking layer has no lot there. The outline is the stall
 * field (u 0.6-39.2 m along the Elliott Building's south-west wall, n -1 to
 * 22.5 m out from it) plus the deck edge, checked against the imagery to
 * about a metre. Height from relief displacement: the Elliott Building's wall
 * shows about 2.5 m above the deck roof where the 20 m Innovation Hub leans
 * 0.28 m per metre, so the roof slab is about 9 m below the Elliott roof
 * (19.0 m, LiDAR): four parking levels, roof slab at 9.5 m, parapet to 10.6 m.
 * An estimate, not a measurement.
 */
const ELLIOTT_W: [number, number] = [-93.3, 490.9];
const ELLIOTT_U: [number, number] = [0.678, 0.735];
function elliottFrame(u: number, n: number): number[] {
  return [
    Math.round((ELLIOTT_W[0] + u * ELLIOTT_U[0] - n * ELLIOTT_U[1]) * 100) / 100,
    Math.round((ELLIOTT_W[1] + u * ELLIOTT_U[1] + n * ELLIOTT_U[0]) * 100) / 100,
  ];
}
export const ADDED_BUILDINGS: readonly WorldBuilding[] = [
  {
    id: 'fix:calder-deck',
    osmType: 'way',
    osmId: 0,
    name: null,
    building: 'parking',
    height: 10.6,
    minHeight: 0,
    heightSource: 'explicit',
    levels: 4,
    rawHeight: null,
    rawLevels: null,
    tags: {
      building: 'parking',
      amenity: 'parking',
      parking: 'multi-storey',
      source: 'PASDA 2025 imagery and PSU OPP parking stripes (see campusCorrections.ts)',
    },
    isPart: false,
    parentId: null,
    hasParts: false,
    suppressExtrusion: false,
    footprint: { outer: [elliottFrame(-0.5, 0), elliottFrame(40.5, 0), elliottFrame(40.5, 23.5), elliottFrame(-0.5, 23.5)], holes: [] },
  },
];

/**
 * Outlines replaced by an open structure that stands on the paving around
 * it. The OPP ground layers were cut around every OSM outline when baked, so
 * the paving under these has a hole the outline's shape; it is filled again.
 *
 * w1106942135: the CATA stop on Curtin Road outside Pattee Library, drawn
 * as an open canopy (landmarks/PatteeBusShelter.ts) over the brick boarding
 * area. w1106942136: its twin across the road at Fisher Plaza.
 */
export const PAVED_UNDER: Readonly<Record<string, string>> = {
  w1106942135: 'CATA canopy over the brick boarding area',
  w1106942136: 'CATA canopy at Fisher Plaza, across Curtin Road',
};

/** Drop paving holes cut for the outlines in PAVED_UNDER. Returns how many went. */
export function fillPavingUnder(data: WorldData): number {
  const polys = data.gisSurfaces?.polygons;
  if (!polys) return 0;
  const outlines = data.buildings.filter((b) => b.id in PAVED_UNDER).map((b) => b.footprint.outer);
  if (outlines.length === 0) return 0;
  const same = (hole: number[][], outer: number[][]) => {
    const pts = hole.length > 1 && hole[0]![0] === hole[hole.length - 1]![0] && hole[0]![1] === hole[hole.length - 1]![1] ? hole.slice(0, -1) : hole;
    return pts.length === outer.length && pts.every((p) => outer.some((q) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) < 0.1));
  };
  let n = 0;
  for (const p of polys) {
    if (!p.h?.length) continue;
    const keep = p.h.filter((h) => !outlines.some((o) => same(h, o)));
    n += p.h.length - keep.length;
    p.h = keep;
  }
  return n;
}

/**
 * The HUB's Pollock Road portico (w431712457). OSM draws the building outline
 * round the open porch out to the front piers, so the porch stood solid and
 * the OPP paving, cut round that outline when baked, left a notch there with
 * bare ground under the vault. The outline is trimmed back to the glazed
 * entrance wall, and the notch is paved with the plaza's brick again.
 *
 * HUB frame (landmarks/Hub.ts): a along the building, c across it toward the
 * lawn. The porch spans a 208.3-219.3, from the entrance wall (c -55.35) out
 * to the piers (c -66.6). The patch is the notch's own edge in the brick
 * polygon, closed along the entrance wall, so it meets the brick exactly.
 */
const HUB_ID = 'w431712457';
const HUB_U: [number, number] = [0.681 / Math.hypot(0.681, 0.733), -0.733 / Math.hypot(0.681, 0.733)];
const hubAC = (x: number, z: number): [number, number] => [x * HUB_U[0] + z * HUB_U[1], -x * HUB_U[1] + z * HUB_U[0]];
export const HUB_PORCH_PAVING: number[][] = [
  [100.65, -191.04],
  [93.66, -197.54],
  [93.98, -197.91],
  [93.83, -198.05],
  [96.22, -200.86],
  [100.97, -205.7],
  [108.05, -199.13],
  [108.8, -198.43],
  [101.34, -190.4],
];

/** Trim the HUB porch off its outline and pave the notch. Returns how many outline points went. */
export function openHubPorch(data: WorldData): number {
  const hub = data.buildings.find((b) => b.id === HUB_ID);
  if (!hub) return 0;
  const before = hub.footprint.outer.length;
  hub.footprint.outer = hub.footprint.outer.filter((p) => {
    const [a, c] = hubAC(p[0]!, p[1]!);
    return !(a > 208.3 && a < 219.3 && c < -55.6);
  });
  const removed = before - hub.footprint.outer.length;
  const polys = data.gisSurfaces?.polygons;
  if (removed > 0 && polys && !polys.some((p) => p.s === 'hub-porch')) {
    polys.push({ c: 'brick', o: HUB_PORCH_PAVING.map((p) => [...p]), h: [], s: 'hub-porch' });
  }
  return removed;
}

/**
 * Trees taken out by hand. The LiDAR tree-top survey predates the
 * Engineering Collaborative Research and Education Building (ECoRE), and
 * five of its trees stood in a tight diagonal line just off ECoRE's east
 * glass corner, their thick trunks and low crowns blocking the end of the
 * walled walk there. Removed at the user's request (world XZ of each LiDAR
 * tree top).
 */
export const REMOVED_TREES: ReadonlyArray<{ x: number; z: number; why: string }> = [
  { x: -606.5, z: 405.5, why: 'ECoRE east corner' },
  { x: -611.0, z: 401.0, why: 'ECoRE east corner' },
  { x: -615.5, z: 396.5, why: 'ECoRE east corner' },
  { x: -617.0, z: 393.5, why: 'ECoRE east corner' },
  { x: -620.4, z: 390.4, why: 'ECoRE east corner' },
];

/** Drop the trees in REMOVED_TREES (LiDAR tree tops and OSM trees within 0.5 m). Returns how many went. */
export function removeListedTrees(data: WorldData): number {
  const listed = (x: number, z: number) => REMOVED_TREES.some((t) => Math.hypot(t.x - x, t.z - z) < 0.5);
  let n = 0;
  if (data.lidar) {
    const before = data.lidar.treetops.length;
    data.lidar.treetops = data.lidar.treetops.filter((t) => !listed(t[0], t[1]));
    n += before - data.lidar.treetops.length;
  }
  if (data.trees) {
    const before = data.trees.length;
    data.trees = data.trees.filter((t) => !listed(t.x, t.z));
    n += before - data.trees.length;
  }
  return n;
}

/** Add missing buildings and apply reference overrides in place. Returns how many changed. */
export function applyBuildingCorrections(data: WorldData): number {
  let n = 0;
  const have = new Set(data.buildings.map((b) => b.id));
  for (const b of ADDED_BUILDINGS) {
    if (have.has(b.id)) continue;
    data.buildings.push({ ...b, tags: { ...b.tags }, footprint: { outer: b.footprint.outer.map((p) => [...p]), holes: [] } });
    n += 1;
  }
  for (const b of data.buildings) {
    const o = BUILDING_OVERRIDES[b.id];
    if (!o) continue;
    b.height = o.height;
    b.levels = o.levels;
    b.heightSource = 'explicit';
    if (o.tags) b.tags = { ...b.tags, ...o.tags };
    n += 1;
  }
  fillPavingUnder(data);
  openHubPorch(data);
  removeListedTrees(data);
  return n;
}

/** Roof slab height below the top of the parapet on a parking deck (m). */
export const DECK_PARAPET = 1.1;

/** True for a multi-storey parking structure (its roof is a parking deck). */
export function isParkingDeck(b: Pick<WorldBuilding, 'building' | 'name' | 'tags'>): boolean {
  if (b.building === 'parking' || b.building === 'parking_garage') return true;
  if (b.tags?.parking === 'multi-storey') return true;
  return b.tags?.amenity === 'parking' && /Parking Deck|Garage/i.test(b.name ?? '');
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
