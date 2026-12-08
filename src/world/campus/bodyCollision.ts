import { pointInSolid, type PolygonFootprint } from '../Collision';
import type { CollisionSpatialIndex } from '../CollisionSpatialIndex';
import type { WalkDeck, WalkDeckIndex } from '../walkDecks';

/**
 * Collision for everything the player can see but had no solid for: stairs,
 * stone cheek blocks, seat walls, tables, boulders, steel columns and the like
 * inside hand-built landmarks. Derived from the rendered triangles, so it
 * follows the geometry exactly.
 *
 * Two rules, both height-aware:
 *
 * - **Treads.** A flat, upward-facing surface you can reach from the ground,
 *   a deck or another tread with a rise of at most STEP_RISE becomes a walk
 *   deck, so a flight of steps is climbed rather than walked through. A table
 *   top (0.75 m) or a bench seat (0.45 m) is not reachable that way and stays
 *   an obstacle.
 * - **Solids.** A piece of geometry with bottom B and top T blocks a body
 *   whose feet are in [B − BODY_HEIGHT, T − STEP_OVER): it is too tall to step
 *   over and low enough to hit. A riser one step above the feet does not block;
 *   a ceiling only blocks where the headroom is under BODY_HEIGHT; furniture on
 *   a bridge deck does not block traffic on the road underneath.
 *
 * Cells already inside (or within a body radius of) an existing solid are
 * left alone, so building outlines keep their own collision.
 */

export const STEP_RISE = 0.3;
export const STEP_OVER = 0.35;
export const BODY_HEIGHT = 1.7;
export const BODY_CELL = 1 / 3;
/** Feet are never more than this above the local ground (the highest decks). */
const MAX_RAISED = 12;
/** Largest triangle footprint rasterised, in cells (bigger ones are roofs or floors). */
const MAX_CELLS_PER_TRI = 60000;

export interface BodyCollisionOptions {
  /** Existing solids: building outlines and landmark extras. */
  solids: CollisionSpatialIndex;
  /** Existing walk decks; accepted treads are added to it. */
  decks: WalkDeckIndex;
  ground: (x: number, z: number) => number;
  /** Cheaper ground (terrain without paving lift) for coarse rejection. */
  roughGround?: (x: number, z: number) => number;
  /** Player radius: cells this close to an existing solid are already covered. */
  radius?: number;
}

export interface BodyCollisionResult {
  treads: WalkDeck[];
  colliders: PolygonFootprint[];
  stats: { candidates: number; treads: number; cells: number; colliders: number; ms: number; msTreads: number; msRaster: number };
}

const unlimited = (fp: PolygonFootprint) => fp.minY === undefined && fp.maxY === undefined;

function insideUnlimited(solids: CollisionSpatialIndex, x: number, z: number): boolean {
  return solids.query({ x, z }, 0).some((fp) => unlimited(fp) && pointInSolid({ x, z }, fp));
}

/**
 * Distance from (x, z) to the nearest unlimited solid's edge, looking `r` out:
 * negative inside a solid, `r` or more when nothing is that close.
 */
function solidClearance(solids: CollisionSpatialIndex, x: number, z: number, r: number): number {
  let best = r;
  for (const fp of solids.query({ x, z }, r)) {
    if (!unlimited(fp)) continue;
    const inside = pointInSolid({ x, z }, fp);
    let near = Infinity;
    for (const ring of [fp.vertices, ...(fp.holes ?? [])]) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j]!;
        const b = ring[i]!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
        near = Math.min(near, Math.hypot(a.x + dx * t - x, a.z + dz * t - z));
      }
    }
    if (inside) return -near;
    best = Math.min(best, near);
  }
  return best;
}

const OFF = 1 << 20;
const cellKey = (i: number, j: number) => (i + OFF) * (2 * OFF) + (j + OFF);

