import type { CollisionSpatialIndex } from '../../world/CollisionSpatialIndex';
import { moveCircleWithIndexedCollisions } from '../../world/CollisionSpatialIndex';
import { busyness, type LingerSpot } from './campusSpots';
import { npcLook, npcWalkSpeed, rng, type NpcBody, type NpcLook } from './npcLooks';
import { edgeRoom, findRoute, nearbyNodes, nearestNode, type WalkGraph } from './walkGraph';

/**
 * NPC students as plain data: routes on the walk graph, steering, waiting,
 * spawning and removal. No three.js here; NpcCrowd draws them.
 *
 * Each student keeps to the right of the way (a lane offset inside its
 * width), slows behind someone slower, sidesteps someone coming the other
 * way (and the player), and resolves against the same collision index as the
 * player. Feet stay on the walk surface: decks (the Westgate ramps and
 * passage) by height, else the ground.
 */

export const NPC_RADIUS = 0.28;
const LOOKAHEAD = 1.6;
const KEEP_RIGHT = 0.55;
/** Side-by-side spacing for two walking together (m). */
const PAIR_GAP = 0.78;
/**
 * Slowest walking pace (m/s): the walk clip's cadence follows ground speed
 * down to 0.6x its stance speed (~0.99 m/s), below that feet would slide.
 */
export const MIN_WALK = 0.6;

export interface RoutePoint {
  x: number;
  z: number;
  deck: boolean;
  /** Walk room left and right of the line from this point to the next (m). */
  left: number;
  right: number;
}

export type NpcMode = 'walk' | 'linger';

export interface Npc {
  id: number;
  look: NpcLook;
  /** Preferred walking speed (m/s). */
  speed: number;
  x: number;
  z: number;
  y: number;
  yaw: number;
  /** Ground speed this step (m/s), for the animation. */
  moved: number;
  mode: NpcMode;
  route: RoutePoint[];
  seg: number;
  lane: number;
  lingerLeft: number;
  spot: LingerSpot | null;
  /** Place at the spot (0 at the spot itself, then 0.9 m to its right). */
  slot: number;
  /** The student this one walks beside, if any. */
  leader: Npc | null;
  follower: Npc | null;
  /** Stuck detection: where it was and how long it has made no progress. */
  stuckFor: number;
  checkX: number;
  checkZ: number;
  /** Seconds alive (spawned students fade in their first steps off-screen). */
  age: number;
  /** Times it got stuck and was turned round or re-routed. */
  unstuck: number;
}

export interface CrowdEnv {
  graph: WalkGraph;
  collision: CollisionSpatialIndex;
  /** Walk surface under a body whose feet are at refY (decks, else ground). */
  surfaceAt: (x: number, z: number, refY: number) => number;
  spots: readonly LingerSpot[];
  bodies: readonly NpcBody[];
  /** True on a drawn walk: students on one do not step off it sideways. */
  onWalk?: (x: number, z: number) => boolean;
  /** Called with a route's node ids before it is used (fit it to the walks). */
  prepareRoute?: (ids: readonly number[]) => void;
  seed?: number;
}

export interface Viewer {
  x: number;
  z: number;
  /** True when a point (feet at y) could be seen by the camera. */
  canSee: (x: number, y: number, z: number) => boolean;
}

export interface CrowdLimits {
  /** Most students alive at once. */
  max: number;
  /** Students around a quiet stretch (busyness 0). */
  quiet: number;
  /** Spawn ring around the player (m). */
  spawnMin: number;
  spawnMax: number;
  /** Removed when farther than this and out of view (m). */
  despawn: number;
}

export const DEFAULT_LIMITS: CrowdLimits = { max: 36, quiet: 5, spawnMin: 24, spawnMax: 70, despawn: 90 };

export class CrowdSim {
  readonly npcs: Npc[] = [];
  private nextId = 1;
  private readonly rand: () => number;
  private spawnClock = 0;
  /** Who stands in each place at a waiting spot (0.9 m apart, side by side). */
  private readonly slots = new Map<LingerSpot, Array<Npc | null>>();
  /** Counters for checks. */
  readonly stats = { spawned: 0, removed: 0, unstuck: 0, routeFail: 0 };

