import { campusDesign } from './CampusDesigns';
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
/** Unglazed openings (parking decks): soffit, dark deck and car roofs, no glass. */
export const FLAG_OPEN = 32;

/** Round heads at grade, tall gridded lab lights, paired vertical bays, rusticated base. */
export const FLAG_ARCH = 64;
export const FLAG_GRID = 128;
export const FLAG_SPANDREL = 256;
export const FLAG_RUSTICATED = 512;

export const FLAG_PIERS = 1024;
export const FLAG_INFILL = 2048;
export const FLAG_BLIND_ARCH = 4096;

export type FacadeArchetypeId =
  | 'auditorium'
  | 'west_hall'
  | 'east_hall'
  | 'pollock_hall'
  | 'pier_lab'
  | 'commons'
  | 'classical'
  | 'rec_hall'
  | 'field_house'
  | 'mcallister'
  | 'osmond'
  | 'davey'
  | 'old_botany'
  | 'georgian_brick'
  | 'limestone_hall'
  | 'midcentury_brick'
  | 'modern_ribbon'
  | 'modern_glass'
  | 'residential'
  | 'utility'
  | 'parking_deck'
  | 'greenhouse'
  | 'blank'
  | 'midcentury_plain'
  | 'buff_brick';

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
  /** Visible window rows can span several mapped building levels. */
  windowRows?: number;
  /** Glazed stair screen on the long elevations, or whole glass wall runs. */
  stairWidth?: number;
  glassEdges?: readonly number[];
  campusDesign?: boolean;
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
    // Concrete slab edges read grey against the brick, not painted white.
    trim: 0xaea89d,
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
  // Open precast parking structure: long unglazed bays between spandrel
  // panels at every level, slab edges showing, columns about 9 m apart.
  parking_deck: {
    id: 'parking_deck',
    label: 'Parking deck',
    kind: 'concrete',
    wall: 0xb9b4aa,
    trim: 0xc6c1b7,
    frame: 0x4a4d50,
    floorH: 3.1,
    groundH: 3.3,
    bay: 8.6,
    winW: 7.8,
    winH: 1.75,
    sill: 1.05,
    flags: FLAG_OPEN | FLAG_FLOOR_BANDS,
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
  // Mid-century brick with no exposed slab edges: tall windows in pairs of
  // bays, the common lab and classroom block of the 1950s-60s.
  midcentury_plain: {
    id: 'midcentury_plain',
    label: 'Mid-century brick, plain',
    kind: 'brick',
    wall: 0x7d4434,
    trim: 0x9d968b,
    frame: 0x5c5a56,
    floorH: 3.7,
    groundH: 4.2,
    bay: 2.9,
    winW: 1.05,
    winH: 2.0,
    sill: 0.85,
    flags: 0,
    roof: 'flat',
    roofRise: 0,
  },
  // Buff / tan brick with concrete bands (1960s science and engineering).
  buff_brick: {
    id: 'buff_brick',
    label: 'Buff brick',
    kind: 'brick',
    wall: 0xb39b78,
    trim: 0xa29d93,
    frame: 0x4f5357,
    floorH: 3.9,
    groundH: 4.3,
    bay: 3.4,
    winW: 2.4,
    winH: 1.5,
    sill: 0.95,
    flags: FLAG_FLOOR_BANDS,
    roof: 'flat',
    roofRise: 0,
  },
  auditorium: {
    id: 'auditorium', label: 'Schwab Auditorium', kind: 'limestone',
    wall: 0xc9bda1, trim: 0xe1d1b7, frame: 0x3a393a,
    floorH: 11, groundH: 11, bay: 4.8, winW: 3.15, winH: 8.8, sill: 0.35,
    flags: FLAG_STONE_BASE | FLAG_ARCH, roof: 'flat', roofRise: 0,
  },
  west_hall: {
    id: 'west_hall', label: 'Brick residence with divided sash', kind: 'brick',
    wall: 0x924638, trim: 0xd4c4ad, frame: 0xe0dbce,
    floorH: 3.18, groundH: 3.3, bay: 3.2, winW: 1.23, winH: 1.76, sill: 0.75,
    flags: FLAG_STONE_BASE | FLAG_LINTEL, roof: 'hipped', roofRise: 3.5,
  },
  east_hall: {
    id: 'east_hall', label: 'East residence', kind: 'brick',
    wall: 0xab5743, trim: 0xddceba, frame: 0xc6c5b7,
    floorH: 3.05, groundH: 3.6, bay: 3.32, winW: 1.82, winH: 1.47, sill: 0.87,
    flags: FLAG_PIERS | FLAG_FLOOR_BANDS | FLAG_STOREFRONT, roof: 'flat', roofRise: 0,
  },
  pollock_hall: {
    id: 'pollock_hall', label: 'Pollock residence', kind: 'brick',
    wall: 0xb26350, trim: 0xbeb6a8, frame: 0x58616b,
    floorH: 3.05, groundH: 3.52, bay: 3.7, winW: 1.52, winH: 1.6, sill: 0.88,
    flags: FLAG_INFILL | FLAG_FLOOR_BANDS, roof: 'flat', roofRise: 0,
  },
  pier_lab: {
    id: 'pier_lab', label: 'Classrooms with vertical piers', kind: 'brick',
    wall: 0x9d5143, trim: 0xd8d3c8, frame: 0x49474a,
    floorH: 3.55, groundH: 4, bay: 3.42, winW: 2.49, winH: 1.8, sill: 0.96,
    flags: FLAG_PIERS, roof: 'flat', roofRise: 0,
  },
  commons: {
    id: 'commons', label: 'Brick with glazed concourse', kind: 'brick',
    wall: 0x924736, trim: 0xbba88c, frame: 0x494441,
    floorH: 4, groundH: 4.45, bay: 3.8, winW: 2.4, winH: 2.17, sill: 0.87,
    flags: FLAG_STOREFRONT, roof: 'flat', roofRise: 0,
  },
  classical: {
    id: 'classical', label: 'Classical academic hall', kind: 'limestone',
    wall: 0xc9b595, trim: 0xdbc9a9, frame: 0x483f34,
    floorH: 4.2, groundH: 4.8, bay: 3.5, winW: 2.3, winH: 2.6, sill: 0.9,
    flags: FLAG_STONE_BASE | FLAG_PIERS, roof: 'flat', roofRise: 0,
  },
  rec_hall: {
    id: 'rec_hall', label: 'Rec Hall', kind: 'brick',
    wall: 0x9d5038, trim: 0xe9d8bc, frame: 0xdacbb2,
    floorH: 10.8, groundH: 5, bay: 5.8, winW: 2.42, winH: 7.65, sill: 1.2,
    flags: FLAG_BLIND_ARCH | FLAG_STONE_BASE, roof: 'flat', roofRise: 0,
  },
  field_house: {
    id: 'field_house', label: 'Long-span hall', kind: 'brick',
    wall: 0x9e5841, trim: 0xd4cabb, frame: 0x656870,
    floorH: 6, groundH: 6, bay: 6.3, winW: 3.8, winH: 1.55, sill: 3.3,
    flags: FLAG_PIERS, roof: 'flat', roofRise: 0,
  },
  // Pollock Road elevations. Dimensions are visual estimates in metres,
  // fitted to the mapped footprints and surveyed roof heights.
  mcallister: {
    id: 'mcallister', label: 'McAllister Building', kind: 'brick',
    wall: 0xc8a679, trim: 0xe7d1a9, frame: 0xf2e6cd,
    floorH: 3.8, groundH: 5.6, windowRows: 3, bay: 3.6, winW: 1.42, winH: 1.8, sill: 1.15,
    flags: FLAG_ARCH | FLAG_STONE_BASE, roof: 'hipped', roofRise: 3.8,
  },
  osmond: {
    id: 'osmond', label: 'Osmond Laboratory', kind: 'brick',
    wall: 0xb99f7d, trim: 0xd6c3a7, frame: 0x524f4b,
    floorH: 11.8, groundH: 6, windowRows: 2, bay: 4.4, winW: 2.15, winH: 9.2, sill: 0.95,
    flags: FLAG_GRID | FLAG_FLOOR_BANDS | FLAG_STONE_BASE, roof: 'flat', roofRise: 0,
  },
  davey: {
    id: 'davey', label: 'Davey Laboratory', kind: 'brick',
    wall: 0xad9270, trim: 0xbab1a1, frame: 0x454340,
    floorH: 4.5, groundH: 5.1, windowRows: 5, bay: 3.6, winW: 1.65, winH: 2.28, sill: 1,
    flags: FLAG_SPANDREL, roof: 'flat', roofRise: 0,
  },
  old_botany: {
    id: 'old_botany', label: 'Old Botany Building', kind: 'brick',
    wall: 0x8b4936, trim: 0xb19e84, frame: 0x54453c,
    floorH: 3.45, groundH: 3.75, windowRows: 2, bay: 3.2, winW: 1.5, winH: 1.88, sill: 0.94,
    flags: FLAG_ARCH | FLAG_RUSTICATED, roof: 'hipped', roofRise: 3,
  },
};

