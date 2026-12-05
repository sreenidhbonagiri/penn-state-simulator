import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import {
  buildFacadeWalls,
  buildFootprintLid,
  createFacadeMaterials,
} from '../architecture/FacadeGeometry';
import { FACADE_ARCHETYPES, type FacadeArchetype } from '../architecture/PennStateFacades';
import {
  mergePiecesByChunkMaterial,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

/**
 * Westgate Building (formerly the IST Building; Rafael Viñoly, 2004), w431220608.
 *
 * Read from ground photos (Wikimedia Commons category "Information Sciences and
 * Technology Building", Viñoly's project photo):
 *  - floors 1–2: an orthogonal base, glass curtain between brick, set back under
 *  - floor 3: a serpentine ribbon of pale silver metal panels with one long
 *    glass band, cantilevered past the base over a deep dark-grey soffit;
 *  - tall red-brown brick "box columns" that rise through and above the ribbon;
 *  - over North Atherton Street the base stops: a pale slab carries a glazed
 *    second-floor walkway with a dark recess above it, under the continuous
 *    ribbon, ~5.5 m clear over the road, on brick piers at both kerbs.
 *
 * Heights come from the photos (OSM says 3 levels / 10.2 m; the photos show a
 * ~15 m ribbon top with towers ~4–5 m above it).
 */

// Section heights above the pad (metres).
const BASE_TOP = 9.4;
const RIBBON_TOP = 15.2;
const PARAPET = 0.45;
const SLAB_BOTTOM = 3.4;
const SLAB_TOP = 4.2;
const WALK_TOP = 8.5;
/** Ribbon cantilever past the base face. */
const CANTILEVER = 3.0;
/** Half-width of the opening for North Atherton Street (12 m road + verges). */
const ROAD_HALF = 12.5;
/** Glazed walkway width across the road. */
const WALK_WIDTH = 21;

// North Atherton Street centreline where it passes under (OSM w487455617).
const ROAD_A: [number, number] = [-467.4, 316.2];
const ROAD_B: [number, number] = [-486.0, 287.3];

// Penn State campus grid here is turned ~43° (the base blocks follow it).
const GRID_U: [number, number] = [Math.cos((137 * Math.PI) / 180), Math.sin((137 * Math.PI) / 180)];
const GRID_V: [number, number] = [GRID_U[1], -GRID_U[0]];

/** OSM ring indices that outline the ribbon (tower notches dropped). */
const RIBBON_INDICES = [
  0, 1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 24, 25, 30, 31, 36, 37, 38,
  39, 40, 41, 42, 43, 44, 45, 46, 47, 51, 52, 53, 58,
];

/** Brick box columns: OSM notches (vertex groups) and their height above the pad. */
const TOWER_GROUPS: Array<{ idx: number[]; top: number }> = [
  { idx: [2, 3, 4, 5], top: 19.8 }, // north face, east block
  { idx: [26, 27, 28, 29], top: 18.8 }, // west end
  { idx: [32, 33, 34, 35], top: 19.4 }, // south-west
  { idx: [54, 55, 56, 57], top: 18.2 }, // east end (toward campus)
  { idx: [47, 48, 49, 50], top: 19.6 }, // south face, east of the road
  { idx: [17, 18, 19, 20], top: 19.2 }, // north wing, west of the road
];


const RIBBON_SILL = 1.45;
const RIBBON_GLASS = 2.55;
/** Dark, slightly blue-green tinted glass (never black, never sky-blue). */
const RIBBON_GLASS_COLOR = 0x26323a;
/** Outward normal z below this = a north-facing base run (glass curtain). */
const NORTH_NZ = -0.45;
const CURTAIN_FRAME = 0x3e464c;
/** Two-storey curtain wall: tall lights, thin mullions, a low brick-coloured knee. */
const CURTAIN_ARCH: FacadeArchetype = {
  ...FACADE_ARCHETYPES.modern_glass,
  floorH: BASE_TOP / 2,
  groundH: BASE_TOP / 2,
  sill: 0.35,
  winH: BASE_TOP / 2 - 0.9,
  bay: 1.6,
  winW: 1.52,
};

const BRICK = 0x7e4234;
const PANEL = 0xb6bcc1;
const WALK_FRAME = 0xb8bec2;

type P2 = [number, number];

export function createWestgateLandmark(ctx: LandmarkContext): LandmarkResult {
  const { building, groundY, foundation, materials } = ctx;
  const group = new THREE.Group();
  group.name = 'LandmarkWestgate';

  const osm = building.footprint.outer.map((p) => [p[0]!, p[1]!] as P2);
  const chunk = primaryChunkKeyForRing(building.footprint.outer);
  const facade = createFacadeMaterials();
  const smooth = facade.get('smooth');
  const brick = facade.get('brick');
  const pieces: ChunkMergePiece[] = [];
  const push = (
    geometry: THREE.BufferGeometry | null,
    material: THREE.Material,
    castShadow = true,
  ) => {
    if (!geometry) return;
    pieces.push({ geometry, material, castShadow, receiveShadow: true, chunkKey: chunk });
  };

  const y0 = groundY;
  const bottomY = groundY - foundation;

  // Road frame: s = signed distance across the road (east side positive).
  const rdx = ROAD_B[0] - ROAD_A[0];
  const rdz = ROAD_B[1] - ROAD_A[1];
  const rLen = Math.hypot(rdx, rdz);
  const road: P2 = [rdx / rLen, rdz / rLen];
  const across: P2 = [-road[1], road[0]];
  const sOf = (p: P2) => (p[0] - ROAD_A[0]) * across[0] + (p[1] - ROAD_A[1]) * across[1];

  // ---- Floors 1–2: the OSM outline, cut where Atherton passes under. ----
  const baseEast = clipHalfPlane(osm, (p) => sOf(p) - ROAD_HALF);
  const baseWest = clipHalfPlane(osm, (p) => -sOf(p) - ROAD_HALF);
  // North-facing runs are a two-storey glass curtain (photos); the rest brick.
  for (const ring of [baseEast, baseWest]) {
    if (ring.length < 3) continue;
    const poly: RingPolygon = { outer: ring, holes: [] };
    const common = { bottomY, baseY: y0, topY: y0 + BASE_TOP, levels: null, seed: 0.37 };
    push(
      keepByNormal(
        buildFacadeWalls(poly, { ...common, archetype: CURTAIN_ARCH, wallColor: new THREE.Color(CURTAIN_FRAME) }),
        (nz) => nz < NORTH_NZ,
      ),
      smooth,
    );
    push(
      keepByNormal(
        buildFacadeWalls(poly, {
          ...common,
          archetype: FACADE_ARCHETYPES.modern_glass,
          levels: 2,
          wallColor: new THREE.Color(BRICK),
        }),
        (nz) => nz >= NORTH_NZ,
      ),
      brick,
    );
  }

  // Brick piers at both kerbs, covering the cut faces of the base.
  const towerRings: number[][][] = [];
  for (const side of [1, -1]) {
    const hits = lineHits(osm, (p) => side * sOf(p) - ROAD_HALF);
    if (hits.length < 2) continue;
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const h of hits) {
      const t = (h[0] - ROAD_A[0]) * road[0] + (h[1] - ROAD_A[1]) * road[1];
      tMin = Math.min(tMin, t);
      tMax = Math.max(tMax, t);
    }
    const sMid = side * (ROAD_HALF + 0.55);
    const ring = parallelogram(
      [ROAD_A[0] + across[0] * sMid, ROAD_A[1] + across[1] * sMid],
      road,
      across,
      tMin + 1.2,
      tMax - 1.2,
      1.3,
    );
    towerRings.push(ring);
    push(brickWalls(ring, bottomY, y0, y0 + BASE_TOP), brick);
  }

  // ---- Floor 3: the cantilevered metal-and-glass ribbon. ----
  const ribbonCore = RIBBON_INDICES.map((i) => osm[i]!).filter(Boolean);
  const ribbon = offsetRing(ribbonCore, CANTILEVER);
  const ribbonPoly: RingPolygon = { outer: ribbon, holes: [] };
  const sillY = y0 + BASE_TOP + RIBBON_SILL;
  const headY = sillY + RIBBON_GLASS;
  const panel = (yA: number, yB: number) =>
    buildFacadeWalls(ribbonPoly, {
      bottomY: yA,
      baseY: yA - 2,
      topY: yB,
      archetype: FACADE_ARCHETYPES.blank,
      levels: null,
      seed: 0.61,
      wallColor: new THREE.Color(PANEL),
    });
  push(panel(y0 + BASE_TOP, sillY), smooth);
  push(panel(headY, y0 + RIBBON_TOP), smooth);
  // The glass band: one dark strip set 0.25 m back, with sill and head reveals.
  const glassRing = offsetRing(ribbonCore, CANTILEVER - 0.25);
  push(
    buildFacadeWalls(
      { outer: glassRing, holes: [] },
      {
        bottomY: sillY - 0.02,
        baseY: sillY - 2,
        topY: headY + 0.4,
        archetype: FACADE_ARCHETYPES.blank,
        levels: null,
        seed: 0.2,
        wallColor: new THREE.Color(RIBBON_GLASS_COLOR),
      },
    ),
    smooth,
  );
  push(ringBand(glassRing, ribbon, sillY, 'up'), materials.frame, false);
  push(ringBand(glassRing, ribbon, headY, 'down'), materials.roofs.slate, false);
  // Deep soffit under the cantilever (and over the road).
  push(buildFootprintLid(ribbonPoly, y0 + BASE_TOP, 'down'), materials.roofs.slate, false);
  // Roof deck, then a pale coping a hand's width proud of the panels.
  push(buildFootprintLid(ribbonPoly, y0 + RIBBON_TOP + PARAPET - 0.35, 'up'), materials.roofs.flat);
  const coping = offsetRing(ribbonCore, CANTILEVER + 0.12);
  push(plainWalls(coping, y0 + RIBBON_TOP, y0 + RIBBON_TOP + PARAPET, true), materials.frame);
  push(plainWalls(ribbon, y0 + RIBBON_TOP - 0.02, y0 + RIBBON_TOP + PARAPET, false), materials.frame, false);
  push(ringBand(ribbon, coping, y0 + RIBBON_TOP + PARAPET, 'up'), materials.frame, false);
  // Panel joint fin at the glass sill: a crisp shadow line along the ribbon.
  const fin = offsetRing(ribbonCore, CANTILEVER + 0.18);
  push(plainWalls(fin, sillY - 0.2, sillY, true), materials.frame);
  push(ringBand(ribbon, fin, sillY, 'up'), materials.frame, false);
  push(ringBand(ribbon, fin, sillY - 0.2, 'down'), materials.frame, false);

  // ---- The bridge over North Atherton Street. ----
  const roadHits = lineHits(osm, (p) => sOf(p));
  if (roadHits.length >= 2) {
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const h of roadHits) {
      const t = (h[0] - ROAD_A[0]) * road[0] + (h[1] - ROAD_A[1]) * road[1];
      tMin = Math.min(tMin, t);
      tMax = Math.max(tMax, t);
    }
    const tMid = (tMin + tMax) * 0.5;
    const centre: P2 = [ROAD_A[0] + road[0] * tMid, ROAD_A[1] + road[1] * tMid];
    // Long axis of the bridge runs across the road.
    const span = ROAD_HALF + 1.0;
    const walk = parallelogram(centre, across, road, -span, span, WALK_WIDTH * 0.5);
    const walkPoly: RingPolygon = { outer: walk, holes: [] };
    push(
      buildFacadeWalls(walkPoly, {
        bottomY: y0 + SLAB_TOP,
        baseY: y0 + SLAB_TOP,
        topY: y0 + WALK_TOP,
        archetype: FACADE_ARCHETYPES.modern_glass,
        levels: 1,
        seed: 0.12,
        wallColor: new THREE.Color(WALK_FRAME),
      }),
      smooth,
    );
    push(buildFootprintLid(walkPoly, y0 + WALK_TOP, 'up'), materials.roofs.metal, false);
    // Pale concrete deck slab, a little wider than the glass.
    const slab = parallelogram(centre, across, road, -span, span, WALK_WIDTH * 0.5 + 0.9);
    const slabPoly: RingPolygon = { outer: slab, holes: [] };
    push(plainWalls(slab, y0 + SLAB_BOTTOM, y0 + SLAB_TOP, true), materials.trim);
    push(buildFootprintLid(slabPoly, y0 + SLAB_TOP, 'up'), materials.trim);
    push(buildFootprintLid(slabPoly, y0 + SLAB_BOTTOM, 'down'), materials.trim, false);
    // Dark recess between walkway roof and ribbon soffit.
    const recess = parallelogram(centre, across, road, -span, span, WALK_WIDTH * 0.5 - 1.4);
    push(plainWalls(recess, y0 + WALK_TOP, y0 + BASE_TOP + 0.05, true), materials.roofs.slate, false);
  }

  // ---- Brick box columns through and above the ribbon. ----
  for (const t of TOWER_GROUPS) {
    const ring = towerRing(osm, t.idx);
    if (!ring) continue;
    towerRings.push(ring);
    push(brickWalls(ring, bottomY, y0, y0 + t.top), brick);
    push(buildFootprintLid({ outer: ring, holes: [] }, y0 + t.top, 'up'), materials.roofs.flat);
  }
  // Inferred (photos, no OSM notch): two box columns on the curved north face.
  for (const [i, top] of [
    [10, 19.4],
    [13, 19.0],
  ] as const) {
    const a = osm[i]!;
    const b = osm[(i + 1) % osm.length]!;
    const ring = faceTower(osm, a, b, 6.2, 4.6, CANTILEVER + 0.9);
    towerRings.push(ring);
    push(brickWalls(ring, bottomY, y0, y0 + top), brick);
    push(buildFootprintLid({ outer: ring, holes: [] }, y0 + top, 'up'), materials.roofs.flat);
  }

  const merged = mergePiecesByChunkMaterial(pieces, 'LandmarkWestgate', { groupByShadow: true });
  for (const mesh of merged.meshes) group.add(mesh);

  group.userData.disposeExtras = () => {
    merged.dispose();
    facade.dispose();
  };

  // Walk-under: solid only where the base stands, plus piers and towers.
  const extraCollision: number[][][] = [];
  if (baseEast.length >= 3) extraCollision.push(baseEast);
  if (baseWest.length >= 3) extraCollision.push(baseWest);
  for (const r of towerRings) extraCollision.push(r);

  return {
    group,
    windowSpecs: [],
    triangleEstimate: merged.triangleEstimate,
    extraCollision,
    replaceOutlineCollision: true,
  };
}

