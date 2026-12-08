import type { RingPolygon, WorldData } from '../../data/WorldData';
import { MAP_COLORS, MAP_LAYER_ORDER, mapLayerForClass, shortBuildingLabel, type MapLayerId } from './mapStyle';

/**
 * Flat campus map drawn on a 2D canvas from the baked data: OPP surface
 * polygons (lawns, walks, roads, lots, courts, water), the OSM ways OPP does
 * not cover, and building footprints. Shared by the minimap (heading-up,
 * redrawn every frame) and the full campus map (north-up, pan and zoom).
 *
 * Polygons are bucketed into square tiles so a small view draws only the
 * tiles it can see; polygons wider than a tile (the road network, big woods)
 * are kept whole and culled by their bounds.
 */

export const MAP_TILE = 128;

type DrawLayer = MapLayerId | 'building';
type Bounds = { minX: number; minZ: number; maxX: number; maxZ: number };

export interface MapShape {
  layer: DrawLayer;
  outer: number[][];
  holes: number[][][];
  bounds: Bounds;
}

export interface MapLabel {
  kind: 'poi' | 'area' | 'building';
  text: string;
  x: number;
  z: number;
  /** Rough size of the thing labelled (m): labels show once it is this many px wide. */
  size: number;
}

export interface MapIndex {
  tiles: Map<string, MapShape[]>;
  large: MapShape[];
  labels: MapLabel[];
  bounds: Bounds;
}

export interface MapView {
  /** World point at the canvas centre. */
  cx: number;
  cz: number;
  /** Canvas pixels per metre. */
  scale: number;
  /** Screen rotation (rad): 0 is north up; the camera yaw makes it heading-up. */
  rotation: number;
  width: number;
  height: number;
}

export interface MapDrawOptions {
  labels: 'none' | 'poi' | 'all';
  /** Canvas pixels per CSS pixel. */
  dpr: number;
  player?: { x: number; z: number; yaw: number };
  /** Smaller type for the minimap. */
  compact?: boolean;
}

function ringBounds(ring: number[][]): Bounds {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]!);
    maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!);
    maxZ = Math.max(maxZ, p[1]!);
  }
  return { minX, minZ, maxX, maxZ };
}

function ringArea(ring: number[][]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  return Math.abs(a) / 2;
}

function ringCentroid(ring: number[][]): [number, number] {
  // Area-weighted centroid; vertex mean for degenerate rings.
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    const f = p[0]! * q[1]! - q[0]! * p[1]!;
    a += f;
    cx += (p[0]! + q[0]!) * f;
    cz += (p[1]! + q[1]!) * f;
  }
  if (Math.abs(a) < 1e-6) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0]!, 0) / n, ring.reduce((s, p) => s + p[1]!, 0) / n];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

export function tileKey(x: number, z: number): string {
  return `${Math.floor(x / MAP_TILE)},${Math.floor(z / MAP_TILE)}`;
}

