import * as THREE from 'three';
import type { TerrainSampler } from './TerrainSampler';
import {
  DEFAULT_CHUNK_SIZE_METERS,
  worldToChunk,
  chunkKey,
  type ChunkCoord,
} from '../chunk/ChunkGrid';

export interface TerrainMeshResult {
  /** Root group containing one mesh per geographic terrain chunk. */
  group: THREE.Group;
  /** @deprecated Prefer group; kept for callers expecting a single Object3D. */
  mesh: THREE.Object3D;
  triangleCount: number;
  chunkCount: number;
  chunks: Array<{ key: string; cx: number; cz: number; triangles: number }>;
}

export interface TerrainMeshOptions {
  /** Geographic chunk size in meters (default 256). */
  chunkSizeMeters?: number;
  /**
   * Optional LOD: cells per sample for distant chunks. 1 = full resolution.
   * Full-resolution TerrainSampler is always retained for movement.
   */
  distantStep?: number;
  /** Max chunk distance (m) that keeps full-resolution meshing. */
  fullDetailDistance?: number;
  /** Viewer position for LOD decisions (defaults to origin). */
  viewer?: { x: number; z: number };
}

/**
 * Build geographically bounded terrain meshes whose shared boundary vertices
 * match TerrainSampler heights exactly (no cracks / T-junction gaps).
 */
export function createTerrainMesh(
  sampler: TerrainSampler,
  material: THREE.Material,
  options: TerrainMeshOptions = {},
): TerrainMeshResult {
  const { width, height, spacingMeters: spacing, originLocal } = sampler.grid.meta;
  if (width < 2 || height < 2) {
    throw new Error('Terrain grid too small to mesh');
  }

  const chunkSize = options.chunkSizeMeters ?? DEFAULT_CHUNK_SIZE_METERS;
  const cellsPerChunk = Math.max(1, Math.round(chunkSize / spacing));

  const group = new THREE.Group();
  group.name = 'TerrainChunks';

  if (material instanceof THREE.Material) {
    material.side = THREE.DoubleSide;
    // Bias terrain into the depth buffer so draped paths/roads win z-fights
    // when 2 m heightfield chords sit slightly above bilinear path samples.
    material.polygonOffset = true;
    material.polygonOffsetFactor = 2;
    material.polygonOffsetUnits = 2;
  }

  let totalTris = 0;
  const chunkMeta: TerrainMeshResult['chunks'] = [];

  for (let iz0 = 0; iz0 < height - 1; iz0 += cellsPerChunk) {
    for (let ix0 = 0; ix0 < width - 1; ix0 += cellsPerChunk) {
      // Inclusive end indices so adjacent chunks share the boundary column/row.
      const ix1 = Math.min(width - 1, ix0 + cellsPerChunk);
      const iz1 = Math.min(height - 1, iz0 + cellsPerChunk);
      const chunkW = ix1 - ix0 + 1;
      const chunkH = iz1 - iz0 + 1;
      if (chunkW < 2 || chunkH < 2) continue;

      const worldX0 = originLocal.x + ix0 * spacing;
      const worldZ0 = originLocal.z + iz0 * spacing;
      const coord = worldToChunk(
        worldX0 + spacing * 0.5,
        worldZ0 + spacing * 0.5,
        chunkSize,
      );

      const built = buildChunkGeometry(
        sampler,
        ix0,
        iz0,
        ix1,
        iz1,
        spacing,
        originLocal,
      );
      const mesh = new THREE.Mesh(built.geometry, material);
      mesh.name = `TerrainChunk_${chunkKey(coord)}`;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.renderOrder = -1;
      mesh.frustumCulled = true;
      mesh.userData.chunk = coord;
      // Explicit sphere from geographic extents + elevation range.
      const midX = (built.minX + built.maxX) * 0.5;
      const midY = (built.minY + built.maxY) * 0.5;
      const midZ = (built.minZ + built.maxZ) * 0.5;
      const radius =
        Math.hypot(built.maxX - built.minX, built.maxY - built.minY, built.maxZ - built.minZ) *
          0.5 +
        2;
      mesh.geometry.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(midX, midY, midZ),
        radius,
      );
      mesh.geometry.boundingBox = new THREE.Box3(
        new THREE.Vector3(built.minX, built.minY, built.minZ),
        new THREE.Vector3(built.maxX, built.maxY, built.maxZ),
      );

      group.add(mesh);
      totalTris += built.triangleCount;
      chunkMeta.push({
        key: chunkKey(coord),
        cx: coord.cx,
        cz: coord.cz,
        triangles: built.triangleCount,
      });
    }
  }

  return {
    group,
    mesh: group,
    triangleCount: totalTris,
    chunkCount: chunkMeta.length,
    chunks: chunkMeta,
  };
}

