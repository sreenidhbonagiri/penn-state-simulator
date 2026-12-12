import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { RingPolygon, WorldData, WorldPathLike } from '../../data/WorldData';
import {
  pointInSolid,
  ringToVec2,
  type PolygonFootprint,
} from '../Collision';
import { CollisionSpatialIndex } from '../CollisionSpatialIndex';
import type { CampusMaterials } from '../materials';
import type { TerrainSampler } from '../terrain/TerrainSampler';
import {
  createDrapedSurfaceGeometry,
  createLevelWaterGeometry,
  expandPolygon,
  footprintAreaApprox,
  polygonCentroid,
  createConformedPolygonGeometry,
} from './ringGeometry';
import {
  GIS_CLASS_STYLE,
  pavePolygon,
  sidewalkAxis,
  setPavementColor,
  poolWaterLevel,
  CURB_RISE,
  buildCurbSides,
  buildGisLineGeometry,
  createGisMaterials,
  gisLift,
  gisRing,
} from './GisSurfaces';

/** Path Y lift above terrain — keep small so feet (terrain-grounded) do not sink. */
export const PATH_SURFACE_LIFT = 0.05;
/**
 * Tiny outward grow of path rings: closes float hairlines where adjacent OSM
 * ribbons touch, while keeping mapped widths (±0.1 m). Junction wedges are
 * closed by round joins at shared centerline nodes instead of by inflating
 * every footway (the old 0.85 m grow turned 2.5 m walks into 4.2 m ones).
 */
export const PATH_COVERAGE_EXPAND = 0.1;

export type PathSurfaceClass = 'concrete' | 'asphalt' | 'pavers' | 'gravel';

/**
 * Map an OSM `surface` tag to the drawn pavement class. `null` means the way
 * is not paved (surface=grass): it is a worn line across lawn, so it is left
 * to the lawn instead of being drawn as a concrete strip.
 */
export function pathSurfaceClass(path: WorldPathLike): PathSurfaceClass | null {
  const surface = (path.surface ?? path.tags?.surface ?? '').toLowerCase();
  switch (surface) {
    case 'grass':
    case 'grass_paver':
      return null;
    case 'asphalt':
      return 'asphalt';
    case 'paving_stones':
    case 'sett':
    case 'bricks':
    case 'brick':
    case 'cobblestone':
    case 'unhewn_cobblestone':
      return 'pavers';
    case 'gravel':
    case 'fine_gravel':
    case 'dirt':
    case 'compacted':
    case 'ground':
    case 'earth':
    case 'pebblestone':
    case 'unpaved':
    case 'wood':
    case 'woodchips':
      return 'gravel';
    default:
      // concrete, concrete:plates, paved, untagged campus walks.
      return 'concrete';
  }
}

/** Segments for round junction joins. */
const JOIN_SEGMENTS = 14;

function discPolygon(cx: number, cz: number, radius: number): RingPolygon {
  const outer: number[][] = [];
  for (let i = 0; i < JOIN_SEGMENTS; i++) {
    const a = (i / JOIN_SEGMENTS) * Math.PI * 2;
    outer.push([cx + Math.cos(a) * radius, cz + Math.sin(a) * radius]);
  }
  return { outer, holes: [] } as unknown as RingPolygon;
}

const nodeKey = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;
const baseWayId = (id: string) => id.split('#')[0]!;

/**
 * Centerline nodes shared by two or more distinct ways (paths or roads). OSM
 * ribbons are flat-capped, so where ways meet at an angle a lawn wedge shows
 * between them; a round join at the shared node closes it exactly.
 */
function sharedNodes(ways: readonly WorldPathLike[]): Set<string> {
  const owners = new Map<string, string>();
  const shared = new Set<string>();
  for (const way of ways) {
    const base = baseWayId(way.id);
    for (const pt of way.centerline ?? []) {
      const key = nodeKey(pt[0]!, pt[1]!);
      const prev = owners.get(key);
      if (prev === undefined) owners.set(key, base);
      else if (prev !== base) shared.add(key);
    }
  }
  return shared;
}

/**
 * Round joins for one way at its shared nodes. Each way contributes discs once
 * (building-clip fragments share a centerline), never inside a building.
 */
function junctionDiscs(
  way: WorldPathLike,
  shared: Set<string>,
  done: Set<string>,
  solids: readonly PolygonFootprint[],
  pad: number,
): RingPolygon[] {
  const base = baseWayId(way.id);
  if (done.has(base)) return [];
  done.add(base);
  const out: RingPolygon[] = [];
  const radius = Math.max(0.5, way.width / 2) + pad;
  for (const pt of way.centerline ?? []) {
    const x = pt[0]!;
    const z = pt[1]!;
    if (!shared.has(nodeKey(x, z))) continue;
    if (solids.some((fp) => pointInSolid({ x, z }, fp))) continue;
    out.push(discPolygon(x, z, radius));
  }
  return out;
}

