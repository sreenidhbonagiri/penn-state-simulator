import * as THREE from 'three';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import { Batch, type V3 } from './meshBatch';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Millennium Science Complex (r5760727), Rafael Viñoly Architects, 2011.
 *
 * OSM draws the outline as an L with an 11-hole multipolygon and a handful of
 * floating building:parts, so the generic extruder showed thin grey slabs.
 * The parts still carry the plan; the photos supply the rest.
 *
 * From references (Penn State News 2010, Thornton Tomasetti, Viñoly project
 * page, AE thesis "Building Statistics", Viñoly/Dwell/Architect photos):
 *  - two wings of about 110 ft width meeting in an L; the corner is lifted on a
 *    ~150 ft cantilever over an open plaza, with a square opening through it
 *    above a gravel garden (the 28 m OSM hole at the corner);
 *  - roofs step back ~110 ft per level toward the wing ends (OSM parts at
 *    6-8 m end at 136 m, 10-12 m at 103 m: a 33 m step), all as green roofs;
 *  - precast panels in a rust-red "Penn State" brick, recessed dark-fired brick
 *    bands, continuous ribbon glass broken by an exterior sunshade; a grey
 *    louvred penthouse and white mechanical boxes on top (OSM 18-22 m parts);
 *  - storey height ~19 ft (5.8 m); the cantilever soffit is a rust metal plane
 *    that rises from the ground-floor glass toward the tip; low glass
 *    pavilions sit beneath it; the opening is lined in white panels.
 * Approximations: soffit heights, the slope's start, pavilion sizes, the
 * penthouse extent and the garden layout are read off photos, not drawings.
 *
 * Plan coordinates: (a, b) along the two outer walls from the outer corner,
 * a along the wing that ends at Pollock Road, b along the wing ending at Bigler.
 */

const APEX: [number, number] = [198.52, -577.06];
const U1: [number, number] = [0.77526, 0.631642];
const U2: [number, number] = [0.634788, -0.772686];

const FLOOR = 5.8;
const STOREYS = [0, FLOOR, 2 * FLOOR];
const ROOF = 3 * FLOOR; // 17.4
const PARAPET = ROOF + 0.9;
const PENT_TOP = PARAPET + 3.4;

/** Wing widths (OSM). */
const W1_W = 35.8;
const W2_W = 36.1;
/**
 * Wing end walls from the Penn State OPP 2025/26 footprint (0038001): 135.6
 * at Pollock Road and 169.2 at the Bigler Road loading dock. The OSM outline
 * runs on to 143.5 and 175.5, which put the brick fin frames across the
 * Pollock sidewalk and into the road, and across the dock drive; the OPP
 * planimetric pavement there is open sidewalk and drive.
 */
export const MS_WING_END: readonly [number, number] = [135.6, 169.2];
/** Fin piers straddle each end wall (depth out of the wall, depth into it). */
const FIN_OUT = 1.0;
const FIN_IN = 0.8;
/** Enclosed ground floor (OSM 0-2 m parts). */
const W1_GF: [number, number] = [51.1, 128.9];
const W2_GF: [number, number] = [50.7, 168.4];
/** Upper level ends (OSM 6-8 m and 10-12 m parts). */
const L2_END: [number, number] = [136.1, 135.4];
const L3_END: [number, number] = [103.2, 102.0];
/** Inner corner chamfer. */
const CH_A: [number, number] = [56.5, 35.8];
const CH_B: [number, number] = [36.1, 56.2];
/** Opening over the garden (OSM corner hole). */
const HOLE = { a0: 9.2, a1: 28.7, b0: 9.0, b1: 28.5 };
/** Soffit: height at the ground-floor face and at the tip; slope runs on into the long walls. */
const SOFFIT_LOW = 4.2;
const SOFFIT_TIP = 8.0;
const SLOPE_FOOT = 80;

type AB = [number, number];

export function msW(a: number, b: number): [number, number] {
  return [APEX[0] + a * U1[0] + b * U2[0], APEX[1] + a * U1[1] + b * U2[1]];
}

/** Plan coordinates of a world point (the basis is 0.2 deg off square). */
export function msAB(x: number, z: number): AB {
  const dx = x - APEX[0];
  const dz = z - APEX[1];
  const det = U1[0] * U2[1] - U2[0] * U1[1];
  return [(dx * U2[1] - dz * U2[0]) / det, (U1[0] * dz - U1[1] * dx) / det];
}

