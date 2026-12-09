import * as THREE from 'three';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import { Batch, type V3 } from './meshBatch';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';
import { deckHeightAt, type WalkDeck } from '../../walkDecks';

/**
 * Bryce Jordan Center (w432216054), the 1996 arena on University Drive.
 *
 * Plan comes from OSM: the outline is the brick base (four rounded entrance
 * lobes on its S, E, N and W faces and a service annex to the south-east),
 * building:part w388603609 is the 123 x 127 m arena drum, and the two 24 m
 * squares near its centre (with skillion parts on their flanks) are the
 * rooftop housings. What the photos add (aerial, front entrance, autumn
 * aerial):
 *  - a broad, very shallow white/silver roof inside a tall faceted metal rim
 *    that leans outward as it rises, with seams at every facet;
 *  - below the rim, pale square piers carrying dark ribbed panels over a band
 *    of blue-green glazing that tilts out at its head;
 *  - stepped red-brick volumes around the base, taller blocks flanking each
 *    entrance;
 *  - at each lobe, a flat concrete canopy with a rounded front over recessed
 *    glass doors; the main one (S lobe, where the straight walk from
 *    University Drive arrives) opens onto a wide concrete plaza with the
 *    brick sign tower by the road.
 *
 * Heights are set from the front photo's proportions against a ~4.5 m
 * canopy (brick 8 m, flanking blocks 12 m, rim 19-24.5 m) and are measured
 * from the entrance level, which sits ~2 m above the outline median: the
 * site falls away to the service annex.
 */

type P2 = [number, number];

/** Chord ends (A then B, in outline order) of each rounded entrance lobe. */
export const BJC_LOBES: Array<{ id: 'S' | 'E' | 'N' | 'W'; a: P2; b: P2; main: boolean }> = [
  { id: 'S', a: [632.55, -1259.05], b: [653.36, -1262.88], main: true },
  { id: 'E', a: [713.5, -1340.05], b: [710.34, -1362.75], main: false },
  { id: 'N', a: [661.59, -1400.93], b: [638.73, -1398.51], main: false },
  { id: 'W', a: [578.5, -1321.31], b: [581.73, -1298.64], main: false },
];

export const BJC_ARENA_PART = 'w388603609';
/** Glass doors sit this far behind each lobe chord. */
export const BJC_DOOR_RECESS = 2.0;
/** How far each canopy reaches out from its lobe chord. */
export const BJC_CANOPY_DEPTH = { main: 8.5, side: 7.5 };
/** Heights above the entrance level. */
export const BJC_H = {
  brick: 8,
  block: 12.2,
  glassHead: 12.4,
  rimBottom: 19,
  rimTop: 24.5,
  domeRise: 3.6,
  canopySoffit: 4.3,
  canopyTop: 5.0,
  doorHead: 3.3,
};
const RIM_BASE_OUT = 1.7;
const RIM_FLARE = 4.4;
const GLASS_TILT = 1.0;
const RING_SEGMENTS = 44;

const BRICK = 0x8c4433;
const CONCRETE = 0xd6d0c4;
const PIER = 0xe0dccf;
const RIM = 0xc4c8cc;
const ROOF = 0xe4e7e9;
const HOUSING = 0xa9adb1;
const DARK_PANEL = 0x45494e;
const GLAZING = 0x4f8a86;
const DOOR_GLASS = 0x2a3a3f;

const sub = (p: P2, q: P2): P2 => [p[0] - q[0], p[1] - q[1]];
const add = (p: P2, q: P2, s = 1): P2 => [p[0] + q[0] * s, p[1] + q[1] * s];
const len = (p: P2) => Math.hypot(p[0], p[1]);
const norm = (p: P2): P2 => {
  const l = len(p) || 1;
  return [p[0] / l, p[1] / l];
};