// ---------------------------------------------------------------------------
// Geometry helpers (local to this landmark).

function outwardSign(ring: readonly P2[]): number {
  return ringSignedAreaXZ(ring as unknown as number[][]) >= 0 ? 1 : -1;
}

/** Miter offset of a simple ring (positive = outward), miter clamped. */
function offsetRing(ring: readonly P2[], dist: number): P2[] {
  const n = ring.length;
  const sign = outwardSign(ring);
  const normals = ring.map((a, i) => {
    const b = ring[(i + 1) % n]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    return [(sign * dz) / len, (sign * -dx) / len] as P2;
  });
  return ring.map((p, i) => {
    const n0 = normals[(i + n - 1) % n]!;
    const n1 = normals[i]!;
    let mx = n0[0] + n1[0];
    let mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-4) return [p[0] + n1[0] * dist, p[1] + n1[1] * dist] as P2;
    mx /= ml;
    mz /= ml;
    const cos = mx * n1[0] + mz * n1[1];
    const k = Math.min(2.5, 1 / Math.max(0.4, cos));
    return [p[0] + mx * dist * k, p[1] + mz * dist * k] as P2;
  });
}

/** Sutherland–Hodgman: keep the part of a ring where f(p) >= 0. */
function clipHalfPlane(ring: readonly P2[], f: (p: P2) => number): P2[] {
  const out: P2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) out.push(a);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Points where a ring crosses the zero line of f. */
