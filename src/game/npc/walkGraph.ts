import type { WorldPathLike } from '../../data/WorldData';
import type { WalkDeck } from '../../world/walkDecks';

/**
 * The walk network the NPC students use: OSM footways, sidewalks, crossings
 * and pedestrian ways, joined where they share a node, plus the strip walk
 * decks (the Westgate ramps, passage and bridge). Steps are left out (the
 * walk clip cannot climb them), and so is any edge that cuts through a
 * building or other solid at walking height.
 */

export interface WalkNode {
  x: number;
  z: number;
  /** Deck surface height for nodes on a walk deck; null on the ground. */
  deckY: number | null;
}

export interface WalkEdge {
  to: number;
  length: number;
  /** Usable half width of the way (m): lanes and pairs stay inside it. */
  halfWidth: number;
  /**
   * Walk surface either side of the centreline, looking along this edge
   * (m). Set from the drawn walks by fitRoute; until then, halfWidth.
   */
  left?: number | undefined;
  right?: number | undefined;
}

export interface WalkGraph {
  nodes: WalkNode[];
  adj: WalkEdge[][];
  /** Spatial hash of nodes (cell -> node ids) for nearest-node queries. */
  cells: Map<string, number[]>;
  cellSize: number;
}

const WALKABLE = new Set(['footway', 'pedestrian', 'path', 'cycleway', 'living_street']);

export interface WalkGraphOptions {
  /** True when a point at walking height is inside a solid. */
  blocked: (x: number, z: number, deckY: number | null) => boolean;
  /**
   * Cheap pre-check for a straight piece: false when nothing solid is near it,
   * so the per-point test can be skipped (most of the network).
   */
  mayBlock?: (ax: number, az: number, bx: number, bz: number) => boolean;
  /** Longest edge piece kept between graph nodes (m); longer runs are split. */
  maxSegment?: number;
  /**
   * Join a dead end to a way that passes within this distance (m) when the
   * gap is open: OSM ways often stop short of the way they meet. 0 = off.
   */
  joinEnds?: number;
}

export function isWalkablePath(p: WorldPathLike): boolean {
  if (!WALKABLE.has(p.highway)) return false;
  const t = p.tags ?? {};
  if (t.indoor === 'yes' || t.tunnel === 'yes' || t.bridge === 'yes' || t.access === 'private' || t.access === 'no') return false;
  if (t.layer !== undefined && Number(t.layer) !== 0) return false;
  return p.centerline.length >= 2;
}

