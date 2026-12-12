import type { WalkDeck } from './walkDecks';
import * as THREE from 'three';
import type { WorldData } from '../data/WorldData';
import { pointInSolid, ringToVec2, type PolygonFootprint } from './Collision';
import { createCampusMaterials, type CampusMaterials } from './materials';
import { generateBuildings } from './campus/BuildingGenerator';
import { generateSurfaces } from './campus/SurfaceGenerator';
import { splitGroupByGrid } from './chunk/splitByGrid';
import { buildContactShade } from './campus/ContactShade';
import { updateTerrainLod } from './terrain/TerrainGenerator';
import { generateVegetation } from './campus/VegetationGenerator';
import { BuildingClearance, collectTriangles } from './campus/BuildingClearance';
import { buildBodyCollision } from './campus/bodyCollision';
import { WalkDeckIndex } from './walkDecks';
import { GrassField } from './campus/GrassField';
import { generateStreetFurniture } from './campus/StreetFurniture';
import { createHorizon } from './horizon';
import type { TerrainGrid } from './terrain/TerrainData';
import {
  createChunkDebugOverlays,
  createTerrainMesh,
} from './terrain/TerrainGenerator';
import { TerrainSampler } from './terrain/TerrainSampler';
import { DEFAULT_CHUNK_SIZE_METERS } from './chunk/ChunkGrid';
import { CollisionSpatialIndex } from './CollisionSpatialIndex';
import { buildSiteWalls } from './campus/SiteWalls';
import { buildRecreation } from './campus/RecreationFacilities';
import { buildNittanyLionShrine } from './campus/NittanyLionShrine';
import { gisLift } from './campus/GisSurfaces';
import { applyLidarHeights } from '../data/lidarHeights';
import type { WorldBuilding } from '../data/WorldData';
import { LANDMARK_BUILDERS } from './campus/landmarks/LandmarkRegistry';
import { BUILDING_STYLE_OVERRIDES } from './campus/architecture/StyleRegistry';
import { isOldMainReplacedBuilding } from './campus/landmarks/OldMain';

export interface CampusBuildStats {
  buildingsRendered: number;
  buildingsSkipped: Array<{ id: string; reason: string }>;
  surfaces: {
    ground: number;
    grass: number;
    garden: number;
    wood: number;
    pitch: number;
    water: number;
    roads: number;
    paths: number;
  };
  surfacesSkipped: Array<{ id: string; reason: string }>;
  treesRendered: number;
  treesGeneratedExtra: number;
  treesSkipped: Array<{ id: string; reason: string }>;
  collisionFootprints: number;
  /** Small colliders: furniture, located props, trunks, site walls. */
  propColliders: number;
  /** Buildings and mapped trees given measured LiDAR heights. */
  lidar: { buildings: number; trees: number };
  /** Outdoor recreation built from the OPP facilities. */
  recreation: { equipment: number; fenceMetres: number; stands: number; poolLanes: number };
  triangleEstimate: number;
  terrainTriangles: number;
  terrainChunks: number;
  windowCount: number;
  detailedBuildings: boolean;
  chunkSizeMeters: number;
  landmarks: Array<{ name: string; x: number; z: number }>;
  spawnNote: string;
  terrain: {
    width: number;
    height: number;
    spacingMeters: number;
    localRange: { min: number; max: number };
    referenceElevationMeters: number;
  };
}

export interface CampusWorldResult {
  group: THREE.Group;
  footprints: PolygonFootprint[];
  collisionIndex: CollisionSpatialIndex;
  spawn: THREE.Vector3;
  spawnYaw: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  materials: CampusMaterials;
  stats: CampusBuildStats;
  attribution: WorldData['attribution'];
  terrainAttribution: { text: string; url: string } | null;
  terrainSampler: TerrainSampler;
  /** Walkable ground: terrain plus the drawn pavement lift on paths/roads. */
  sampleGround: (x: number, z: number) => number;
  /** True on a drawn walk (sidewalk, plaza, footway), not a road or lawn. */
  onWalkway: (x: number, z: number) => boolean;
  walkDecks: WalkDeck[];
  setChunkDebugVisible: (visible: boolean) => void;
  /** Per-frame: grass patch follows the viewer, wind time advances. */
  update: (x: number, z: number, timeSeconds: number) => void;
  dispose: () => void;
}