  constructor(
    private readonly env: CrowdEnv,
    public limits: CrowdLimits = DEFAULT_LIMITS,
  ) {
    this.rand = rng(env.seed ?? 20251207);
  }

  /** How many students the area around (x, z) should have. */
  targetCount(x: number, z: number): number {
    const busy = busyness(x, z);
    return Math.round(this.limits.quiet + (this.limits.max - this.limits.quiet) * busy ** 1.5);
  }

  private lastViewer: { x: number; z: number } | null = null;

  /** Next step fills the area at once (as after a teleport). */
  refill(): void {
    this.lastViewer = null;
  }

  step(dt: number, viewer: Viewer, player: { x: number; z: number } | null): void {
    // First frame, or the player teleported (map travel): the scene is new
    // to the eye, so fill the area at once instead of walking people in.
    const last = this.lastViewer;
    this.lastViewer = { x: viewer.x, z: viewer.z };
    if (!last || Math.hypot(viewer.x - last.x, viewer.z - last.z) > 40) {
      for (const n of [...this.npcs]) {
        if (Math.hypot(n.x - viewer.x, n.z - viewer.z) > this.limits.despawn && !n.leader) this.remove(n);
      }
      const target = this.targetCount(viewer.x, viewer.z);
      this.seedWaiting(viewer);
      for (let i = 0; i < target * 3 && this.npcs.length < target; i++) this.trySpawn(viewer, true);
    }
    // Spawn a little at a time so departures are staggered.
    this.spawnClock -= dt;
    if (this.spawnClock <= 0) {
      this.spawnClock = 0.35 + this.rand() * 0.5;
      if (this.npcs.length < this.targetCount(viewer.x, viewer.z)) this.trySpawn(viewer);
    }
    for (const n of this.npcs) {
      n.age += dt;
      if (n.leader) this.stepFollower(n, dt, player);
      else this.stepLeader(n, dt, player);
    }
    this.cull(viewer);
  }

  // ---------------------------------------------------------------- spawning

  private trySpawn(viewer: Viewer, anywhere = false): void {
    const g = this.env.graph;
    const rMin = anywhere ? 8 : this.limits.spawnMin;
    for (let attempt = 0; attempt < 14; attempt++) {
      const a = this.rand() * Math.PI * 2;
      // Nearer rings get more (an even spread by area puts most far away).
      const r = rMin + this.rand() ** 1.6 * (this.limits.spawnMax - rMin);
      const px = viewer.x + Math.cos(a) * r;
      const pz = viewer.z + Math.sin(a) * r;
      // Busier places get more of the spawns.
      if (this.rand() > 0.25 + 0.75 * busyness(px, pz)) continue;
      const node = nearestNode(g, px, pz, 14);
      if (node < 0) continue;
      const p = g.nodes[node]!;
      const y = p.deckY ?? this.env.surfaceAt(p.x, p.z, 0);
      if (!anywhere && viewer.canSee(p.x, y, p.z)) continue;
      if (Math.hypot(p.x - viewer.x, p.z - viewer.z) < rMin * 0.9) continue;
      if (this.npcs.some((m) => Math.hypot(m.x - p.x, m.z - p.z) < 3)) continue;
      // Some head for a free waiting spot nearby, most walk past the player,
      // the rest go wherever.
      const pick = this.rand();
      const free = pick < 0.2 ? this.freeSpotNear(viewer.x, viewer.z, 80) : null;
      let lead: Npc | null = null;
      if (free) {
        lead = this.makeNpc(p.x, p.z, y);
        if (this.setRoute(lead, node, free.spot.node ?? nearestNode(g, free.spot.x, free.spot.z, 25), free.spot, free.slot)) {
          this.takeSpot(lead, free.spot, free.slot);
          lead.yaw = this.routeYaw(lead);
          this.npcs.push(lead);
          this.stats.spawned += 1;
        } else lead = null;
      }
      lead ??= this.spawnAt(node, y, pick < 0.85 ? viewer : null);
      if (!lead) continue;
      // Some walk in twos (not those headed for a single place at a spot).
      if (!lead.spot && this.rand() < 0.22 && this.npcs.length + 1 < this.limits.max) {
        const f = this.makeNpc(p.x, p.z, y);
        f.leader = lead;
        // A pair walks at the slower one's pace: each speed suits its own
        // stride, so neither has to walk faster than its feet.
        lead.speed = f.speed = Math.min(lead.speed, f.speed);
        lead.follower = f;
        this.npcs.push(f);
        this.stats.spawned += 1;
      }
      return;
    }
  }

