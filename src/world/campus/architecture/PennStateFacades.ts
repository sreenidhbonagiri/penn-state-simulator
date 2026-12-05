import type { WorldBuilding } from '../../../data/WorldData';
import type { FacadeKind } from '../../facadeDetail';
import type { RoofStyleId } from './BuildingStyle';

/**
 * Penn State façade archetypes for ordinary (non-landmark) buildings.
 *
 * Every ordinary building is drawn by one shared façade shader; this table is
 * the per-archetype input it reads from vertex attributes: wall, trim and
 * frame colours, floor height, window bay rhythm and size, and a few flags
 * for the ground floor and trim treatment. Colours follow DESIGN.md's palette.
 */

/** Stone (or concrete) lintel above and sill below each punched window. */
export const FLAG_LINTEL = 1;
/** Ground floor is a glazed storefront (taller, glass to near the ground). */
export const FLAG_STOREFRONT = 2;
/** Floor-line slab band at every floor (mid-century and modern frames). */
export const FLAG_FLOOR_BANDS = 4;
/** Base course and frieze in the trim colour (stone base, eave band). */
export const FLAG_STONE_BASE = 8;
/** Light, thin frames and bright glass (greenhouses). */
export const FLAG_GREENHOUSE = 16;

export type FacadeArchetypeId =
  | 'georgian_brick'
  | 'limestone_hall'
  | 'midcentury_brick'
  | 'modern_ribbon'
  | 'modern_glass'
  | 'residential'
  | 'utility'
  | 'greenhouse'
  | 'blank';

export interface FacadeArchetype {
  id: FacadeArchetypeId;
  label: string;
  /** Detail pattern from facadeDetail (brick courses, ashlar, panels). */
  kind: FacadeKind;
  wall: number;
  trim: number;
  frame: number;
  /** Typical storey height in metres; 0 = no windows. */
  floorH: number;
  /** Ground storey height (taller for storefronts and old academic halls). */
  groundH: number;
  /** Window bay spacing along the wall. */
  bay: number;
  winW: number;
  winH: number;
  /** Sill height above each floor line. */
  sill: number;
  flags: number;
  /** Preferred roof when OSM has no roof:shape and the footprint is simple. */
  roof: RoofStyleId;
  roofRise: number;
}

export const FACADE_ARCHETYPES: Record<FacadeArchetypeId, FacadeArchetype> = {
  // Klauder-era Colonial Revival halls: red brick, limestone lintels, sills and
  // base course, tall multi-pane sash windows, slate roofs.
  georgian_brick: {
    id: 'georgian_brick',
    label: 'Georgian red brick',
    kind: 'brick',
    wall: 0x9a4b37,
    trim: 0xe6dccb,
    frame: 0xf1ece2,
    floorH: 3.9,
    groundH: 4.2,
    bay: 3.0,
    winW: 1.1,
    winH: 2.0,
    sill: 0.95,
    flags: FLAG_LINTEL | FLAG_STONE_BASE,
    roof: 'hipped',
    roofRise: 3.2,
  },
  // Native limestone halls (Old Main's neighbours, Carnegie, the oldest dorms).
  limestone_hall: {
    id: 'limestone_hall',
    label: 'Limestone hall',
    kind: 'limestone',
    wall: 0xcdbf9f,
    trim: 0xe0d6bc,
    frame: 0xefe9dd,
    floorH: 4.0,
    groundH: 4.3,
    bay: 3.1,
    winW: 1.15,
    winH: 2.05,
    sill: 1.0,
    flags: FLAG_STONE_BASE,
    roof: 'hipped',
    roofRise: 3.0,
  },
  // 1950s-70s residence and teaching blocks: darker brick, concrete floor
  // slabs, wide paired windows (East Halls, Pollock, many labs).
  midcentury_brick: {
    id: 'midcentury_brick',
    label: 'Mid-century brick',
    kind: 'brick',
    wall: 0x8a5040,
    trim: 0xc9c3b6,
    frame: 0xb8b2a8,
    floorH: 3.0,
    groundH: 3.4,
    bay: 2.5,
    winW: 1.45,
    winH: 1.45,
    sill: 0.85,
    flags: FLAG_FLOOR_BANDS,
    roof: 'flat',
    roofRise: 0,
  },
  // Precast concrete labs with continuous ribbon windows.
  modern_ribbon: {
    id: 'modern_ribbon',
    label: 'Concrete ribbon windows',
    kind: 'concrete',
    wall: 0xb9b4aa,
    trim: 0xcdc8be,
    frame: 0x5a5f63,
    floorH: 4.0,
    groundH: 4.4,
    bay: 1.6,
    winW: 1.48,
    winH: 1.7,
    sill: 1.0,
    flags: FLAG_FLOOR_BANDS,
    roof: 'flat',
    roofRise: 0,
  },
  // Newer glass buildings (Westgate, Business, Millennium Science): curtain
  // wall with narrow mullions and a spandrel at each slab.
  modern_glass: {
    id: 'modern_glass',
    label: 'Glass curtain wall',
    kind: 'smooth',
    wall: 0x9fa4a6,
    trim: 0xb9b4aa,
    frame: 0x4a4f54,
    floorH: 4.2,
    groundH: 4.8,
    bay: 1.5,
    winW: 1.42,
    winH: 3.25,
    sill: 0.55,
    flags: FLAG_STOREFRONT,
    roof: 'flat',
    roofRise: 0,
  },
  residential: {
    id: 'residential',
    label: 'Residential',
    kind: 'smooth',
    wall: 0xd9d0bd,
    trim: 0xf2ede3,
    frame: 0xf4f0e8,
    floorH: 2.9,
    groundH: 3.0,
    bay: 2.8,
    winW: 0.95,
    winH: 1.35,
    sill: 0.9,
    flags: 0,
    roof: 'gabled',
    roofRise: 2.4,
  },
  utility: {
    id: 'utility',
    label: 'Utility and service',
    kind: 'concrete',
    wall: 0xa6a198,
    trim: 0xbab5ab,
    frame: 0x6a6e70,
    floorH: 4.6,
    groundH: 4.6,
    bay: 6.0,
    winW: 1.4,
    winH: 1.1,
    sill: 2.2,
    flags: 0,
    roof: 'flat',
    roofRise: 0,
  },
  greenhouse: {
    id: 'greenhouse',
    label: 'Greenhouse',
    kind: 'smooth',
    wall: 0xe4e8e4,
    trim: 0xe9ece8,
    frame: 0xf2f4f2,
    floorH: 3.2,
    groundH: 3.2,
    bay: 1.2,
    winW: 1.12,
    winH: 2.7,
    sill: 0.35,
    flags: FLAG_GREENHOUSE,
    roof: 'gabled',
    roofRise: 1.6,
  },
  // Canopies, chimneys, steps: walls only.
  blank: {
    id: 'blank',
    label: 'Plain',
    kind: 'concrete',
    wall: 0xaca79e,
    trim: 0xbab5ab,
    frame: 0x777777,
    floorH: 0,
    groundH: 0,
    bay: 1,
    winW: 0,
    winH: 0,
    sill: 0,
    flags: 0,
    roof: 'flat',
    roofRise: 0,
  },
};

