import * as THREE from 'three';
import type { WorldBuilding } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import type { BuildingStyle } from '../architecture/BuildingStyle';
import { ringSignedAreaXZ, type FacadeWindowSpec } from '../architecture/FacadeGenerator';
import {
  ARCHETYPE_ORDER,
  buildFootprintLid,
  createFacadeMaterials,
  wallRuns,
} from '../architecture/FacadeGeometry';
import { buildingSeed, type FacadeArchetypeId } from '../architecture/PennStateFacades';
import {
  mergePiecesByChunkMaterial,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

export interface HubBuildResult {
  group: THREE.Group;
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
  /** Solids standing outside the outline (world XZ rings): the portico's piers and columns. */
  extraCollision: number[][][];
}

/*
 * HUB-Robeson Center, built from photos (Wikimedia Commons category
 * "HUB (Pennsylvania State University)", Architect Magazine's GUND 2015
 * gallery and site plan):
 *
 * - Lawn (south-east) front: a long red-brick body. The west wing is two
 *   brick storeys with a set-back light-grey panel storey; the centre is three
 *   brick storeys of square windows between brick piers with a light-grey
 *   ribbon storey on top; a glass stair cylinder with a round cap stands
 *   proud of the centre; a glass bay, then the curved Alumni Hall drum (brick
 *   base with glass, white band, tall glass with a diamond in every panel,
 *   white pilasters, deep curved eave) and a tall blank brick end mass.
 * - Pollock Road (north-west) front sits one storey higher on the slope: a
 *   one-storey arcade of brick piers and glass, the taller block set back
 *   behind, and the main entrance portico (paired brick piers, stone bands,
 *   a barrel-vaulted metal roof over a glazed entrance).
 * - East end (2015 addition): a low brick base with a green roof and a glass
 *   commons ("Town Square") behind it.
 *
 * Everything is laid out in a frame aligned with the building: a runs along
 * the long axis (towards the north-east), c runs across it (towards the lawn).
 * In that frame the OSM outline is almost rectilinear, so stepped volumes are
 * the outline clipped to boxes. Walls use the shared façade shader (windows on
 * every storey), so the HUB costs two façade draw calls plus a few trims.
 * Collision stays on the OSM outline (BuildingGenerator), with the Pollock
 * portico's open porch trimmed off it (campusCorrections.ts); the portico's
 * piers and steel columns get their own colliders.
 */

type AC = [number, number];

const UX = 0.681 / Math.hypot(0.681, 0.733);
const UZ = -0.733 / Math.hypot(0.681, 0.733);
const VX = -UZ;
const VZ = UX;

function toAC(x: number, z: number): AC {
  return [x * UX + z * UZ, x * VX + z * VZ];
}
function toXZ(a: number, c: number): [number, number] {
  return [a * UX + c * VX, a * UZ + c * VZ];
}

const COL = {
  brick: 0x8e5443,
  panel: 0xc4c7c4,
  glassWall: 0xd4d8d8,
  drumWhite: 0xe4e6e3,
};

interface Spec {
  kind: 'brick' | 'smooth';
  color: number;
  arch: FacadeArchetypeId;
  floorH: number;
  groundH: number;
  bay: number;
  winW: number;
  winH: number;
  sill: number;
}

const SPECS = {
  brickPunched: { kind: 'brick', color: COL.brick, arch: 'midcentury_brick', floorH: 3.9, groundH: 4.4, bay: 3.3, winW: 2.0, winH: 1.7, sill: 0.9 },
  brickWest: { kind: 'brick', color: COL.brick, arch: 'midcentury_brick', floorH: 4.6, groundH: 4.6, bay: 4.2, winW: 3.0, winH: 2.6, sill: 0.5 },
  brickGrid: { kind: 'brick', color: COL.brick, arch: 'midcentury_brick', floorH: 3.9, groundH: 4.6, bay: 2.3, winW: 1.5, winH: 2.0, sill: 0.8 },
  brickBlank: { kind: 'brick', color: COL.brick, arch: 'midcentury_brick', floorH: 0, groundH: 0, bay: 1, winW: 0, winH: 0, sill: 0 },
  arcade: { kind: 'brick', color: COL.brick, arch: 'midcentury_brick', floorH: 5.0, groundH: 5.0, bay: 4.2, winW: 3.1, winH: 3.7, sill: 0.4 },
  drumBase: { kind: 'brick', color: COL.brick, arch: 'midcentury_brick', floorH: 4.6, groundH: 4.6, bay: 3.0, winW: 2.2, winH: 3.2, sill: 0.5 },
  light: { kind: 'smooth', color: COL.panel, arch: 'modern_ribbon', floorH: 3.6, groundH: 3.6, bay: 1.6, winW: 1.5, winH: 1.75, sill: 0.85 },
  glass: { kind: 'smooth', color: COL.glassWall, arch: 'residential', floorH: 4.2, groundH: 4.6, bay: 1.6, winW: 1.5, winH: 3.5, sill: 0.3 },
  glassTall: { kind: 'smooth', color: COL.glassWall, arch: 'residential', floorH: 3.4, groundH: 3.4, bay: 1.6, winW: 1.5, winH: 2.6, sill: 0.2 },
  drumGlass: { kind: 'smooth', color: COL.drumWhite, arch: 'residential', floorH: 7.6, groundH: 7.6, bay: 2.2, winW: 2.08, winH: 6.2, sill: 0.35 },
} satisfies Record<string, Spec>;

type SpecKey = keyof typeof SPECS;

/** A wall treatment: layers bottom-up; `from` is metres above the floor datum. */
interface Style {
  layers: Array<{ spec: SpecKey; from: number }>;
  /** Brick piers every n window bays (piers sit in the gap between windows). */
  piers?: { every: number; width: number; depth: number };
}

const STYLES: Record<string, Style> = {
  brickPunched: { layers: [{ spec: 'brickPunched', from: -Infinity }] },
  // West wing: shop windows at the lawn, blank brick panels above (photo).
  brickWest: {
    layers: [
      { spec: 'brickWest', from: -Infinity },
      { spec: 'brickBlank', from: 4.6 },
    ],
    piers: { every: 2, width: 1.1, depth: 0.35 },
  },
  brickGrid: {
    layers: [{ spec: 'brickGrid', from: -Infinity }],
    piers: { every: 3, width: 0.7, depth: 0.35 },
  },
  brickBlank: { layers: [{ spec: 'brickBlank', from: -Infinity }] },
  arcade: {
    layers: [{ spec: 'arcade', from: -Infinity }],
    piers: { every: 1, width: 0.95, depth: 0.3 },
  },
  glass: { layers: [{ spec: 'glass', from: -Infinity }] },
  glassTall: { layers: [{ spec: 'glassTall', from: -Infinity }] },
  light: { layers: [{ spec: 'light', from: -Infinity }] },
  drum: {
    layers: [
      { spec: 'drumBase', from: -Infinity },
      { spec: 'drumGlass', from: 4.6 },
    ],
  },
  tower: {
    layers: [
      { spec: 'arcade', from: -Infinity },
      { spec: 'glass', from: 4.4 },
    ],
  },
};

type StyleKey = keyof typeof STYLES;

// ---------------------------------------------------------------- polygons

function cleanRing(ring: AC[]): AC[] {
  let pts = ring.slice();
  for (let pass = 0; pass < 6; pass++) {
    const out: AC[] = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.03) out.push(p);
    }
    while (out.length > 1) {
      const f = out[0]!;
      const l = out[out.length - 1]!;
      if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 0.03) out.pop();
      else break;
    }
    // Drop collinear points (including zero-area spikes).
    const res: AC[] = [];
    const n = out.length;
    let changed = false;
    for (let i = 0; i < n; i++) {
      const a = out[(i + n - 1) % n]!;
      const b = out[i]!;
      const c = out[(i + 1) % n]!;
      const abx = b[0] - a[0];
      const abz = b[1] - a[1];
      const bcx = c[0] - b[0];
      const bcz = c[1] - b[1];
      const cross = abx * bcz - abz * bcx;
      const l1 = Math.hypot(abx, abz);
      const l2 = Math.hypot(bcx, bcz);
      if (Math.abs(cross) < 1e-3 * l1 * l2 || Math.abs(cross) < 1e-4) {
        changed = true;
        continue;
      }
      res.push(b);
    }
    pts = res;
    if (!changed) break;
  }
  return pts;
}

