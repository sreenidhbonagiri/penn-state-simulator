import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { loadPublicTerrain } from './helpers/loadTerrain';

// Checkpoint H: trees are one BatchedMesh per 256 m chunk for trunks, crowns
// and far crowns (every canopy kind in it), instead of an InstancedMesh per
// chunk and kind.
describe('batched trees', () => {
  it('draws each chunk with one trunk, crown and far-crown batch holding every tree', async () => {
    const { generateVegetation } = await import('../src/world/campus/VegetationGenerator');
    const { createCampusMaterials } = await import('../src/world/materials');
    const terrain = new TerrainSampler(loadPublicTerrain());
    // A wood straddling the x = -256 chunk line, plus mapped trees of several kinds.
    const square = [[-300, -1000], [-210, -1000], [-210, -940], [-300, -940]];
    const data = {
      trees: [],
      areas: [],
      gisSurfaces: { classOrder: [], polygons: [{ c: 'wood', o: square, h: [] }], lines: [], walls: [], suppress: { roads: [], paths: [] } },
    } as never;
    const r = generateVegetation(data, createCampusMaterials(), [], terrain);
    expect(r.treeCount).toBeGreaterThan(30);

    const byRole: Record<string, THREE.BatchedMesh[]> = { TreeTrunks: [], TreeCanopies: [], TreeFarCanopies: [] };
    r.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) throw new Error(`instanced tree mesh left: ${o.name}`);
      if (!(o instanceof THREE.BatchedMesh)) return;
      const role = o.name.split('_')[0]!;
      byRole[role]!.push(o);
    });
    for (const [role, meshes] of Object.entries(byRole)) {
      // Two chunks, one batch each.
      expect(meshes.length, role).toBe(2);
      expect(new Set(meshes.map((m) => m.userData.chunkKey)).size).toBe(2);
      expect(meshes.reduce((s, m) => s + m.instanceCount, 0), role).toBe(r.treeCount);
      for (const m of meshes) {
        expect(m.castShadow).toBe(true);
        expect(m.perObjectFrustumCulled).toBe(true);
      }
    }
    expect(byRole.TreeFarCanopies!.every((m) => !m.visible)).toBe(true);
    // Crowns and far crowns stand in the same place for each tree.
    const near = byRole.TreeCanopies![0]!;
    const far = byRole.TreeFarCanopies!.find((m) => m.userData.chunkKey === near.userData.chunkKey)!;
    const a = new THREE.Matrix4();
    const b = new THREE.Matrix4();
    for (let i = 0; i < near.instanceCount; i++) {
      near.getMatrixAt(i, a);
      far.getMatrixAt(i, b);
      expect(a.equals(b)).toBe(true);
    }
    // Each tree keeps its own tint.
    const c = new THREE.Color();
    const tints = new Set<string>();
    for (let i = 0; i < near.instanceCount; i++) tints.add(near.getColorAt(i, c).getHexString());
    expect(tints.size).toBeGreaterThan(near.instanceCount / 2);
  });
});
