import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AutoQuality, AUTO_MIN_SCALE, loadAutoState, saveAutoState } from '../src/game/AutoQuality';
import { splitMeshByGrid } from '../src/world/chunk/splitByGrid';
import { createTerrainMesh, updateTerrainLod, TERRAIN_LOD_DISTANCES } from '../src/world/terrain/TerrainGenerator';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import type { TerrainGrid } from '../src/world/terrain/TerrainData';

const frames = (q: AutoQuality, ms: number, seconds: number) => {
  const changes = [];
  for (let t = 0; t < seconds; t += ms / 1000) {
    const c = q.update(ms / 1000);
    if (c) changes.push(c);
  }
  return changes;
};

describe('auto quality', () => {
  it('lowers resolution first, then the preset, when frames are slow', () => {
    const q = new AutoQuality({ preset: 'high', scale: 1 });
    frames(q, 25, 3.2);
    expect(q.state.preset).toBe('high');
    expect(q.state.scale).toBeCloseTo(0.7);
    frames(q, 25, 3);
    expect(q.state.preset).toBe('medium');
    frames(q, 40, 30);
    expect(q.state.preset).toBe('low');
    expect(q.state.scale).toBeGreaterThanOrEqual(AUTO_MIN_SCALE - 1e-9);
  });

  it('steps back up after a calm spell, but not straight back to a level that was too slow', () => {
    const q = new AutoQuality({ preset: 'high', scale: 0.8 });
    expect(frames(q, 16.7, 4.5).at(-1)).toEqual({ preset: 'high', scale: 0.9 });
    frames(q, 30, 0.55); // 0.9 too slow -> back to 0.8, 0.9 blocked
    expect(q.state.scale).toBeCloseTo(0.8);
    frames(q, 16.7, 10);
    expect(q.state.scale).toBeCloseTo(0.8);
    frames(q, 16.7, 30);
    expect(q.state.scale).toBeGreaterThan(0.85);
  });

  it('ignores hitches and remembers its level', () => {
    const q = new AutoQuality();
    expect(q.update(0.5)).toBeNull();
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadAutoState(storage)).toEqual({ preset: 'high', scale: 1 });
    saveAutoState({ preset: 'medium', scale: 0.7 }, storage);
    expect(loadAutoState(storage)).toEqual({ preset: 'medium', scale: 0.7 });
  });
});

describe('surface splitting', () => {
  it('splits a wide mesh into culled cells without losing triangles', () => {
    const geo = new THREE.PlaneGeometry(1000, 600, 50, 30);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    mesh.name = 'Paths';
    const before = geo.index!.count / 3;
    const pieces = splitMeshByGrid(mesh, 256) as THREE.Mesh[];
    expect(pieces.length).toBeGreaterThan(6);
    expect(pieces.reduce((n, p) => n + p.geometry.index!.count / 3, 0)).toBe(before);
    for (const p of pieces) {
      expect(p.name).toBe('Paths');
      expect(p.geometry.boundingSphere!.radius).toBeLessThan(256);
    }
    const small = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), mesh.material);
    expect(splitMeshByGrid(small, 256)).toEqual([small]);
  });
});

describe('terrain LOD', () => {
  it('uses coarse chunks far away and full detail near, with matching heights at the samples', () => {
    const width = 257;
    const height = 129;
    const heights = new Float32Array(width * height);
    for (let iz = 0; iz < height; iz++) for (let ix = 0; ix < width; ix++) heights[iz * width + ix] = Math.sin(ix * 0.05) * 4 + iz * 0.02;
    const grid = {
      meta: {
        version: 1, schema: 'terrain-grid-v1', regionId: 't', encoding: 'int16_cm', quantizationMeters: 0.01,
        spacingMeters: 8, width, height, originLocal: { x: 0, z: 0 },
        boundsLocal: { minX: 0, maxX: 2048, minZ: 0, maxZ: 1024 }, referenceElevationMeters: 0,
        localElevationRangeMeters: { min: -10, max: 10 },
        files: { heights: 't', byteOrder: 'little-endian', dtype: 'int16' },
      },
      heights,
    } as unknown as TerrainGrid;
    const terrain = createTerrainMesh(new TerrainSampler(grid), new THREE.MeshBasicMaterial(), { chunkSizeMeters: 256 });
    updateTerrainLod(terrain.group, 0, 0);
    const lods = terrain.group.children.map((c) => c.userData.lod as number);
    expect(lods[0]).toBe(0);
    expect(Math.max(...lods)).toBe(2);
    const far = terrain.group.children.find((c) => c.userData.lod === 2) as THREE.Mesh;
    const full = (far.userData.lods as THREE.BufferGeometry[])[0]!;
    expect(far.geometry.index!.count).toBeLessThan(full.index!.count / 8);
    // Coarse vertices sit exactly on full-resolution samples.
    const p = far.geometry.getAttribute('position');
    const sampler = new TerrainSampler(grid);
    for (let i = 0; i < 20; i++) expect(p.getY(i)).toBeCloseTo(sampler.sample(p.getX(i), p.getZ(i)), 3);
    expect(TERRAIN_LOD_DISTANCES[0]).toBeGreaterThan(200);
  });
});