export function buildWalkGraph(paths: readonly WorldPathLike[], decks: readonly WalkDeck[], options: WalkGraphOptions): WalkGraph {
  const nodes: WalkNode[] = [];
  const adj: WalkEdge[][] = [];
  const byKey = new Map<string, number>();
  const maxSeg = options.maxSegment ?? 12;
  const nodeAt = (x: number, z: number, deckY: number | null): number => {
    const key = `${Math.round(x * 10)},${Math.round(z * 10)},${deckY === null ? 'g' : Math.round(deckY * 10)}`;
    const hit = byKey.get(key);
    if (hit !== undefined) return hit;
    nodes.push({ x, z, deckY });
    adj.push([]);
    byKey.set(key, nodes.length - 1);
    return nodes.length - 1;
  };
  const clear = (a: WalkNode, b: WalkNode) => {
    if (options.mayBlock && !options.mayBlock(a.x, a.z, b.x, b.z)) return true;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(len / 0.75));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const y = a.deckY === null || b.deckY === null ? null : a.deckY + (b.deckY - a.deckY) * t;
      if (options.blocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, y)) return false;
    }
    return true;
  };
  const link = (i: number, j: number, halfWidth: number) => {
    if (i === j) return;
    const a = nodes[i]!;
    const b = nodes[j]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 0.05 || adj[i]!.some((e) => e.to === j)) return;
    if (!clear(a, b)) return;
    adj[i]!.push({ to: j, length, halfWidth });
    adj[j]!.push({ to: i, length, halfWidth });
  };

  for (const p of paths) {
    if (!isWalkablePath(p)) continue;
    const half = Math.max(0.5, (p.width || 2) / 2);
    let prev = nodeAt(p.centerline[0]![0]!, p.centerline[0]![1]!, null);
    for (let k = 1; k < p.centerline.length; k++) {
      const [x0, z0] = [nodes[prev]!.x, nodes[prev]!.z];
      const [x1, z1] = [p.centerline[k]![0]!, p.centerline[k]![1]!];
      const pieces = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / maxSeg));
      for (let s = 1; s <= pieces; s++) {
        const t = s / pieces;
        const next = nodeAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, null);
        link(prev, next, half);
        prev = next;
      }
    }
  }

  // Strip decks: ramps and passages, end to end, at their own height.
  const deckEnds: number[] = [];
  for (const d of decks) {
    if (d.polygon) continue;
    const len = Math.hypot(d.bx - d.ax, d.bz - d.az);
    if (len < 1) continue;
    const pieces = Math.max(1, Math.ceil(len / maxSeg));
    let prev = nodeAt(d.ax, d.az, d.ya);
    deckEnds.push(prev);
    for (let s = 1; s <= pieces; s++) {
      const t = s / pieces;
      const next = nodeAt(d.ax + (d.bx - d.ax) * t, d.az + (d.bz - d.az) * t, d.ya + (d.yb - d.ya) * t);
      link(prev, next, Math.max(0.6, d.halfWidth - 0.2));
      prev = next;
    }
    deckEnds.push(prev);
  }
  const cellSize = 16;
  const cells = new Map<string, number[]>();
  nodes.forEach((n, i) => {
    const key = `${Math.floor(n.x / cellSize)},${Math.floor(n.z / cellSize)}`;
    const list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  });
  const graph: WalkGraph = { nodes, adj, cells, cellSize };
  if ((options.joinEnds ?? 0) > 0) joinLooseEnds(graph, options.joinEnds!, clear);
  // Join deck ends to each other (a ramp's top to the passage) and to the
  // nearest ground walk (a ramp's foot to the sidewalk).
  for (const e of deckEnds) {
    const n = nodes[e]!;
    for (const j of nearbyNodes(graph, n.x, n.z, 9)) {
      if (j === e) continue;
      const m = nodes[j]!;
      const dy = Math.abs((m.deckY ?? groundGuess(n)) - (n.deckY ?? 0));
      const d = Math.hypot(m.x - n.x, m.z - n.z);
      if (m.deckY !== null && n.deckY !== null && dy < 0.3 && d < 1.5) link(e, j, 1);
    }
    if (n.deckY === null) continue;
    let best = -1;
    let bestD = 9;
    for (const j of nearbyNodes(graph, n.x, n.z, 9)) {
      const m = nodes[j]!;
      if (m.deckY !== null || adj[j]!.length === 0) continue;
      const d = Math.hypot(m.x - n.x, m.z - n.z);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    if (best >= 0) linkGroundToDeck(graph, e, best, options);
  }
  return graph;
}

/**
 * Each dead end (one edge) on the ground is joined to the nearest point of
 * another way within `radius`: to a node when the point is near one, else by
 * splitting that edge. Ways it already touches (its own neighbour's edges)
 * are skipped, so a way is never joined to itself.
 */
