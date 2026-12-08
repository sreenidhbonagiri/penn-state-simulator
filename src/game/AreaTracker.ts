import type { WorldData } from '../data/WorldData';
import { CAMPUS_AREAS, type CampusAreaDef } from '../data/campusAreas';

/** Extra metres past the entry edge before a zone counts as left (no flicker on the boundary). */
export const AREA_EXIT_MARGIN = 8;
/** Seconds before re-entering the same zone announces it again. */
export const AREA_REANNOUNCE_S = 45;

type Ring = number[][];

export interface AreaZone {
  id: string;
  title: string;
  subtitle: string;
  rings: Array<{ ring: Ring; pad: number }>;
  circles: Array<{ x: number; z: number; r: number }>;
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** Smaller zones win where zones overlap (a building inside a residence circle). */
  size: number;
}

function inside(ring: Ring, x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1]! > z !== b[1]! > z && x < ((b[0]! - a[0]!) * (z - a[1]!)) / (b[1]! - a[1]!) + a[0]!) hit = !hit;
  }
  return hit;
}

function edgeDistance(ring: Ring, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!;
    const b = ring[i]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]!) * dx + (z - a[1]!) * dz) / l2));
    best = Math.min(best, Math.hypot(a[0]! + t * dx - x, a[1]! + t * dz - z));
  }
  return best;
}

function centroid(ring: Ring): [number, number] {
  const n = ring.length || 1;
  return [ring.reduce((s, p) => s + p[0]!, 0) / n, ring.reduce((s, p) => s + p[1]!, 0) / n];
}

/** Resolve zone definitions against the baked data; ids not in the data are skipped. */
export function buildAreaZones(data: Pick<WorldData, 'buildings' | 'areas'>, defs: readonly CampusAreaDef[] = CAMPUS_AREAS): AreaZone[] {
  const buildings = new Map(data.buildings.map((b) => [b.id, b]));
  const areas = new Map(data.areas.map((a) => [a.id, a]));
  const zones: AreaZone[] = [];
  for (const def of defs) {
    const pad = def.pad ?? 10;
    const rings: AreaZone['rings'] = [];
    const circles: AreaZone['circles'] = [];
    for (const id of def.buildings ?? []) {
      const b = buildings.get(id);
      if (b) rings.push({ ring: b.footprint.outer, pad });
    }
    for (const id of def.areas ?? []) {
      const a = areas.get(id);
      if (a) rings.push({ ring: a.polygon.outer, pad: 0 });
    }
    if (def.circle) {
      const cs = def.circle.around.map((id) => buildings.get(id)).filter((b) => b);
      if (cs.length) {
        const pts = cs.map((b) => centroid(b!.footprint.outer));
        circles.push({
          x: pts.reduce((s, p) => s + p[0], 0) / pts.length,
          z: pts.reduce((s, p) => s + p[1], 0) / pts.length,
          r: def.circle.radius,
        });
      }
    }
    if (!rings.length && !circles.length) continue;
    const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const { ring, pad: p } of rings) {
      for (const pt of ring) {
        bounds.minX = Math.min(bounds.minX, pt[0]! - p);
        bounds.maxX = Math.max(bounds.maxX, pt[0]! + p);
        bounds.minZ = Math.min(bounds.minZ, pt[1]! - p);
        bounds.maxZ = Math.max(bounds.maxZ, pt[1]! + p);
      }
    }
    for (const c of circles) {
      bounds.minX = Math.min(bounds.minX, c.x - c.r);
      bounds.maxX = Math.max(bounds.maxX, c.x + c.r);
      bounds.minZ = Math.min(bounds.minZ, c.z - c.r);
      bounds.maxZ = Math.max(bounds.maxZ, c.z + c.r);
    }
    const size = (bounds.maxX - bounds.minX) * (bounds.maxZ - bounds.minZ);
    zones.push({ id: def.id, title: def.title, subtitle: def.subtitle, rings, circles, bounds, size });
  }
  return zones;
}

/** Is (x, z) in the zone, with `extra` metres of slack beyond its edge? */
export function zoneContains(zone: AreaZone, x: number, z: number, extra = 0): boolean {
  const b = zone.bounds;
  if (x < b.minX - extra || x > b.maxX + extra || z < b.minZ - extra || z > b.maxZ + extra) return false;
  for (const c of zone.circles) if (Math.hypot(x - c.x, z - c.z) <= c.r + extra) return true;
  for (const { ring, pad } of zone.rings) {
    if (inside(ring, x, z)) return true;
    if (pad + extra > 0 && edgeDistance(ring, x, z) <= pad + extra) return true;
  }
  return false;
}

export interface AreaEnterEvent {
  zone: AreaZone;
}

/**
 * Follows the player through the zones. `update` returns a zone when the
 * player has just walked into it (and it was not announced moments ago).
 */
export class AreaTracker {
  readonly zones: AreaZone[];
  private current: AreaZone | null = null;
  private readonly lastAnnounced = new Map<string, number>();
  private clock = 0;

  constructor(data: Pick<WorldData, 'buildings' | 'areas'>, defs?: readonly CampusAreaDef[]) {
    // Smallest first so a building beats a residence circle round it.
    this.zones = buildAreaZones(data, defs).sort((a, b) => a.size - b.size);
  }

  getCurrent(): AreaZone | null {
    return this.current;
  }

  /** Place the player without announcing (spawn, teleport). */
  reset(x: number, z: number): void {
    this.current = this.zoneAt(x, z);
    if (this.current) this.lastAnnounced.set(this.current.id, this.clock);
  }

  private zoneAt(x: number, z: number): AreaZone | null {
    return this.zones.find((zone) => zoneContains(zone, x, z)) ?? null;
  }

  update(x: number, z: number, deltaSeconds: number): AreaZone | null {
    this.clock += deltaSeconds;
    const entered = this.zoneAt(x, z);
    if (this.current) {
      // Stay until clearly out, unless a smaller zone inside it is entered.
      const stillIn = zoneContains(this.current, x, z, AREA_EXIT_MARGIN);
      if (stillIn && (!entered || entered === this.current || entered.size >= this.current.size)) return null;
    }
    if (entered === this.current) return null;
    this.current = entered;
    if (!entered) return null;
    const last = this.lastAnnounced.get(entered.id);
    if (last !== undefined && this.clock - last < AREA_REANNOUNCE_S) return null;
    this.lastAnnounced.set(entered.id, this.clock);
    return entered;
  }
}