/**
 * How far (m, High preset) each ground surface class is drawn. Narrow paths
 * are a pixel or two wide past ~800 m and were half the frame's triangles;
 * roads, fields and woods stay out to the fog.
 */
const SURFACE_RANGE: Record<string, number> = {
  Roads: 1500,
  Paths: 850,
  PathsAsphalt: 900,
  PathsPavers: 650,
  PathsGravel: 750,
  Crosswalks: 550,
  GardenAreas: 900,
  // PSU OPP planimetric ground: fine detail (paint, curbs, beds) drops first;
  // carriageways, lots, fields and woods carry the far view.
  // Ground contact shading round buildings: near-field only.
  ContactShade: 350,
  GisLinesWhite: 220,
  GisLinesBlue: 160,
  GisLinesField: 450,
  GisPaintWhite: 300,
  GisPaintYellow: 300,
  GisCurbs: 260,
  GisPlantingBeds: 450,
  GisGravel: 450,
  GisDirt: 600,
  GisSand: 600,
  GisWalksConcrete: 650,
  GisWalksAsphalt: 650,
  GisWalksPavers: 550,
  GisWalksBrick: 650,
  GisRoads: 1500,
};

export function findSafeSpawn(
  data: WorldData,
  footprints: readonly PolygonFootprint[],
  terrain: TerrainSampler,
  playerRadius = 0.35,
): { position: THREE.Vector3; yaw: number; adjusted: boolean; note: string } {
  // Prefer lawn viewpoints facing Old Main (yaw 0 looks north / −Z).
  const candidates: Array<{ x: number; z: number; yaw: number; note: string }> = [];

  const oldMain = data.landmarks.find((l) => l.name === 'Old Main');
  if (oldMain) {
    // yaw 0 = face −Z (north) toward Old Main; camera yaw 0 sits behind on +Z.
    candidates.push(
      {
        x: oldMain.x + 12,
        z: oldMain.z + 68,
        yaw: 0,
        note: 'Old Main lawn — clear facade view',
      },
      {
        x: oldMain.x + 18,
        z: oldMain.z + 78,
        yaw: 0,
        note: 'Old Main lawn — farther south',
      },
      {
        x: oldMain.x - 8,
        z: oldMain.z + 62,
        yaw: 0,
        note: 'Old Main lawn — slight west offset',
      },
      {
        x: oldMain.x,
        z: oldMain.z + 48,
        yaw: 0,
        note: 'Old Main lawn — mid distance',
      },
    );
  }

  candidates.push({
    x: data.spawn.x,
    z: data.spawn.z,
    yaw: 0,
    note: 'dataset spawn facing north',
  });

  for (const candidate of candidates) {
    const point = { x: candidate.x, z: candidate.z };
    const ring = [
      point,
      { x: point.x + playerRadius, z: point.z },
      { x: point.x - playerRadius, z: point.z },
      { x: point.x, z: point.z + playerRadius },
      { x: point.x, z: point.z - playerRadius },
    ];
    if (ring.every((p) => !footprints.some((fp) => pointInSolid(p, fp)))) {
      const y = terrain.sample(candidate.x, candidate.z);
      return {
        position: new THREE.Vector3(candidate.x, y, candidate.z),
        yaw: candidate.yaw,
        adjusted: candidate.note !== 'dataset spawn',
        note: candidate.note,
      };
    }
  }

  const y = terrain.sample(data.spawn.x, data.spawn.z);
  return {
    position: new THREE.Vector3(data.spawn.x, y, data.spawn.z),
    yaw: data.spawn.yaw,
    adjusted: false,
    note: 'fallback dataset spawn (no clear candidate)',
  };
}

