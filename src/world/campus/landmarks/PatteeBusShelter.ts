import * as THREE from 'three';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';
import { Batch } from './meshBatch';

/**
 * The CATA stop on Curtin Road outside Pattee Library: a long, low,
 * open-sided canopy over the brick boarding area along the bus bay.
 *
 * OSM maps it (w1106942135) only as `amenity=shelter` + `building=yes`, with
 * no height, so it took the 10 m building default and stood as a tall gray
 * block over the curb. The roof outline here is Penn State OPP's building
 * 0909030, "Bus Shelter Pattee Library (Curtin Road)": 28.35 m by 3.0 m,
 * parallel to the curb, its street edge about 0.6 m back from the bus-bay
 * curb, and free-standing about 5 m in front of the library's planting beds
 * and wall. The look follows the stop photos: a broad flat roof with a
 * green-gray fascia and a light underside, on red brick columns, about
 * level with the top of a bus windscreen.
 *
 * Only the columns are solid. The roof is an overhead collider (it caps the
 * camera, never a walker), so players walk under it and along the curb.
 *
 * Its twin across Curtin Road (OSM w1106942136, OPP 0909029, "Bus Shelter
 * Fisher Plaza (Curtin Road)") is the same stop for the other direction:
 * 28.5 m by 2.9 m, on the north side of the road, its back to the lawn.
 * OSM had no height for it either; it is drawn the same way.
 */

/** OPP 0909030 in world XZ: street-side edge first (west end, east end), then the library side. */
export const PATTEE_SHELTER_ROOF: ReadonlyArray<[number, number]> = [
  [-338.42, -147.17],
  [-317.61, -166.41],
  [-315.58, -164.22],
  [-336.39, -144.98],
];

/** OPP 0909029 (Fisher Plaza, north side of Curtin Road), in the same order: street edge, then the back. */
export const FISHER_SHELTER_ROOF: ReadonlyArray<[number, number]> = [
  [-410.34, -102.05],
  [-389.46, -121.42],
  [-391.45, -123.56],
  [-412.33, -104.19],
];

/** Clear height under the roof, above the boarding area. */
export const SHELTER_CLEAR = 2.9;
const FASCIA = 0.42;
const COLUMN = 0.55;
/** Columns stand this far in from the roof's long edges and its ends. */
const COLUMN_INSET_EDGE = 0.55;
const COLUMN_INSET_END = 1.1;
const COLUMNS_PER_ROW = 5;

const FASCIA_COLOR = 0x6c7a70;
const ROOF_TOP_COLOR = 0x7d877f;
const SOFFIT_COLOR = 0xe2e0d8;
const BRICK_COLOR = 0x8c3a2a;
const CAP_COLOR = 0xbdb6a8;

export interface ShelterLayout {
  /** Unit vector along the curb (west end to east end). */
  u: [number, number];
  /** Unit vector from the street edge toward the library. */
  n: [number, number];
  length: number;
  depth: number;
  /** Column centres in world XZ (street row, then library row). */
  columns: Array<[number, number]>;
}

export function shelterLayout(roof: ReadonlyArray<readonly [number, number]> = PATTEE_SHELTER_ROOF): ShelterLayout {
  const [a, b, , d] = roof as [[number, number], [number, number], [number, number], [number, number]];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const u: [number, number] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const depth = Math.hypot(d[0] - a[0], d[1] - a[1]);
  const n: [number, number] = [(d[0] - a[0]) / depth, (d[1] - a[1]) / depth];
  const columns: Array<[number, number]> = [];
  const span = length - 2 * COLUMN_INSET_END;
  for (const off of [COLUMN_INSET_EDGE, depth - COLUMN_INSET_EDGE]) {
    for (let k = 0; k < COLUMNS_PER_ROW; k++) {
      const s = COLUMN_INSET_END + (span * k) / (COLUMNS_PER_ROW - 1);
      columns.push([a[0] + u[0] * s + n[0] * off, a[1] + u[1] * s + n[1] * off]);
    }
  }
  return { u, n, length, depth, columns };
}

/** Square ring around a column centre, aligned with the shelter. */
function columnRing(c: [number, number], L: ShelterLayout, size = COLUMN): number[][] {
  const h = size / 2;
  const p = (su: number, sn: number) => [c[0] + (L.u[0] * su + L.n[0] * sn) * h, c[1] + (L.u[1] * su + L.n[1] * sn) * h];
  return [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)];
}

