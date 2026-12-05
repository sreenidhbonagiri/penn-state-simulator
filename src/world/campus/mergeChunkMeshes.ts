import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  DEFAULT_CHUNK_SIZE_METERS,
  chunkKey,
  worldToChunk,
} from '../chunk/ChunkGrid';

export interface ChunkMergePiece {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  chunkKey: string;
}

export interface ChunkMergeResult {
  meshes: THREE.Mesh[];
  triangleEstimate: number;
  dispose: () => void;
}

/** Centroid of an XZ ring for primary chunk ownership (matches window batching). */
export function ringCentroidXZ(ring: readonly number[][]): { x: number; z: number } {
  let x = 0;
  let z = 0;
  const n = ring.length;
  if (n === 0) return { x: 0, z: 0 };
  for (const p of ring) {
    x += p[0]!;
    z += p[1]!;
  }
  return { x: x / n, z: z / n };
}

export function primaryChunkKeyForRing(
  ring: readonly number[][],
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
): string {
  const c = ringCentroidXZ(ring);
  return chunkKey(worldToChunk(c.x, c.z, chunkSize));
}

/**
 * Bake a mesh's local transform into a geometry clone and split multi-material
 * groups into single-material pieces suitable for mergeGeometries.
 */
export function meshToMergePieces(
  mesh: THREE.Mesh,
  ownerChunkKey: string,
): ChunkMergePiece[] {
  mesh.updateMatrix();
  const source = mesh.geometry.clone();
  source.applyMatrix4(mesh.matrix);
  return meshToMergePiecesFromGeometry(
    source,
    mesh.material,
    mesh.castShadow,
    mesh.receiveShadow,
    ownerChunkKey,
  );
}

/**
 * Bake a mesh's world transform into merge pieces (for nested landmark groups).
 */
export function meshWorldToMergePieces(
  mesh: THREE.Mesh,
  ownerChunkKey: string,
): ChunkMergePiece[] {
  mesh.updateWorldMatrix(true, false);
  const source = mesh.geometry.clone();
  source.applyMatrix4(mesh.matrixWorld);
  return meshToMergePiecesFromGeometry(
    source,
    mesh.material,
    mesh.castShadow,
    mesh.receiveShadow,
    ownerChunkKey,
  );
}

function meshToMergePiecesFromGeometry(
  source: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  castShadow: boolean,
  receiveShadow: boolean,
  ownerChunkKey: string,
): ChunkMergePiece[] {
  const materials = Array.isArray(material) ? material : [material];
  const groups = source.groups;
  const index = source.index;

  if (materials.length <= 1 || groups.length === 0) {
    source.clearGroups();
    return [
      {
        geometry: source,
        material: materials[0]!,
        castShadow,
        receiveShadow,
        chunkKey: ownerChunkKey,
      },
    ];
  }

  // Three.js ExtrudeGeometry is often non-indexed but still carries groups
  // (lids vs sides). Dropping that split painted every façade with mat[0]
  // (roof after remap) and ignored STYLE_CATALOG wall colors.
  //
  // createExtrudedMesh remaps callers' [wall, roof] to [roof, wall], so after
  // remap: materialIndex 0 = lids (roof/cap), 1 = sides (walls). Cap/side
  // pieces still share material.uuid within a chunk and merge together.
  const pieces: ChunkMergePiece[] = [];
  for (const group of groups) {
    const materialIndex = group.materialIndex ?? 0;
    const mat = materials[materialIndex] ?? materials[0]!;
    const part = new THREE.BufferGeometry();

    if (index) {
      const newIndex = new Uint32Array(group.count);
      for (let i = 0; i < group.count; i++) {
        newIndex[i] = index.getX(group.start + i);
      }
      for (const name of Object.keys(source.attributes)) {
        part.setAttribute(name, source.getAttribute(name)!.clone());
      }
      part.setIndex(new THREE.BufferAttribute(newIndex, 1));
    } else {
      for (const name of Object.keys(source.attributes)) {
        const attr = source.getAttribute(name)!;
        const itemSize = attr.itemSize;
        const from = group.start * itemSize;
        const to = (group.start + group.count) * itemSize;
        const src = attr.array as Float32Array;
        const slice = src.slice(from, to);
        part.setAttribute(name, new THREE.BufferAttribute(slice, itemSize));
      }
    }

    pieces.push({
      geometry: part,
      material: mat,
      castShadow,
      receiveShadow,
      chunkKey: ownerChunkKey,
    });
  }
  source.dispose();
  return pieces;
}