/** Bucket the drawable campus into tiles and collect label candidates (no canvas needed). */
export function buildMapIndex(data: WorldData, labelFor: (id: string, name: string) => string = (_, n) => n): MapIndex {
  const tiles = new Map<string, MapShape[]>();
  const large: MapShape[] = [];
  const all: Bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  const add = (layer: DrawLayer, poly: RingPolygon | { outer: number[][]; holes?: number[][][] }) => {
    if (!poly.outer || poly.outer.length < 3) return;
    const bounds = ringBounds(poly.outer);
    const shape: MapShape = { layer, outer: poly.outer, holes: poly.holes ?? [], bounds };
    if (bounds.maxX - bounds.minX > MAP_TILE || bounds.maxZ - bounds.minZ > MAP_TILE) {
      large.push(shape);
    } else {
      const key = tileKey(bounds.minX, bounds.minZ);
      const list = tiles.get(key) ?? [];
      list.push(shape);
      tiles.set(key, list);
    }
    if (layer === 'building') {
      all.minX = Math.min(all.minX, bounds.minX);
      all.maxX = Math.max(all.maxX, bounds.maxX);
      all.minZ = Math.min(all.minZ, bounds.minZ);
      all.maxZ = Math.max(all.maxZ, bounds.maxZ);
    }
  };

  const gis = data.gisSurfaces;
  if (gis) {
    // OPP polygons in the bake's precedence order, then by map layer order.
    const byLayer = new Map<MapLayerId, Array<{ outer: number[][]; holes: number[][][] }>>();
    for (const p of gis.polygons) {
      const layer = mapLayerForClass(p.c);
      if (!layer) continue;
      const list = byLayer.get(layer) ?? [];
      list.push({ outer: p.o, holes: p.h ?? [] });
      byLayer.set(layer, list);
    }
    // OSM ways that OPP does not already pave.
    const suppressed = new Set([...(gis.suppress?.roads ?? []), ...(gis.suppress?.paths ?? [])]);
    for (const r of data.roads) {
      if (suppressed.has(r.id) || !r.polygon) continue;
      (byLayer.get('road') ?? byLayer.set('road', []).get('road')!).push({ outer: r.polygon.outer, holes: r.polygon.holes ?? [] });
    }
    for (const p of data.paths) {
      if (suppressed.has(p.id) || !p.polygon) continue;
      (byLayer.get('walk') ?? byLayer.set('walk', []).get('walk')!).push({ outer: p.polygon.outer, holes: p.polygon.holes ?? [] });
    }
    for (const layer of MAP_LAYER_ORDER) for (const poly of byLayer.get(layer) ?? []) add(layer, poly);
  } else {
    for (const r of data.roads) if (r.polygon) add('road', r.polygon);
    for (const p of data.paths) if (p.polygon) add('walk', p.polygon);
  }
  for (const a of data.areas) {
    if (a.kind === 'water') add('water', a.polygon);
  }

  const labels: MapLabel[] = [];
  for (const b of data.buildings) {
    if (b.parentId || b.isPart) continue;
    add('building', { outer: b.footprint.outer, holes: b.footprint.holes ?? [] });
    const text = shortBuildingLabel(b.name);
    if (text) {
      const [x, z] = ringCentroid(b.footprint.outer);
      labels.push({ kind: 'building', text, x, z, size: Math.sqrt(ringArea(b.footprint.outer)) });
    }
  }
  for (const a of data.areas) {
    if (!a.name) continue;
    const [x, z] = ringCentroid(a.polygon.outer);
    labels.push({ kind: 'area', text: a.name, x, z, size: Math.sqrt(ringArea(a.polygon.outer)) });
  }
  for (const lm of data.landmarks) {
    labels.push({ kind: 'poi', text: labelFor(lm.id, lm.name), x: lm.x, z: lm.z, size: 0 });
  }
  if (!Number.isFinite(all.minX)) Object.assign(all, { minX: -500, minZ: -500, maxX: 500, maxZ: 500 });
  return { tiles, large, labels, bounds: all };
}

const FILL: Record<DrawLayer, string> = {
  wood: MAP_COLORS.wood,
  bed: MAP_COLORS.bed,
  field: MAP_COLORS.field,
  turf: MAP_COLORS.turf,
  track: MAP_COLORS.track,
  courtGreen: MAP_COLORS.courtGreen,
  courtBlue: MAP_COLORS.courtBlue,
  bare: MAP_COLORS.bare,
  parking: MAP_COLORS.parking,
  road: MAP_COLORS.road,
  walk: MAP_COLORS.walk,
  water: MAP_COLORS.water,
  building: MAP_COLORS.building,
};

const DRAW_ORDER: readonly DrawLayer[] = [...MAP_LAYER_ORDER, 'building'];

/** Screen position of a world point under a view (labels and markers stay upright). */
export function worldToScreen(view: MapView, x: number, z: number): { x: number; y: number } {
  const dx = (x - view.cx) * view.scale;
  const dz = (z - view.cz) * view.scale;
  const c = Math.cos(view.rotation);
  const s = Math.sin(view.rotation);
  return { x: view.width / 2 + dx * c - dz * s, y: view.height / 2 + dx * s + dz * c };
}