/** Sutherland–Hodgman clip of a ring to an axis-aligned box in (a, c). */
function clipBox(ring: AC[], a0: number, a1: number, c0: number, c1: number): AC[] {
  const planes: Array<[number, number, number]> = [
    // [axis, value, sign]: keep points with sign * (p[axis] - value) >= 0
    [0, a0, 1],
    [0, a1, -1],
    [1, c0, 1],
    [1, c1, -1],
  ];
  let pts = ring;
  for (const [axis, value, sign] of planes) {
    if (pts.length === 0) break;
    const out: AC[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const q = pts[(i + 1) % pts.length]!;
      const dp = sign * (p[axis] - value);
      const dq = sign * (q[axis] - value);
      if (dp >= 0) out.push(p);
      if ((dp >= 0) !== (dq >= 0)) {
        const t = dp / (dp - dq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    pts = out;
  }
  return cleanRing(pts);
}

function ringXZ(ring: AC[]): number[][] {
  return ring.map((p) => toXZ(p[0], p[1]));
}

// ------------------------------------------------------------ geometry sinks

type V3 = [number, number, number];

function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Position + normal triangles for one plain material. */
class PlainSink {
  pos: number[] = [];
  nor: number[] = [];
  /** Quad a-b-c-d (any winding); faces `n`. */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3): void {
    const cr = cross(sub(b, a), sub(d, a));
    const order: V3[] = dot(cr, n) >= 0 ? [a, b, c, a, c, d] : [a, d, c, a, c, b];
    for (const p of order) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
    }
  }
  tri(a: V3, b: V3, c: V3, n: V3): void {
    const cr = cross(sub(b, a), sub(c, a));
    const order: V3[] = dot(cr, n) >= 0 ? [a, b, c] : [a, c, b];
    for (const p of order) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
    }
  }
  /** Box between two xz points along `t`, `w` wide across, y0..y1. */
  box(cx: number, cz: number, t: [number, number], len: number, w: number, y0: number, y1: number, top = true): void {
    const n: [number, number] = [-t[1], t[0]];
    const hl = len / 2;
    const hw = w / 2;
    const P = (s: number, r: number, y: number): V3 => [cx + t[0] * s + n[0] * r, y, cz + t[1] * s + n[1] * r];
    const sides: Array<[number, number, number, number, V3]> = [
      [-hl, hw, hl, hw, [n[0], 0, n[1]]],
      [hl, -hw, -hl, -hw, [-n[0], 0, -n[1]]],
      [hl, hw, hl, -hw, [t[0], 0, t[1]]],
      [-hl, -hw, -hl, hw, [-t[0], 0, -t[1]]],
    ];
    for (const [s0, r0, s1, r1, nn] of sides) {
      this.quad(P(s0, r0, y0), P(s1, r1, y0), P(s1, r1, y1), P(s0, r0, y1), nn);
    }
    if (top) this.quad(P(-hl, -hw, y1), P(hl, -hw, y1), P(hl, hw, y1), P(-hl, hw, y1), [0, 1, 0]);
  }
  /** Box aligned with the building frame, given in (a, c). */
  boxAC(a0: number, a1: number, c0: number, c1: number, y0: number, y1: number): void {
    const [cx, cz] = toXZ((a0 + a1) / 2, (c0 + c1) / 2);
    this.box(cx, cz, [UX, UZ], a1 - a0, c1 - c0, y0, y1);
  }
  geometry(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    return g;
  }
}

