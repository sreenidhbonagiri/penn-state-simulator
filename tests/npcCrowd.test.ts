import { describe, expect, it } from 'vitest';
import type { WorldPathLike } from '../src/data/WorldData';
import { CollisionSpatialIndex } from '../src/world/CollisionSpatialIndex';
import type { PolygonFootprint } from '../src/world/Collision';
import type { WalkDeck } from '../src/world/walkDecks';
import {
  buildWalkGraph,
  edgeRoom,
  findRoute,
  fitRoute,
  isWalkablePath,
  keepMainNetwork,
  linkNearby,
  nearestNode,
  type WalkGraph,
} from '../src/game/npc/walkGraph';
import { npcLook, npcWalkSpeed, rng } from '../src/game/npc/npcLooks';
import { busyness, lingerSpots } from '../src/game/npc/campusSpots';
import { CORRIDOR_WINDOW, CrowdSim, DEFAULT_LIMITS, NPC_RADIUS, PLAYER_BODY_RADIUS, type CrowdEnv, type Viewer } from '../src/game/npc/crowdSim';
import { PATTEE_SHELTER_ROOF, shelterLayout } from '../src/world/campus/landmarks/PatteeBusShelter';
import { corridorLength, corridorPos, type Corridor } from '../src/game/npc/corridor';

const path = (id: string, line: number[][], extra: Partial<WorldPathLike> = {}): WorldPathLike => ({
  id,
  osmType: 'way',
  osmId: 1,
  kind: 'path',
  highway: 'footway',
  width: 3,
  widthSource: 'test',
  tags: {},
  centerline: line,
  polygon: { outer: [], holes: [] } as unknown as WorldPathLike['polygon'],
  ...extra,
});

const box = (id: string, x0: number, z0: number, x1: number, z1: number): PolygonFootprint => ({
  id,
  vertices: [
    { x: x0, z: z0 },
    { x: x1, z: z0 },
    { x: x1, z: z1 },
    { x: x0, z: z1 },
  ],
});

const open = () => false;

function components(g: WalkGraph): number[] {
  const comp = new Array<number>(g.nodes.length).fill(-1);
  let k = 0;
  for (let i = 0; i < g.nodes.length; i++) {
    if (comp[i]! >= 0 || g.adj[i]!.length === 0) continue;
    const stack = [i];
    comp[i] = k;
    while (stack.length) {
      const u = stack.pop()!;
      for (const e of g.adj[u]!) if (comp[e.to]! < 0) (comp[e.to] = k), stack.push(e.to);
    }
    k += 1;
  }
  return comp;
}