function nearestIndex(ring: number[][], p: P2): number {
  let best = 0;
  let bestD = Infinity;
  ring.forEach((q, i) => {
    const d = Math.hypot(q[0]! - p[0], q[1]! - p[1]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export function pointInRing(x: number, z: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const zi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const zj = ring[j]![1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Lobe frame: u along the chord A->B, n pointing into the building. */
export function lobeFrame(lobe: { a: P2; b: P2 }, outline: number[][]) {
  const u = norm(sub(lobe.b, lobe.a));
  let n: P2 = [-u[1], u[0]];
  const mid: P2 = [(lobe.a[0] + lobe.b[0]) / 2, (lobe.a[1] + lobe.b[1]) / 2];
  // Inward = toward the outline's centre (the lobes bulge 2-6 m, so a
  // point-in-outline probe can land inside on both sides).
  let cx = 0;
  let cz = 0;
  for (const p of outline) {
    cx += p[0]!;
    cz += p[1]!;
  }
  cx /= outline.length;
  cz /= outline.length;
  if (n[0] * (cx - mid[0]) + n[1] * (cz - mid[1]) < 0) n = [-n[0], -n[1]];
  const length = len(sub(lobe.b, lobe.a));
  /** World point at `s` metres along the chord and `d` metres into the building. */
  const at = (s: number, d: number): P2 => [lobe.a[0] + u[0] * s + n[0] * d, lobe.a[1] + u[1] * s + n[1] * d];
  return { u, n, length, at };
}

/** The outline arc between A and B (the shorter way round, ends included). */
function arcIndices(outline: number[][], a: P2, b: P2): number[] {
  const n = outline.length;
  const ia = nearestIndex(outline, a);
  const ib = nearestIndex(outline, b);
  const fwd = (ib - ia + n) % n;
  const out: number[] = [];
  if (fwd <= n / 2) for (let k = 0; k <= fwd; k++) out.push((ia + k) % n);
  else for (let k = 0; k <= n - fwd; k++) out.push((ia - k + n) % n);
  return out;
}

/**
 * The solid base: the OSM outline with each lobe arc replaced by a door
 * recess behind its chord, so the canopy area in front of the doors is open
 * ground. Also returns, per lobe, the index of the recessed door edge.
 */
export function bjcBaseRing(outline: number[][]): { ring: P2[]; doorEdges: number[] } {
  const n = outline.length;
  const drop = new Set<number>();
  const insertAfter = new Map<number, { lobe: number; pts: P2[] }>();
  BJC_LOBES.forEach((lobe, li) => {
    const arc = arcIndices(outline, lobe.a, lobe.b);
    const f = lobeFrame(lobe, outline);
    // Drop the interior arc points; keep A and B, add the recess between.
    for (let k = 1; k < arc.length - 1; k++) drop.add(arc[k]!);
    const forward = (arc[1]! - arc[0]! + n) % n === 1;
    const first = forward ? arc[0]! : arc[arc.length - 1]!;
    const pts: P2[] = forward
      ? [f.at(0, BJC_DOOR_RECESS), f.at(f.length, BJC_DOOR_RECESS)]
      : [f.at(f.length, BJC_DOOR_RECESS), f.at(0, BJC_DOOR_RECESS)];
    insertAfter.set(first, { lobe: li, pts });
  });
  const ring: P2[] = [];
  const doorEdges: number[] = new Array(BJC_LOBES.length).fill(-1);
  for (let i = 0; i < n; i++) {
    if (drop.has(i)) continue;
    ring.push([outline[i]![0]!, outline[i]![1]!]);
    const ins = insertAfter.get(i);
    if (ins) {
      ring.push(ins.pts[0]!);
      doorEdges[ins.lobe] = ring.length - 1;
      ring.push(ins.pts[1]!);
    }
  }
  return { ring, doorEdges };
}

/** Arena drum plan: the OSM part smoothed (Chaikin) and resampled evenly. */
export function bjcArenaRing(part: number[][], segments = RING_SEGMENTS): P2[] {
  let pts: P2[] = part.map((p) => [p[0]!, p[1]!]);
  for (let pass = 0; pass < 2; pass++) {
    const next: P2[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const q = pts[(i + 1) % pts.length]!;
      next.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25]);
      next.push([p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]);
    }
    pts = next;
  }
  const cum: number[] = [0];
  for (let i = 0; i < pts.length; i++) cum.push(cum[i]! + len(sub(pts[(i + 1) % pts.length]!, pts[i]!)));
  const total = cum[pts.length]!;
  const out: P2[] = [];
  let j = 0;
  for (let k = 0; k < segments; k++) {
    const s = (k / segments) * total;
    while (cum[j + 1]! < s) j++;
    const t = (s - cum[j]!) / (cum[j + 1]! - cum[j]! || 1);
    const p = pts[j]!;
    const q = pts[(j + 1) % pts.length]!;
    out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  // Counter-clockwise in XZ (positive signed area) so outward normals are consistent.
  if (ringSignedAreaXZ(out) < 0) out.reverse();
  return out;
}

/** Outward unit normals at each vertex of a smooth closed ring. */
function vertexNormals(ring: P2[]): P2[] {
  const sign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;
  const n = ring.length;
  return ring.map((_, i) => {
    const prev = ring[(i - 1 + n) % n]!;
    const next = ring[(i + 1) % n]!;
    const t = norm(sub(next, prev));
    return [sign * t[1], -sign * t[0]] as P2;
  });
}

export function offsetRing(ring: P2[], d: number): P2[] {
  const nn = vertexNormals(ring);
  return ring.map((p, i) => add(p, nn[i]!, d));
}

function centroid(ring: P2[]): P2 {
  let x = 0;
  let z = 0;
  for (const p of ring) {
    x += p[0];
    z += p[1];
  }
  return [x / ring.length, z / ring.length];
}

function faceNormal(a: V3, b: V3, c: V3): V3 {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const nx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
  const ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
  const nz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** Quad whose normal is taken from its own corners, flipped to agree with `hint`. */
function quadAuto(b: Batch, p0: V3, p1: V3, p2: V3, p3: V3, hint: V3): void {
  let n = faceNormal(p0, p1, p2);
  if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) n = [-n[0], -n[1], -n[2]];
  b.quad(p0, p1, p2, p3, n);
}

/** Walls along a closed ring, skipping edges in `skip`; offset outward. */
function ringWalls(b: Batch, ring: P2[], y0: number, y1: number, skip?: Set<number>, offset = 0): void {
  const sign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    if (skip?.has(i)) continue;
    const a = ring[i]!;
    const c = ring[(i + 1) % n]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const l = Math.hypot(dx, dz);
    if (l < 1e-3) continue;
    const nx = (sign * dz) / l;
    const nz = (-sign * dx) / l;
    const ax = a[0] + nx * offset;
    const az = a[1] + nz * offset;
    const bx = c[0] + nx * offset;
    const bz = c[1] + nz * offset;
    b.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], [nx, 0, nz], [0, y0 / 3], [l / 3, y1 / 3]);
  }
}

function lidRing(b: Batch, ring: P2[], y: number, facing: 'up' | 'down' = 'up'): void {
  b.lid({ outer: ring.map((p) => [p[0], p[1]]), holes: [] }, y, facing);
}

/** Terrain-following lid (paving): subdivided so it hugs the ground. */
function groundLid(batch: Batch, ring: P2[], height: (x: number, z: number) => number): void {
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const emit = (p: P2, q: P2, r: P2, depth: number) => {
    const l = Math.max(len(sub(q, p)), len(sub(r, q)), len(sub(p, r)));
    if (l > 2.5 && depth < 9) {
      const m = (s: P2, t: P2): P2 => [(s[0] + t[0]) / 2, (s[1] + t[1]) / 2];
      const pq = m(p, q);
      const qr = m(q, r);
      const rp = m(r, p);
      emit(p, pq, rp, depth + 1);
      emit(pq, q, qr, depth + 1);
      emit(rp, qr, r, depth + 1);
      emit(pq, qr, rp, depth + 1);
      return;
    }
    const v = [p, q, r].map(([x, z]): V3 => [x, height(x, z), z]);
    const ny = (v[1]![0] - v[0]![0]) * (v[2]![2] - v[0]![2]) - (v[1]![2] - v[0]![2]) * (v[2]![0] - v[0]![0]);
    const uv = (pt: V3): [number, number] => [pt[0] / 4, pt[2] / 4];
    if (ny <= 0) batch.tri(v[0]!, v[1]!, v[2]!, [0, 1, 0], uv(v[0]!), uv(v[1]!), uv(v[2]!));
    else batch.tri(v[0]!, v[2]!, v[1]!, [0, 1, 0], uv(v[0]!), uv(v[2]!), uv(v[1]!));
  };
  for (const [i, j, k] of faces) {
    const p = contour[i!]!;
    const q = contour[j!]!;
    const r = contour[k!]!;
    emit([p.x, p.y], [q.x, q.y], [r.x, r.y], 0);
  }
}

/** Closed n-gon approximating a circle (collision for round columns). */
function circleRing(c: P2, r: number, sides = 10): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < sides; k++) {
    const t = (k / sides) * Math.PI * 2;
    out.push([c[0] + Math.cos(t) * r, c[1] + Math.sin(t) * r]);
  }
  return out;
}