function pathRoadSolids(data: WorldData): PolygonFootprint[] {
  const solids: PolygonFootprint[] = [];
  for (const road of data.roads) {
    solids.push({
      id: road.id,
      vertices: ringToVec2(road.polygon.outer),
      holes: road.polygon.holes.map((h) => ringToVec2(h)),
    });
  }
  for (const path of data.paths) {
    solids.push({
      id: path.id,
      vertices: ringToVec2(path.polygon.outer),
      holes: path.polygon.holes.map((h) => ringToVec2(h)),
    });
  }
  return solids;
}

/** Ids of hand-modelled landmarks, whose heights the LiDAR must not change. */
const HAND_BUILT_IDS = new Set<string>([
  ...Object.keys(LANDMARK_BUILDERS),
  ...Object.entries(BUILDING_STYLE_OVERRIDES)
    .filter(([, o]) => o.landmark && o.landmark !== 'schwab' && o.landmark !== 'willard')
    .map(([id]) => id),
]);

/** True for a hand-built landmark outline or one of its parts. */
export function isHandBuiltLandmark(b: WorldBuilding): boolean {
  if (HAND_BUILT_IDS.has(b.id) || (b.parentId !== null && HAND_BUILT_IDS.has(b.parentId))) return true;
  return isOldMainReplacedBuilding(b, 'w35026793');
}

export interface CampusWorldOptions {
  /** When false, use Phase-4 plain extrusions (?style=basic). Default true. */
  detailedBuildings?: boolean;
  /** Temporary magenta window instances (?debugWindows=1). */
  debugWindows?: boolean;
}

/**
 * Procedural University Park campus from baked world.json + terrain grid.
 */
