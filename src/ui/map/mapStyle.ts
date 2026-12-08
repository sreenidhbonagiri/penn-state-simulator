/**
 * Flat cartographic style for the minimap and the campus map: warm paper
 * tones, green lawns, cream walks, grey roads, tan buildings, Penn State navy
 * for places of interest. Original palette; nothing here is photographic.
 */

export const MAP_COLORS = {
  lawn: '#c3da9b',
  wood: '#a8c886',
  bed: '#b5d08c',
  field: '#a6d184',
  turf: '#93c678',
  track: '#dba395',
  courtGreen: '#93c59b',
  courtBlue: '#93b6d6',
  bare: '#e0d6bf',
  parking: '#d6cfc3',
  road: '#bdb5aa',
  walk: '#f6f0e3',
  water: '#a7cbe2',
  building: '#e7bd77',
  buildingEdge: '#c49650',
  buildingText: '#6a4818',
  areaText: '#4d6a30',
  poi: '#1e407c',
  poiText: '#16305f',
  halo: 'rgba(255, 252, 244, 0.92)',
  player: '#1e407c',
} as const;

export type MapLayerId =
  | 'wood'
  | 'bed'
  | 'field'
  | 'turf'
  | 'track'
  | 'courtGreen'
  | 'courtBlue'
  | 'bare'
  | 'parking'
  | 'road'
  | 'walk'
  | 'water';

/** Draw order, bottom to top (lawn is the background). */
export const MAP_LAYER_ORDER: readonly MapLayerId[] = [
  'wood',
  'bed',
  'field',
  'turf',
  'bare',
  'track',
  'courtGreen',
  'courtBlue',
  'parking',
  'road',
  'walk',
  'water',
];

/** OPP surface class → map layer (null: not drawn; curbs and paint are too fine). */
export function mapLayerForClass(c: string): MapLayerId | null {
  switch (c) {
    case 'wood':
      return 'wood';
    case 'bed':
      return 'bed';
    case 'sports_grass':
      return 'field';
    case 'synthetic_turf':
      return 'turf';
    case 'track_red':
    case 'track_black':
    case 'rubber':
      return 'track';
    case 'court_green':
      return 'courtGreen';
    case 'court_blue':
      return 'courtBlue';
    case 'dirt':
    case 'sand':
    case 'gravel':
      return 'bare';
    case 'parking':
    case 'parking_concrete':
      return 'parking';
    case 'road':
    case 'road_concrete':
    case 'asphalt':
    case 'court_asphalt':
      return 'road';
    case 'concrete':
    case 'pavers':
    case 'brick':
    case 'steps':
      return 'walk';
    case 'water':
    case 'pool':
      return 'water';
    default:
      return null;
  }
}

/** Short names for buildings players know by a nickname. */
const SHORT_NAMES: Readonly<Record<string, string>> = {
  'Hetzel Union Building': 'HUB',
  'Pattee Library': 'Pattee',
  'Paterno Library': 'Paterno',
  'Westgate Building': 'Westgate',
  'Milton S Eisenhower Auditorium': 'Eisenhower',
  'Erickson Food Science Building': 'Food Science',
  'Engineering Collaborative Research and Education Building': 'ECoRE',
  'Eric J. Barron Innovation Hub': 'Innovation Hub',
  'Millennium Science Complex': 'Millennium',
  'Bryce Jordan Center': 'Bryce Jordan Center',
  'Joab L Thomas Building': 'Thomas',
  'Huck Life Sciences Building': 'Huck Life Sciences',
  'Agricultural Administration Building': 'Ag Admin',
  'Sackett & Hammond Chiller Building': 'Chiller Plant',
};

/** Label for a building on the map: a known short name or the name without generic suffixes. */
export function shortBuildingLabel(name: string | null | undefined): string | null {
  if (!name) return null;
  const known = SHORT_NAMES[name];
  if (known) return known;
  return name
    .replace(/\s+Building$/i, '')
    .replace(/\s+Laboratory$/i, ' Lab')
    .replace(/\s+Laboratories$/i, ' Labs')
    .trim();
}