/**
 * Floor (and canopy) outline at a lobe: the door line recessed behind the
 * chord, then a flat-fronted canopy with rounded corners (superellipse)
 * reaching `depth` metres out. OSM only bulges each lobe 2-3 m, but the
 * photos show the canopy reaching well past the brick to either side.
 */
export function bjcLobeFloor(lobe: { a: P2; b: P2; main?: boolean }, outline: number[][]): P2[] {
  const f = lobeFrame(lobe, outline);
  const depth = lobe.main ? BJC_CANOPY_DEPTH.main : BJC_CANOPY_DEPTH.side;
  const half = f.length / 2 + 0.6;
  const ring: P2[] = [f.at(-0.2, BJC_DOOR_RECESS), f.at(f.length + 0.2, BJC_DOOR_RECESS)];
  const steps = 18;
  for (let k = 0; k <= steps; k++) {
    const t = (k / steps) * Math.PI;
    const c = Math.cos(t);
    const sn = Math.sin(t);
    const xs = Math.sign(c) * Math.abs(c) ** 0.75;
    const ys = Math.abs(sn) ** 0.75;
    ring.push(f.at(f.length / 2 + xs * half, -ys * depth));
  }
  return ring;
}

function maxGroundIn(ring: P2[], ground: (x: number, z: number) => number): number {
  let xs = Infinity;
  let xe = -Infinity;
  let zs = Infinity;
  let ze = -Infinity;
  let hi = -Infinity;
  for (const p of ring) {
    xs = Math.min(xs, p[0]);
    xe = Math.max(xe, p[0]);
    zs = Math.min(zs, p[1]);
    ze = Math.max(ze, p[1]);
    hi = Math.max(hi, ground(p[0], p[1]));
  }
  for (let x = xs; x <= xe; x += 1) {
    for (let z = zs; z <= ze; z += 1) if (pointInRing(x, z, ring)) hi = Math.max(hi, ground(x, z));
  }
  return hi;
}

