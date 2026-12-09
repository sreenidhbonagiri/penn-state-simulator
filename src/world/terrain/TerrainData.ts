export const TERRAIN_SCHEMA_VERSION = 1;

export interface TerrainMeta {
  version: number;
  schema: string;
  regionId: string;
  encoding: 'int16_cm';
  /**
   * 'gradient': terrain.bin holds residuals r = v - left - up + upleft (zero
   * padding) of the Int16 cm grid, so it compresses about twice as well;
   * absent: the cm values themselves. See tools/geo/terrain_codec.py.
   */
  predictor?: 'gradient';
  quantizationMeters: number;
  spacingMeters: number;
  width: number;
  height: number;
  originLocal: { x: number; z: number };
  boundsLocal: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
  };
  referenceElevationMeters: number;
  localElevationRangeMeters: { min: number; max: number };
  absoluteElevationRangeMeters?: { min: number; max: number };
  verticalDatum?: string;
  files: {
    heights: string;
    byteOrder: 'little-endian';
    dtype: 'int16';
    layout?: string;
  };
  attribution?: { text: string; url: string };
  source?: Record<string, unknown>;
}

export interface TerrainGrid {
  meta: TerrainMeta;
  /** Row-major local heights in meters, length width*height. */
  heights: Float32Array;
}

export class TerrainDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TerrainDataError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateTerrainMeta(input: unknown): TerrainMeta {
  if (!isObject(input)) {
    throw new TerrainDataError('Terrain meta must be an object');
  }
  if (input.version !== TERRAIN_SCHEMA_VERSION) {
    throw new TerrainDataError(
      `Unsupported terrain schema version ${String(input.version)}`,
    );
  }
  if (input.encoding !== 'int16_cm') {
    throw new TerrainDataError(`Unsupported terrain encoding ${String(input.encoding)}`);
  }
  if (input.predictor !== undefined && input.predictor !== 'gradient') {
    throw new TerrainDataError(`Unsupported terrain predictor ${String(input.predictor)}`);
  }
  for (const key of [
    'spacingMeters',
    'width',
    'height',
    'quantizationMeters',
    'referenceElevationMeters',
  ] as const) {
    if (typeof input[key] !== 'number') {
      throw new TerrainDataError(`terrain.${key} must be a number`);
    }
  }
  if (!isObject(input.originLocal) || !isObject(input.boundsLocal) || !isObject(input.files)) {
    throw new TerrainDataError('terrain meta missing origin/bounds/files');
  }
  return input as unknown as TerrainMeta;
}

export function decodeTerrainHeights(
  meta: TerrainMeta,
  binary: ArrayBuffer,
): Float32Array {
  const expected = meta.width * meta.height * 2;
  if (binary.byteLength !== expected) {
    throw new TerrainDataError(
      `terrain.bin size ${binary.byteLength} != expected ${expected}`,
    );
  }
  const view = new DataView(binary);
  const heights = new Float32Array(meta.width * meta.height);
  const q = meta.quantizationMeters;
  if (meta.predictor === 'gradient') {
    // Undo the predictor in integer cm (exact): v = r + left + up - upleft.
    const { width, height } = meta;
    let prev = new Int32Array(width);
    let row = new Int32Array(width);
    for (let z = 0; z < height; z++) {
      let left = 0;
      let upLeft = 0;
      for (let x = 0; x < width; x++) {
        const i = z * width + x;
        const up = prev[x]!;
        const v = view.getInt16(i * 2, true) + left + up - upLeft;
        row[x] = v;
        heights[i] = v * q;
        left = v;
        upLeft = up;
      }
      [prev, row] = [row, prev];
    }
    return heights;
  }
  for (let i = 0; i < heights.length; i++) {
    heights[i] = view.getInt16(i * 2, true) * q;
  }
  return heights;
}

export async function loadTerrainGrid(
  metaUrl = '/data/terrain.json',
  binUrl = '/data/terrain.bin',
): Promise<TerrainGrid> {
  const metaResponse = await fetch(metaUrl);
  if (!metaResponse.ok) {
    throw new TerrainDataError(
      `Failed to fetch ${metaUrl}: ${metaResponse.status} ${metaResponse.statusText}`,
    );
  }
  const meta = validateTerrainMeta(await metaResponse.json());
  const heightsUrl = binUrl;
  const binResponse = await fetch(heightsUrl);
  if (!binResponse.ok) {
    throw new TerrainDataError(
      `Failed to fetch ${heightsUrl}: ${binResponse.status} ${binResponse.statusText}`,
    );
  }
  const heights = decodeTerrainHeights(meta, await binResponse.arrayBuffer());
  return { meta, heights };
}

export function createFlatTerrainGrid(
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  spacing = 4,
): TerrainGrid {
  const width = Math.floor((bounds.maxX - bounds.minX) / spacing) + 1;
  const height = Math.floor((bounds.maxZ - bounds.minZ) / spacing) + 1;
  const meta: TerrainMeta = {
    version: TERRAIN_SCHEMA_VERSION,
    schema: 'terrain-grid-v1',
    regionId: 'flat',
    encoding: 'int16_cm',
    quantizationMeters: 0.01,
    spacingMeters: spacing,
    width,
    height,
    originLocal: { x: bounds.minX, z: bounds.minZ },
    boundsLocal: { ...bounds },
    referenceElevationMeters: 0,
    localElevationRangeMeters: { min: 0, max: 0 },
    files: {
      heights: 'flat',
      byteOrder: 'little-endian',
      dtype: 'int16',
    },
  };
  return { meta, heights: new Float32Array(width * height) };
}
