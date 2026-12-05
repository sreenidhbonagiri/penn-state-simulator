import * as THREE from 'three';
import type { RingPolygon } from '../../data/WorldData';
import type { Vec2 } from '../Collision';
import type { TerrainSampler } from '../terrain/TerrainSampler';

/**
 * Convert local XZ rings into a Three.js Shape in XY.
 * ExtrudeGeometry then rotates so +Y is up.
 * Shape Y uses -Z so world -Z (north) maps correctly after rotateX(-PI/2).
 */
export function ringPolygonToShape(polygon: RingPolygon): THREE.Shape | null {
  if (polygon.outer.length < 3) {
    return null;
  }
  const shape = new THREE.Shape();
  const [first, ...rest] = polygon.outer;
  if (!first) {
    return null;
  }
  shape.moveTo(first[0]!, -first[1]!);
  for (const point of rest) {
    shape.lineTo(point[0]!, -point[1]!);
  }
  shape.closePath();

  for (const hole of polygon.holes) {
    if (hole.length < 3) {
      continue;
    }
    const path = new THREE.Path();
    const [h0, ...hRest] = hole;
    if (!h0) {
      continue;
    }
    path.moveTo(h0[0]!, -h0[1]!);
    for (const point of hRest) {
      path.lineTo(point[0]!, -point[1]!);
    }
    path.closePath();
    shape.holes.push(path);
  }
  return shape;
}

export function densifyRing(ring: number[][], maxSegment = 2.0): number[][] {
  if (ring.length < 2) {
    return ring.map((p) => [p[0]!, p[1]!]);
  }
  const out: number[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    out.push([a[0]!, a[1]!]);
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / maxSegment));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push([a[0]! + dx * t, a[1]! + dz * t]);
    }
  }
  return out;
}

export function densifyPolygon(
  polygon: RingPolygon,
  maxSegment = 2.0,
): RingPolygon {
  return {
    outer: densifyRing(polygon.outer, maxSegment),
    holes: polygon.holes.map((hole) => densifyRing(hole, maxSegment)),
  };
}

/**
 * Expand a closed XZ ring outward by `amount` metres using averaged edge normals.
 * Fills small OSM coverage gaps (sidewalk wedges) without changing baked data.
 */
export function expandRing(ring: number[][], amount: number): number[][] {
  if (ring.length < 3 || amount === 0) {
    return ring.map((p) => [p[0]!, p[1]!]);
  }
  // Signed area: positive => CCW in XZ. Interior is to the left while walking,
  // so outward uses the right-hand normal of each edge.
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area2 += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  const outwardSign = area2 >= 0 ? 1 : -1;
  const out: number[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const prev = ring[(i - 1 + ring.length) % ring.length]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % ring.length]!;
    const e0x = cur[0]! - prev[0]!;
    const e0z = cur[1]! - prev[1]!;
    const e1x = next[0]! - cur[0]!;
    const e1z = next[1]! - cur[1]!;
    const l0 = Math.hypot(e0x, e0z) || 1;
    const l1 = Math.hypot(e1x, e1z) || 1;
    // Right-hand normals averaged at the vertex (outward for CCW rings).
    let nx = (e0z / l0 + e1z / l1) * outwardSign;
    let nz = (-e0x / l0 + -e1x / l1) * outwardSign;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    out.push([cur[0]! + nx * amount, cur[1]! + nz * amount]);
  }
  return out;
}

export function expandPolygon(polygon: RingPolygon, amount: number): RingPolygon {
  return {
    outer: expandRing(polygon.outer, amount),
    // Shrink holes so the solid pavement grows into gaps.
    holes: polygon.holes.map((hole) => expandRing(hole, -amount)),
  };
}