/**
 * Continental crosswalk bars along a `footway=crossing` centerline, kept only
 * where the bar sits on a road: 0.5 m bars every 1.1 m, as wide as the walk.
 */
function crosswalkBars(
  way: WorldPathLike,
  onRoad: (x: number, z: number) => boolean,
): RingPolygon[] {
  const line = way.centerline ?? [];
  const half = Math.max(1.5, way.width / 2 + 0.25);
  const bars: RingPolygon[] = [];
  const spacing = 1.1;
  const barLen = 0.5;
  let carry = spacing / 2;
  for (let i = 0; i + 1 < line.length; i++) {
    const ax = line[i]![0]!;
    const az = line[i]![1]!;
    const bx = line[i + 1]![0]!;
    const bz = line[i + 1]![1]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const nx = -dz;
    const nz = dx;
    let t = carry;
    for (; t + barLen / 2 <= len; t += spacing) {
      const cx = ax + dx * t;
      const cz = az + dz * t;
      if (!onRoad(cx, cz)) continue;
      const h = barLen / 2;
      bars.push({
        outer: [
          [cx - dx * h - nx * half, cz - dz * h - nz * half],
          [cx + dx * h - nx * half, cz + dz * h - nz * half],
          [cx + dx * h + nx * half, cz + dz * h + nz * half],
          [cx - dx * h + nx * half, cz - dz * h + nz * half],
        ],
        holes: [],
      } as unknown as RingPolygon);
    }
    carry = t - len;
  }
  return bars;
}
/** Official ground classes people walk on (sidewalks, plazas, walks). */
const GIS_WALK_CLASSES = new Set(['concrete', 'pavers', 'brick', 'asphalt']);

/** Road Y lift above terrain (just above paths so roads win where they overlap). */
export const ROAD_SURFACE_LIFT = 0.06;
/** Garden / wood / pitch lift: above terrain, below every pavement. */
/** Gardens larger than this (m²) render as the terrain lawn. */
export const GARDEN_BED_MAX_AREA = 250;
export const LAND_COVER_LIFT = 0.02;
/** Crosswalk paint sits just above the road surface. */
export const CROSSWALK_LIFT = ROAD_SURFACE_LIFT + 0.012;

