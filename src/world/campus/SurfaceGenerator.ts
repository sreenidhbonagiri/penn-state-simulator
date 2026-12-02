import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { RingPolygon, WorldData, WorldPathLike } from '../../data/WorldData';
import { pointInSolid, ringToVec2, type PolygonFootprint } from '../Collision';
import type { CampusMaterials } from '../materials';
import type { TerrainSampler } from '../terrain/TerrainSampler';
import {
  createDrapedSurfaceGeometry,
  createLevelWaterGeometry,
  footprintAreaApprox,
  polygonCentroid,
} from './ringGeometry';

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

function pathInsideSolid(
  path: WorldPathLike,
  solids: readonly PolygonFootprint[],
): boolean {
  const centroid = polygonCentroid(path.polygon);
  return solids.some((fp) => pointInSolid(centroid, fp));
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
    material.polygonOffsetFactor = -0.5;
    material.polygonOffsetUnits = -1;
    material.depthWrite = true;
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

  const collectDraped = (
    items: Array<{ id: string; polygon: RingPolygon }>,
    yOffset: number,
    counter: keyof typeof counts,
    material: THREE.Material,
    meshName: string,
    maxSegment = 2.5,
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

  // Land cover sits clearly above terrain; roads/paths higher to avoid z-fighting.
  collectDraped(
    data.areas.filter((a) => a.kind === 'grass'),
    0.06,
    'grass',
    materials.grass,
    'GrassAreas',
    4,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'garden'),
    0.07,
    'garden',
    materials.garden,
    'GardenAreas',
    4,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'wood'),
    0.06,
    'wood',
    materials.wood,
    'WoodAreas',
    4,
  );
  collectDraped(
    data.areas.filter((a) => a.kind === 'pitch'),
    0.08,
    'pitch',
    materials.pitch,
    'PitchAreas',
    3,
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
    0.1,
    'roads',
    materials.road,
    'Roads',
    2,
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
    const geometry = createDrapedSurfaceGeometry(path.polygon, terrain, 0.12, 2);
    if (!geometry) {
      skipped.push({ id: path.id, reason: 'surface_shape_failed' });
      continue;
    }
    pathGeometries.push(geometry);
    pathCount += 1;
  }
  mergeOrSkip(pathGeometries, materials.path, 'Paths', group);
  counts.paths = pathCount;

  return {
    group,
    counts,
    skipped,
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