export function createExtrudedMesh(
  polygon: RingPolygon,
  height: number,
  materials: THREE.Material | THREE.Material[],
  options?: { minHeight?: number; castShadow?: boolean; receiveShadow?: boolean },
): THREE.Mesh | null {
  const shape = ringPolygonToShape(polygon);
  if (!shape) {
    return null;
  }
  const minHeight = Math.max(0, options?.minHeight ?? 0);
  const extrusion = Math.max(0.15, height - minHeight);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: extrusion,
    bevelEnabled: false,
  });
  geometry.rotateX(-Math.PI / 2);
  if (minHeight > 0) {
    geometry.translate(0, minHeight, 0);
  }

  // ExtrudeGeometry groups: materialIndex 0 = lids (top/bottom), 1 = sides.
  // Callers pass [wall, roof]; remap so walls hit sides and roofs hit lids.
  let resolved: THREE.Material | THREE.Material[] = materials;
  if (Array.isArray(materials) && materials.length >= 2) {
    resolved = [materials[1]!, materials[0]!, ...materials.slice(2)];
  }
  const mesh = new THREE.Mesh(geometry, resolved);
  mesh.castShadow = options?.castShadow ?? true;
  mesh.receiveShadow = options?.receiveShadow ?? true;
  return mesh;
}

export function createFlatSurfaceGeometry(
  polygon: RingPolygon,
  y: number,
): THREE.BufferGeometry | null {
  const shape = ringPolygonToShape(polygon);
  if (!shape) {
    return null;
  }
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  return geometry;
}

/**
 * Drape a polygon onto terrain with densified edges. Y = terrain + offset.
 *
 * With `conformToTerrain`, triangles are also clipped along the terrain grid
 * (cell edges and the cell diagonal TerrainSampler uses) so every face lies in
 * exactly one terrain triangle and sits on its plane + offset. Without it, flat
 * triangles between outline vertices can cut below convex ground.
 */
export function createDrapedSurfaceGeometry(
  polygon: RingPolygon,
  sampler: TerrainSampler,
  yOffset: number,
  maxSegment = 2.0,
  options?: { conformToTerrain?: boolean },
): THREE.BufferGeometry | null {
  // Conforming clips along the terrain grid itself, so outline densify would
  // only add slivers; keep the source outline (mapped widths unchanged).
  const dense = options?.conformToTerrain ? polygon : densifyPolygon(polygon, maxSegment);
  const geometry = createFlatSurfaceGeometry(dense, 0);
  if (!geometry) {
    return null;
  }
  if (options?.conformToTerrain) {
    const conformed = conformToTerrainGrid(geometry, sampler, yOffset);
    geometry.dispose();
    return conformed;
  }
  applyTerrainDrape(geometry, sampler, yOffset);
  geometry.computeVertexNormals();
  return geometry;
}

function applyTerrainDrape(
  geometry: THREE.BufferGeometry,
  sampler: TerrainSampler,
  yOffset: number,
): void {
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    positions.setY(i, sampler.sample(positions.getX(i), positions.getZ(i)) + yOffset);
  }
  positions.needsUpdate = true;
}

/** XZ point in terrain grid units (fx, fz). */
type GridPoint = [number, number];

/**
 * Split a convex polygon by the line `a*fx + b*fz = c`. Intersections are
 * computed from endpoints in a fixed order so two faces sharing an edge get
 * bit-identical split points (no T-junction cracks).
 */
function splitConvex(
  poly: GridPoint[],
  a: number,
  b: number,
  c: number,
): [GridPoint[], GridPoint[]] {
  const lo: GridPoint[] = [];
  const hi: GridPoint[] = [];
  const side = (p: GridPoint) => a * p[0] + b * p[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const sp = side(p);
    const sq = side(q);
    if (sp <= 0) lo.push(p);
    if (sp >= 0) hi.push(p);
    if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
      // Order endpoints canonically before interpolating.
      const swap = p[0] > q[0] || (p[0] === q[0] && p[1] > q[1]);
      const u = swap ? q : p;
      const v = swap ? p : q;
      const su = swap ? sq : sp;
      const sv = swap ? sp : sq;
      const t = su / (su - sv);
      const m: GridPoint = [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
      lo.push(m);
      hi.push(m);
    }
  }
  return [lo, hi];
}