describe('walk graph', () => {
  it('joins ways that share a node and leaves out steps, indoor and bridge ways', () => {
    expect(isWalkablePath(path('s', [[0, 0], [5, 0]], { highway: 'steps' }))).toBe(false);
    expect(isWalkablePath(path('i', [[0, 0], [5, 0]], { tags: { indoor: 'yes' } }))).toBe(false);
    expect(isWalkablePath(path('b', [[0, 0], [5, 0]], { tags: { bridge: 'yes' } }))).toBe(false);
    const g = buildWalkGraph([path('a', [[0, 0], [20, 0]]), path('b', [[20, 0], [20, 30]])], [], { blocked: open });
    const a = nearestNode(g, 0, 0, 1);
    const b = nearestNode(g, 20, 30, 1);
    const r = findRoute(g, a, b)!;
    expect(r).not.toBeNull();
    // Long runs are split (12 m pieces).
    expect(r.length).toBeGreaterThanOrEqual(5);
  });

  it('drops a piece that runs through a solid', () => {
    const solid = new CollisionSpatialIndex([box('w1', 8, -2, 12, 2)]);
    const blocked = (x: number, z: number) => solid.query({ x, z }, 0).length > 0 && x > 8 && x < 12 && Math.abs(z) < 2;
    const g = buildWalkGraph([path('a', [[0, 0], [20, 0]])], [], { blocked, maxSegment: 5 });
    expect(findRoute(g, nearestNode(g, 0, 0, 1), nearestNode(g, 20, 0, 1))).toBeNull();
  });

  it('joins a way that stops short of another one', () => {
    // A path ending 1.5 m from the side of another (OSM often leaves a gap).
    const g = buildWalkGraph([path('main', [[0, 0], [30, 0]]), path('spur', [[15, 1.5], [15, 20]])], [], {
      blocked: open,
      joinEnds: 3,
    });
    const r = findRoute(g, nearestNode(g, 0, 0, 1), nearestNode(g, 15, 20, 1));
    expect(r).not.toBeNull();
    // Not joined across a wall.
    const g2 = buildWalkGraph([path('main', [[0, 0], [30, 0]]), path('spur', [[15, 1.5], [15, 20]])], [], {
      blocked: (_x, z) => z > 0.4 && z < 1.1,
      joinEnds: 3,
    });
    expect(findRoute(g2, nearestNode(g2, 0, 0, 1), nearestNode(g2, 15, 20, 1))).toBeNull();
  });

  it('carries routes over a walk deck (ramp up, passage, ramp down) at deck height', () => {
    const decks: WalkDeck[] = [
      { ax: 0, az: 0, bx: 20, bz: 0, halfWidth: 2.6, ya: 0, yb: 3 },
      { ax: 20, az: 0, bx: 60, bz: 0, halfWidth: 6, ya: 3, yb: 3 },
      { ax: 60, az: 0, bx: 80, bz: 0, halfWidth: 2.6, ya: 3, yb: 0 },
    ];
    // Sidewalks to each ramp foot, with no ground link between them.
    const g = buildWalkGraph([path('w', [[-20, 0], [-2, 0]]), path('e', [[82, 0], [100, 0]])], decks, { blocked: open });
    const r = findRoute(g, nearestNode(g, -20, 0, 1), nearestNode(g, 100, 0, 1))!;
    expect(r).not.toBeNull();
    const onDeck = r.filter((i) => g.nodes[i]!.deckY !== null);
    expect(onDeck.length).toBeGreaterThan(4);
    expect(Math.max(...onDeck.map((i) => g.nodes[i]!.deckY!))).toBeCloseTo(3, 5);
  });

  it('links two walks that meet across one paved area without sharing a node', () => {
    const make = () =>
      buildWalkGraph([path('a', [[0, 0], [10, 0], [10, 60]]), path('b', [[13, 0], [40, 0]])], [], { blocked: open });
    const g = make();
    const from = nearestNode(g, 0, 0, 1);
    const to = nearestNode(g, 40, 0, 1);
    expect(findRoute(g, from, to)).toBeNull();
    expect(linkNearby(g, 4, () => true)).toBeGreaterThan(0);
    expect(findRoute(g, from, to)).not.toBeNull();
    // Not where the step between them is refused (a road, a lawn, a wall).
    const g2 = make();
    expect(linkNearby(g2, 4, () => false)).toBe(0);
  });

  it('keeps only the main network', () => {
    const g = buildWalkGraph(
      [path('big', [[0, 0], [200, 0]]), path('island', [[0, 50], [10, 50]])],
      [],
      { blocked: open },
    );
    keepMainNetwork(g, 5);
    expect(nearestNode(g, 5, 50, 3)).toBe(-1);
    expect(nearestNode(g, 5, 0, 8)).toBeGreaterThanOrEqual(0);
    expect(new Set(components(g).filter((c) => c >= 0)).size).toBe(1);
  });

  it('fits a route to the drawn walk: off-walk nodes move onto it and lanes get its room', () => {
    // OSM line at z = 0; the drawn walk is z in [1, 4] (the line is 1-4 m off).
    const g = buildWalkGraph([path('a', [[0, 0], [24, 0]])], [], { blocked: open });
    const onWalk = (_x: number, z: number) => z >= 1 && z <= 4;
    const surface = { onWalk, keep: () => false, fitted: new Set<number>() };
    const ids = findRoute(g, nearestNode(g, 0, 0, 1), nearestNode(g, 24, 0, 1))!;
    fitRoute(g, ids, surface);
    for (const i of ids) expect(onWalk(g.nodes[i]!.x, g.nodes[i]!.z)).toBe(true);
    // Heading +x, right of travel is +z.
    const [left, right] = edgeRoom(g, ids[0]!, ids[1]!);
    const z = g.nodes[ids[0]!]!.z;
    expect(right).toBeGreaterThan(4 - z - 0.3);
    expect(right).toBeLessThanOrEqual(4 - z + 0.01);
    expect(left).toBeLessThanOrEqual(z - 1 + 0.01);
    // A crossing node on the road stays where it is.
    const g2 = buildWalkGraph([path('a', [[0, 0], [24, 0]])], [], { blocked: open });
    const ids2 = findRoute(g2, nearestNode(g2, 0, 0, 1), nearestNode(g2, 24, 0, 1))!;
    fitRoute(g2, ids2, { onWalk, keep: () => true, fitted: new Set() });
    expect(g2.nodes[ids2[0]!]!.z).toBe(0);
    expect(edgeRoom(g2, ids2[0]!, ids2[1]!)).toEqual([0, 0]);
  });
});

