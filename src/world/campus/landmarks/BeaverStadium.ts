import * as THREE from 'three';
import type { WorldBuilding } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import type { BuildingStyle } from '../architecture/BuildingStyle';
import type { FacadeWindowSpec } from '../architecture/FacadeGenerator';
import { createExtrudedMesh } from '../ringGeometry';
import {
  mergePiecesByChunkMaterial,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';
import { applyFacadeDetail } from '../../facadeDetail';
import { STADIUM_WEST_SITE_UV } from '../../../data/campusCorrections';

export interface BeaverStadiumBuildResult {
  group: THREE.Group;
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
  /** Extra solids (world XZ rings): the 2025 construction-site fence. */
  colliders: Array<{ id: string; ring: Array<[number, number]> }>;
}

/*
 * Beaver Stadium (OSM r1637058), modelled from photos (Wikimedia Commons,
 * Category:Beaver Stadium: the 2014 aerial series, "Beaver Stadium OUTSIDE",
 * "side view", "Press Box", "from Stadium West parking lot"), set at the
 * campus reference date, spring 2025 (leaf off, after the press box was felled
 * on 4 January 2025), which matches the PASDA 2025 campus imagery and the OPP
 * 2025/26 GIS layers used everywhere else. On that date:
 *  - the West upper stands and press box are gone; the West lower bowl still
 *    stands (it is replaced in 2026, the tower completes in 2027);
 *  - the new West tower is a steel frame behind the bowl, with two red
 *    lattice-boom crawler cranes, steel laydown yards and a screened site
 *    fence, all placed from that imagery (STADIUM_WEST_SITE_UV and below);
 *  - North, East and South are unchanged from the 2001 configuration.
 * Nothing of the unbuilt 2027 design is modelled.
 *
 * Everything is built in a field-aligned frame: +u runs along the field toward
 * the South end zone (south-east in world), +v across it toward the West
 * stands. A rounded rectangle around the field is the template; every tier is
 * an offset of it, so the bowl, decks and exterior frame all stay concentric.
 *
 * - Lower bowl: one continuous ring of 40 stepped rows (every row is a riser
 *   and a tread, so rows read from their own shading), concourse behind it.
 * - Upper deck: one continuous cantilevered deck wrapping North end, East side
 *   and South end (blue seats in the South end), navy fascia on its lip.
 * - West: the lower bowl only, with the construction site behind it.
 * - East: the 2001 suite block on the back of the upper deck.
 * - Video boards at both ends; the North one shows its tan back with the navy
 *   oval of the Nittany Lion logo to the outside.
 * - Exterior: white steel truss under the North deck over a ring walkway on
 *   tan piers; stacked concourse ramp slabs with white rails under the East
 *   and South decks; a stone-faced plinth that follows the OSM outline.
 *
 * Two vertex-coloured materials (structure, glass) merged into one mesh each.
 * Collision stays on the OSM multipolygon (BuildingGenerator).
 */

type V3 = [number, number, number];

const DEG = Math.PI / 180;

// Palette (sRGB hex; THREE.Color converts to linear for vertex colours).
const COL = {
  seat: 0xc6cacd, // aluminium bench tread
  seatRiser: 0xaeb3b8, // riser behind each row (aluminium seat fronts)
  seatBlue: 0x2f4a86, // South end upper deck
  seatBlueRiser: 0x1f3260,
  aisle: 0xbdb9b0,
  navy: 0x1b2c52,
  concrete: 0xbdb8ae,
  concreteDark: 0x9f9a90,
  slab: 0xc9c5bd,
  soffit: 0xdad7cf, // light underside of the upper deck (reads in shade)
  underside: 0x9d9a93, // underside of the lower-bowl seating, seen from outside
  seatAlt: 0xbac0c4, // alternate seating sections (aluminium weathers unevenly)
  tan: 0xc6b08a, // precast base course / piers
  tanDark: 0xa8946f,
  steel: 0xe8e7e1, // white-painted steel frame and rails
  board: 0x1a1e24,
  screen: 0x27313d,
  boardBackN: 0x86775e, // tan back of the North video board
  boardBackS: 0x45484d,
  white: 0xf1efe8,
  stone: 0xa89d88,
  paving: 0xbfb8aa,
  berm: 0x6b9446, // grass berm on top of the stone plinth
  apron: 0x4f7d37,
  turfA: 0x5f9440,
  turfB: 0x6ea24b,
  line: 0xf4f4ee,
  lamp: 0xf6f2dc,
  glass: 0x46525e,
} as const;

interface TemplatePoint {
  u: number;
  v: number;
  nu: number;
  nv: number;
  th: number; // normal angle in degrees, 0 = South end, 90 = West
}

/** Accumulates flat-shaded, vertex-coloured triangles. */
class TriBuilder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  private readonly c = new THREE.Color();

  private pushColor(hex: number): void {
    this.c.setHex(hex);
    this.col.push(this.c.r, this.c.g, this.c.b);
  }

  tri(a: V3, b: V3, c: V3, hex: number, hint?: V3): void {
    if (hint) {
      const n = cross(sub(b, a), sub(c, a));
      if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) {
        const t = b;
        b = c;
        c = t;
      }
    }
    this.pos.push(...a, ...b, ...c);
    this.pushColor(hex);
    this.pushColor(hex);
    this.pushColor(hex);
  }

  quad(a: V3, b: V3, c: V3, d: V3, hex: number, hint?: V3): void {
    if (hint) {
      const n = cross(sub(b, a), sub(c, a));
      if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) {
        const t = b;
        b = d;
        d = t;
      }
    }
    this.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) this.pushColor(hex);
  }

  /** Box with horizontal axes t (tangent) and n (normal), half extents. */
  box(
    center: V3,
    t: [number, number],
    half: [number, number, number],
    hex: number,
    opts?: { bottom?: boolean; faceHex?: number },
  ): void {
    const [ht, hy, hn] = half;
    const n: [number, number] = [-t[1], t[0]];
    const p = (st: number, sy: number, sn: number): V3 => [
      center[0] + t[0] * ht * st + n[0] * hn * sn,
      center[1] + hy * sy,
      center[2] + t[1] * ht * st + n[1] * hn * sn,
    ];
    const tx: V3 = [t[0], 0, t[1]];
    const nx: V3 = [n[0], 0, n[1]];
    // +n face can take a separate colour (screens, lamp faces).
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), opts?.faceHex ?? hex, nx);
    this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1), hex, neg(nx));
    this.quad(p(1, -1, -1), p(1, -1, 1), p(1, 1, 1), p(1, 1, -1), hex, tx);
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), hex, neg(tx));
    this.quad(p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1), hex, [0, 1, 0]);
    if (opts?.bottom) {
      this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), hex, [0, -1, 0]);
    }
  }

  /** Square-section member from a to b (steel, braces, legs). */
  beam(a: V3, b: V3, w: number, hex: number): void {
    const axis = sub(b, a);
    const len = Math.hypot(axis[0], axis[1], axis[2]);
    if (len < 1e-3) return;
    const e1: V3 = [axis[0] / len, axis[1] / len, axis[2] / len];
    const ref: V3 = Math.abs(e1[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e2 = normalize(cross(e1, ref));
    const e3 = normalize(cross(e1, e2));
    const h = w / 2;
    const corner = (base: V3, s2: number, s3: number): V3 => [
      base[0] + (e2[0] * s2 + e3[0] * s3) * h,
      base[1] + (e2[1] * s2 + e3[1] * s3) * h,
      base[2] + (e2[2] * s2 + e3[2] * s3) * h,
    ];
    const sides: Array<[number, number, number, number, V3]> = [
      [1, -1, 1, 1, e2],
      [-1, -1, -1, 1, neg(e2)],
      [-1, 1, 1, 1, e3],
      [-1, -1, 1, -1, neg(e3)],
    ];
    for (const [s2a, s3a, s2b, s3b, hint] of sides) {
      this.quad(
        corner(a, s2a, s3a),
        corner(b, s2a, s3a),
        corner(b, s2b, s3b),
        corner(a, s2b, s3b),
        hex,
        hint,
      );
    }
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  build(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}

function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function neg(a: V3): V3 {
  return [-a[0], -a[1], -a[2]];
}
function normalize(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Field frame from the OSM field hole: centre, axis toward the South end. */
function fieldFrame(building: WorldBuilding): {
  cx: number;
  cz: number;
  U: [number, number];
  V: [number, number];
} {
  const hole = building.footprint.holes[0];
  let cx = 0;
  let cz = 0;
  let angle = 46.6 * DEG;
  const ring = hole && hole.length >= 3 ? hole : building.footprint.outer;
  for (const p of ring) {
    cx += p[0]!;
    cz += p[1]!;
  }
  cx /= ring.length;
  cz /= ring.length;
  if (hole && hole.length >= 3) {
    let sxx = 0;
    let szz = 0;
    let sxz = 0;
    for (const p of hole) {
      const x = p[0]! - cx;
      const z = p[1]! - cz;
      sxx += x * x;
      szz += z * z;
      sxz += x * z;
    }
    angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  }
  let U: [number, number] = [Math.cos(angle), Math.sin(angle)];
  if (U[1] < 0) U = [-U[0], -U[1]]; // +u toward the South end zone (+Z)
  const V: [number, number] = [-U[1], U[0]];
  if (hole && hole.length >= 3) {
    // Re-centre on the hole's extents (vertex centroid is biased).
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of hole) {
      const x = p[0]! - cx;
      const z = p[1]! - cz;
      const u = x * U[0] + z * U[1];
      const v = x * V[0] + z * V[1];
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const um = (u0 + u1) / 2;
    const vm = (v0 + v1) / 2;
    cx += um * U[0] + vm * V[0];
    cz += um * U[1] + vm * V[1];
  }
  return { cx, cz, U, V };
}

/** Rounded rectangle around the field: straights + 6-segment corner arcs. */
function buildTemplate(A: number, B: number, R: number): TemplatePoint[] {
  const pts: TemplatePoint[] = [];
  const ARC = 6;
  const sides: Array<{
    th: number;
    from: [number, number];
    to: [number, number];
    segs: number;
    corner: [number, number];
  }> = [
    { th: 0, from: [A, -(B - R)], to: [A, B - R], segs: 2, corner: [A - R, B - R] },
    { th: 90, from: [A - R, B], to: [-(A - R), B], segs: 6, corner: [-(A - R), B - R] },
    { th: 180, from: [-A, B - R], to: [-A, -(B - R)], segs: 2, corner: [-(A - R), -(B - R)] },
    { th: 270, from: [-(A - R), -B], to: [A - R, -B], segs: 6, corner: [A - R, -(B - R)] },
  ];
  for (const s of sides) {
    const nu = Math.cos(s.th * DEG);
    const nv = Math.sin(s.th * DEG);
    for (let k = 0; k < s.segs; k++) {
      const t = k / s.segs;
      pts.push({
        u: s.from[0] + (s.to[0] - s.from[0]) * t,
        v: s.from[1] + (s.to[1] - s.from[1]) * t,
        nu,
        nv,
        th: s.th,
      });
    }
    for (let j = 0; j < ARC; j++) {
      const th = s.th + (90 * j) / ARC;
      const cu = Math.cos(th * DEG);
      const cv = Math.sin(th * DEG);
      pts.push({ u: s.corner[0] + R * cu, v: s.corner[1] + R * cv, nu: cu, nv: cv, th });
    }
  }
  return pts;
}

function inArc(th: number, a: number, b: number): boolean {
  const norm = (x: number) => ((x % 360) + 360) % 360;
  const t = norm(th);
  const lo = norm(a);
  const span = b - a;
  const d = norm(t - lo);
  return d <= span + 1e-6;
}

/** Contiguous template indices whose normal angle is within [a, b]. */
function arcIndices(tpl: TemplatePoint[], a: number, b: number): number[] {
  const n = tpl.length;
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (inArc(tpl[i]!.th, a, b) && !inArc(tpl[(i - 1 + n) % n]!.th, a, b)) {
      start = i;
      break;
    }
  }
  if (start < 0) return [];
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (!inArc(tpl[i]!.th, a, b)) break;
    out.push(i);
  }
  return out;
}

interface StandSpec {
  idx: number[];
  closed: boolean;
  d0: number;
  y0: number;
  rows: number;
  tread: number;
  rise: number;
  frontBottom: number;
  backBottom: number;
  underside: boolean;
  landing?: number; // flat concourse behind the last row
  seatHex: (row: number, th: number) => number;
  riserHex: (row: number, th: number) => number;
  fasciaHex: number;
  backHex: number;
  aisleEvery: number;
  rail?: boolean;
}

export function createBeaverStadiumLandmark(
  building: WorldBuilding,
  _style: BuildingStyle,
  groundY: number,
  foundation: number,
  materials: ArchitectureMaterials,
  sampleGround?: (x: number, z: number) => number,
): BeaverStadiumBuildResult {
  const group = new THREE.Group();
  group.name = 'LandmarkBeaverStadium';

  const F = fieldFrame(building);
  const A0 = 62; // field rim half length (u)
  const B0 = 34; // field rim half width (v)
  const R0 = 18; // rim corner radius
  const tpl = buildTemplate(A0, B0, R0);
  const N = tpl.length;

  const toWorld = (u: number, v: number): [number, number] => [
    F.cx + u * F.U[0] + v * F.V[0],
    F.cz + u * F.U[1] + v * F.V[1],
  ];
  const dirWorld = (du: number, dv: number): [number, number] => [
    du * F.U[0] + dv * F.V[0],
    du * F.U[1] + dv * F.V[1],
  ];

  // Field level: just above the highest terrain sample on the pitch.
  let fieldY = groundY;
  if (sampleGround) {
    let maxY = -Infinity;
    for (let iu = -5; iu <= 5; iu++) {
      for (let iv = -3; iv <= 3; iv++) {
        const [x, z] = toWorld(iu * 11, iv * 10);
        maxY = Math.max(maxY, sampleGround(x, z));
      }
    }
    if (Number.isFinite(maxY)) fieldY = Math.max(groundY, maxY);
  }
  const Fy = fieldY + 0.06;
  const baseY = groundY - foundation; // structure footing

  const P = (i: number, d: number, y: number, along = 0): V3 => {
    const t = tpl[((i % N) + N) % N]!;
    const [x, z] = toWorld(t.u + t.nu * d - t.nv * along, t.v + t.nv * d + t.nu * along);
    return [x, y, z];
  };
  const nW = (i: number): V3 => {
    const t = tpl[((i % N) + N) % N]!;
    const [x, z] = dirWorld(t.nu, t.nv);
    return [x, 0, z];
  };
  const tW = (i: number): V3 => {
    const t = tpl[((i % N) + N) % N]!;
    const [x, z] = dirWorld(-t.nv, t.nu);
    return [x, 0, z];
  };
  const avg = (a: V3, b: V3): V3 => normalize([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
  const UP: V3 = [0, 1, 0];
  const DOWN: V3 = [0, -1, 0];

  const S = new TriBuilder(); // structure, seats, field
  const G = new TriBuilder(); // glass

  // ------------------------------------------------------------------ stands
  const addStand = (s: StandSpec): { dEnd: number; top: number } => {
    const dEnd = s.d0 + s.rows * s.tread;
    const top = s.y0 + s.rows * s.rise;
    const dBack = dEnd + (s.landing ?? 0);
    const segs = s.closed ? s.idx.length : s.idx.length - 1;
    for (let k = 0; k < segs; k++) {
      const i = s.idx[k]!;
      const j = s.idx[(k + 1) % s.idx.length]!;
      const th = tpl[i]!.th;
      const inward = neg(avg(nW(i), nW(j)));
      const outward = neg(inward);
      for (let r = 0; r < s.rows; r++) {
        const dA = s.d0 + r * s.tread;
        const dB = dA + s.tread;
        const yA = s.y0 + r * s.rise;
        const yB = yA + s.rise;
        S.quad(P(i, dA, yA), P(j, dA, yA), P(j, dA, yB), P(i, dA, yB), s.riserHex(r, th), inward);
        S.quad(P(i, dA, yB), P(j, dA, yB), P(j, dB, yB), P(i, dB, yB), s.seatHex(r, th), UP);
      }
      S.quad(
        P(i, s.d0, s.frontBottom),
        P(j, s.d0, s.frontBottom),
        P(j, s.d0, s.y0),
        P(i, s.d0, s.y0),
        s.fasciaHex,
        inward,
      );
      if (s.landing) {
        S.quad(P(i, dEnd, top), P(j, dEnd, top), P(j, dBack, top), P(i, dBack, top), COL.slab, UP);
      }
      if (s.backBottom < top) {
        S.quad(P(i, dBack, s.backBottom), P(j, dBack, s.backBottom), P(j, dBack, top), P(i, dBack, top), s.backHex, outward);
      }
      if (s.rail !== false) {
        // Parapet wall along the back edge (two faces + cap).
        const h = 1.1;
        S.quad(P(i, dBack, top), P(j, dBack, top), P(j, dBack, top + h), P(i, dBack, top + h), COL.steel, outward);
        S.quad(P(i, dBack - 0.25, top), P(j, dBack - 0.25, top), P(j, dBack - 0.25, top + h), P(i, dBack - 0.25, top + h), COL.concrete, inward);
        S.quad(P(i, dBack - 0.25, top + h), P(j, dBack - 0.25, top + h), P(j, dBack, top + h), P(i, dBack, top + h), COL.steel, UP);
      }
      if (s.underside) {
        S.quad(P(i, s.d0, s.frontBottom), P(j, s.d0, s.frontBottom), P(j, dBack, s.backBottom), P(i, dBack, s.backBottom), COL.soffit, DOWN);
      }
    }
    // Aisles: concrete stair strips on the nosing line every few sections.
    for (let k = 0; k < s.idx.length; k++) {
      if (!s.closed && (k === 0 || k === s.idx.length - 1)) continue;
      if (k % s.aisleEvery !== 0) continue;
      const i = s.idx[k]!;
      const yLo = s.y0 + s.rise + 0.05;
      const yHi = top + 0.05;
      const dHi = dEnd - s.tread;
      S.quad(P(i, s.d0, yLo, -0.55), P(i, s.d0, yLo, 0.55), P(i, dHi, yHi, 0.55), P(i, dHi, yHi, -0.55), COL.aisle, UP);
    }
    // End caps: fan of the stepped profile.
    if (!s.closed) {
      for (const [k, sign] of [
        [0, -1],
        [s.idx.length - 1, 1],
      ] as const) {
        const i = s.idx[k]!;
        const tw = tW(i);
        const hint: V3 = [tw[0] * sign, 0, tw[2] * sign];
        const prof: Array<[number, number]> = [
          [s.d0, s.frontBottom],
          [s.d0, s.y0],
        ];
        for (let r = 0; r < s.rows; r++) {
          prof.push([s.d0 + r * s.tread, s.y0 + (r + 1) * s.rise]);
          prof.push([s.d0 + (r + 1) * s.tread, s.y0 + (r + 1) * s.rise]);
        }
        if (s.landing) prof.push([dBack, top]);
        const q = P(i, dBack, s.backBottom);
        for (let m = 0; m < prof.length - 1; m++) {
          const a = prof[m]!;
          const b = prof[m + 1]!;
          S.tri(q, P(i, a[0], a[1]), P(i, b[0], b[1]), COL.concrete, hint);
        }
      }
    }
    return { dEnd: dBack, top };
  };

  // Lower bowl: the full ring.
  const allIdx = Array.from({ length: N }, (_, i) => i);
  const LB_ROWS = 40;
  const LB_T = 0.85;
  const LB_R = 0.45;
  const LB_LANDING = 4;
  const lower = addStand({
    idx: allIdx,
    closed: true,
    d0: 1.5,
    y0: Fy + 1.3,
    rows: LB_ROWS,
    tread: LB_T,
    rise: LB_R,
    frontBottom: Fy - 0.4,
    backBottom: Fy + 18, // the exterior wall is added per sector below
    underside: false,
    landing: LB_LANDING,
    seatHex: (_r, th) => (Math.floor((th + 360) / 9) % 2 ? COL.seat : COL.seatAlt),
    riserHex: () => COL.seatRiser,
    fasciaHex: COL.navy,
    backHex: COL.concrete,
    aisleEvery: 2,
    rail: true,
  });
  const lbBack = lower.dEnd; // 39.5
  const lbTop = lower.top; // Fy + 19.3

  // Exterior of the lower bowl, all round (photos): a tan precast concourse
  // course at grade, and above it the open steel frame: white columns, X
  // bracing and raker beams under the exposed sloping underside of the seats.
  {
    const tanTop = Fy + 6;
    const rowsY0 = Fy + 1.3;
    const dU = 1.5 + ((tanTop - rowsY0) / (lbTop - rowsY0)) * (lbBack - 1.5);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const out = avg(nW(i), nW(j));
      const underHint: V3 = [out[0] * 0.6, -1, out[2] * 0.6];
      S.quad(P(i, lbBack, baseY), P(j, lbBack, baseY), P(j, lbBack, tanTop), P(i, lbBack, tanTop), COL.tan, out);
      // Concourse roof, then the stepped seating's underside rising outward.
      S.quad(P(i, dU, tanTop), P(j, dU, tanTop), P(j, lbBack, tanTop), P(i, lbBack, tanTop), COL.slab, UP);
      S.quad(P(i, dU, tanTop), P(j, dU, tanTop), P(j, lbBack, Fy + 18), P(i, lbBack, Fy + 18), COL.underside, underHint);
      // X bracing across each bay of the frame.
      const a0 = P(i, lbBack + 0.35, tanTop + 0.3);
      const b0 = P(j, lbBack + 0.35, tanTop + 0.3);
      const a1 = P(i, lbBack + 0.35, Fy + 17.6);
      const b1 = P(j, lbBack + 0.35, Fy + 17.6);
      S.beam(a0, b1, 0.22, COL.steel);
      S.beam(b0, a1, 0.22, COL.steel);
      // Raker beam under the seats and a white column on the face.
      S.beam(P(i, dU, tanTop), P(i, lbBack, Fy + 18), 0.5, COL.steel);
      const t = tW(i);
      S.box(P(i, lbBack + 0.45, (baseY + tanTop) / 2), [t[0], t[2]], [0.7, (tanTop - baseY) / 2, 0.45], COL.tanDark);
      S.box(P(i, lbBack + 0.35, (tanTop + lbTop + 1.1) / 2), [t[0], t[2]], [0.32, (lbTop + 1.1 - tanTop) / 2, 0.32], COL.steel);
    }
  }

  // Upper deck: North end -> East side -> South end, one continuous run.
  const UD = {
    d0: 27,
    y0: Fy + 22,
    rows: 28,
    tread: 0.85,
    rise: 0.5,
    drop: 2.2,
  };
  const udIdx = arcIndices(tpl, 135, 405);
  const udBackBottom = Fy + 33.2;
  const southBlue = (th: number) => inArc(th, -45, 45);
  const upper = addStand({
    idx: udIdx,
    closed: false,
    d0: UD.d0,
    y0: UD.y0,
    rows: UD.rows,
    tread: UD.tread,
    rise: UD.rise,
    frontBottom: UD.y0 - UD.drop,
    backBottom: udBackBottom,
    underside: true,
    seatHex: (_r, th) => (southBlue(th) ? COL.seatBlue : Math.floor((th + 360) / 9) % 2 ? COL.seat : COL.seatAlt),
    riserHex: (_r, th) => (southBlue(th) ? COL.seatBlueRiser : COL.seatRiser),
    fasciaHex: COL.navy,
    backHex: COL.concrete,
    aisleEvery: 2,
  });
  const udBack = upper.dEnd; // 50.8
  const udTop = upper.top; // Fy + 36

  // West side (spring 2025): the upper West stands and press box are gone
  // (press box felled 4 Jan 2025); only the lower bowl remains. Its bays keep
  // the open steel frame from the loop above, without the corner walkways.
  const westIdx = arcIndices(tpl, 60, 120);

  // Corner bays with only the lower bowl get the same open walkway slabs.
  {
    const covered = (list: number[], i: number) => list.includes(i) && list.includes((i + 1) % N);
    for (let i = 0; i < N; i++) {
      if (covered(udIdx, i) || covered(westIdx, i)) continue;
      const j = (i + 1) % N;
      const out = avg(nW(i), nW(j));
      const dS = lbBack + 2.4;
      for (const y of [Fy + 10.5, Fy + 15]) {
        S.quad(P(i, lbBack, y), P(j, lbBack, y), P(j, dS, y), P(i, dS, y), COL.slab, UP);
        S.quad(P(i, lbBack, y - 0.6), P(j, lbBack, y - 0.6), P(j, dS, y - 0.6), P(i, dS, y - 0.6), COL.concreteDark, DOWN);
        S.quad(P(i, dS, y - 0.6), P(j, dS, y - 0.6), P(j, dS, y), P(i, dS, y), COL.concrete, out);
        S.quad(P(i, dS, y + 0.75), P(j, dS, y + 0.75), P(j, dS, y + 1.1), P(i, dS, y + 1.1), COL.steel, out);
      }
    }
  }

  // ------------------------------------- west: construction site, 2025
  const siteColliders = addWestConstruction(S, {
    toWorld,
    dirWorld,
    Fy,
    rimBack: lbBack + 0.6,
    rim: { A: A0, B: B0, R: R0 },
    ground: (x, z) => (sampleGround ? sampleGround(x, z) : groundY),
    plinthTop: Fy + 2.4,
    outline: building.footprint.outer,
  });

  // --------------------------------------------- exterior: north (truss)
  const northIdx = arcIndices(tpl, 135, 225);
  const ringIdx = arcIndices(tpl, 120, 240);
  const ringY = Fy + 8;
  const ringOut = udBack + 8;
  {
    // Ring walkway on tan piers.
    for (let k = 0; k < ringIdx.length - 1; k++) {
      const i = ringIdx[k]!;
      const j = ringIdx[k + 1]!;
      const out = avg(nW(i), nW(j));
      S.quad(P(i, lbBack, ringY), P(j, lbBack, ringY), P(j, ringOut, ringY), P(i, ringOut, ringY), COL.slab, UP);
      S.quad(P(i, lbBack, ringY - 0.9), P(j, lbBack, ringY - 0.9), P(j, ringOut, ringY - 0.9), P(i, ringOut, ringY - 0.9), COL.concreteDark, DOWN);
      S.quad(P(i, ringOut, ringY - 0.9), P(j, ringOut, ringY - 0.9), P(j, ringOut, ringY + 1.2), P(i, ringOut, ringY + 1.2), COL.concrete, out);
      S.quad(P(i, ringOut - 0.25, ringY), P(j, ringOut - 0.25, ringY), P(j, ringOut - 0.25, ringY + 1.2), P(i, ringOut - 0.25, ringY + 1.2), COL.concrete, neg(out));
      S.quad(P(i, ringOut - 0.25, ringY + 1.2), P(j, ringOut - 0.25, ringY + 1.2), P(j, ringOut, ringY + 1.2), P(i, ringOut, ringY + 1.2), COL.steel, UP);
      // Mid-bay pier.
      const tm = avg(tW(i), tW(j));
      const pm = P(i, ringOut - 1.2, 0);
      const pn = P(j, ringOut - 1.2, 0);
      S.box([(pm[0] + pn[0]) / 2, (baseY + ringY) / 2, (pm[2] + pn[2]) / 2], [tm[0], tm[2]], [0.8, (ringY - baseY) / 2, 0.8], COL.tan);
    }
    for (const i of ringIdx) {
      const t = tW(i);
      S.box(P(i, ringOut - 1.2, (baseY + ringY) / 2), [t[0], t[2]], [0.8, (ringY - baseY) / 2, 0.8], COL.tan);
    }
    // White steel truss carrying the back of the deck.
    const dT = udBack - 1.0;
    const yTop = udBackBottom - 0.3;
    for (let k = 0; k < northIdx.length; k++) {
      const i = northIdx[k]!;
      S.beam(P(i, dT, ringY), P(i, dT, yTop), 0.7, COL.steel);
      S.beam(P(i, dT - 2.2, ringY), P(i, dT - 2.2, yTop - 1.0), 0.5, COL.steel);
      if (k < northIdx.length - 1) {
        const j = northIdx[k + 1]!;
        const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
        const topMid = mid(P(i, dT, yTop), P(j, dT, yTop));
        const lowMid = mid(P(i, dT, ringY + 7), P(j, dT, ringY + 7));
        S.beam(P(i, dT, ringY + 0.5), topMid, 0.4, COL.steel);
        S.beam(topMid, P(j, dT, ringY + 0.5), 0.4, COL.steel);
        S.beam(P(i, dT, yTop), P(j, dT, yTop), 0.5, COL.steel);
        S.beam(P(i, dT, ringY + 7), lowMid, 0.3, COL.steel);
        S.beam(lowMid, P(j, dT, ringY + 7), 0.3, COL.steel);
      }
    }
  }

  // ------------------------------ exterior: East and South (ramp decks)
  {
    const rampIdx = udIdx.filter((i) => !northIdx.includes(i) || inArc(tpl[i]!.th, 225, 225));
    // Ramp façade sits ~6 m inside the deck's back edge, so the deck
    // cantilevers out over it and its soffit and girders read from below.
    const dO = udBack - 6;
    const slabs = [Fy + 6.5, Fy + 11, Fy + 15.5, Fy + 20, Fy + 24.5];
    for (let k = 0; k < rampIdx.length - 1; k++) {
      const i = rampIdx[k]!;
      const j = rampIdx[k + 1]!;
      if ((j - i + N) % N !== 1) continue;
      const out = avg(nW(i), nW(j));
      for (const y of slabs) {
        S.quad(P(i, lbBack, y), P(j, lbBack, y), P(j, dO, y), P(i, dO, y), COL.slab, UP);
        S.quad(P(i, lbBack, y - 0.6), P(j, lbBack, y - 0.6), P(j, dO, y - 0.6), P(i, dO, y - 0.6), COL.concreteDark, DOWN);
        S.quad(P(i, dO, y - 0.6), P(j, dO, y - 0.6), P(j, dO, y), P(i, dO, y), COL.concrete, out);
        // White rail: a light band with a dark gap under the top rail.
        S.quad(P(i, dO + 0.05, y + 0.75), P(j, dO + 0.05, y + 0.75), P(j, dO + 0.05, y + 1.1), P(i, dO + 0.05, y + 1.1), COL.steel, out);
        S.quad(P(i, dO + 0.05, y), P(j, dO + 0.05, y), P(j, dO + 0.05, y + 0.25), P(i, dO + 0.05, y + 0.25), COL.steel, out);
      }
      // Tan precast ground floor with dark gate openings (OUTSIDE photo).
      const gf = slabs[0]! - 0.6;
      S.quad(P(i, dO + 0.02, baseY), P(j, dO + 0.02, baseY), P(j, dO + 0.02, gf), P(i, dO + 0.02, gf), COL.tan, out);
      for (const [fa, fb] of [
        [0.15, 0.4],
        [0.6, 0.85],
      ] as const) {
        const ga = P(i, dO + 0.08, Fy + 0.2);
        const gb = P(j, dO + 0.08, Fy + 0.2);
        const lerp = (f: number, y: number): V3 => [ga[0] + (gb[0] - ga[0]) * f, y, ga[2] + (gb[2] - ga[2]) * f];
        G.quad(lerp(fa, Fy + 0.2), lerp(fb, Fy + 0.2), lerp(fb, Fy + 4.2), lerp(fa, Fy + 4.2), COL.glass, out);
      }
      // Mid-bay vertical.
      const a = P(i, dO + 0.3, baseY);
      const b = P(j, dO + 0.3, baseY);
      const tm = avg(tW(i), tW(j));
      const hTop = udBackBottom - 1.5;
      S.box([(a[0] + b[0]) / 2, (baseY + hTop) / 2, (a[2] + b[2]) / 2], [tm[0], tm[2]], [0.3, (hTop - baseY) / 2, 0.3], COL.steel);
      // Diagonal brace across the upper two levels.
      S.beam(P(i, dO + 0.35, slabs[3]!), P(j, dO + 0.35, slabs[4]! + 1.1), 0.3, COL.steel);
    }
    for (const i of rampIdx) {
      const t = tW(i);
      const hTop = udBackBottom;
      S.box(P(i, dO + 0.3, (baseY + hTop) / 2), [t[0], t[2]], [0.45, (hTop - baseY) / 2, 0.45], COL.steel);
    }
  }

  // Radial girders under the whole upper deck (read in its shadow).
  for (const i of udIdx) {
    S.beam(
      P(i, UD.d0 + 0.6, UD.y0 - UD.drop - 0.35),
      P(i, udBack - 0.6, udBackBottom - 0.35),
      0.6,
      COL.steel,
    );
  }

  // East suites: three storeys on the back of the East deck.
  {
    const vIn = -(B0 + udBack - 1.5);
    const vOut = -(B0 + udBack + 7);
    const y0 = udBackBottom - 2;
    const y1 = udTop + 11;
    const uHalf = 44;
    const [ux, uz] = dirWorld(1, 0);
    const [cx, cz] = toWorld(0, (vIn + vOut) / 2);
    S.box([cx, (y0 + y1) / 2, cz], [ux, uz], [uHalf, (y1 - y0) / 2, (vIn - vOut) / 2], COL.tan, { bottom: true });
    // Roof slab with an overhang toward the field.
    const [rx, rz] = toWorld(0, (vIn + 3 + vOut - 0.5) / 2);
    S.box([rx, y1 + 0.4, rz], [ux, uz], [uHalf + 1.5, 0.45, (vIn + 3 - (vOut - 0.5)) / 2], COL.white, { bottom: true });
    const fieldHint: V3 = [F.V[0], 0, F.V[1]]; // field side is +v here
    const outHint: V3 = neg(fieldHint);
    for (let s = 0; s < 3; s++) {
      const ya = udTop + 1.2 + s * 3.4;
      const yb = ya + 2.4;
      const a = toWorld(-uHalf + 1, vIn + 0.05);
      const b = toWorld(uHalf - 1, vIn + 0.05);
      G.quad([a[0], ya, a[1]], [b[0], ya, b[1]], [b[0], yb, b[1]], [a[0], yb, a[1]], COL.glass, fieldHint);
      const c = toWorld(-uHalf + 2, vOut - 0.05);
      const d = toWorld(uHalf - 2, vOut - 0.05);
      G.quad([c[0], ya - 3, c[1]], [d[0], ya - 3, d[1]], [d[0], yb - 3.6, d[1]], [c[0], yb - 3.6, c[1]], COL.glass, outHint);
    }
    for (let u = -uHalf + 5.5; u <= uHalf - 5.5; u += 5.5) {
      const [x, z] = toWorld(u, vIn + 0.2);
      S.box([x, udTop + 5.5, z], [ux, uz], [0.18, 5.2, 0.25], COL.white);
    }
    // Light standards on the suite roof ends.
    for (const u of [-36, 36]) {
      addLightTower(S, toWorld(u, (vIn + vOut) / 2), [ux, uz], [F.V[0], F.V[1]], y1 + 0.85, 9);
    }
  }

  // Video boards at both ends, sitting on the back rows of the deck.
  for (const end of [1, -1] as const) {
    const uMid = end * (A0 + udBack - 1.6);
    const [cx, cz] = toWorld(uMid, 0);
    const [vx, vz] = dirWorld(0, 1);
    const yb = udTop - 1.5;
    const h = 14;
    const width = 34;
    // Box tangent along v; +n face of box() is (-t.z, t.x) in world.
    const t: [number, number] = end === 1 ? [vx, vz] : [-vx, -vz];
    // For end=+1 (South) +n = -U (faces the field); for North +n = +U too.
    S.box([cx, yb + h / 2, cz], t, [width / 2, h / 2, 1.6], end === 1 ? COL.boardBackS : COL.boardBackN, {
      faceHex: COL.board,
      bottom: true,
    });
    // Screen inset on the field face.
    const nf: [number, number] = [-t[1], t[0]];
    const sc: V3 = [cx + nf[0] * 1.66, yb + h / 2 + 0.3, cz + nf[1] * 1.66];
    const sw = width / 2 - 1.2;
    const sh = h / 2 - 1.4;
    S.quad(
      [sc[0] - t[0] * sw, sc[1] - sh, sc[2] - t[1] * sw],
      [sc[0] + t[0] * sw, sc[1] - sh, sc[2] + t[1] * sw],
      [sc[0] + t[0] * sw, sc[1] + sh, sc[2] + t[1] * sw],
      [sc[0] - t[0] * sw, sc[1] + sh, sc[2] - t[1] * sw],
      COL.screen,
      [nf[0], 0, nf[1]],
    );
    // Legs down to the deck behind the last row.
    for (const s of [-1, 1]) {
      const lx = cx + t[0] * s * (width / 2 - 3);
      const lz = cz + t[1] * s * (width / 2 - 3);
      S.beam([lx, udBackBottom, lz], [lx, yb, lz], 0.8, COL.steel);
    }
    if (end === -1) {
      // Nittany Lion logo: navy oval with a white rim on the outer (back) face.
      const nb: [number, number] = [-nf[0], -nf[1]];
      const oc: V3 = [cx + nb[0] * 1.65, yb + h / 2, cz + nb[1] * 1.65];
      addOval(S, oc, t, nb, 5.6, 4.6, COL.white, 0);
      addOval(S, oc, t, nb, 5.0, 4.0, COL.navy, 0.04);
      addOval(S, oc, t, nb, 2.8, 2.5, COL.white, 0.08, 0.4);
    }
  }

  // --------------------------------------------------------------- field
  {
    // Apron inside the rim.
    const apronY = Fy + 0.02;
    const [cx, cz] = toWorld(0, 0);
    for (let i = 0; i < N; i++) {
      const a = P(i, 1.6, apronY);
      const b = P(i + 1, 1.6, apronY);
      S.tri([cx, apronY, cz], a, b, COL.apron, UP);
    }
    // Pitch: 120 x 53.3 yd, mowing stripes every 5 yd, white border.
    const yd = 0.9144;
    const L = 60 * yd;
    const W = 26.65 * yd;
    const y = Fy + 0.06;
    const rect = (u0: number, u1: number, v0: number, v1: number, hex: number, yy: number) => {
      const a = toWorld(u0, v0);
      const b = toWorld(u1, v0);
      const c = toWorld(u1, v1);
      const d = toWorld(u0, v1);
      S.quad([a[0], yy, a[1]], [b[0], yy, b[1]], [c[0], yy, c[1]], [d[0], yy, d[1]], hex, UP);
    };
    rect(-L - 1.8, L + 1.8, -W - 1.8, W + 1.8, COL.line, y - 0.01);
    for (let k = 0; k < 24; k++) {
      const u0 = -L + k * 5 * yd;
      const isEnd = k < 2 || k >= 22;
      rect(u0, u0 + 5 * yd, -W, W, isEnd ? COL.turfA : k % 2 ? COL.turfA : COL.turfB, y);
    }
    for (let k = 0; k <= 20; k++) {
      const u = -50 * yd + k * 5 * yd;
      rect(u - 0.12, u + 0.12, -W, W, COL.line, y + 0.02);
    }
  }

  // ------------------------------------------- stone plinth on the outline
  const plinthTop = Fy + 2.4;
  const plinthHole: number[][] = [];
  for (let i = N - 1; i >= 0; i--) {
    const p = P(i, 12, 0);
    plinthHole.push([p[0], p[2]]);
  }
  const plinth = createExtrudedMesh(
    { outer: building.footprint.outer, holes: [plinthHole] },
    plinthTop - baseY,
    [materials.walls.utility, materials.walls.utility],
  );
  const plinthGeo = plinth ? plinth.geometry.toNonIndexed() : null;
  plinth?.geometry.dispose();
  if (plinthGeo) {
    plinthGeo.translate(0, baseY, 0);
    plinthGeo.clearGroups();
    plinthGeo.computeVertexNormals();
    const nrm = plinthGeo.getAttribute('normal');
    const colors = new Float32Array(nrm.count * 3);
    const cStone = new THREE.Color(COL.stone);
    const cBerm = new THREE.Color(COL.berm);
    for (let k = 0; k < nrm.count; k++) {
      const c = nrm.getY(k) > 0.5 ? cBerm : cStone;
      colors[k * 3] = c.r;
      colors[k * 3 + 1] = c.g;
      colors[k * 3 + 2] = c.b;
    }
    plinthGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    for (const name of Object.keys(plinthGeo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color') plinthGeo.deleteAttribute(name);
    }
  }

  // ------------------------------------------------------------ materials
  const structureMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });
  applyFacadeDetail(structureMat, 'smooth');
  structureMat.userData.mergeAttributes = ['color'];
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.35,
    envMapIntensity: 1.1,
  });
  glassMat.userData.mergeAttributes = ['color'];

  const chunkKey = primaryChunkKeyForRing(building.footprint.outer);
  const pieces: ChunkMergePiece[] = [];
  const sGeo = S.build();
  if (sGeo) pieces.push({ geometry: sGeo, material: structureMat, castShadow: true, receiveShadow: true, chunkKey });
  if (plinthGeo) pieces.push({ geometry: plinthGeo, material: structureMat, castShadow: true, receiveShadow: true, chunkKey });
  const gGeo = G.build();
  if (gGeo) pieces.push({ geometry: gGeo, material: glassMat, castShadow: false, receiveShadow: true, chunkKey });
  const merged = mergePiecesByChunkMaterial(pieces, 'BeaverStadium', { groupByShadow: true });
  for (const mesh of merged.meshes) group.add(mesh);

  group.userData.disposeExtras = () => {
    structureMat.dispose();
    glassMat.dispose();
    merged.dispose();
  };

  return {
    group,
    windowSpecs: [],
    triangleEstimate: merged.triangleEstimate,
    colliders: siteColliders.map((ring, i) => ({ id: `${building.id}:site${i}`, ring })),
  };
}

