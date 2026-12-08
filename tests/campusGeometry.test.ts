import { LANDMARK_BUILDERS } from '../src/world/campus/landmarks/LandmarkRegistry';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { attachProps, validateWorldData } from '../src/data/loadWorldData';
import { readFileSync } from 'node:fs';
import worldJson from '../public/data/world.json';
import { createCampusMaterials } from '../src/world/materials';
import { generateBuildings } from '../src/world/campus/BuildingGenerator';
import {
  createExtrudedMesh,
  footprintAreaApprox,
  ringPolygonToShape,
} from '../src/world/campus/ringGeometry';
import {
  clampToBounds,
  moveCircleWithCollisions,
  pointInSolid,
  separateCircleFromPolygon,
  type PolygonFootprint,
} from '../src/world/Collision';
import { createCampusWorld, findSafeSpawn } from '../src/world/CampusWorld';
import { openHubPorch } from '../src/data/campusCorrections';
import { loadPublicTerrain } from './helpers/loadTerrain';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { moveCircleWithIndexedCollisions } from '../src/world/CollisionSpatialIndex';
import { WalkDeckIndex } from '../src/world/walkDecks';
import { FISHER_SHELTER_ROOF, PATTEE_SHELTER_ROOF, SHELTER_CLEAR, shelterLayout } from '../src/world/campus/landmarks/PatteeBusShelter';

describe('ringPolygonToShape', () => {
  it('supports concave footprints and courtyard holes', () => {
    const concave = {
      outer: [
        [0, 0],
        [10, 0],
        [10, 4],
        [4, 4],
        [4, 10],
        [0, 10],
      ],
      holes: [
        [
          [1, 1],
          [3, 1],
          [3, 3],
          [1, 3],
        ],
      ],
    };
    const shape = ringPolygonToShape(concave);
    expect(shape).not.toBeNull();
    expect(shape!.holes.length).toBe(1);
    expect(footprintAreaApprox(concave)).toBeGreaterThan(50);

    const mesh = createExtrudedMesh(concave, 8, new THREE.MeshBasicMaterial());
    expect(mesh).not.toBeNull();
    expect(mesh!.geometry).toBeTruthy();
  });

  it('places extrusions using minHeight', () => {
    const square = {
      outer: [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ],
      holes: [],
    };
    const mesh = createExtrudedMesh(square, 10, new THREE.MeshBasicMaterial(), {
      minHeight: 3,
    });
    expect(mesh).not.toBeNull();
    mesh!.geometry.computeBoundingBox();
    const box = mesh!.geometry.boundingBox!;
    expect(box.min.y).toBeGreaterThanOrEqual(2.9);
    expect(box.max.y).toBeGreaterThan(9.5);
  });
});

