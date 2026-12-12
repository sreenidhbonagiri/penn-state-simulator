import { applyBuildingCorrections, clearConstructionSites, removeDemolished } from './campusCorrections';
import type { GisSurfaces, LocatedProp, RecreationEquipment, RecreationEquipmentKind, RecreationFacilities } from './WorldData';
import { applyRealisticHeights } from './buildingHeights';
import { parseLidarHeights } from './lidarHeights';
import { restoreCoveredRoads } from './coveredRoads';
import {
  WORLD_DATA_SCHEMA_VERSION,
  type PavementFill,
  type RingPolygon,
  type WorldData,
} from './WorldData';

export class WorldDataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorldDataValidationError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertRingPolygon(value: unknown, label: string): asserts value is RingPolygon {
  if (!isObject(value) || !Array.isArray(value.outer) || !Array.isArray(value.holes)) {
    throw new WorldDataValidationError(`${label} must include outer[] and holes[]`);
  }
  if (value.outer.length < 3) {
    throw new WorldDataValidationError(`${label}.outer needs at least 3 points`);
  }
}

/**
 * Lightweight runtime validation for baked world.json.
 * Does not fetch or render; Phase 3 will load this into the scene.
 */
export function validateWorldData(input: unknown): WorldData {
  if (!isObject(input)) {
    throw new WorldDataValidationError('World data must be an object');
  }
  if (input.version !== WORLD_DATA_SCHEMA_VERSION) {
    throw new WorldDataValidationError(
      `Unsupported world schema version ${String(input.version)}; expected ${WORLD_DATA_SCHEMA_VERSION}`,
    );
  }
  for (const key of [
    'region',
    'origin',
    'projection',
    'coordinateConvention',
    'attribution',
    'source',
    'spawn',
    'stats',
    'buildings',
    'roads',
    'paths',
    'areas',
    'trees',
    'landmarks',
  ] as const) {
    if (!(key in input)) {
      throw new WorldDataValidationError(`Missing required field: ${key}`);
    }
  }
  if (!Array.isArray(input.buildings)) {
    throw new WorldDataValidationError('buildings must be an array');
  }
  for (const [index, building] of input.buildings.entries()) {
    if (!isObject(building)) {
      throw new WorldDataValidationError(`buildings[${index}] must be an object`);
    }
    assertRingPolygon(building.footprint, `buildings[${index}].footprint`);
    if (typeof building.height !== 'number' || !(building.height > 0)) {
      throw new WorldDataValidationError(`buildings[${index}].height must be > 0`);
    }
    if (
      building.heightSource !== 'explicit' &&
      building.heightSource !== 'levels' &&
      building.heightSource !== 'building_type'
    ) {
      throw new WorldDataValidationError(
        `buildings[${index}].heightSource is invalid: ${String(building.heightSource)}`,
      );
    }
  }
  if (!isObject(input.spawn)) {
    throw new WorldDataValidationError('spawn must be an object');
  }
  for (const axis of ['x', 'y', 'z', 'yaw'] as const) {
    if (typeof input.spawn[axis] !== 'number') {
      throw new WorldDataValidationError(`spawn.${axis} must be a number`);
    }
  }
  if (!isObject(input.attribution) || typeof input.attribution.text !== 'string') {
    throw new WorldDataValidationError('attribution.text is required');
  }
  return input as unknown as WorldData;
}