describe('student looks', () => {
  it('are fixed by the seed and stay in range', () => {
    expect(npcLook(42)).toEqual(npcLook(42));
    const looks = Array.from({ length: 300 }, (_, i) => npcLook(i + 1, ['m', 'f']));
    for (const l of looks) {
      expect(l.build).toBeGreaterThanOrEqual(0.94);
      expect(l.build).toBeLessThanOrEqual(1.06);
      if (l.body === 'm') expect(l.height).toBeGreaterThanOrEqual(1.66), expect(l.height).toBeLessThanOrEqual(1.9);
      else expect(l.height).toBeGreaterThanOrEqual(1.55), expect(l.height).toBeLessThanOrEqual(1.76);
    }
    // Real variety: many distinct outfits, both bodies when both are loaded.
    const outfits = new Set(looks.map((l) => `${l.skin}/${l.hair}/${l.hoodie}/${l.pants}/${l.shoes}/${l.backpack}`));
    expect(outfits.size).toBeGreaterThan(250);
    expect(new Set(looks.map((l) => l.body)).size).toBe(2);
    // Only the loaded body is used.
    expect(new Set(Array.from({ length: 50 }, (_, i) => npcLook(i, ['m']).body))).toEqual(new Set(['m']));
  });

  it('walk at ordinary speeds', () => {
    for (let i = 0; i < 200; i++) {
      const l = npcLook(i, ['m', 'f']);
      const v = npcWalkSpeed(l, rng(i));
      expect(v).toBeGreaterThan(0.95);
      expect(v).toBeLessThan(1.6);
    }
  });
});

describe('waiting spots', () => {
  it('put CATA riders behind the library-side columns, clear of the curb', () => {
    const L = shelterLayout(PATTEE_SHELTER_ROOF);
    const [ax, az] = PATTEE_SHELTER_ROOF[0]!;
    const pattee = lingerSpots().filter((s) => s.name === 'CATA stop, Pattee');
    expect(pattee.length).toBe(2);
    for (const s of pattee) {
      // Offset across the shelter from the roof's first edge (the curb side is n < 0).
      const n = (s.x - ax) * L.n[0] + (s.z - az) * L.n[1];
      expect(n).toBeGreaterThan(2.5);
    }
  });

  it('busyness is highest at the four busy places', () => {
    expect(busyness(-2, 60)).toBeCloseTo(1, 5);
    expect(busyness(120, -190)).toBeCloseTo(1, 5);
    expect(busyness(-260, -150)).toBeCloseTo(1, 5);
    expect(busyness(-470, 300)).toBeCloseTo(1, 5);
    expect(busyness(800, 800)).toBe(0);
  });
});

/** A 3 m wide campus walk grid, 200 m square, on flat ground. */
function gridEnv(solids: PolygonFootprint[] = []): CrowdEnv {
  const paths: WorldPathLike[] = [];
  // Vertices at every crossing, so the ways share nodes there (as OSM does).
  const steps = Array.from({ length: 9 }, (_, i) => -100 + i * 25);
  for (const k of steps) {
    paths.push(path(`x${k}`, steps.map((t) => [t, k])));
    paths.push(path(`z${k}`, steps.map((t) => [k, t])));
  }
  const collision = new CollisionSpatialIndex(solids);
  const graph = buildWalkGraph(paths, [], { blocked: open });
  return {
    graph,
    collision,
    surfaceAt: () => 0,
    spots: [],
    bodies: ['m'],
    seed: 7,
  };
}

const viewer = (canSee: Viewer['canSee']): Viewer => ({ x: 0, z: 0, canSee });

