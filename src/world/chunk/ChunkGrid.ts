/** Default geographic chunk size in meters (Phase 6A). */
export const DEFAULT_CHUNK_SIZE_METERS = 256;

export interface ChunkCoord {
  cx: number;
  cz: number;
}

export interface ChunkBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Chunk index for a world XZ point. Floor division; works for negatives. */
export function worldToChunk(
  x: number,
  z: number,
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
): ChunkCoord {
  return {
    cx: Math.floor(x / chunkSize),
    cz: Math.floor(z / chunkSize),
  };
}

export function chunkKey(coord: ChunkCoord): string {
  return `${coord.cx},${coord.cz}`;
}

export function parseChunkKey(key: string): ChunkCoord {
  const [cx, cz] = key.split(',').map(Number);
  return { cx: cx!, cz: cz! };
}

export function chunkBounds(
  coord: ChunkCoord,
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
): ChunkBounds {
  return {
    minX: coord.cx * chunkSize,
    maxX: (coord.cx + 1) * chunkSize,
    minZ: coord.cz * chunkSize,
    maxZ: (coord.cz + 1) * chunkSize,
  };
}

/** Inclusive AABB of a footprint ring (and optional holes ignored for extent). */
export function ringBounds(ring: readonly number[][]): ChunkBounds | null {
  if (ring.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]!);
    maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!);
    maxZ = Math.max(maxZ, p[1]!);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minZ, maxZ };
}

/**
 * All chunk coords overlapped by an axis-aligned bounds (features that span
 * boundaries are assigned to every overlapped chunk for indexing; render
 * owners should pick a primary chunk via centroid).
 */
export function chunksOverlappingBounds(
  bounds: ChunkBounds,
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
): ChunkCoord[] {
  const min = worldToChunk(bounds.minX, bounds.minZ, chunkSize);
  const max = worldToChunk(bounds.maxX - 1e-9, bounds.maxZ - 1e-9, chunkSize);
  const out: ChunkCoord[] = [];
  for (let cz = min.cz; cz <= max.cz; cz++) {
    for (let cx = min.cx; cx <= max.cx; cx++) {
      out.push({ cx, cz });
    }
  }
  return out.length > 0 ? out : [min];
}

/** Primary chunk from centroid (stable render ownership). */
export function primaryChunkForRing(
  ring: readonly number[][],
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
): ChunkCoord {
  let sx = 0;
  let sz = 0;
  const n = ring.length || 1;
  for (const p of ring) {
    sx += p[0]!;
    sz += p[1]!;
  }
  return worldToChunk(sx / n, sz / n, chunkSize);
}

export function distanceSquaredToChunk(
  x: number,
  z: number,
  coord: ChunkCoord,
  chunkSize = DEFAULT_CHUNK_SIZE_METERS,
): number {
  const b = chunkBounds(coord, chunkSize);
  const dx = x < b.minX ? b.minX - x : x > b.maxX ? x - b.maxX : 0;
  const dz = z < b.minZ ? b.minZ - z : z > b.maxZ ? z - b.maxZ : 0;
  return dx * dx + dz * dz;
}

/** Horizontal distance thresholds for detail LOD (meters). */
export interface DetailDistances {
  architectureFull: number;
  architectureReduced: number;
  vegetationFull: number;
  vegetationReduced: number;
  terrainFull: number;
}

export const DETAIL_BY_QUALITY: Record<
  'low' | 'medium' | 'high',
  DetailDistances
> = {
  low: {
    architectureFull: 80,
    architectureReduced: 160,
    vegetationFull: 60,
    vegetationReduced: 140,
    terrainFull: 200,
  },
  medium: {
    architectureFull: 140,
    architectureReduced: 280,
    vegetationFull: 100,
    vegetationReduced: 220,
    terrainFull: 320,
  },
  high: {
    architectureFull: 220,
    architectureReduced: 420,
    vegetationFull: 160,
    vegetationReduced: 360,
    terrainFull: 480,
  },
};

export type DetailTier = 'full' | 'reduced' | 'hidden';

export function detailTierForDistance(
  distance: number,
  fullRange: number,
  reducedRange: number,
): DetailTier {
  if (distance <= fullRange) return 'full';
  if (distance <= reducedRange) return 'reduced';
  return 'hidden';
}
