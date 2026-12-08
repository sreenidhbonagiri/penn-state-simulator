import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyLidarHeights, inLidarCoverage, parseLidarHeights } from '../src/data/lidarHeights';
import type { WorldBuilding, WorldData } from '../src/data/WorldData';
import { isHandBuiltLandmark } from '../src/world/CampusWorld';
import { pointInSolid, type PolygonFootprint } from '../src/world/Collision';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { loadPublicTerrain } from './helpers/loadTerrain';

const coverage = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };

function building(id: string, extra: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id,
    osmType: 'way',
    osmId: 1,
    name: null,
    building: 'university',
    height: 17.5,
    minHeight: 0,
    heightSource: 'building_type',
    levels: null,
    rawHeight: null,
    rawLevels: null,
    tags: {},
    isPart: false,
    parentId: null,
    hasParts: false,
    suppressExtrusion: false,
    footprint: { outer: [[0, 0], [10, 0], [10, 10], [0, 10]], holes: [] },
    ...extra,
  };
}

describe('lidar heights', () => {
  it('drops malformed entries and rejects a file without coverage', () => {
    expect(parseLidarHeights({ buildings: {} })).toBeNull();
    const p = parseLidarHeights({
      coverage,
      buildings: { a: 12.3, b: -1, c: 'x', d: 999 },
      trees: { t: [14, 3.2], u: [14], v: [80, 2] },
      treetops: [[1, 2, 9, 2], [1, 2, 'x', 2], [1, 2, 9]],
    })!;
    expect(p.buildings).toEqual({ a: 12.3 });
    expect(p.trees).toEqual({ t: [14, 3.2] });
    expect(p.treetops).toEqual([[1, 2, 9, 2]]);
    expect(inLidarCoverage(p, 0, 0)).toBe(true);
    expect(inLidarCoverage(p, 0, 150)).toBe(false);
  });

  it('measures ordinary buildings but leaves landmarks, canopies and low stacked parts', () => {
    const data = {
      buildings: [
        building('plain'),
        building('w431220608'), // Westgate (hand built)
        building('part', { parentId: 'r5760727', isPart: true }), // Millennium part
        building('w35026793'), // Old Main
        building('canopy', { building: 'roof' }),
        building('upper', { minHeight: 12 }),
        building('base', { parentId: 'tower', isPart: true }),
        building('top', { parentId: 'tower', isPart: true, minHeight: 10 }),
      ],
      trees: [{ id: 't', osmType: 'node', osmId: 1, x: 0, z: 0, height: 10, heightSource: 'default', tags: {} }],
      lidar: {
        coverage,
        buildings: { plain: 9.4, w431220608: 30, part: 30, w35026793: 30, canopy: 6, upper: 12.5, base: 38, top: 38 },
        trees: { t: [21.5, 5.5] },
        treetops: [],
      },
    } as unknown as WorldData;
    const r = applyLidarHeights(data, isHandBuiltLandmark);
    expect(r).toEqual({ buildings: 1, trees: 1 });
    const byId = Object.fromEntries(data.buildings.map((b) => [b.id, b]));
    expect(byId.plain!.height).toBe(9.4);
    expect(byId.plain!.heightSource).toBe('lidar');
    for (const id of ['w431220608', 'part', 'w35026793', 'canopy', 'upper', 'base', 'top']) expect(byId[id]!.height, id).toBe(17.5);
    expect(data.trees[0]).toMatchObject({ height: 21.5, crown: 5.5, heightSource: 'lidar' });
    // Idempotent.
    expect(applyLidarHeights(data, isHandBuiltLandmark)).toEqual({ buildings: 0, trees: 1 });
  });
});