/**
 * Merge compatible static pieces that share a material within each render chunk.
 * Bounding spheres come from the merged geometry so buildings that overhang the
 * owner chunk still frustum-cull correctly.
 */
export function mergePiecesByChunkMaterial(
  pieces: readonly ChunkMergePiece[],
  namePrefix = 'MergedBuildings',
  options?: { groupByShadow?: boolean },
): ChunkMergeResult {
  const groupByShadow = options?.groupByShadow ?? false;
  const buckets = new Map<string, ChunkMergePiece[]>();
  for (const piece of pieces) {
    // Landmark callers can opt into exact shadow buckets; ordinary buildings keep
    // the prior material-only grouping (shadow flags OR'd on the merged mesh).
    const key = groupByShadow
      ? `${piece.chunkKey}|${piece.material.uuid}|c${piece.castShadow ? 1 : 0}|r${piece.receiveShadow ? 1 : 0}`
      : `${piece.chunkKey}|${piece.material.uuid}`;
    const list = buckets.get(key);
    if (list) list.push(piece);
    else buckets.set(key, [piece]);
  }

  const meshes: THREE.Mesh[] = [];
  const geosToDispose: THREE.BufferGeometry[] = [];
  let triangleEstimate = 0;

  for (const [, list] of buckets) {
    const first = list[0]!;
    if (list.length === 1) {
      const geo = first.geometry;
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, first.material);
      mesh.name = `${namePrefix}_${first.chunkKey}`;
      mesh.castShadow = first.castShadow;
      mesh.receiveShadow = first.receiveShadow;
      mesh.frustumCulled = true;
      mesh.userData.chunkKey = first.chunkKey;
      mesh.userData.mergedBuilding = true;
      meshes.push(mesh);
      geosToDispose.push(geo);
      triangleEstimate += triangleCount(geo);
      continue;
    }

    // mergeGeometries requires matching attributes and uniform indexing.
    const prepared: THREE.BufferGeometry[] = [];
    // Materials that read extra vertex attributes (the façade shader) list them.
    const keep = new Set<string>([
      'position',
      'normal',
      ...((first.material.userData.mergeAttributes as string[] | undefined) ?? []),
    ]);
    for (const p of list) {
      const geo = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
      if (p.geometry.index) p.geometry.dispose();
      else p.geometry.dispose();
      // Extrusions include uv; some cornice/roof pieces do not — keep a common set.
      for (const name of Object.keys(geo.attributes)) {
        if (!keep.has(name)) {
          geo.deleteAttribute(name);
        }
      }
      if (!geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
      prepared.push(geo);
    }
    const merged = mergeGeometries(prepared, false);
    for (const geo of prepared) geo.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const castShadow = groupByShadow
      ? first.castShadow
      : list.some((p) => p.castShadow);
    const receiveShadow = groupByShadow
      ? first.receiveShadow
      : list.some((p) => p.receiveShadow);
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.name = `${namePrefix}_${first.chunkKey}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = true;
    mesh.userData.chunkKey = first.chunkKey;
    mesh.userData.mergedBuilding = true;
    mesh.userData.mergedCount = list.length;
    meshes.push(mesh);
    geosToDispose.push(merged);
    triangleEstimate += triangleCount(merged);
  }

  return {
    meshes,
    triangleEstimate,
    dispose: () => {
      for (const geo of geosToDispose) geo.dispose();
    },
  };
}

function triangleCount(geo: THREE.BufferGeometry): number {
  const index = geo.index;
  if (index) return Math.floor(index.count / 3);
  return Math.floor((geo.getAttribute('position')?.count ?? 0) / 3);
}
