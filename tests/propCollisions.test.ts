import { describe, expect, it } from 'vitest';
import { pointInSolid, type PolygonFootprint } from '../src/world/Collision';
import { CollisionSpatialIndex, moveCircleWithIndexedCollisions } from '../src/world/CollisionSpatialIndex';
import { boxCollider, circleCollider } from '../src/world/campus/propColliders';
import { propCollider, type Placement } from '../src/world/campus/StreetFurniture';
import { buildSiteWalls, wallHeightsAt } from '../src/world/campus/SiteWalls';
import { DEFAULT_BIKE_CONFIG } from '../src/game/bike/bikePhysics';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { loadPublicTerrain } from './helpers/loadTerrain';
import { yawTowardNearestPath } from '../src/world/CampusWorld';

const BIKE_RADIUS = 0.5;
const WALK_RADIUS = 0.35;

/** Ride straight at `speed` for `seconds` at a frame step, returning the path. */
function ride(
  index: CollisionSpatialIndex,
  start: { x: number; z: number },
  dir: { x: number; z: number },
  speed: number,
  radius: number,
  dt: number,
  seconds: number,
): Array<{ x: number; z: number }> {
  let p = { ...start };
  const out = [p];
  for (let t = 0; t < seconds; t += dt) {
    const r = moveCircleWithIndexedCollisions(
      { position: p, radius, y: 0 },
      { x: dir.x * speed * dt, z: dir.z * speed * dt },
      index,
    );
    p = r.position;
    out.push(p);
  }
  return out;
}

describe('prop colliders', () => {
  it('a bike at sprint speed never tunnels through a lamp post, even at 4 fps', () => {
    const lamp = circleCollider('lamp', 0, 0, 0.2, 4.3);
    const index = new CollisionSpatialIndex([lamp]);
    for (const dt of [1 / 120, 1 / 30, 1 / 4]) {
      for (const offset of [0, 0.1, 0.3, 0.55]) {
        const path = ride(index, { x: offset, z: 10 }, { x: 0, z: -1 }, DEFAULT_BIKE_CONFIG.sprintSpeed, BIKE_RADIUS, dt, 3);
        for (const p of path) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(0.2 + BIKE_RADIUS - 0.02);
        // Head-on stays on the near side; a glancing hit slides past.
        if (offset === 0) expect(path[path.length - 1]!.z).toBeGreaterThan(0);
      }
    }
  });

  it('a thin site wall stops a sprinting bike from either side', () => {
    const wall: PolygonFootprint = {
      id: 'wall',
      vertices: [{ x: -10, z: -0.15 }, { x: 10, z: -0.15 }, { x: 10, z: 0.15 }, { x: -10, z: 0.15 }],
      maxY: 1,
    };
    const index = new CollisionSpatialIndex([wall]);
    for (const [z0, dz] of [[6, -1], [-6, 1]] as const) {
      const path = ride(index, { x: 0, z: z0 }, { x: 0.2, z: dz }, DEFAULT_BIKE_CONFIG.sprintSpeed, BIKE_RADIUS, 1 / 10, 3);
      for (const p of path) expect(Math.sign(p.z)).toBe(Math.sign(z0));
    }
  });

  it('does not trap a walker between a trunk and a bench', () => {
    const index = new CollisionSpatialIndex([
      circleCollider('trunk', 0, 0, 0.3, 3),
      boxCollider('bench', 1.3, 0, 1.76, 0.56, Math.PI / 2, 0.9),
    ]);
    // Squeeze into the gap, then walk back out the way we came.
    const inn = ride(index, { x: 0.65, z: 4 }, { x: 0, z: -1 }, 1.5, WALK_RADIUS, 1 / 30, 4);
    const at = inn[inn.length - 1]!;
    const out = ride(index, at, { x: 0, z: 1 }, 1.5, WALK_RADIUS, 1 / 30, 2);
    expect(out[out.length - 1]!.z).toBeGreaterThan(at.z + 2);
  });

  it('prop colliders face the way the props are drawn and stop at their tops', () => {
    // A bench turned to face +X: its long side runs along Z.
    const bench = propCollider({ kind: 'bench', x: 5, z: 5, yaw: Math.PI / 2 } as Placement, 10, 0);
    expect(pointInSolid({ x: 5, z: 5.8 }, bench)).toBe(true);
    expect(pointInSolid({ x: 5.8, z: 5 }, bench)).toBe(false);
    expect(bench.maxY).toBeCloseTo(10.9);
    for (const kind of ['lamp', 'bin', 'phone', 'bollard', 'rack'] as const) {
      const c = propCollider({ kind, x: 0, z: 0, yaw: 0.4 }, 2, 1);
      expect(pointInSolid({ x: 0, z: 0 }, c), kind).toBe(true);
      expect(c.maxY!, kind).toBeGreaterThan(2.5);
    }
  });

  it('turns located props toward the nearest path', () => {
    const data = { paths: [{ centerline: [[-10, 3], [10, 3]] }], roads: [] } as never;
    // Path is at +Z from the prop, so local +Z (sin yaw, cos yaw) points to +Z.
    expect(yawTowardNearestPath(data, 0, 0)).toBeCloseTo(0);
    expect(yawTowardNearestPath(data, 0, 6)).toBeCloseTo(Math.PI);
  });
});

