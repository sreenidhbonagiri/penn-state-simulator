import type { RingPolygon, WorldBuilding } from '../../data/WorldData';

/**
 * Overlapping OSM outlines sometimes share a wall line with both interiors on
 * the same side (an annex drawn over its main block, duplicate outlines).
 * Their walls are then coplanar and face the same way, so the two surfaces
 * z-fight into a flickering checkerboard. For each such pair, the shorter
 * building (smaller, then id, on ties) is drawn a few centimetres inside its
 * outline. Collision always keeps the OSM outline.
 */
export const COPLANAR_INSET = 0.1;

const ANGLE_TOL = 0.02; // |sin| between edge directions
const DIST_TOL = 0.05; // metres between the two wall lines
const MIN_OVERLAP = 0.5; // metres of shared wall
const MIN_VERTICAL_OVERLAP = 0.1;

interface Edge {
  ax: number;
  az: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  len: number;
}

function signedArea(ring: number[][]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  return a / 2;
}

function polygonEdges(polygon: RingPolygon): Edge[] {
  const out: Edge[] = [];
  const rings: Array<[number[][], boolean]> = [
    [polygon.outer, false],
    ...polygon.holes.map((h): [number[][], boolean] => [h, true]),
  ];
  for (const [ring, isHole] of rings) {
    if (ring.length < 3) continue;
    // Outward (away from the solid) normal: right-hand for CCW outer rings.
    let s = signedArea(ring) >= 0 ? 1 : -1;
    if (isHole) s = -s;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      const ux = dx / len;
      const uz = dz / len;
      out.push({ ax: a[0]!, az: a[1]!, ux, uz, nx: s * uz, nz: -s * ux, len });
    }
  }
  return out;
}

function sharesSameFacingWall(a: Edge[], b: Edge[]): boolean {
  for (const e of a) {
    for (const f of b) {
      if (Math.abs(e.ux * f.uz - e.uz * f.ux) > ANGLE_TOL) continue;
      if (e.nx * f.nx + e.nz * f.nz <= 0) continue; // party wall: opposite faces
      const rx = f.ax - e.ax;
      const rz = f.az - e.az;
      if (Math.abs(-rx * e.uz + rz * e.ux) > DIST_TOL) continue;
      const s0 = rx * e.ux + rz * e.uz;
      const s1 = s0 + f.len * (f.ux * e.ux + f.uz * e.uz);
      const overlap = Math.min(e.len, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1));
      if (overlap >= MIN_OVERLAP) return true;
    }
  }
  return false;
}

/**
 * Inset (metres) for each building that must be drawn inside its outline so
 * shared walls do not z-fight. Several outlines on one wall line get stepped
 * insets (0.1, 0.2, ...) by rank, so the inset walls do not meet again.
 */
export function findCoplanarInsets(buildings: readonly WorldBuilding[]): Map<string, number> {
  // Insetting can line up walls that did not meet before (mitred corners
  // shift), so repeat on the drawn outlines until nothing shares a wall.
  const total = new Map<string, number>();
  for (let round = 0; round < 4; round++) {
    const drawn = round === 0
      ? buildings
      : buildings.map((b) => (total.has(b.id) ? { ...b, footprint: visualFootprint(b, total) } : b));
    const extra = coplanarInsetsOnce(drawn);
    if (extra.size === 0) break;
    for (const [id, amount] of extra) total.set(id, (total.get(id) ?? 0) + amount);
  }
  return total;
}