export interface SurfaceGenerationResult {
  group: THREE.Group;
  counts: {
    ground: number;
    grass: number;
    garden: number;
    wood: number;
    pitch: number;
    water: number;
    roads: number;
    paths: number;
    /** surface=grass ways left to the lawn. */
    unpavedPaths: number;
    crosswalkBars: number;
    gisPolygons: number;
    gisLines: number;
  };
  skipped: Array<{ id: string; reason: string }>;
  /**
   * Height of drawn pavement above bare terrain at (x, z): ROAD_SURFACE_LIFT /
   * PATH_SURFACE_LIFT on roads / paths, else 0. Pavement is conformed to the
   * terrain grid, so terrain + this is exactly the drawn surface — use it for
   * grounding so feet stand on sidewalks instead of 5 cm inside them.
   */
  pavementOffsetAt: (x: number, z: number) => number;
  /**
   * True on a drawn walk: a footway or pedestrian way, or an official walk
   * polygon (concrete, pavers, brick, asphalt walk). Roads, parking, beds,
   * curbs and steps are not walks.
   */
  walkwayAt: (x: number, z: number) => boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export function isIndoorOrSubsurfacePath(path: WorldPathLike): string | null {
  const tags = path.tags ?? {};
  if (tags.indoor === 'yes' || tags.indoor === 'room') {
    return 'indoor';
  }
  if (tags['building:part']) {
    return 'building_part_path';
  }
  if (typeof tags.layer === 'string') {
    const layer = Number(tags.layer);
    if (Number.isFinite(layer) && layer < 0) {
      return 'subsurface_layer';
    }
  }
  if (typeof tags.level === 'string' && /^-/.test(tags.level)) {
    return 'subsurface_level';
  }
  if (tags.tunnel === 'yes') {
    return 'tunnel';
  }
  // Bridges / elevated ways should not be forced onto bare-earth DEM.
  if (tags.bridge === 'yes' || tags.location === 'bridge') {
    return 'bridge_or_elevated';
  }
  return null;
}

/**
 * True when a path is enclosed by building solids (indoor corridors). The
 * vertex-mean centroid alone is not enough: a sidewalk wrapping a building
 * corner has its centroid inside the building while the pavement is outside,
 * and was dropped (green gaps). Require most outline vertices inside as well.
 */
export function pathInsideSolid(
  path: WorldPathLike,
  solids: readonly PolygonFootprint[],
): boolean {
  const centroid = polygonCentroid(path.polygon);
  if (!solids.some((fp) => pointInSolid(centroid, fp))) return false;
  const outer = path.polygon.outer;
  let inside = 0;
  for (const p of outer) {
    const point = { x: p[0]!, z: p[1]! };
    if (solids.some((fp) => pointInSolid(point, fp))) inside += 1;
  }
  return inside / outer.length >= 0.5;
}

/**
 * Per-vertex unit direction of the path's centreline (nearest segment), so the
 * pavement shader can saw control joints across the walk at real panel
 * spacing. Junction discs and paths without a line get (0, 0): no joints.
 */
export function addPathDirection(geometry: THREE.BufferGeometry, line: number[][] | undefined): void {
  const pos = geometry.getAttribute('position');
  const dir = new Float32Array(pos.count * 2);
  if (line && line.length >= 2) {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      let best = Infinity;
      let dx = 0;
      let dz = 0;
      for (let k = 0; k < line.length - 1; k++) {
        const a = line[k]!;
        const b = line[k + 1]!;
        const sx = b[0]! - a[0]!;
        const sz = b[1]! - a[1]!;
        const len2 = sx * sx + sz * sz;
        if (len2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - a[0]!) * sx + (z - a[1]!) * sz) / len2));
        const ex = a[0]! + sx * t - x;
        const ez = a[1]! + sz * t - z;
        const d2 = ex * ex + ez * ez;
        if (d2 < best) {
          best = d2;
          const len = Math.sqrt(len2);
          dx = sx / len;
          dz = sz / len;
        }
      }
      dir[i * 2] = dx;
      dir[i * 2 + 1] = dz;
    }
  }
  geometry.setAttribute('aSdDir', new THREE.BufferAttribute(dir, 2));
}

function normalizeForMerge(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  // Conformed geometry is non-indexed position+normal; normalize so
  // mergeGeometries can batch every piece.
  const forMerge = geometry.index ? geometry.toNonIndexed() : geometry;
  if (forMerge !== geometry) geometry.dispose();
  forMerge.deleteAttribute('uv');
  forMerge.deleteAttribute('uv1');
  forMerge.deleteAttribute('uv2');
  if (!forMerge.getAttribute('normal')) forMerge.computeVertexNormals();
  return forMerge;
}

function polygonToFootprint(id: string, polygon: RingPolygon): PolygonFootprint {
  return {
    id,
    vertices: ringToVec2(polygon.outer),
    holes: polygon.holes.map((hole) => ringToVec2(hole)),
  };
}

function mergeOrSkip(
  geometries: THREE.BufferGeometry[],
  material: THREE.Material,
  name: string,
  group: THREE.Group,
): void {
  if (geometries.length === 0) {
    return;
  }
  const merged = mergeGeometries(geometries, false);
  for (const geo of geometries) {
    geo.dispose();
  }
  if (!merged) {
    return;
  }
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  // Surfaces are draped with a positive Y lift; avoid aggressive polygonOffset
  // which can open sky-colored depth holes when viewed nearly top-down.
  if (!Array.isArray(material)) {
    material.polygonOffset = true;
    // Paths/roads bias further forward; land cover biases back so chords lose.
    // Equal-lift path classes get distinct units so junction overlaps have a
    // fixed winner (pavers > asphalt > concrete > gravel); paint wins on roads.
    // Roads sit 1 cm above paths AND get the strongest path bias, so a path
    // piece reaching onto the carriageway never shows through it.
    const bias: Record<string, [number, number]> = {
      Roads: [-2, -9],
      PathsGravel: [-2, -3],
      Paths: [-2, -4],
      PathsAsphalt: [-2, -5],
      PathsPavers: [-2, -6],
      Crosswalks: [-3, -12],
    };
    const gisUnits = GIS_MESH_RANK.get(name);
    const [factor, units] = bias[name] ?? (gisUnits !== undefined ? [-2, -4 - gisUnits] : [1, 2]);
    material.polygonOffsetFactor = factor;
    material.polygonOffsetUnits = units;
    material.depthWrite = true;
  }
  // Draw pavement after land cover so overlapping OSM grass under paths stays hidden.
  if (name === 'GrassAreas' || name === 'GardenAreas' || name === 'WoodAreas' || name === 'PitchAreas') {
    mesh.renderOrder = 0;
  } else if (name === 'Roads') {
    mesh.renderOrder = 1;
  } else if (name.startsWith('Paths')) {
    mesh.renderOrder = 2;
  } else if (name === 'Crosswalks' || name.startsWith('GisPaint') || name.startsWith('GisLines')) {
    mesh.renderOrder = 3;
  } else if (name.startsWith('Gis')) {
    mesh.renderOrder = 1;
  }
  group.add(mesh);
}