export function createPatteeBusShelter(ctx: LandmarkContext): LandmarkResult {
  return createCurtinShelter(ctx, PATTEE_SHELTER_ROOF, 'LandmarkPatteeBusShelter');
}

export function createFisherBusShelter(ctx: LandmarkContext): LandmarkResult {
  return createCurtinShelter(ctx, FISHER_SHELTER_ROOF, 'LandmarkFisherBusShelter');
}

function createCurtinShelter(ctx: LandmarkContext, outline: ReadonlyArray<[number, number]>, name: string): LandmarkResult {
  const L = shelterLayout(outline);
  const roof = outline.map((p) => [p[0], p[1]]);
  // The boarding area falls along the curb; keep the roof level and give the
  // full clear height over its highest point.
  let groundTop = -Infinity;
  let groundLow = Infinity;
  for (const [x, z] of [...roof, ...L.columns]) {
    const g = ctx.sampleGround(x!, z!);
    groundTop = Math.max(groundTop, g);
    groundLow = Math.min(groundLow, g);
  }
  const soffit = groundTop + SHELTER_CLEAR;
  const roofTop = soffit + FASCIA;

  const top = new Batch();
  const soffitB = new Batch();
  const fascia = new Batch();
  const brick = new Batch();
  const caps = new Batch();

  const cx = roof.reduce((s, p) => s + p[0]!, 0) / 4;
  const cz = roof.reduce((s, p) => s + p[1]!, 0) / 4;
  // Roof slab: flat top, light soffit, fascia band all round.
  top.box(cx, cz, roofTop - 0.02, roofTop, L.u[0], L.u[1], L.length - 0.04, L.depth - 0.04);
  soffitB.quad(
    [roof[0]![0]!, soffit, roof[0]![1]!],
    [roof[3]![0]!, soffit, roof[3]![1]!],
    [roof[2]![0]!, soffit, roof[2]![1]!],
    [roof[1]![0]!, soffit, roof[1]![1]!],
    [0, -1, 0],
  );
  fascia.walls(roof, soffit, roofTop);

  for (const c of L.columns) {
    const base = ctx.sampleGround(c[0], c[1]) - 0.3;
    brick.box(c[0], c[1], base, soffit - 0.12, L.u[0], L.u[1], COLUMN, COLUMN);
    caps.box(c[0], c[1], soffit - 0.12, soffit, L.u[0], L.u[1], COLUMN + 0.08, COLUMN + 0.08);
  }

  const group = new THREE.Group();
  group.name = name;
  const own: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  let triangleEstimate = 0;
  const mat = (m: THREE.Material) => {
    own.push(m);
    return m;
  };
  const brickMat = ctx.materials.walls.historic_brick.clone();
  brickMat.color.setHex(BRICK_COLOR);
  brickMat.name = 'PatteeShelterBrick';
  const add = (b: Batch, m: THREE.Material, name: string, cast = true) => {
    const mesh = b.toMesh(m, name, cast);
    if (!mesh) return;
    group.add(mesh);
    geos.push(mesh.geometry);
    triangleEstimate += b.triangles;
  };
  add(top, mat(new THREE.MeshStandardMaterial({ color: ROOF_TOP_COLOR, roughness: 0.7, metalness: 0.25 })), 'PatteeShelterRoof');
  add(fascia, mat(new THREE.MeshStandardMaterial({ color: FASCIA_COLOR, roughness: 0.55, metalness: 0.35 })), 'PatteeShelterFascia');
  add(soffitB, mat(new THREE.MeshStandardMaterial({ color: SOFFIT_COLOR, roughness: 0.6, metalness: 0.1 })), 'PatteeShelterSoffit', false);
  add(brick, mat(brickMat), 'PatteeShelterColumns');
  add(caps, mat(new THREE.MeshStandardMaterial({ color: CAP_COLOR, roughness: 0.8 })), 'PatteeShelterCaps');
  group.userData.disposeExtras = () => {
    for (const g of geos) g.dispose();
    for (const m of own) m.dispose();
  };
  group.userData.shelter = { soffit, groundTop, groundLow };

  const extraCollision = [...L.columns.map((c) => columnRing(c, L)), roof];
  const extraCollisionLimits: LandmarkResult['extraCollisionLimits'] = [
    ...L.columns.map(() => undefined),
    // The roof: overhead only, from its soffit up.
    { minY: soffit, overhead: true },
  ];
  return {
    group,
    windowSpecs: [],
    triangleEstimate,
    replaceOutlineCollision: true,
    extraCollision,
    extraCollisionLimits,
    paved: [roof],
    canopyClear: [roof],
  };
}
