import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validateWorldData } from '../src/data/loadWorldData';
import worldJson from '../public/data/world.json';
import { createCampusMaterials } from '../src/world/materials';
import { generateBuildings } from '../src/world/campus/BuildingGenerator';
import {
  BUILDING_STYLE_OVERRIDES,
  inferStyleId,
  resolveBuildingStyle,
  STYLE_CATALOG,
} from '../src/world/campus/architecture/StyleRegistry';
import {
  collectWallWindows,
  createWindowInstances,
} from '../src/world/campus/architecture/FacadeGenerator';
import { createRoofMesh } from '../src/world/campus/architecture/RoofGenerator';
import { createArchitectureMaterials } from '../src/world/campus/architecture/MaterialPalette';
import {
  createOldMainLandmark,
  isOldMainReplacedBuilding,
} from '../src/world/campus/landmarks/OldMain';
import { loadPublicTerrain } from './helpers/loadTerrain';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { footprintAppliesAt, moveCircleWithCollisions, pointInSolid } from '../src/world/Collision';
import type { WorldBuilding } from '../src/data/WorldData';

function squareBuilding(overrides: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id: 'w_test',
    osmType: 'way',
    osmId: 1,
    name: null,
    building: 'university',
    height: 12,
    minHeight: 0,
    heightSource: 'levels',
    levels: 3,
    rawHeight: null,
    rawLevels: '3',
    tags: {},
    isPart: false,
    parentId: null,
    hasParts: false,
    suppressExtrusion: false,
    footprint: {
      outer: [
        [0, 0],
        [20, 0],
        [20, 12],
        [0, 12],
      ],
      holes: [],
    },
    ...overrides,
  };
}

describe('style selection', () => {
  it('selects styles deterministically for the same building id', () => {
    const a = squareBuilding({ id: 'w12345', tags: {} });
    const b = squareBuilding({ id: 'w12345', tags: {} });
    expect(inferStyleId(a)).toBe(inferStyleId(b));
    expect(resolveBuildingStyle(a)).toEqual(resolveBuildingStyle(b));
  });

  it('honors building-specific style overrides', () => {
    expect(BUILDING_STYLE_OVERRIDES.w35026793?.landmark).toBe('old_main');
    const willard = squareBuilding({
      id: 'w431324439',
      name: 'Willard Building',
      height: 20.4,
    });
    const style = resolveBuildingStyle(willard);
    expect(style.id).toBe('historic_brick');
    expect(style.window.floors).toBe(6);
  });

  it('uses OSM material tags when present', () => {
    const glass = squareBuilding({
      id: 'w_glass',
      tags: { 'building:material': 'glass' },
    });
    expect(inferStyleId(glass)).toBe('modern_glass');
    const brick = squareBuilding({
      id: 'w_brick_short',
      height: 10,
      tags: { 'building:material': 'brick' },
    });
    expect(inferStyleId(brick)).toBe('historic_brick');
  });
});

describe('facade windows', () => {
  it('places windows on long walls and skips short edges', () => {
    const style = STYLE_CATALOG.historic_stone;
    const long = collectWallWindows(
      {
        outer: [
          [0, 0],
          [30, 0],
          [30, 14],
          [0, 14],
        ],
        holes: [],
      },
      style,
      { baseY: 0, wallTopY: 14, minWorldY: 0 },
    );
    expect(long.length).toBeGreaterThan(20);
    expect(long.every((w) => w.y > 0.5 && w.y < 13.5)).toBe(true);

    const short = collectWallWindows(
      {
        outer: [
          [0, 0],
          [2, 0],
          [2, 2],
          [0, 2],
        ],
        holes: [],
      },
      style,
      { baseY: 0, wallTopY: 8, minWorldY: 0 },
    );
    expect(short.length).toBe(0);
  });
});