const inRect = (a: number, b: number, a0: number, a1: number, b0: number, b1: number, e = 1e-3) =>
  a >= a0 - e && a <= a1 + e && b >= b0 - e && b <= b1 + e;

/** Inside an enclosed ground floor. */
export function msEnclosed(a: number, b: number): boolean {
  return inRect(a, b, W1_GF[0], W1_GF[1], 0, W1_W) || inRect(a, b, 0, W2_W, W2_GF[0], W2_GF[1]);
}

/** Distance along the wing used by the soffit slope. */
function wingM(a: number, b: number): number {
  if (b <= W1_W && a > W2_W) return a;
  if (a <= W2_W && b > W1_W) return b;
  return Math.max(a, b);
}

/** Underside of the mass above open ground, metres above the pad. */
export function msSoffit(a: number, b: number): number {
  const m = wingM(a, b);
  // The chamfer pocket past the ground-floor line stays at the low soffit
  // (continuous); further out (the wing-end overhangs) it is the floor line.
  if (m >= W1_GF[0]) return m < CH_A[0] + 1 ? SOFFIT_LOW : FLOOR;
  return SOFFIT_LOW + (SOFFIT_TIP - SOFFIT_LOW) * (1 - m / W1_GF[0]);
}

/** Top of the storefront glass where the soffit line runs down the long walls. */
function storefrontTop(a: number, b: number): number {
  const m = b <= W1_W + 1e-3 && a >= W1_GF[0] - 1e-3 ? a : a <= W2_W + 1e-3 && b >= W2_GF[0] - 1e-3 ? b : -1;
  if (m < 0 || m > SLOPE_FOOT) return 0;
  return SOFFIT_LOW * Math.min(1, (SLOPE_FOOT - m) / (SLOPE_FOOT - W1_GF[0]));
}

const BRICK = 0x84412b;
const DARK_BRICK = 0x5c2c20;
const SOFFIT = 0x8d4b31;
const SHADE = 0xc5c8cc;
const LOUVRE = 0x9ea3a8;
const WHITE = 0xecebe6;
const GREEN_ROOF = 0x6c7b3b;
const PAVING = 0xbfbab0;

interface Bands {
  brick: Batch;
  dark: Batch;
  glass: Batch;
  metal: Batch;
  shade: Batch;
}

type Fn = (a: number, b: number) => number;

