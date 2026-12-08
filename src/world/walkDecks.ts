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

/**
 * Decks bucketed on an XZ grid, for worlds with many of them (every stair
 * tread is a small polygon deck). Same answers as `surfaceHeightAt`.
 */
type DeckEntry = { deck: WalkDeck; x0: number; x1: number; z0: number; z1: number };

export class WalkDeckIndex {
  private readonly buckets = new Map<number, DeckEntry[]>();
  readonly decks: WalkDeck[] = [];

  constructor(decks: readonly WalkDeck[] = [], private readonly cell = 4) {
    for (const d of decks) this.add(d);
  }

  add(deck: WalkDeck): void {
    this.decks.push(deck);
    let x0: number;
    let x1: number;
    let z0: number;
    let z1: number;
    if (deck.polygon) {
      x0 = Math.min(...deck.polygon.map((p) => p[0]!));
      x1 = Math.max(...deck.polygon.map((p) => p[0]!));
      z0 = Math.min(...deck.polygon.map((p) => p[1]!));
      z1 = Math.max(...deck.polygon.map((p) => p[1]!));
    } else {
      x0 = Math.min(deck.ax, deck.bx) - deck.halfWidth;
      x1 = Math.max(deck.ax, deck.bx) + deck.halfWidth;
      z0 = Math.min(deck.az, deck.bz) - deck.halfWidth;
      z1 = Math.max(deck.az, deck.bz) + deck.halfWidth;
    }
    const entry: DeckEntry = { deck, x0, x1, z0, z1 };
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) {
      for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
        const k = (i + 32768) * 65536 + (j + 32768);
        const list = this.buckets.get(k);
        if (list) list.push(entry);
        else this.buckets.set(k, [entry]);
      }
    }
  }

  private list(x: number, z: number): DeckEntry[] | undefined {
    return this.buckets.get((Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(z / this.cell) + 32768));
  }

  /** As `surfaceHeightAt`: the highest deck within a step of `refY`, else the ground. */
  surfaceAt(x: number, z: number, refY: number, ground: number): number {
    return this.highestBelow(x, z, refY + DECK_STEP_UP, ground);
  }

  /** Heights of every deck over (x, z). */
  heightsAt(x: number, z: number): number[] {
    const out: number[] = [];
    const list = this.list(x, z);
    if (!list) return out;
    for (const e of list) {
      if (x < e.x0 || x > e.x1 || z < e.z0 || z > e.z1) continue;
      const h = deckHeightAt(e.deck, x, z);
      if (h !== null) out.push(h);
    }
    return out;
  }

  /** True when some deck over (x, z) has its surface in [lo, hi). */
  anyHeightIn(x: number, z: number, lo: number, hi: number): boolean {
    const list = this.list(x, z);
    if (!list) return false;
    for (const e of list) {
      if (x < e.x0 || x > e.x1 || z < e.z0 || z > e.z1) continue;
      const h = deckHeightAt(e.deck, x, z);
      if (h !== null && h >= lo && h < hi) return true;
    }
    return false;
  }

  /** The highest surface (deck or ground) at or below `yMax`. */
  highestBelow(x: number, z: number, yMax: number, ground: number): number {
    let best = ground;
    const list = this.list(x, z);
    if (!list) return best;
    for (const e of list) {
      if (x < e.x0 || x > e.x1 || z < e.z0 || z > e.z1) continue;
      const h = deckHeightAt(e.deck, x, z);
      if (h !== null && h > best && h <= yMax) best = h;
    }
    return best;
  }
}