/** Flat ellipse (logo) on a vertical face; `t` along the face, `n` out of it. */
function addOval(
  b: TriBuilder,
  c: V3,
  t: [number, number],
  n: [number, number],
  rx: number,
  ry: number,
  hex: number,
  lift: number,
  shiftY = 0,
): void {
  const seg = 20;
  const o: V3 = [c[0] + n[0] * lift, c[1] + shiftY, c[2] + n[1] * lift];
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    const p = (a: number): V3 => [
      o[0] + t[0] * Math.cos(a) * rx,
      o[1] + Math.sin(a) * ry,
      o[2] + t[1] * Math.cos(a) * rx,
    ];
    b.tri(o, p(a0), p(a1), hex, [n[0], 0, n[1]]);
  }
}

/** Four-legged lattice light tower with a lamp bank facing `face`. */
function addLightTower(
  b: TriBuilder,
  at: [number, number],
  t: [number, number],
  face: [number, number],
  y0: number,
  height: number,
): void {
  const n: [number, number] = [-t[1], t[0]];
  const legs = (y: number, spread: number): V3[] =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, c]) => [
      at[0] + (t[0] * a! + n[0] * c!) * spread,
      y,
      at[1] + (t[1] * a! + n[1] * c!) * spread,
    ]);
  const y1 = y0 + height;
  const bottom = legs(y0, 1.3);
  const topL = legs(y1, 0.7);
  for (let k = 0; k < 4; k++) b.beam(bottom[k]!, topL[k]!, 0.25, COL.steel);
  for (let lvl = 1; lvl <= 3; lvl++) {
    const f = lvl / 4;
    const ring = legs(y0 + height * f, 1.3 + (0.7 - 1.3) * f);
    for (let k = 0; k < 4; k++) b.beam(ring[k]!, ring[(k + 1) % 4]!, 0.15, COL.steel);
  }
  // Lamp bank: tangent across the face direction, +n face toward `face`.
  const bt: [number, number] = [face[1], -face[0]];
  b.box([at[0] + face[0] * 0.6, y1 + 1.8, at[1] + face[1] * 0.6], bt, [3.8, 1.9, 0.35], 0x5c6168, {
    faceHex: COL.lamp,
    bottom: true,
  });
}

