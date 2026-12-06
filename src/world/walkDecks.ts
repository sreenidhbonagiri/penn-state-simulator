/**
 * Raised walking surfaces (bridges, ramps, elevated corridors) that sit above
 * the terrain. A deck is a straight strip from `a` to `b`, `halfWidth` either
 * side, whose surface height runs linearly from `ya` to `yb` (world metres).
 */
export interface WalkDeck {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
  ya: number;
  yb: number;
  /**
   * Optional flat outline (world XZ). When set the deck is this polygon at
   * height `ya` instead of the strip, e.g. a paved forecourt.
   */
  polygon?: ReadonlyArray<readonly number[]>;
}

function insidePolygon(poly: ReadonlyArray<readonly number[]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0]!;
    const zi = poly[i]![1]!;
    const xj = poly[j]![0]!;
    const zj = poly[j]![1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** How far above the feet a deck may be and still be stepped onto (m). */
export const DECK_STEP_UP = 1.0;

/** Deck surface height at (x, z), or null when the point is off the deck. */
export function deckHeightAt(deck: WalkDeck, x: number, z: number): number | null {
  if (deck.polygon) return insidePolygon(deck.polygon, x, z) ? deck.ya : null;
  const dx = deck.bx - deck.ax;
  const dz = deck.bz - deck.az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-6) return null;
  const t = ((x - deck.ax) * dx + (z - deck.az) * dz) / len2;
  if (t < 0 || t > 1) return null;
  const len = Math.sqrt(len2);
  const w = ((x - deck.ax) * dz - (z - deck.az) * dx) / len;
  if (Math.abs(w) > deck.halfWidth) return null;
  return deck.ya + (deck.yb - deck.ya) * t;
}

/**
 * Surface under a body at height `refY`: the highest deck it can stand on
 * (no more than DECK_STEP_UP above its feet), else the terrain.
 */
export function surfaceHeightAt(
  decks: readonly WalkDeck[],
  x: number,
  z: number,
  refY: number,
  ground: number,
): number {
  let best = ground;
  for (const deck of decks) {
    const h = deckHeightAt(deck, x, z);
    if (h !== null && h > best && h <= refY + DECK_STEP_UP) best = h;
  }
  return best;
}
