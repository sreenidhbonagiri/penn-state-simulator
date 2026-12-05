import { LANDMARK_BUILDERS } from '../src/world/campus/landmarks/LandmarkRegistry';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validateWorldData } from '../src/data/loadWorldData';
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
import { loadPublicTerrain } from './helpers/loadTerrain';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';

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