// ------------------------------------------------ West construction (2025)
//
// Field-frame (u, v) positions read off the PASDA 2025 campus imagery (leaf
// off, after the press box came down): the fenced site, the new West tower's
// steel, the two lattice-boom crawler cranes and the steel laydown yards.

/** Plan of the new tower steel. */
const WEST_STEEL: ReadonlyArray<[number, number]> = [
  [-72.5, 81.6],
  [-38, 80.9],
  [29.3, 93.5],
  [19.9, 119.6],
  [-40.8, 125.4],
  [-72.5, 119],
];
/** Crawler cranes: base, boom tip (u, v) and tip height above grade. */
const WEST_CRANES: ReadonlyArray<{ base: [number, number]; tip: [number, number]; h: number }> = [
  { base: [-43.8, 128.3], tip: [-88.8, 116.5], h: 49 },
  { base: [-9.7, 148.9], tip: [-6.6, 116.6], h: 49 },
];
const WEST_YARDS: ReadonlyArray<[number, number]> = [
  [-52.8, 133.1],
  [8.0, 131.3],
  [11.3, 168.5],
];
/** Police Command Post (OSM w435142183), still standing inside the site. */
const WEST_KEEP_OUT = { u0: 42, u1: 72, v0: 90, v1: 115 };

const SITE_COL = {
  dirt: 0x8d7a60,
  dirtDark: 0x7a6851,
  gravel: 0x9c9586,
  steel: 0x3d4248,
  beam: 0x50565d,
  deck: 0x8d9095,
  raker: 0xe6e4dd,
  primer: 0x7a4a33,
  crane: 0xb5241c,
  craneDark: 0x2a2c30,
  counterweight: 0x5b5e62,
  screen: 0x2f4934,
  post: 0x6a6e73,
};

