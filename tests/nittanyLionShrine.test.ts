import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blockTop, buildNittanyLionShrine, sculptureMeshes, SHRINE_CENTER, shrineToWorld } from '../src/world/campus/NittanyLionShrine';
import { decodeSculpt, encodeSculpt, lionSdf, blockSdf, meshSdf } from '../src/world/campus/shrine/lionSculpt';
import { pointInSolid } from '../src/world/Collision';

describe('Nittany Lion Shrine', () => {
  const shrine = buildNittanyLionShrine(() => 10);

  it('sits at the OSM artwork node by Rec Hall, head to the west, flank to the plaza', () => {
    expect(shrineToWorld(0, 0)).toEqual(SHRINE_CENTER);
    expect(shrineToWorld(-1, 0).x).toBeLessThan(SHRINE_CENTER.x); // head end is west
    expect(shrineToWorld(0, 1).z).toBeGreaterThan(SHRINE_CENTER.z); // plaza side is south
    expect(blockTop(-2)).toBeGreaterThan(blockTop(2)); // block slopes down to the tail
  });

  it('is solid where the wall stands and keeps trunks off it', () => {
    expect(pointInSolid(SHRINE_CENTER, shrine.trunkClear)).toBe(true);
    expect(shrine.colliders[0]).toBe(shrine.trunkClear);
    expect(shrine.colliders.length).toBeGreaterThan(1); // boulders too
  });

  it('builds world-space meshes so distance culling sees them in place', () => {
    const names = shrine.group.children.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(['ShrineWall', 'ShrineGravel', 'ShrineBoulders']));
    for (const m of shrine.group.children as THREE.Mesh[]) {
      const s = m.geometry.boundingSphere!;
      expect(Math.hypot(s.center.x - SHRINE_CENTER.x, s.center.z - SHRINE_CENTER.z)).toBeLessThan(3);
      expect(m.position.length()).toBe(0);
    }
  });

  it('sculpts the lion standing on its block', () => {
    // Paw on the block's high end, chest above it, open air above the back.
    expect(lionSdf(-2.02, blockTop(-2.02) + 0.06, -0.02)).toBeLessThan(0);
    expect(lionSdf(-0.78, blockTop(-0.9) + 0.72, 0)).toBeLessThan(0);
    expect(lionSdf(0, blockTop(-0.9) + 2, 0)).toBeGreaterThan(0);
    expect(blockSdf(0, blockTop(0) - 0.3, 0)).toBeLessThan(0);
  });

  it('round-trips a baked mesh through the file format', () => {
    const mesh = meshSdf((x, y, z) => Math.hypot(x, y, z) - 0.5, { min: [-0.7, -0.7, -0.7], max: [0.7, 0.7, 0.7] }, 0.1);
    expect(mesh.indices.length).toBeGreaterThan(0);
    const [back] = decodeSculpt(encodeSculpt([mesh]).slice().buffer);
    expect(back!.positions.length).toBe(mesh.positions.length);
    expect(Array.from(back!.indices)).toEqual(Array.from(mesh.indices));
    for (let i = 0; i < mesh.positions.length; i++) expect(Math.abs(back!.positions[i]! - mesh.positions[i]!)).toBeLessThan(1e-4);
  });

  it('ships a baked sculpture that decodes to the block and the lion', () => {
    const bytes = readFileSync('public/data/shrine-lion.bin');
    const meshes = sculptureMeshes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), new THREE.Matrix4(), new THREE.MeshBasicMaterial());
    expect(meshes.map((m) => m.name)).toEqual(['ShrineBlock', 'ShrineLion', 'ShrineLionHead']);
    for (const m of meshes) {
      expect(m.geometry.getAttribute('position').count).toBeLessThan(65536);
      expect(m.geometry.boundingSphere!.radius).toBeGreaterThan(m.name === 'ShrineLionHead' ? 0.3 : 1.5);
    }
  });
});
