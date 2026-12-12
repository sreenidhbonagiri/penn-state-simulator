import * as THREE from 'three';
import type { GisSurfaces, RingPolygon } from '../../data/WorldData';
import type { CampusMaterials } from '../materials';
import { applySurfaceDetail } from '../surfaceDetail';
import type { TerrainSampler } from '../terrain/TerrainSampler';

/**
 * Penn State OPP planimetric ground: how each surface class is drawn.
 *
 * Precedence is by lift above terrain, banded so the bands never interleave:
 * land cover < sports surfaces < gravel < walks < roads and parking < paint,
 * with curbs as raised blocks. Inside a band each class gets its own small
 * extra lift (its rank in the bake's class order), so where two classes
 * overlap one always wins instead of z-fighting.
 */
export interface GisClassStyle {
  /** Base lift of the band (m above terrain). */
  band: number;
  /** Mesh name; classes sharing a name share a mesh (and must share a material). */
  mesh: string;
  /** Material key (see createGisMaterials). */
  mat: GisMaterialKey;
  /** False where grass may still grow (natural sports grass). */
  blocksGrass: boolean;
}

export type GisMaterialKey =
  | 'road'
  | 'concrete'
  | 'asphalt'
  | 'pavers'
  | 'brick'
  | 'gravel'
  | 'garden'
  | 'wood'
  | 'pitch'
  | 'turf'
  | 'track'
  | 'courtBlue'
  | 'courtGreen'
  | 'sand'
  | 'dirt'
  | 'water'
  | 'pool'
  | 'curb'
  | 'paintWhite'
  | 'paintYellow'
  | 'stripeBlue';

const LAND = 0.02;
const SPORT = 0.03;
const LOOSE = 0.04;
const WALK = 0.05;
const ROAD = 0.06;
const PAINT = 0.075;
/** Curb top above the surrounding pavement. */
export const CURB_RISE = 0.14;

export const GIS_CLASS_STYLE: Record<string, GisClassStyle> = {
  wood: { band: LAND, mesh: 'GisWoods', mat: 'wood', blocksGrass: true },
  bed: { band: LAND, mesh: 'GisPlantingBeds', mat: 'garden', blocksGrass: true },
  sports_grass: { band: LAND, mesh: 'GisSportsGrass', mat: 'pitch', blocksGrass: false },
  dirt: { band: LAND, mesh: 'GisDirt', mat: 'dirt', blocksGrass: true },
  sand: { band: LAND, mesh: 'GisSand', mat: 'sand', blocksGrass: true },
  gravel: { band: LOOSE, mesh: 'GisGravel', mat: 'gravel', blocksGrass: true },
  synthetic_turf: { band: SPORT, mesh: 'GisSyntheticTurf', mat: 'turf', blocksGrass: true },
  track_red: { band: SPORT, mesh: 'GisTrack', mat: 'track', blocksGrass: true },
  track_black: { band: SPORT, mesh: 'GisRoads', mat: 'road', blocksGrass: true },
  court_green: { band: SPORT, mesh: 'GisCourtsGreen', mat: 'courtGreen', blocksGrass: true },
  court_blue: { band: SPORT, mesh: 'GisCourtsBlue', mat: 'courtBlue', blocksGrass: true },
  court_asphalt: { band: SPORT, mesh: 'GisRoads', mat: 'road', blocksGrass: true },
  parking: { band: ROAD, mesh: 'GisRoads', mat: 'road', blocksGrass: true },
  parking_concrete: { band: ROAD, mesh: 'GisWalksConcrete', mat: 'concrete', blocksGrass: true },
  road: { band: ROAD, mesh: 'GisRoads', mat: 'road', blocksGrass: true },
  road_concrete: { band: ROAD, mesh: 'GisWalksConcrete', mat: 'concrete', blocksGrass: true },
  asphalt: { band: WALK, mesh: 'GisWalksAsphalt', mat: 'asphalt', blocksGrass: true },
  concrete: { band: WALK, mesh: 'GisWalksConcrete', mat: 'concrete', blocksGrass: true },
  pavers: { band: WALK, mesh: 'GisWalksPavers', mat: 'pavers', blocksGrass: true },
  brick: { band: WALK, mesh: 'GisWalksBrick', mat: 'brick', blocksGrass: true },
  steps: { band: WALK, mesh: 'GisWalksConcrete', mat: 'concrete', blocksGrass: true },
  rubber: { band: WALK, mesh: 'GisWalksAsphalt', mat: 'asphalt', blocksGrass: true },
  water: { band: LAND, mesh: 'GisWater', mat: 'water', blocksGrass: true },
  // Pool water sits just below its deck (the deck polygon has the basin as a hole).
  pool: { band: LAND, mesh: 'GisPool', mat: 'pool', blocksGrass: true },
  curb: { band: ROAD + CURB_RISE, mesh: 'GisCurbs', mat: 'curb', blocksGrass: true },
  paint_yellow: { band: PAINT, mesh: 'GisPaintYellow', mat: 'paintYellow', blocksGrass: false },
  paint_white: { band: PAINT, mesh: 'GisPaintWhite', mat: 'paintWhite', blocksGrass: false },
};