  private makeNpc(x: number, z: number, y: number): Npc {
    const id = this.nextId++;
    const look = npcLook(id + (this.env.seed ?? 0), this.env.bodies);
    const r = rng(id * 7919);
    return {
      id,
      look,
      speed: npcWalkSpeed(look, r),
      x,
      z,
      y,
      yaw: 0,
      moved: 0,
      mode: 'walk',
      route: [],
      seg: 0,
      lane: KEEP_RIGHT * (0.7 + r() * 0.6),
      lingerLeft: 0,
      spot: null,
      slot: 0,
      leader: null,
      follower: null,
      stuckFor: 0,
      checkX: x,
      checkZ: z,
      age: 0,
      unstuck: 0,
    };
  }

  /**
   * A student at graph node `node`, already on a route. Null if no route.
   * With `across`, the route heads past that point to its far side, so a
   * student spawned out of view walks through the player's surroundings.
   */
  spawnAt(node: number, y?: number, across: { x: number; z: number } | null = null): Npc | null {
    const p = this.env.graph.nodes[node]!;
    const n = this.makeNpc(p.x, p.z, y ?? p.deckY ?? this.env.surfaceAt(p.x, p.z, 0));
    if (!(across && this.planAcross(n, node, across)) && !this.planRoute(n, node)) return null;
    n.yaw = this.routeYaw(n);
    this.npcs.push(n);
    this.stats.spawned += 1;
    return n;
  }

