import {
  resolveCircleAgainstFootprints,
  moveCircleWithCollisions,
  type CollisionBody,
  type CollisionResolveResult,
  type PolygonFootprint,
  type Vec2,
} from './Collision';

export interface SpatialIndexOptions {
  cellSize?: number;
}

/**
 * Uniform grid spatial index for polygon footprints.
 * Features spanning multiple cells are registered in every overlapped cell.
 * Collision queries remain independent of rendering visibility.
 */
export class CollisionSpatialIndex {
  readonly cellSize: number;
  private readonly cells = new Map<string, PolygonFootprint[]>();
  private readonly all: readonly PolygonFootprint[];

  constructor(
    footprints: readonly PolygonFootprint[],
    options: SpatialIndexOptions = {},
  ) {
    this.cellSize = options.cellSize ?? 32;
    this.all = footprints;
    for (const fp of footprints) {
      const bounds = footprintBounds(fp);
      if (!bounds) continue;
      const minCx = Math.floor(bounds.minX / this.cellSize);
      const maxCx = Math.floor((bounds.maxX - 1e-9) / this.cellSize);
      const minCz = Math.floor(bounds.minZ / this.cellSize);
      const maxCz = Math.floor((bounds.maxZ - 1e-9) / this.cellSize);
      for (let cz = minCz; cz <= maxCz; cz++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = cellKey(cx, cz);
          const list = this.cells.get(key);
          if (list) list.push(fp);
          else this.cells.set(key, [fp]);
        }
      }
    }
  }

  get footprints(): readonly PolygonFootprint[] {
    return this.all;
  }

  cellCount(): number {
    return this.cells.size;
  }

  /** Candidate footprints near a point, expanded by radius. */
  query(point: Vec2, radius: number): PolygonFootprint[] {
    const minCx = Math.floor((point.x - radius) / this.cellSize);
    const maxCx = Math.floor((point.x + radius) / this.cellSize);
    const minCz = Math.floor((point.z - radius) / this.cellSize);
    const maxCz = Math.floor((point.z + radius) / this.cellSize);
    const seen = new Set<PolygonFootprint>();
    const out: PolygonFootprint[] = [];
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const list = this.cells.get(cellKey(cx, cz));
        if (!list) continue;
        for (const fp of list) {
          if (seen.has(fp)) continue;
          seen.add(fp);
          out.push(fp);
        }
      }
    }
    return out;
  }

  /** Candidates along a segment, expanded by radius. */
  querySegment(a: Vec2, b: Vec2, radius: number): PolygonFootprint[] {
    const minX = Math.min(a.x, b.x) - radius;
    const maxX = Math.max(a.x, b.x) + radius;
    const minZ = Math.min(a.z, b.z) - radius;
    const maxZ = Math.max(a.z, b.z) + radius;
    const minCx = Math.floor(minX / this.cellSize);
    const maxCx = Math.floor(maxX / this.cellSize);
    const minCz = Math.floor(minZ / this.cellSize);
    const maxCz = Math.floor(maxZ / this.cellSize);
    const seen = new Set<PolygonFootprint>();
    const out: PolygonFootprint[] = [];
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const list = this.cells.get(cellKey(cx, cz));
        if (!list) continue;
        for (const fp of list) {
          if (seen.has(fp)) continue;
          seen.add(fp);
          out.push(fp);
        }
      }
    }
    return out;
  }
}

export function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function footprintBounds(
  footprint: PolygonFootprint,
): { minX: number; maxX: number; minZ: number; maxZ: number } | null {
  if (footprint.vertices.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of footprint.vertices) {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minZ, maxZ };
}

export function resolveCircleAgainstIndex(
  body: CollisionBody,
  index: CollisionSpatialIndex,
  iterations = 4,
): CollisionResolveResult {
  // Expand query slightly so separation iterations that push the circle
  // still see nearby walls.
  const candidates = index.query(body.position, body.radius * 4 + 2);
  return resolveCircleAgainstFootprints(body, candidates, iterations);
}

export function moveCircleWithIndexedCollisions(
  body: CollisionBody,
  desiredDelta: Vec2,
  index: CollisionSpatialIndex,
  options?: {
    maxStepDistance?: number;
    separationIterations?: number;
  },
): CollisionResolveResult {
  const end = {
    x: body.position.x + desiredDelta.x,
    z: body.position.z + desiredDelta.z,
  };
  const travel = Math.hypot(desiredDelta.x, desiredDelta.z);
  const radius = body.radius;
  const candidates = index.querySegment(
    body.position,
    end,
    radius * 4 + Math.max(2, travel),
  );
  return moveCircleWithCollisions(body, desiredDelta, candidates, options);
}
