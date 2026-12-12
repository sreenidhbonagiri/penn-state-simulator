/** Baked campus dataset consumed by CampusWorld (Phase 3). */

export const WORLD_DATA_SCHEMA_VERSION = 1;

export type HeightSource = 'explicit' | 'levels' | 'building_type' | 'lidar';
export type WidthSource = 'tag' | 'highway_default' | 'default';

export interface Vec2Tuple {
  0: number;
  1: number;
}

/** Closed ring of [x, z] points in local meters. */
export type Ring2D = number[][];

export interface RingPolygon {
  outer: Ring2D;
  /** Courtyard / inner rings; each entry is a Ring2D. */
  holes: Ring2D[];
}

export interface WorldBuilding {
  id: string;
  osmType: 'way' | 'relation';
  osmId: number;
  name: string | null;
  building: string | null | undefined;
  height: number;
  minHeight: number;
  heightSource: HeightSource;
  levels: number | null;
  rawHeight: string | null;
  rawLevels: string | null;
  tags: Record<string, string>;
  isPart: boolean;
  parentId: string | null;
  hasParts: boolean;
  suppressExtrusion: boolean;
  footprint: RingPolygon;
}

export interface WorldPathLike {
  id: string;
  osmType: 'way';
  osmId: number;
  kind: string;
  highway: string;
  name?: string | null;
  width: number;
  widthSource: string;
  surface?: string | null;
  tags: Record<string, string>;
  centerline: number[][];
  polygon: RingPolygon;
}

export interface WorldArea {
  id: string;
  osmType: 'way';
  osmId: number;
  kind: string;
  name?: string | null;
  tags: Record<string, string>;
  polygon: RingPolygon;
}

export interface WorldTree {
  id: string;
  osmType: 'node';
  osmId: number;
  x: number;
  z: number;
  height: number;
  heightSource: 'explicit' | 'default' | 'lidar';
  tags: Record<string, string>;
  /** Measured crown radius (m), from the campus LiDAR. */
  crown?: number;
}

export interface WorldLandmark {
  id: string;
  name: string;
  x: number;
  z: number;
}

export type PitchedRoof = [
  finish: 'dormers' | 'slate' | 'copper' | 'shingle' | 'metal' | 'glass',
  rise: number, xyz: number[], indices: number[],
];

export interface WorldData {
  pitchedRoofs?: Record<string, PitchedRoof>;
  version: number;
  generatedAt: string;
  region: {
    id: string;
    label: string;
    bbox: {
      south: number;
      west: number;
      north: number;
      east: number;
    };
  };
  origin: {
    name: string;
    lat: number;
    lon: number;
  };
  projection: {
    epsg: number;
    name: string;
    originEasting: number;
    originNorthing: number;
  };
  coordinateConvention: {
    unit: string;
    x: string;
    y: string;
    negZ: string;
    description: string;
  };
  attribution: {
    text: string;
    license: string;
    url: string;
    notice: string;
  };
  source: {
    provider: string;
    method?: string;
    retrievedAt?: string;
    cacheFile?: string;
  };
  spawn: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    lat: number;
    lon: number;
  };
  stats: {
    buildings: number;
    buildingParts: number;
    suppressedOutlines?: number;
    roads: number;
    paths: number;
    areas: number;
    trees: number;
    landmarks: number;
    heightSources: {
      explicit: number;
      levels: number;
      building_type: number;
    };
  };
  buildings: WorldBuilding[];
  roads: WorldPathLike[];
  paths: WorldPathLike[];
  areas: WorldArea[];
  trees: WorldTree[];
  landmarks: WorldLandmark[];
  /**
   * Small lawn pockets enclosed by pavement that the source outlines leave
   * open (tools/geo/audit_routes.py --write-fills). Each is paved like the
   * walk or road it borders.
   */
  pavementFills?: PavementFill[];
  /**
   * Penn State OPP planimetric ground (gis-surfaces.json, tools/geo
   * merge_psu_gis.py): classified polygons, painted lines and site walls,
   * plus the OSM road/path ids whose ribbons the official pavement replaces.
   */
  gisSurfaces?: GisSurfaces;
  /** OSM-located props (bollards, bike parking) from osm-props.json. */
  props?: LocatedProp[];
  /** Measured heights from the Penn State campus LiDAR (lidar-heights.json). */
  lidar?: LidarHeights;
  /** OPP rooftop equipment by building id: [height, base, ring] (roof-details.json). */
  roofDetails?: Record<string, Array<[number, number, number[][]]>>;
}

/**
 * Heights measured from the Penn State OPP 2022 campus LiDAR
 * (tools/geo/lidar_derive.py). Applied by applyLidarHeights.
 */
export interface LidarHeights {
  /** Local bounds the survey covers. */
  coverage: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Building id -> roof height (m) above the footprint base. */
  buildings: Record<string, number>;
  /** OSM tree id -> [height, crown radius] (m). */
  trees: Record<string, [number, number]>;
  /** Unmapped crowns: [x, z, height, crown radius]. */
  treetops: Array<[number, number, number, number]>;
}

export interface GisSurfacePolygon {
  /** Surface class (see CLASS_ORDER in merge_psu_gis.py). */
  c: string;
  o: number[][];
  h: number[][][];
  /** Surveyed paver finish, independent of the surface lift and walkability. */
  m?: string;
  /** Derivation, where not an OPP polygon ('stripes': a lot rebuilt from stall stripes). */
  s?: string;
}

export interface GisSurfaces {
  classOrder: string[];
  polygons: GisSurfacePolygon[];
  lines: Array<{ c: string; w: number; p: number[][] }>;
  walls: Array<{ o: number[][] }>;
  suppress: { roads: string[]; paths: string[] };
  /** Official buildings with no OSM counterpart, appended by the loader. */
  buildings?: WorldBuilding[];
  /** Located props (blue-light emergency phones). */
  points?: LocatedProp[];
  /** Outdoor recreation details placed from the OPP court and field lines. */
  facilities?: RecreationFacilities;
}

export type RecreationEquipmentKind =
  | 'tennis_net'
  | 'hoop'
  | 'uprights'
  | 'soccer_goal'
  | 'lacrosse_goal'
  | 'hockey_goal'
  | 'volley_net';

/** One net, goal or hoop: position, and yaw whose local +Z is the facing. */
export interface RecreationEquipment {
  k: RecreationEquipmentKind;
  x: number;
  z: number;
  yaw: number;
  /** Net width between posts (nets only). */
  w?: number;
}

export interface RecreationFacilities {
  equipment: RecreationEquipment[];
  /** Fence runs (open polylines) and their height. */
  fences: Array<{ p: number[][]; h: number }>;
  /** Grandstands: rectangle, unit front direction (toward the pitch), top height. */
  stands: Array<{ o: number[][]; f: [number, number]; h: number }>;
}

/** A street prop at a surveyed position (local metres). */
export interface LocatedProp {
  k: 'phone' | 'bollard' | 'rack';
  x: number;
  z: number;
  name?: string;
}

export interface PavementFill {
  id: string;
  /** Path or road id whose surface the fill takes. */
  neighbour: string;
  outer: number[][];
}
