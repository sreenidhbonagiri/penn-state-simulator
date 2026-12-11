import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { blockTop, buildNittanyLionShrine, SHRINE_CENTER, shrineToWorld } from '../src/world/campus/NittanyLionShrine';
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
    expect(names).toEqual(expect.arrayContaining(['ShrineWall', 'ShrineBlock', 'ShrineLion', 'ShrineGravel', 'ShrineBoulders']));
    for (const m of shrine.group.children as THREE.Mesh[]) {
      const s = m.geometry.boundingSphere!;
      expect(Math.hypot(s.center.x - SHRINE_CENTER.x, s.center.z - SHRINE_CENTER.z)).toBeLessThan(3);
      expect(m.position.length()).toBe(0);
    }
  });
});
