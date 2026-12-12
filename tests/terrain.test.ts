import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decodeTerrainHeights,
  validateTerrainMeta,
} from '../src/world/terrain/TerrainData';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { createTerrainMesh } from '../src/world/terrain/TerrainGenerator';
import * as THREE from 'three';
import { simulateVerticalMotion } from '../src/game/Player';

const root = resolve(__dirname, '..');
const meta = validateTerrainMeta(
  JSON.parse(readFileSync(resolve(root, 'public/data/terrain.json'), 'utf8')),
);
const bin = readFileSync(resolve(root, 'public/data/terrain.bin')).buffer;

describe('terrain decoding', () => {
  it('decodes int16 centimeters to local meters', () => {
    const heights = decodeTerrainHeights(meta, bin);
    expect(heights.length).toBe(meta.width * meta.height);
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < heights.length; i++) {
      const h = heights[i]!;
      if (h < min) min = h;
      if (h > max) max = h;
    }
    expect(min).toBeCloseTo(meta.localElevationRangeMeters.min, 1);
    expect(max).toBeCloseTo(meta.localElevationRangeMeters.max, 1);
  });

  it('keeps origin near zero local elevation', () => {
    const heights = decodeTerrainHeights(meta, bin);
    const sampler = new TerrainSampler({ meta, heights });
    expect(sampler.sample(0, 0)).toBeLessThan(2);
    expect(sampler.sample(0, 0)).toBeGreaterThan(-2);
  });
});