describe('building generation contracts', () => {
  it('skips suppressExtrusion outlines and keeps collision holes walkable', () => {
    const world = validateWorldData(worldJson);
    const materials = createCampusMaterials();
    const terrain = loadPublicTerrain();
    const sampler = new TerrainSampler(terrain);
    const result = generateBuildings(world, materials, sampler);

    expect(result.skipped.some((s) => s.reason === 'suppressExtrusion')).toBe(true);
    // Landmark replacements collapse multi-part OSM piles into fewer meshes.
    expect(result.renderedCount).toBeGreaterThan(180);
    expect(result.skipped.some((s) => s.reason === 'landmark_replaced')).toBe(true);
    // Suppress-extrusion outlines stay out of collision except Old Main's hull
    // and registry landmarks, which collide on the outline they render.
    expect(
      result.collisionFootprints.every((fp) => {
        const building = world.buildings.find((b) => b.id === fp.id);
        if (!building?.suppressExtrusion) return true;
        return fp.id === 'w35026793' || fp.id in LANDMARK_BUILDERS;
      }),
    ).toBe(true);
    expect(result.collisionFootprints.some((fp) => fp.id === 'w35026793')).toBe(true);

    const withHole = result.collisionFootprints.find((fp) => (fp.holes?.length ?? 0) > 0);
    expect(withHole).toBeTruthy();
    if (withHole?.holes?.[0]) {
      const hole = withHole.holes[0];
      let cx = 0;
      let cz = 0;
      for (const v of hole) {
        cx += v.x;
        cz += v.z;
      }
      cx /= hole.length;
      cz /= hole.length;
      expect(pointInSolid({ x: cx, z: cz }, withHole)).toBe(false);

      const blocked = separateCircleFromPolygon(
        { position: { x: cx, z: cz }, radius: 0.35 },
        withHole,
      );
      // Standing in the courtyard should not be ejected from the footprint entirely.
      expect(pointInSolid(blocked.position, withHole)).toBe(false);
    }

    result.disposeExtras();
    materials.dispose();
  });

  it('spawns the player outdoors near Old Main inside playable bounds', () => {
    const world = validateWorldData(worldJson);
    const terrain = loadPublicTerrain();
    const campus = createCampusWorld(world, terrain);
    const spawn = findSafeSpawn(world, campus.footprints, campus.terrainSampler);
    expect(spawn.note).toMatch(/spawn|Old Main/i);
    expect(
      campus.footprints.some((fp) =>
        pointInSolid({ x: spawn.position.x, z: spawn.position.z }, fp),
      ),
    ).toBe(false);

    const oldMain = world.landmarks.find((l) => l.name === 'Old Main');
    expect(oldMain).toBeTruthy();
    const dist = Math.hypot(spawn.position.x - oldMain!.x, spawn.position.z - oldMain!.z);
    expect(dist).toBeLessThan(80);
    expect(Math.abs(spawn.position.y - campus.terrainSampler.sample(spawn.position.x, spawn.position.z))).toBeLessThan(0.05);

    // Geographic alignment: HUB is east/north of Old Main in local meters (-Z north).
    const hub = world.landmarks.find((l) => l.name === 'Hetzel Union Building');
    expect(hub).toBeTruthy();
    expect(hub!.x).toBeGreaterThan(oldMain!.x);
    expect(hub!.z).toBeLessThan(oldMain!.z);

    const schwab = world.landmarks.find((l) => l.name === 'Schwab Auditorium');
    const willard = world.landmarks.find((l) => l.name === 'Willard Building');
    expect(schwab).toBeTruthy();
    expect(willard).toBeTruthy();

    const outside = moveCircleWithCollisions(
      { position: { x: campus.bounds.maxX - 1, z: campus.spawn.z }, radius: 0.35 },
      { x: 50, z: 0 },
      campus.footprints,
    );
    const clamped = clampToBounds(outside.position, 0.35, campus.bounds);
    expect(clamped.x).toBeLessThanOrEqual(campus.bounds.maxX - 0.35 + 1e-6);

    campus.dispose();
  });
});

describe('collision integration with campus footprints', () => {
  it('blocks entry into a real building footprint from world.json', () => {
    const world = validateWorldData(worldJson);
    const willard = world.buildings.find((b) => b.name === 'Willard Building');
    expect(willard).toBeTruthy();
    const footprint: PolygonFootprint = {
      id: willard!.id,
      vertices: willard!.footprint.outer.map(([x, z]) => ({ x: x!, z: z! })),
      holes: willard!.footprint.holes.map((h) => h.map(([x, z]) => ({ x: x!, z: z! }))),
    };
    let cx = 0;
    let cz = 0;
    for (const v of footprint.vertices) {
      cx += v.x;
      cz += v.z;
    }
    cx /= footprint.vertices.length;
    cz /= footprint.vertices.length;

    const resolved = separateCircleFromPolygon(
      { position: { x: cx, z: cz }, radius: 0.35 },
      footprint,
    );
    expect(resolved.collided).toBe(true);
    expect(pointInSolid(resolved.position, footprint)).toBe(false);
  });
});