/** Plaza ring in front of the main lobe, in (along chord, out from chord) metres. */
export function bjcPlazaRing(frame: ReturnType<typeof lobeFrame>): P2[] {
  const L = frame.length;
  const uv: P2[] = [
    [-4, 1.0],
    [L + 4, 1.0],
    [L + 11, -8],
    [L + 8, -30],
    [-8, -30],
    [-11, -8],
  ];
  return uv.map(([s, d]) => frame.at(s, d));
}

export function createBryceJordanLandmark(ctx: LandmarkContext): LandmarkResult {
  const { building, parts, groundY, foundation, materials, sampleGround } = ctx;
  const group = new THREE.Group();
  group.name = 'LandmarkBryceJordanCenter';
  const outline = building.footprint.outer;

  // ---- Materials -------------------------------------------------------
  const brickMat = materials.walls.modern_brick.clone();
  brickMat.color.setHex(BRICK);
  brickMat.roughness = 0.9;
  const std = (color: number, roughness: number, metalness: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const concreteMat = std(CONCRETE, 0.88, 0.02);
  const pierMat = std(PIER, 0.8, 0.02);
  const rimMat = std(RIM, 0.38, 0.55, { envMapIntensity: 1.1 });
  const roofMat = std(ROOF, 0.5, 0.3, { envMapIntensity: 0.9 });
  const housingMat = std(HOUSING, 0.6, 0.35);
  const darkMat = std(DARK_PANEL, 0.6, 0.3);
  const glazingMat = std(GLAZING, 0.12, 0.55, { envMapIntensity: 1.3 });
  const doorGlassMat = std(DOOR_GLASS, 0.08, 0.5, { envMapIntensity: 1.3 });
  const pavingMat = std(0xcfc9bd, 0.92, 0.0, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const ownMats = [brickMat, concreteMat, pierMat, rimMat, roofMat, housingMat, darkMat, glazingMat, doorGlassMat, pavingMat];

  const brick = new Batch();
  const concrete = new Batch();
  const pier = new Batch();
  const rim = new Batch();
  const roof = new Batch();
  const housing = new Batch();
  const dark = new Batch();
  const glazing = new Batch();
  const doorGlass = new Batch();
  const paving = new Batch();
  const flatRoof = new Batch();

  // ---- Datum -----------------------------------------------------------
  // Entrance level: the highest ground along the four door lines (the lobes
  // sit 2-3 m above the outline median; the annex falls to -7 m).
  const frames = BJC_LOBES.map((l) => lobeFrame(l, outline));
  const floors = BJC_LOBES.map((l) => bjcLobeFloor(l, outline));
  // Each entrance floor is level with the highest ground under its canopy:
  // the DEM dips ~2 m at the door lines (it sees under the old drum), so the
  // canopy floor is a level deck wherever the ground falls below it.
  const doorFloors = floors.map((ring) => maxGroundIn(ring, sampleGround) + 0.08);
  const floor = Math.max(groundY, ...doorFloors);
  let lowest = groundY - foundation;
  for (const p of outline) lowest = Math.min(lowest, sampleGround(p[0]!, p[1]!) - 0.6);
  const Y = (h: number) => floor + h;

  // ---- Brick base: outline with recessed doors ---------------------------
  const { ring: base, doorEdges } = bjcBaseRing(outline);
  const doorSet = new Set(doorEdges);
  ringWalls(brick, base, lowest, Y(BJC_H.brick), doorSet);
  // Door edges: foundation below, brick above the door head.
  BJC_LOBES.forEach((_, li) => {
    const i = doorEdges[li]!;
    const a = base[i]!;
    const c = base[(i + 1) % base.length]!;
    const seg: P2[] = [a, c];
    const fl = doorFloors[li]!;
    ringWallsOpen(brick, seg, lowest, fl - 0.05);
    ringWallsOpen(brick, seg, fl + BJC_H.doorHead + 0.35, Y(BJC_H.brick));
  });
  // Light coping and the flat roof.
  ringWalls(concrete, base, Y(BJC_H.brick), Y(BJC_H.brick + 0.35), undefined, 0.06);
  lidRing(flatRoof, base, Y(BJC_H.brick + 0.3));

  // ---- Flanking brick blocks at every entrance (stepped) -----------------
  // Each block is fitted inside the brick base (the outline steps in and out
  // beside the lobes), shrinking or moving inward until all corners are in.
  const fitBlock = (f: (typeof frames)[number], s: number, d0: number, w: number, depth: number) => {
    for (let push = 0; push <= 10; push += 1) {
      for (const scale of [1, 0.8, 0.6]) {
        const ww = w * scale;
        const corners = [
          f.at(s - ww / 2, d0 + push),
          f.at(s + ww / 2, d0 + push),
          f.at(s + ww / 2, d0 + push + depth),
          f.at(s - ww / 2, d0 + push + depth),
        ];
        if (corners.every((c) => pointInRing(c[0], c[1], base))) {
          return { c: f.at(s, d0 + push + depth / 2), w: ww };
        }
      }
    }
    return null;
  };
  frames.forEach((f, li) => {
    const lobe = BJC_LOBES[li]!;
    const tall = lobe.main ? BJC_H.block + 1.2 : BJC_H.block;
    for (const s of [-2.6, f.length + 2.6]) {
      const blk = fitBlock(f, s, BJC_DOOR_RECESS + 0.6, 7.5, 10);
      if (blk) {
        brick.box(blk.c[0], blk.c[1], Y(BJC_H.brick), Y(tall), f.u[0], f.u[1], blk.w, 10);
        concrete.box(blk.c[0], blk.c[1], Y(tall), Y(tall + 0.35), f.u[0], f.u[1], blk.w + 0.15, 10.15);
      }
      // A lower step behind, toward the drum.
      const step = fitBlock(f, s, BJC_DOOR_RECESS + 10.6, 6, 6);
      if (step) {
        brick.box(step.c[0], step.c[1], Y(BJC_H.brick), Y(tall - 2.4), f.u[0], f.u[1], step.w, 6);
        concrete.box(step.c[0], step.c[1], Y(tall - 2.4), Y(tall - 2.1), f.u[0], f.u[1], step.w + 0.15, 6.15);
      }
    }
    // Brick head over the doors, set back above the canopy.
    const hc = f.at(f.length / 2, BJC_DOOR_RECESS + 2.5);
    brick.box(hc[0], hc[1], Y(BJC_H.brick), Y(BJC_H.brick + 2.2), f.u[0], f.u[1], f.length - 2, 5);
    concrete.box(hc[0], hc[1], Y(BJC_H.brick + 2.2), Y(BJC_H.brick + 2.5), f.u[0], f.u[1], f.length - 1.85, 5.15);
  });
  // A thin light band (soldier course) round the base at canopy height.
  ringWalls(concrete, base, Y(4.6), Y(4.9), doorSet, 0.04);

  // ---- Arena drum: piers, glazing, ribbed panels -------------------------
  const arenaPart = parts.find((p) => p.id === BJC_ARENA_PART);
  const ring = bjcArenaRing(arenaPart ? arenaPart.footprint.outer : outline);
  const normals = vertexNormals(ring);
  const centre = centroid(ring);
  const N = ring.length;
  const yB = Y(BJC_H.brick + 0.3);
  const yG = Y(BJC_H.glassHead);
  const yR = Y(BJC_H.rimBottom);
  for (let i = 0; i < N; i++) {
    const a = ring[i]!;
    const c = ring[(i + 1) % N]!;
    const na = normals[i]!;
    const nc = normals[(i + 1) % N]!;
    const edge = sub(c, a);
    const el = len(edge);
    const t = norm(edge);
    const fn: P2 = [t[1], -t[0]];
    const out: P2 = fn[0] * na[0] + fn[1] * na[1] >= 0 ? fn : [-fn[0], -fn[1]];
    // Tilted glazing: foot on the ring, head pushed out.
    const g0a = add(a, na, 0.15);
    const g0c = add(c, nc, 0.15);
    const g1a = add(a, na, GLASS_TILT);
    const g1c = add(c, nc, GLASS_TILT);
    quadAuto(glazing, [g0a[0], yB, g0a[1]], [g0c[0], yB, g0c[1]], [g1c[0], yG, g1c[1]], [g1a[0], yG, g1a[1]], [out[0], 0.2, out[1]]);
    // Mullions on the glazing.
    const mullions = Math.max(2, Math.round(el / 2.4));
    for (let k = 1; k < mullions; k++) {
      const s = k / mullions;
      const m0 = add(g0a, sub(g0c, g0a), s);
      const m1 = add(g1a, sub(g1c, g1a), s);
      const mid: P2 = [(m0[0] + m1[0]) / 2, (m0[1] + m1[1]) / 2];
      dark.box(mid[0], mid[1], yB, yG, t[0], t[1], 0.12, GLASS_TILT - 0.6);
    }
    // Head cap closing the tilt.
    quadAuto(dark, [a[0], yG, a[1]], [c[0], yG, c[1]], [g1c[0], yG, g1c[1]], [g1a[0], yG, g1a[1]], [0, 1, 0]);
    // Ribbed dark panel from the glazing head to the rim.
    quadAuto(dark, [a[0], yG, a[1]], [c[0], yG, c[1]], [c[0], yR, c[1]], [a[0], yR, a[1]], [out[0], 0, out[1]]);
    const ribs = Math.max(3, Math.round(el / 1.1));
    for (let k = 1; k < ribs; k++) {
      const p = add(a, edge, k / ribs);
      const q = add(p, out, 0.12);
      dark.box(q[0], q[1], yG + 0.2, yR, t[0], t[1], 0.22, 0.24);
    }
    // Pale pier at every facet joint.
    const pp = add(a, na, 0.55);
    const tn: P2 = [-na[1], na[0]];
    pier.box(pp[0], pp[1], Y(BJC_H.brick + 0.3), yR + 0.6, tn[0], tn[1], 1.3, 1.5);
  }
  // Lid at the rim base (hidden from outside; closes the drum top).
  lidRing(dark, ring, yR, 'down');

  // ---- Rim: faceted, leaning out as it rises -----------------------------
  const rimLo = offsetRing(ring, RIM_BASE_OUT);
  const rimHi = offsetRing(ring, RIM_FLARE);
  const yT = Y(BJC_H.rimTop);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const lo0 = rimLo[i]!;
    const lo1 = rimLo[j]!;
    const hi0 = rimHi[i]!;
    const hi1 = rimHi[j]!;
    const o: P2 = norm(add(normals[i]!, normals[j]!));
    quadAuto(rim, [lo0[0], yR, lo0[1]], [lo1[0], yR, lo1[1]], [hi1[0], yT, hi1[1]], [hi0[0], yT, hi0[1]], [o[0], -0.3, o[1]]);
    // Soffit from the drum to the rim foot.
    const r0 = ring[i]!;
    const r1 = ring[j]!;
    quadAuto(dark, [r0[0], yR, r0[1]], [r1[0], yR, r1[1]], [lo1[0], yR, lo1[1]], [lo0[0], yR, lo0[1]], [0, -1, 0]);
    // Roof-edge lip.
    quadAuto(rim, [hi0[0], yT, hi0[1]], [hi1[0], yT, hi1[1]], [hi1[0], yT + 0.55, hi1[1]], [hi0[0], yT + 0.55, hi0[1]], [o[0], 0, o[1]]);
    // Seam strips at each facet joint and mid-facet.
    for (const s of [0, 0.5]) {
      const lo = add(lo0, sub(lo1, lo0), s);
      const hi = add(hi0, sub(hi1, hi0), s);
      const nn = norm(add(normals[i]!, normals[j]!, s));
      const tt: P2 = [-nn[1], nn[0]];
      const w = s === 0 ? 0.22 : 0.12;
      const lift = 0.07;
      const pA: V3 = [lo[0] - tt[0] * w + nn[0] * lift, yR + 0.05, lo[1] - tt[1] * w + nn[1] * lift];
      const pB: V3 = [lo[0] + tt[0] * w + nn[0] * lift, yR + 0.05, lo[1] + tt[1] * w + nn[1] * lift];
      const pC: V3 = [hi[0] + tt[0] * w + nn[0] * lift, yT, hi[1] + tt[1] * w + nn[1] * lift];
      const pD: V3 = [hi[0] - tt[0] * w + nn[0] * lift, yT, hi[1] - tt[1] * w + nn[1] * lift];
      quadAuto(dark, pA, pB, pC, pD, [nn[0], -0.3, nn[1]]);
    }
  }

  // ---- Shallow roof --------------------------------------------------------
  const roofEdge = offsetRing(ring, RIM_FLARE - 0.15);
  const yE = yT + 0.5;
  const steps = 9;
  const domeY = (s: number) => yE + BJC_H.domeRise * (1 - s * s);
  const ringAt = (s: number): P2[] => roofEdge.map((p) => [centre[0] + (p[0] - centre[0]) * s, centre[1] + (p[1] - centre[1]) * s]);
  for (let k = 0; k < steps; k++) {
    const s0 = 1 - k / steps;
    const s1 = 1 - (k + 1) / steps;
    const r0 = ringAt(s0);
    const r1 = ringAt(s1);
    const y0 = domeY(s0);
    const y1 = domeY(s1);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      if (k === steps - 1) {
        const c: V3 = [centre[0], y1, centre[1]];
        let n = faceNormal([r0[i]![0], y0, r0[i]![1]], [r0[j]![0], y0, r0[j]![1]], c);
        if (n[1] < 0) n = [-n[0], -n[1], -n[2]];
        roof.tri([r0[i]![0], y0, r0[i]![1]], [r0[j]![0], y0, r0[j]![1]], c, n, [0, 0], [1, 0], [0.5, 1]);
        // Keep winding consistent with the normal.
        continue;
      }
      quadAuto(roof, [r0[i]![0], y0, r0[i]![1]], [r0[j]![0], y0, r0[j]![1]], [r1[j]![0], y1, r1[j]![1]], [r1[i]![0], y1, r1[i]![1]], [0, 1, 0]);
    }
  }
  // Faint radial seams on the roof.
  for (let i = 0; i < N; i += 2) {
    for (let k = 0; k < steps - 2; k++) {
      const s0 = 1 - k / steps;
      const s1 = 1 - (k + 1) / steps;
      const p0 = ringAt(s0)[i]!;
      const p1 = ringAt(s1)[i]!;
      const d = norm(sub(p1, p0));
      const w: P2 = [-d[1] * 0.12, d[0] * 0.12];
      const y0 = domeY(s0) + 0.06;
      const y1 = domeY(s1) + 0.06;
      quadAuto(rim, [p0[0] - w[0], y0, p0[1] - w[1]], [p0[0] + w[0], y0, p0[1] + w[1]], [p1[0] + w[0], y1, p1[1] + w[1]], [p1[0] - w[0], y1, p1[1] - w[1]], [0, 1, 0]);
    }
  }

  // ---- Rooftop housings (OSM parts near the centre) -----------------------
  const crown = domeY(0);
  const roofAt = (x: number, z: number) => {
    // Scale of this point within the roof edge, along its bearing from the centre.
    const bearing = Math.atan2(z - centre[1], x - centre[0]);
    let edgeR = 1;
    let bestD = Infinity;
    for (const p of roofEdge) {
      let d = Math.abs(Math.atan2(p[1] - centre[1], p[0] - centre[0]) - bearing);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < bestD) {
        bestD = d;
        edgeR = len(sub(p, centre));
      }
    }
    return domeY(Math.min(1, len(sub([x, z], centre)) / edgeR));
  };
  for (const p of parts) {
    if (p.id === BJC_ARENA_PART) continue;
    const pr: P2[] = p.footprint.outer.map((q) => [q[0]!, q[1]!]);
    if (pr.length < 3) continue;
    let foot = Infinity;
    for (const q of pr) foot = Math.min(foot, roofAt(q[0], q[1]));
    const isMain = (p.tags?.['roof:shape'] ?? '') !== 'skillion';
    const top = isMain ? crown + 3.4 : crown + 1.7;
    ringWalls(housing, pr, foot - 0.6, top);
    lidRing(housing, pr, top);
    if (isMain) {
      // Louvre band and a thin cap.
      ringWalls(dark, pr, top - 1.5, top - 0.6, undefined, 0.04);
      ringWalls(rim, pr, top, top + 0.25, undefined, 0.08);
    }
  }

  // ---- Entrances: canopies, doors, plaza ---------------------------------
  const extraCollision: number[][][] = [base.map((p) => [p[0], p[1]])];
  const canopyClear: number[][][] = [rimHi.map((p) => [p[0], p[1]])];
  const walkDecks: WalkDeck[] = [];
  const paved: number[][][] = [];
  frames.forEach((f, li) => {
    const lobe = BJC_LOBES[li]!;
    const fl = doorFloors[li]!;
    const under = floors[li]!;
    // Canopy: the floor polygon widened a little at the door line.
    const canopy: P2[] = [f.at(-0.6, BJC_DOOR_RECESS), f.at(f.length + 0.6, BJC_DOOR_RECESS), ...under.slice(2)];
    const ys = fl + BJC_H.canopySoffit;
    const yt = fl + BJC_H.canopyTop;
    if (ringSignedAreaXZ(canopy) < 0) canopy.reverse();
    lidRing(concrete, canopy, ys, 'down');
    lidRing(concrete, canopy, yt, 'up');
    ringWalls(concrete, canopy, ys, yt);
    canopyClear.push(canopy.map((p) => [p[0], p[1]]));
    // Level floor under the canopy (a walk deck where the ground dips), with
    // a concrete curb wherever its edge stands above the ground.
    groundLid(paving, under, (x, z) => Math.max(sampleGround(x, z), fl) + 0.07);
    paved.push(under.map((p) => [p[0], p[1]]));
    walkDecks.push({ ax: under[0]![0], az: under[0]![1], bx: under[1]![0], bz: under[1]![1], halfWidth: 0, ya: fl + 0.07, yb: fl + 0.07, polygon: under.map((p) => [p[0], p[1]]) });
    for (let k = 1; k < under.length; k++) {
      const p = under[k]!;
      const q = under[(k + 1) % under.length]!;
      const gLow = Math.min(sampleGround(p[0], p[1]), sampleGround(q[0], q[1]));
      if (gLow < fl - 0.05) ringWallsOpen(concrete, [p, q], gLow - 0.3, fl + 0.07);
    }
    // Two round columns near the canopy front.
    for (const s of [0.3, 0.7]) {
      const c = f.at(f.length * s, -((lobe.main ? BJC_CANOPY_DEPTH.main : BJC_CANOPY_DEPTH.side) - 1.3));
      const g = Math.min(sampleGround(c[0], c[1]), fl);
      const ring8 = circleRing(c, 0.38, 12);
      for (let k = 0; k < ring8.length; k++) {
        const p = ring8[k]!;
        const q = ring8[(k + 1) % ring8.length]!;
        const nx = (p[0]! + q[0]! - 2 * c[0]) / 2;
        const nz = (p[1]! + q[1]! - 2 * c[1]) / 2;
        const l = Math.hypot(nx, nz) || 1;
        concrete.quad([p[0]!, g - 0.3, p[1]!], [q[0]!, g - 0.3, q[1]!], [q[0]!, ys, q[1]!], [p[0]!, ys, p[1]!], [nx / l, 0, nz / l]);
      }
      extraCollision.push(circleRing(c, 0.42, 10));
    }
    // Recessed glass doors along the door line.
    const d0 = f.at(0, BJC_DOOR_RECESS);
    const d1 = f.at(f.length, BJC_DOOR_RECESS);
    const out: P2 = [-f.n[0], -f.n[1]];
    const g0 = fl - 0.3;
    const g1 = fl + BJC_H.doorHead + 0.35;
    quadAuto(doorGlass, [d0[0] + out[0] * 0.05, g0, d0[1] + out[1] * 0.05], [d1[0] + out[0] * 0.05, g0, d1[1] + out[1] * 0.05], [d1[0] + out[0] * 0.05, g1, d1[1] + out[1] * 0.05], [d0[0] + out[0] * 0.05, g1, d0[1] + out[1] * 0.05], [out[0], 0, out[1]]);
    const bays = Math.round(f.length / 1.8);
    for (let k = 0; k <= bays; k++) {
      const p = f.at((f.length * k) / bays, BJC_DOOR_RECESS - 0.12);
      dark.box(p[0], p[1], g0, g1, f.u[0], f.u[1], k % 3 === 0 ? 0.45 : 0.14, 0.2);
    }
    const head = f.at(f.length / 2, BJC_DOOR_RECESS - 0.12);
    dark.box(head[0], head[1], fl + 2.55, fl + 2.75, f.u[0], f.u[1], f.length, 0.22);
    dark.box(head[0], head[1], g1 - 0.25, g1, f.u[0], f.u[1], f.length, 0.24);

    if (lobe.main) {
      const plaza = bjcPlazaRing(f);
      // A gentle ramp from the canopy floor out across the plaza (1:16 or
      // flatter) so its front edge meets the paving flush, not as a step.
      const rampA = f.at(f.length / 2, -(BJC_CANOPY_DEPTH.main - 0.6));
      const rampB = f.at(f.length / 2, -22);
      const ramp: WalkDeck = {
        ax: rampA[0],
        az: rampA[1],
        bx: rampB[0],
        bz: rampB[1],
        halfWidth: f.length / 2 + 4,
        ya: fl + 0.07,
        yb: Math.min(fl, sampleGround(rampB[0], rampB[1])) + 0.09,
      };
      walkDecks.push(ramp);
      groundLid(paving, plaza, (x, z) => Math.max(sampleGround(x, z) + 0.09, deckHeightAt(ramp, x, z) ?? -Infinity));
      paved.push(plaza.map((p) => [p[0], p[1]]));
      // Brick sign tower at the plaza's road corner (the west one: the service
      // annex flanks the east side), dark display panel facing the road.
      const SIGN_S = -8;
      const SIGN_D = -27;
      const sc = f.at(SIGN_S, SIGN_D);
      const sg = sampleGround(sc[0], sc[1]);
      brick.box(sc[0], sc[1], sg - 0.4, sg + 7.2, f.u[0], f.u[1], 2.4, 1.4);
      concrete.box(sc[0], sc[1], sg + 7.2, sg + 7.55, f.u[0], f.u[1], 2.7, 1.7);
      const panel = add(sc, out, 0.72);
      dark.box(panel[0], panel[1], sg + 3.2, sg + 6.2, f.u[0], f.u[1], 2.0, 0.08);
      const hw = 1.2;
      const hd = 0.7;
      extraCollision.push([
        f.at(SIGN_S - hw, SIGN_D + hd),
        f.at(SIGN_S + hw, SIGN_D + hd),
        f.at(SIGN_S + hw, SIGN_D - hd),
        f.at(SIGN_S - hw, SIGN_D - hd),
      ]);
      // The plaza is open paving in every photo: no tree stands on it.
      canopyClear.push(plaza.map((p) => [p[0], p[1]]));
    }
  });

  // ---- Meshes ------------------------------------------------------------
  let triangleEstimate = 0;
  const addMesh = (b: Batch, mat: THREE.Material, name: string, cast = true) => {
    const mesh = b.toMesh(mat, name, cast);
    if (!mesh) return;
    triangleEstimate += b.triangles;
    group.add(mesh);
  };
  addMesh(brick, brickMat, 'BJCBrick');
  addMesh(concrete, concreteMat, 'BJCConcrete');
  addMesh(pier, pierMat, 'BJCPiers');
  addMesh(rim, rimMat, 'BJCRim');
  addMesh(roof, roofMat, 'BJCRoof');
  addMesh(housing, housingMat, 'BJCHousings');
  addMesh(dark, darkMat, 'BJCDarkPanels');
  addMesh(glazing, glazingMat, 'BJCGlazing');
  addMesh(doorGlass, doorGlassMat, 'BJCDoors');
  addMesh(paving, pavingMat, 'BJCPlaza', false);
  addMesh(flatRoof, materials.roofs.flat, 'BJCFlatRoofs');
  group.userData.disposeExtras = () => ownMats.forEach((m) => m.dispose());

  return {
    group,
    windowSpecs: [],
    triangleEstimate,
    extraCollision,
    replaceOutlineCollision: true,
    paved,
    canopyClear,
    walkDecks,
  };
}

/** Walls along an open polyline (both faces not needed: outward only). */
function ringWallsOpen(b: Batch, seg: P2[], y0: number, y1: number): void {
  if (y1 <= y0) return;
  const a = seg[0]!;
  const c = seg[1]!;
  const dx = c[0] - a[0];
  const dz = c[1] - a[1];
  const l = Math.hypot(dx, dz) || 1;
  // Either side may face out; draw both.
  b.quad([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], y1, c[1]], [a[0], y1, a[1]], [dz / l, 0, -dx / l]);
  b.quad([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], y1, c[1]], [a[0], y1, a[1]], [-dz / l, 0, dx / l]);
}