function joinLooseEnds(g: WalkGraph, radius: number, clear: (a: WalkNode, b: WalkNode) => boolean): void {
  const { nodes, adj } = g;
  const ends: number[] = [];
  for (let i = 0; i < nodes.length; i++) if (adj[i]!.length === 1 && nodes[i]!.deckY === null) ends.push(i);
  const addNode = (x: number, z: number): number => {
    nodes.push({ x, z, deckY: null });
    adj.push([]);
    const key = `${Math.floor(x / g.cellSize)},${Math.floor(z / g.cellSize)}`;
    const list = g.cells.get(key);
    if (list) list.push(nodes.length - 1);
    else g.cells.set(key, [nodes.length - 1]);
    return nodes.length - 1;
  };
  const connect = (i: number, j: number, halfWidth: number) => {
    const length = Math.hypot(nodes[j]!.x - nodes[i]!.x, nodes[j]!.z - nodes[i]!.z);
    adj[i]!.push({ to: j, length, halfWidth });
    adj[j]!.push({ to: i, length, halfWidth });
  };
  for (const i of ends) {
    if (adj[i]!.length !== 1) continue;
    const n = nodes[i]!;
    const nb = adj[i]![0]!.to;
    // Leaving the way's own direction: the end points from nb toward n.
    const ox = n.x - nodes[nb]!.x;
    const oz = n.z - nodes[nb]!.z;
    const ol = Math.hypot(ox, oz) || 1;
    let best: { d: number; a: number; b: number; t: number } | null = null;
    for (const a of nearbyNodes(g, n.x, n.z, radius + 12)) {
      if (a === i || a === nb || nodes[a]!.deckY !== null) continue;
      for (const e of adj[a]!) {
        const b = e.to;
        if (b < a && nearbyNodesHas(g, b, n.x, n.z, radius + 12)) continue;
        if (b === i || b === nb || nodes[b]!.deckY !== null) continue;
        const A = nodes[a]!;
        const B = nodes[b]!;
        const dx = B.x - A.x;
        const dz = B.z - A.z;
        const l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((n.x - A.x) * dx + (n.z - A.z) * dz) / l2));
        const px = A.x + dx * t;
        const pz = A.z + dz * t;
        const d = Math.hypot(px - n.x, pz - n.z);
        if (d >= radius || (best && d >= best.d)) continue;
        // Not back along its own way.
        if (((px - n.x) * ox + (pz - n.z) * oz) / ol < -0.5 * d) continue;
        best = { d, a, b, t };
      }
    }
    if (!best) continue;
    const A = nodes[best.a]!;
    const B = nodes[best.b]!;
    const segLen = Math.hypot(B.x - A.x, B.z - A.z);
    const half = edgeHalfWidth(g, best.a, best.b);
    let target: number;
    if (best.t * segLen < 0.6) target = best.a;
    else if ((1 - best.t) * segLen < 0.6) target = best.b;
    else {
      const p = { x: A.x + (B.x - A.x) * best.t, z: A.z + (B.z - A.z) * best.t, deckY: null };
      if (!clear(n, p)) continue;
      target = addNode(p.x, p.z);
      adj[best.a] = adj[best.a]!.filter((e) => e.to !== best!.b);
      adj[best.b] = adj[best.b]!.filter((e) => e.to !== best!.a);
      connect(best.a, target, half);
      connect(target, best.b, half);
    }
    if (!clear(n, nodes[target]!)) continue;
    connect(i, target, Math.min(half, adj[i]![0]!.halfWidth));
  }
}

function nearbyNodesHas(g: WalkGraph, i: number, x: number, z: number, radius: number): boolean {
  const n = g.nodes[i]!;
  return Math.hypot(n.x - x, n.z - z) <= radius;
}

function groundGuess(n: WalkNode): number {
  return n.deckY ?? 0;
}

/** A ramp's foot meets the sidewalk: link it if the ground between is open. */
function linkGroundToDeck(g: WalkGraph, deckNode: number, groundNode: number, options: WalkGraphOptions): void {
  const a = g.nodes[deckNode]!;
  const b = g.nodes[groundNode]!;
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    if (options.blocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, null)) return;
  }
  g.adj[deckNode]!.push({ to: groundNode, length: len, halfWidth: 0.8 });
  g.adj[groundNode]!.push({ to: deckNode, length: len, halfWidth: 0.8 });
}

export function nearbyNodes(g: WalkGraph, x: number, z: number, radius: number): number[] {
  const out: number[] = [];
  const c0 = Math.floor((x - radius) / g.cellSize);
  const c1 = Math.floor((x + radius) / g.cellSize);
  const r0 = Math.floor((z - radius) / g.cellSize);
  const r1 = Math.floor((z + radius) / g.cellSize);
  for (let cx = c0; cx <= c1; cx++) {
    for (let cz = r0; cz <= r1; cz++) {
      for (const i of g.cells.get(`${cx},${cz}`) ?? []) {
        const n = g.nodes[i]!;
        if (Math.hypot(n.x - x, n.z - z) <= radius) out.push(i);
      }
    }
  }
  return out;
}