describe('roof generation', () => {
  it('creates pitched roofs for compact rectangles and falls back for complex footprints', () => {
    const mat = new THREE.MeshBasicMaterial();
    const gabled = createRoofMesh(
      {
        outer: [
          [0, 0],
          [16, 0],
          [16, 10],
          [0, 10],
        ],
        holes: [],
      },
      { ...STYLE_CATALOG.historic_brick, roofStyle: 'gabled', roofRise: 2.5 },
      12,
      mat,
    );
    expect(gabled.kind).toBe('gabled');
    expect(gabled.mesh).not.toBeNull();
    gabled.mesh!.geometry.computeBoundingBox();
    expect(gabled.mesh!.geometry.boundingBox!.max.y).toBeGreaterThan(12.5);
    expect(gabled.mesh!.geometry.boundingBox!.min.y).toBeGreaterThanOrEqual(11.9);

    const complex = createRoofMesh(
      {
        outer: Array.from({ length: 14 }, (_, i) => {
          const a = (i / 14) * Math.PI * 2;
          return [Math.cos(a) * 8, Math.sin(a) * 6];
        }),
        holes: [],
      },
      { ...STYLE_CATALOG.historic_brick, roofStyle: 'gabled', roofRise: 2.5 },
      12,
      mat,
    );
    expect(complex.mesh).toBeNull();
    expect(complex.reason).toMatch(/complex|non_rectangular|area/);
    mat.dispose();
  });

  it('preserves wall height: pitched roof rises above wallTopY only', () => {
    const mat = new THREE.MeshBasicMaterial();
    const wallTopY = 15;
    const roof = createRoofMesh(
      {
        outer: [
          [0, 0],
          [12, 0],
          [12, 12],
          [0, 12],
        ],
        holes: [],
      },
      { ...STYLE_CATALOG.historic_stone, roofStyle: 'hipped', roofRise: 2.4 },
      wallTopY,
      mat,
    );
    expect(roof.mesh).not.toBeNull();
    roof.mesh!.geometry.computeBoundingBox();
    const box = roof.mesh!.geometry.boundingBox!;
    expect(box.min.y).toBeCloseTo(wallTopY, 1);
    expect(box.max.y).toBeGreaterThan(wallTopY + 1);
    mat.dispose();
  });
});

