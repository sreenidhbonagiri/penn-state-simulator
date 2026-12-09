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


/**
 * Drape a polygon on the terrain cell by cell, so every face lies on one
 * terrain triangle's plane + `yOffset` (the cells and diagonal
 * `conformToTerrainGrid` uses). Instead of clipping an earcut triangulation,
 * whose long slivers cross many cells and fragment, each cell is filled by
 * an exact even-odd scanline decomposition of the polygon (holes included):
 * cells fully inside cost two triangles and only edge cells are cut into
 * slabs. Returns non-indexed positions with smooth terrain normals, or null.
 */
export function createConformedPolygonGeometry(
  polygon: RingPolygon,
  sampler: TerrainSampler,
  yOffset: number,
): THREE.BufferGeometry | null {
  const { spacingMeters: s, originLocal: o } = sampler.grid.meta;
  // Edges in grid units: x0, z0, x1, z1 with z0 < z1 (horizontal edges never
  // cross a scanline, so they are dropped).
  const ex0: number[] = [];
  const ez0: number[] = [];
  const ex1: number[] = [];
  const ez1: number[] = [];
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const ring of [polygon.outer, ...(polygon.holes ?? [])]) {
    if (!ring || ring.length < 3) continue;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const ax = (a[0]! - o.x) / s;
      const az = (a[1]! - o.z) / s;
      const bx = (b[0]! - o.x) / s;
      const bz = (b[1]! - o.z) / s;
      minX = Math.min(minX, ax);
      maxX = Math.max(maxX, ax);
      minZ = Math.min(minZ, az);
      maxZ = Math.max(maxZ, az);
      if (az === bz) continue;
      if (az < bz) {
        ex0.push(ax), ez0.push(az), ex1.push(bx), ez1.push(bz);
      } else {
        ex0.push(bx), ez0.push(bz), ex1.push(ax), ez1.push(az);
      }
    }
  }
  if (ex0.length < 2) return null;
  const xAt = (e: number, z: number): number => {
    const t = (z - ez0[e]!) / (ez1[e]! - ez0[e]!);
    return ex0[e]! + (ex1[e]! - ex0[e]!) * t;
  };
  const ix0 = Math.floor(minX);
  const iz0 = Math.floor(minZ);
  const nx = Math.floor(maxX) - ix0 + 1;
  const nz = Math.floor(maxZ) - iz0 + 1;
  // Edges per row and per cell (by bounding box).
  const rows: number[][] = Array.from({ length: nz }, () => []);
  const cells = new Map<number, number[]>();
  for (let e = 0; e < ex0.length; e++) {
    const r0 = Math.floor(ez0[e]!) - iz0;
    const r1 = Math.min(nz - 1, Math.ceil(ez1[e]!) - 1 - iz0);
    const c0 = Math.floor(Math.min(ex0[e]!, ex1[e]!)) - ix0;
    const c1 = Math.floor(Math.max(ex0[e]!, ex1[e]!)) - ix0;
    for (let r = Math.max(0, r0); r <= r1; r++) {
      rows[r]!.push(e);
      // Cells this edge's span inside row r actually touches.
      const za = Math.max(ez0[e]!, r + iz0);
      const zb = Math.min(ez1[e]!, r + iz0 + 1);
      const xa = xAt(e, za);
      const xb = xAt(e, zb);
      const ca = Math.max(c0, Math.floor(Math.min(xa, xb)) - ix0);
      const cb = Math.min(c1, Math.floor(Math.max(xa, xb)) - ix0);
      for (let c = ca; c <= cb; c++) {
        const key = r * nx + c;
        let list = cells.get(key);
        if (!list) cells.set(key, (list = []));
        list.push(e);
      }
    }
  }

  const out: number[] = [];
  const normals: number[] = [];
  const emit = (poly: GridPoint[]): void => {
    if (poly.length < 3) return;
    const a2 = polyArea2(poly);
    if (Math.abs(a2) < 1e-9) return;
    const p = a2 < 0 ? [...poly].reverse() : poly;
    const world = p.map((q) => {
      const x = o.x + q[0] * s;
      const z = o.z + q[1] * s;
      return [x, sampler.sample(x, z) + yOffset, z] as const;
    });
    // One normal per corner: the fan reuses corners, and the normal depends only on x, z.
    const corner = world.map((v) => sampler.sampleMeshNormal(v[0], v[2]));
    // CCW in grid space; fan reversed like conformToTerrainGrid (faces +Y).
    for (let i = 1; i + 1 < world.length; i++) {
      for (const j of [0, i + 1, i]) {
        const v = world[j]!;
        const n = corner[j]!;
        out.push(v[0], v[1], v[2]);
        normals.push(n[0], n[1], n[2]);
      }
    }
  };
  /** Emit a convex grid-space quad split along the cell diagonal. */
  const emitSplit = (poly: GridPoint[], d: number): void => {
    const [lo, hi] = splitConvex(poly, 1, 1, d);
    emit(lo);
    emit(hi);
  };

  for (let r = 0; r < nz; r++) {
    const iz = r + iz0;
    const rowEdges = rows[r]!;
    if (rowEdges.length === 0) continue;
    // Parity of the row centre line, for cells no edge touches.
    const zc = iz + 0.5;
    const centreXs: number[] = [];
    for (const e of rowEdges) if (ez0[e]! <= zc && zc < ez1[e]!) centreXs.push(xAt(e, zc));
    centreXs.sort((a, b) => a - b);
    let k = 0;
    for (let c = 0; c < nx; c++) {
      const ix = c + ix0;
      const d = ix + iz + 1;
      const list = cells.get(r * nx + c);
      if (!list) {
        while (k < centreXs.length && centreXs[k]! < ix + 0.5) k++;
        if (k % 2 === 1) {
          emitSplit([[ix, iz], [ix + 1, iz], [ix + 1, iz + 1], [ix, iz + 1]], d);
        }
        continue;
      }
      // Slabs between the cell's top/bottom and edge endpoints inside it.
      // Within a slab no edge starts or ends, and edges never cross, so the
      // region is a run of trapezoids between consecutive edges; each is
      // clipped to the cell walls and split on the cell diagonal.
      const ev = new Set<number>([iz, iz + 1]);
      const inCell = new Set(list);
      for (const e of list) {
        if (ez0[e]! > iz && ez0[e]! < iz + 1) ev.add(ez0[e]!);
        if (ez1[e]! > iz && ez1[e]! < iz + 1) ev.add(ez1[e]!);
      }
      const zs = [...ev].sort((a, b) => a - b);
      for (let j = 0; j + 1 < zs.length; j++) {
        const za = zs[j]!;
        const zb = zs[j + 1]!;
        if (zb - za < 1e-9) continue;
        const zm = (za + zb) / 2;
        let inside = false;
        const xs: Array<[number, number, number]> = [];
        for (const e of rowEdges) {
          if (!(ez0[e]! <= zm && zm < ez1[e]!)) continue;
          if (!inCell.has(e)) {
            // Never reaches this cell in this row: only its side matters.
            if (xAt(e, zm) < ix) inside = !inside;
            continue;
          }
          const xa = xAt(e, za);
          const xb = xAt(e, zb);
          if (Math.max(xa, xb) <= ix) inside = !inside;
          else if (Math.min(xa, xb) < ix + 1) xs.push([xAt(e, zm), xa, xb]);
        }
        xs.sort((a, b) => a[0] - b[0]);
        // Virtual far-left / far-right boundaries; the wall clip trims them.
        let la = ix - 1e4;
        let lb = ix - 1e4;
        const fill = (xa: number, xb: number): void => {
          let q: GridPoint[] = [[la, za], [xa, za], [xb, zb], [lb, zb]];
          q = splitConvex(q, 1, 0, ix)[1];
          if (q.length >= 3) q = splitConvex(q, 1, 0, ix + 1)[0];
          if (q.length >= 3) emitSplit(q, d);
        };
        for (const [, xa, xb] of xs) {
          if (inside) fill(xa, xb);
          inside = !inside;
          la = xa;
          lb = xb;
        }
        if (inside) fill(ix + 1 + 1e4, ix + 1 + 1e4);
      }
    }
  }
  if (out.length === 0) return null;
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
  result.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  return result;
}