  private cull(viewer: Viewer): void {
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i]!;
      if (n.leader && this.npcs.includes(n.leader)) continue;
      const d = Math.hypot(n.x - viewer.x, n.z - viewer.z);
      const far = d > this.limits.despawn && !viewer.canSee(n.x, n.y, n.z) && !(n.follower && viewer.canSee(n.follower.x, n.follower.y, n.follower.z));
      if (far || d > this.limits.despawn * 1.6) this.remove(n);
    }
  }

  remove(n: Npc): void {
    const i = this.npcs.indexOf(n);
    if (i < 0) return;
    this.npcs.splice(i, 1);
    this.stats.removed += 1;
    this.release(n);
    if (n.follower) {
      n.follower.leader = null;
      this.remove(n.follower);
    }
  }

  private slotsOf(spot: LingerSpot): Array<Npc | null> {
    let list = this.slots.get(spot);
    if (!list) {
      list = new Array<Npc | null>(spot.capacity).fill(null);
      this.slots.set(spot, list);
    }
    return list;
  }

  /** First place with `need` free places side by side from it, or -1. */
  private freeSlot(spot: LingerSpot, need: number): number {
    const list = this.slotsOf(spot);
    for (let i = 0; i + need <= list.length; i++) {
      let ok = true;
      for (let k = i; k < i + need; k++) if (list[k]) ok = false;
      if (ok) return i;
    }
    return -1;
  }

  /** Where place `slot` of a spot is: 0.9 m apart, to the right of its facing. */
  static spotPoint(spot: LingerSpot, slot: number): { x: number; z: number } {
    return { x: spot.x + Math.cos(spot.yaw) * 0.9 * slot, z: spot.z - Math.sin(spot.yaw) * 0.9 * slot };
  }

  private freeSpotNear(x: number, z: number, radius: number): { spot: LingerSpot; slot: number } | null {
    const free = this.env.spots.filter((s) => Math.hypot(s.x - x, s.z - z) < radius && this.freeSlot(s, 1) >= 0);
    if (!free.length) return null;
    const spot = free[Math.floor(this.rand() * free.length)]!;
    return { spot, slot: this.freeSlot(spot, 1) };
  }

  /** Hold place `slot` (and the next, for a partner) at a spot. */
  private takeSpot(n: Npc, spot: LingerSpot, slot: number): void {
    const list = this.slotsOf(spot);
    n.spot = spot;
    n.slot = slot;
    list[slot] = n;
    if (n.follower && slot + 1 < list.length) list[slot + 1] = n.follower;
  }

  /**
   * On a fresh scene, about half the waiting spots in range already have
   * someone waiting (part of the scene as it first appears).
   */
  private seedWaiting(viewer: Viewer): void {
    for (const s of this.env.spots) {
      if (Math.hypot(s.x - viewer.x, s.z - viewer.z) > this.limits.spawnMax) continue;
      const slot = this.freeSlot(s, 1);
      if (slot < 0 || this.rand() > 0.5) continue;
      if (this.npcs.length >= this.limits.max) return;
      const at = CrowdSim.spotPoint(s, slot);
      const n = this.makeNpc(at.x, at.z, this.env.surfaceAt(at.x, at.z, 0));
      n.mode = 'linger';
      n.lingerLeft = 4 + this.rand() * 20;
      n.yaw = s.yaw;
      this.takeSpot(n, s, slot);
      this.npcs.push(n);
      this.stats.spawned += 1;
    }
  }

  private release(n: Npc): void {
    if (n.spot) {
      const list = this.slotsOf(n.spot);
      for (let i = 0; i < list.length; i++) if (list[i] === n || (n.follower && list[i] === n.follower)) list[i] = null;
      n.spot = null;
    }
  }

  // ---------------------------------------------------------------- routes

  /** Pick a destination from `from` and set the route. */
  private planRoute(n: Npc, from: number): boolean {
    const g = this.env.graph;
    // A free linger spot within reach, sometimes.
    if (this.rand() < 0.3) {
      const need = n.follower ? 2 : 1;
      const near = this.env.spots.filter((s) => Math.hypot(s.x - n.x, s.z - n.z) < 260 && this.freeSlot(s, need) >= 0);
      if (near.length) {
        const spot = near[Math.floor(this.rand() * near.length)]!;
        const slot = this.freeSlot(spot, need);
        const goal = spot.node ?? nearestNode(g, spot.x, spot.z, 25);
        if (goal >= 0 && this.setRoute(n, from, goal, spot, slot)) {
          this.takeSpot(n, spot, slot);
          return true;
        }
      }
    }
    // Else a destination 60-260 m off, leaning toward the busy places.
    for (let attempt = 0; attempt < 10; attempt++) {
      const a = this.rand() * Math.PI * 2;
      const r = 60 + this.rand() * 200;
      const tx = n.x + Math.cos(a) * r;
      const tz = n.z + Math.sin(a) * r;
      if (this.rand() > 0.35 + 0.65 * busyness(tx, tz)) continue;
      const goal = nearestNode(g, tx, tz, 20);
      if (goal < 0 || goal === from) continue;
      if (this.setRoute(n, from, goal, null)) return true;
    }
    this.stats.routeFail += 1;
    return false;
  }

  private planAcross(n: Npc, from: number, via: { x: number; z: number }): boolean {
    const dx = via.x - n.x;
    const dz = via.z - n.z;
    const d = Math.hypot(dx, dz) || 1;
    for (let attempt = 0; attempt < 4; attempt++) {
      const ahead = 30 + this.rand() * 70;
      const side = (this.rand() - 0.5) * 50;
      const tx = via.x + (dx / d) * ahead - (dz / d) * side;
      const tz = via.z + (dz / d) * ahead + (dx / d) * side;
      const goal = nearestNode(this.env.graph, tx, tz, 20);
      if (goal < 0 || goal === from) continue;
      if (this.setRoute(n, from, goal, null)) return true;
    }
    return false;
  }

  private setRoute(n: Npc, from: number, goal: number, spot: LingerSpot | null, slot = 0): boolean {
    const g = this.env.graph;
    const ids = findRoute(g, from, goal);
    if (!ids || ids.length < 2) return false;
    this.env.prepareRoute?.(ids);
    const route: RoutePoint[] = ids.map((id, k) => {
      const p = g.nodes[id]!;
      const next = ids[k + 1];
      const [left, right] = next === undefined ? [0, 0] : edgeRoom(g, id, next);
      return { x: p.x, z: p.z, deck: p.deckY !== null, left, right };
    });
    if (spot) route.push({ ...CrowdSim.spotPoint(spot, slot), deck: false, left: 0, right: 0 });
    n.route = route;
    n.seg = 0;
    n.mode = 'walk';
    return true;
  }

  private routeYaw(n: Npc): number {
    const a = n.route[0]!;
    const b = n.route[1] ?? a;
    return Math.atan2(-(b.x - a.x), -(b.z - a.z));
  }

  // ---------------------------------------------------------------- steering

  /** Point on the route `ahead` metres past the student's projection, on its lane. */
  private lookahead(n: Npc, ahead: number, lane: number): { x: number; z: number; dirX: number; dirZ: number; end: boolean } {
    const r = n.route;
    // Advance the segment once the student is past its end, at the corner
    // (as near as its lane allows), or nearer the next segment's line:
    // walking a lane off the centreline never reaches the corner node itself.
    while (n.seg < r.length - 2) {
      const a = r[n.seg]!;
      const b = r[n.seg + 1]!;
      const c = r[n.seg + 2]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len2 = dx * dx + dz * dz || 1;
      const t = ((n.x - a.x) * dx + (n.z - a.z) * dz) / len2;
      const corner = 0.9 + Math.max(0, Math.min(lane, a.right));
      const past = t >= 1 || Math.hypot(b.x - n.x, b.z - n.z) < corner;
      if (!past && !(t > 0.5 && segDist(n.x, n.z, b, c) < segDist(n.x, n.z, a, b) - 0.05)) break;
      n.seg += 1;
    }
    let i = n.seg;
    let a = r[i]!;
    let b = r[i + 1] ?? a;
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    let len = Math.hypot(dx, dz) || 1;
    let t = Math.max(0, Math.min(1, ((n.x - a.x) * dx + (n.z - a.z) * dz) / (len * len)));
    let left = ahead + t * len;
    while (left > len && i < r.length - 2) {
      left -= len;
      i += 1;
      a = r[i]!;
      b = r[i + 1]!;
      dx = b.x - a.x;
      dz = b.z - a.z;
      len = Math.hypot(dx, dz) || 1;
    }
    const f = Math.min(1, left / len);
    const ux = dx / len;
    const uz = dz / len;
    // Right of travel: (-uz, ux) rotated... with +X east and -Z north, the
    // right-hand side of direction (ux, uz) is (-uz, ux).
    const w = Math.max(0, Math.min(lane, a.right - NPC_RADIUS - 0.1));
    const lastSeg = i >= r.length - 2;
    const fade = lastSeg ? Math.max(0, 1 - f) : 1;
    return {
      x: a.x + dx * f + -uz * w * fade,
      z: a.z + dz * f + ux * w * fade,
      dirX: ux,
      dirZ: uz,
      end: lastSeg && Math.hypot(b.x - n.x, b.z - n.z) < 0.45,
    };
  }

  private stepLeader(n: Npc, dt: number, player: { x: number; z: number } | null): void {
    if (n.mode === 'linger') {
      n.moved = 0;
      n.lingerLeft -= dt;
      if (n.spot) n.yaw = turnToward(n.yaw, n.spot.yaw, dt * 2.5);
      if (n.lingerLeft <= 0) {
        this.release(n);
        const from = nearestNode(this.env.graph, n.x, n.z, 25);
        if (from < 0 || !this.planRoute(n, from)) n.lingerLeft = 3;
        else if (n.follower) {
          n.follower.mode = 'walk';
        }
      }
      return;
    }
    const target = this.lookahead(n, LOOKAHEAD, n.lane);
    if (target.end) {
      this.arrive(n);
      return;
    }
    let dx = target.x - n.x;
    let dz = target.z - n.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    let speed = n.speed;
    // Others ahead: slow behind, sidestep oncoming (keep right), keep a little apart.
    let sideX = 0;
    let sideZ = 0;
    const others = this.neighbours(n, player);
    for (const o of others) {
      const rx = o.x - n.x;
      const rz = o.z - n.z;
      const dist = Math.hypot(rx, rz);
      if (dist < 0.01 || dist > 2.6) continue;
      const ahead = (rx * dx + rz * dz) / dist;
      const oncoming = o.dirX * dx + o.dirZ * dz < -0.3;
      if (ahead > 0.55 && dist < 2.4) {
        if (oncoming || o.still) {
          // Step to the right of travel, more the closer they are.
          const k = (2.4 - dist) / 2.4;
          sideX += -dz * k * 1.4;
          sideZ += dx * k * 1.4;
          if (dist < 1.1) speed *= 0.6;
        } else if (dist < 1.6) {
          // Behind someone slower: match them, but below the slowest pace the
          // walk clip plants its feet at, wait (stand) rather than shuffle.
          speed = Math.min(speed, o.speed * 0.95);
          if (speed < MIN_WALK) speed = dist < 1.1 ? 0 : MIN_WALK;
        }
      }
      if (dist < 0.85) {
        const k = (0.85 - dist) / 0.85;
        sideX -= (rx / dist) * k;
        sideZ -= (rz / dist) * k;
      }
    }
    // Alone on the walk: stay on it. With someone close, stepping onto the
    // edge of the lawn to pass is fine.
    const crowded = others.some((o) => Math.hypot(o.x - n.x, o.z - n.z) < 1.6);
    let vx = dx + sideX;
    let vz = dz + sideZ;
    const vl = Math.hypot(vx, vz) || 1;
    vx /= vl;
    vz /= vl;
    // Slow a little into sharp turns.
    const turn = Math.abs(angleDiff(n.yaw, Math.atan2(-vx, -vz)));
    if (turn > 0.6) speed *= 0.7;
    if (n.follower && n.follower.mode === 'walk') {
      // Wait for a partner who has dropped behind.
      const lag = Math.hypot(n.follower.x - n.x, n.follower.z - n.z);
      if (lag > 2.2) speed *= 0.55;
    }
    this.move(n, vx * speed * dt, vz * speed * dt, dt, target.dirX, target.dirZ, !crowded);
    this.watchStuck(n, dt);
  }

  private stepFollower(n: Npc, dt: number, player: { x: number; z: number } | null): void {
    const l = n.leader!;
    if (l.mode === 'linger') {
      // Stand beside the leader, facing them.
      n.mode = 'linger';
      const fx = l.x + Math.cos(l.yaw) * 0.9;
      const fz = l.z - Math.sin(l.yaw) * 0.9;
      const dist = Math.hypot(fx - n.x, fz - n.z);
      if (dist > 0.12) this.move(n, ((fx - n.x) / dist) * Math.min(dist, 0.9 * dt), ((fz - n.z) / dist) * Math.min(dist, 0.9 * dt), dt, null, null);
      else n.moved = 0;
      n.yaw = turnToward(n.yaw, Math.atan2(-(l.x - n.x), -(l.z - n.z)), dt * 2.5);
      return;
    }
    n.mode = 'walk';
    // Beside the leader on the left where the way is wide; behind it where narrow.
    const seg = l.route[Math.min(l.seg, l.route.length - 1)];
    // Beside the leader only if the walk has room on the leader's left.
    const used = seg ? Math.max(0, Math.min(l.lane, seg.right - NPC_RADIUS - 0.1)) : 0;
    const wide = !!seg && PAIR_GAP - used <= seg.left - NPC_RADIUS - 0.1;
    const fwdX = -Math.sin(l.yaw);
    const fwdZ = -Math.cos(l.yaw);
    // Left of travel is (uz, -ux).
    const tx = wide ? l.x + fwdZ * PAIR_GAP : l.x - fwdX * 1.3;
    const tz = wide ? l.z - fwdX * PAIR_GAP : l.z - fwdZ * 1.3;
    let dx = tx - n.x;
    let dz = tz - n.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) {
      n.moved = l.moved * 0.95;
      this.move(n, fwdX * l.moved * dt, fwdZ * l.moved * dt, dt, fwdX, fwdZ);
      return;
    }
    dx /= dist;
    dz /= dist;
    // Catch up a little faster, within the walk clip's planted-foot range.
    let speed = Math.min(n.speed * 1.1, Math.max(0, l.moved + dist * 1.2));
    for (const o of this.neighbours(n, player)) {
      if (o.npc === l) continue;
      const dd = Math.hypot(o.x - n.x, o.z - n.z);
      if (dd < 0.7) speed *= 0.6;
    }
    if (dist > 12) {
      // Lost: rejoin behind the leader out of the way.
      n.x = l.x - fwdX * 1.3;
      n.z = l.z - fwdZ * 1.3;
    }
    this.move(n, dx * speed * dt, dz * speed * dt, dt, fwdX, fwdZ, true);
  }

  private neighbours(n: Npc, player: { x: number; z: number } | null) {
    const out: Array<{ x: number; z: number; dirX: number; dirZ: number; speed: number; still: boolean; npc: Npc | null }> = [];
    for (const o of this.npcs) {
      if (o === n || o === n.follower || o === n.leader) continue;
      if (Math.abs(o.x - n.x) > 3 || Math.abs(o.z - n.z) > 3) continue;
      if (Math.abs(o.y - n.y) > 1.5) continue;
      out.push({ x: o.x, z: o.z, dirX: -Math.sin(o.yaw), dirZ: -Math.cos(o.yaw), speed: o.moved, still: o.moved < 0.2, npc: o });
    }
    if (player) out.push({ x: player.x, z: player.z, dirX: 0, dirZ: 0, speed: 0, still: true, npc: null });
    return out;
  }

  private move(
    n: Npc,
    mx: number,
    mz: number,
    dt: number,
    faceX: number | null,
    faceZ: number | null,
    keepOnWalk = false,
  ): void {
    const onWalk = this.env.onWalk;
    if (
      keepOnWalk &&
      onWalk &&
      faceX !== null &&
      faceZ !== null &&
      this.walkHasRoom(n) &&
      onWalk(n.x, n.z) &&
      !onWalk(n.x + mx * 3, n.z + mz * 3)
    ) {
      // About to step off the walk sideways (onto a bed or lawn): keep only
      // the part of the step along the way. Never stops a student outright.
      const along = Math.max(0, mx * faceX + mz * faceZ);
      mx = faceX * along;
      mz = faceZ * along;
    }
    const res = moveCircleWithIndexedCollisions({ position: { x: n.x, z: n.z }, radius: NPC_RADIUS, y: n.y }, { x: mx, z: mz }, this.env.collision);
    const px = n.x;
    const pz = n.z;
    n.x = res.position.x;
    n.z = res.position.z;
    n.y = this.env.surfaceAt(n.x, n.z, n.y);
    const step = Math.hypot(n.x - px, n.z - pz);
    // Smoothed ground speed for the clip rate.
    const inst = dt > 0 ? step / dt : 0;
    n.moved += (inst - n.moved) * Math.min(1, dt * 8);
    if (step > 0.002) {
      const want = Math.atan2(-(n.x - px), -(n.z - pz));
      n.yaw = turnToward(n.yaw, want, dt * 5);
    } else if (faceX !== null && faceZ !== null) {
      n.yaw = turnToward(n.yaw, Math.atan2(-faceX, -faceZ), dt * 3);
    }
  }

  /** The way here is a measured walk (not a crossing or a lawn short cut). */
  private walkHasRoom(n: Npc): boolean {
    const l = n.leader ?? n;
    const p = l.route[Math.min(l.seg, l.route.length - 1)];
    return !!p && !p.deck && p.left + p.right > 0;
  }

  private arrive(n: Npc): void {
    if (n.spot) {
      n.mode = 'linger';
      n.lingerLeft = 6 + this.rand() * 18;
      n.moved = 0;
      return;
    }
    // Somewhere else next (departure times stay varied).
    const from = nearestNode(this.env.graph, n.x, n.z, 25);
    if (from < 0 || !this.planRoute(n, from)) {
      n.mode = 'linger';
      n.lingerLeft = 2;
    }
  }

  private watchStuck(n: Npc, dt: number): void {
    n.stuckFor += dt;
    if (n.stuckFor < 2.5) return;
    const progress = Math.hypot(n.x - n.checkX, n.z - n.checkZ);
    n.checkX = n.x;
    n.checkZ = n.z;
    n.stuckFor = 0;
    if (progress > 0.6) return;
    // Pinned (a wall corner, a crowd): turn round or go somewhere else.
    n.unstuck += 1;
    this.stats.unstuck += 1;
    this.release(n);
    const from = nearestNode(this.env.graph, n.x, n.z, 25);
    if (from < 0 || !this.planRoute(n, from)) {
      n.route = n.route.slice(0, n.seg + 1).reverse();
      n.seg = 0;
    }
  }
}

function segDist(x: number, z: number, a: { x: number; z: number }, b: { x: number; z: number }): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
}

export function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function turnToward(from: number, to: number, maxStep: number): number {
  const d = angleDiff(from, to);
  return from + Math.max(-maxStep, Math.min(maxStep, d));
}

export { nearbyNodes };
