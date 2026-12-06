import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { WorldPathLike } from '../src/data/WorldData';
import {
  buildEntrance,
  collectPathEnds,
  createEntranceJoinery,
  ENTRANCE_PARTS,
  planEntrances,
} from '../src/world/campus/architecture/Entrances';
import { planBedShrubs, SHRUB_EDGE_INSET } from '../src/world/campus/SurfaceGenerator';

// A 20 x 12 m building, counter-clockwise in x/z.
const ring = [
  [0, 0],
  [20, 0],
  [20, 12],
  [0, 12],
];

describe('entrances', () => {
  it('places a door where a footway arrives, facing the walk', () => {
    const walk = { id: 'p', highway: 'footway', tags: {}, centerline: [[10, 30], [10.3, 12.8]] } as unknown as WorldPathLike;
    const entrances = planEntrances(ring, collectPathEnds([walk]));
    expect(entrances).toHaveLength(1);
    const e = entrances[0]!;
    expect(e.z).toBeCloseTo(12, 5);
    expect(e.x).toBeCloseTo(10.3, 5);
    // Outward normal points to the +z side where the walk comes from.
    expect(e.outZ).toBeCloseTo(1, 5);
  });

  it('ignores walks that end away from the wall, sidewalks and crossings', () => {
    const far = { id: 'a', highway: 'footway', tags: {}, centerline: [[10, 30], [10, 16]] } as unknown as WorldPathLike;
    const side = { id: 'b', highway: 'footway', tags: { footway: 'sidewalk' }, centerline: [[10, 30], [10, 12.5]] } as unknown as WorldPathLike;
    expect(planEntrances(ring, collectPathEnds([far, side]))).toEqual([]);
  });

  it('keeps doors off corners and spaces them out', () => {
    const ends = [
      { x: 0.5, z: 12.5 }, // near a corner: slides to 2 m in
      { x: 3, z: 12.5 }, // within 8 m of the first: dropped
      { x: 15, z: 12.5 },
    ];
    const e = planEntrances(ring, ends);
    expect(e.map((s) => Math.round(s.x))).toEqual([2, 15]);
  });

  it('builds steps down to grade only when the door is above it', () => {
    const mats = { joinery: createEntranceJoinery(), glass: new THREE.MeshStandardMaterial() };
    const spec = { x: 10, z: 12, dirX: 1, dirZ: 0, outX: 0, outZ: 1 };
    const flat = buildEntrance(spec, 'classic', 5, 5, mats);
    const raised = buildEntrance(spec, 'classic', 5.5, 5, mats);
    expect(raised.length).toBeGreaterThan(flat.length);
    // Everything sits in front of the wall (z >= 12) and nothing hangs below grade.
    for (const m of raised) {
      m.geometry.computeBoundingBox();
      expect(m.geometry.boundingBox!.min.z).toBeGreaterThanOrEqual(12 - 1e-6);
      expect(m.geometry.boundingBox!.min.y).toBeGreaterThanOrEqual(5 - 0.06);
    }
  });
});

describe('entrance materials', () => {
  it('draws every opaque part with one material but keeps each part distinct', () => {
    const mats = { joinery: createEntranceJoinery(), glass: new THREE.MeshStandardMaterial() };
    const spec = { x: 0, z: 0, dirX: 1, dirZ: 0, outX: 0, outZ: 1 };
    const meshes = [...buildEntrance(spec, 'classic', 0.5, 0, mats), ...buildEntrance(spec, 'modern', 0, 0, mats)];
    const opaque = meshes.filter((m) => m.material !== mats.glass);
    expect(new Set(opaque.map((m) => m.material)).size).toBe(1);
    expect(meshes.some((m) => m.material === mats.glass)).toBe(true);
    // Colour, roughness and metalness per part survive merging as attributes.
    expect(mats.joinery.userData.mergeAttributes).toEqual(['color', 'aRM']);
    const seen = new Map<string, string>();
    for (const m of opaque) {
      const c = m.geometry.getAttribute('color')!;
      const rm = m.geometry.getAttribute('aRM')!;
      expect(c.count).toBe(m.geometry.getAttribute('position')!.count);
      seen.set(m.userData.entrancePart as string, `${c.getX(0).toFixed(3)},${rm.getX(0)},${rm.getY(0)}`);
    }
    expect([...seen.keys()].sort()).toEqual(['canopy', 'door', 'frame', 'stone']);
    expect(new Set(seen.values()).size).toBe(4);
    const door = new THREE.Color(ENTRANCE_PARTS.door.color);
    expect(seen.get('door')!.startsWith(door.r.toFixed(3))).toBe(true);
  });
});

describe('planted beds', () => {
  const bed = { id: 'bed1', polygon: { outer: [[0, 0], [8, 0], [8, 5], [0, 5]], holes: [] } };

  it('fills a bed with shrubs kept inside its edge', () => {
    const shrubs = planBedShrubs([bed], () => false);
    expect(shrubs.length).toBeGreaterThan(8);
    for (const s of shrubs) {
      expect(s.x).toBeGreaterThanOrEqual(SHRUB_EDGE_INSET - 1e-9);
      expect(s.x).toBeLessThanOrEqual(8 - SHRUB_EDGE_INSET + 1e-9);
      expect(s.z).toBeGreaterThanOrEqual(SHRUB_EDGE_INSET - 1e-9);
      expect(s.z).toBeLessThanOrEqual(5 - SHRUB_EDGE_INSET + 1e-9);
    }
    // Deterministic: the same bed plants the same way.
    expect(planBedShrubs([bed], () => false)).toEqual(shrubs);
  });

  it('leaves paving through a bed clear', () => {
    const shrubs = planBedShrubs([bed], (x) => x > 3 && x < 5);
    expect(shrubs.some((s) => s.x > 3 && s.x < 5)).toBe(false);
  });
});