function lineHits(ring: readonly P2[], f: (p: P2) => number): P2[] {
  const hits: P2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return hits;
}

/** Ring with sides along `u` (t0..t1 from c) and `v` (±halfV). */
function parallelogram(c: P2, u: P2, v: P2, t0: number, t1: number, halfV: number): P2[] {
  const at = (t: number, w: number): P2 => [c[0] + u[0] * t + v[0] * w, c[1] + u[1] * t + v[1] * w];
  return [at(t0, -halfV), at(t1, -halfV), at(t1, halfV), at(t0, halfV)];
}

function pointInRing(p: P2, ring: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

/** Grid-aligned box around an OSM notch, pushed 4 m into the building. */
function towerRing(osm: readonly P2[], idx: number[]): P2[] | null {
  const pts = idx.map((i) => osm[i]).filter((p): p is P2 => Boolean(p));
  if (pts.length < 2) return null;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of pts) {
    const u = p[0] * GRID_U[0] + p[1] * GRID_U[1];
    const v = p[0] * GRID_V[0] + p[1] * GRID_V[1];
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const cu = (u0 + u1) * 0.5;
  const cv = (v0 + v1) * 0.5;
  const toXZ = (u: number, v: number): P2 => [
    GRID_U[0] * u + GRID_V[0] * v,
    GRID_U[1] * u + GRID_V[1] * v,
  ];
  // Grow toward the interior so the column pierces the ribbon.
  const probes: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const [du, dv] of probes) {
    const hu = (u1 - u0) * 0.5 + 5;
    const hv = (v1 - v0) * 0.5 + 5;
    const inP = toXZ(cu + du * hu, cv + dv * hv);
    const outP = toXZ(cu - du * hu, cv - dv * hv);
    if (pointInRing(inP, osm) && !pointInRing(outP, osm)) {
      if (du > 0) u1 += 4;
      if (du < 0) u0 -= 4;
      if (dv > 0) v1 += 4;
      if (dv < 0) v0 -= 4;
      break;
    }
  }
  // Keep the brick proud of the ribbon on the outside faces.
  u0 -= 0.3;
  u1 += 0.3;
  v0 -= 0.3;
  v1 += 0.3;
  return [toXZ(u0, v0), toXZ(u1, v0), toXZ(u1, v1), toXZ(u0, v1)];
}