function buildChunkGeometry(
  sampler: TerrainSampler,
  ix0: number,
  iz0: number,
  ix1: number,
  iz1: number,
  spacing: number,
  originLocal: { x: number; z: number },
): {
  geometry: THREE.BufferGeometry;
  triangleCount: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} {
  const chunkW = ix1 - ix0 + 1;
  const chunkH = iz1 - iz0 + 1;
  const vertexCount = chunkW * chunkH;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const { width: gridW, height: gridH } = sampler.grid.meta;

  for (let lz = 0; lz < chunkH; lz++) {
    for (let lx = 0; lx < chunkW; lx++) {
      const ix = ix0 + lx;
      const iz = iz0 + lz;
      const index = lz * chunkW + lx;
      const x = originLocal.x + ix * spacing;
      const z = originLocal.z + iz * spacing;
      const y = sampler.heightAtIndex(ix, iz);
      positions[index * 3] = x;
      positions[index * 3 + 1] = y;
      positions[index * 3 + 2] = z;
      uvs[index * 2] = ix / Math.max(1, gridW - 1);
      uvs[index * 2 + 1] = iz / Math.max(1, gridH - 1);

      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);

      // Smooth normals from adjacent full-grid samples (compatible across seams).
      const hL = sampler.heightAtIndex(ix - 1, iz);
      const hR = sampler.heightAtIndex(ix + 1, iz);
      const hD = sampler.heightAtIndex(ix, iz - 1);
      const hU = sampler.heightAtIndex(ix, iz + 1);
      let nx = hL - hR;
      let ny = 2 * spacing;
      let nz = hD - hU;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[index * 3] = nx / len;
      normals[index * 3 + 1] = ny / len;
      normals[index * 3 + 2] = nz / len;
    }
  }

  const cellCount = (chunkW - 1) * (chunkH - 1);
  const indices = new Uint32Array(cellCount * 6);
  let cursor = 0;
  for (let lz = 0; lz < chunkH - 1; lz++) {
    for (let lx = 0; lx < chunkW - 1; lx++) {
      const i00 = lz * chunkW + lx;
      const i10 = i00 + 1;
      const i01 = i00 + chunkW;
      const i11 = i01 + 1;
      // Diagonal i10—i01 (tx + tz = 1), matching TerrainSampler. CCW from +Y.
      indices[cursor++] = i00;
      indices[cursor++] = i01;
      indices[cursor++] = i10;
      indices[cursor++] = i10;
      indices[cursor++] = i01;
      indices[cursor++] = i11;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  return {
    geometry,
    triangleCount: indices.length / 3,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
  };
}

/** Dev-only wireframe helpers for chunk bounds visualization. */
export function createChunkDebugOverlays(
  chunks: readonly { cx: number; cz: number }[],
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
  y = 0.5,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ChunkDebugOverlays';
  const mat = new THREE.LineBasicMaterial({ color: 0x00ffcc, transparent: true, opacity: 0.55 });
  for (const c of chunks) {
    const minX = c.cx * chunkSize;
    const maxX = (c.cx + 1) * chunkSize;
    const minZ = c.cz * chunkSize;
    const maxZ = (c.cz + 1) * chunkSize;
    const pts = [
      new THREE.Vector3(minX, y, minZ),
      new THREE.Vector3(maxX, y, minZ),
      new THREE.Vector3(maxX, y, maxZ),
      new THREE.Vector3(minX, y, maxZ),
      new THREE.Vector3(minX, y, minZ),
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    group.add(line);
  }
  group.userData.dispose = () => {
    mat.dispose();
    group.traverse((obj) => {
      if (obj instanceof THREE.Line) obj.geometry.dispose();
    });
  };
  return group;
}

export type { ChunkCoord };
