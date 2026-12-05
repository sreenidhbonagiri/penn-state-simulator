import type { WorldBuilding, WorldData } from './WorldData';

/**
 * Real storey heights by building type. The data pipeline baked every
 * building at a flat 3.4 m per level and a 14 m guess for untagged university
 * buildings, which put the campus 20-30% short next to a 1.72 m player:
 * Penn State's academic halls run ~4.1 m floor to floor with a taller ground
 * floor, and residence halls ~3.3 m. Explicit `height` tags are kept as is.
 */
const BAKED_METERS_PER_LEVEL = 3.4;

const RESIDENTIAL = new Set(['residential', 'dormitory', 'apartments', 'house', 'hotel', 'detached', 'terrace']);
const LIGHT = new Set(['roof', 'shed', 'hut', 'gazebo', 'carport', 'garage', 'garages', 'kiosk', 'greenhouse']);
const PARKING = new Set(['parking', 'parking_garage']);

/** Floor-to-floor height (m) and extra ground-floor height for a type. */
export function storeyFor(type: string | null | undefined): { level: number; ground: number } {
  const t = (type ?? 'yes').split(';')[0]!;
  if (RESIDENTIAL.has(t)) return { level: 3.3, ground: 0.4 };
  if (PARKING.has(t)) return { level: 3.2, ground: 0 };
  if (LIGHT.has(t)) return { level: 3.4, ground: 0 };
  if (t === 'industrial' || t === 'warehouse') return { level: 4.5, ground: 0.5 };
  return { level: 4.1, ground: 0.8 };
}

/** Height used when OSM gives neither height nor levels. */
const DEFAULT_BY_TYPE: Record<string, number> = {
  university: 17.5,
  college: 17.5,
  school: 13,
  yes: 12.5,
  dormitory: 14,
  residential: 11,
  commercial: 12,
  industrial: 11,
  house: 7.5,
};

export function realisticHeight(b: WorldBuilding): { height: number; minHeight: number } {
  if (b.heightSource === 'explicit') return { height: b.height, minHeight: b.minHeight };
  const s = storeyFor(b.building ?? b.tags?.building ?? b.tags?.['building:part']);
  // Parts stacked by building:min_level move up with the taller storeys.
  const minHeight = b.minHeight > 0 ? (b.minHeight / BAKED_METERS_PER_LEVEL) * s.level + s.ground : 0;
  if (b.heightSource === 'levels' && b.levels && b.levels > 0) {
    return { height: b.levels * s.level + s.ground, minHeight };
  }
  const t = (b.building ?? 'yes').split(';')[0]!;
  const def = DEFAULT_BY_TYPE[t];
  return { height: def ?? b.height, minHeight };
}

/** Apply realistic heights to every building in place. Returns how many changed. */
export function applyRealisticHeights(data: WorldData): number {
  let changed = 0;
  for (const b of data.buildings) {
    const r = realisticHeight(b);
    if (r.height !== b.height || r.minHeight !== b.minHeight) {
      b.height = r.height;
      b.minHeight = Math.min(r.minHeight, r.height - 0.5);
      changed += 1;
    }
  }
  return changed;
}