export function createCampusWorld(
  data: WorldData,
  terrainGrid: TerrainGrid,
  options: CampusWorldOptions = {},
): CampusWorldResult {
  const detailedBuildings = options.detailedBuildings !== false;
  const debugWindows = options.debugWindows === true;
  const lidarApplied = applyLidarHeights(data, isHandBuiltLandmark);
  const materials = createCampusMaterials();
  const root = new THREE.Group();
  root.name = 'CampusWorld';

  const terrainSampler = new TerrainSampler(terrainGrid);
  const terrainMesh = createTerrainMesh(terrainSampler, materials.ground, {
    chunkSizeMeters: DEFAULT_CHUNK_SIZE_METERS,
  });
  root.add(terrainMesh.group);
  const lodAt = new THREE.Vector2(Infinity, Infinity);

  const buildings = generateBuildings(data, materials, terrainSampler, {
    detailed: detailedBuildings,
    debugWindows,
  });
  // Overhangs (minY rings) are open at ground level: paths and trees pass under.
  const groundSolids = buildings.collisionFootprints.filter((fp) => !fp.overhead);
  const surfaces = generateSurfaces(
    data,
    materials,
    terrainSampler,
    groundSolids,
    buildings.roofDecks,
  );
  // The rendered building triangles: tree crowns and body collision read them.
  const buildingTris = collectTriangles(buildings.group);
  // The Nittany Lion Shrine in its grove by Rec Hall (no trunk on the shrine).
  const shrine = buildNittanyLionShrine((x, z) => terrainSampler.sample(x, z) + surfaces.pavementOffsetAt(x, z));
  const vegetation = generateVegetation(
    data,
    materials,
    [...groundSolids, shrine.trunkClear],
    terrainSampler,
    pathRoadSolids(data),
    buildings.canopyClearFootprints,
    // Crowns are checked against the built walls, roofs and overhangs.
    new BuildingClearance(buildingTris),
  );

  // Campus-wide surfaces were single meshes 2.7 km across; split them so
  // what is behind the camera is culled.
  // `?contact=0` drops the ground contact band (for side-by-side checks).
  if (typeof location === 'undefined' || new URLSearchParams(location.search).get('contact') !== '0') {
    const standing = new Set(groundSolids.map((f) => f.id));
    const contact = buildContactShade(
      data.buildings.filter((b) => standing.has(b.id) && b.height >= 2.5),
      terrainSampler,
      vegetation.trunkColliders,
    );
    if (contact) surfaces.group.add(contact);
  }
  splitGroupByGrid(surfaces.group, DEFAULT_CHUNK_SIZE_METERS);
  for (const piece of surfaces.group.children) {
    piece.userData.detailRole = 'surface';
    piece.userData.surfaceRange = SURFACE_RANGE[piece.name] ?? 1500;
  }
  root.add(surfaces.group);
  root.add(buildings.group);
  root.add(vegetation.group);

  // Building solids only: ground masks and prop placement read this one.
  const buildingIndex = new CollisionSpatialIndex(buildings.collisionFootprints, {
    cellSize: 32,
  });

  const pavedIndex = new CollisionSpatialIndex(buildings.pavedFootprints, { cellSize: 32 });
  const insideBuilding = (x: number, z: number) =>
    buildingIndex.query({ x, z }, 0.15).some((fp) => pointInSolid({ x, z }, fp)) ||
    pavedIndex.query({ x, z }, 0.15).some((fp) => pointInSolid({ x, z }, fp));
  const grass = new GrassField({
    groundAt: (x, z) => terrainSampler.sample(x, z),
    blocked: (x, z) => surfaces.pavementOffsetAt(x, z) > 0 || insideBuilding(x, z),
    color: materials.lawnColor,
  });
  root.add(grass.mesh);

  // Ramps, bridges and passages people walk on. Built here so street
  // furniture can keep out from under them.
  const deckIndex = new WalkDeckIndex(buildings.walkDecks);
  // A lamp, bench or bin standing on the ground where a deck passes less
  // than a lamp's height overhead would come up through the deck: a lamp
  // set along the footpath under the low end of the Westgate ramp did. One
  // well under a bridge stays.
  const UNDER_DECK_CLEAR = 5;
  const underDeck = (x: number, z: number) => {
    const g = terrainSampler.sample(x, z) + surfaces.pavementOffsetAt(x, z);
    return deckIndex.anyHeightIn(x, z, g + 0.15, g + UNDER_DECK_CLEAR);
  };
  const located = [...(data.gisSurfaces?.points ?? []), ...(data.props ?? [])]
    .filter((p) => !insideBuilding(p.x, p.z) && !underDeck(p.x, p.z))
    .map((p) => ({ kind: p.k, x: p.x, z: p.z, yaw: yawTowardNearestPath(data, p.x, p.z) }));
  const furniture = generateStreetFurniture(data, {
    groundAt: (x, z) => terrainSampler.sample(x, z) + surfaces.pavementOffsetAt(x, z),
    blocked: (x, z) => insideBuilding(x, z) || underDeck(x, z),
    onPavement: (x, z) => surfaces.pavementOffsetAt(x, z) > 0,
    located,
  });
  root.add(furniture.group);

  // Penn State OPP site and retaining walls (outlines; heights from the ground).
  const siteWalls = buildSiteWalls(data.gisSurfaces?.walls ?? [], terrainSampler, insideBuilding);
  if (siteWalls.geometry) {
    const wallGroup = new THREE.Group();
    wallGroup.name = 'SiteWallsGroup';
    const wallMesh = new THREE.Mesh(siteWalls.geometry, materials.siteWall);
    wallMesh.name = 'SiteWalls';
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    wallGroup.add(wallMesh);
    splitGroupByGrid(wallGroup, DEFAULT_CHUNK_SIZE_METERS);
    for (const piece of wallGroup.children) {
      piece.userData.detailRole = 'surface';
      piece.userData.surfaceRange = 600;
    }
    root.add(wallGroup);
  }

  // Outdoor recreation: nets, goals, hoops, court and pool fences, stands.
  const gis = data.gisSurfaces;
  const recreation = buildRecreation(
    gis?.facilities,
    (gis?.polygons ?? []).filter((p) => p.c === 'pool'),
    gisLift('pool', gis?.classOrder ?? []),
    (x, z) => terrainSampler.sample(x, z) + surfaces.pavementOffsetAt(x, z),
    (x, z) => terrainSampler.sample(x, z),
  );
  splitGroupByGrid(recreation.group, DEFAULT_CHUNK_SIZE_METERS);
  for (const piece of recreation.group.children) {
    piece.userData.detailRole = 'surface';
    piece.userData.surfaceRange = 500;
  }
  root.add(recreation.group);
  root.add(shrine.group);

  // The player's broad phase: buildings plus props, trunks, site walls and
  // recreation equipment. The camera also checks trunks.
  // Steps, cheek blocks, seat walls, tables, boulders and other landmark
  // geometry without a solid of its own: treads become decks, the rest solid.
  // Applied to the Pattee and Paterno libraries (front steps, cheek blocks,
  // terrace walls, entrance piers); add other landmarks here as they are checked.
  const BODY_COLLISION_LANDMARKS = /^Landmark(Pattee|Paterno)$/;
  const landmarkMeshes = new THREE.Group();
  for (const child of [...buildings.group.children]) {
    if (BODY_COLLISION_LANDMARKS.test(child.name)) landmarkMeshes.children.push(child);
  }
  const body = buildBodyCollision(collectTriangles(landmarkMeshes), {
    solids: buildingIndex,
    decks: deckIndex,
    ground: (x, z) => terrainSampler.sample(x, z) + surfaces.pavementOffsetAt(x, z),
    roughGround: (x, z) => terrainSampler.sample(x, z),
  });
  root.userData.bodyCollision = body.stats;
  const propColliders = [
    ...body.colliders,
    ...furniture.colliders,
    ...vegetation.trunkColliders,
    ...siteWalls.colliders,
    ...recreation.colliders,
    ...shrine.colliders,
  ];
  const collisionIndex = new CollisionSpatialIndex([...buildings.collisionFootprints, ...propColliders], {
    cellSize: 32,
  });

  const tb = terrainGrid.meta;
  const horizon = createHorizon({
    nearGround: (x, z) => terrainSampler.sample(x, z),
    bounds: {
      minX: tb.originLocal.x,
      maxX: tb.originLocal.x + (tb.width - 1) * tb.spacingMeters,
      minZ: tb.originLocal.z,
      maxZ: tb.originLocal.z + (tb.height - 1) * tb.spacingMeters,
    },
  });
  root.add(horizon.object);

  const chunkDebug = createChunkDebugOverlays(
    terrainMesh.chunks,
    DEFAULT_CHUNK_SIZE_METERS,
    28,
  );
  chunkDebug.visible = false;
  root.add(chunkDebug);

  const spawnInfo = findSafeSpawn(data, buildings.collisionFootprints, terrainSampler);
  const spawn = spawnInfo.position;

  const stats: CampusBuildStats = {
    buildingsRendered: buildings.renderedCount,
    buildingsSkipped: buildings.skipped,
    surfaces: surfaces.counts,
    surfacesSkipped: surfaces.skipped,
    treesRendered: vegetation.treeCount,
    treesGeneratedExtra: vegetation.generatedExtra,
    treesSkipped: vegetation.skipped,
    collisionFootprints: buildings.collisionFootprints.length,
    propColliders: propColliders.length,
    lidar: lidarApplied,
    recreation: recreation.counts,
    triangleEstimate: buildings.triangleEstimate + terrainMesh.triangleCount,
    terrainTriangles: terrainMesh.triangleCount,
    terrainChunks: terrainMesh.chunkCount,
    windowCount: buildings.windowCount,
    detailedBuildings: buildings.detailed,
    chunkSizeMeters: DEFAULT_CHUNK_SIZE_METERS,
    landmarks: data.landmarks.map((l) => ({ name: l.name, x: l.x, z: l.z })),
    spawnNote: spawnInfo.note,
    terrain: {
      width: terrainGrid.meta.width,
      height: terrainGrid.meta.height,
      spacingMeters: terrainGrid.meta.spacingMeters,
      localRange: terrainGrid.meta.localElevationRangeMeters,
      referenceElevationMeters: terrainGrid.meta.referenceElevationMeters,
    },
  };

  console.info('[CampusWorld]', {
    spawn: { note: spawnInfo.note, x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawnInfo.yaw },
    terrain: stats.terrain,
    detailedBuildings: stats.detailedBuildings,
    stats: {
      buildingsRendered: stats.buildingsRendered,
      windowCount: stats.windowCount,
      treesRendered: stats.treesRendered,
      treesGeneratedExtra: stats.treesGeneratedExtra,
      roads: stats.surfaces.roads,
      paths: stats.surfaces.paths,
      terrainTriangles: stats.terrainTriangles,
      terrainChunks: stats.terrainChunks,
      chunkSizeMeters: stats.chunkSizeMeters,
      triangleEstimate: stats.triangleEstimate,
      collisionCells: collisionIndex.cellCount(),
    },
  });

  return {
    group: root,
    footprints: buildings.collisionFootprints,
    collisionIndex,
    spawn,
    spawnYaw: spawnInfo.yaw,
    bounds: surfaces.bounds,
    materials,
    stats,
    attribution: data.attribution,
    terrainAttribution: terrainGrid.meta.attribution
      ? {
          text: terrainGrid.meta.attribution.text,
          url: terrainGrid.meta.attribution.url,
        }
      : { text: 'Elevation: USGS 3DEP', url: 'https://www.usgs.gov/3d-elevation-program' },
    terrainSampler,
    sampleGround: (x, z) => terrainSampler.sample(x, z) + surfaces.pavementOffsetAt(x, z),
    onWalkway: (x, z) => surfaces.walkwayAt(x, z),
    walkDecks: deckIndex.decks,
    setChunkDebugVisible: (visible: boolean) => {
      chunkDebug.visible = visible;
    },
    update: (x, z, t) => {
      grass.update(x, z, t);
      // Terrain detail follows the viewer; re-pick only after moving ~8 m.
      if (Math.abs(x - lodAt.x) + Math.abs(z - lodAt.y) > 8) {
        lodAt.set(x, z);
        updateTerrainLod(terrainMesh.group, x, z);
      }
    },
    dispose: () => {
      for (const c of terrainMesh.group.children) {
        for (const g of (c.userData.lods as THREE.BufferGeometry[] | undefined) ?? []) g.dispose();
      }
      grass.dispose();
      furniture.dispose();
      horizon.dispose();
      const disposeDebug = chunkDebug.userData.dispose as (() => void) | undefined;
      disposeDebug?.();
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          obj.geometry.dispose();
        }
        // Batched trees also hold matrix, index and colour textures.
        if (obj instanceof THREE.BatchedMesh) obj.dispose();
      });
      const disposeFoliage = vegetation.group.userData.disposeFoliageMats as
        | (() => void)
        | undefined;
      disposeFoliage?.();
      buildings.disposeExtras();
      materials.dispose();
    },
  };
}

/**
 * Yaw (three.js, about +Y) that turns a prop's local +Z toward the nearest
 * footpath or road centreline within 25 m; 0 when none is near.
 */
export function yawTowardNearestPath(data: Pick<WorldData, 'paths' | 'roads'>, x: number, z: number): number {
  let best = 25 * 25;
  let tx = 0;
  let tz = 0;
  let found = false;
  for (const list of [data.paths, data.roads]) {
    for (const path of list) {
      const pts = path.centerline;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const dx = b[0]! - a[0]!;
        const dz = b[1]! - a[1]!;
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - a[0]!) * dx + (z - a[1]!) * dz) / l2));
        const px = a[0]! + dx * t;
        const pz = a[1]! + dz * t;
        const d2 = (px - x) ** 2 + (pz - z) ** 2;
        if (d2 < best && d2 > 1e-4) {
          best = d2;
          tx = px - x;
          tz = pz - z;
          found = true;
        }
      }
    }
  }
  // Local +Z maps to (sin yaw, cos yaw).
  return found ? Math.atan2(tx, tz) : 0;
}