const POLLOCK_FACADES: Record<string, FacadeArchetypeId> = {
  w37094461: 'mcallister',
  w431740625: 'osmond',
  w431740622: 'davey',
  w431943795: 'old_botany',
};

/** Named buildings whose look is known (most are matched by name pattern). */
const NAME_RULES: Array<[RegExp, FacadeArchetypeId]> = [
  [/Westgate|Millennium Science|Business Building|Lewis Katz|Huck Life|Life Sciences|Chemistry Building|Health and Human Development|Biobehavioral|Palmer Museum|Pegula|Information Sciences/i, 'modern_glass'],
  [/Hammond|Leonhard|Reber|Research Building|Laboratory|Lab\b/i, 'modern_ribbon'],
  [/Carnegie|Old Botany|Old Chemistry|Engineering Units|Irvin|Watts|Jordan Hall|Thompson Hall|Hamilton Hall|McKee/i, 'limestone_hall'],
  // The alumni centre is the stone former University House.
  [/Hintz Family Alumni Center/i, 'limestone_hall'],
  [/Greenhouse|Conservatory/i, 'greenhouse'],
  [/Parking Deck|Parking Garage|Garage$|\bDeck$/i, 'parking_deck'],
  [/Parking|Steam|Power Plant|Substation|Pump|Storage|Maintenance|Physical Plant/i, 'utility'],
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
  design = campusDesign(parent ?? building),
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
  const surveyed = POLLOCK_FACADES[parent?.id ?? building.id];
  if (surveyed) return surveyed;
  if (design) return design.id;
  if (type === 'greenhouse') return 'greenhouse';
  if (name) {
    for (const [re, id] of NAME_RULES) if (re.test(name)) return id;
  }
  if (type === 'parking' || type === 'parking_garage' || building.tags.parking === 'multi-storey') return 'parking_deck';
  if (['garage', 'shed', 'service', 'industrial', 'warehouse', 'storage_tank'].includes(type)) {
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
    if (!tall) return 'georgian_brick';
    return h % 3 === 0 ? 'midcentury_plain' : 'midcentury_brick';
  }
  if (material === 'brick') return tall ? 'midcentury_brick' : 'georgian_brick';

  // Unknown academic buildings: Penn State is mostly red brick, with a share of
  // mid-century blocks and some concrete labs; taller ones skew modern.
  const r = (h % 100) / 100;
  if (tall) {
    if (r < 0.22) return 'midcentury_brick';
    if (r < 0.42) return 'midcentury_plain';
    if (r < 0.55) return 'buff_brick';
    if (r < 0.75) return 'modern_ribbon';
    if (r < 0.88) return 'georgian_brick';
    return 'modern_glass';
  }
  if (r < 0.6) return 'georgian_brick';
  if (r < 0.68) return 'midcentury_brick';
  if (r < 0.75) return 'midcentury_plain';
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

/**
 * Per-building variant of an archetype: the shared shader reads bay rhythm,
 * window size and storey height per vertex, so neighbours of one archetype
 * need not share one window grid. Each building keeps its own stable choice
 * of window proportion (tall pairs, square, or wide) and bay spacing.
 */
export function facadeVariantFor(
  building: WorldBuilding,
  parent?: WorldBuilding | null,
): FacadeArchetype {
  const design = campusDesign(parent ?? building);
  const base = FACADE_ARCHETYPES[facadeArchetypeIdFor(building, parent, design)];
  if (design && design.id === base.id) return { ...base, ...design, campusDesign: true };
  if (base.windowRows || base.floorH <= 0 || base.id === 'greenhouse' || base.id === 'residential' || base.id === 'modern_glass' || base.id === 'parking_deck') return base;
  const h = hashId((parent?.id ?? building.id) + ':v');
  const pick = (h % 1000) / 1000;
  const bayScale = 0.85 + ((h >>> 10) % 100) / 100 * 0.35;
  const floorScale = 0.95 + ((h >>> 17) % 100) / 100 * 0.1;
  const out: FacadeArchetype = { ...base, bay: base.bay * bayScale, floorH: base.floorH * floorScale };
  if (base.id === 'modern_ribbon') return out;
  // Window shape: a third tall and narrow, a third wide, the rest as drawn.
  if (pick < 0.33) {
    out.winW = Math.min(base.winW, base.bay * bayScale * 0.42);
    out.winH = Math.min(base.floorH * floorScale - base.sill - 0.5, base.winH * 1.3);
  } else if (pick < 0.66) {
    out.winW = Math.min(base.bay * bayScale * 0.8, base.winW * 1.45);
    out.winH = base.winH * 0.85;
  }
  return out;
}

/** Brick tones seen across campus: red, red-brown, dark brown, orange-red. */
const BRICK_TONES = [0x9a4b37, 0x7a3e30, 0x5e3328, 0xad6040, 0x83504a];

/** Wall colour for an ordinary building: brick picks one of the campus tones. */
export function ordinaryWallTone(arch: FacadeArchetype, id: string): number {
  if (arch.campusDesign || arch.windowRows || arch.kind !== 'brick' || arch.id === 'buff_brick') return arch.wall;
  return BRICK_TONES[hashId(id + ':tone') % BRICK_TONES.length]!;
}