/** Wall quads carrying the shared façade-shader attributes (FacadeGeometry). */
class FacadeSink {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  fcA: number[] = [];
  fcB: number[] = [];
  fcC: number[] = [];
  constructor(private readonly seed: number) {}

  /**
   * Vertical quad from xz p to q, y0..y1, facing n. u0/u1 are metres along the
   * wall run (window columns), baseY the floor datum, topY the façade top.
   */
  wall(
    p: [number, number],
    q: [number, number],
    n: [number, number],
    y0: number,
    y1: number,
    spec: Spec,
    baseY: number,
    topY: number,
    u0: number,
    u1: number,
    runLen: number,
  ): void {
    const color = new THREE.Color(spec.color);
    const arch = ARCHETYPE_ORDER.indexOf(spec.arch);
    const corners: Array<[number, number, number, number]> = [
      [p[0], y0, p[1], u0],
      [q[0], y0, q[1], u1],
      [q[0], y1, q[1], u1],
      [p[0], y1, p[1], u0],
    ];
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    // Triangle (c0, c1, c3) faces (-dz, dx); flip when that is not outward.
    const flip = n[0] * -dz + n[1] * dx < 0;
    const order = flip ? [0, 3, 1, 1, 3, 2] : [0, 1, 3, 1, 2, 3];
    for (const k of order) {
      const c = corners[k]!;
      this.push(c[0], c[1], c[2], n[0], 0, n[1], color, spec, arch, baseY, topY, c[3], runLen);
    }
  }

  /** False while emitting an upper layer (its datum is not the ground). */
  onGround = true;

  /** Horizontal top of a façade-material box (no windows on flat faces). */
  flat(pts: V3[], spec: Spec): void {
    const color = new THREE.Color(spec.color);
    const arch = ARCHETYPE_ORDER.indexOf(spec.arch);
    const [a, b, c, d] = pts as [V3, V3, V3, V3];
    const cr = cross(sub(b, a), sub(d, a));
    const order: V3[] = cr[1] >= 0 ? [a, b, c, a, c, d] : [a, d, c, a, c, b];
    for (const p of order) this.push(p[0], p[1], p[2], 0, 1, 0, color, spec, arch, 0, 0, 0, 1);
  }

  /** Brick (or panel) box with no windows: piers. */
  box(cx: number, cz: number, t: [number, number], len: number, w: number, y0: number, y1: number, spec: Spec): void {
    const blank: Spec = { ...spec, floorH: 0, groundH: 0, winW: 0, winH: 0 };
    const n: [number, number] = [-t[1], t[0]];
    const hl = len / 2;
    const hw = w / 2;
    const P = (s: number, r: number): [number, number] => [cx + t[0] * s + n[0] * r, cz + t[1] * s + n[1] * r];
    const faces: Array<[[number, number], [number, number], [number, number], number]> = [
      [P(-hl, hw), P(hl, hw), n, len],
      [P(hl, -hw), P(-hl, -hw), [-n[0], -n[1]], len],
      [P(hl, hw), P(hl, -hw), t, w],
      [P(-hl, -hw), P(-hl, hw), [-t[0], -t[1]], w],
    ];
    for (const [p, q, nn, l] of faces) this.wall(p, q, nn, y0, y1, blank, y0, y1, 0, l, l);
    const c4 = [P(-hl, -hw), P(hl, -hw), P(hl, hw), P(-hl, hw)].map((p) => [p[0], y1, p[1]] as V3);
    this.flat(c4, blank);
  }

  private push(
    x: number, y: number, z: number, nx: number, ny: number, nz: number,
    color: THREE.Color, spec: Spec, arch: number, baseY: number, topY: number, u: number, runLen: number,
  ): void {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(color.r, color.g, color.b);
    this.fcA.push(spec.floorH, spec.bay, spec.winW, spec.winH);
    this.fcB.push(baseY, topY, u, runLen);
    // Seed + 2 marks walls that do not stand on the ground (no water table).
    this.fcC.push(spec.groundH, spec.sill, this.onGround ? this.seed : this.seed + 2, arch);
  }

  geometry(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aFcA', new THREE.Float32BufferAttribute(this.fcA, 4));
    g.setAttribute('aFcB', new THREE.Float32BufferAttribute(this.fcB, 4));
    g.setAttribute('aFcC', new THREE.Float32BufferAttribute(this.fcC, 4));
    return g;
  }
}

// ---------------------------------------------------------------- builder

interface Volume {
  name: string;
  ring: AC[];
  bottom: number;
  top: number;
  /** Volume whose roof it stands on (null = on the ground). */
  parent: Volume | null;
  /** Style for walls that are not flush with the parent's walls. */
  setbackStyle: StyleKey | null;
  setbackBase: 'vol' | 'lawnC';
  lid: 'flat' | 'glass' | 'green';
  coping: { h: number; out: number };
}