/** Nearest connected node to (x, z) within `radius`, or -1. */
export function nearestNode(g: WalkGraph, x: number, z: number, radius = 30): number {
  let best = -1;
  let bestD = radius;
  for (const i of nearbyNodes(g, x, z, radius)) {
    if (g.adj[i]!.length === 0) continue;
    const n = g.nodes[i]!;
    const d = Math.hypot(n.x - x, n.z - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Shortest route (A*) from node a to node b, as node ids; null when unreachable or too far. */
export function findRoute(g: WalkGraph, a: number, b: number, maxLength = 900): number[] | null {
  if (a === b) return [a];
  const goal = g.nodes[b]!;
  const h = (i: number) => Math.hypot(g.nodes[i]!.x - goal.x, g.nodes[i]!.z - goal.z);
  const dist = new Map<number, number>([[a, 0]]);
  const from = new Map<number, number>();
  // Small binary heap of [f, node].
  const heap: Array<[number, number]> = [[h(a), a]];
  const push = (item: [number, number]) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [, i] = pop();
    if (i === b) {
      const out = [b];
      let k = b;
      while (from.has(k)) {
        k = from.get(k)!;
        out.push(k);
      }
      return out.reverse();
    }
    const di = dist.get(i)!;
    if (di > maxLength) continue;
    for (const e of g.adj[i]!) {
      const nd = di + e.length;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        from.set(e.to, i);
        push([nd + h(e.to), e.to]);
      }
    }
  }
  return null;
}

/** Half width of the edge between two adjacent nodes (m). */
export function edgeHalfWidth(g: WalkGraph, i: number, j: number): number {
  return g.adj[i]!.find((e) => e.to === j)?.halfWidth ?? 0.8;
}

/**
 * Students only use ways joined to the main campus network: a fragment
 * (a stub into a courtyard, a path cut off by a building) would trap them.
 * Fragments keep their nodes but lose their edges, so no query picks them.
 */
export function keepMainNetwork(graph: WalkGraph, minNodes = 400): void {
  const n = graph.nodes.length;
  const comp = new Int32Array(n).fill(-1);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) {
    if (comp[i]! >= 0) continue;
    const k = sizes.length;
    let size = 0;
    const stack = [i];
    comp[i] = k;
    while (stack.length) {
      const u = stack.pop()!;
      size += 1;
      for (const e of graph.adj[u]!) {
        if (comp[e.to]! < 0) {
          comp[e.to] = k;
          stack.push(e.to);
        }
      }
    }
    sizes.push(size);
  }
  const largest = Math.max(...sizes);
  for (let i = 0; i < n; i++) {
    const size = sizes[comp[i]!]!;
    if (size < minNodes && size < largest) graph.adj[i] = [];
  }
}

/** The drawn walks, for fitting the network to them (see fitRoute). */
export interface WalkSurface {
  onWalk: (x: number, z: number) => boolean;
  /** True where a node should stay put even off the walks (a crossing on a road). */
  keep: (x: number, z: number) => boolean;
  /** Nodes already fitted. */
  fitted: Set<number>;
}

/**
 * Fit the nodes and edges of a route to the drawn walks, once each, when a
 * route first uses them (doing the whole campus up front costs seconds).
 *
 * A ground node off the walks (OSM lines replaced by the official walk
 * polygons can sit a metre or two to one side) moves onto the nearest walk
 * within 4 m. Each edge then gets its walk room left and right of the line,
 * probed across it at a quarter, half and three quarters of its length; where
 * the line is off the walks (a crossing on the road) there is no room to
 * either side and students keep to the line.
 */
export function fitRoute(g: WalkGraph, ids: readonly number[], surface: WalkSurface): void {
  for (const i of ids) snapNode(g, i, surface);
  for (let k = 0; k + 1 < ids.length; k++) measureEdge(g, ids[k]!, ids[k + 1]!, surface.onWalk);
}

