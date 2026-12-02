import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decodeTerrainHeights,
  validateTerrainMeta,
  type TerrainGrid,
} from '../../src/world/terrain/TerrainData';

export function loadPublicTerrain(): TerrainGrid {
  const root = resolve(__dirname, '../..');
  const meta = validateTerrainMeta(
    JSON.parse(readFileSync(resolve(root, 'public/data/terrain.json'), 'utf8')),
  );
  const bin = readFileSync(resolve(root, 'public/data/terrain.bin'));
  const heights = decodeTerrainHeights(
    meta,
    bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  );
  return { meta, heights };
}
