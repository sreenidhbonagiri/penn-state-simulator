import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { RingPolygon, WorldData, WorldPathLike } from '../../data/WorldData';
import {
  closestPointOnSegment,
  pointInSolid,
  ringToVec2,
  type PolygonFootprint,
  type Vec2,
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
/** Slight outward grow of path rings to close OSM sidewalk wedges. */
export const PATH_COVERAGE_EXPAND = 0.85;
/** Road Y lift above terrain (just above paths so roads win where they overlap). */
export const ROAD_SURFACE_LIFT = 0.06;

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

function polygonToFootprint(id: string, polygon: RingPolygon): PolygonFootprint {
  return {
    id,
    vertices: ringToVec2(polygon.outer),
    holes: polygon.holes.map((hole) => ringToVec2(hole)),
  };
}

function distanceToRing(point: Vec2, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const hit = closestPointOnSegment(point, a, b);
    if (hit.distanceSquared < best) best = hit.distanceSquared;
  }
  return Math.sqrt(best);
}

/** True when inside pavement or within a tight margin (edge-chord cases only). */
export function pointOnOrNearPavement(
  point: Vec2,
  footprint: PolygonFootprint,
  margin = 0.12,
): boolean {
  if (pointInSolid(point, footprint)) return true;
  if (distanceToRing(point, footprint.vertices) <= margin) return true;
  for (const hole of footprint.holes ?? []) {
    if (distanceToRing(point, hole) <= margin) return true;
  }
  return false;
}

/**
 * Pull land-cover verts that sit under sidewalks/roads down to terrain level so
 * coarse grass chords cannot paint through pavement — without gouging the lawn
 * beside the path (only bury verts that are on/near pavement).
 */
export function buryLandCoverUnderPavement(
  geometry: THREE.BufferGeometry,
  pavement: CollisionSpatialIndex,
  terrain: TerrainSampler,
): void {
  const positions = geometry.getAttribute('position');
  if (!positions) return;

  const underPavement = (x: number, z: number): boolean => {
    const candidates = pavement.query({ x, z }, 0.75);
    return candidates.some((fp) => pointOnOrNearPavement({ x, z }, fp));
  };

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    if (underPavement(x, z)) {
      positions.setY(i, terrain.sample(x, z));
    }
  }

  // Mid-face: if centroid is on pavement, pull only corners that are also on/near it.
  const index = geometry.index;
  const maybeBury = (i: number) => {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    if (underPavement(x, z)) {
      positions.setY(i, terrain.sample(x, z));
    }
  };
  if (index) {
    for (let t = 0; t < index.count; t += 3) {
      const a = index.getX(t);
      const b = index.getX(t + 1);
      const c = index.getX(t + 2);
      const cx = (positions.getX(a) + positions.getX(b) + positions.getX(c)) / 3;
      const cz = (positions.getZ(a) + positions.getZ(b) + positions.getZ(c)) / 3;
      if (underPavement(cx, cz)) {
        maybeBury(a);
        maybeBury(b);
        maybeBury(c);
      }
    }
  }

  positions.needsUpdate = true;
  geometry.computeVertexNormals();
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
    const pathLike = name === 'Paths' || name === 'Roads';
    material.polygonOffsetFactor = pathLike ? -2 : 1;
    material.polygonOffsetUnits = pathLike ? -4 : 2;
    material.depthWrite = true;
  }
  // Draw pavement after land cover so overlapping OSM grass under paths stays hidden.
  if (name === 'GrassAreas' || name === 'GardenAreas' || name === 'WoodAreas' || name === 'PitchAreas') {
    mesh.renderOrder = 0;
  } else if (name === 'Roads') {
    mesh.renderOrder = 1;
  } else if (name === 'Paths') {
    mesh.renderOrder = 2;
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

  // Pavement footprints first — used to bury overlapping land-cover chords.
  // Paths use the same outward expand as the draped meshes so grass under the
  // filled wedges is pulled down too.
  const pavementFootprints: PolygonFootprint[] = [];
  for (const road of data.roads) {
    if (footprintAreaApprox(road.polygon) >= 0.5) {
      pavementFootprints.push(polygonToFootprint(road.id, road.polygon));
    }
  }
  for (const path of data.paths) {
    if (isIndoorOrSubsurfacePath(path)) continue;
    if (buildingSolids.length > 0 && pathInsideSolid(path, buildingSolids)) continue;
    if (footprintAreaApprox(path.polygon) < 0.5) continue;
    const expanded = expandPolygon(path.polygon, PATH_COVERAGE_EXPAND);
    pavementFootprints.push(polygonToFootprint(path.id, expanded));
  }
  const roadIds = new Set(data.roads.map((r) => r.id));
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
    buryUnderPavement = false,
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
      if (buryUnderPavement) {
        buryLandCoverUnderPavement(geometry, pavementIndex, terrain);
      }
      geometries.push(geometry);
      featureCount += 1;
    }
    mergeOrSkip(geometries, material, meshName, group);
    counts[counter] = featureCount;
  };

  // Land cover sits above terrain; bury verts under pavement so coarse grass
  // chords on slopes cannot cut green strips through sidewalks.
  // Zero lift: same lawn albedo as terrain, so overlay edges do not read as a
  // second green band across the Old Main lawn.
  collectDraped(
    data.areas.filter((a) => a.kind === 'grass'),
    0,
    'grass',
    materials.grass,
    'GrassAreas',
    1,
    true,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'garden'),
    0.02,
    'garden',
    materials.garden,
    'GardenAreas',
    1,
    true,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'wood'),
    0.02,
    'wood',
    materials.wood,
    'WoodAreas',
    1.5,
    true,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'pitch'),
    0.04,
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
    data.roads.map((r) => ({ id: r.id, polygon: r.polygon })),
    ROAD_SURFACE_LIFT,
    'roads',
    materials.road,
    'Roads',
    1.5,
    false,
    true,
  );

  const pathGeometries: THREE.BufferGeometry[] = [];
  let pathCount = 0;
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
    // Expand slightly so OSM ribbon gaps (green wedges) fill; keep lift low so
    // terrain-grounded feet stay flush with pavement at player height.
    // Conform to the terrain grid so faces sit exactly on the rendered terrain
    // + lift; flat triangles between outline verts used to cut below convex
    // ground and let terrain show through (green strips).
    const draped = expandPolygon(path.polygon, PATH_COVERAGE_EXPAND);
    const geometry = createDrapedSurfaceGeometry(
      draped,
      terrain,
      PATH_SURFACE_LIFT,
      1.0,
      { conformToTerrain: true },
    );
    if (!geometry) {
      skipped.push({ id: path.id, reason: 'surface_shape_failed' });
      continue;
    }
    // Conformed geometry is non-indexed position+normal; normalize so
    // mergeGeometries can batch every path.
    const forMerge = geometry.index ? geometry.toNonIndexed() : geometry;
    if (forMerge !== geometry) geometry.dispose();
    forMerge.deleteAttribute('uv');
    forMerge.deleteAttribute('uv1');
    forMerge.deleteAttribute('uv2');
    if (!forMerge.getAttribute('normal')) forMerge.computeVertexNormals();
    pathGeometries.push(forMerge);
    pathCount += 1;
  }
  mergeOrSkip(pathGeometries, materials.path, 'Paths', group);
  counts.paths = pathCount;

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