describe('campus generation with architecture', () => {
  it('replaces Old Main without duplicate outline/parts and keeps collisions', () => {
    const world = validateWorldData(worldJson);
    const materials = createCampusMaterials();
    const terrain = loadPublicTerrain();
    const sampler = new TerrainSampler(terrain);
    const detailed = generateBuildings(world, materials, sampler, { detailed: true });

    expect(detailed.detailed).toBe(true);
    expect(detailed.windowCount).toBeGreaterThan(200);
    // Only landmarks still use instanced window boxes; ordinary buildings
    // draw theirs in the shared façade shader.
    expect(detailed.windowCount).toBeLessThan(60000);
    expect(detailed.group.getObjectByName('CampusWindows')).toBeTruthy();
    const facadeMeshes: THREE.Mesh[] = [];
    detailed.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material) && m.material.name.startsWith('Facade_')) {
        facadeMeshes.push(m);
      }
    });
    expect(facadeMeshes.length).toBeGreaterThan(10);
    for (const m of facadeMeshes) {
      // Merging must keep the attributes the window shader reads.
      for (const name of ['color', 'aFcA', 'aFcB', 'aFcC']) {
        expect(m.geometry.getAttribute(name)).toBeTruthy();
      }
    }
    expect(detailed.group.getObjectByName('LandmarkOldMain')).toBeTruthy();
    expect(
      detailed.skipped.filter((s) => s.reason === 'landmark_replaced').length,
    ).toBeGreaterThan(5);

    const oldMainOutline = world.buildings.find((b) => b.id === 'w35026793')!;
    for (const b of world.buildings) {
      if (isOldMainReplacedBuilding(b, oldMainOutline.id)) {
        expect(
          detailed.skipped.some(
            (s) => s.id === b.id && s.reason === 'landmark_replaced',
          ),
        ).toBe(true);
      }
    }

    // Collision footprints still block Willard; Old Main outline hull is present.
    expect(detailed.collisionFootprints.length).toBeGreaterThan(200);
    expect(detailed.collisionFootprints.some((fp) => fp.id === 'w35026793')).toBe(true);
    // The steps plinth is a walkable flight now; its cheek walls stay solid.
    expect(detailed.collisionFootprints.some((fp) => fp.id === 'w387468599')).toBe(false);
    expect(detailed.collisionFootprints.some((fp) => fp.id.startsWith('w35026793:solid'))).toBe(true);
    expect(detailed.walkDecks.length).toBeGreaterThan(5);
    // Footways that arrive at ordinary buildings get doors.
    expect(detailed.entranceCount).toBeGreaterThan(150);
    const willardFp = detailed.collisionFootprints.find((fp) => fp.id === 'w431324439');
    expect(willardFp).toBeTruthy();
    let cx = 0;
    let cz = 0;
    for (const v of willardFp!.vertices) {
      cx += v.x;
      cz += v.z;
    }
    cx /= willardFp!.vertices.length;
    cz /= willardFp!.vertices.length;
    expect(pointInSolid({ x: cx, z: cz }, willardFp!)).toBe(true);

    // A building=roof shelter (by the lawn at -70, 192) is a canopy on
    // posts: you can walk under the roof, but each post still blocks.
    const canopy = world.buildings.find((b) => b.id === 'w431253571')!;
    expect(canopy.building).toBe('roof');
    const ring = canopy.footprint.outer;
    const ccx = ring.reduce((s, p) => s + p[0]!, 0) / ring.length;
    const ccz = ring.reduce((s, p) => s + p[1]!, 0) / ring.length;
    const groundY = sampler.sample(ccx, ccz);
    const atGround = detailed.collisionFootprints.filter((fp) => footprintAppliesAt(fp, groundY));
    expect(atGround.some((fp) => pointInSolid({ x: ccx, z: ccz }, fp))).toBe(false);
    const posts = detailed.collisionFootprints.filter((fp) => fp.id.startsWith('w431253571:post'));
    expect(posts.length).toBeGreaterThanOrEqual(4);
    for (const post of posts) {
      const px = post.vertices.reduce((s, v) => s + v.x, 0) / post.vertices.length;
      const pz = post.vertices.reduce((s, v) => s + v.z, 0) / post.vertices.length;
      expect(footprintAppliesAt(post, sampler.sample(px, pz))).toBe(true);
      // Walking straight at a post from 2 m away stops short of it.
      let body = { x: px, z: pz + 2 };
      for (let i = 0; i < 12; i++) {
        body = moveCircleWithCollisions({ position: body, radius: 0.35, y: groundY }, { x: 0, z: -0.25 }, atGround).position;
      }
      expect(Math.hypot(body.x - px, body.z - pz)).toBeGreaterThan(0.4);
    }
    // Walking north through the shelter along a line clear of the posts.
    const postXs = posts.map((p) => p.vertices.reduce((s, v) => s + v.x, 0) / p.vertices.length);
    const laneX = [0, 0.8, -0.8, 1.6, -1.6].map((d) => ccx + d).find((x) => postXs.every((px) => Math.abs(px - x) > 0.8))!;
    let walker = { x: laneX, z: ccz + 8 };
    for (let i = 0; i < 64; i++) {
      walker = moveCircleWithCollisions({ position: walker, radius: 0.35, y: groundY }, { x: 0, z: -0.25 }, atGround).position;
    }
    expect(walker.z).toBeLessThan(ccz - 4);

    // The Willaman Gateway bridges the walkway between Huck and Benkovic:
    // walking the length of it under the bridge meets no wall.
    expect(detailed.collisionFootprints.some((fp) => fp.id === 'w430640931')).toBe(false);
    const dir = { x: 0.778, z: 0.628 };
    const mid = { x: 113.5, z: -464.9 };
    const midGround = sampler.sample(mid.x, mid.z);
    const nearGateway = detailed.collisionFootprints.filter((fp) => footprintAppliesAt(fp, midGround));
    let stroller = { x: mid.x - dir.x * 16, z: mid.z - dir.z * 16 };
    for (let i = 0; i < 128; i++) {
      stroller = moveCircleWithCollisions({ position: stroller, radius: 0.35, y: midGround }, { x: dir.x * 0.25, z: dir.z * 0.25 }, nearGateway).position;
    }
    expect((stroller.x - mid.x) * dir.x + (stroller.z - mid.z) * dir.z).toBeGreaterThan(14);

    const basic = generateBuildings(world, materials, sampler, { detailed: false });
    expect(basic.detailed).toBe(false);
    expect(basic.windowCount).toBe(0);
    expect(basic.group.getObjectByName('LandmarkOldMain')).toBeFalsy();

    detailed.disposeExtras();
    basic.disposeExtras();
    materials.dispose();
  });

  it('aligns Old Main landmark to geographic footprint center near origin', () => {
    const world = validateWorldData(worldJson);
    const materials = createCampusMaterials();
    const terrain = loadPublicTerrain();
    const sampler = new TerrainSampler(terrain);
    const result = generateBuildings(world, materials, sampler, { detailed: true });
    const landmark = result.group.getObjectByName('LandmarkOldMain');
    expect(landmark).toBeTruthy();
    const body = landmark!.getObjectByName('OldMainBody') as THREE.Mesh | undefined;
    expect(body).toBeTruthy();
    body!.geometry.computeBoundingBox();
    const box = body!.geometry.boundingBox!.clone();
    box.applyMatrix4(body!.matrixWorld);
    const oldMain = world.landmarks.find((l) => l.name === 'Old Main')!;
    expect(box.min.x).toBeLessThan(oldMain.x);
    expect(box.max.x).toBeGreaterThan(oldMain.x);
    expect(box.min.z).toBeLessThan(oldMain.z);
    expect(box.max.z).toBeGreaterThan(oldMain.z);
    expect(Math.abs(body!.position.y - sampler.sampleFootprintBase(
      world.buildings.find((b) => b.id === 'w35026793')!.footprint.outer,
    ))).toBeLessThan(0.05);
    result.disposeExtras();
    materials.dispose();
  });
});

