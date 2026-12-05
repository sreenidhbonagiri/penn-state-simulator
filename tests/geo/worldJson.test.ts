import { describe, expect, it } from 'vitest';
import { validateWorldData } from '../../src/data/loadWorldData';
import worldJson from '../../public/data/world.json';

describe('public/data/world.json', () => {
  it('passes schema validation and includes key landmarks', () => {
    const world = validateWorldData(worldJson);
    expect(world.version).toBe(1);
    expect(world.region.id).toBe('main-campus');
    expect(world.attribution.text).toMatch(/OpenStreetMap/i);
    expect(world.projection.epsg).toBe(32618);
    expect(world.coordinateConvention.negZ).toBe('north');
    expect(world.origin.lat).toBe(40.7965);
    expect(world.origin.lon).toBe(-77.8628);
    expect(world.region.bbox.north).toBe(40.815);
    expect(world.region.bbox.east).toBe(-77.8455);
    expect(world.region.bbox.south).toBe(40.7915);
    expect(world.region.bbox.west).toBe(-77.876);

    const names = new Set(
      world.buildings.map((b) => b.name).filter((n): n is string => Boolean(n)),
    );
    expect(names.has('Old Main')).toBe(true);
    expect(names.has('Schwab Auditorium')).toBe(true);
    expect(names.has('Willard Building')).toBe(true);
    expect(names.has('Hetzel Union Building')).toBe(true);
    expect(names.has('Erickson Food Science Building')).toBe(true);
    expect(names.has('Beaver Stadium')).toBe(true);
    expect(names.has('Bryce Jordan Center')).toBe(true);
    // The rest of the six key landmarks from DESIGN.md, now inside the map.
    expect(names.has('Westgate Building')).toBe(true);
    expect([...names].some((n) => /Pattee/.test(n))).toBe(true);
    expect(names.has('Paterno Library')).toBe(true);
    expect([...names].some((n) => /Eisenhower Auditorium$/.test(n))).toBe(true);

    const oldMain = world.buildings.find((b) => b.name === 'Old Main');
    expect(oldMain?.heightSource).toBe('levels');
    expect(oldMain?.suppressExtrusion).toBe(true);
    expect(world.landmarks.some((l) => l.name === 'Old Main')).toBe(true);
    expect(
      world.landmarks.some((l) => l.id === 'n593899120' && l.name === 'Berkey Creamery'),
    ).toBe(true);
    const stadium = world.buildings.find((b) => b.id === 'r1637058');
    expect(stadium?.name).toBe('Beaver Stadium');
    expect(stadium?.footprint.holes.length).toBe(1);
    expect(world.buildings.filter((b) => b.name === 'Beaver Stadium')).toHaveLength(1);
    expect(
      world.landmarks.some((l) => l.id === 'r1637058' && l.name === 'Beaver Stadium'),
    ).toBe(true);
    expect(world.buildings.some((b) => b.id === 'w65372430')).toBe(true);
    expect(world.buildings.some((b) => b.footprint.holes.length > 0)).toBe(true);
    expect(world.trees.length).toBeGreaterThan(0);
    expect(world.paths.length).toBeGreaterThan(0);
  });
});