describe('site walls', () => {
  const terrain = new TerrainSampler(loadPublicTerrain());

  it('stands at least seat height and caps the high side of a slope', () => {
    for (const [x, z] of [[0, 0], [70, -210], [-300, -900], [500, -400]] as const) {
      const g = terrain.sample(x, z);
      const h = wallHeightsAt(terrain, x, z);
      expect(h.top).toBeGreaterThanOrEqual(g + 0.45 - 1e-6);
      expect(h.bottom).toBeLessThan(g);
      expect(h.top - h.bottom).toBeLessThan(2.9);
    }
  });

  it('extrudes closed outlines with upward caps and skips walls inside buildings', () => {
    const ring = [[0, 0], [8, 0], [8, 0.4], [0, 0.4]];
    const r = buildSiteWalls([{ o: ring }, { o: ring.map(([x, z]) => [x! + 50, z!]) }], terrain, (x) => x > 40);
    expect(r.count).toBe(1);
    expect(r.colliders).toHaveLength(1);
    const pos = r.geometry!.getAttribute('position');
    const nor = r.geometry!.getAttribute('normal');
    // Every triangle's winding agrees with its stored normal.
    for (let i = 0; i < pos.count; i += 3) {
      const ax = pos.getX(i + 1) - pos.getX(i);
      const ay = pos.getY(i + 1) - pos.getY(i);
      const az = pos.getZ(i + 1) - pos.getZ(i);
      const bx = pos.getX(i + 2) - pos.getX(i);
      const by = pos.getY(i + 2) - pos.getY(i);
      const bz = pos.getZ(i + 2) - pos.getZ(i);
      const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      const dot = n[0]! * nor.getX(i) + n[1]! * nor.getY(i) + n[2]! * nor.getZ(i);
      expect(dot).toBeGreaterThan(0);
    }
  });
});

describe('OPP woods filler', () => {
  it('plants trees inside surveyed woods (not in buildings) and gives each trunk a collider', async () => {
    const { generateVegetation } = await import('../src/world/campus/VegetationGenerator');
    const { createCampusMaterials } = await import('../src/world/materials');
    const terrain = new TerrainSampler(loadPublicTerrain());
    const square = [[-400, -1000], [-340, -1000], [-340, -940], [-400, -940]];
    const building: PolygonFootprint = {
      id: 'b',
      vertices: [{ x: -400, z: -1000 }, { x: -370, z: -1000 }, { x: -370, z: -970 }, { x: -400, z: -970 }],
    };
    const data = {
      trees: [],
      areas: [],
      gisSurfaces: { classOrder: [], polygons: [{ c: 'wood', o: square, h: [] }], lines: [], walls: [], suppress: { roads: [], paths: [] } },
    } as never;
    const mats = createCampusMaterials();
    const r = generateVegetation(data, mats, [building], terrain);
    // 3,600 m² at one tree per 90 m², minus the building quarter.
    expect(r.treeCount).toBeGreaterThan(20);
    expect(r.treeCount).toBeLessThan(40);
    expect(r.trunkColliders).toHaveLength(r.treeCount);
    for (const c of r.trunkColliders) {
      const v = c.vertices[0]!;
      expect(pointInSolid({ x: v.x - 0.2, z: v.z }, building)).toBe(false);
    }
    // Deterministic.
    expect(generateVegetation(data, mats, [building], terrain).treeCount).toBe(r.treeCount);
  });
});
