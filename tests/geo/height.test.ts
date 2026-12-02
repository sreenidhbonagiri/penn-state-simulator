import { describe, expect, it } from 'vitest';
import { validateWorldData, WorldDataValidationError } from '../../src/data/loadWorldData';
import { WORLD_DATA_SCHEMA_VERSION } from '../../src/data/WorldData';

function minimalWorld(overrides: Record<string, unknown> = {}) {
  return {
    version: WORLD_DATA_SCHEMA_VERSION,
    generatedAt: '2026-12-02T00:00:00Z',
    region: {
      id: 'old-main-block',
      label: 'test',
      bbox: { south: 0, west: 0, north: 1, east: 1 },
    },
    origin: { name: 'origin', lat: 40.7965, lon: -77.8628 },
    projection: {
      epsg: 32618,
      name: 'UTM',
      originEasting: 0,
      originNorthing: 0,
    },
    coordinateConvention: {
      unit: 'meter',
      x: 'east',
      y: 'up',
      negZ: 'north',
      description: 'test',
    },
    attribution: {
      text: '© OpenStreetMap contributors',
      license: 'ODbL',
      url: 'https://www.openstreetmap.org/copyright',
      notice: 'Heights may be estimated.',
    },
    source: { provider: 'openstreetmap' },
    spawn: { x: 0, y: 0, z: 0, yaw: Math.PI, lat: 40.7962, lon: -77.8628 },
    stats: {
      buildings: 1,
      buildingParts: 0,
      roads: 0,
      paths: 0,
      areas: 0,
      trees: 0,
      landmarks: 0,
      heightSources: { explicit: 0, levels: 1, building_type: 0 },
    },
    buildings: [
      {
        id: 'w1',
        osmType: 'way',
        osmId: 1,
        name: 'Old Main',
        building: 'university',
        height: 20.4,
        minHeight: 0,
        heightSource: 'levels',
        levels: 6,
        rawHeight: null,
        rawLevels: '6',
        tags: { building: 'university', 'building:levels': '6' },
        isPart: false,
        parentId: null,
        hasParts: false,
        suppressExtrusion: false,
        footprint: {
          outer: [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
          holes: [],
        },
      },
    ],
    roads: [],
    paths: [],
    areas: [],
    trees: [],
    landmarks: [],
    ...overrides,
  };
}

describe('validateWorldData', () => {
  it('accepts a minimal valid document', () => {
    const world = validateWorldData(minimalWorld());
    expect(world.buildings).toHaveLength(1);
    expect(world.buildings[0]?.footprint.holes).toEqual([]);
  });

  it('rejects the wrong schema version', () => {
    expect(() => validateWorldData(minimalWorld({ version: 999 }))).toThrow(
      WorldDataValidationError,
    );
  });

  it('rejects buildings without a usable footprint', () => {
    const world = minimalWorld();
    (world.buildings as Array<Record<string, unknown>>)[0] = {
      ...(world.buildings as Array<Record<string, unknown>>)[0],
      footprint: { outer: [[0, 0]], holes: [] },
    };
    expect(() => validateWorldData(world)).toThrow(/outer needs at least 3/);
  });

  it('preserves courtyard holes in validation', () => {
    const world = minimalWorld();
    (world.buildings as Array<Record<string, unknown>>)[0] = {
      ...(world.buildings as Array<Record<string, unknown>>)[0],
      footprint: {
        outer: [
          [0, 0],
          [20, 0],
          [20, 20],
          [0, 20],
        ],
        holes: [
          [
            [5, 5],
            [10, 5],
            [10, 10],
            [5, 10],
          ],
        ],
      },
    };
    const validated = validateWorldData(world);
    expect(validated.buildings[0]?.footprint.holes).toHaveLength(1);
  });
});
