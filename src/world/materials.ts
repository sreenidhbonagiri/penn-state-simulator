import * as THREE from 'three';
import { applySurfaceDetail } from './surfaceDetail';

export interface CampusMaterials {
  ground: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
  garden: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  pitch: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  road: THREE.MeshStandardMaterial;
  path: THREE.MeshStandardMaterial;
  /** Asphalt footways / cycleways (surface=asphalt). */
  pathAsphalt: THREE.MeshStandardMaterial;
  /** Brick / paving-stone plazas and walks. */
  pathPavers: THREE.MeshStandardMaterial;
  /** Gravel, dirt and compacted trails. */
  pathGravel: THREE.MeshStandardMaterial;
  /** White crosswalk paint over roads. */
  crosswalk: THREE.MeshStandardMaterial;
  buildingWall: THREE.MeshStandardMaterial;
  buildingRoof: THREE.MeshStandardMaterial;
  buildingAccent: THREE.MeshStandardMaterial;
  trunk: THREE.MeshStandardMaterial;
  /** Site and retaining walls (cast concrete / dressed stone). */
  siteWall: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  /** Shared lawn colour (terrain, mapped grass, blade grass). */
  lawnColor: number;
  dispose: () => void;
}

export function createCampusMaterials(): CampusMaterials {
  // One shared lawn look for terrain AND mapped OSM grass (same colour, same
  // world-space detail), so overlays never read as a second green.
  // Mown campus lawn: a soft, slightly warm green (less saturated than the
  // stylised lime it replaced), varied by the shared macro patches.
  const lawnGreen = 0x649445;
  const ground = new THREE.MeshStandardMaterial({
    color: lawnGreen,
    roughness: 0.95,
    metalness: 0.0,
  });
  applySurfaceDetail(ground, 'lawn');
  const grass = new THREE.MeshStandardMaterial({
    color: lawnGreen,
    roughness: 0.95,
    metalness: 0.0,
  });
  applySurfaceDetail(grass, 'lawn');
  // Planted beds: dark shredded-bark mulch (shrubs are instanced on top).
  const garden = new THREE.MeshStandardMaterial({
    color: 0x59402c,
    roughness: 0.93,
    metalness: 0.0,
  });
  applySurfaceDetail(garden, 'garden');
  const wood = new THREE.MeshStandardMaterial({
    color: 0x4b5933,
    roughness: 0.94,
    metalness: 0.0,
  });
  applySurfaceDetail(wood, 'wood');
  const pitch = new THREE.MeshStandardMaterial({
    color: 0x5a9140,
    roughness: 0.9,
    metalness: 0.0,
  });
  applySurfaceDetail(pitch, 'pitch');
  const water = new THREE.MeshStandardMaterial({
    color: 0x5a8cb0,
    roughness: 0.35,
    metalness: 0.05,
  });
  const road = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
  });
  applySurfaceDetail(road, 'asphalt');
  const path = new THREE.MeshStandardMaterial({
    // Weathered broom-finish campus concrete.
    color: 0xbfbab0,
    roughness: 0.88,
    metalness: 0.0,
  });
  applySurfaceDetail(path, 'concrete');
  // Footway asphalt is a touch lighter and greyer than road asphalt (less oil).
  const pathAsphalt = new THREE.MeshStandardMaterial({ color: 0x5f5e5c, roughness: 0.9, metalness: 0.0 });
  applySurfaceDetail(pathAsphalt, 'asphalt');
  // Red clay brick pavers (campus plazas and malls).
  const pathPavers = new THREE.MeshStandardMaterial({ color: 0x9c6852, roughness: 0.86, metalness: 0.0 });
  applySurfaceDetail(pathPavers, 'pavers');
  const pathGravel = new THREE.MeshStandardMaterial({ color: 0x9d8f78, roughness: 0.96, metalness: 0.0 });
  applySurfaceDetail(pathGravel, 'gravel');
  const crosswalk = new THREE.MeshStandardMaterial({ color: 0xd9d6cc, roughness: 0.7, metalness: 0.0 });
  applySurfaceDetail(crosswalk, 'asphalt');
  const buildingWall = new THREE.MeshStandardMaterial({
    color: 0xd2c6b4,
    roughness: 0.84,
    metalness: 0.03,
  });
  const buildingRoof = new THREE.MeshStandardMaterial({
    color: 0x5e5854,
    roughness: 0.9,
    metalness: 0.05,
  });
  const buildingAccent = new THREE.MeshStandardMaterial({
    color: 0xb8a890,
    roughness: 0.84,
    metalness: 0.04,
  });
  const trunk = new THREE.MeshStandardMaterial({
    color: 0x58493d,
    roughness: 0.95,
    metalness: 0.0,
  });
  const siteWall = new THREE.MeshStandardMaterial({ color: 0xa8a297, roughness: 0.92, metalness: 0.0 });
  const foliage = new THREE.MeshStandardMaterial({
    color: 0x457840,
    roughness: 0.88,
    metalness: 0.0,
  });

  return {
    ground,
    grass,
    garden,
    wood,
    pitch,
    water,
    road,
    path,
    pathAsphalt,
    pathPavers,
    pathGravel,
    crosswalk,
    buildingWall,
    buildingRoof,
    buildingAccent,
    trunk,
    siteWall,
    foliage,
    lawnColor: lawnGreen,
    dispose() {
      ground.dispose();
      grass.dispose();
      garden.dispose();
      wood.dispose();
      pitch.dispose();
      water.dispose();
      road.dispose();
      path.dispose();
      pathAsphalt.dispose();
      pathPavers.dispose();
      pathGravel.dispose();
      crosswalk.dispose();
      buildingWall.dispose();
      buildingRoof.dispose();
      buildingAccent.dispose();
      trunk.dispose();
      siteWall.dispose();
      foliage.dispose();
    },
  };
}

/** Deterministic muted wall color from a stable id / building type. */
export function wallColorForBuilding(
  id: string,
  buildingType: string | null | undefined,
): number {
  const palette = [
    0xc2b6a4, // limestone
    0xb7a790, // sandstone
    0xa89882, // warmer stone
    0xb0a69a, // grey stone
    0x9e8f7c, // brick-tan
    0xada497, // pale concrete
  ];
  if (buildingType === 'dormitory' || buildingType === 'apartments') {
    return 0x9a7f6a;
  }
  if (buildingType === 'garage' || buildingType === 'shed' || buildingType === 'roof') {
    return 0x8f8a84;
  }
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 33 + id.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length]!;
}
