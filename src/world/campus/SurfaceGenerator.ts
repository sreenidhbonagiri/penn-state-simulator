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
} from './ringGeometry';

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
  };
  skipped: Array<{ id: string; reason: string }>;
  /**
   * Height of drawn pavement above bare terrain at (x, z): ROAD_SURFACE_LIFT /
   * PATH_SURFACE_LIFT on roads / paths, else 0. Pavement is conformed to the
   * terrain grid, so terrain + this is exactly the drawn surface — use it for
   * grounding so feet stand on sidewalks instead of 5 cm inside them.
   */
  pavementOffsetAt: (x: number, z: number) => number;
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
    const [factor, units] = bias[name] ?? [1, 2];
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
  } else if (name === 'Crosswalks') {
    mesh.renderOrder = 3;
  }
  group.add(mesh);
}

export function generateSurfaces(
  data: WorldData,
  materials: CampusMaterials,
  terrain: TerrainSampler,
  buildingSolids: readonly PolygonFootprint[] = [],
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
  const shared = sharedNodes([...data.roads, ...data.paths]);
  const roadPieces: Array<{ id: string; polygon: RingPolygon }> = [];
  const roadDiscDone = new Set<string>();
  // Road joins only where roads meet roads (a footway touching a road must
  // not grow an asphalt disc onto the sidewalk).
  const roadShared = sharedNodes(data.roads);
  for (const road of data.roads) {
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

  const pavementFootprints: PolygonFootprint[] = [];
  for (const piece of [...roadPieces, ...pathPieces]) {
    if (footprintAreaApprox(piece.polygon) >= 0.5) {
      pavementFootprints.push(polygonToFootprint(piece.id, piece.polygon));
    }
  }
  const roadIds = new Set(roadPieces.map((r) => r.id));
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

  const pavementOffsetAt = (x: number, z: number): number => {
    let best = 0;
    for (const fp of pavementIndex.query({ x, z }, 0)) {
      if (!pointInSolid({ x, z }, fp)) continue;
      const lift = roadIds.has(fp.id) ? ROAD_SURFACE_LIFT : PATH_SURFACE_LIFT;
      if (lift > best) best = lift;
    }
    return best;
  };

  return {
    group,
    counts,
    skipped,
    pavementOffsetAt,
    bounds,
  };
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