function lerpAB(p: AB, q: AB, t: number): AB {
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

/**
 * Banded brick walls around a plan ring. Each storey: brick spandrel, a
 * recessed dark brick course, recessed ribbon glass with mullions and a
 * sunshade blade, brick lintel; parapet above ROOF. `bottom`/`top` clip the
 * bands per point (soffit, terraces); `store` adds storefront glass below.
 */
function bandedRing(
  out: Bands,
  ring: AB[],
  base: number,
  bottom: Fn,
  top: Fn,
  opts: { store?: Fn; invert?: boolean; foundation?: number } = {},
) {
  const world = ring.map(([a, b]) => msW(a, b));
  const sign = (ringSignedAreaXZ(world) >= 0 ? 1 : -1) * (opts.invert ? -1 : 1);
  const bands: Array<[number, number, 'brick' | 'dark' | 'glass']> = [];
  // The site falls ~7 m from the plaza to the wing ends: where the ground
  // drops below the plaza datum the walls show further banded storeys.
  const below: number[] = [];
  for (let f = -FLOOR; f > -(opts.foundation ?? 0) - FLOOR; f -= FLOOR) below.unshift(f);
  for (const f of [...below, ...STOREYS]) {
    bands.push([f, f + 2.6, 'brick'], [f + 2.6, f + 2.95, 'dark'], [f + 2.95, f + 5.35, 'glass'], [f + 5.35, f + FLOOR, 'brick']);
  }
  bands.push([ROOF, PARAPET, 'brick']);
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const pa = ring[i]!;
    const pb = ring[(i + 1) % n]!;
    const wa = world[i]!;
    const wb = world[(i + 1) % n]!;
    const len = Math.hypot(wb[0] - wa[0], wb[1] - wa[1]);
    if (len < 1e-3) continue;
    const ux = (wb[0] - wa[0]) / len;
    const uz = (wb[1] - wa[1]) / len;
    const nx = sign * uz;
    const nz = -sign * ux;
    const nrm: V3 = [nx, 0, nz];
    const pieces = Math.max(1, Math.round(len / 1.5));
    for (let k = 0; k < pieces; k++) {
      const s0 = lerpAB(pa, pb, k / pieces);
      const s1 = lerpAB(pa, pb, (k + 1) / pieces);
      const p0 = msW(s0[0], s0[1]);
      const p1 = msW(s1[0], s1[1]);
      const lo = [bottom(s0[0], s0[1]), bottom(s1[0], s1[1])];
      const hi = [top(s0[0], s0[1]), top(s1[0], s1[1])];
      const st = opts.store ? [opts.store(s0[0], s0[1]), opts.store(s1[0], s1[1])] : [0, 0];
      // Storefront glass runs from the plaza datum (or the wall foot) up to `st`.
      const sb = [Math.max(lo[0]!, 0), Math.max(lo[1]!, 0)];
      if (st[0]! > sb[0]! + 0.01 || st[1]! > sb[1]! + 0.01) {
        const y0 = Math.min(sb[0]!, sb[1]!);
        const off = -0.12;
        out.glass.quad(
          [p0[0] + nx * off, base + sb[0]!, p0[1] + nz * off],
          [p1[0] + nx * off, base + sb[1]!, p1[1] + nz * off],
          [p1[0] + nx * off, base + Math.max(st[1]!, sb[1]!), p1[1] + nz * off],
          [p0[0] + nx * off, base + Math.max(st[0]!, sb[0]!), p0[1] + nz * off],
          nrm,
        );
        const h = Math.max(st[0]!, st[1]!) - y0;
        if (h > 0.2) out.metal.box(p0[0] + nx * (off + 0.04), p0[1] + nz * (off + 0.04), base + y0, base + Math.max(st[0]!, y0 + 0.1), ux, uz, 0.07, 0.1);
      }
      for (const [ya, yb, kind] of bands) {
        const above = ya >= -1e-6;
        const b0 = Math.min(yb, Math.max(ya, lo[0]!, above ? st[0]! : -Infinity));
        const b1 = Math.min(yb, Math.max(ya, lo[1]!, above ? st[1]! : -Infinity));
        const t0 = Math.max(ya, Math.min(yb, hi[0]!));
        const t1 = Math.max(ya, Math.min(yb, hi[1]!));
        if (t0 - b0 < 0.01 && t1 - b1 < 0.01) continue;
        const off = kind === 'glass' ? -0.32 : kind === 'dark' ? -0.03 : 0;
        const target = kind === 'glass' ? out.glass : kind === 'dark' ? out.dark : out.brick;
        const q0: V3 = [p0[0] + nx * off, base + b0, p0[1] + nz * off];
        const q1: V3 = [p1[0] + nx * off, base + b1, p1[1] + nz * off];
        const q2: V3 = [p1[0] + nx * off, base + Math.max(b1, t1), p1[1] + nz * off];
        const q3: V3 = [p0[0] + nx * off, base + Math.max(b0, t0), p0[1] + nz * off];
        target.quad(q0, q1, q2, q3, nrm);
        if (kind !== 'glass') continue;
        // Reveals: lintel soffit and sill, from the brick face back to the glass.
        if (Math.abs(t0 - yb) < 1e-3 && Math.abs(t1 - yb) < 1e-3) {
          out.brick.quad(
            [p0[0], base + yb, p0[1]],
            [p1[0], base + yb, p1[1]],
            [p1[0] + nx * off, base + yb, p1[1] + nz * off],
            [p0[0] + nx * off, base + yb, p0[1] + nz * off],
            [0, -1, 0],
          );
        }
        out.dark.quad(
          [p0[0], base + b0, p0[1]],
          [p1[0], base + b1, p1[1]],
          [p1[0] + nx * off, base + b1, p1[1] + nz * off],
          [p0[0] + nx * off, base + b0, p0[1] + nz * off],
          [0, 1, 0],
        );
        // Mullion at the piece start, and the sunshade blade across the ribbon.
        const mTop = Math.max(b0, t0);
        if (mTop - b0 > 0.3) {
          out.metal.box(p0[0] + nx * -0.26, p0[1] + nz * -0.26, base + b0, base + mTop, ux, uz, 0.07, 0.12);
        }
        const blade = ya + 1.3;
        if (blade > Math.max(b0, b1) && blade < Math.min(t0, t1)) {
          const cx = (p0[0] + p1[0]) / 2 + nx * 0.18;
          const cz = (p0[1] + p1[1]) / 2 + nz * 0.18;
          out.shade.box(cx, cz, base + blade, base + blade + 0.06, ux, uz, len / pieces + 0.002, 0.95);
        }
      }
    }
  }
}

