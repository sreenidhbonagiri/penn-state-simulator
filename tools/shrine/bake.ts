/**
 * Bake the Nittany Lion Shrine sculpture (src/world/campus/shrine/lionSculpt.ts)
 * into public/data/shrine-lion.bin. Run after changing the sculpt:
 *
 *   npx vite-node tools/shrine/bake.ts
 */
import { writeFileSync } from 'node:fs';
import { blockSdf, encodeSculpt, lionBodySdf, lionHeadSdf, lionSdf, meshSdf, SCULPT_BOXES } from '../../src/world/campus/shrine/lionSculpt';

const LION_CELL = Number(process.env.LION_CELL ?? 0.024);
const BLOCK_CELL = Number(process.env.BLOCK_CELL ?? 0.04);
const HEAD_CELL = Number(process.env.HEAD_CELL ?? 0.009);

const t0 = performance.now();
// Body and head share the whole lion's normals, so the join does not show.
const lion = meshSdf(lionBodySdf, SCULPT_BOXES.lion, LION_CELL, lionSdf);
const head = meshSdf(lionHeadSdf, SCULPT_BOXES.head, HEAD_CELL, lionSdf);
const t1 = performance.now();
const block = meshSdf(blockSdf, SCULPT_BOXES.block, BLOCK_CELL);
const t2 = performance.now();
const bytes = encodeSculpt([block, lion, head]);
const out = process.argv[2] ?? 'public/data/shrine-lion.bin';
writeFileSync(out, bytes);
const tris = (m: { indices: Uint32Array }) => m.indices.length / 3;
console.log(
  `lion ${lion.positions.length / 3} verts ${tris(lion)} tris (${((t1 - t0) / 1000).toFixed(1)} s), ` +
    `block ${block.positions.length / 3} verts ${tris(block)} tris (${((t2 - t1) / 1000).toFixed(1)} s), ` +
    `head ${head.positions.length / 3} verts ${tris(head)} tris, ${out} ${(bytes.byteLength / 1024).toFixed(0)} KiB`,
);