describe('Pattee front steps', () => {
  it('climbs the real front steps and stops at the cheek blocks', () => {
    const world = validateWorldData(worldJson);
    const campus = createCampusWorld(world, loadPublicTerrain());
    const decks = new WalkDeckIndex(campus.walkDecks);
    // Pattee's hand frame, as the landmark builds it (rotation and offset
    // read from LandmarkPattee): u along the front, v toward the road.
    const pattee = campus.group.getObjectByName('LandmarkPattee')!;
    const th = pattee.rotation.y;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const toWorld = (u: number, v: number) => ({ x: u * c + v * sn + pattee.position.x, z: -u * sn + v * c + pattee.position.z });
    const toHand = (x: number, z: number) => {
      const dx = x - pattee.position.x;
      const dz = z - pattee.position.z;
      return { u: dx * c - dz * sn, v: dx * sn + dz * c };
    };
    // Walk as the player does: collide at the feet, then stand on the surface.
    const walk = (u: number, v: number, du: number, dv: number, metres: number, y0?: number) => {
      let pos = toWorld(u, v);
      const d = { x: du * c + dv * sn, z: -du * sn + dv * c };
      let y = y0 ?? campus.sampleGround(pos.x, pos.z);
      for (let t = 0; t < metres / 0.05; t++) {
        pos = moveCircleWithIndexedCollisions({ position: pos, radius: 0.35, y }, { x: d.x * 0.05, z: d.z * 0.05 }, campus.collisionIndex).position;
        y = decks.surfaceAt(pos.x, pos.z, y, campus.sampleGround(pos.x, pos.z));
      }
      return { ...toHand(pos.x, pos.z), y };
    };
    // Up both flights, between the columns and down the middle, to the top
    // step at the library's front (v -277.3).
    let top = 0;
    for (const u of [-95.4, -91, -86.7]) {
      const up = walk(u, -262, 0, -1, 16);
      expect(up.v).toBeLessThan(-276.6);
      top = up.y;
    }
    expect(top).toBeGreaterThan(campus.sampleGround(toWorld(-91, -262).x, toWorld(-91, -262).z) + 2.5);
    // Down again.
    expect(walk(-91, -276.8, 0, 1, 16, top).v).toBeGreaterThan(-263);
    // Across the upper flight into each cheek block (faces at u -98 and -84.1).
    const midY = decks.surfaceAt(toWorld(-91, -275.6).x, toWorld(-91, -275.6).z, top, 0);
    const east = walk(-91, -275.6, 1, 0, 10, midY);
    expect(east.u).toBeGreaterThan(-84.1 - 0.35 - 0.35);
    expect(east.u).toBeLessThan(-84.1 - 0.3);
    const west = walk(-91, -275.6, -1, 0, 10, midY);
    expect(west.u).toBeLessThan(-98 + 0.35 + 0.35);
    expect(west.u).toBeGreaterThan(-98 + 0.3);
    // The landing beside the upper flight, up to the cheek block (v -274).
    expect(walk(-101, -266, 0, -1, 10).v).toBeLessThan(-273);
    campus.dispose();
  }, 120000);
});

describe('CATA stops on Curtin Road (Pattee and Fisher Plaza)', () => {
  it('are low open canopies: walk under them and along the curb, columns block', () => {
    const world = validateWorldData(worldJson);
    const campus = createCampusWorld(world, loadPublicTerrain());
    const ids = campus.collisionIndex.footprints.map((f) => f.id);
    const stops = [
      { id: 'w1106942135', name: 'LandmarkPatteeBusShelter', roof: PATTEE_SHELTER_ROOF },
      { id: 'w1106942136', name: 'LandmarkFisherBusShelter', roof: FISHER_SHELTER_ROOF },
    ];
    for (const stop of stops) {
      const shelter = campus.group.getObjectByName(stop.name)!;
      expect(shelter).toBeDefined();
      const { soffit, groundTop } = shelter.userData.shelter as { soffit: number; groundTop: number };
      expect(soffit - groundTop).toBeCloseTo(SHELTER_CLEAR, 5);
      // The old block's outline collider is gone; only the canopy's own remain.
      expect(ids).not.toContain(stop.id);
      expect(ids.filter((id) => id?.startsWith(`${stop.id}:`))).toHaveLength(11);
      // Shelter frame: s along the curb from the roof's west street corner, n away from the road.
      const L = shelterLayout(stop.roof);
      const [ax, az] = stop.roof[0]!;
      const toWorld = (s: number, n: number) => ({ x: ax + L.u[0] * s + L.n[0] * n, z: az + L.u[1] * s + L.n[1] * n });
      const toFrame = (x: number, z: number) => ({ s: (x - ax) * L.u[0] + (z - az) * L.u[1], n: (x - ax) * L.n[0] + (z - az) * L.n[1] });
      const walk = (s: number, n: number, ds: number, dn: number, metres: number) => {
        let pos = toWorld(s, n);
        const d = { x: L.u[0] * ds + L.n[0] * dn, z: L.u[1] * ds + L.n[1] * dn };
        for (let t = 0; t < metres / 0.05; t++) {
          const y = campus.sampleGround(pos.x, pos.z);
          pos = moveCircleWithIndexedCollisions({ position: pos, radius: 0.35, y }, { x: d.x * 0.05, z: d.z * 0.05 }, campus.collisionIndex).position;
        }
        return toFrame(pos.x, pos.z);
      };
      const mid = L.depth / 2;
      // Under the roof, between the two rows of columns, end to end both ways.
      expect(walk(-3, mid, 1, 0, 35).s).toBeGreaterThan(L.length + 2.5);
      expect(walk(L.length + 3, mid, -1, 0, 35).s).toBeLessThan(-2.5);
      // Along the curb, outside the street row.
      expect(walk(-3, -0.3, 1, 0, 35).s).toBeGreaterThan(L.length + 2.5);
      // Into a column from either side: held off its face by the body radius.
      const col = 1.1 + (L.length - 2.2) / 4; // second column
      expect(walk(col, -1.5, 0, 1, 3).n).toBeCloseTo(0.55 - 0.275 - 0.35, 1);
      expect(walk(col, mid, 0, 1, 3).n).toBeCloseTo(L.depth - 0.55 - 0.275 - 0.35, 1);
    }
    campus.dispose();
  }, 120000);
});

