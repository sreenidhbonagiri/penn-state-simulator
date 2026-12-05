import type { TerrainGrid } from './TerrainData';

/**
 * Samples local terrain Y using the same triangle split as TerrainGenerator,
 * so gameplay grounding agrees with the rendered mesh.
 *
 * Each cell is split along the diagonal (ix+1,iz) → (ix,iz+1), i.e. tx + tz = 1.
 */
export class TerrainSampler {
  readonly grid: TerrainGrid;

  constructor(grid: TerrainGrid) {
    this.grid = grid;
  }

  get bounds() {
    return this.grid.meta.boundsLocal;
  }

  contains(x: number, z: number): boolean {
    const b = this.bounds;
    return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
  }

  heightAtIndex(ix: number, iz: number): number {
    const { width, height } = this.grid.meta;
    const cx = Math.min(Math.max(ix, 0), width - 1);
    const cz = Math.min(Math.max(iz, 0), height - 1);
    return this.grid.heights[cz * width + cx]!;
  }

  /**
   * Local ground elevation (Y) at XZ. Clamps to the grid edge outside bounds.
   */
  sample(x: number, z: number): number {
    const { spacingMeters: spacing, width, height, originLocal } = this.grid.meta;
    const fx = (x - originLocal.x) / spacing;
    const fz = (z - originLocal.z) / spacing;

    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;

    const x0 = Math.min(Math.max(ix, 0), width - 1);
    const z0 = Math.min(Math.max(iz, 0), height - 1);
    const x1 = Math.min(x0 + 1, width - 1);
    const z1 = Math.min(z0 + 1, height - 1);

    const h00 = this.heightAtIndex(x0, z0);
    const h10 = this.heightAtIndex(x1, z0);
    const h01 = this.heightAtIndex(x0, z1);
    const h11 = this.heightAtIndex(x1, z1);

    // Outside the nominal grid: clamp to nearest edge height.
    if (ix < 0 || iz < 0 || ix >= width - 1 || iz >= height - 1) {
      // Still interpolate within the edge cell using clamped indices.
      if (tx + tz < 1) {
        return h00 * (1 - tx - tz) + h10 * tx + h01 * tz;
      }
      return h11 * (tx + tz - 1) + h01 * (1 - tx) + h10 * (1 - tz);
    }

    // Match mesh triangulation: diagonal h10—h01 (tx + tz = 1).
    // Lower-left triangle when tx + tz <= 1: (h00, h10, h01)
    // Upper-right otherwise: (h10, h11, h01)
    if (tx + tz <= 1) {
      return h00 * (1 - tx - tz) + h10 * tx + h01 * tz;
    }
    return h10 * (1 - tz) + h11 * (tx + tz - 1) + h01 * (1 - tx);
  }

  /** Vertex normal TerrainGenerator writes at grid (ix, iz) (central differences). */
  private gridNormal(ix: number, iz: number): [number, number, number] {
    const s = this.grid.meta.spacingMeters;
    const nx = this.heightAtIndex(ix - 1, iz) - this.heightAtIndex(ix + 1, iz);
    const ny = 2 * s;
    const nz = this.heightAtIndex(ix, iz - 1) - this.heightAtIndex(ix, iz + 1);
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  /**
   * The rendered terrain's interpolated (smooth) normal at XZ: grid vertex
   * normals blended with the same triangle split as sample(). Surfaces draped
   * with this shade continuously with the terrain under them.
   */
  sampleMeshNormal(x: number, z: number): [number, number, number] {
    const { spacingMeters: spacing, width, height, originLocal } = this.grid.meta;
    const fx = Math.min(Math.max((x - originLocal.x) / spacing, 0), width - 1.000001);
    const fz = Math.min(Math.max((z - originLocal.z) / spacing, 0), height - 1.000001);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    let w: Array<[number, [number, number, number]]>;
    if (tx + tz <= 1) {
      w = [
        [1 - tx - tz, this.gridNormal(ix, iz)],
        [tx, this.gridNormal(ix + 1, iz)],
        [tz, this.gridNormal(ix, iz + 1)],
      ];
    } else {
      w = [
        [1 - tz, this.gridNormal(ix + 1, iz)],
        [tx + tz - 1, this.gridNormal(ix + 1, iz + 1)],
        [1 - tx, this.gridNormal(ix, iz + 1)],
      ];
    }
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (const [k, n] of w) {
      nx += k * n[0];
      ny += k * n[1];
      nz += k * n[2];
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  sampleNormal(x: number, z: number, epsilon = 0.75): { x: number; y: number; z: number } {
    const hL = this.sample(x - epsilon, z);
    const hR = this.sample(x + epsilon, z);
    const hD = this.sample(x, z - epsilon);
    const hU = this.sample(x, z + epsilon);
    const nx = hL - hR;
    const ny = 2 * epsilon;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    return { x: nx / len, y: ny / len, z: nz / len };
  }

  sampleFootprintBase(outer: number[][]): number {
    if (outer.length === 0) {
      return 0;
    }
    let minY = Number.POSITIVE_INFINITY;
    for (const point of outer) {
      const y = this.sample(point[0]!, point[1]!);
      if (y < minY) minY = y;
    }
    // Also sample centroid for robustness on concave footprints.
    let cx = 0;
    let cz = 0;
    for (const point of outer) {
      cx += point[0]!;
      cz += point[1]!;
    }
    cx /= outer.length;
    cz /= outer.length;
    minY = Math.min(minY, this.sample(cx, cz));
    return Number.isFinite(minY) ? minY : 0;
  }
}

export function createFlatSampler(y = 0): TerrainSampler {
  const grid = {
    meta: {
      version: 1,
      schema: 'terrain-grid-v1',
      regionId: 'flat',
      encoding: 'int16_cm' as const,
      quantizationMeters: 0.01,
      spacingMeters: 1,
      width: 2,
      height: 2,
      originLocal: { x: -1e6, z: -1e6 },
      boundsLocal: { minX: -1e6, maxX: 1e6, minZ: -1e6, maxZ: 1e6 },
      referenceElevationMeters: 0,
      localElevationRangeMeters: { min: y, max: y },
      files: {
        heights: 'flat',
        byteOrder: 'little-endian' as const,
        dtype: 'int16' as const,
      },
    },
    heights: new Float32Array([y, y, y, y]),
  };
  return new TerrainSampler(grid);
}