/** Inverse of worldToScreen. */
export function screenToWorld(view: MapView, sx: number, sy: number): { x: number; z: number } {
  const dx = sx - view.width / 2;
  const dy = sy - view.height / 2;
  const c = Math.cos(view.rotation);
  const s = Math.sin(view.rotation);
  return { x: view.cx + (dx * c + dy * s) / view.scale, z: view.cz + (-dx * s + dy * c) / view.scale };
}

export class MapRenderer {
  readonly index: MapIndex;
  private readonly tilePaths = new Map<string, Map<DrawLayer, Path2D>>();
  private readonly largePaths = new Map<MapShape, Path2D>();

  constructor(data: WorldData, labelFor?: (id: string, name: string) => string) {
    this.index = buildMapIndex(data, labelFor);
  }

  private pathFor(shape: MapShape, into?: Path2D): Path2D {
    const p = into ?? new Path2D();
    for (const ring of [shape.outer, ...shape.holes]) {
      if (ring.length < 3) continue;
      p.moveTo(ring[0]![0]!, ring[0]![1]!);
      for (let i = 1; i < ring.length; i++) p.lineTo(ring[i]![0]!, ring[i]![1]!);
      p.closePath();
    }
    return p;
  }

  private tile(key: string): Map<DrawLayer, Path2D> | null {
    let t = this.tilePaths.get(key);
    if (t) return t;
    const shapes = this.index.tiles.get(key);
    if (!shapes) return null;
    t = new Map();
    for (const s of shapes) {
      const p = t.get(s.layer) ?? new Path2D();
      this.pathFor(s, p);
      t.set(s.layer, p);
    }
    this.tilePaths.set(key, t);
    return t;
  }

  /** World bounds the view can see (rotation-safe). */
  private visibleBounds(view: MapView): Bounds {
    const r = Math.hypot(view.width, view.height) / 2 / view.scale;
    return { minX: view.cx - r, maxX: view.cx + r, minZ: view.cz - r, maxZ: view.cz + r };
  }