export function buildBodyCollision(tris: Float32Array, opts: BodyCollisionOptions): BodyCollisionResult {
  const t0 = performance.now();
  const { solids, decks, ground } = opts;
  const rough = opts.roughGround ?? ground;
  const radius = opts.radius ?? 0.35;
  const n = Math.floor(tris.length / 9);

  // ---- Treads: flat, upward-facing, reachable in small rises. ----
  type Tread = { o: number; y: number; cx: number; cz: number; accepted: boolean };
  const cands: Tread[] = [];
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ya = tris[o + 1]!;
    const yb = tris[o + 4]!;
    const yc = tris[o + 7]!;
    if (Math.abs(ya - yb) > 0.02 || Math.abs(ya - yc) > 0.02) continue;
    const e1x = tris[o + 3]! - tris[o]!;
    const e1z = tris[o + 5]! - tris[o + 2]!;
    const e2x = tris[o + 6]! - tris[o]!;
    const e2z = tris[o + 8]! - tris[o + 2]!;
    // Flat triangle: its normal is vertical; up-facing when n.y > 0.
    const ny = e1z * e2x - e1x * e2z;
    if (ny < 0.02) continue; // area >= 0.01 m², facing up
    const y = (ya + yb + yc) / 3;
    const cx = (tris[o]! + tris[o + 3]! + tris[o + 6]!) / 3;
    const cz = (tris[o + 2]! + tris[o + 5]! + tris[o + 8]!) / 3;
    // Height over what is below, at the centre and corners: a landing the
    // terrain rises through still counts where it stands clear.
    let hMax = -Infinity;
    let hMin = Infinity;
    for (const [px, pz] of [[cx, cz], [tris[o]!, tris[o + 2]!], [tris[o + 3]!, tris[o + 5]!], [tris[o + 6]!, tris[o + 8]!]] as const) {
      const h = y - decks.highestBelow(px, pz, y - 0.03, ground(px, pz));
      hMax = Math.max(hMax, h);
      hMin = Math.min(hMin, h);
    }
    if (hMax <= 0.03 || hMin > 5) continue;
    if (insideUnlimited(solids, cx, cz)) continue;
    cands.push({ o, y, cx, cz, accepted: false });
  }
  cands.sort((a, b) => a.y - b.y);
  const treads: WalkDeck[] = [];
  for (let pass = 0; pass < 4; pass++) {
    let added = 0;
    for (const c of cands) {
      if (c.accepted) continue;
      // Probe just past each edge, perpendicular to it, at several points
      // along it: the neighbouring step (or the other half of this one).
      let support = -Infinity;
      for (let k = 0; k < 3; k++) {
        const p = c.o + k * 3;
        const q = c.o + ((k + 1) % 3) * 3;
        const r = c.o + ((k + 2) % 3) * 3;
        const ex = tris[q]! - tris[p]!;
        const ez = tris[q + 2]! - tris[p + 2]!;
        const len = Math.hypot(ex, ez);
        if (len < 1e-6) continue;
        let nx = -ez / len;
        let nz = ex / len;
        if (nx * (tris[r]! - tris[p]!) + nz * (tris[r + 2]! - tris[p + 2]!) > 0) {
          nx = -nx;
          nz = -nz;
        }
        const samples = Math.min(9, Math.max(3, Math.ceil(len / 1.5)));
        for (let m = 0; m < samples; m++) {
          const t = (m + 0.5) / samples;
          const bx = tris[p]! + ex * t;
          const bz = tris[p + 2]! + ez * t;
          for (const off of [0.05, 0.3]) {
            const qx = bx + nx * off;
            const qz = bz + nz * off;
            support = Math.max(support, decks.highestBelow(qx, qz, c.y + 0.01, ground(qx, qz)));
          }
        }
      }
      if (c.y - support > STEP_RISE) continue;
      const o = c.o;
      const deck: WalkDeck = {
        ax: 0,
        az: 0,
        bx: 0,
        bz: 0,
        halfWidth: 0,
        ya: c.y,
        yb: c.y,
        polygon: [
          [tris[o]!, tris[o + 2]!],
          [tris[o + 3]!, tris[o + 5]!],
          [tris[o + 6]!, tris[o + 8]!],
        ],
      };
      decks.add(deck);
      treads.push(deck);
      c.accepted = true;
      added += 1;
    }
    if (added === 0) break;
  }

  const tTreads = performance.now();
  // ---- Solids: feet ranges each cell blocks. ----
  const C = BODY_CELL;
  const cells = new Map<number, number[]>();
  // A riser: a vertical face with a tread level with its top on one side and
  // a surface within a step of it on the other (a step down in front, or the
  // next step up behind a box step's buried back face). The treads carry the
  // height, so it never needs to block.
  const surfaceAtOrBelow = (x: number, z: number, y: number) => decks.highestBelow(x, z, y, ground(x, z));
  const isRiser = (
    ax: number, az: number, bx: number, bz: number, cx: number, cz: number,
    nx: number, nz: number, top: number,
  ): boolean => {
    const h = Math.hypot(nx, nz);
    if (h < 1e-9) return false;
    const ox = (nx / h) * 0.15;
    const oz = (nz / h) * 0.15;
    const mx = (ax + bx + cx) / 3;
    const mz = (az + bz + cz) / 3;
    const reachUp = top + STEP_RISE + 0.06;
    const s1 = surfaceAtOrBelow(mx + ox, mz + oz, reachUp);
    const s2 = surfaceAtOrBelow(mx - ox, mz - oz, reachUp);
    return Math.max(s1, s2) >= top - 0.06 && Math.min(s1, s2) >= top - STEP_RISE - 0.02;
  };
  // Early cut: a range must hold a height someone stands at here (the
  // ground, roughly, or a deck); the final pass also looks a body radius out.
  const plausible = (i: number, j: number, lo: number, hi: number): boolean => {
    const x = (i + 0.5) * C;
    const z = (j + 0.5) * C;
    const g = rough(x, z);
    if (g + 0.15 >= lo && g - 0.15 < hi) return true;
    return decks.anyHeightIn(x, z, lo - 0.05, hi + 0.05);
  };
  const addInterval = (k: number, lo: number, hi: number) => {
    const list = cells.get(k);
    if (!list) {
      cells.set(k, [lo, hi]);
      return;
    }
    for (let i = 0; i < list.length; i += 2) {
      if (lo <= list[i + 1]! + 0.25 && hi >= list[i]! - 0.25) {
        list[i] = Math.min(list[i]!, lo);
        list[i + 1] = Math.max(list[i + 1]!, hi);
        return;
      }
    }
    list.push(lo, hi);
  };
  // Accepted treads are walk decks now; the faces around them still block.
  const isTread = new Uint8Array(n);
  for (const c of cands) if (c.accepted) isTread[c.o / 9] = 1;
  for (let t = 0; t < n; t++) {
    if (isTread[t]) continue;
    const o = t * 9;
    const ax = tris[o]!;
    const ay = tris[o + 1]!;
    const az = tris[o + 2]!;
    const bx = tris[o + 3]!;
    const by = tris[o + 4]!;
    const bz = tris[o + 5]!;
    const cx = tris[o + 6]!;
    const cy = tris[o + 7]!;
    const cz = tris[o + 8]!;
    const minY = Math.min(ay, by, cy);
    const maxY = Math.max(ay, by, cy);
    const ga = rough(ax, az);
    const gb = rough(bx, bz);
    const gc = rough(cx, cz);
    const gMin = Math.min(ga, gb, gc) - 0.1;
    const gMax = Math.max(ga, gb, gc) + 0.1;
    if (maxY - STEP_OVER <= gMin + 0.02) continue; // never above anyone's feet
    if (minY - BODY_HEIGHT > gMax + MAX_RAISED) continue; // over everyone's head
    // Plane: normal (nx, ny, nz).
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-9) continue;
    const vertical = Math.abs(ny) < 0.2 * nl;
    const i0 = Math.floor(Math.min(ax, bx, cx) / C);
    const i1 = Math.floor(Math.max(ax, bx, cx) / C);
    const j0 = Math.floor(Math.min(az, bz, cz) / C);
    const j1 = Math.floor(Math.max(az, bz, cz) / C);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CELLS_PER_TRI) continue;
    if (vertical) {
      if (isRiser(ax, az, bx, bz, cx, cz, nx, nz, maxY)) continue;
      // A wall: its XZ footprint is (nearly) a segment; walk along it,
      // sampling a little behind the face (faces point outward) so the cells
      // marked sit inside the solid instead of up to a cell proud of it.
      const hn = Math.hypot(nx, nz);
      const inX = -(nx / hn) * C * 0.45;
      const inZ = -(nz / hn) * C * 0.45;
      const pts: Array<[number, number]> = [
        [ax, az],
        [bx, bz],
        [cx, cz],
      ];
      for (let e = 0; e < 3; e++) {
        const [px, pz] = pts[e]!;
        const [qx, qz] = pts[(e + 1) % 3]!;
        const len = Math.hypot(qx - px, qz - pz);
        const steps = Math.max(1, Math.ceil(len / (C * 0.5)));
        for (let k = 0; k <= steps; k++) {
          const x = px + ((qx - px) * k) / steps + inX;
          const z = pz + ((qz - pz) * k) / steps + inZ;
          const ci = Math.floor(x / C);
          const cj = Math.floor(z / C);
          if (plausible(ci, cj, minY - BODY_HEIGHT, maxY - STEP_OVER)) addInterval(cellKey(ci, cj), minY - BODY_HEIGHT, maxY - STEP_OVER);
        }
      }
      continue;
    }
    const slope = ((Math.abs(nx) + Math.abs(nz)) / Math.abs(ny)) * C * 0.5;
    // Scanline through cell centres: a cell counts when its centre lies in
    // the triangle, so tops sit inside the solid rather than a cell proud of
    // it (the walls around them are walked separately).
    const tri: Array<[number, number]> = [
      [ax, az],
      [bx, bz],
      [cx, cz],
    ];
    for (let j = j0; j <= j1; j++) {
      const z = (j + 0.5) * C;
      let xMin = Infinity;
      let xMax = -Infinity;
      for (let e = 0; e < 3; e++) {
        const [px, pz] = tri[e]!;
        const [qx, qz] = tri[(e + 1) % 3]!;
        if ((pz <= z && qz >= z) || (pz >= z && qz <= z)) {
          const x = qz === pz ? px : px + ((qx - px) * (z - pz)) / (qz - pz);
          xMin = Math.min(xMin, x, qz === pz ? qx : x);
          xMax = Math.max(xMax, x, qz === pz ? qx : x);
        }
      }
      if (xMin > xMax) continue;
      for (let i = Math.ceil(xMin / C - 0.5); i <= Math.floor(xMax / C - 0.5); i++) {
        const x = (i + 0.5) * C;
        const y = Math.max(minY, Math.min(maxY, ay - (nx * (x - ax) + nz * (z - az)) / ny));
        const fLo = Math.max(minY, y - slope) - BODY_HEIGHT;
        const fHi = Math.min(maxY, y + slope) - STEP_OVER;
        if (fHi <= fLo || !plausible(i, j, fLo, fHi)) continue;
        addInterval(cellKey(i, j), fLo, fHi);
      }
    }
  }

  const tRaster = performance.now();
  // Keep cells nobody could reach, or that an existing solid already covers, out.
  // Feet stand on the ground or a deck, at the cell or a body radius from it.
  // Ground and deck heights per cell, memoised (neighbours share them).
  const cellStand = new Map<number, number[]>();
  const standAtCell = (i: number, j: number): number[] => {
    const k = cellKey(i, j);
    let v = cellStand.get(k);
    if (!v) {
      const x = (i + 0.5) * C;
      const z = (j + 0.5) * C;
      v = [rough(x, z), ...decks.heightsAt(x, z)];
      cellStand.set(k, v);
    }
    return v;
  };
  const reach = Math.round(radius / C);
  const standHeights = (i: number, j: number): number[] => [
    ...standAtCell(i, j),
    ...standAtCell(i + reach, j),
    ...standAtCell(i - reach, j),
    ...standAtCell(i, j + reach),
    ...standAtCell(i, j - reach),
  ];
  const groups = new Map<string, Array<[number, number]>>();
  let kept = 0;
  // Coverage, first per 1 m block: clearly clear or clearly inside settles
  // all 16 cells; only blocks near a solid's edge test each cell.
  const BLOCK = 1;
  const blockState = new Map<number, number>(); // 0 clear, 1 covered, 2 mixed
  const covered = (x: number, z: number): boolean => {
    const bi = Math.floor(x / BLOCK);
    const bj = Math.floor(z / BLOCK);
    const bk = cellKey(bi, bj);
    let st = blockState.get(bk);
    if (st === undefined) {
      const half = BLOCK * Math.SQRT1_2;
      const d = solidClearance(solids, (bi + 0.5) * BLOCK, (bj + 0.5) * BLOCK, radius + half + 0.01);
      st = d >= radius + half ? 0 : d <= -half ? 1 : 2;
      blockState.set(bk, st);
    }
    if (st !== 2) return st === 1;
    return solidClearance(solids, x, z, radius) < radius;
  };
  for (const [k, list] of cells) {
    const i = Math.floor(k / (2 * OFF)) - OFF;
    const j = (k % (2 * OFF)) - OFF;
    const x = (i + 0.5) * C;
    const z = (j + 0.5) * C;
    const stands = standHeights(i, j);
    const g = stands[0]!;
    let any = false;
    for (let m = 0; m < list.length; m += 2) {
      const lo0 = list[m]!;
      const hi0 = list[m + 1]!;
      if (!stands.some((f) => f >= lo0 && f < hi0)) continue;
      if (!any) {
        if (covered(x, z)) break;
        any = true;
      }
      // 5 cm steps, rounded toward letting a body pass (a riser one step up
      // must never block).
      const lo = Math.ceil(Math.max(lo0, g - 0.5) * 20) / 20;
      const hi = Math.floor(hi0 * 20) / 20;
      if (hi <= lo) continue;
      const key = `${lo}|${hi}`;
      const g2 = groups.get(key);
      if (g2) g2.push([i, j]);
      else groups.set(key, [[i, j]]);
    }
    if (any) kept += 1;
  }

  // Merge cells into rectangles: runs along x, then stacked along z.
  const colliders: PolygonFootprint[] = [];
  for (const [key, list] of groups) {
    const [lo, hi] = key.split('|').map(Number) as [number, number];
    const rows = new Map<number, number[]>();
    for (const [i, j] of list) {
      const r = rows.get(j);
      if (r) r.push(i);
      else rows.set(j, [i]);
    }
    const open = new Map<string, { i0: number; i1: number; j0: number; j1: number }>();
    const emit = (r: { i0: number; i1: number; j0: number; j1: number }) => {
      const x0 = r.i0 * C;
      const x1 = (r.i1 + 1) * C;
      const z0 = r.j0 * C;
      const z1 = (r.j1 + 1) * C;
      colliders.push({
        id: `body:${colliders.length}`,
        vertices: [
          { x: x0, z: z0 },
          { x: x1, z: z0 },
          { x: x1, z: z1 },
          { x: x0, z: z1 },
        ],
        minY: lo,
        maxY: hi,
      });
    };
    for (const j of [...rows.keys()].sort((a, b) => a - b)) {
      const xs = [...new Set(rows.get(j)!)].sort((a, b) => a - b);
      const runs: Array<[number, number]> = [];
      for (const i of xs) {
        const last = runs[runs.length - 1];
        if (last && i === last[1] + 1) last[1] = i;
        else runs.push([i, i]);
      }
      const next = new Map<string, { i0: number; i1: number; j0: number; j1: number }>();
      for (const [a, b] of runs) {
        const id = `${a},${b}`;
        const prev = open.get(id);
        if (prev && prev.j1 === j - 1) {
          prev.j1 = j;
          next.set(id, prev);
          open.delete(id);
        } else next.set(id, { i0: a, i1: b, j0: j, j1: j });
      }
      for (const r of open.values()) emit(r);
      open.clear();
      for (const [id, r] of next) open.set(id, r);
    }
    for (const r of open.values()) emit(r);
  }

  return {
    treads,
    colliders,
    stats: {
      candidates: cands.length,
      treads: treads.length,
      cells: kept,
      colliders: colliders.length,
      ms: Math.round(performance.now() - t0),
      msTreads: Math.round(tTreads - t0),
      msRaster: Math.round(tRaster - tTreads),
    },
  };
}