/** Named buildings whose look is known (most are matched by name pattern). */
const NAME_RULES: Array<[RegExp, FacadeArchetypeId]> = [
  [/Westgate|Millennium Science|Business Building|Lewis Katz|Huck Life|Life Sciences|Chemistry Building|Health and Human Development|Biobehavioral|Palmer Museum|Pegula|Information Sciences/i, 'modern_glass'],
  [/Hammond|Leonhard|Reber|Research Building|Laboratory|Lab\b/i, 'modern_ribbon'],
  [/Carnegie|Old Botany|Old Chemistry|Engineering Units|Irvin|Watts|Jordan Hall|Thompson Hall|Hamilton Hall|McKee/i, 'limestone_hall'],
  [/Greenhouse|Conservatory/i, 'greenhouse'],
  [/Parking|Garage|Deck|Steam|Power Plant|Substation|Pump|Storage|Maintenance|Physical Plant/i, 'utility'],
];

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Stable 0..1 seed per building (window blinds, lit rooms, tone). */
export function buildingSeed(id: string): number {
  return (hashId(id) % 10007) / 10007;
}

/**
 * `parent` is the outline a building:part belongs to: parts usually carry no
 * name or material of their own, so they follow their building.
 */
export function facadeArchetypeIdFor(
  building: WorldBuilding,
  parent?: WorldBuilding | null,
): FacadeArchetypeId {
  const type = (building.building || '').toLowerCase();
  const material = (
    building.tags['building:material'] ||
    building.tags.material ||
    parent?.tags['building:material'] ||
    ''
  ).toLowerCase();
  const name = building.name ?? parent?.name ?? '';

  if (['roof', 'chimney', 'steps', 'gazebo', 'hut', 'carport', 'bridge', 'canopy'].includes(type)) {
    return 'blank';
  }
  if (type === 'greenhouse') return 'greenhouse';
  if (name) {
    for (const [re, id] of NAME_RULES) if (re.test(name)) return id;
  }
  if (['garage', 'shed', 'service', 'industrial', 'warehouse', 'parking', 'storage_tank'].includes(type)) {
    return 'utility';
  }
  if (type === 'house' || type === 'detached' || material === 'wood' || material === 'vinyl_siding') {
    return 'residential';
  }
  if (material === 'glass') return 'modern_glass';
  if (material === 'concrete') return 'modern_ribbon';
  if (material === 'stone') return 'limestone_hall';

  const h = hashId(parent?.id ?? building.id);
  const tall = building.height >= 20;
  if (type === 'dormitory' || type === 'apartments') {
    // Taller residence halls are the 1960s blocks; low ones are Georgian.
    return tall ? 'midcentury_brick' : 'georgian_brick';
  }
  if (material === 'brick') return tall ? 'midcentury_brick' : 'georgian_brick';

  // Unknown academic buildings: Penn State is mostly red brick, with a share of
  // mid-century blocks and some concrete labs; taller ones skew modern.
  const r = (h % 100) / 100;
  if (tall) {
    if (r < 0.45) return 'midcentury_brick';
    if (r < 0.75) return 'modern_ribbon';
    if (r < 0.88) return 'georgian_brick';
    return 'modern_glass';
  }
  if (r < 0.6) return 'georgian_brick';
  if (r < 0.75) return 'midcentury_brick';
  if (r < 0.87) return 'modern_ribbon';
  if (r < 0.94) return 'limestone_hall';
  return 'modern_glass';
}

export function facadeArchetypeFor(
  building: WorldBuilding,
  parent?: WorldBuilding | null,
): FacadeArchetype {
  return FACADE_ARCHETYPES[facadeArchetypeIdFor(building, parent)];
}