export function createHubLandmark(
  building: WorldBuilding,
  _style: BuildingStyle,
  groundY: number,
  foundation: number,
  materials: ArchitectureMaterials,
  sampleGround?: (x: number, z: number) => number,
): HubBuildResult {
  const group = new THREE.Group();
  group.name = 'LandmarkHub';
  const sg = (x: number, z: number) => (sampleGround ? sampleGround(x, z) : groundY);
  const sgAC = (a: number, c: number) => {
    const [x, z] = toXZ(a, c);
    return sg(x, z);
  };

  const outer = building.footprint.outer;
  let minGround = groundY;
  for (const p of outer) minGround = Math.min(minGround, sg(p[0]!, p[1]!));
  const bottomY = Math.min(groundY - foundation, minGround - 0.6);

  // Floor datums: the lawn side is a storey below Pollock Road.
  const lawnC = sgAC(225, 8);
  const lawnW = sgAC(186, 18);
  const drumG = sgAC(262, 34);
  const poll = sgAC(214, -70);

  // Outline in the building frame; the Pollock portico's footprint
  // (an open porch) is snapped back to the entrance wall.
  const ringAC = cleanRing(
    outer.map((p) => {
      const ac = toAC(p[0]!, p[1]!);
      if (ac[0] > 208.3 && ac[0] < 219.3 && ac[1] < -55.5) ac[1] = -55.35;
      return ac;
    }),
  );

  const podiumTop = poll + 5.3;
  const vols: Volume[] = [];
  const podium: Volume = {
    name: 'podium', ring: clipBox(ringAC, -1e4, 289, -1e4, 1e4), bottom: bottomY, top: podiumTop,
    parent: null, setbackStyle: null, setbackBase: 'vol', lid: 'flat', coping: { h: 0.55, out: 0.07 },
  };
  const east: Volume = {
    name: 'east', ring: clipBox(ringAC, 289, 1e4, -1e4, 1e4), bottom: bottomY, top: Math.max(sgAC(305, 0), sgAC(305, -30)) + 4.6,
    parent: null, setbackStyle: null, setbackBase: 'vol', lid: 'green', coping: { h: 0.5, out: 0.07 },
  };
  const l3: Volume = {
    name: 'centre', ring: clipBox(podium.ring, 201, 262, -46, 4.0), bottom: podiumTop, top: lawnC + 13.1,
    parent: podium, setbackStyle: 'brickPunched', setbackBase: 'lawnC', lid: 'flat', coping: { h: 0.55, out: 0.07 },
  };
  vols.push(
    podium,
    east,
    {
      name: 'westUpper', ring: clipBox(podium.ring, 163, 201, -46, 11.2), bottom: podiumTop, top: podiumTop + 3.7,
      parent: podium, setbackStyle: 'light', setbackBase: 'vol', lid: 'flat', coping: { h: 0.95, out: 0.3 },
    },
    l3,
    {
      name: 'centreUpper', ring: clipBox(l3.ring, 201.6, 261.4, -45.4, 2.7), bottom: l3.top, top: l3.top + 3.8,
      parent: l3, setbackStyle: 'light', setbackBase: 'vol', lid: 'flat', coping: { h: 1.0, out: 0.35 },
    },
    {
      name: 'drum', ring: clipBox(podium.ring, 246.5, 276, 4, 40), bottom: podiumTop, top: drumG + 13.2,
      parent: podium, setbackStyle: 'brickBlank', setbackBase: 'vol', lid: 'flat', coping: { h: 0.4, out: 0.05 },
    },
    {
      name: 'endMass', ring: clipBox(podium.ring, 276, 289, 12, 40), bottom: podiumTop, top: drumG + 15.6,
      parent: podium, setbackStyle: 'brickBlank', setbackBase: 'vol', lid: 'flat', coping: { h: 0.5, out: 0.07 },
    },
    {
      name: 'townSquare', ring: clipBox(podium.ring, 266, 289, -42, 12), bottom: podiumTop, top: podiumTop + 3.6,
      parent: podium, setbackStyle: 'glassTall', setbackBase: 'vol', lid: 'glass', coping: { h: 0.45, out: 0.12 },
    },
  );

  function classify(a: number, c: number, nA: number, nC: number): { style: StyleKey; base: number | 'edge' } {
    if (a > 250.8 && a < 276.5 && c > 7.5) return { style: 'drum', base: drumG };
    if (a > 245.5 && a < 251 && c > 2.5 && c < 9.5) return { style: 'glass', base: drumG };
    if (nA < -0.8 && Math.abs(a - 182.9) < 0.8 && c > -11.6 && c < -3) return { style: 'glass', base: 'edge' };
    if (nC < -0.8 && Math.abs(c + 55.35) < 0.4 && a > 208.3 && a < 219.3) return { style: 'glass', base: poll };
    if (a > 276 && a < 289.5 && c > 11.5) return { style: 'brickBlank', base: 'edge' };
    if (nC < -0.7 && c < -49) return { style: 'arcade', base: poll };
    if (nC > 0.7 && a > 200.5 && a < 246.5 && c > 0 && c < 4.5) return { style: 'brickGrid', base: lawnC };
    if (nC > 0.7 && a < 201 && c > 9) return { style: 'brickWest', base: lawnW };
    if (a > 289) return { style: 'arcade', base: 'edge' };
    return { style: 'brickPunched', base: 'edge' };
  }

  const seed = buildingSeed(building.id);
  const brick = new FacadeSink(seed);
  const smooth = new FacadeSink(seed);
  const sinkFor = (spec: Spec) => (spec.kind === 'brick' ? brick : smooth);
  const trim = new PlainSink();
  const frame = new PlainSink();
  const metal = new PlainSink();
  const glassSink = new PlainSink();

  /** Emit one wall piece with its style's layers and piers. */
  function emitWall(
    p: [number, number], q: [number, number], n: [number, number],
    y0: number, y1: number, styleKey: StyleKey, baseY: number,
    u0: number, u1: number, runLen: number,
  ): void {
    const style = STYLES[styleKey]!;
    const layers = style.layers;
    for (let i = 0; i < layers.length; i++) {
      const lo = i === 0 ? -Infinity : baseY + layers[i]!.from;
      const hi = i + 1 < layers.length ? baseY + layers[i + 1]!.from : Infinity;
      const ya = Math.max(y0, lo);
      const yb = Math.min(y1, hi);
      if (yb - ya < 0.02) continue;
      const spec = SPECS[layers[i]!.spec];
      const datum = i === 0 ? baseY : lo;
      const sink = sinkFor(spec);
      sink.onGround = i === 0;
      sink.wall(p, q, n, ya, yb, spec, datum, Math.min(y1, hi), u0, u1, runLen);
      sink.onGround = true;
    }
    // Brick piers in the gaps between window columns.
    const pier = style.piers;
    if (pier) {
      const spec = SPECS[layers[0]!.spec];
      const nCols = Math.floor((runLen - 1.2 + (spec.bay - spec.winW)) / spec.bay);
      if (nCols >= 2) {
        const offset = (runLen - nCols * spec.bay) * 0.5;
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const t: [number, number] = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
        for (let k = 0; k <= nCols; k += pier.every) {
          const u = offset + k * spec.bay;
          if (u < u0 + 0.6 || u > u1 - 0.6) continue;
          const s = u - u0;
          const cx = p[0] + t[0] * s + n[0] * pier.depth * 0.5;
          const cz = p[1] + t[1] * s + n[1] * pier.depth * 0.5;
          brick.box(cx, cz, t, pier.width, pier.depth, y0, y1 + 0.12, spec);
          trim.box(cx, cz, t, pier.width + 0.12, pier.depth + 0.1, y1 + 0.12, y1 + 0.3);
        }
      }
    }
  }

  function emitCoping(p: [number, number], q: [number, number], n: [number, number], top: number, h: number, out: number): void {
    const P = (pt: [number, number], o: number, y: number): V3 => [pt[0] + n[0] * o, y, pt[1] + n[1] * o];
    trim.quad(P(p, out, top - h), P(q, out, top - h), P(q, out, top + 0.06), P(p, out, top + 0.06), [n[0], 0, n[1]]);
    trim.quad(P(p, -0.3, top + 0.06), P(q, -0.3, top + 0.06), P(q, out, top + 0.06), P(p, out, top + 0.06), [0, 1, 0]);
    if (out > 0.12) {
      trim.quad(P(p, 0, top - h), P(q, 0, top - h), P(q, out, top - h), P(p, out, top - h), [0, -1, 0]);
    }
  }

  /** Edge list of a volume ring: xz endpoints, outward normal, run u. */
  function edgesOf(vol: Volume) {
    const ring = ringXZ(vol.ring);
    const sign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;
    return wallRuns(ring).map((e) => {
      const a = ring[e.index]!;
      const b = ring[(e.index + 1) % ring.length]!;
      const dx = (b[0]! - a[0]!) / e.len;
      const dz = (b[1]! - a[1]!) / e.len;
      const n: [number, number] = [sign * dz, -sign * dx];
      return {
        p: [a[0]!, a[1]!] as [number, number],
        q: [b[0]!, b[1]!] as [number, number],
        n, u0: e.u0, len: e.len, runLen: e.runLen,
        pAC: vol.ring[e.index]!, qAC: vol.ring[(e.index + 1) % ring.length]!,
      };
    });
  }
  type Edge = ReturnType<typeof edgesOf>[number];

  /** Parameter interval of `e` on parent edge `pe`, if e lies on it. */
  function flushOn(e: Edge, pe: Edge): [number, number] | null {
    const dx = pe.q[0] - pe.p[0];
    const dz = pe.q[1] - pe.p[1];
    const l2 = dx * dx + dz * dz;
    const tOf = (pt: [number, number]) => ((pt[0] - pe.p[0]) * dx + (pt[1] - pe.p[1]) * dz) / l2;
    const off = (pt: [number, number]) => Math.abs((pt[0] - pe.p[0]) * pe.n[0] + (pt[1] - pe.p[1]) * pe.n[1]);
    if (off(e.p) > 0.05 || off(e.q) > 0.05) return null;
    if (e.n[0] * pe.n[0] + e.n[1] * pe.n[1] < 0.9) return null;
    const t0 = tOf(e.p);
    const t1 = tOf(e.q);
    if (Math.min(t0, t1) < -0.01 || Math.max(t0, t1) > 1.01) return null;
    return [Math.max(0, Math.min(t0, t1)), Math.min(1, Math.max(t0, t1))];
  }

  const edgeCache = new Map<Volume, Edge[]>();
  for (const v of vols) edgeCache.set(v, edgesOf(v));
  /** Parent-edge intervals already drawn full height by a flush child. */
  const covered = new Map<Edge, Array<[number, number]>>();

  function styleFor(e: Edge, vol: Volume, flush: boolean): { style: StyleKey; baseY: number } {
    const mA = (e.pAC[0] + e.qAC[0]) / 2;
    const mC = (e.pAC[1] + e.qAC[1]) / 2;
    const nA = e.n[0] * UX + e.n[1] * UZ;
    const nC = e.n[0] * VX + e.n[1] * VZ;
    if (!flush && vol.setbackStyle) {
      return { style: vol.setbackStyle, baseY: vol.setbackBase === 'lawnC' ? lawnC : vol.bottom };
    }
    const cls = classify(mA, mC, nA, nC);
    let baseY: number;
    if (cls.base === 'edge') {
      const mx = (e.p[0] + e.q[0]) / 2 + e.n[0] * 3;
      const mz = (e.p[1] + e.q[1]) / 2 + e.n[1] * 3;
      baseY = sg(mx, mz);
    } else {
      baseY = cls.base;
    }
    return { style: cls.style, baseY };
  }

  // Upper volumes first: flush walls run from the ground in one piece and
  // mark the stretch of the parent wall they replace.
  for (const vol of vols) {
    if (!vol.parent) continue;
    const parentEdges = edgeCache.get(vol.parent)!;
    for (const e of edgeCache.get(vol)!) {
      let flushParent: Edge | null = null;
      let interval: [number, number] | null = null;
      for (const pe of parentEdges) {
        interval = flushOn(e, pe);
        if (interval) {
          flushParent = pe;
          break;
        }
      }
      // Only base-level parents can hand their wall to a flush child.
      const flush = Boolean(flushParent && !vol.parent.parent);
      const { style, baseY } = styleFor(e, vol, flush);
      const y0 = flush ? vol.parent.bottom : vol.bottom;
      emitWall(e.p, e.q, e.n, y0, vol.top, style, baseY, e.u0, e.u0 + e.len, e.runLen);
      emitCoping(e.p, e.q, e.n, vol.top, vol.coping.h, vol.coping.out);
      if (flush && flushParent && interval) {
        const list = covered.get(flushParent) ?? [];
        list.push(interval);
        covered.set(flushParent, list);
      }
    }
  }
  for (const vol of vols) {
    if (vol.parent) continue;
    for (const e of edgeCache.get(vol)!) {
      const { style, baseY } = styleFor(e, vol, true);
      // Uncovered pieces of this edge.
      const cov = (covered.get(e) ?? []).sort((x, y) => x[0] - y[0]);
      const pieces: Array<[number, number]> = [];
      let t = 0;
      for (const [c0, c1] of cov) {
        if (c0 > t + 1e-3) pieces.push([t, c0]);
        t = Math.max(t, c1);
      }
      if (t < 1 - 1e-3) pieces.push([t, 1]);
      for (const [t0, t1] of pieces) {
        const P = (tt: number): [number, number] => [e.p[0] + (e.q[0] - e.p[0]) * tt, e.p[1] + (e.q[1] - e.p[1]) * tt];
        const p = P(t0);
        const q = P(t1);
        emitWall(p, q, e.n, vol.bottom, vol.top, style, baseY, e.u0 + e.len * t0, e.u0 + e.len * t1, e.runLen);
        emitCoping(p, q, e.n, vol.top, vol.coping.h, vol.coping.out);
      }
    }
  }

  // ------------------------------------------------ Alumni Hall drum details
  const drumVol = vols.find((v) => v.name === 'drum')!;
  {
    // The curved edges in order, from the drum volume ring.
    const curve = edgeCache.get(drumVol)!.filter((e) => {
      const mA = (e.pAC[0] + e.qAC[0]) / 2;
      const mC = (e.pAC[1] + e.qAC[1]) / 2;
      return mA > 250.8 && mA < 276.5 && mC > 7.5;
    });
    if (curve.length >= 3) {
      const pts: Array<[number, number]> = [curve[0]!.p, ...curve.map((e) => e.q)];
      const segN = curve.map((e) => e.n);
      const ptN = pts.map((_, i) => {
        const a = segN[Math.max(0, i - 1)]!;
        const b = segN[Math.min(segN.length - 1, i)]!;
        const l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
        return [(a[0] + b[0]) / l, (a[1] + b[1]) / l] as [number, number];
      });
      const split = drumG + 4.6;
      const top = drumVol.top;
      const eaveH = 1.25;
      // Curved eave (deep fascia + soffit) and the white band over the base.
      const ring = (o: number, y0: number, y1: number, under: boolean) => {
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i]!;
          const b = pts[i + 1]!;
          const na = ptN[i]!;
          const nb = ptN[i + 1]!;
          const A = (o2: number, y: number): V3 => [a[0] + na[0] * o2, y, a[1] + na[1] * o2];
          const B = (o2: number, y: number): V3 => [b[0] + nb[0] * o2, y, b[1] + nb[1] * o2];
          const n = segN[i]!;
          trim.quad(A(o, y0), B(o, y0), B(o, y1), A(o, y1), [n[0], 0, n[1]]);
          trim.quad(A(-0.2, y1), B(-0.2, y1), B(o, y1), A(o, y1), [0, 1, 0]);
          if (under) trim.quad(A(0, y0), B(0, y0), B(o, y0), A(o, y0), [0, -1, 0]);
        }
      };
      ring(1.3, top - eaveH, top + 0.08, true);
      ring(0.28, split - 0.1, split + 0.45, true);

      // Pilasters and a diamond in each glass panel.
      const cum = [0];
      for (let i = 0; i + 1 < pts.length; i++) {
        cum.push(cum[i]! + Math.hypot(pts[i + 1]![0] - pts[i]![0], pts[i + 1]![1] - pts[i]![1]));
      }
      const total = cum[cum.length - 1]!;
      const at = (s: number) => {
        let i = 0;
        while (i + 2 < cum.length && cum[i + 1]! < s) i++;
        const t = (s - cum[i]!) / Math.max(1e-6, cum[i + 1]! - cum[i]!);
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const len = cum[i + 1]! - cum[i]!;
        return {
          p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as [number, number],
          t: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as [number, number],
          n: segN[i]!,
        };
      };
      const panels = 6;
      const yb = split + 0.45;
      const yt = top - eaveH;
      const pil: Array<ReturnType<typeof at>> = [];
      for (let k = 0; k <= panels; k++) {
        const s = Math.min(total - 0.3, Math.max(0.3, (total * k) / panels));
        const f = at(s);
        pil.push(f);
        frame.box(f.p[0] + f.n[0] * 0.17, f.p[1] + f.n[1] * 0.17, f.t, 0.6, 0.34, yb, yt);
      }
      for (let k = 0; k < panels; k++) {
        const A = pil[k]!.p;
        const B = pil[k + 1]!.p;
        const mid = at((total * (k + 0.5)) / panels);
        const cx = (A[0] + B[0]) / 2;
        const cz = (A[1] + B[1]) / 2;
        let nx = mid.n[0];
        let nz = mid.n[1];
        const sag = Math.max(0, (mid.p[0] - cx) * nx + (mid.p[1] - cz) * nz);
        const l = Math.hypot(nx, nz);
        nx /= l;
        nz /= l;
        const o = sag + 0.1;
        const Q = (s: number, y: number): V3 => [A[0] + (B[0] - A[0]) * s + nx * o, y, A[1] + (B[1] - A[1]) * s + nz * o];
        const nn: V3 = [nx, 0, nz];
        const yMid = (yb + 0.35 + yt - 0.35) / 2;
        const bar = (a: V3, b: V3, w: number) => {
          const d = norm(sub(b, a));
          const pp = norm(cross(nn, d));
          const h: V3 = [pp[0] * w * 0.5, pp[1] * w * 0.5, pp[2] * w * 0.5];
          frame.quad(
            [a[0] - h[0], a[1] - h[1], a[2] - h[2]],
            [b[0] - h[0], b[1] - h[1], b[2] - h[2]],
            [b[0] + h[0], b[1] + h[1], b[2] + h[2]],
            [a[0] + h[0], a[1] + h[1], a[2] + h[2]],
            nn,
          );
        };
        const bot = Q(0.5, yb + 0.35);
        const lft = Q(0.1, yMid);
        const tp = Q(0.5, yt - 0.35);
        const rgt = Q(0.9, yMid);
        bar(bot, rgt, 0.13);
        bar(rgt, tp, 0.13);
        bar(tp, lft, 0.13);
        bar(lft, bot, 0.13);
        bar(Q(0.04, yMid), Q(0.96, yMid), 0.1);
      }
    }
  }

  // ------------------------------------------------ glass stair cylinder
  {
    const [cx, cz] = toXZ(214.5, 3.0);
    const r = 3.2;
    const seg = 16;
    const g = sg(cx + VX * 5, cz + VZ * 5);
    const top = lawnC + 19.8;
    const ringPts: number[][] = [];
    for (let i = 0; i < seg; i++) {
      const th = (i / seg) * Math.PI * 2;
      ringPts.push([cx + Math.cos(th) * r, cz + Math.sin(th) * r]);
    }
    const sign = ringSignedAreaXZ(ringPts) >= 0 ? 1 : -1;
    for (const e of wallRuns(ringPts)) {
      const a = ringPts[e.index]!;
      const b = ringPts[(e.index + 1) % seg]!;
      const dx = (b[0]! - a[0]!) / e.len;
      const dz = (b[1]! - a[1]!) / e.len;
      emitWall([a[0]!, a[1]!], [b[0]!, b[1]!], [sign * dz, -sign * dx], g - 0.4, top, 'tower', g, e.u0, e.u0 + e.len, e.runLen);
    }
    // Round cap: a light drum slightly wider than the glass.
    const capR = 3.75;
    const capSeg = 20;
    for (let i = 0; i < capSeg; i++) {
      const t0 = (i / capSeg) * Math.PI * 2;
      const t1 = ((i + 1) / capSeg) * Math.PI * 2;
      const a: V3 = [cx + Math.cos(t0) * capR, 0, cz + Math.sin(t0) * capR];
      const b: V3 = [cx + Math.cos(t1) * capR, 0, cz + Math.sin(t1) * capR];
      const tm = (t0 + t1) / 2;
      const n: V3 = [Math.cos(tm), 0, Math.sin(tm)];
      trim.quad([a[0], top - 0.1, a[2]], [b[0], top - 0.1, b[2]], [b[0], top + 0.9, b[2]], [a[0], top + 0.9, a[2]], n);
      trim.tri([cx, top + 0.9, cz], [a[0], top + 0.9, a[2]], [b[0], top + 0.9, b[2]], [0, 1, 0]);
      trim.tri([cx, top - 0.1, cz], [a[0], top - 0.1, a[2]], [b[0], top - 0.1, b[2]], [0, -1, 0]);
    }
    // Entrance canopy at the foot of the tower.
    const [ex, ez] = toXZ(214.5, 6.2);
    frame.box(ex, ez, [UX, UZ], 7.5, 2.6, g + 3.5, g + 3.75);
  }

  // Porch solids, as world XZ rings (a0..a1 along the front, c0..c1 across).
  const extraCollision: number[][][] = [];
  const solidAC = (a0: number, a1: number, c0: number, c1: number) =>
    extraCollision.push([toXZ(a0, c0), toXZ(a1, c0), toXZ(a1, c1), toXZ(a0, c1)]);

  // ------------------------------------------------ Pollock Road portico
  {
    const y0 = poll;
    const cF = -66.6;
    const cB = -55.35;
    const brickSpec = SPECS.brickBlank;
    const pierTop = y0 + 7.4;
    for (const [a0, a1] of [[208.6, 209.9], [210.7, 212.0], [215.6, 216.9], [217.7, 219.0]] as const) {
      const [px, pz] = toXZ((a0 + a1) / 2, cF + 0.65);
      brick.box(px, pz, [UX, UZ], a1 - a0, 1.3, y0 - 0.5, pierTop, brickSpec);
      trim.boxAC(a0 - 0.08, a1 + 0.08, cF - 0.08, cF + 1.38, y0 - 0.5, y0 + 0.55);
      solidAC(a0 - 0.08, a1 + 0.08, cF - 0.08, cF + 1.38);
      trim.boxAC(a0 - 0.1, a1 + 0.1, cF - 0.1, cF + 1.4, pierTop, pierTop + 0.3);
      // Rear piers against the entrance wall.
      const [rx, rz] = toXZ((a0 + a1) / 2, cB - 0.5);
      if (a0 < 210 || a0 > 217) {
        brick.box(rx, rz, [UX, UZ], a1 - a0, 1.0, y0 - 0.5, pierTop, brickSpec);
        solidAC(a0, a1, cB - 1.0, cB);
      }
    }
    // Stone band (the "HUB-Robeson Center" sign beam) and side beams.
    trim.boxAC(208.4, 219.2, cF - 0.05, cF + 0.75, y0 + 4.3, y0 + 5.1);
    trim.boxAC(208.4, 209.0, cF, cB, y0 + 4.3, y0 + 5.1);
    trim.boxAC(218.6, 219.2, cF, cB, y0 + 4.3, y0 + 5.1);
    metal.boxAC(211.6, 216.0, cF - 0.1, cF, y0 + 4.5, y0 + 4.9);
    // Slender steel columns between the pier pairs.
    for (const a of [213.3, 214.3]) {
      const [x, z] = toXZ(a, cF + 0.6);
      frame.box(x, z, [UX, UZ], 0.3, 0.3, y0, pierTop + 0.3, false);
      solidAC(a - 0.15, a + 0.15, cF + 0.45, cF + 0.75);
    }
    // Barrel vault: axis front-to-back, arch across the front.
    const aL = 207.9;
    const aR = 219.7;
    const spring = pierTop + 0.3;
    const rise = 1.35;
    const segs = 10;
    const Y = (t: number) => spring + rise * Math.sin(Math.PI * t);
    const At = (t: number) => aL + (aR - aL) * t;
    const front = cF - 0.9;
    const back = cB;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const p0 = toXZ(At(t0), front);
      const p1 = toXZ(At(t1), front);
      const q0 = toXZ(At(t0), back);
      const q1 = toXZ(At(t1), back);
      const y0s = Y(t0);
      const y1s = Y(t1);
      const da = At(t1) - At(t0);
      const dy = y1s - y0s;
      const l = Math.hypot(da, dy);
      // Normal in (a, y): (-dy, da) rotated into world.
      const nA = -dy / l;
      const nY = da / l;
      const n: V3 = [UX * nA, nY, UZ * nA];
      metal.quad([p0[0], y0s + 0.25, p0[1]], [p1[0], y1s + 0.25, p1[1]], [q1[0], y1s + 0.25, q1[1]], [q0[0], y0s + 0.25, q0[1]], n);
      trim.quad([p0[0], y0s, p0[1]], [p1[0], y1s, p1[1]], [q1[0], y1s, q1[1]], [q0[0], y0s, q0[1]], [-n[0], -n[1], -n[2]]);
      // Light arched fascia across the front.
      const fn: V3 = [-VX, 0, -VZ];
      trim.quad([p0[0], y0s - 0.45, p0[1]], [p1[0], y1s - 0.45, p1[1]], [p1[0], y1s + 0.3, p1[1]], [p0[0], y0s + 0.3, p0[1]], fn);
    }
    // Glazed tympanum under the vault, behind the stone band.
    {
      const cG = cF + 0.7;
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs;
        const t1 = (i + 1) / segs;
        const p0 = toXZ(At(t0), cG);
        const p1 = toXZ(At(t1), cG);
        const yb = y0 + 5.1;
        glassSink.quad([p0[0], yb, p0[1]], [p1[0], yb, p1[1]], [p1[0], Y(t1) - 0.05, p1[1]], [p0[0], Y(t0) - 0.05, p0[1]], [-VX, 0, -VZ]);
      }
    }
    // Side fascias closing the vault ends.
    for (const [t, sgn] of [[0, -1], [1, 1]] as const) {
      const p = toXZ(At(t), front);
      const q = toXZ(At(t), back);
      const y = Y(t);
      trim.quad([p[0], y - 0.45, p[1]], [q[0], y - 0.45, q[1]], [q[0], y + 0.3, q[1]], [p[0], y + 0.3, p[1]], [UX * sgn, 0, UZ * sgn]);
    }
  }

  // ------------------------------------------------ south-west entrance canopy
  {
    const g = sgAC(178, -7);
    frame.boxAC(179.4, 182.9, -10.9, -3.6, g + 3.6, g + 3.85);
  }

  // ------------------------------------------------ roofs
  const greenMat = new THREE.MeshStandardMaterial({ color: 0x6f8f4c, roughness: 0.95, metalness: 0 });
  greenMat.name = 'HubGreenRoof';
  const facadeMats = createFacadeMaterials();
  const chunkKey = primaryChunkKeyForRing(outer);
  const pieces: ChunkMergePiece[] = [];
  const add = (geometry: THREE.BufferGeometry | null, material: THREE.Material, castShadow = true) => {
    if (geometry) pieces.push({ geometry, material, castShadow, receiveShadow: true, chunkKey });
  };
  for (const vol of vols) {
    const lid = buildFootprintLid({ outer: ringXZ(vol.ring), holes: [] }, vol.top + 0.02, 'up');
    const mat = vol.lid === 'glass' ? materials.glass : vol.lid === 'green' ? greenMat : materials.roofs.flat;
    add(lid, mat);
  }
  // Rooftop plant screens on the centre block (read at distance as the
  // light boxes behind the parapet).
  trim.boxAC(228, 240, -30, -18, l3.top + 3.8, l3.top + 6.0);
  trim.boxAC(186, 194, -30, -22, podiumTop + 3.7, podiumTop + 5.2);

  add(brick.geometry(), facadeMats.get('brick'));
  add(smooth.geometry(), facadeMats.get('smooth'));
  add(trim.geometry(), materials.trim);
  add(frame.geometry(), materials.frame);
  add(metal.geometry(), materials.roofs.metal);
  add(glassSink.geometry(), materials.glass, false);

  const merged = mergePiecesByChunkMaterial(pieces, 'Hub');
  for (const mesh of merged.meshes) group.add(mesh);

  group.userData.disposeExtras = () => {
    merged.dispose();
    facadeMats.dispose();
    greenMat.dispose();
  };

  return { group, windowSpecs: [], triangleEstimate: merged.triangleEstimate, extraCollision };
}