describe('architecture materials', () => {
  it('exposes a shared palette for all style ids', () => {
    const mats = createArchitectureMaterials();
    for (const id of Object.keys(STYLE_CATALOG) as Array<keyof typeof STYLE_CATALOG>) {
      expect(mats.walls[id]).toBeTruthy();
    }
    mats.dispose();
  });
});

describe('Phase 5A.1 visibility regressions', () => {
  it('builds chunk-local window instances with valid bounding spheres', () => {
    const mats = createArchitectureMaterials();
    const style = STYLE_CATALOG.historic_stone;
    const specs = collectWallWindows(
      {
        outer: [
          [100, 100],
          [130, 100],
          [130, 120],
          [100, 120],
        ],
        holes: [],
      },
      style,
      { baseY: 0, wallTopY: 14, minWorldY: 0 },
    );
    expect(specs.length).toBeGreaterThan(10);
    const group = createWindowInstances(specs, mats);
    expect(group).not.toBeNull();
    let found = 0;
    group!.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        expect(obj.boundingSphere).toBeTruthy();
        expect(obj.boundingSphere!.radius).toBeGreaterThan(1);
        found += 1;
      }
    });
    expect(found).toBeGreaterThan(0);
    group!.userData.disposeGeometry?.();
    mats.dispose();
  });

  it('places Old Main clock faces outside the clock-stage volume', () => {
    const world = validateWorldData(worldJson);
    const outline = world.buildings.find((b) => b.id === 'w35026793')!;
    const landmark = world.landmarks.find((l) => l.name === 'Old Main');
    const mats = createArchitectureMaterials();
    const result = createOldMainLandmark(outline, landmark, 0, mats);
    const stage = result.group.getObjectByName('OldMainClockStage') as THREE.Mesh;
    expect(stage).toBeTruthy();
    const half = (stage.geometry as THREE.BoxGeometry).parameters.width! * 0.5;
    const clocks = result.group.children.filter((c) => c.name === 'OldMainClockFace');
    expect(clocks.length).toBe(4);
    for (const clock of clocks) {
      const dx = Math.abs(clock.position.x - stage.position.x);
      const dz = Math.abs(clock.position.z - stage.position.z);
      const radial = Math.hypot(dx, dz);
      expect(radial).toBeGreaterThan(half);
    }
    expect(result.group.getObjectByName('OldMainDome')).toBeTruthy();
    // Stairs, pediment, columns, and trim are static-merged by material + shadow.
    const mergedPortico = result.group.children.filter((c) =>
      c.name.startsWith('OldMainPortico_'),
    );
    expect(mergedPortico.length).toBeGreaterThanOrEqual(3);
    expect(
      mergedPortico.some(
        (m) => (m.userData.mergedCount as number | undefined) !== undefined &&
          (m.userData.mergedCount as number) >= 8,
      ),
    ).toBe(true);
    mats.dispose();
  });

  it('offsets facade windows outward for CW OSM-style rings', () => {
    const style = STYLE_CATALOG.historic_stone;
    // Clockwise rectangle (OSM bake convention).
    const cw = collectWallWindows(
      {
        outer: [
          [0, 0],
          [0, 12],
          [28, 12],
          [28, 0],
        ],
        holes: [],
      },
      style,
      { baseY: 0, wallTopY: 12, minWorldY: 0 },
    );
    expect(cw.length).toBeGreaterThan(10);
    // South edge at z=12 should push windows to z > 12.
    const southish = cw.filter((w) => w.z > 11.5);
    expect(southish.length).toBeGreaterThan(0);
    expect(southish.every((w) => w.z > 12)).toBe(true);
  });
});