function coplanarInsetsOnce(buildings: readonly WorldBuilding[]): Map<string, number> {
  const items = buildings
    .filter((b) => !b.suppressExtrusion && b.footprint.outer.length >= 3 && b.height > 0)
    .map((b) => {
      let minX = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxZ = -Infinity;
      for (const p of b.footprint.outer) {
        minX = Math.min(minX, p[0]!);
        maxX = Math.max(maxX, p[0]!);
        minZ = Math.min(minZ, p[1]!);
        maxZ = Math.max(maxZ, p[1]!);
      }
      return {
        b,
        box: [minX, minZ, maxX, maxZ] as const,
        area: Math.abs(signedArea(b.footprint.outer)),
        edges: null as Edge[] | null,
      };
    })
    .sort((x, y) => x.box[0] - y.box[0]);

  const losses: Array<[string, string]> = []; // [loser, winner]
  for (let i = 0; i < items.length; i++) {
    const A = items[i]!;
    for (let j = i + 1; j < items.length; j++) {
      const B = items[j]!;
      if (B.box[0] > A.box[2] + DIST_TOL) break; // sweep on x
      if (B.box[1] > A.box[3] + DIST_TOL || A.box[1] > B.box[3] + DIST_TOL) continue;
      if (B.box[2] < A.box[0] - DIST_TOL) continue;
      const lo = Math.max(A.b.minHeight ?? 0, B.b.minHeight ?? 0);
      const hi = Math.min(A.b.height, B.b.height);
      if (hi - lo < MIN_VERTICAL_OVERLAP) continue;
      A.edges ??= polygonEdges(A.b.footprint);
      B.edges ??= polygonEdges(B.b.footprint);
      if (!sharesSameFacingWall(A.edges, B.edges)) continue;
      const loser =
        A.b.height !== B.b.height
          ? A.b.height < B.b.height ? A : B
          : A.area !== B.area
            ? A.area < B.area ? A : B
            : A.b.id < B.b.id ? A : B;
      losses.push([loser.b.id, (loser === A ? B : A).b.id]);
    }
  }
  // Depth = 1 + the deepest building that beats it on a shared wall. Winners
  // are strictly taller/larger, so this settles in at most a few passes.
  const depth = new Map<string, number>();
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;
    for (const [loser, winner] of losses) {
      const d = (depth.get(winner) ?? 0) + 1;
      if (d > (depth.get(loser) ?? 0)) {
        depth.set(loser, d);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const inset = new Map<string, number>();
  for (const [id, d] of depth) inset.set(id, d * COPLANAR_INSET);
  return inset;
}

/**
 * Move every wall of a ring toward the solid by `amount` (mitred corners, so
 * straight walls move the full distance; very sharp corners are clamped).
 */
function insetRing(ring: number[][], amount: number, intoSolidSign: number): number[][] {
  const n = ring.length;
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % n]!;
    const e0x = cur[0]! - prev[0]!;
    const e0z = cur[1]! - prev[1]!;
    const e1x = next[0]! - cur[0]!;
    const e1z = next[1]! - cur[1]!;
    const l0 = Math.hypot(e0x, e0z) || 1;
    const l1 = Math.hypot(e1x, e1z) || 1;
    // Left-hand normals point into the solid for CCW rings.
    const n0x = (-e0z / l0) * intoSolidSign;
    const n0z = (e0x / l0) * intoSolidSign;
    const n1x = (-e1z / l1) * intoSolidSign;
    const n1z = (e1x / l1) * intoSolidSign;
    let bx = n0x + n1x;
    let bz = n0z + n1z;
    const bl = Math.hypot(bx, bz);
    if (bl < 1e-6) {
      out.push([cur[0]!, cur[1]!]);
      continue;
    }
    bx /= bl;
    bz /= bl;
    const cos = bx * n1x + bz * n1z;
    const miter = amount / Math.max(cos, 0.35);
    out.push([cur[0]! + bx * miter, cur[1]! + bz * miter]);
  }
  return out;
}

/** The outline a building is drawn with (collision keeps the OSM outline). */
export function visualFootprint(
  building: WorldBuilding,
  inset: ReadonlyMap<string, number>,
): RingPolygon {
  const amount = inset.get(building.id);
  if (!amount) return building.footprint;
  const { outer, holes } = building.footprint;
  return {
    outer: insetRing(outer, amount, signedArea(outer) >= 0 ? 1 : -1),
    // A hole's solid is outside the ring, so its walls move outward.
    holes: holes.map((h) => insetRing(h, amount, signedArea(h) >= 0 ? -1 : 1)),
  };
}