function snapNode(g: WalkGraph, i: number, surface: WalkSurface, maxShift = 4): void {
  if (surface.fitted.has(i)) return;
  surface.fitted.add(i);
  const n = g.nodes[i]!;
  if (n.deckY !== null || surface.onWalk(n.x, n.z) || surface.keep(n.x, n.z)) return;
  const { onWalk } = surface;
  let hit: [number, number] | null = null;
  for (let r = 0.4; r <= maxShift && !hit; r += 0.4) {
    const steps = Math.max(8, Math.round(r * 10));
    let best = 0;
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const x = n.x + Math.cos(a) * r;
      const z = n.z + Math.sin(a) * r;
      if (!onWalk(x, z)) continue;
      // Of the points at this radius, the one with the most walk round it.
      let score = 1;
      for (const [dx, dz] of [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]] as const) if (onWalk(x + dx, z + dz)) score += 1;
      if (score > best) {
        best = score;
        hit = [x, z];
      }
    }
  }
  if (!hit) return;
  n.x = hit[0];
  n.z = hit[1];
  // Its edges change length, and any room measured on them is stale.
  for (const e of g.adj[i]!) {
    const m = g.nodes[e.to]!;
    e.length = Math.hypot(m.x - n.x, m.z - n.z);
    e.left = undefined;
    e.right = undefined;
    const back = g.adj[e.to]!.find((f) => f.to === i);
    if (back) {
      back.length = e.length;
      back.left = undefined;
      back.right = undefined;
    }
  }
}

function measureEdge(g: WalkGraph, i: number, j: number, onWalk: (x: number, z: number) => boolean, maxRoom = 3): void {
  const e = g.adj[i]!.find((f) => f.to === j);
  if (!e || e.right !== undefined) return;
  const a = g.nodes[i]!;
  const b = g.nodes[j]!;
  if (a.deckY !== null || b.deckY !== null) return;
  const probe = (x: number, z: number, px: number, pz: number): number => {
    let d = 0;
    while (d < maxRoom && onWalk(x + px * (d + 0.25), z + pz * (d + 0.25))) d += 0.25;
    return d;
  };
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  // Right of travel is (-uz, ux).
  let left = Infinity;
  let right = Infinity;
  for (const t of [0.25, 0.5, 0.75]) {
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    if (!onWalk(x, z)) {
      left = 0;
      right = 0;
      break;
    }
    right = Math.min(right, probe(x, z, -uz, ux));
    left = Math.min(left, probe(x, z, uz, -ux));
  }
  e.left = left;
  e.right = right;
  const back = g.adj[j]!.find((f) => f.to === i);
  if (back) {
    back.left = right;
    back.right = left;
  }
}

/** Walk room [left, right] along the edge i to j (see fitRoute). */
export function edgeRoom(g: WalkGraph, i: number, j: number): [number, number] {
  const e = g.adj[i]!.find((f) => f.to === j);
  const h = e?.halfWidth ?? 0.8;
  return [e?.left ?? h, e?.right ?? h];
}

/**
 * Link ground nodes of different ways that come within `radius` of each
 * other with no link nearby (two walks meeting across one paved plaza, where
 * OSM drew them unjoined), when `ok` allows the straight step between them
 * (all on drawn walk, nothing solid). Returns links added.
 */
export function linkNearby(g: WalkGraph, radius: number, ok: (a: WalkNode, b: WalkNode) => boolean): number {
  let added = 0;
  const near = (i: number, j: number): boolean => {
    // Already within two steps of each other.
    for (const e of g.adj[i]!) {
      if (e.to === j) return true;
      for (const f of g.adj[e.to]!) if (f.to === j) return true;
    }
    return false;
  };
  const n = g.nodes.length;
  for (let i = 0; i < n; i++) {
    const a = g.nodes[i]!;
    if (a.deckY !== null || g.adj[i]!.length === 0) continue;
    for (const j of nearbyNodes(g, a.x, a.z, radius)) {
      if (j <= i) continue;
      const b = g.nodes[j]!;
      if (b.deckY !== null || g.adj[j]!.length === 0 || near(i, j)) continue;
      if (!ok(a, b)) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      g.adj[i]!.push({ to: j, length, halfWidth: 0.8 });
      g.adj[j]!.push({ to: i, length, halfWidth: 0.8 });
      added += 1;
    }
  }
  return added;
}
