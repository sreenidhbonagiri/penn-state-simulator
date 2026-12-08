/**
 * Where a tree may stand, and how big its crown may be, given the buildings
 * and the ground cover around it. One set of rules for every tree source:
 *
 * - Trunks never stand inside a building, on a road or in a car park. A
 *   planted bed (tree pit, island, verge) is always a valid trunk site, even
 *   inside a road outline.
 * - On walks and plazas, trees mapped in OSM stay (tree pits, tree-lined
 *   walks: someone placed them there from imagery). A LiDAR crown point on a
 *   walk is the top of a crown that overhangs it; its trunk is looked for
 *   on unpaved ground close by.
 * - Crowns are checked against the real building geometry at their own
 *   height: a crown may spread over a low roof it clears, but not into a
 *   wall, eave, cantilever or covered passage. Surveyed trees are trimmed
 *   back from a wall (as campus trees are pruned) or shifted within their
 *   survey uncertainty; when neither fits, the tree is dropped.
 * - Generated filler (no survey behind it) is never moved or resized, only
 *   dropped.
 */

export type TreeSource = 'osm' | 'lidar' | 'filler';
export type TrunkSurface = 'building' | 'vehicle' | 'walk' | 'planted' | 'ground';

/** Crown extent above the tree's ground point (metres). */
export interface CrownEnvelope {
  /** Widest horizontal radius. */
  radius: number;
  bottom: number;
  top: number;
}

export interface ClearanceQuery {
  /**
   * Horizontal distance to structure between heights y0..y1, Infinity beyond
   * maxR. May return early with any distance at or below `stopBelow`.
   */
  distance(x: number, z: number, y0: number, y1: number, maxR: number, stopBelow?: number): number;
}

export interface SitingContext {
  clearance: ClearanceQuery | null;
  surface: (x: number, z: number) => TrunkSurface;
  ground: (x: number, z: number) => number;
}

export type TreeSiting =
  | { action: 'keep'; x: number; z: number; spread: number }
  | { action: 'trim'; x: number; z: number; spread: number }
  | { action: 'move'; x: number; z: number; spread: number; from: TrunkSurface | 'crown' }
  | { action: 'remove'; reason: string };

/** Crowns narrower than this share of their width are dropped, not trimmed. */
export const MIN_TRIM = 0.6;
/** A crown this close to its full width counts as clear (mesh noise). */
export const CLEAR_FIT = 0.97;
/** Search radius for a trunk pushed off a road or walk (survey offsets). */
export const MOVE_OFF_PAVING_M = 2.5;
/** Search radius for a crown that clips a wall. */
export const MOVE_OFF_WALL_M = 1.5;
/** Trunk from this height up must not pass through structure (kerbs, planters below). */
const TRUNK_FROM = 1.2;
const SLABS = 4;

/**
 * Share of its width a crown can keep before it meets structure: 1 or more
 * when it is clear. The crown is treated as an ellipsoid, sliced into
 * horizontal slabs, each tested at its own height.
 */
export function crownFit(
  clearance: ClearanceQuery,
  x: number,
  z: number,
  groundY: number,
  env: CrownEnvelope,
  /** Stop as soon as the fit is known to be below this. */
  floor = 0,
): number {
  const yb = groundY + env.bottom;
  const yt = groundY + env.top;
  const yc = (yb + yt) / 2;
  const half = Math.max(0.01, (yt - yb) / 2);
  let fit = Infinity;
  for (let k = 0; k < SLABS; k++) {
    const a = yb + ((yt - yb) * k) / SLABS;
    const b = yb + ((yt - yb) * (k + 1)) / SLABS;
    const nearest = Math.max(a, Math.min(b, yc));
    const u = (nearest - yc) / half;
    const r = env.radius * Math.sqrt(Math.max(0, 1 - u * u));
    if (r < 0.3) continue;
    const d = clearance.distance(x, z, a, b, r, floor * r);
    if (d < r) fit = Math.min(fit, d / r);
    if (fit < floor) return fit;
  }
  return fit;
}

function trunkBlocked(clearance: ClearanceQuery, x: number, z: number, groundY: number, env: CrownEnvelope): boolean {
  const top = groundY + Math.max(TRUNK_FROM + 0.1, env.bottom);
  return clearance.distance(x, z, groundY + TRUNK_FROM, top, 0.4) < 0.35;
}

const RING_STEPS = 12;

/** Trunk sites near (x, z), nearest first, out to `maxR`. */
function* nearbySites(x: number, z: number, maxR: number): Generator<[number, number]> {
  for (let r = 0.5; r <= maxR + 1e-6; r += 0.5) {
    for (let k = 0; k < RING_STEPS; k++) {
      const a = (k / RING_STEPS) * Math.PI * 2;
      yield [x + Math.sin(a) * r, z + Math.cos(a) * r];
    }
  }
}

/** How the crown fits at (x, z): full, trimmed, or not at all (null). */
function fitAt(ctx: SitingContext, x: number, z: number, env: CrownEnvelope, allowTrim: boolean): number | null {
  if (!ctx.clearance) return 1;
  const g = ctx.ground(x, z);
  if (trunkBlocked(ctx.clearance, x, z, g, env)) return null;
  const f = crownFit(ctx.clearance, x, z, g, env, allowTrim ? MIN_TRIM : CLEAR_FIT);
  if (f >= CLEAR_FIT) return 1;
  if (allowTrim && f >= MIN_TRIM) return f * CLEAR_FIT;
  return null;
}

const OK_TRUNK = (s: TrunkSurface) => s === 'planted' || s === 'ground';

/** Decide one tree: keep, trim its crown, move its trunk a little, or remove it. */
export function siteTree(
  source: TreeSource,
  x: number,
  z: number,
  env: CrownEnvelope,
  ctx: SitingContext,
): TreeSiting {
  const surveyed = source !== 'filler';
  const surface = ctx.surface(x, z);
  if (surface === 'building') return { action: 'remove', reason: 'trunk inside a building' };

  const offPaving = surface === 'vehicle' || (surface === 'walk' && source !== 'osm');
  if (offPaving) {
    const label = surface === 'vehicle' ? 'trunk on a road or car park' : 'trunk on a walk';
    if (!surveyed) return { action: 'remove', reason: label };
    for (const [px, pz] of nearbySites(x, z, MOVE_OFF_PAVING_M)) {
      if (!OK_TRUNK(ctx.surface(px, pz))) continue;
      const f = fitAt(ctx, px, pz, env, true);
      if (f !== null) return { action: 'move', x: px, z: pz, spread: f, from: surface };
    }
    return { action: 'remove', reason: label };
  }

  const here = fitAt(ctx, x, z, env, surveyed);
  if (here !== null) return here >= 1 ? { action: 'keep', x, z, spread: 1 } : { action: 'trim', x, z, spread: here };
  if (surveyed) {
    for (const [px, pz] of nearbySites(x, z, MOVE_OFF_WALL_M)) {
      const s = ctx.surface(px, pz);
      // Stay on the same kind of ground (a walk tree stays a walk tree).
      if (!(OK_TRUNK(s) || s === surface)) continue;
      const f = fitAt(ctx, px, pz, env, true);
      if (f !== null) return { action: 'move', x: px, z: pz, spread: f, from: 'crown' };
    }
  }
  return { action: 'remove', reason: 'crown clips a building' };
}