/** Plain walls (white opening lining, louvres) around a plan ring. */
function plainRing(batch: Batch, ring: AB[], y0: Fn, y1: number, invert = false, offset = 0) {
  const world = ring.map(([a, b]) => msW(a, b));
  const sign = (ringSignedAreaXZ(world) >= 0 ? 1 : -1) * (invert ? -1 : 1);
  for (let i = 0; i < ring.length; i++) {
    const pa = ring[i]!;
    const pb = ring[(i + 1) % ring.length]!;
    const pieces = Math.max(1, Math.round(Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) / 2));
    for (let k = 0; k < pieces; k++) {
      const s0 = lerpAB(pa, pb, k / pieces);
      const s1 = lerpAB(pa, pb, (k + 1) / pieces);
      const p0 = msW(s0[0], s0[1]);
      const p1 = msW(s1[0], s1[1]);
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const nx = (sign * (p1[1] - p0[1])) / len;
      const nz = (-sign * (p1[0] - p0[0])) / len;
      batch.quad(
        [p0[0] + nx * offset, y0(s0[0], s0[1]), p0[1] + nz * offset],
        [p1[0] + nx * offset, y0(s1[0], s1[1]), p1[1] + nz * offset],
        [p1[0] + nx * offset, y1, p1[1] + nz * offset],
        [p0[0] + nx * offset, y1, p0[1] + nz * offset],
        [nx, 0, nz],
      );
    }
  }
}

/**
 * Lid over a plan polygon with per-vertex heights, subdivided so creases in
 * `height` (the sloped soffit, the terrain) are followed to ~2 m.
 */
function heightLid(batch: Batch, outer: AB[], holes: AB[][], height: (a: number, b: number, x: number, z: number) => number, facing: 'up' | 'down') {
  const contour = outer.map(([a, b]) => new THREE.Vector2(a, b));
  const hs = holes.map((h) => h.map(([a, b]) => new THREE.Vector2(a, b)));
  const all = [...contour, ...hs.flat()];
  const faces = THREE.ShapeUtils.triangulateShape(contour, hs);
  const emit = (p: AB, q: AB, r: AB, depth: number) => {
    const l = Math.max(Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(r[0] - q[0], r[1] - q[1]), Math.hypot(p[0] - r[0], p[1] - r[1]));
    if (l > 2.2 && depth < 9) {
      const pq = lerpAB(p, q, 0.5);
      const qr = lerpAB(q, r, 0.5);
      const rp = lerpAB(r, p, 0.5);
      emit(p, pq, rp, depth + 1);
      emit(pq, q, qr, depth + 1);
      emit(rp, qr, r, depth + 1);
      emit(pq, qr, rp, depth + 1);
      return;
    }
    const v = [p, q, r].map(([a, b]): V3 => {
      const [x, z] = msW(a, b);
      return [x, height(a, b, x, z), z];
    });
    const e1 = [v[1]![0] - v[0]![0], v[1]![2] - v[0]![2]];
    const e2 = [v[2]![0] - v[0]![0], v[2]![2] - v[0]![2]];
    // Winding from the plan; gentle slopes (<5 deg) shade as one plane
    // (per-facet normals rippled along the soffit's creases).
    const ny = e1[1]! * e2[0]! - e1[0]! * e2[1]!;
    const want = facing === 'up' ? 1 : -1;
    const flatN: V3 = [0, want, 0];
    if (ny * want >= 0) batch.tri(v[0]!, v[1]!, v[2]!, flatN, [0, 0], [1, 0], [0, 1]);
    else batch.tri(v[0]!, v[2]!, v[1]!, flatN, [0, 0], [0, 1], [1, 0]);
  };
  for (const [i, j, k] of faces) {
    const p = all[i!]!;
    const q = all[j!]!;
    const r = all[k!]!;
    emit([p.x, p.y], [q.x, q.y], [r.x, r.y], 0);
  }
}