describe('lidar trees', () => {
  const terrain = new TerrainSampler(loadPublicTerrain());

  it('plants surveyed crowns (not on roofs, trunks off paths), drops woods filler inside the survey and meets the measured top', async () => {
    const { generateVegetation } = await import('../src/world/campus/VegetationGenerator');
    const { createCampusMaterials } = await import('../src/world/materials');
    const square = (x: number, z: number, s: number) => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];
    const roof: PolygonFootprint = { id: 'b', vertices: square(-400, -1000, 30).map(([x, z]) => ({ x: x!, z: z! })) };
    const path: PolygonFootprint = { id: 'p', vertices: square(-350, -1000, 4).map(([x, z]) => ({ x: x!, z: z! })) };
    const data = {
      trees: [],
      areas: [],
      gisSurfaces: { classOrder: [], polygons: [{ c: 'wood', o: square(-300, -1000, 60), h: [] }], lines: [], walls: [], suppress: { roads: [], paths: [] } },
      lidar: {
        coverage: { minX: -500, maxX: 0, minZ: -1100, maxZ: -900 },
        buildings: {},
        trees: {},
        treetops: [
          [-390, -990, 12, 3], // on the roof
          [-348, -998, 12, 3], // on the path
          [-320, -980, 22.4, 5.2],
          [-280, -960, 8.1, 2.4],
        ],
      },
    } as never;
    const r = generateVegetation(data, createCampusMaterials(), [roof], terrain, [path]);
    // The roof crown is dropped; the crown over the 4 m path keeps its tree,
    // with the trunk found on the verge beside it (treeSiting.ts); the OPP
    // wood inside the survey gets no filler.
    expect(r.treeCount).toBe(3);
    expect(r.trunkColliders).toHaveLength(3);
    for (const c of r.trunkColliders) {
      const cx = c.vertices.reduce((a, v) => a + v.x, 0) / c.vertices.length;
      const cz = c.vertices.reduce((a, v) => a + v.z, 0) / c.vertices.length;
      expect(pointInSolid({ x: cx, z: cz }, path)).toBe(false);
      expect(pointInSolid({ x: cx, z: cz }, roof)).toBe(false);
    }
    // Each tree's crown top sits at the measured height above the ground.
    const tops: number[] = [];
    // Crowns are one BatchedMesh per chunk (every canopy kind in it), or an
    // InstancedMesh per chunk and kind with ?treebatch=0.
    const crowns: Array<{ m: THREE.Matrix4; box: THREE.Box3 }> = [];
    r.group.traverse((o) => {
      if (!o.name.startsWith('TreeCanopies')) return;
      if (o instanceof THREE.BatchedMesh) {
        for (let i = 0; i < o.instanceCount; i++) {
          const box = o.getBoundingBoxAt(o.getGeometryIdAt(i), new THREE.Box3())!;
          crowns.push({ m: o.getMatrixAt(i, new THREE.Matrix4()), box });
        }
      } else if (o instanceof THREE.InstancedMesh) {
        o.geometry.computeBoundingBox();
        for (let i = 0; i < o.count; i++) {
          const m = new THREE.Matrix4();
          o.getMatrixAt(i, m);
          crowns.push({ m, box: o.geometry.boundingBox!.clone() });
        }
      }
    });
    for (const { m, box } of crowns) {
      const top = new THREE.Vector3(0, box.max.y, 0).applyMatrix4(m);
      const p = new THREE.Vector3().setFromMatrixPosition(m);
      const g = terrain.sample(p.x, p.z);
      tops.push(top.y - g);
      // The crown keeps clear of a walker and the follow camera.
      const bottom = new THREE.Vector3(0, box.min.y, 0).applyMatrix4(m);
      expect(bottom.y - g).toBeGreaterThan(Math.min(3, 0.3 * (top.y - g)) - 0.15);
    }
    tops.sort((a, b) => a - b);
    expect(tops).toHaveLength(3);
    expect(tops[0]).toBeCloseTo(8.1, 0);
    expect(tops[1]).toBeCloseTo(12, 0);
    expect(tops[2]).toBeCloseTo(22.4, 0);
  });
});