function inPoly(pts: ReadonlyArray<readonly number[]>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]! as [number, number];
    const [xj, yj] = pts[j]! as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface SiteContext {
  toWorld: (u: number, v: number) => [number, number];
  dirWorld: (du: number, dv: number) => [number, number];
  Fy: number;
  /** Template offset of the lower bowl's back wall (+ margin). */
  rimBack: number;
  rim: { A: number; B: number; R: number };
  ground: (x: number, z: number) => number;
  plinthTop: number;
  outline: ReadonlyArray<readonly number[]>;
}

/**
 * The spring 2025 West side: graded site, new tower steel, cranes, laydown
 * yards and a screened site fence. Returns the fence colliders (world rings).
 */
function addWestConstruction(S: TriBuilder, c: SiteContext): Array<Array<[number, number]>> {
  const { toWorld, Fy } = c;
  const rimDist = (u: number, v: number) => {
    const qx = Math.abs(u) - (c.rim.A - c.rim.R);
    const qy = Math.abs(v) - (c.rim.B - c.rim.R);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - c.rim.R;
  };
  // Grade: on the stone plinth inside the stadium outline, on terrain outside.
  const gradeAt = (x: number, z: number) => (inPoly(c.outline, x, z) ? c.plinthTop : c.ground(x, z));
  const site: Array<[number, number]> = [...STADIUM_WEST_SITE_UV];
  const keepOut = (u: number, v: number, m = 0) =>
    u > WEST_KEEP_OUT.u0 - m && u < WEST_KEEP_OUT.u1 + m && v > WEST_KEEP_OUT.v0 - m && v < WEST_KEEP_OUT.v1 + m;
  const hash = (a: number, b: number) => {
    const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
    return h - Math.floor(h);
  };

  // Graded dirt and gravel, in 3 m cells, laid over the old lot and drives
  // (above every ground-surface band and kerb).
  const PAD_LIFT = 0.3;
  const CELL = 3;
  const surf = (u: number, v: number): V3 => {
    const [x, z] = toWorld(u, v);
    return [x, gradeAt(x, z) + PAD_LIFT, z];
  };
  for (let u = -100; u < 98; u += CELL) {
    for (let v = 53; v < 178; v += CELL) {
      const um = u + CELL / 2;
      const vm = v + CELL / 2;
      // The fenced site, and the cleared strip between it and the bowl.
      const onSite = inPoly(site, um, vm) || (vm > 55 && vm < 90 && Math.abs(um) < 97);
      if (!onSite || rimDist(um, vm) < c.rimBack || keepOut(um, vm, 1)) continue;
      // Large worn patches (12 m) with a little per-cell grain.
      const patch = hash(Math.floor(um / 12), Math.floor(vm / 12));
      const grain = hash(u, v) * 0.25;
      const hex = patch + grain < 0.55 ? SITE_COL.dirt : patch + grain < 0.95 ? SITE_COL.gravel : SITE_COL.dirtDark;
      S.quad(surf(u, v), surf(u + CELL, v), surf(u + CELL, v + CELL), surf(u, v + CELL), hex, [0, 1, 0]);
    }
  }

  // New West tower steel: columns on 9 m bays, beams at 5.5 m levels,
  // steel deck on part of the lower floors, white rakers toward the field.
  const [tu0, tu1] = c.dirWorld(1, 0);
  const [tv0, tv1] = c.dirWorld(0, 1);
  const LEVEL = 5.5;
  const cols = new Map<string, { x: number; z: number; y0: number; n: number }>();
  for (let iu = 0; iu <= 11; iu++) {
    for (let iv = 0; iv <= 5; iv++) {
      const u = -72 + iu * 9;
      const v = 81.5 + iv * 9;
      if (!inPoly(WEST_STEEL, u, v)) continue;
      const [x, z] = toWorld(u, v);
      // Stepped erection: tallest in the middle of the run, lower at the ends
      // and on the back row.
      const n = (u > -55 && u < 5 ? 4 : 3) - (iv >= 4 ? 1 : 0);
      cols.set(`${iu},${iv}`, { x, z, y0: Math.min(gradeAt(x, z), Fy + 2.4), n });
    }
  }
  const topOf = (n: number) => Fy + 2.4 + n * LEVEL;
  for (const [key, col] of cols) {
    const [iu, iv] = key.split(',').map(Number) as [number, number];
    const yTop = topOf(col.n);
    S.box([col.x, (col.y0 + yTop) / 2, col.z], [tu0, tu1], [0.35, (yTop - col.y0) / 2, 0.35], SITE_COL.steel);
    for (const [du, dv] of [
      [1, 0],
      [0, 1],
    ] as const) {
      const nb = cols.get(`${iu + du},${iv + dv}`);
      if (!nb) continue;
      const levels = Math.min(col.n, nb.n);
      for (let l = 1; l <= levels; l++) {
        const y = topOf(l) - 0.3;
        S.beam([col.x, y, col.z], [nb.x, y, nb.z], 0.45, SITE_COL.beam);
      }
      // Steel deck on the first two floors, about half the bays.
      if (du === 1) {
        const nv = cols.get(`${iu},${iv + 1}`);
        const nd = cols.get(`${iu + 1},${iv + 1}`);
        if (nv && nd) {
          for (let l = 1; l <= Math.min(2, levels, nv.n, nd.n); l++) {
            if (hash(iu * 3 + l, iv) < 0.5) continue;
            const y = topOf(l) - 0.05;
            S.quad([col.x, y, col.z], [nb.x, y, nb.z], [nd.x, y, nd.z], [nv.x, y, nv.z], SITE_COL.deck, [0, 1, 0]);
          }
        }
      }
    }
  }
  // Rakers: one white seating raker per column line, rising from the bowl.
  for (let u = -63; u <= 18; u += 9) {
    const [x0, z0] = toWorld(u, 80);
    const [x1, z1] = toWorld(u, 104);
    S.beam([x0, Fy + 6.5, z0], [x1, Fy + 6.5 + 24 * 0.55, z1], 0.9, SITE_COL.raker);
  }

  // Laydown yards: stacked beams on timber dunnage.
  for (const [yu, yv] of WEST_YARDS) {
    for (let p = 0; p < 6; p++) {
      const pu = yu + (p % 3) * 14 - 14;
      const pv = yv + Math.floor(p / 3) * 6 - 3;
      const [x, z] = toWorld(pu, pv);
      const g = gradeAt(x, z) + PAD_LIFT;
      const layers = 1 + Math.floor(hash(pu, pv) * 3);
      for (let l = 0; l < layers; l++) {
        for (let b = 0; b < 5; b++) {
          const [bx, bz] = toWorld(pu, pv + (b - 2) * 0.55);
          const hex = (p + l) % 2 ? SITE_COL.primer : SITE_COL.beam;
          S.box([bx, g + 0.35 + l * 0.45 + 0.2, bz], [tu0, tu1], [6, 0.2, 0.2], hex);
        }
      }
      for (const du of [-4, 0, 4]) {
        const [dx, dz] = toWorld(pu + du, pv);
        S.box([dx, g + 0.15, dz], [tv0, tv1], [1.6, 0.15, 0.15], SITE_COL.dirtDark);
      }
    }
  }

  // Crawler cranes with red lattice booms.
  for (const cr of WEST_CRANES) addCrawlerCrane(S, toWorld(...cr.base), toWorld(...cr.tip), cr.h, c.ground);

  // Site fence: posts every 3 m and a dark green privacy screen.
  const colliders: Array<Array<[number, number]>> = [];
  for (let k = 0; k < site.length - 1; k++) {
    const [ax, az] = toWorld(...site[k]!);
    const [bx, bz] = toWorld(...site[k + 1]!);
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const pieces = Math.max(1, Math.round(len / 3));
    for (let p = 0; p < pieces; p++) {
      const x0 = ax + dx * ((len * p) / pieces);
      const z0 = az + dz * ((len * p) / pieces);
      const x1 = ax + dx * ((len * (p + 1)) / pieces);
      const z1 = az + dz * ((len * (p + 1)) / pieces);
      const g0 = c.ground(x0, z0);
      const g1 = c.ground(x1, z1);
      for (const side of [1, -1]) {
        S.quad([x0, g0 + 0.05, z0], [x1, g1 + 0.05, z1], [x1, g1 + 2.2, z1], [x0, g0 + 2.2, z0], SITE_COL.screen, [
          -dz * side,
          0,
          dx * side,
        ]);
      }
      S.box([x0, g0 + 1.2, z0], [dx, dz], [0.05, 1.2, 0.05], SITE_COL.post);
    }
    const hw = 0.2;
    colliders.push([
      [ax - dz * hw, az + dx * hw],
      [bx - dz * hw, bz + dx * hw],
      [bx + dz * hw, bz - dx * hw],
      [ax + dz * hw, az - dx * hw],
    ]);
  }
  return colliders;
}

