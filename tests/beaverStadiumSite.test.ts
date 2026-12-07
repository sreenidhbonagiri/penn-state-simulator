import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validateWorldData } from '../src/data/loadWorldData';
import worldJson from '../public/data/world.json';
import type { WorldData } from '../src/data/WorldData';
import { createArchitectureMaterials } from '../src/world/campus/architecture/MaterialPalette';
import { resolveBuildingStyle } from '../src/world/campus/architecture/StyleRegistry';
import { createBeaverStadiumLandmark } from '../src/world/campus/landmarks/BeaverStadium';
import {
  STADIUM_FIELD_FRAME,
  clearConstructionSites,
  constructionSiteRings,
} from '../src/data/campusCorrections';

const world = validateWorldData(worldJson);
const stadium = world.buildings.find((b) => b.id === 'r1637058')!;
const { cx, cz, U, V } = STADIUM_FIELD_FRAME;
const toWorld = (u: number, v: number): [number, number] => [cx + u * U[0] + v * V[0], cz + u * U[1] + v * V[1]];

function topHit(root: THREE.Object3D, x: number, z: number): number {
  root.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(x, 400, z), new THREE.Vector3(0, -1, 0));
  const hit = ray.intersectObject(root, true)[0];
  return hit ? hit.point.y : -Infinity;
}

describe('Beaver Stadium at the spring 2025 reference date', () => {
  const r = createBeaverStadiumLandmark(stadium, resolveBuildingStyle(stadium), 0, 2, createArchitectureMaterials(), () => 0);

  it('fences the West site where the imagery puts it (same frame as the stadium)', () => {
    const ring = constructionSiteRings()[0]!;
    expect(r.colliders).toHaveLength(ring.length - 1);
    r.colliders.forEach((c, i) => {
      // Each collider is a thin strip along one fence run.
      const mid = (k: number, l: number) => [(c.ring[k]![0] + c.ring[l]![0]) / 2, (c.ring[k]![1] + c.ring[l]![1]) / 2];
      const a = mid(0, 3);
      const b = mid(1, 2);
      expect(Math.hypot(a[0]! - ring[i]![0], a[1]! - ring[i]![1])).toBeLessThan(0.5);
      expect(Math.hypot(b[0]! - ring[i + 1]![0], b[1]! - ring[i + 1]![1])).toBeLessThan(0.5);
    });
  });

  it('has no press box: the West side tops out at the new steel, the East suites stay', () => {
    const field = topHit(r.group, ...toWorld(0, 0));
    // Former press box (v 88-97, Fy + 37) is now tower steel no higher than Fy + 25.
    for (const u of [-30, 0, 20]) {
      expect(topHit(r.group, ...toWorld(u, 92)) - field).toBeLessThan(25.5);
    }
    // The East upper deck and suites are untouched.
    expect(topHit(r.group, ...toWorld(0, -80)) - field).toBeGreaterThan(30);
  });

  it('clears trees, props and ground polygons inside the site and keeps those outside', () => {
    const [ix, iz] = toWorld(0, 140);
    const [ox, oz] = toWorld(0, 220);
    const tree = (id: string, x: number, z: number) => ({ id, osmType: 'node' as const, osmId: 1, x, z, height: 9, heightSource: 'x', tags: {} });
    const data = {
      trees: [tree('in', ix, iz), tree('out', ox, oz)],
      props: [{ k: 'bollard' as const, x: ix, z: iz }, { k: 'bollard' as const, x: ox, z: oz }],
      lidar: { coverage: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, buildings: {}, trees: {}, treetops: [[ix, iz, 9, 3], [ox, oz, 9, 3]] },
      gisSurfaces: {
        classOrder: [],
        polygons: [
          { c: 'lot', o: [[ix - 5, iz - 5], [ix + 5, iz - 5], [ix + 5, iz + 5], [ix - 5, iz + 5]], h: [] },
          { c: 'lot', o: [[ox - 5, oz - 5], [ox + 5, oz - 5], [ox + 5, oz + 5], [ox - 5, oz + 5]], h: [] },
        ],
        lines: [],
        walls: [],
        suppress: { roads: [], paths: [] },
      },
    } as unknown as WorldData;
    expect(clearConstructionSites(data)).toBe(4);
    expect(data.trees.map((t) => t.id)).toEqual(['out']);
    expect(data.props).toHaveLength(1);
    expect(data.lidar!.treetops).toHaveLength(1);
    expect(data.gisSurfaces!.polygons).toHaveLength(1);
  });
});
