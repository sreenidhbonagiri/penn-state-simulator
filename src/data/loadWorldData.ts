import { removeDemolished } from './campusCorrections';
import { applyRealisticHeights } from './buildingHeights';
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
  const response = await fetch(url);
  if (!response.ok) {
    throw new WorldDataValidationError(
      `Failed to fetch ${url}: ${response.status} ${response.statusText}`,
    );
  }
  const json: unknown = await response.json();
  const data = validateWorldData(json);
  removeDemolished(data);
  applyRealisticHeights(data);
  restoreCoveredRoads(data);
  try {
    const fills = await fetch(url.replace(/world\.json$/, 'pavement-fills.json'));
    if (fills.ok) attachPavementFills(data, await fills.json());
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
