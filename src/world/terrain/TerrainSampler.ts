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

    const h00 = this.grid.heights[z0 * width + x0]!;
    const h10 = this.grid.heights[z0 * width + x1]!;
    const h01 = this.grid.heights[z1 * width + x0]!;
    const h11 = this.grid.heights[z1 * width + x1]!;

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
    // Same weights, corners and summation order as the blend always used,
    // without the per-call arrays (draping calls this for every vertex).
    const acc = this.normalAcc;
    acc[0] = 0;
    acc[1] = 0;
    acc[2] = 0;
    if (tx + tz <= 1) {
      this.addGridNormal(1 - tx - tz, ix, iz);
      this.addGridNormal(tx, ix + 1, iz);
      this.addGridNormal(tz, ix, iz + 1);
    } else {
      this.addGridNormal(1 - tz, ix + 1, iz);
      this.addGridNormal(tx + tz - 1, ix + 1, iz + 1);
      this.addGridNormal(1 - tx, ix, iz + 1);
    }
    const len = Math.hypot(acc[0], acc[1], acc[2]) || 1;
    return [acc[0] / len, acc[1] / len, acc[2] / len];
  }

  private readonly normalAcc: [number, number, number] = [0, 0, 0];

  // Draped polygons repeatedly touch the same corners of the immutable grid.
  // A bounded cache avoids allocating a second campus-sized grid. Keep doubles
  // so neither normal interpolation nor the final float32 rounding changes.
  private readonly normalCache = new Float64Array(8192 * 4);

  private addGridNormal(k: number, ix: number, iz: number): void {
    if (k === 0) return;
    const key = iz * this.grid.meta.width + ix + 1; // zero marks empty slots
    const cache = this.normalCache;
    const slot = (key & 8191) * 4;
    if (cache[slot] !== key) {
      const nx = this.heightAtIndex(ix - 1, iz) - this.heightAtIndex(ix + 1, iz);
      const ny = 2 * this.grid.meta.spacingMeters;
      const nz = this.heightAtIndex(ix, iz - 1) - this.heightAtIndex(ix, iz + 1);
      const len = Math.hypot(nx, ny, nz) || 1;
      cache[slot] = key;
      cache[slot + 1] = nx / len;
      cache[slot + 2] = ny / len;
      cache[slot + 3] = nz / len;
    }
    const acc = this.normalAcc;
    acc[0] += k * cache[slot + 1]!;
    acc[1] += k * cache[slot + 2]!;
    acc[2] += k * cache[slot + 3]!;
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