  draw(ctx: CanvasRenderingContext2D, view: MapView, opts: MapDrawOptions): void {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = MAP_COLORS.lawn;
    ctx.fillRect(0, 0, view.width, view.height);
    ctx.translate(view.width / 2, view.height / 2);
    ctx.rotate(view.rotation);
    ctx.scale(view.scale, view.scale);
    ctx.translate(-view.cx, -view.cz);

    const vb = this.visibleBounds(view);
    const tx0 = Math.floor((vb.minX - MAP_TILE) / MAP_TILE);
    const tx1 = Math.floor(vb.maxX / MAP_TILE);
    const tz0 = Math.floor((vb.minZ - MAP_TILE) / MAP_TILE);
    const tz1 = Math.floor(vb.maxZ / MAP_TILE);
    const tiles: Array<Map<DrawLayer, Path2D>> = [];
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let tz = tz0; tz <= tz1; tz++) {
        const t = this.tile(`${tx},${tz}`);
        if (t) tiles.push(t);
      }
    }
    const large = this.index.large.filter(
      (s) => s.bounds.maxX >= vb.minX && s.bounds.minX <= vb.maxX && s.bounds.maxZ >= vb.minZ && s.bounds.minZ <= vb.maxZ,
    );

    for (const layer of DRAW_ORDER) {
      ctx.fillStyle = FILL[layer];
      for (const s of large) {
        if (s.layer !== layer) continue;
        let p = this.largePaths.get(s);
        if (!p) {
          p = this.pathFor(s);
          this.largePaths.set(s, p);
        }
        ctx.fill(p, 'evenodd');
      }
      if (layer === 'building') {
        ctx.strokeStyle = MAP_COLORS.buildingEdge;
        ctx.lineWidth = (1.1 * opts.dpr) / view.scale;
        ctx.lineJoin = 'round';
      }
      for (const t of tiles) {
        const p = t.get(layer);
        if (!p) continue;
        ctx.fill(p, 'evenodd');
        if (layer === 'building') ctx.stroke(p);
      }
    }
    ctx.restore();

    if (opts.labels !== 'none') this.drawLabels(ctx, view, opts);
    if (opts.player) this.drawPlayer(ctx, view, opts.player, opts.dpr);
  }

  private drawLabels(ctx: CanvasRenderingContext2D, view: MapView, opts: MapDrawOptions): void {
    const d = opts.dpr * (opts.compact ? 0.82 : 1);
    const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const free = (b: { x0: number; y0: number; x1: number; y1: number }) =>
      !placed.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0);
    const order = { poi: 0, area: 1, building: 2 } as const;
    const labels = this.index.labels
      .filter((l) => opts.labels === 'all' || l.kind === 'poi')
      .slice()
      .sort((a, b) => order[a.kind] - order[b.kind] || b.size - a.size);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const l of labels) {
      const p = worldToScreen(view, l.x, l.z);
      if (p.x < -50 * d || p.y < -20 * d || p.x > view.width + 50 * d || p.y > view.height + 20 * d) continue;
      if (l.kind === 'poi') {
        ctx.font = `700 ${12 * d}px "Avenir Next", "Avenir", system-ui, sans-serif`;
        const w = ctx.measureText(l.text).width;
        const box = { x0: p.x - w / 2 - 3 * d, y0: p.y - 22 * d, x1: p.x + w / 2 + 3 * d, y1: p.y + 6 * d };
        if (!free(box)) continue;
        placed.push(box);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5 * d, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = MAP_COLORS.poi;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.4 * d, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 3.5 * d;
        ctx.strokeStyle = MAP_COLORS.halo;
        ctx.strokeText(l.text, p.x, p.y - 13 * d);
        ctx.fillStyle = MAP_COLORS.poiText;
        ctx.fillText(l.text, p.x, p.y - 13 * d);
        continue;
      }
      const area = l.kind === 'area';
      ctx.font = area
        ? `italic 500 ${13 * d}px Georgia, "Times New Roman", serif`
        : `600 ${10 * d}px "Avenir Next", "Avenir", system-ui, sans-serif`;
      const w = ctx.measureText(l.text).width;
      // Only label things large enough on screen to carry the text (it may overhang a little).
      if (l.size * view.scale < w * (area ? 0.6 : 0.62)) continue;
      const box = { x0: p.x - w / 2 - 2 * d, y0: p.y - 8 * d, x1: p.x + w / 2 + 2 * d, y1: p.y + 8 * d };
      if (!free(box)) continue;
      placed.push(box);
      if (area) {
        ctx.lineWidth = 3 * d;
        ctx.strokeStyle = 'rgba(230, 240, 214, 0.85)';
        ctx.strokeText(l.text, p.x, p.y);
        ctx.fillStyle = MAP_COLORS.areaText;
      } else {
        ctx.fillStyle = MAP_COLORS.buildingText;
      }
      ctx.fillText(l.text, p.x, p.y);
    }
    ctx.restore();
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, view: MapView, player: { x: number; z: number; yaw: number }, d: number): void {
    const p = worldToScreen(view, player.x, player.z);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(30, 64, 124, 0.18)';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 15 * d, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(p.x, p.y);
    // Arrow tip authored toward screen −Y; the player's −Z forward is north at rotation 0.
    ctx.rotate(view.rotation - player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -10 * d);
    ctx.lineTo(7.5 * d, 8 * d);
    ctx.lineTo(0, 3.5 * d);
    ctx.lineTo(-7.5 * d, 8 * d);
    ctx.closePath();
    ctx.lineWidth = 2 * d;
    ctx.strokeStyle = '#ffffff';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fillStyle = MAP_COLORS.player;
    ctx.fill();
    ctx.restore();
  }
}
