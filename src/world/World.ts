import * as THREE from 'three';
import type { WorldData } from '../data/WorldData';
import { createTestEnvironment } from './TestEnvironment';
import type { PolygonFootprint } from './Collision';
import { CollisionSpatialIndex } from './CollisionSpatialIndex';
import { createCampusWorld, type CampusBuildStats } from './CampusWorld';
import type { TerrainGrid } from './terrain/TerrainData';
import { createFlatTerrainGrid } from './terrain/TerrainData';
import { TerrainSampler, createFlatSampler } from './terrain/TerrainSampler';
import {
  DETAIL_BY_QUALITY,
  type DetailDistances,
} from './chunk/ChunkGrid';
import { applyOldMainApproachAtmosphere } from './campus/oldMainApproachPolish';

export type WorldEnvironment = 'campus' | 'sandbox';

export interface WorldOptions {
  environment?: WorldEnvironment;
  worldData?: WorldData;
  terrainGrid?: TerrainGrid;
  /** When false, Phase-4 plain buildings for visual comparison. */
  detailedBuildings?: boolean;
  /** Temporary magenta windows for placement debugging. */
  debugWindows?: boolean;
}

/**
 * Owns the Three.js scene graph, collision footprints, and terrain sampler.
 * Campus is the default; sandbox remains available via ?env=sandbox.
 */
export class World {
  readonly scene: THREE.Scene;
  readonly footprints: readonly PolygonFootprint[];
  readonly collisionIndex: CollisionSpatialIndex;
  readonly spawn: THREE.Vector3;
  readonly spawnYaw: number;
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly environment: WorldEnvironment;
  readonly campusStats: CampusBuildStats | null;
  readonly attribution: WorldData['attribution'] | null;
  readonly terrainAttribution: { text: string; url: string } | null;
  readonly terrainSampler: TerrainSampler;
  private readonly groundSampler: (x: number, z: number) => number;

  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly contentDispose: (() => void) | null = null;
  private setChunkDebugVisibleImpl: ((visible: boolean) => void) | null = null;
  private detailDistances: DetailDistances = DETAIL_BY_QUALITY.high;

  constructor(options: WorldOptions = {}) {
    this.environment = options.environment ?? 'campus';
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ec2e0);
    // Slightly nearer fog adds depth on the Old Main lawn without hiding campus.
    this.scene.fog = new THREE.Fog(0xb0cce4, 140, 520);

    // Soft daylight with a warmer key so limestone and lawn separate cleanly.
    this.hemi = new THREE.HemisphereLight(0xf4f7fc, 0x7f9460, 1.12);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffe8c8, 1.22);
    this.sun.position.set(70, 115, 55);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 500;
    this.sun.shadow.camera.left = -220;
    this.sun.shadow.camera.right = 220;
    this.sun.shadow.camera.top = 220;
    this.sun.shadow.camera.bottom = -220;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 3.5;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    if (this.environment === 'campus') {
      if (!options.worldData) {
        throw new Error('Campus environment requires worldData');
      }
      if (!options.terrainGrid) {
        throw new Error('Campus environment requires terrainGrid');
      }
      const campus = createCampusWorld(options.worldData, options.terrainGrid, {
        detailedBuildings: options.detailedBuildings !== false,
        debugWindows: options.debugWindows === true,
      });
      this.footprints = campus.footprints;
      this.collisionIndex = campus.collisionIndex;
      this.spawn = campus.spawn;
      this.spawnYaw = campus.spawnYaw;
      this.bounds = campus.bounds;
      this.campusStats = campus.stats;
      this.attribution = campus.attribution;
      this.terrainAttribution = campus.terrainAttribution;
      this.terrainSampler = campus.terrainSampler;
      this.groundSampler = campus.sampleGround;
      this.contentDispose = campus.dispose;
      this.setChunkDebugVisibleImpl = campus.setChunkDebugVisible;
      this.scene.add(campus.group);
      this.sun.target.position.copy(this.spawn);
      // Slightly lower / more southerly key light for Old Main limestone modeling.
      this.sun.position.set(this.spawn.x + 70, this.spawn.y + 105, this.spawn.z + 55);
      applyOldMainApproachAtmosphere(this.scene, this.sun, this.hemi);
    } else {
      const environment = createTestEnvironment();
      this.footprints = environment.footprints;
      this.collisionIndex = new CollisionSpatialIndex(environment.footprints, {
        cellSize: 16,
      });
      this.spawn = environment.spawn;
      this.spawnYaw = 0;
      this.bounds = { minX: -60, maxX: 60, minZ: -60, maxZ: 60 };
      this.campusStats = null;
      this.attribution = null;
      this.terrainAttribution = null;
      this.terrainSampler = createFlatSampler(0);
      const flat = this.terrainSampler;
      this.groundSampler = (x, z) => flat.sample(x, z);
      // Keep a trivial flat grid available for systems that expect one.
      void createFlatTerrainGrid(this.bounds, 8);
      this.scene.add(environment.group);
    }
  }

  getFootprints(): readonly PolygonFootprint[] {
    return this.footprints;
  }

  getCollisionIndex(): CollisionSpatialIndex {
    return this.collisionIndex;
  }

  sampleGround(x: number, z: number): number {
    return this.groundSampler(x, z);
  }

  setChunkDebugVisible(visible: boolean): void {
    this.setChunkDebugVisibleImpl?.(visible);
  }

  getSun(): THREE.DirectionalLight {
    return this.sun;
  }

  applyDetailDistances(distances: DetailDistances, viewer: { x: number; z: number }): void {
    this.detailDistances = distances;
    this.scene.traverse((obj) => {
      const role = obj.userData?.detailRole as string | undefined;
      if (!role) return;
      const key = obj.userData?.chunkKey as string | undefined;
      let dist = 0;
      if (typeof key === 'string' && key.includes(',')) {
        const [cx, cz] = key.split(',').map(Number);
        const size = this.campusStats?.chunkSizeMeters ?? 256;
        const minX = cx! * size;
        const maxX = (cx! + 1) * size;
        const minZ = cz! * size;
        const maxZ = (cz! + 1) * size;
        const dx =
          viewer.x < minX ? minX - viewer.x : viewer.x > maxX ? viewer.x - maxX : 0;
        const dz =
          viewer.z < minZ ? minZ - viewer.z : viewer.z > maxZ ? viewer.z - maxZ : 0;
        dist = Math.hypot(dx, dz);
      }
      if (role === 'architecture' || role === 'architectureReduced') {
        const full = distances.architectureFull;
        const reduced = distances.architectureReduced;
        if (role === 'architectureReduced') {
          obj.visible = dist <= reduced;
        } else {
          obj.visible = dist <= reduced;
          // Full windows stay visible through reduced range; sills drop earlier via role.
        }
        void full;
      } else if (role === 'vegetation') {
        obj.visible = dist <= distances.vegetationReduced;
      }
    });
  }

  getDetailDistances(): DetailDistances {
    return this.detailDistances;
  }

  dispose(): void {
    this.contentDispose?.();
  }
}