describe('crowd', () => {
  it('fills toward the target, never spawning where the camera looks', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 20, quiet: 20 });
    // Looking north (-z): anything with z < 0 is in view.
    const v = viewer((_x, _y, z) => z < 0);
    sim.step(0.016, v, null);
    // First frame fills at once (the scene is new to the eye) ...
    expect(sim.npcs.length).toBeGreaterThan(10);
    for (const n of [...sim.npcs]) sim.remove(n);
    // ... later spawns only out of view.
    const born: Array<[number, number]> = [];
    for (let i = 0; i < 600; i++) {
      const before = new Set(sim.npcs);
      sim.step(1 / 30, v, null);
      for (const n of sim.npcs) if (!before.has(n)) born.push([n.x, n.z]);
    }
    expect(born.length).toBeGreaterThan(10);
    // (Recorded after the spawn frame's step: allow that one step.)
    for (const [, z] of born) expect(z).toBeGreaterThan(-0.1);
  });

  it('walks routes on the walks without bunching up or getting stuck', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 24, quiet: 24 });
    const v = viewer(() => false);
    let closePairs = 0;
    let samples = 0;
    for (let i = 0; i < 30 * 60; i++) {
      sim.step(1 / 30, v, { x: 0, z: 0 });
      if (i % 10 !== 0) continue;
      for (const a of sim.npcs) {
        samples += 1;
        // Within a walk: 1.5 m half width on the grid lines (allowing the lane).
        const offLine = Math.min(Math.abs(a.x - Math.round(a.x / 25) * 25), Math.abs(a.z - Math.round(a.z / 25) * 25));
        expect(offLine).toBeLessThan(1.7);
        for (const b of sim.npcs) {
          if (a.id < b.id && Math.hypot(a.x - b.x, a.z - b.z) < NPC_RADIUS * 1.6) closePairs += 1;
        }
      }
    }
    expect(samples).toBeGreaterThan(1000);
    expect(closePairs / samples).toBeLessThan(0.02);
    // A stuck student is rare and recovers.
    expect(sim.stats.unstuck).toBeLessThan(sim.stats.spawned * 0.2);
  });

  it('never walks through the player standing at a busy crossing', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 30, quiet: 30 });
    const v = viewer(() => false);
    const player = { x: 0, z: 0 };
    let closest = Infinity;
    let near = 0;
    for (let i = 0; i < 30 * 90; i++) {
      sim.step(1 / 30, v, player);
      for (const n of sim.npcs) {
        const d = Math.hypot(n.x - player.x, n.z - player.z);
        closest = Math.min(closest, d);
        if (d < 3) near += 1;
      }
    }
    // Students did come by, and none stepped into the player.
    expect(near).toBeGreaterThan(100);
    expect(closest).toBeGreaterThanOrEqual(NPC_RADIUS + PLAYER_BODY_RADIUS - 1e-6);
  });

  it('keeps feet at walking pace: speeds stay where the walk clip plants its feet', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 16, quiet: 16 });
    const v = viewer(() => false);
    const speeds: number[] = [];
    for (let i = 0; i < 30 * 40; i++) {
      sim.step(1 / 30, v, null);
      for (const n of sim.npcs) if (n.mode === 'walk' && n.moved > 0.25) speeds.push(n.moved / (n.look.height / 1.76));
    }
    speeds.sort((a, b) => a - b);
    // The walk clip's stance speed is ~0.99 m/s at the base height; playback
    // follows ground speed between 0.6x and 1.7x of it.
    const p5 = speeds[Math.floor(speeds.length * 0.05)]!;
    const p95 = speeds[Math.floor(speeds.length * 0.95)]!;
    expect(p5).toBeGreaterThan(0.6 * 0.99);
    expect(p95).toBeLessThan(1.7 * 0.99);
  });

  it('two students meeting head on in a narrow way both get past', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 0, quiet: 0, despawn: 1e6 });
    const g = env.graph;
    const west = nearestNode(g, -100, 0, 1);
    const east = nearestNode(g, 100, 0, 1);
    const a = sim.spawnAt(west)!;
    const b = sim.spawnAt(east)!;
    (sim as unknown as { setRoute: (n: unknown, f: number, t: number, s: null) => boolean }).setRoute(a, west, east, null);
    (sim as unknown as { setRoute: (n: unknown, f: number, t: number, s: null) => boolean }).setRoute(b, east, west, null);
    const v = viewer(() => false);
    for (let i = 0; i < 30 * 200 && (a.x < 90 || b.x > -90); i++) sim.step(1 / 30, v, null);
    expect(a.x).toBeGreaterThan(90);
    expect(b.x).toBeLessThan(-90);
  });

  it('two students whose ways cross at a junction do not walk through each other', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 0, quiet: 0, despawn: 1e6, corridor: 0 });
    const g = env.graph;
    const setRoute = (sim as unknown as { setRoute: (n: unknown, f: number, t: number, s: null) => boolean }).setRoute.bind(sim);
    // One walks east along z = 0, the other north along x = 0: both reach the
    // crossing at (0, 0) at the same moment.
    const west = nearestNode(g, -25, 0, 1);
    const east = nearestNode(g, 50, 0, 1);
    const south = nearestNode(g, 0, 25, 1);
    const north = nearestNode(g, 0, -50, 1);
    const a = sim.spawnAt(west)!;
    const b = sim.spawnAt(south)!;
    setRoute(a, west, east, null);
    setRoute(b, south, north, null);
    a.speed = b.speed = 1.3;
    a.lane = b.lane = 0;
    const v = viewer(() => false);
    let closest = Infinity;
    for (let i = 0; i < 30 * 90 && (a.x < 45 || b.z > -45); i++) {
      sim.step(1 / 30, v, null);
      closest = Math.min(closest, Math.hypot(a.x - b.x, a.z - b.z));
    }
    expect(closest).toBeGreaterThan(2 * NPC_RADIUS);
    expect(a.x).toBeGreaterThan(45);
    expect(b.z).toBeLessThan(-45);
  });

  it('removes far students only when out of view', () => {
    const env = gridEnv();
    // 106 m out: past the despawn distance, inside the hard limit (1.6x).
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 0, quiet: 0, despawn: 70 });
    // (The first frame clears far students as after a teleport: step past it.)
    sim.step(0.016, viewer(() => true), null);
    const node = nearestNode(env.graph, 75, 75, 2);
    const n = sim.spawnAt(node)!;
    sim.step(0.016, viewer(() => true), null);
    expect(sim.npcs).toContain(n);
    sim.step(0.016, viewer(() => false), null);
    expect(sim.npcs).not.toContain(n);
  });

  it('students waiting at a spot stand in their own places, never on top of each other', () => {
    const env = gridEnv();
    const spot = { name: 'stop', x: 2.5, z: 1.8, yaw: 0, capacity: 2 };
    const node = nearestNode(env.graph, 0, 0, 1);
    env.spots = [{ ...spot, node }];
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 30, quiet: 30 });
    const v = viewer(() => false);
    let both = 0;
    let any = 0;
    for (let i = 0; i < 30 * 240; i++) {
      sim.step(1 / 30, v, null);
      const waiting = sim.npcs.filter((n) => n.mode === 'linger' && n.spot && !n.leader);
      expect(waiting.length).toBeLessThanOrEqual(2);
      if (waiting.length) any += 1;
      if (waiting.length === 2) {
        both += 1;
        expect(Math.hypot(waiting[0]!.x - waiting[1]!.x, waiting[0]!.z - waiting[1]!.z)).toBeGreaterThan(0.6);
      }
    }
    // Someone waits there for a good part of the time.
    expect(any).toBeGreaterThan(30 * 20);
  });

  it('pairs walk side by side where the walk is wide', () => {
    const env = gridEnv();
    const sim = new CrowdSim(env, { ...DEFAULT_LIMITS, max: 30, quiet: 30 });
    const v = viewer(() => false);
    let pairs = 0;
    let beside = 0;
    for (let i = 0; i < 30 * 60; i++) {
      sim.step(1 / 30, v, null);
      if (i < 300 || i % 15 !== 0) continue;
      for (const f of sim.npcs) {
        if (!f.leader || f.mode !== 'walk' || f.leader.moved < 0.5) continue;
        pairs += 1;
        if (Math.hypot(f.x - f.leader.x, f.z - f.leader.z) < 2) beside += 1;
      }
    }
    expect(pairs).toBeGreaterThan(20);
    expect(beside / pairs).toBeGreaterThan(0.7);
  });
});