/** Polygon-offset rank per GIS mesh (higher draws over lower). */
const GIS_MESH_RANK = new Map<string, number>();

export function generateSurfaces(
  data: WorldData,
  materials: CampusMaterials,
  terrain: TerrainSampler,
  buildingSolids: readonly PolygonFootprint[] = [],
  roofDecks: ReadonlyArray<{ ring: number[][]; y: number }> = [],
): SurfaceGenerationResult {
  const group = new THREE.Group();
  group.name = 'CampusSurfaces';
  const skipped: Array<{ id: string; reason: string }> = [];
  const counts = {
    ground: 0,
    grass: 0,
    garden: 0,
    wood: 0,
    pitch: 0,
    water: 0,
    roads: 0,
    paths: 0,
    unpavedPaths: 0,
    crosswalkBars: 0,
    gisPolygons: 0,
    gisLines: 0,
  };

  // Terrain mesh replaces the old flat ground plane.
  const b = terrain.bounds;
  const bounds = {
    minX: b.minX,
    maxX: b.maxX,
    minZ: b.minZ,
    maxZ: b.maxZ,
  };
  counts.ground = 1;

  // Plan every pavement piece once; the meshes and the grounding lookup
  // (pavementOffsetAt) are both built from this list so they always agree.
  const gis = data.gisSurfaces;
  const goneRoads = new Set(gis?.suppress.roads ?? []);
  const gonePaths = new Set(gis?.suppress.paths ?? []);
  const shared = sharedNodes([...data.roads, ...data.paths]);
  const roadColors = new Map<string, number>();
  const roadPieces: Array<{ id: string; polygon: RingPolygon }> = [];
  const roadDiscDone = new Set<string>();
  // Road joins only where roads meet roads (a footway touching a road must
  // not grow an asphalt disc onto the sidewalk).
  const roadShared = sharedNodes(data.roads);
  for (const road of data.roads) {
    if (goneRoads.has(road.id)) {
      skipped.push({ id: road.id, reason: 'gis_replaced' });
      continue;
    }
    // The remaining OSM roads include concrete drives and gravel lanes.
    const finish = road.surface ?? road.tags?.surface;
    if (finish === 'gravel') roadColors.set(road.id, materials.pathGravel.color.getHex());
    if (finish === 'concrete') roadColors.set(road.id, materials.path.color.getHex());
    roadPieces.push({ id: road.id, polygon: road.polygon });
    for (const disc of junctionDiscs(road, roadShared, roadDiscDone, buildingSolids, 0)) {
      roadPieces.push({ id: `${road.id}@join`, polygon: disc });
    }
  }
  const pathPieces: Array<{ id: string; polygon: RingPolygon; cls: PathSurfaceClass }> = [];
  const pathDiscDone = new Set<string>();
  const crossings: WorldPathLike[] = [];
  let pathCount = 0;
  let unpaved = 0;
  for (const path of data.paths) {
    if (gonePaths.has(path.id)) {
      skipped.push({ id: path.id, reason: 'gis_replaced' });
      continue;
    }
    const indoorReason = isIndoorOrSubsurfacePath(path);
    if (indoorReason) {
      skipped.push({ id: path.id, reason: indoorReason });
      continue;
    }
    if (buildingSolids.length > 0 && pathInsideSolid(path, buildingSolids)) {
      skipped.push({ id: path.id, reason: 'inside_building' });
      continue;
    }
    if (footprintAreaApprox(path.polygon) < 0.5) {
      skipped.push({ id: path.id, reason: 'degenerate_surface' });
      continue;
    }
    const cls = pathSurfaceClass(path);
    if (!cls) {
      skipped.push({ id: path.id, reason: 'unpaved_grass' });
      unpaved += 1;
      continue;
    }
    const isCrossing = path.tags?.footway === 'crossing';
    // A crossing's `surface` describes the carriageway it crosses; the only
    // part drawn above the road is its curb-ramp end on the sidewalk, which is
    // concrete. The sidewalk it meets owns the round join.
    pathPieces.push({
      id: path.id,
      polygon: expandPolygon(path.polygon, PATH_COVERAGE_EXPAND),
      cls: isCrossing ? 'concrete' : cls,
    });
    pathCount += 1;
    if (isCrossing) {
      crossings.push(path);
      continue;
    }
    for (const disc of junctionDiscs(path, shared, pathDiscDone, buildingSolids, PATH_COVERAGE_EXPAND)) {
      pathPieces.push({ id: `${path.id}@join`, polygon: disc, cls });
    }
  }

  // Pockets of lawn the outlines leave between walks and roads are paved
  // like the walk (or road) they border.
  if (data.pavementFills?.length) {
    const pathById = new Map(data.paths.map((p) => [p.id, p] as const));
    const roadIds = new Set(data.roads.map((r) => r.id));
    for (const fill of data.pavementFills) {
      if (goneRoads.has(fill.neighbour) || gonePaths.has(fill.neighbour)) continue;
      const polygon: RingPolygon = { outer: fill.outer, holes: [] };
      const path = pathById.get(fill.neighbour);
      if (path) {
        const cls = path.tags?.footway === 'crossing' ? 'concrete' : pathSurfaceClass(path);
        if (cls) pathPieces.push({ id: `${path.id}@fill`, polygon: expandPolygon(polygon, PATH_COVERAGE_EXPAND), cls });
      } else if (roadIds.has(fill.neighbour)) {
        roadPieces.push({ id: `${fill.neighbour}@fill`, polygon });
      }
    }
  }

  // Official Penn State ground polygons, drawn per class at banded lifts.
  const gisPieces: Array<{ id: string; polygon: RingPolygon; cls: string; lift: number; finish: string | undefined }> = [];
  if (gis) {
    gis.polygons.forEach((p, i) => {
      if (!GIS_CLASS_STYLE[p.c]) return;
      gisPieces.push({ id: `gis:${i}`, polygon: gisRing(p), cls: p.c, finish: p.m, lift: gisLift(p.c, gis.classOrder) });
    });
  }
  const liftById = new Map<string, number>();
  const pavementFootprints: PolygonFootprint[] = [];
  for (const piece of [...roadPieces, ...pathPieces]) {
    if (footprintAreaApprox(piece.polygon) >= 0.5) {
      pavementFootprints.push(polygonToFootprint(piece.id, piece.polygon));
    }
  }
  for (const piece of gisPieces) {
    const style = GIS_CLASS_STYLE[piece.cls]!;
    if (!style.blocksGrass && !piece.cls.startsWith('paint')) continue;
    if (footprintAreaApprox(piece.polygon) < 0.05) continue;
    pavementFootprints.push(polygonToFootprint(piece.id, piece.polygon));
    liftById.set(piece.id, piece.lift);
  }
  const roadIds = new Set(roadPieces.map((r) => r.id));
  const walkIds = new Set<string>(pathPieces.map((p) => p.id));
  for (const piece of gisPieces) if (GIS_WALK_CLASSES.has(piece.cls)) walkIds.add(piece.id);
  const pavementIndex = new CollisionSpatialIndex(pavementFootprints, {
    cellSize: 24,
  });

  const collectDraped = (
    items: Array<{ id: string; polygon: RingPolygon }>,
    yOffset: number,
    counter: keyof typeof counts,
    material: THREE.Material,
    meshName: string,
    maxSegment = 2.5,
    conform = false,
  ) => {
    const geometries: THREE.BufferGeometry[] = [];
    let featureCount = 0;
    for (const item of items) {
      if (footprintAreaApprox(item.polygon) < 0.5) {
        skipped.push({ id: item.id, reason: 'degenerate_surface' });
        continue;
      }
      const geometry = createDrapedSurfaceGeometry(
        item.polygon,
        terrain,
        yOffset,
        maxSegment,
        conform ? { conformToTerrain: true } : undefined,
      );
      if (!geometry) {
        skipped.push({ id: item.id, reason: 'surface_shape_failed' });
        continue;
      }
      if (counter === 'roads') {
        setPavementColor(geometry, roadColors.get(item.id.replace(/@(join|fill)$/, '')) ?? 0x575757);
      }
      geometries.push(geometry);
      featureCount += 1;
    }
    mergeOrSkip(geometries, material, meshName, group);
    counts[counter] = featureCount;
  };

  // Mapped lawn uses the exact terrain lawn material, so it is not drawn as a
  // second overlay (coplanar overlays z-fought and shaded differently).
  counts.grass = data.areas.filter(
    (a) => a.kind === 'grass' && footprintAreaApprox(a.polygon) >= 0.5,
  ).length;
  // Distinct land cover is conformed to the terrain grid like pavement, so the
  // stack is exact everywhere: terrain 0 < land cover < paths < roads.
  // OSM leisure=garden on campus is mostly landscaped lawn under trees; drawn
  // as a planted bed it left large darker patches with hard edges. Only
  // bed-sized gardens keep the mulch-and-planting look; the rest are lawn.
  collectDraped(
    data.areas.filter((a) => a.kind === 'garden' && footprintAreaApprox(a.polygon) <= GARDEN_BED_MAX_AREA),
    LAND_COVER_LIFT,
    'garden',
    materials.garden,
    'GardenAreas',
    1,
    true,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'wood'),
    LAND_COVER_LIFT,
    'wood',
    materials.wood,
    'WoodAreas',
    1.5,
    true,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'pitch'),
    LAND_COVER_LIFT + 0.005,
    'pitch',
    materials.pitch,
    'PitchAreas',
    1.5,
    true,
  );

  // Water stays level (not draped on slopes).
  {
    const geometries: THREE.BufferGeometry[] = [];
    let featureCount = 0;
    for (const area of data.areas.filter((a) => a.kind === 'water')) {
      if (footprintAreaApprox(area.polygon) < 0.5) {
        skipped.push({ id: area.id, reason: 'degenerate_surface' });
        continue;
      }
      const geometry = createLevelWaterGeometry(area.polygon, terrain, 0.05);
      if (!geometry) {
        skipped.push({ id: area.id, reason: 'surface_shape_failed' });
        continue;
      }
      geometries.push(geometry);
      featureCount += 1;
    }
    mergeOrSkip(geometries, materials.water, 'WaterAreas', group);
    counts.water = featureCount;
  }

  collectDraped(
    roadPieces,
    ROAD_SURFACE_LIFT,
    'roads',
    materials.road,
    'Roads',
    1.5,
    true,
  );

  // Paths: one merged mesh per surface class. Same lift everywhere (so the
  // grounding lookup stays simple); where classes overlap at a junction the
  // polygon offset picks a fixed winner instead of z-fighting.
  const classMaterial: Record<PathSurfaceClass, THREE.MeshStandardMaterial> = {
    gravel: materials.pathGravel,
    concrete: materials.path,
    asphalt: materials.pathAsphalt,
    pavers: materials.pathPavers,
  };
  const classMesh: Record<PathSurfaceClass, string> = {
    gravel: 'PathsGravel',
    concrete: 'Paths',
    asphalt: 'PathsAsphalt',
    pavers: 'PathsPavers',
  };
  const lineOf = new Map(data.paths.map((p) => [p.id, p.centerline] as const));
  for (const cls of ['gravel', 'concrete', 'asphalt', 'pavers'] as const) {
    const geometries: THREE.BufferGeometry[] = [];
    for (const piece of pathPieces) {
      if (piece.cls !== cls) continue;
      // Conform to the terrain grid so faces sit exactly on the rendered
      // terrain + lift (flat triangles across the grid sank below convex
      // ground and let terrain show through).
      const geometry = createDrapedSurfaceGeometry(piece.polygon, terrain, PATH_SURFACE_LIFT, 1.0, {
        conformToTerrain: true,
      });
      if (!geometry) {
        skipped.push({ id: piece.id, reason: 'surface_shape_failed' });
        continue;
      }
      const merged = normalizeForMerge(geometry);
      addPathDirection(merged, lineOf.get(piece.id.replace(/@(join|fill)$/, '')));
      geometries.push(merged);
    }
    mergeOrSkip(geometries, classMaterial[cls], classMesh[cls], group);
  }
  counts.paths = pathCount;
  counts.unpavedPaths = unpaved;

  // Crosswalk paint over the roads (the crossing ribbon itself lies under the
  // road surface and was invisible).
  {
    const onRoad = (x: number, z: number) => {
      for (const fp of pavementIndex.query({ x, z }, 0)) {
        if (roadIds.has(fp.id) && pointInSolid({ x, z }, fp)) return true;
      }
      return false;
    };
    const geometries: THREE.BufferGeometry[] = [];
    for (const crossing of crossings) {
      for (const bar of crosswalkBars(crossing, onRoad)) {
        const geometry = createDrapedSurfaceGeometry(bar, terrain, CROSSWALK_LIFT, 1.0, {
          conformToTerrain: true,
        });
        if (geometry) geometries.push(normalizeForMerge(geometry));
      }
    }
    counts.crosswalkBars = geometries.length;
    mergeOrSkip(geometries, materials.crosswalk, 'Crosswalks', group);
  }

  const gisMats = gis ? createGisMaterials(materials) : null;
  if (gis && gisMats) {
    const byMesh = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; rank: number }>();
    for (const piece of gisPieces) {
      const style = GIS_CLASS_STYLE[piece.cls]!;
      const geometry = createConformedPolygonGeometry(piece.polygon, terrain, piece.lift);
      if (!geometry) {
        skipped.push({ id: piece.id, reason: 'surface_shape_failed' });
        continue;
      }
      if (piece.cls === 'pool') {
        // Still water is level, not draped over the ground.
        const level = poolWaterLevel(piece.polygon.outer, (x, z) => terrain.sample(x, z)) + piece.lift;
        const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) pos.setY(i, level);
        geometry.computeVertexNormals();
      }
      let entry = byMesh.get(style.mesh);
      if (!entry) {
        entry = { mat: gisMats.get(style.mat), geos: [], rank: Math.round(piece.lift * 1000) };
        byMesh.set(style.mesh, entry);
      }
      const forMerge = normalizeForMerge(geometry);
      if (piece.cls === 'pavers' || piece.cls === 'brick') {
        pavePolygon(forMerge, piece.polygon.outer, piece.cls === 'brick', piece.finish);
      } else {
        addPathDirection(forMerge, piece.cls === 'concrete' ? sidewalkAxis(piece.polygon.outer) : undefined);
      }
      entry.geos.push(forMerge);
    }
    // Curb faces share the curb tops' mesh (same material, one draw).
    const curbRings = gis.polygons.filter((p) => p.c === 'curb').map((p) => p.o);
    const sides = buildCurbSides(curbRings, terrain, ROAD_SURFACE_LIFT, ROAD_SURFACE_LIFT + CURB_RISE);
    const curbEntry = byMesh.get(GIS_CLASS_STYLE.curb!.mesh);
    if (sides && curbEntry) {
      addPathDirection(sides, undefined);
      curbEntry.geos.push(sides);
    }
    for (const [name, entry] of byMesh) {
      GIS_MESH_RANK.set(name, entry.rank);
      mergeOrSkip(entry.geos, entry.mat, name, group);
    }
    counts.gisPolygons = gisPieces.length;
  }

  const pavementOffsetAt = (x: number, z: number): number => {
    let best = 0;
    for (const fp of pavementIndex.query({ x, z }, 0)) {
      if (!pointInSolid({ x, z }, fp)) continue;
      const lift = liftById.get(fp.id) ?? (roadIds.has(fp.id) ? ROAD_SURFACE_LIFT : PATH_SURFACE_LIFT);
      if (lift > best) best = lift;
    }
    return best;
  };
  const walkwayAt = (x: number, z: number): boolean => {
    for (const fp of pavementIndex.query({ x, z }, 0)) {
      if (walkIds.has(fp.id) && pointInSolid({ x, z }, fp)) return true;
    }
    return false;
  };

  if (gis && gisMats) {
    // Stall paint inside a parking deck's outline belongs on its roof slab.
    const deckAt = (x: number, z: number) => roofDecks.find((d) => pointInRing(x, z, d.ring));
    const surfaceY = (x: number, z: number) => {
      const deck = roofDecks.length ? deckAt(x, z) : undefined;
      return deck ? deck.y + 0.012 : terrain.sample(x, z) + pavementOffsetAt(x, z) + 0.008;
    };
    const lineSets: Array<[string, THREE.Material, string]> = [
      ['stripe_white', gisMats.get('paintWhite'), 'GisLinesWhite'],
      ['field_line', gisMats.get('paintWhite'), 'GisLinesField'],
      ['stripe_blue', gisMats.get('stripeBlue'), 'GisLinesBlue'],
    ];
    for (const [cls, mat, name] of lineSets) {
      const geo = buildGisLineGeometry(gis.lines, cls, surfaceY);
      if (geo) {
        GIS_MESH_RANK.set(name, 90);
        mergeOrSkip([geo], mat, name, group);
        counts.gisLines += 1;
      }
    }
    const disposeGis = gisMats.dispose;
    const prev = group.userData.dispose as (() => void) | undefined;
    group.userData.dispose = () => {
      prev?.();
      disposeGis();
    };
  }

  // Planting in bed-sized gardens: low rounded shrubs and perennials on a
  // jittered grid kept 0.45 m inside the bed edge and off any paving, so beds
  // read as mulch-and-planting rather than a dark lawn patch.
  const beds = data.areas.filter(
    (a) => a.kind === 'garden' && footprintAreaApprox(a.polygon) <= GARDEN_BED_MAX_AREA,
  );
  const shrubs = planBedShrubs(beds, (x, z) => pavementOffsetAt(x, z) > 0);
  if (shrubs.length > 0) {
    const geo = new THREE.IcosahedronGeometry(0.5, 1);
    geo.translate(0, 0.32, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
    const mesh = new THREE.InstancedMesh(geo, mat, shrubs.length);
    mesh.name = 'GardenShrubs';
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    shrubs.forEach((sh, i) => {
      q.setFromAxisAngle(UP_AXIS, sh.yaw);
      m.compose(
        new THREE.Vector3(sh.x, terrain.sample(sh.x, sh.z) + LAND_COVER_LIFT - 0.06, sh.z),
        q,
        new THREE.Vector3(sh.size, sh.size * sh.squash, sh.size),
      );
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.setHex(sh.color));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    counts.garden = Math.max(counts.garden, beds.length);
  }

  return {
    group,
    counts,
    skipped,
    pavementOffsetAt,
    walkwayAt,
    bounds,
  };
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);
/** Boxwood, yew, holly, a purple-leaf shrub and a few flowering perennials. */
const SHRUB_COLORS = [0x3f5f2c, 0x34522a, 0x4b6b33, 0x2f4a26, 0x5a3a3e, 0x6e7c3a, 0xb07a2e, 0x8e5a7a];
export const SHRUB_SPACING = 1.25;
export const SHRUB_EDGE_INSET = 0.45;

export interface BedShrub {
  x: number;
  z: number;
  size: number;
  squash: number;
  yaw: number;
  color: number;
}

/** Shrub positions inside each bed polygon (deterministic). */
export function planBedShrubs(
  beds: ReadonlyArray<{ id: string; polygon: RingPolygon }>,
  paved: (x: number, z: number) => boolean,
): BedShrub[] {
  const out: BedShrub[] = [];
  for (const bed of beds) {
    const ring = bed.polygon.outer;
    if (ring.length < 3) continue;
    const verts = ringToVec2(ring);
    const solid: PolygonFootprint = { id: bed.id, vertices: verts, holes: bed.polygon.holes.map((h) => ringToVec2(h)) };
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of ring) {
      minX = Math.min(minX, x!);
      maxX = Math.max(maxX, x!);
      minZ = Math.min(minZ, z!);
      maxZ = Math.max(maxZ, z!);
    }
    let seed = 0;
    for (let i = 0; i < bed.id.length; i++) seed = (seed * 31 + bed.id.charCodeAt(i)) >>> 0;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let gx = minX + SHRUB_SPACING / 2; gx < maxX; gx += SHRUB_SPACING) {
      for (let gz = minZ + SHRUB_SPACING / 2; gz < maxZ; gz += SHRUB_SPACING) {
        const x = gx + (rnd() - 0.5) * SHRUB_SPACING * 0.6;
        const z = gz + (rnd() - 0.5) * SHRUB_SPACING * 0.6;
        if (rnd() < 0.18) continue; // gaps of open mulch
        if (!pointInSolid({ x, z }, solid)) continue;
        if (distanceToRing(x, z, ring) < SHRUB_EDGE_INSET) continue;
        if (paved(x, z)) continue;
        const pick = rnd();
        out.push({
          x,
          z,
          size: 0.75 + rnd() * 0.6,
          squash: 0.55 + rnd() * 0.3,
          yaw: rnd() * Math.PI * 2,
          color: SHRUB_COLORS[Math.min(SHRUB_COLORS.length - 1, Math.floor(pick * pick * SHRUB_COLORS.length * 1.4))]!,
        });
      }
    }
  }
  return out;
}

function distanceToRing(x: number, z: number, ring: number[][]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]!) * dx + (z - a[1]!) * dz) / len2));
    best = Math.min(best, Math.hypot(x - a[0]! - t * dx, z - a[1]! - t * dz));
  }
  return best;
}

export function solidsFromBuildings(data: WorldData): PolygonFootprint[] {
  return data.buildings
    .filter((b) => !b.suppressExtrusion && (b.minHeight ?? 0) < 2)
    .map((b) => ({
      id: b.id,
      vertices: ringToVec2(b.footprint.outer),
      holes: b.footprint.holes.map((hole) => ringToVec2(hole)),
      minHeight: b.minHeight,
    }));
}

function pointInRing(x: number, z: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1]! > z !== b[1]! > z && x < ((b[0]! - a[0]!) * (z - a[1]!)) / (b[1]! - a[1]!) + a[0]!) inside = !inside;
  }
  return inside;
}
