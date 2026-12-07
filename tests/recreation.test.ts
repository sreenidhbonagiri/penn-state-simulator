import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cleanFacilities } from '../src/data/loadWorldData';
import { buildRecreation, orientedRect } from '../src/world/campus/RecreationFacilities';
import { poolWaterLevel } from '../src/world/campus/GisSurfaces';
import { pointInSolid } from '../src/world/Collision';

const flat = () => 10;

describe('recreation facilities', () => {
  it('drops malformed facility entries', () => {
    const f = cleanFacilities({
      equipment: [
        { k: 'tennis_net', x: 1, z: 2, yaw: 0, w: 12.8 },
        { k: 'trampoline', x: 1, z: 2, yaw: 0 },
        { k: 'hoop', x: 'a', z: 2, yaw: 0 },
      ],
      fences: [{ p: [[0, 0], [5, 0]], h: 3 }, { p: [[0, 0]], h: 3 }, { p: [[0, 0], [1, 1]], h: 50 }],
      stands: [{ o: [[0, 0], [10, 0], [10, 4], [0, 4]], f: [0, 1], h: 3 }, { o: [[0, 0]], f: [0, 1], h: 3 }],
    });
    expect(f.equipment.map((e) => e.k)).toEqual(['tennis_net']);
    expect(f.fences).toHaveLength(1);
    expect(f.stands).toHaveLength(1);
    expect(cleanFacilities(undefined)).toEqual({ equipment: [], fences: [], stands: [] });
  });

  it('blocks a walker at nets, goals, fences, stands and the pool, on the right side', () => {
    const facilities = {
      // Court along +X (yaw π/2): the net spans Z.
      equipment: [
        { k: 'tennis_net' as const, x: 0, z: 0, yaw: Math.PI / 2, w: 12.8 },
        // Goal on x = 100 facing -X (into a field west of it): the net box lies east.
        { k: 'soccer_goal' as const, x: 100, z: 0, yaw: -Math.PI / 2 },
      ],
      fences: [{ p: [[0, 50], [30, 50]], h: 3 }],
      stands: [{ o: [[0, 80], [40, 80], [40, 90], [0, 90]], f: [0, -1] as [number, number], h: 4.5 }],
    };
    const pool = { c: 'pool', o: [[200, 0], [250, 0], [250, 23], [200, 23]], h: [] };
    const r = buildRecreation(facilities, [pool], 0.02, flat, flat);
    const hit = (x: number, z: number) => r.colliders.filter((c) => pointInSolid({ x, z }, c)).map((c) => c.id);
    // Net: blocks across the court line, along its width.
    expect(hit(0, 5).some((id) => id.startsWith('rec_tennis_net'))).toBe(true);
    expect(hit(1, 0)).toEqual([]);
    expect(hit(0, 7)).toEqual([]); // beyond the posts
    // Goal: the net box is behind the goal line, not on the field.
    expect(hit(101, 0).some((id) => id.startsWith('rec_soccer_goal'))).toBe(true);
    expect(hit(99.5, 0)).toEqual([]);
    // Fence, stand and pool basin.
    expect(hit(15, 50).some((id) => id.startsWith('rec_fence'))).toBe(true);
    expect(hit(15, 51)).toEqual([]);
    expect(hit(20, 85)).toEqual(['rec_stand_0']);
    expect(hit(225, 10).some((id) => id.startsWith('rec_pool'))).toBe(true);
    // Collider tops: net 1.07 m, fence 3 m above the ground.
    const net = r.colliders.find((c) => c.id.startsWith('rec_tennis_net'))!;
    expect(net.maxY).toBeCloseTo(11.07, 2);
    expect(r.counts).toMatchObject({ equipment: 2, stands: 1, fenceMetres: 30 });
    // 50 x 23 m pool with 2.5 m lanes: 8 lines one way, 19 the other.
    expect(r.counts.poolLanes).toBe(8 + 19);
  });

  it('raises stand rows away from the pitch', () => {
    const r = buildRecreation(
      { equipment: [], fences: [], stands: [{ o: [[0, 0], [30, 0], [30, 10], [0, 10]], f: [0, -1], h: 5 }] },
      [],
      0,
      flat,
      flat,
    );
    const risers = r.group.getObjectByName('Recreation_riser') as THREE.Mesh;
    const pos = risers.geometry.getAttribute('position');
    // Highest point at the back (z = 10), lowest front row at z = 0.
    let topBack = 0;
    let topFront = 0;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) - 10;
      if (pos.getZ(i) > 9.9) topBack = Math.max(topBack, y);
      if (pos.getZ(i) < 0.1) topFront = Math.max(topFront, y);
    }
    expect(topBack).toBeCloseTo(5, 1);
    expect(topFront).toBeLessThan(0.6);
  });

  it('keeps pool water level at the highest ground and fits the basin rectangle', () => {
    const ring = [[0, 0], [50, 0], [50, 23], [0, 23]];
    const slope = (x: number) => 3 + x * 0.002;
    expect(poolWaterLevel(ring, (x) => slope(x))).toBeCloseTo(slope(50), 5);
    const rect = orientedRect([[0, 0], [10, 10], [5, 15], [-5, 5]]);
    expect(rect.L).toBeCloseTo(Math.hypot(10, 10), 5);
    expect(rect.W).toBeCloseTo(Math.hypot(5, 5), 5);
    expect(rect.c[0]).toBeCloseTo(2.5, 5);
    expect(rect.c[1]).toBeCloseTo(7.5, 5);
  });
});