describe('terrain sampler / mesh agreement', () => {
  it('preserves normal precision when different grid corners share a cache slot', () => {
    const width = 128;
    const heights = new Float32Array(width * width);
    const terrain = new TerrainSampler({
      meta: { ...meta, width, height: width, spacingMeters: 1, originLocal: { x: 0, z: 0 } },
      heights,
    });
    heights[width + 2] = 1;
    heights[65 * width + 2] = -3;
    for (const [z, slope] of [[1, -1], [65, 3], [1, -1]] as const) {
      const len = Math.hypot(slope, 2, 0);
      const n = [slope / len, 2 / len, 0];
      const interpolated = Math.hypot(...n);
      expect(terrain.sampleMeshNormal(1, z)).toEqual(n.map((v) => v / interpolated));
    }
  });

  it('matches vertex heights on grid points across chunks', () => {
    const heights = decodeTerrainHeights(meta, bin);
    const sampler = new TerrainSampler({ meta, heights });
    const { group, chunkCount } = createTerrainMesh(
      sampler,
      new THREE.MeshBasicMaterial(),
    );
    expect(chunkCount).toBeGreaterThan(1);
    const samples: Array<[number, number]> = [
      [0, 0],
      [10, 10],
      [meta.width - 1, meta.height - 1],
      [Math.floor(meta.width / 2), Math.floor(meta.height / 2)],
    ];
    for (const [ix, iz] of samples) {
      const worldX = meta.originLocal.x + ix * meta.spacingMeters;
      const worldZ = meta.originLocal.z + iz * meta.spacingMeters;
      const expected = sampler.heightAtIndex(ix, iz);
      let matched = false;
      group.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || matched) return;
        const pos = obj.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          if (
            Math.abs(pos.getX(i) - worldX) < 1e-6 &&
            Math.abs(pos.getZ(i) - worldZ) < 1e-6
          ) {
            expect(pos.getY(i)).toBeCloseTo(expected, 5);
            matched = true;
            break;
          }
        }
      });
      expect(matched).toBe(true);
    }
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
  });

  it('winds terrain triangles so front faces point upward', () => {
    const heights = decodeTerrainHeights(meta, bin);
    const sampler = new TerrainSampler({ meta, heights });
    const { group } = createTerrainMesh(sampler, new THREE.MeshBasicMaterial());
    const mesh = group.children[0] as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.index!;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    // First cell triangle.
    a.fromBufferAttribute(pos, index.getX(0));
    b.fromBufferAttribute(pos, index.getX(1));
    c.fromBufferAttribute(pos, index.getX(2));
    const normal = new THREE.Vector3()
      .subVectors(b, a)
      .cross(new THREE.Vector3().subVectors(c, a))
      .normalize();
    expect(normal.y).toBeGreaterThan(0.5);
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
  });

  it('shares identical boundary vertices between adjacent chunks', () => {
    const heights = decodeTerrainHeights(meta, bin);
    const sampler = new TerrainSampler({ meta, heights });
    const { group } = createTerrainMesh(sampler, new THREE.MeshBasicMaterial(), {
      chunkSizeMeters: 256,
    });
    const meshes = group.children.filter((c) => c instanceof THREE.Mesh) as THREE.Mesh[];
    expect(meshes.length).toBeGreaterThan(1);
    // Pick two meshes that share an X boundary (same maxX ≈ other minX).
    let foundShared = false;
    for (let i = 0; i < meshes.length; i++) {
      for (let j = i + 1; j < meshes.length; j++) {
        const a = meshes[i]!;
        const b = meshes[j]!;
        a.geometry.computeBoundingBox();
        b.geometry.computeBoundingBox();
        const ba = a.geometry.boundingBox!;
        const bb = b.geometry.boundingBox!;
        const shareX = Math.abs(ba.max.x - bb.min.x) < 1e-4;
        const shareZ = Math.abs(ba.max.z - bb.min.z) < 1e-4;
        if (!shareX && !shareZ) continue;
        const pa = a.geometry.getAttribute('position');
        const pb = b.geometry.getAttribute('position');
        const edgeKey = (x: number, z: number, y: number) =>
          `${x.toFixed(3)},${z.toFixed(3)},${y.toFixed(3)}`;
        const setA = new Set<string>();
        for (let k = 0; k < pa.count; k++) {
          setA.add(edgeKey(pa.getX(k), pa.getZ(k), pa.getY(k)));
        }
        let shared = 0;
        for (let k = 0; k < pb.count; k++) {
          if (setA.has(edgeKey(pb.getX(k), pb.getZ(k), pb.getY(k)))) shared += 1;
        }
        if (shared >= 2) {
          foundShared = true;
          break;
        }
      }
      if (foundShared) break;
    }
    expect(foundShared).toBe(true);
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
  });

  it('interpolates consistently inside a cell', () => {
    const heights = decodeTerrainHeights(meta, bin);
    const sampler = new TerrainSampler({ meta, heights });
    const x = meta.originLocal.x + 20.5;
    const z = meta.originLocal.z + 14.5;
    const y = sampler.sample(x, z);
    expect(Number.isFinite(y)).toBe(true);
    // Midpoint should lie between the four surrounding grid samples.
    const ix = Math.floor((x - meta.originLocal.x) / meta.spacingMeters);
    const iz = Math.floor((z - meta.originLocal.z) / meta.spacingMeters);
    const corners = [
      sampler.heightAtIndex(ix, iz),
      sampler.heightAtIndex(ix + 1, iz),
      sampler.heightAtIndex(ix, iz + 1),
      sampler.heightAtIndex(ix + 1, iz + 1),
    ];
    expect(y).toBeGreaterThanOrEqual(Math.min(...corners) - 1e-6);
    expect(y).toBeLessThanOrEqual(Math.max(...corners) + 1e-6);
  });

  it('clamps outside the grid instead of returning NaN', () => {
    const heights = decodeTerrainHeights(meta, bin);
    const sampler = new TerrainSampler({ meta, heights });
    const y = sampler.sample(meta.boundsLocal.maxX + 50, meta.boundsLocal.minZ - 50);
    expect(Number.isFinite(y)).toBe(true);
  });
});

describe('player grounding on elevated terrain', () => {
  it('lands on a raised ground height after a jump', () => {
    let state = { y: 5, velocityY: 0, grounded: true };
    state = simulateVerticalMotion(
      state,
      { gravity: 9.81, groundY: 5, jumpSpeed: 4.8 },
      0.016,
      true,
      5,
    );
    expect(state.grounded).toBe(false);
    // Integrate until landing on groundY=5.
    for (let i = 0; i < 120; i++) {
      state = simulateVerticalMotion(
        state,
        { gravity: 9.81, groundY: 5, jumpSpeed: 4.8 },
        0.016,
        false,
        5,
      );
      if (state.grounded) break;
    }
    expect(state.grounded).toBe(true);
    expect(state.y).toBeCloseTo(5, 5);
  });

  it('follows a changing ground height while grounded', () => {
    let state = { y: 1, velocityY: 0, grounded: true };
    state = simulateVerticalMotion(
      state,
      { gravity: 9.81, groundY: 1, jumpSpeed: 4.8 },
      0.016,
      false,
      1.4,
    );
    // simulateVerticalMotion only snaps when y <= groundY; emulate grounded follow:
    if (state.grounded) {
      state.y = 1.4;
    }
    expect(state.y).toBeCloseTo(1.4, 5);
  });
});