/** Lattice-boom crawler crane: tracks, red house, counterweight, boom, pendants, hook. */
function addCrawlerCrane(
  S: TriBuilder,
  base: [number, number],
  tip: [number, number],
  tipHeight: number,
  ground: (x: number, z: number) => number,
): void {
  const g = ground(base[0], base[1]);
  const hl = Math.hypot(tip[0] - base[0], tip[1] - base[1]);
  const f: [number, number] = [(tip[0] - base[0]) / hl, (tip[1] - base[1]) / hl];
  const side: [number, number] = [-f[1], f[0]];
  const at = (a: number, s: number, y: number): V3 => [base[0] + f[0] * a + side[0] * s, y, base[1] + f[1] * a + side[1] * s];
  // Tracks and carbody.
  for (const s of [-2.6, 2.6]) S.box(at(0, s, g + 0.7), f, [4.6, 0.7, 0.65], SITE_COL.craneDark);
  S.box(at(0, 0, g + 1.1), f, [2.2, 0.4, 2.0], SITE_COL.craneDark);
  // House, cab and counterweight.
  S.box(at(-0.8, 0, g + 3.1), f, [3.6, 1.6, 1.9], SITE_COL.crane, { bottom: true });
  S.box(at(2.3, -2.4, g + 2.7), f, [1.2, 1.2, 0.6], COL.white, { faceHex: SITE_COL.craneDark });
  S.box(at(-4.6, 0, g + 3.2), f, [1.0, 1.7, 2.3], SITE_COL.counterweight, { bottom: true });
  // Boom: four chords tapering toward the tip, laced on every face.
  const foot: V3 = at(2.6, 0, g + 3.6);
  const end: V3 = [tip[0], g + tipHeight, tip[1]];
  const axis = sub(end, foot);
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  const e: V3 = [axis[0] / len, axis[1] / len, axis[2] / len];
  const sv: V3 = normalize(cross(e, [0, 1, 0]));
  const wv: V3 = normalize(cross(sv, e));
  const corner = (t: number, k: number): V3 => {
    const hw = 1.1 - 0.5 * t;
    const cs = k === 0 || k === 3 ? -1 : 1;
    const cw = k < 2 ? -1 : 1;
    return [
      foot[0] + axis[0] * t + (sv[0] * cs + wv[0] * cw) * hw,
      foot[1] + axis[1] * t + (sv[1] * cs + wv[1] * cw) * hw,
      foot[2] + axis[2] * t + (sv[2] * cs + wv[2] * cw) * hw,
    ];
  };
  for (let k = 0; k < 4; k++) S.beam(corner(0, k), corner(1, k), 0.22, SITE_COL.crane);
  const segs = Math.max(4, Math.round(len / 4));
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    for (let k = 0; k < 4; k++) {
      const k1 = (k + 1) % 4;
      S.beam(corner(t0, i % 2 ? k : k1), corner(t1, i % 2 ? k1 : k), 0.09, SITE_COL.crane);
    }
  }
  // Gantry and pendant lines to the boom tip; hoist line and hook block.
  const gantry: V3 = at(-3.6, 0, g + 11);
  S.beam(at(-1.2, 0, g + 4.7), gantry, 0.3, SITE_COL.crane);
  S.beam(at(-4.6, 0, g + 4.9), gantry, 0.3, SITE_COL.crane);
  for (const s of [-0.5, 0.5]) {
    const off: V3 = [sv[0] * s, 0, sv[2] * s];
    S.beam([gantry[0] + off[0], gantry[1], gantry[2] + off[2]], [end[0] + off[0], end[1], end[2] + off[2]], 0.07, SITE_COL.craneDark);
  }
  const hookY = g + Math.max(14, tipHeight * 0.45);
  S.beam([end[0], end[1] - 0.6, end[2]], [end[0], hookY, end[2]], 0.06, SITE_COL.craneDark);
  S.box([end[0], hookY - 0.6, end[2]], f, [0.4, 0.6, 0.3], SITE_COL.crane, { bottom: true });
}