/** A box column centred on an OSM edge, standing `proud` outside it. */
function faceTower(osm: readonly P2[], a: P2, b: P2, width: number, depth: number, proud: number): P2[] {
  const sign = outwardSign(osm);
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1;
  const t: P2 = [dx / len, dz / len];
  const n: P2 = [sign * t[1], -sign * t[0]];
  const m: P2 = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  const at = (s: number, w: number): P2 => [m[0] + t[0] * s + n[0] * w, m[1] + t[1] * s + n[1] * w];
  const h = width * 0.5;
  return [at(-h, proud - depth), at(h, proud - depth), at(h, proud), at(-h, proud)];
}

function brickWalls(ring: P2[], bottomY: number, baseY: number, topY: number): THREE.BufferGeometry | null {
  return buildFacadeWalls(
    { outer: ring, holes: [] },
    {
      bottomY,
      baseY,
      topY,
      archetype: FACADE_ARCHETYPES.blank,
      levels: null,
      seed: 0.5,
      wallColor: new THREE.Color(BRICK),
    },
  );
}

/** Plain vertical quads around a ring (position + normal only). */
function plainWalls(ring: readonly P2[], y0: number, y1: number, outward: boolean): THREE.BufferGeometry {
  const n = ring.length;
  const sign = outwardSign(ring) * (outward ? 1 : -1);
  const pos: number[] = [];
  const nor: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const nx = (sign * dz) / len;
    const nz = (sign * -dx) / len;
    const quad: Array<[number, number, number]> = [
      [a[0], y0, a[1]],
      [b[0], y0, b[1]],
      [b[0], y1, b[1]],
      [a[0], y1, a[1]],
    ];
    // (a0,b0,a1) faces (-dz, dx); flip when that is not the wanted side.
    const flip = nx * -dz + nz * dx < 0;
    const order = flip ? [0, 3, 1, 1, 3, 2] : [0, 1, 3, 1, 2, 3];
    for (const k of order) {
      const c = quad[k]!;
      pos.push(c[0], c[1], c[2]);
      nor.push(nx, 0, nz);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

/** Horizontal strip between two rings with matching vertex order. */
function ringBand(inner: readonly P2[], outer: readonly P2[], y: number, facing: 'up' | 'down'): THREE.BufferGeometry {
  const n = Math.min(inner.length, outer.length);
  const pos: number[] = [];
  const nor: number[] = [];
  const ny = facing === 'up' ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const quad = [inner[i]!, inner[j]!, outer[j]!, outer[i]!];
    for (const tri of [
      [0, 1, 2],
      [0, 2, 3],
    ]) {
      const p0 = quad[tri[0]!]!;
      const p1 = quad[tri[1]!]!;
      const p2 = quad[tri[2]!]!;
      // Cross product y of (p1-p0)x(p2-p0) in XZ decides winding.
      const cy = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
      const ordered = cy * ny >= 0 ? [p0, p1, p2] : [p0, p2, p1];
      for (const p of ordered) {
        pos.push(p[0], y, p[1]);
        nor.push(0, ny, 0);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

/** Keep only the wall triangles whose outward normal z passes `test`. */
function keepByNormal(
  geo: THREE.BufferGeometry | null,
  test: (nz: number) => boolean,
): THREE.BufferGeometry | null {
  if (!geo) return null;
  const nor = geo.getAttribute('normal');
  const keep: number[] = [];
  for (let t = 0; t < nor.count; t += 3) if (test(nor.getZ(t))) keep.push(t);
  if (keep.length === 0) {
    geo.dispose();
    return null;
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) {
    const src = geo.getAttribute(name) as THREE.BufferAttribute;
    const size = src.itemSize;
    const arr = new Float32Array(keep.length * 3 * size);
    keep.forEach((t, k) => {
      arr.set((src.array as Float32Array).subarray(t * size, (t + 3) * size), k * 3 * size);
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  geo.dispose();
  return out;
}