function polyArea2(poly: GridPoint[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

/**
 * Clip every triangle of a flat XZ geometry along the terrain grid lines
 * (fx = i, fz = j and the diagonal fx + fz = k that TerrainSampler and
 * TerrainGenerator split cells on), then drape each vertex. Every output face
 * then lies on a single terrain triangle's plane + `yOffset`, so terrain can
 * never rise through it, and shared edges split identically (crack-free).
 * Returns non-indexed positions with the terrain's smooth normals.
 */
export function conformToTerrainGrid(
  geometry: THREE.BufferGeometry,
  sampler: TerrainSampler,
  yOffset: number,
): THREE.BufferGeometry {
  const { spacingMeters: s, originLocal: o } = sampler.grid.meta;
  const src = geometry.getAttribute('position');
  const idx = geometry.index;
  const count = idx ? idx.count : src.count;
  const out: number[] = [];
  const normals: number[] = [];
  // Cell edges, plus the split TerrainSampler / TerrainGenerator actually use:
  // tx + tz = 1, i.e. the (ix+1,iz)—(ix,iz+1) diagonal, so fx + fz = k.
  const families: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
  ];

  for (let t = 0; t + 2 < count; t += 3) {
    let tri: GridPoint[] = [];
    for (let k = 0; k < 3; k++) {
      const i = idx ? idx.getX(t + k) : t + k;
      tri.push([(src.getX(i) - o.x) / s, (src.getZ(i) - o.z) / s]);
    }
    if (polyArea2(tri) < 0) tri = [tri[0]!, tri[2]!, tri[1]!];
    let pieces: GridPoint[][] = [tri];
    for (const [a, b] of families) {
      const next: GridPoint[][] = [];
      for (const poly of pieces) {
        let min = Infinity;
        let max = -Infinity;
        for (const p of poly) {
          const v = a * p[0] + b * p[1];
          if (v < min) min = v;
          if (v > max) max = v;
        }
        let rest = poly;
        for (let c = Math.floor(min) + 1; c < max; c++) {
          const [lo, hi] = splitConvex(rest, a, b, c);
          if (lo.length >= 3) next.push(lo);
          rest = hi;
        }
        if (rest.length >= 3) next.push(rest);
      }
      pieces = next;
    }
    for (const poly of pieces) {
      if (Math.abs(polyArea2(poly)) < 1e-6) continue;
      const world = poly.map((p) => {
        const x = o.x + p[0] * s;
        const z = o.z + p[1] * s;
        return [x, sampler.sample(x, z) + yOffset, z] as const;
      });
      // Fan; output winding matches the source (CCW in fx/fz => faces +Y
      // after ShapeGeometry's rotateX(-PI/2)).
      for (let i = 1; i + 1 < world.length; i++) {
        for (const v of [world[0]!, world[i + 1]!, world[i]!]) {
          out.push(...v);
          normals.push(...sampler.sampleMeshNormal(v[0], v[2]));
        }
      }
    }
  }

  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
  // Smooth terrain normals (not per-face) so draped surfaces shade like the
  // ground beneath them instead of looking faceted.
  result.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  return result;
}

/**
 * Level water surface at a constant elevation near the polygon samples.
 */
export function createLevelWaterGeometry(
  polygon: RingPolygon,
  sampler: TerrainSampler,
  yOffset = 0.02,
): THREE.BufferGeometry | null {
  const dense = densifyPolygon(polygon, 3.0);
  let sum = 0;
  let count = 0;
  for (const p of dense.outer) {
    sum += sampler.sample(p[0]!, p[1]!);
    count += 1;
  }
  const level = count > 0 ? sum / count : 0;
  return createFlatSurfaceGeometry(dense, level + yOffset);
}

export function createFlatSurfaceMesh(
  polygon: RingPolygon,
  material: THREE.Material,
  y: number,
): THREE.Mesh | null {
  const geometry = createFlatSurfaceGeometry(polygon, y);
  if (!geometry) {
    return null;
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

export function footprintAreaApprox(polygon: RingPolygon): number {
  const ring = polygon.outer;
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return Math.abs(area) * 0.5;
}

export function ringCentroid(vertices: readonly Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const v of vertices) {
    x += v.x;
    z += v.z;
  }
  const n = Math.max(vertices.length, 1);
  return { x: x / n, z: z / n };
}

export function polygonCentroid(polygon: RingPolygon): Vec2 {
  return ringCentroid(polygon.outer.map(([x, z]) => ({ x: x!, z: z! })));
}
