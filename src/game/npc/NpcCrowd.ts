import type { BlockingCircle } from '../movement';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { SkinnedStudent, type SkinnedStudentAssets, type StudentRigCache } from '../character/SkinnedStudent';
import { CrowdSim, DEFAULT_LIMITS, MIN_WALK, NPC_RADIUS, type CrowdEnv, type CrowdLimits, type Npc, type Viewer } from './crowdSim';
import { footprintAppliesAt, pointInSolid } from '../../world/Collision';
import { footprintBounds } from '../../world/CollisionSpatialIndex';
import { POLLOCK_CORRIDOR, lingerSpots, type LingerSpot } from './campusSpots';
import { ROAD_SURFACE_LIFT } from '../../world/campus/SurfaceGenerator';
import { buildWalkGraph, fitRoute, isWalkablePath, keepMainNetwork, linkNearby, nearbyNodes, type WalkSurface, type WalkGraph } from './walkGraph';
import { NPC_HAIR, NPC_HOODIE, NPC_PACK, NPC_PANTS, NPC_SHOES, NPC_SKIN, type NpcBody } from './npcLooks';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Draws the crowd: each student is the player's own MakeHuman model (same
 * rig, same clips), cloned with its own materials and tinted, scaled to its
 * height and build. Avatars are pooled and never disposed (the geometry is
 * shared with the player's model).
 *
 * Cost control: an avatar off-screen is hidden and its animation paused;
 * far ones animate every second or third frame; small face meshes are hidden
 * past 20 m and shadows past 35 m.
 */

/** Height each body's pooled avatars are built at; others scale from it. */
const BASE_HEIGHT: Record<NpcBody, number> = { m: 1.76, f: 1.61 };
/** Face details: hidden past 20 m. */
const DETAIL_PARTS = /^mh_(lash|eye|brow|cord)_/;
/** Trim (cuffs, pockets, print): hidden past 45 m. */
const TRIM_PARTS = /^mh_(rib|packpocket|letters)_|^mh_hoodie_pocket/;

export interface NpcTemplate {
  /** One asset set per loaded body ('m' always; 'f' when its model loaded). */
  assets: Partial<Record<NpcBody, SkinnedStudentAssets>> & { m: SkinnedStudentAssets };
}

/** The bodies a template can dress. */
export function templateBodies(t: NpcTemplate): NpcBody[] {
  return (['m', 'f'] as const).filter((b) => t.assets[b]);
}

/** The female student model (same outfit, rig and clips), for the crowd only. */
export async function loadNpcFemaleBody(base = '/models'): Promise<GLTF> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  return new GLTFLoader().loadAsync(`${base}/student-mh-f.glb`);
}

/**
 * A pristine copy of the student assets for the crowd. Take it before the
 * player's avatar is built: that build edits the clips (pelvis remap) and
 * moves the model, which a second build must not see twice.
 */
export function makeNpcTemplate(assets: SkinnedStudentAssets, female: GLTF | null = null): NpcTemplate {
  const copy = (body: GLTF): SkinnedStudentAssets => {
    const scene = cloneSkinned(body.scene);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.material) mesh.material = (mesh.material as THREE.Material).clone();
    });
    return {
      body: { ...body, scene: scene as THREE.Group },
      hair: null,
      anims: { ...assets.anims, animations: assets.anims.animations.map((c) => c.clone()) },
      nativeSpeed: assets.nativeSpeed,
    };
  };
  return { assets: female ? { m: copy(assets.body), f: copy(female) } : { m: copy(assets.body) } };
}

interface Avatar {
  body: NpcBody;
  student: SkinnedStudent;
  meshes: THREE.Mesh[];
  detail: THREE.Mesh[];
  trim: THREE.Mesh[];
  npc: Npc | null;
  /** Animation time not yet applied (frame skipping). */
  pending: number;
  frame: number;
  shadows: boolean;
  detailOn: boolean;
  trimOn: boolean;
}

// Three normally updates every bone even if the avatar is invisible.
// The simulation still advances, and the first visible frame updates the
// entire hierarchy before either the shadow pass or the main pass.
class PooledStudentRoot extends THREE.Group {
  override updateMatrixWorld(force?: boolean): void {
    if (this.visible) super.updateMatrixWorld(force);
  }
}