const rect = (a0: number, a1: number, b0: number, b1: number): AB[] => [
  [a0, b0],
  [a1, b0],
  [a1, b1],
  [a0, b1],
];

/** Upper level plan: both wings to `endA`/`endB`, inner corner chamfered; the opening is a hole. */
function upperPlan(endA: number, endB: number): AB[] {
  return [
    [0, 0],
    [W1_GF[0], 0],
    [endA, 0],
    [endA, W1_W],
    [W1_GF[0], W1_W],
    CH_A,
    CH_B,
    [W2_W, W2_GF[0]],
    [W2_W, endB],
    [0, endB],
    [0, W2_GF[0]],
  ];
}
const HOLE_RING = rect(HOLE.a0, HOLE.a1, HOLE.b0, HOLE.b1);

/** Fin strips across each wing end (the 6 m OSM holes leave 1.2 m piers). */
const FIN_STRIPS = [
  [0, 0.6],
  [6.5, 7.7],
  [13.7, 14.9],
  [20.9, 22.1],
  [28.0, 29.2],
  [35.2, 35.8],
];

export function createMillenniumLandmark(ctx: LandmarkContext): LandmarkResult {
  const { materials, sampleGround } = ctx;
  // Datum: the plaza under the cantilever (the outline median sits ~4 m lower,
  // at the far ends of the wings, and would bury the soffit).
  const plazaSamples: number[] = [];
  for (let a = 2; a < 50; a += 4) {
    for (let b = 2; b < 34; b += 4) {
      const [x, z] = msW(a, b);
      plazaSamples.push(sampleGround(x, z));
      const [x2, z2] = msW(b, a);
      plazaSamples.push(sampleGround(x2, z2));
    }
  }
  plazaSamples.sort((p, q) => p - q);
  const base = plazaSamples[Math.floor(plazaSamples.length / 2)]!;
  /** Wall foot below the datum for a plan ring (lowest ground along it, + margin). */
  const footOf = (ring: AB[]) => {
    let lowest = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2));
      for (let k = 0; k <= n; k++) {
        const [x, z] = msW(p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n);
        lowest = Math.min(lowest, sampleGround(x, z));
      }
    }
    return Math.max(ctx.foundation, base - lowest + 0.6);
  };
  const group = new THREE.Group();
  group.name = 'LandmarkMillenniumScience';

  const brickMat = materials.walls.modern_brick.clone();
  brickMat.color.setHex(BRICK);
  const darkMat = materials.walls.modern_brick.clone();
  darkMat.color.setHex(DARK_BRICK);
  const metalMat = materials.frame.clone();
  metalMat.color.setHex(0x34363a);
  metalMat.metalness = 0.4;
  metalMat.roughness = 0.45;
  const shadeMat = materials.frame.clone();
  shadeMat.color.setHex(SHADE);
  shadeMat.metalness = 0.5;
  shadeMat.roughness = 0.4;
  const soffitMat = materials.frame.clone();
  soffitMat.color.setHex(SOFFIT);
  soffitMat.metalness = 0.3;
  soffitMat.roughness = 0.55;
  const louvreMat = materials.frame.clone();
  louvreMat.color.setHex(LOUVRE);
  louvreMat.metalness = 0.45;
  louvreMat.roughness = 0.5;
  const whiteMat = materials.trim.clone();
  whiteMat.color.setHex(WHITE);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x27313a,
    roughness: 0.08,
    metalness: 0.55,
    envMapIntensity: 1.2,
  });
  const greenMat = new THREE.MeshStandardMaterial({ color: GREEN_ROOF, roughness: 1, metalness: 0 });
  const pavingMat = new THREE.MeshStandardMaterial({ color: PAVING, roughness: 0.92, metalness: 0 });
  const gravelMat = new THREE.MeshStandardMaterial({ color: 0xd2cab9, roughness: 1, metalness: 0 });
  const plantMat = new THREE.MeshStandardMaterial({ color: 0x4d6a2c, roughness: 1, metalness: 0, flatShading: true });
  const mulchMat = new THREE.MeshStandardMaterial({ color: 0x5a4634, roughness: 1, metalness: 0 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xa39c90, roughness: 0.95, metalness: 0, flatShading: true });

  const out: Bands = { brick: new Batch(), dark: new Batch(), glass: new Batch(), metal: new Batch(), shade: new Batch() };
  const soffit = new Batch();
  const white = new Batch();
  const louvre = new Batch();
  const green = new Batch();
  const roof = new Batch();
  const paving = new Batch();
  const gravel = new Batch();
  const mulch = new Batch();

  const flat = (v: number): Fn => () => v;

  // Ground floors: brick bands to the first floor line; storefront glass where
  // the soffit line runs down the long walls and across the plaza faces.
  const gf1 = rect(W1_GF[0], W1_GF[1], 0, W1_W);
  const gf2 = rect(0, W2_W, W2_GF[0], W2_GF[1]);
  for (const ring of [gf1, gf2]) {
    const foundation = footOf(ring);
    bandedRing(out, ring, base, flat(-foundation), flat(FLOOR), { store: storefrontTop, foundation });
  }
  // Upper levels: walls hang down to the soffit wherever there is open ground below.
  const l2 = upperPlan(L2_END[0], L2_END[1]);
  const l3 = upperPlan(L3_END[0], L3_END[1]);
  const lowerEdge = (floor: number): Fn => (a, b) => (floor > FLOOR || msEnclosed(a, b) ? floor : msSoffit(a, b));
  bandedRing(out, l2, base, lowerEdge(FLOOR), flat(2 * FLOOR));
  bandedRing(out, l3, base, flat(2 * FLOOR), flat(PARAPET));
  // The opening through the corner, lined in white panels.
  plainRing(white, HOLE_RING, (a, b) => base + msSoffit(a, b), base + PARAPET, true);

  // Soffit under the cantilever and under the wing-1 end overhang.
  const openPlan: AB[] = [
    [0, 0],
    [W1_GF[0], 0],
    [W1_GF[0], W1_W],
    CH_A,
    CH_B,
    [W2_W, W2_GF[0]],
    [0, W2_GF[0]],
  ];
  heightLid(soffit, openPlan, [HOLE_RING], (a, b) => base + msSoffit(a, b), 'down');
  heightLid(soffit, rect(W1_GF[1], L2_END[0], 0, W1_W), [], () => base + FLOOR, 'down');

  // Green roofs on every terrace; the top one too, around the penthouses.
  for (const ring of [gf1, gf2]) heightLid(green, ring, [], () => base + FLOOR, 'up');
  heightLid(green, l2, [HOLE_RING], () => base + 2 * FLOOR, 'up');
  heightLid(green, l3, [HOLE_RING], () => base + PARAPET - 0.35, 'up');

  // Penthouses: grey louvres, set back from both faces, with the white boxes from OSM.
  const pents = [rect(40, 84, 6, 30), rect(6, 30, 40, 84)];
  for (const ring of pents) {
    plainRing(louvre, ring, flat(base + PARAPET - 0.35), base + PENT_TOP);
    for (let y = PARAPET + 0.3; y < PENT_TOP - 0.2; y += 0.45) {
      plainRing(louvre, ring, flat(base + y), base + y + 0.08, false, 0.12);
    }
    heightLid(roof, ring, [], () => base + PENT_TOP, 'up');
  }
  for (const ring of [rect(63.5, 69.3, 7.4, 28.4), rect(9.5, 30.8, 61.9, 67.8)]) {
    plainRing(white, ring, flat(base + PENT_TOP), base + 22.4);
    heightLid(white, ring, [], () => base + 22.4, 'up');
  }

  // Brick fin piers on the wing end walls, tied by a beam at the last floor
  // line. They stand on the OPP wall line and stop 1 m out from it, so the
  // Pollock sidewalk and the dock drive beyond stay open.
  const extraCollision: number[][][] = [];
  const finTop = [2 * FLOOR, FLOOR];
  for (const wing of [0, 1]) {
    const d0 = MS_WING_END[wing]! - FIN_IN;
    const d1 = MS_WING_END[wing]! + FIN_OUT;
    for (const [s0, s1] of FIN_STRIPS) {
      const ring = wing === 0 ? rect(d0, d1, s0!, s1!) : rect(s0!, s1!, d0, d1);
      plainRing(out.brick, ring, flat(base - footOf(ring)), base + finTop[wing]!);
      heightLid(out.brick, ring, [], () => base + finTop[wing]!, 'up');
      extraCollision.push(ring.map(([a, b]) => msW(a, b)));
    }
    const beam = wing === 0 ? rect(d0, d1, 0, W1_W) : rect(0, W2_W, d0, d1);
    plainRing(out.brick, beam, flat(base + finTop[wing]! - 0.8), base + finTop[wing]!);
    heightLid(out.brick, beam, [], () => base + finTop[wing]!, 'up');
    heightLid(soffit, beam, [], () => base + finTop[wing]! - 0.8, 'down');
  }

  // Glass pavilions under the cantilever, clear of the two footways that cross it.
  const pavilions = [rect(45, W1_GF[0], 8, 28), rect(8, 28, 45, W2_GF[0])];
  for (const ring of pavilions) {
    plainRing(out.glass, ring, flat(base - 0.2), base + 3.6, false, 0);
    heightLid(roof, ring, [], () => base + 3.6, 'up');
    plainRing(out.metal, ring, flat(base + 3.3), base + 3.75, false, 0.03);
    extraCollision.push(ring.map(([a, b]) => msW(a, b)));
  }

  // Plaza paving under the cantilever and the gravel garden under the opening.
  const ground = (_a: number, _b: number, x: number, z: number) => sampleGround(x, z) + 0.035;
  heightLid(paving, openPlan, [HOLE_RING], ground, 'up');
  heightLid(mulch, HOLE_RING, [], (_a, _b, x, z) => sampleGround(x, z) + 0.04, 'up');
  // Winding gravel path through the garden (S-curve between the plaza edges).
  const curve: AB[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    curve.push([HOLE.a0 + (HOLE.a1 - HOLE.a0) * t, HOLE.b0 + 9.75 + Math.sin(t * Math.PI * 2) * 4.5]);
  }
  for (let i = 0; i < curve.length - 1; i++) {
    const p = curve[i]!;
    const q = curve[i + 1]!;
    const dx = q[0] - p[0];
    const db = q[1] - p[1];
    const l = Math.hypot(dx, db);
    const o: AB = [(-db / l) * 0.9, (dx / l) * 0.9];
    heightLid(gravel, [
      [p[0] - o[0], p[1] - o[1]],
      [q[0] - o[0], q[1] - o[1]],
      [q[0] + o[0], q[1] + o[1]],
      [p[0] + o[0], p[1] + o[1]],
    ], [], (_a, _b, x, z) => sampleGround(x, z) + 0.05, 'up');
  }
  // Plants and boulders (deterministic placement).
  const plants = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.7, 0), plantMat, 30);
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.55, 0), rockMat, 8);
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  let seed = 11;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  let np = 0;
  let nr = 0;
  for (let tries = 0; tries < 200 && (np < 30 || nr < 8); tries++) {
    const a = HOLE.a0 + 1 + rnd() * (HOLE.a1 - HOLE.a0 - 2);
    const b = HOLE.b0 + 1 + rnd() * (HOLE.b1 - HOLE.b0 - 2);
    const t = (a - HOLE.a0) / (HOLE.a1 - HOLE.a0);
    if (Math.abs(b - (HOLE.b0 + 9.75 + Math.sin(t * Math.PI * 2) * 4.5)) < 1.8) continue;
    const [x, z] = msW(a, b);
    const y = sampleGround(x, z);
    const s = 0.6 + rnd() * 0.8;
    q4.setFromEuler(new THREE.Euler(rnd(), rnd() * 6, rnd()));
    if (np < 30) {
      m4.compose(new THREE.Vector3(x, y + 0.25 * s, z), q4, new THREE.Vector3(s, s * 0.75, s));
      plants.setMatrixAt(np++, m4);
    } else if (nr < 8) {
      m4.compose(new THREE.Vector3(x, y + 0.15, z), q4, new THREE.Vector3(s * 1.4, s * 0.6, s));
      rocks.setMatrixAt(nr++, m4);
    }
  }
  plants.count = np;
  rocks.count = nr;
  for (const inst of [plants, rocks]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }

  // Doors where the footways meet the courtyard walls (OSM steps/footway ends).
  const doors: Array<[number, number, 'a' | 'b']> = [
    [77, W1_W, 'a'],
    [100, W1_W, 'a'],
    [128, W1_W, 'a'],
    [W2_W, 61, 'b'],
    [W2_W, 101, 'b'],
    [W2_W, 129, 'b'],
    [W2_W, 156, 'b'],
  ];
  for (const [a, b, along] of doors) {
    const [x, z] = msW(a, b);
    const u = along === 'a' ? U1 : U2;
    const nrm = along === 'a' ? U2 : U1;
    const cx = x + nrm[0] * 0.06;
    const cz = z + nrm[1] * 0.06;
    const g = sampleGround(x + nrm[0] * 1.5, z + nrm[1] * 1.5);
    out.glass.box(cx, cz, g - 0.05, g + 2.7, u[0], u[1], 2.6, 0.06);
    out.metal.box(cx, cz, g + 2.7, g + 2.85, u[0], u[1], 2.9, 0.14);
    out.metal.box(cx - u[0] * 1.37, cz - u[1] * 1.37, g - 0.05, g + 2.7, u[0], u[1], 0.12, 0.14);
    out.metal.box(cx + u[0] * 1.37, cz + u[1] * 1.37, g - 0.05, g + 2.7, u[0], u[1], 0.12, 0.14);
    out.metal.box(cx + nrm[0] * 0.9, cz + nrm[1] * 0.9, g + 3.0, g + 3.12, u[0], u[1], 3.6, 1.8);
  }

  extraCollision.unshift(gf1.map(([a, b]) => msW(a, b)), gf2.map(([a, b]) => msW(a, b)));

  let triangleEstimate = (np + nr) * 20;
  const disposables: THREE.BufferGeometry[] = [plants.geometry, rocks.geometry];
  const add = (b: Batch, mat: THREE.Material, name: string, cast = true) => {
    const mesh = b.toMesh(mat, name, cast);
    if (!mesh) return;
    group.add(mesh);
    disposables.push(mesh.geometry);
    triangleEstimate += b.triangles;
  };
  add(out.brick, brickMat, 'MillenniumBrick');
  add(out.dark, darkMat, 'MillenniumDarkBrick');
  add(out.glass, glassMat, 'MillenniumGlass', false);
  add(out.metal, metalMat, 'MillenniumMullions');
  add(out.shade, shadeMat, 'MillenniumSunshades');
  add(soffit, soffitMat, 'MillenniumSoffit');
  // The soffit faces away from the sun: receiving shadows only adds acne.
  const soffitMesh = group.getObjectByName('MillenniumSoffit') as THREE.Mesh | undefined;
  if (soffitMesh) soffitMesh.receiveShadow = false;
  add(white, whiteMat, 'MillenniumWhitePanels');
  add(louvre, louvreMat, 'MillenniumLouvres');
  add(green, greenMat, 'MillenniumGreenRoofs', false);
  add(roof, materials.roofs.flat, 'MillenniumRoof');
  add(paving, pavingMat, 'MillenniumPlaza', false);
  add(gravel, gravelMat, 'MillenniumGardenPath', false);
  add(mulch, mulchMat, 'MillenniumGardenBed', false);

  const ownMats = [brickMat, darkMat, metalMat, shadeMat, soffitMat, louvreMat, whiteMat, glassMat, greenMat, pavingMat, gravelMat, plantMat, mulchMat, rockMat];
  group.userData.disposeExtras = () => {
    for (const g of disposables) g.dispose();
    for (const m of ownMats) m.dispose();
  };

  const paved = [openPlan.map(([a, b]) => msW(a, b))];
  // The cantilever as an overhang: nothing collides with it at walking height,
  // and the follow camera stays under its lowest soffit line.
  const extraCollisionLimits: LandmarkResult['extraCollisionLimits'] = extraCollision.map(() => undefined);
  extraCollision.push(openPlan.map(([a, b]) => msW(a, b)));
  extraCollisionLimits.push({ minY: base + SOFFIT_LOW, overhead: true });
  return {
    group,
    windowSpecs: [],
    triangleEstimate,
    extraCollision,
    extraCollisionLimits,
    replaceOutlineCollision: true,
    paved,
  };
}
