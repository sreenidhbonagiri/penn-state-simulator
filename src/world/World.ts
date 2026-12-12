import { WalkDeckIndex, type WalkDeck } from './walkDecks';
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
import { SKY_COLORS } from './sky';
import { LIGHTING } from './lightingUniforms';
import type { TimeOfDaySample } from './timeOfDay';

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
  private readonly cameraIndex: CollisionSpatialIndex;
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
  private walkwaySampler: (x: number, z: number) => boolean = () => true;
  /** Bridges and ramps the player can walk on (campus only). */
  readonly walkDecks: readonly WalkDeck[] = [];
  private deckIndex: WalkDeckIndex | null = null;

  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly contentDispose: (() => void) | null = null;
  private setChunkDebugVisibleImpl: ((visible: boolean) => void) | null = null;
  private updateImpl: ((x: number, z: number, t: number) => void) | null = null;
  private readonly detailObjects: THREE.Object3D[] = [];
  private detailDistances: DetailDistances = DETAIL_BY_QUALITY.high;

  constructor(options: WorldOptions = {}) {
    this.environment = options.environment ?? 'campus';
    this.scene = new THREE.Scene();
    // One campus-wide daylight: the sky environment (installed by Game, it
    // needs the renderer) gives sky fill and reflections; a warm low-ish sun
    // models façades; fog fades into the sky's horizon colour so depth reads
    // the same at Old Main, HUB, the Creamery and the stadium.
    this.scene.background = new THREE.Color(SKY_COLORS.fog);
    // Exponential haze (aerial perspective); colour and density come from the
    // time-of-day table (applyTimeOfDay).
    this.scene.fog = new THREE.FogExp2(SKY_COLORS.fog, 0.00045);

    this.hemi = new THREE.HemisphereLight(0xe8eef6, 0x6a7652, 0.45);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffe2bc, 2.6);
    this.sun.position.copy(World.SUN_DIR).multiplyScalar(World.SUN_DISTANCE);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 500;
    this.sun.shadow.camera.left = -220;
    this.sun.shadow.camera.right = 220;
    this.sun.shadow.camera.top = 220;
    this.sun.shadow.camera.bottom = -220;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.05;
    // Soft but grounded contact: PCF soft radius in shadow-map texels.
    this.sun.shadow.radius = 2.5;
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
      this.walkwaySampler = campus.onWalkway;
      this.walkDecks = campus.walkDecks;
      this.deckIndex = new WalkDeckIndex(campus.walkDecks);
      this.contentDispose = campus.dispose;
      this.setChunkDebugVisibleImpl = campus.setChunkDebugVisible;
      this.updateImpl = campus.update;
      this.scene.add(campus.group);
      // The campus is fixed in world space. LOD swaps geometry/visibility,
      // grass changes instance matrices, and lighting changes uniforms.
      // The moving students, camera and lights sit outside this subtree.
      campus.group.updateMatrixWorld(true);
      campus.group.traverse((obj) => {
        obj.matrixAutoUpdate = false;
        obj.matrixWorldAutoUpdate = false;
        if (obj.userData.detailRole) this.detailObjects.push(obj);
      });
      this.followSun(this.spawn.x, this.spawn.y, this.spawn.z);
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
    this.cameraIndex = new CollisionSpatialIndex([
      ...this.footprints,
      ...this.collisionIndex.footprints.filter(fp => fp.id.startsWith('trunk:')),
    ]);
  }

  cameraObstacles(position: THREE.Vector3, radius: number): PolygonFootprint[] {
    return this.cameraIndex.query(position, radius);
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

  /** True on a drawn walk (sidewalk, plaza, footway); the sandbox is all walk. */
  onWalkway(x: number, z: number): boolean {
    return this.walkwaySampler(x, z);
  }

  /** Walking surface for a body whose feet are at `refY` (decks, else ground). */
  sampleSurface(x: number, z: number, refY: number): number {
    const ground = this.groundSampler(x, z);
    return this.deckIndex ? this.deckIndex.surfaceAt(x, z, refY, ground) : ground;
  }

  /** Per-frame world animation (grass around the viewer, wind). */
  update(viewerX: number, viewerZ: number, timeSeconds: number): void {
    this.updateImpl?.(viewerX, viewerZ, timeSeconds);
  }

  setChunkDebugVisible(visible: boolean): void {
    this.setChunkDebugVisibleImpl?.(visible);
  }

  getSun(): THREE.DirectionalLight {
    return this.sun;
  }

  /** Unit vector toward the main light (the sun, or the moon at night). */
  private readonly lightDir = new THREE.Vector3(70, 80, 55).normalize();
  private readonly lastFollow = new THREE.Vector3();
  private nightGlow: Array<{ mat: THREE.MeshStandardMaterial; day: number; night: number }> | null = null;

  /**
   * Apply one time-of-day sample: sun or moon direction, colour and strength,
   * sky fill, fog colour and density, and night glow on lamps. The sky dome
   * and environment are rebuilt by Game (they need the renderer).
   */
  applyTimeOfDay(s: TimeOfDaySample): void {
    this.lightDir.copy(s.lightDir).normalize();
    this.sun.color.copy(s.sunColor);
    this.sun.intensity = s.sunIntensity;
    this.hemi.color.copy(s.hemiSky);
    this.hemi.groundColor.copy(s.hemiGround);
    this.hemi.intensity = s.hemiIntensity;
    const fog = this.scene.fog;
    const fogColor = s.horizon.clone().lerp(s.horizonSun, 0.25);
    if (fog instanceof THREE.FogExp2) {
      fog.color.copy(fogColor);
      fog.density = s.fog;
    }
    this.scene.environmentIntensity = s.envIntensity;
    LIGHTING.uNight.value = s.night;
    LIGHTING.uHaze.value.copy(fogColor);
    LIGHTING.uSunDir.value.copy(this.lightDir);
    LIGHTING.uSunLight.value.copy(s.sunColor).multiplyScalar(s.sunIntensity / 2.7);
    LIGHTING.uAmbient.value.copy(s.hemiSky).multiplyScalar(s.hemiIntensity * 1.3);
    if (!this.nightGlow) {
      const list: Array<{ mat: THREE.MeshStandardMaterial; day: number; night: number }> = [];
      this.nightGlow = list;
      const seen = new Set<THREE.Material>();
      this.scene.traverse((obj) => {
        const mat = (obj as THREE.Mesh).material;
        for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
          const glow = m.userData?.nightGlow as { day: number; night: number } | undefined;
          if (glow && !seen.has(m) && m instanceof THREE.MeshStandardMaterial) {
            seen.add(m);
            list.push({ mat: m, ...glow });
          }
        }
      });
    }
    for (const g of this.nightGlow ?? []) g.mat.emissiveIntensity = g.day + (g.night - g.day) * s.night;
    this.followSun(this.lastFollow.x, this.lastFollow.y, this.lastFollow.z);
  }

  /** Unit vector from the ground toward the sun (~40° elevation, from the south-east). */
  static readonly SUN_DIR = new THREE.Vector3(70, 80, 55).normalize();
  static readonly SUN_DISTANCE = 250;

  /**
   * Keep the sun's shadow frustum centred on the player so shadows exist
   * everywhere on the map (it used to stay at spawn: no shadows at the
   * Creamery or the stadium). The centre is snapped to whole shadow-map
   * texels in light space so shadow edges do not shimmer while walking.
   */
  followSun(x: number, y: number, z: number): void {
    this.lastFollow.set(x, y, z);
    const dir = this.lightDir;
    const cam = this.sun.shadow.camera;
    const texel = (cam.right - cam.left) / Math.max(1, this.sun.shadow.mapSize.x);
    const right = World.tmpRight.set(0, 1, 0).cross(dir).normalize();
    const up = World.tmpUp.copy(dir).cross(right).normalize();
    const p = World.tmpP.set(x, y, z);
    const a = Math.round(p.dot(right) / texel) * texel;
    const b = Math.round(p.dot(up) / texel) * texel;
    const c = p.dot(dir);
    p.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(dir, c);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(dir, World.SUN_DISTANCE);
    this.sun.target.updateMatrixWorld();
  }

  private static readonly tmpRight = new THREE.Vector3();
  private static readonly tmpUp = new THREE.Vector3();
  private static readonly tmpP = new THREE.Vector3();

  applyDetailDistances(distances: DetailDistances, viewer: { x: number; z: number }): void {
    this.detailDistances = distances;
    for (const obj of this.detailObjects) {
      const role = obj.userData.detailRole as string;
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
      } else if (role === 'vegetationNear') {
        obj.visible = dist <= Math.min(distances.vegetationFull, distances.vegetationReduced);
      } else if (role === 'vegetationFar') {
        // Low-poly crowns between the full and reduced vegetation ranges.
        obj.visible = dist > Math.min(distances.vegetationFull, distances.vegetationReduced) && dist <= distances.vegetationReduced;
      } else if (role === 'surface') {
        // Ground surface pieces: range by class (narrow paths drop before
        // roads and fields), scaled by the preset (High keeps 1.0).
        const sphere = (obj as THREE.Mesh).geometry?.boundingSphere;
        if (sphere) {
          const d = Math.max(0, Math.hypot(sphere.center.x - viewer.x, sphere.center.z - viewer.z) - sphere.radius);
          obj.visible = d <= (obj.userData.surfaceRange as number) * (distances.terrainFull / 480);
        }
      }
    }
  }

  getDetailDistances(): DetailDistances {
    return this.detailDistances;
  }

  dispose(): void {
    this.contentDispose?.();
  }
}
