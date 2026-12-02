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
 */
export function createDrapedSurfaceGeometry(
  polygon: RingPolygon,
  sampler: TerrainSampler,
  yOffset: number,
  maxSegment = 2.0,
): THREE.BufferGeometry | null {
  const dense = densifyPolygon(polygon, maxSegment);
  const geometry = createFlatSurfaceGeometry(dense, 0);
  if (!geometry) {
    return null;
  }
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    positions.setY(i, sampler.sample(x, z) + yOffset);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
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