export async function loadWorldData(url = '/data/world.json'): Promise<WorldData> {
  const search = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  // `?lidar=0` keeps the estimated heights; `?roofgear=0` leaves flat roofs
  // bare (both for side-by-side checks).
  const lidarOff = search?.get('lidar') === '0';
  const roofOff = search?.get('roofgear') === '0';
  // Ask for every file at once (they used to download one after another);
  // they are still applied in the same order below. A failed optional
  // fetch resolves to null, so it never rejects unobserved.
  const sibling = (name: string): Promise<Response | null> =>
    fetch(url.replace(/world\.json$/, name)).catch(() => null);
  const gisReq = sibling('gis-surfaces.json');
  const propsReq = sibling('osm-props.json');
  const lidarReq = lidarOff ? null : sibling('lidar-heights.json');
  const roofReq = roofOff ? null : sibling('roof-details.json');
  const fillsReq = sibling('pavement-fills.json');
  const response = await fetch(url);
  if (!response.ok) {
    throw new WorldDataValidationError(
      `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
    );
  }
  const json: unknown = await response.json();
  const data = validateWorldData(json);
  // Penn State OPP layer (optional, separate file): ground surfaces and the
  // official buildings OSM lacks. Fetched first so those buildings get the
  // same height and demolition passes as the rest.
  let gisJson: unknown = null;
  try {
    const gis = await gisReq;
    if (gis?.ok) gisJson = await gis.json();
  } catch {
    // Without it the OSM ribbons draw the ground as before.
  }
  if (gisJson) attachGisSurfaces(data, gisJson);
  // `?facilities=0` leaves out the recreation details, the outdoor pool and
  // the lots rebuilt from stall stripes (for side-by-side checks).
  if (data.gisSurfaces && search?.get('facilities') === '0') {
    delete data.gisSurfaces.facilities;
    data.gisSurfaces.polygons = data.gisSurfaces.polygons.filter((p) => p.c !== 'pool' && p.s !== 'stripes');
  }
  try {
    const props = await propsReq;
    if (props?.ok) attachProps(data, await props.json());
  } catch {
    // Optional: located bollards and bike racks.
  }
  try {
    const lidar = await lidarReq;
    const parsed = lidar?.ok ? parseLidarHeights(await lidar.json()) : null;
    if (parsed) data.lidar = parsed;
  } catch {
    // Optional: measured heights (applied when the campus is built).
  }
  try {
    const roof = await roofReq;
    const parsed = roof?.ok ? ((await roof.json()) as { buildings?: WorldData['roofDetails']; pitches?: WorldData['pitchedRoofs'] }) : null;
    if (parsed?.pitches && typeof parsed.pitches === 'object') data.pitchedRoofs = parsed.pitches;
    if (parsed?.buildings && typeof parsed.buildings === 'object') data.roofDetails = parsed.buildings;
  } catch {
    // Optional: OPP rooftop equipment.
  }
  removeDemolished(data);
  applyBuildingCorrections(data);
  clearConstructionSites(data);
  applyRealisticHeights(data);
  restoreCoveredRoads(data);
  try {
    const fills = await fillsReq;
    if (fills?.ok) attachPavementFills(data, await fills.json());
  } catch {
    // Optional derived data: the map still works without it.
  }
  return data;
}

/** Attach pavement fills from pavement-fills.json, skipping malformed ones. */
export function attachPavementFills(data: WorldData, json: unknown): number {
  const list = (json as { fills?: unknown } | null)?.fills;
  if (!Array.isArray(list)) return 0;
  const ids = new Set([...data.paths, ...data.roads].map((p) => p.id));
  data.pavementFills = list.filter(
    (f): f is PavementFill =>
      !!f &&
      typeof f.id === 'string' &&
      typeof f.neighbour === 'string' &&
      ids.has(f.neighbour) &&
      Array.isArray(f.outer) &&
      f.outer.length >= 3,
  );
  return data.pavementFills.length;
}

/** Attach Penn State GIS ground surfaces, dropping malformed entries. */
export function attachGisSurfaces(data: WorldData, json: unknown): number {
  const g = json as Partial<GisSurfaces> | null;
  if (!g || !Array.isArray(g.polygons) || !Array.isArray(g.classOrder)) return 0;
  data.gisSurfaces = {
    classOrder: g.classOrder,
    polygons: g.polygons.filter((p) => p && typeof p.c === 'string' && Array.isArray(p.o) && p.o.length >= 3),
    lines: Array.isArray(g.lines) ? g.lines.filter((l) => l && Array.isArray(l.p) && l.p.length >= 2) : [],
    walls: Array.isArray(g.walls) ? g.walls.filter((w) => w && Array.isArray(w.o) && w.o.length >= 3) : [],
    suppress: {
      roads: Array.isArray(g.suppress?.roads) ? g.suppress!.roads : [],
      paths: Array.isArray(g.suppress?.paths) ? g.suppress!.paths : [],
    },
  };
  // Official buildings with no OSM counterpart (same shape as world buildings).
  if (Array.isArray(g.buildings)) {
    const have = new Set(data.buildings.map((b) => b.id));
    for (const b of g.buildings) {
      if (!b || typeof b.id !== 'string' || have.has(b.id)) continue;
      if (!Array.isArray(b.footprint?.outer) || b.footprint.outer.length < 3) continue;
      if (typeof b.height !== 'number' || !(b.height > 0)) continue;
      data.buildings.push(b);
      have.add(b.id);
    }
  }
  data.gisSurfaces.points = cleanProps((g as { points?: unknown }).points);
  data.gisSurfaces.facilities = cleanFacilities((g as { facilities?: unknown }).facilities);
  return data.gisSurfaces.polygons.length;
}

const EQUIPMENT_KINDS = new Set<RecreationEquipmentKind>([
  'tennis_net',
  'hoop',
  'uprights',
  'soccer_goal',
  'lacrosse_goal',
  'hockey_goal',
  'volley_net',
]);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPt = (p: unknown): boolean => Array.isArray(p) && p.length >= 2 && isNum(p[0]) && isNum(p[1]);

/** Validate the facilities block of gis-surfaces.json, dropping malformed entries. */
export function cleanFacilities(json: unknown): RecreationFacilities {
  const f = (json ?? {}) as Partial<Record<keyof RecreationFacilities, unknown>>;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const equipment = list(f.equipment).filter((e): e is RecreationEquipment => {
    const q = e as RecreationEquipment;
    return !!q && EQUIPMENT_KINDS.has(q.k) && isNum(q.x) && isNum(q.z) && isNum(q.yaw) && (q.w === undefined || (isNum(q.w) && q.w > 0 && q.w < 20));
  });
  const fences = list(f.fences).filter((e): e is RecreationFacilities['fences'][number] => {
    const q = e as RecreationFacilities['fences'][number];
    return !!q && Array.isArray(q.p) && q.p.length >= 2 && q.p.every(isPt) && isNum(q.h) && q.h > 0 && q.h < 8;
  });
  const stands = list(f.stands).filter((e): e is RecreationFacilities['stands'][number] => {
    const q = e as RecreationFacilities['stands'][number];
    return !!q && Array.isArray(q.o) && q.o.length === 4 && q.o.every(isPt) && isPt(q.f) && isNum(q.h) && q.h > 0 && q.h < 20;
  });
  return { equipment, fences, stands };
}

function cleanProps(list: unknown): LocatedProp[] {
  if (!Array.isArray(list)) return [];
  return list.filter(
    (p): p is LocatedProp =>
      !!p &&
      ['phone', 'bollard', 'rack'].includes((p as LocatedProp).k) &&
      Number.isFinite((p as LocatedProp).x) &&
      Number.isFinite((p as LocatedProp).z),
  );
}

/** Attach OSM-located props from osm-props.json. */
export function attachProps(data: WorldData, json: unknown): number {
  data.props = cleanProps((json as { points?: unknown } | null)?.points);
  return data.props.length;
}