/**
 * Pools are level: the water stands at the highest ground under the basin
 * (1 m samples plus the outline's vertices). Shared by the surface and the
 * lane lines drawn on it.
 */
export function poolWaterLevel(ring: readonly number[][], groundAt: (x: number, z: number) => number): number {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  let level = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]!); maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!); maxZ = Math.max(maxZ, p[1]!);
    level = Math.max(level, groundAt(p[0]!, p[1]!));
  }
  const inside = (x: number, z: number) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!, b = ring[j]!;
      if ((a[1]! > z) !== (b[1]! > z) && x < ((b[0]! - a[0]!) * (z - a[1]!)) / (b[1]! - a[1]!) + a[0]!) hit = !hit;
    }
    return hit;
  };
  for (let x = Math.ceil(minX); x <= maxX; x += 1) {
    for (let z = Math.ceil(minZ); z <= maxZ; z += 1) if (inside(x, z)) level = Math.max(level, groundAt(x, z));
  }
  return level;
}

/** Lift of a class above terrain: its band plus a rank step inside the band. */
export function gisLift(cls: string, order: readonly string[]): number {
  const style = GIS_CLASS_STYLE[cls];
  if (!style) return 0;
  const rank = Math.max(0, order.indexOf(cls));
  return style.band + rank * 0.0004;
}

const PAVER_TONES = new Map<string, number>([
  ['bluestone', 0x697782], ['granite', 0xa6a3a0], ['flagstone', 0x968e83],
  ['concrete', 0xb7b0a5], ['asphalt', 0x625f5b], ['gravel', 0x9d8f78],
]);

function pavementAxis(ring: number[][]) {
  let u = 1, v = 0, longest = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const x = b[0]! - a[0]!, z = b[1]! - a[1]!;
    const d = x * x + z * z;
    if (d > longest) {
      longest = d;
      u = x / Math.sqrt(d);
      v = z / Math.sqrt(d);
    }
  }
  return { u, v, longest };
}

/** Give only long, narrow concrete polygons transverse joints. A bend,
 * plaza, intersection or broad apron has no single reliable direction. */
export function sidewalkAxis(ring: number[][]): number[][] | undefined {
  const { u, v, longest } = pavementAxis(ring);
  if (longest < 9) return;
  let low = Infinity, high = -Infinity;
  for (const p of ring) {
    const cross = p[1]! * u - p[0]! * v;
    low = Math.min(low, cross);
    high = Math.max(high, cross);
  }
  const width = high - low;
  if (width > 5 || width * 2.2 > Math.sqrt(longest)) return;
  return [[0, 0], [u, v]];
}

/** Orient the running bond to the longest mapped edge of each paved area.
 * Compute the coordinates once before batching; never rotate world-space
 * lighting/contact coordinates. Large stone slabs use a coarser module. */
export function pavePolygon(geo: THREE.BufferGeometry, ring: number[][], brick: boolean, finish?: string): void {
  const { u, v } = pavementAxis(ring);
  const scale = finish === 'bluestone' || finish === 'flagstone' || finish === 'granite' ? 0.34 : 1;
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    uv[2 * i] = (x * u + z * v) * scale;
    uv[2 * i + 1] = (z * u - x * v) * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  setPavementColor(geo, brick ? 0x9a5a45 : PAVER_TONES.get(finish ?? '') ?? 0x9c6852);
}

/** One packed linear RGB attribute keeps all finishes in the existing draw. */
export function setPavementColor(geo: THREE.BufferGeometry, hex: number): void {
  const color = new THREE.Color(hex);
  const attr = new THREE.Uint8BufferAttribute(geo.getAttribute('position').count * 3, 3, true);
  for (let i = 0; i < attr.count; i++) attr.setXYZ(i, color.r, color.g, color.b);
  geo.setAttribute('color', attr);
}