export class NpcCrowd {
  private readonly rigs: Record<NpcBody, StudentRigCache> = { m: {}, f: {} };
  readonly group = new THREE.Group();
  readonly sim: CrowdSim;
  private readonly pool: Avatar[] = [];
  private readonly bound = new Map<Npc, Avatar>();
  private readonly frustum = new THREE.Frustum();
  private readonly projView = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private enabled = true;
  /** Avatars built so far (one per frame at most). */
  built = 0;
  /** Milliseconds of the last update (sim + avatars). */
  lastMs = 0;

  constructor(
    private readonly template: NpcTemplate,
    env: CrowdEnv,
    limits: CrowdLimits = DEFAULT_LIMITS,
  ) {
    this.group.name = 'NpcCrowd';
    this.sim = new CrowdSim(env, limits);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
    if (!on) {
      for (const n of [...this.sim.npcs]) this.sim.remove(n);
      this.syncAvatars();
    } else {
      this.sim.refill();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setLimits(limits: Partial<CrowdLimits>): void {
    this.sim.limits = { ...this.sim.limits, ...limits };
  }

  update(dt: number, camera: THREE.Camera, player: { x: number; z: number; y?: number }): void {
    if (!this.enabled) return;
    const t0 = performance.now();
    camera.updateMatrixWorld();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    const cam = camera.position;
    const viewer: Viewer = {
      x: player.x,
      z: player.z,
      canSee: (x, y, z) => {
        if (Math.hypot(x - cam.x, z - cam.z) > 240) return false;
        this.sphere.center.set(x, y + 0.9, z);
        this.sphere.radius = 1.1;
        return this.frustum.intersectsSphere(this.sphere);
      },
    };
    this.sim.step(dt, viewer, player);
    this.syncAvatars();
    for (const [npc, av] of this.bound) this.draw(npc, av, dt, viewer, cam);
    this.lastMs = performance.now() - t0;
  }

  /**
   * Students' bodies within `range` of (x, z) and about level with `y`, as
   * solid circles: the player walks and rides round them, not through.
   */
  bodiesNear(x: number, z: number, y: number, range = 3): BlockingCircle[] {
    const out: BlockingCircle[] = [];
    if (!this.enabled) return out;
    for (const n of this.sim.npcs) {
      if (Math.abs(n.x - x) > range || Math.abs(n.z - z) > range || Math.abs(n.y - y) > 1.5) continue;
      out.push({ x: n.x, z: n.z, r: NPC_RADIUS });
    }
    return out;
  }

  /**
   * Build one pooled avatar if fewer than the crowd's limit exist (~20 ms):
   * called each frame before play so starting play does not stall.
   */
  warm(): boolean {
    if (!this.enabled) return false;
    // Each body gets most of the limit: looks are picked at random, so a
    // crowd is rarely split evenly. Any shortfall is built during play.
    const bodies = templateBodies(this.template);
    // Most of the crowd and corridor limits (looks are random, so a crowd is
    // rarely split evenly between bodies); any shortfall is built in play.
    const all = this.sim.limits.max + this.sim.limits.corridor;
    const each = bodies.length > 1 ? Math.ceil(all * 0.55) : all;
    const body = bodies.find((b) => this.pool.filter((a) => a.body === b).length < each);
    if (!body) return false;
    this.buildAvatar(body);
    return true;
  }

  /** Bind avatars to new students, free those of removed ones. */
  private syncAvatars(): void {
    const alive = new Set(this.sim.npcs);
    for (const [npc, av] of this.bound) {
      if (alive.has(npc)) continue;
      av.npc = null;
      av.student.root.visible = false;
      this.bound.delete(npc);
    }
    let builtThisFrame = false;
    for (const npc of this.sim.npcs) {
      if (this.bound.has(npc)) continue;
      const body = this.template.assets[npc.look.body] ? npc.look.body : 'm';
      let av = this.pool.find((a) => a.npc === null && a.body === body);
      if (!av) {
        if (builtThisFrame) continue;
        av = this.buildAvatar(body);
        builtThisFrame = true;
      }
      av.npc = npc;
      this.dress(av, npc);
      this.bound.set(npc, av);
    }
  }

  private buildAvatar(body: NpcBody): Avatar {
    const a = this.template.assets[body] ?? this.template.assets.m;
    const scene = cloneSkinned(a.body.scene) as THREE.Group;
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.material) mesh.material = (mesh.material as THREE.Material).clone();
    });
    // makeNpcTemplate owns a separate clip set per body. The first avatar
    // tunes those clips and measures stride speeds at BASE_HEIGHT. Reuse
    // them for identical rigs, keeping mixers, actions and poses independent.
    const student = new SkinnedStudent(
      { ...a, body: { ...a.body, scene } },
      BASE_HEIGHT[body],
      this.rigs[body],
      new PooledStudentRoot(),
    );
    student.root.name = 'NpcStudent';
    const meshes: THREE.Mesh[] = [];
    const detail: THREE.Mesh[] = [];
    const trim: THREE.Mesh[] = [];
    student.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes.push(mesh);
      const name = (mesh.material as THREE.Material).name ?? '';
      if (DETAIL_PARTS.test(name)) detail.push(mesh);
      else if (TRIM_PARTS.test(name)) trim.push(mesh);
    });
    student.root.visible = false;
    this.group.add(student.root);
    const av: Avatar = { body, student, meshes, detail, trim, npc: null, pending: 0, frame: 0, shadows: true, detailOn: true, trimOn: true };
    this.pool.push(av);
    this.built += 1;
    return av;
  }

  private dress(av: Avatar, npc: Npc): void {
    const l = npc.look;
    av.student.setLookColors({
      skin: NPC_SKIN[l.skin]!,
      hair: NPC_HAIR[l.hair]!,
      hoodie: NPC_HOODIE[l.hoodie]!,
      pants: NPC_PANTS[l.pants]!,
      shoes: NPC_SHOES[l.shoes]!,
    });
    av.student.setPrint(l.print);
    av.student.setBackpack(l.backpack === null ? null : NPC_PACK[l.backpack]!);
    const k = l.height / BASE_HEIGHT[av.body];
    // Build widens the shoulders and hips only (local x); depth is the stride
    // axis and stays true so the feet do not slide.
    av.student.root.scale.set(k * l.build, k, k);
    av.pending = 0;
    av.frame = npc.id;
  }

  private draw(npc: Npc, av: Avatar, dt: number, viewer: Viewer, cam: THREE.Vector3): void {
    const root = av.student.root;
    const seen = viewer.canSee(npc.x, npc.y, npc.z);
    root.visible = seen;
    av.pending = Math.min(av.pending + dt, 0.25);
    if (!seen) return;
    root.position.set(npc.x, npc.y, npc.z);
    root.rotation.y = npc.yaw;
    const d = Math.hypot(npc.x - cam.x, npc.z - cam.z);
    const every = d < 25 ? 1 : d < 60 ? 2 : 3;
    av.frame += 1;
    if (av.frame % every === 0) {
      const k = npc.look.height / BASE_HEIGHT[av.body];
      // The clip rate follows the ground speed at the base height.
      const speed = npc.moved / k;
      // Below the slowest planted-foot pace, stand rather than shuffle.
      const state = npc.mode === 'walk' && npc.moved > MIN_WALK * 0.75 ? 'walk' : 'idle';
      av.student.update(av.pending, state, speed);
      av.pending = 0;
    }
    const shadows = d < 35;
    if (shadows !== av.shadows) {
      av.shadows = shadows;
      for (const m of av.meshes) m.castShadow = shadows;
    }
    const detailOn = d < 20;
    if (detailOn !== av.detailOn) {
      av.detailOn = detailOn;
      for (const m of av.detail) m.visible = detailOn;
    }
    const trimOn = d < 45;
    if (trimOn !== av.trimOn) {
      av.trimOn = trimOn;
      // (The look's print and pack on/off is on the materials, apart from this.)
      for (const m of av.trim) m.visible = trimOn;
    }
  }

  stats(): { alive: number; avatars: number; visible: number; ms: number } & CrowdSim['stats'] {
    let visible = 0;
    for (const av of this.bound.values()) if (av.student.root.visible) visible += 1;
    return { alive: this.sim.npcs.length, avatars: this.pool.length, visible, ms: this.lastMs, ...this.sim.stats };
  }
}