describe('main corridor', () => {
  // A 900 m street along x (z = 0) with sidewalks at z = -6 and z = +6,
  // crossings every 150 m and side paths leaving every 150 m.
  const street: Corridor = { name: 'test street', line: [[-450, 0], [450, 0]], inner: 3.6, band: 11 };
  function streetEnv(): CrowdEnv {
    const xs = Array.from({ length: 46 }, (_, i) => -450 + i * 20);
    const paths: WorldPathLike[] = [path('north', xs.map((x) => [x, -6])), path('south', xs.map((x) => [x, 6]))];
    for (const x of [-400, -260, -100, 60, 220, 380]) {
      paths.push(path(`cross${x}`, [[x, -6], [x, 6]]));
      paths.push(path(`sideN${x}`, [[x, -6], [x, -40], [x, -80]]));
      paths.push(path(`sideS${x}`, [[x, 6], [x, 40], [x, 80]]));
    }
    return {
      graph: buildWalkGraph(paths, [], { blocked: open }),
      collision: new CollisionSpatialIndex([]),
      surfaceAt: () => 0,
      spots: [],
      bodies: ['m', 'f'],
      seed: 11,
      corridor: street,
    };
  }

  it('measures distance along the line and the side of it', () => {
    expect(corridorLength(street)).toBe(900);
    const a = corridorPos(street, 0, 6);
    expect(a.s).toBeCloseTo(450);
    expect(Math.abs(a.d)).toBeCloseTo(6);
    expect(Math.sign(corridorPos(street, 0, -6).d)).toBe(-Math.sign(a.d));
    expect(corridorPos(street, -500, 0).off).toBe(true);
  });

  it('keeps a steady two-way flow on the sidewalks past a player standing still, spawning out of view', () => {
    const env = streetEnv();
    const limits = { ...DEFAULT_LIMITS, max: 0, quiet: 0, corridor: 40 };
    const sim = new CrowdSim(env, limits);
    // Standing on the south sidewalk looking east, 240 m of view.
    const v: Viewer = { x: 0, z: 6, canSee: (x, _y, z) => x > 0 && Math.hypot(x, z - 6) < 240 && Math.abs(z - 6) < x };
    const target = sim.corridorTarget(0, 6);
    expect(target).toBe(40);
    sim.step(1 / 30, v, null);
    const known = new Set(sim.npcs);
    // Some of the first fill come in from side paths.
    let joined = sim.npcs.filter((n) => Math.abs(n.z) > 11).length;
    let bornInView = 0;
    let born = 0;
    let onSidewalk = 0;
    let samples = 0;
    const near: number[] = [];
    const dirs = new Set<number>();
    for (let i = 1; i <= 30 * 90; i++) {
      sim.step(1 / 30, v, null);
      for (const n of sim.npcs) {
        if (known.has(n)) continue;
        known.add(n);
        born += 1;
        if (v.canSee(n.x, 0, n.z)) bornInView += 1;
        if (Math.abs(n.z) > 11) joined += 1;
      }
      if (i % 15 === 0) {
        let c = 0;
        for (const n of sim.npcs) {
          if (!n.corridor) continue;
          dirs.add(n.corridor);
          samples += 1;
          const q = corridorPos(street, n.x, n.z);
          // On a sidewalk, a crossing or a side path (joining or leaving).
          if ((Math.abs(q.d) > 3.6 && Math.abs(q.d) < 11) || Math.abs(Math.abs(n.z) - 6) < 1.5) onSidewalk += 1;
          else if (env.graph.nodes.some((p) => Math.abs(p.x - n.x) < 2 && Math.abs(n.z) > 6)) onSidewalk += 1;
          if (Math.hypot(n.x - v.x, n.z - v.z) < 70) c += 1;
        }
        if (i > 30 * 30) near.push(c);
      }
    }
    // Each walker takes ~400 s to cross the window: a few new ones a minute.
    expect(born).toBeGreaterThan(4);
    expect(bornInView).toBe(0);
    expect(dirs).toEqual(new Set([1, -1]));
    expect(joined).toBeGreaterThan(0);
    expect(onSidewalk / samples).toBeGreaterThan(0.97);
    // Busy the whole time the player stands there (40 over 600 m of street,
    // both ways: about 9 within 70 m on average), on both sides of them.
    // Ahead, in view, as many as behind: oncoming walkers start past the
    // edge of view.
    const ahead = sim.npcs.filter((n) => n.corridor && n.x > 0 && n.x < 300).length;
    const behind = sim.npcs.filter((n) => n.corridor && n.x <= 0 && n.x > -300).length;
    expect(ahead / behind).toBeGreaterThan(0.6);
    expect(sim.npcs.filter((n) => n.corridor === -1 && n.x > 30 && n.x < 240).length).toBeGreaterThan(3);
    expect(Math.min(...near)).toBeGreaterThan(3);
    expect(near.reduce((a, b) => a + b, 0) / near.length).toBeGreaterThan(6);
  });

  it('fades out away from the street and near its ends keeps the same density', () => {
    const sim = new CrowdSim(streetEnv(), { ...DEFAULT_LIMITS, corridor: 40 });
    expect(sim.corridorTarget(0, 150)).toBe(0);
    expect(sim.corridorTarget(0, 60)).toBeGreaterThan(0);
    expect(sim.corridorTarget(0, 60)).toBeLessThan(40);
    // 50 m from the west end: 50 + W of the 2W window is street.
    expect(sim.corridorTarget(-400, 6)).toBe(Math.round((40 * (50 + CORRIDOR_WINDOW)) / (2 * CORRIDOR_WINDOW)));
  });
});