export function createGisMaterials(base: CampusMaterials): {
  get: (key: GisMaterialKey) => THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const own: THREE.MeshStandardMaterial[] = [];
  const make = (color: number, kind: Parameters<typeof applySurfaceDetail>[1], roughness = 0.9) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
    applySurfaceDetail(m, kind);
    own.push(m);
    return m;
  };
  const paint = (color: number) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0 });
    own.push(m);
    return m;
  };
  // Separate materials retain the two depth biases while sharing a shader.
  const paving = () => {
    const m = make(0xffffff, 'pavers', 0.85);
    m.vertexColors = true;
    m.defines = { ...m.defines, USE_UV: '', PAVING_UV: '' };
    return m;
  };
  const table: Record<GisMaterialKey, THREE.MeshStandardMaterial> = {
    road: make(0x575757, 'asphalt', 0.92),
    concrete: base.path,
    asphalt: base.pathAsphalt,
    pavers: paving(),
    brick: paving(),
    gravel: base.pathGravel,
    garden: base.garden,
    wood: base.wood,
    pitch: base.pitch,
    turf: make(0x3f8f45, 'pitch', 0.8),
    track: make(0xa5503f, 'asphalt', 0.85),
    courtBlue: make(0x3f6f9a, 'asphalt', 0.75),
    courtGreen: make(0x4d7d5a, 'asphalt', 0.75),
    sand: make(0xd6c39a, 'gravel', 0.95),
    dirt: make(0x8f7152, 'gravel', 0.95),
    water: base.water,
    pool: (() => {
      const m = new THREE.MeshStandardMaterial({ color: 0x46b4dc, roughness: 0.12, metalness: 0 });
      own.push(m);
      return m;
    })(),
    curb: (() => {
      const m = make(0xc9c6bd, 'concrete', 0.85);
      m.side = THREE.DoubleSide;
      return m;
    })(),
    paintWhite: base.crosswalk,
    paintYellow: paint(0xe0bd45),
    stripeBlue: paint(0x2f63b0),
  };
  return {
    get: (key) => table[key],
    dispose: () => {
      for (const m of own) m.dispose();
    },
  };
}

/** Polygon in the shape the draping helpers expect. */
export function gisRing(p: { o: number[][]; h: number[][][] }): RingPolygon {
  return { outer: p.o, holes: p.h ?? [] };
}

/**
 * Thin painted lines (parking bays, field lines, crosswalk edges) as quads
 * draped on whatever surface lies under each vertex.
 */
export function buildGisLineGeometry(
  lines: GisSurfaces['lines'],
  cls: string,
  surfaceY: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const nor: number[] = [];
  for (const line of lines) {
    if (line.c !== cls) continue;
    const hw = (line.w || 0.1) / 2;
    for (let i = 0; i + 1 < line.p.length; i++) {
      const a = line.p[i]!;
      const b = line.p[i + 1]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) continue;
      const nx = (-dz / len) * hw;
      const nz = (dx / len) * hw;
      const steps = Math.max(1, Math.ceil(len / 2));
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps;
        const t1 = (k + 1) / steps;
        const x0 = a[0]! + dx * t0;
        const z0 = a[1]! + dz * t0;
        const x1 = a[0]! + dx * t1;
        const z1 = a[1]! + dz * t1;
        const y0 = surfaceY(x0, z0);
        const y1 = surfaceY(x1, z1);
        // Two triangles, facing up.
        pos.push(x0 - nx, y0, z0 - nz, x1 + nx, y1, z1 + nz, x1 - nx, y1, z1 - nz);
        pos.push(x0 - nx, y0, z0 - nz, x0 + nx, y0, z0 + nz, x1 + nx, y1, z1 + nz);
        for (let v = 0; v < 6; v++) nor.push(0, 1, 0);
      }
    }
  }
  if (pos.length === 0) return null;
  // Fix winding so faces point up.
  for (let t = 0; t < pos.length; t += 9) {
    const ax = pos[t + 3]! - pos[t]!;
    const az = pos[t + 5]! - pos[t + 2]!;
    const bx = pos[t + 6]! - pos[t]!;
    const bz = pos[t + 8]! - pos[t + 2]!;
    // y of cross(a, b) = az*bx - ax*bz; up needs > 0.
    if (az * bx - ax * bz < 0) {
      for (let c = 0; c < 3; c++) {
        const tmp = pos[t + 3 + c]!;
        pos[t + 3 + c] = pos[t + 6 + c]!;
        pos[t + 6 + c] = tmp;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Side faces for raised curbs: from the pavement beside the curb up to its
 * top, along every ring edge (subdivided to follow the terrain).
 */
export function buildCurbSides(
  rings: number[][][],
  terrain: TerrainSampler,
  baseLift: number,
  topLift: number,
): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const nor: number[] = [];
  for (const ring of rings) {
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      area += a[0]! * b[1]! - b[0]! * a[1]!;
    }
    const sign = area >= 0 ? 1 : -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      // Outward normal for a ring of the given winding (x right, z down).
      const nx = (-sign * dz) / len;
      const nz = (sign * dx) / len;
      const steps = Math.max(1, Math.ceil(len / 2));
      for (let k = 0; k < steps; k++) {
        const x0 = a[0]! + (dx * k) / steps;
        const z0 = a[1]! + (dz * k) / steps;
        const x1 = a[0]! + (dx * (k + 1)) / steps;
        const z1 = a[1]! + (dz * (k + 1)) / steps;
        const g0 = terrain.sample(x0, z0);
        const g1 = terrain.sample(x1, z1);
        const quad = [
          [x0, g0 + baseLift - 0.02, z0],
          [x1, g1 + baseLift - 0.02, z1],
          [x1, g1 + topLift, z1],
          [x0, g0 + topLift, z0],
        ];
        for (const idx of [0, 1, 2, 0, 2, 3]) {
          pos.push(...(quad[idx] as number[]));
          nor.push(nx, 0, nz);
        }
      }
    }
  }
  if (pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.computeBoundingSphere();
  return geo;
}