describe('HUB Pollock Road portico', () => {
  it('opens the porch to the entrance doors; the piers and columns block', () => {
    const world = validateWorldData(worldJson);
    expect(openHubPorch(world)).toBe(3);
    const campus = createCampusWorld(world, loadPublicTerrain());
    // HUB frame (landmarks/Hub.ts): a along the building, c toward the lawn.
    const h = Math.hypot(0.681, 0.733);
    const UX = 0.681 / h;
    const UZ = -0.733 / h;
    const toWorld = (a: number, c: number) => ({ x: a * UX - c * UZ, z: a * UZ + c * UX });
    const toAC = (x: number, z: number) => ({ a: x * UX + z * UZ, c: -x * UZ + z * UX });
    const walk = (a: number, c: number, da: number, dc: number, metres: number) => {
      let pos = toWorld(a, c);
      const d = { x: UX * da - UZ * dc, z: UZ * da + UX * dc };
      for (let t = 0; t < metres / 0.05; t++) {
        const y = campus.sampleGround(pos.x, pos.z);
        pos = moveCircleWithIndexedCollisions({ position: pos, radius: 0.35, y }, { x: d.x * 0.05, z: d.z * 0.05 }, campus.collisionIndex).position;
      }
      return toAC(pos.x, pos.z);
    };
    // Through the gaps either side of the steel columns, up to the glazed entrance wall (c -55.35).
    for (const a of [212.6, 213.8, 214.95]) expect(walk(a, -72, 0, 1, 20).c).toBeCloseTo(-55.35 - 0.35, 0);
    // A front pier stops a body at its face (c -66.68); so does the 0.8 m slot between paired piers.
    expect(walk(216.25, -72, 0, 1, 10).c).toBeCloseTo(-66.68 - 0.35, 1);
    expect(walk(210.3, -72, 0, 1, 10).c).toBeLessThan(-66.5);
    // Across the porch under the vault, and the HUB wall beside it still blocks.
    expect(walk(211, -60, 1, 0, 12).a).toBeGreaterThan(222);
    expect(walk(205, -60, 0, 1, 10).c).toBeLessThan(-54.4);
    campus.dispose();
  }, 120000);
});

describe('street furniture and walk decks', () => {
  it('keeps lamps, benches and bins out from under the Westgate ramp and other decks', () => {
    const world = validateWorldData(worldJson);
    attachProps(world, JSON.parse(readFileSync('public/data/osm-props.json', 'utf8')));
    const campus = createCampusWorld(world, loadPublicTerrain());
    const decks = new WalkDeckIndex(campus.walkDecks);
    const props = campus.collisionIndex.footprints.filter((f) => /^prop:/.test(f.id ?? ''));
    expect(props.length).toBeGreaterThan(1000);
    const centre = (f: (typeof props)[number]) => ({
      x: f.vertices.reduce((s, v) => s + v.x, 0) / f.vertices.length,
      z: f.vertices.reduce((s, v) => s + v.z, 0) / f.vertices.length,
    });
    const pierced = props.filter((f) => {
      const c = centre(f);
      const g = campus.sampleGround(c.x, c.z);
      return decks.anyHeightIn(c.x, c.z, g + 0.15, g + 5);
    });
    expect(pierced.map((f) => f.id)).toEqual([]);
    // The path lamp that came up through the ramp to Westgate is gone.
    expect(props.some((f) => /lamp/.test(f.id!) && Math.hypot(centre(f).x + 360.7, centre(f).z - 220.67) < 0.5)).toBe(false);
    // A lamp well under the Westgate bridge (5 m clear) stays.
    expect(props.some((f) => /lamp/.test(f.id!) && Math.hypot(centre(f).x + 465.43, centre(f).z - 299.66) < 0.5)).toBe(true);
    campus.dispose();
  }, 120000);
});