/** The crowd for the campus world: walk graph from the OSM ways and decks. */
export function createCampusCrowd(
  template: NpcTemplate,
  world: {
    walkDecks: readonly import('../../world/walkDecks').WalkDeck[];
    getCollisionIndex: () => import('../../world/CollisionSpatialIndex').CollisionSpatialIndex;
    sampleGround: (x: number, z: number) => number;
    sampleSurface: (x: number, z: number, refY: number) => number;
    onWalkway: (x: number, z: number) => boolean;
    terrainSampler: { sample: (x: number, z: number) => number };
  },
  paths: readonly import('../../data/WorldData').WorldPathLike[],
  limits: CrowdLimits = DEFAULT_LIMITS,
): NpcCrowd {
  const collision = world.getCollisionIndex();
  const bounds = new Map<object, ReturnType<typeof footprintBounds>>();
  const blocked = (x: number, z: number, deckY: number | null): boolean => {
    // Ground height only when a height-limited solid is underfoot (slow).
    let y: number | null = deckY;
    for (const fp of collision.query({ x, z }, 0)) {
      if (!pointInSolid({ x, z }, fp)) continue;
      if (fp.minY === undefined && fp.maxY === undefined) return true;
      y ??= world.sampleGround(x, z);
      if (footprintAppliesAt(fp, y + 0.05)) return true;
    }
    return false;
  };
  const graph = buildWalkGraph(paths.filter(isWalkablePath), world.walkDecks, {
    joinEnds: 3,
    mayBlock: (ax, az, bx, bz) => {
      const x0 = Math.min(ax, bx);
      const x1 = Math.max(ax, bx);
      const z0 = Math.min(az, bz);
      const z1 = Math.max(az, bz);
      for (const fp of collision.querySegment({ x: ax, z: az }, { x: bx, z: bz }, 0)) {
        let b = bounds.get(fp);
        if (b === undefined) {
          b = footprintBounds(fp);
          bounds.set(fp, b);
        }
        if (b && b.minX <= x1 && b.maxX >= x0 && b.minZ <= z1 && b.maxZ >= z0) return true;
      }
      return false;
    },
    blocked,
  });
  // Walks that meet across one paved area without sharing a node.
  linkNearby(graph, 4, (a, b) => {
    const steps = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.4));
    for (let k = 0; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps;
      const z = a.z + ((b.z - a.z) * k) / steps;
      if (!world.onWalkway(x, z) || blocked(x, z, null)) return false;
    }
    return true;
  });
  keepMainNetwork(graph);
  // Routes are fitted to the drawn walks as they are planned; crossings (on
  // the road) keep their line.
  const surface: WalkSurface = {
    onWalk: (x, z) => world.onWalkway(x, z),
    keep: (x, z) => world.sampleGround(x, z) - world.terrainSampler.sample(x, z) >= ROAD_SURFACE_LIFT - 0.001,
    fitted: new Set(),
  };
  const spots = withApproach(lingerSpots(), graph, blocked);
  return new NpcCrowd(
    template,
    {
      graph,
      collision,
      surfaceAt: (x, z, refY) => world.sampleSurface(x, z, refY),
      spots,
      bodies: templateBodies(template),
      corridor: POLLOCK_CORRIDOR,
      prepareRoute: (ids) => fitRoute(graph, ids, surface),
      onWalk: surface.onWalk,
    },
    limits,
  );
}


/**
 * Each waiting spot is reached from the nearest network node with a clear
 * straight walk to it; a spot with none is left out.
 */
export function withApproach(
  spots: LingerSpot[],
  graph: WalkGraph,
  blocked: (x: number, z: number, deckY: number | null) => boolean,
): LingerSpot[] {
  const out: LingerSpot[] = [];
  for (const s of spots) {
    const options = nearbyNodes(graph, s.x, s.z, 25)
      .filter((i) => graph.adj[i]!.length > 0 && graph.nodes[i]!.deckY === null)
      .map((i) => ({ i, d: Math.hypot(graph.nodes[i]!.x - s.x, graph.nodes[i]!.z - s.z) }))
      .sort((a, b) => a.d - b.d);
    for (const { i, d } of options) {
      const n = graph.nodes[i]!;
      const steps = Math.max(2, Math.ceil(d / 0.4));
      let clear = true;
      for (let k = 1; k <= steps && clear; k++) {
        const t = k / steps;
        if (blocked(n.x + (s.x - n.x) * t, n.z + (s.z - n.z) * t, null)) clear = false;
      }
      if (clear) {
        out.push({ ...s, node: i });
        break;
      }
    }
  }
  return out;
}
