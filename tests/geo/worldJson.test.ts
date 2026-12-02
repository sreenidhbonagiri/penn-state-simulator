import { describe, expect, it } from 'vitest';
import { validateWorldData } from '../../src/data/loadWorldData';
import worldJson from '../../public/data/world.json';

describe('public/data/world.json', () => {
  it('passes schema validation and includes key landmarks', () => {
    const world = validateWorldData(worldJson);
    expect(world.version).toBe(1);
    expect(world.region.id).toBe('hub-creamery-pilot');
    expect(world.attribution.text).toMatch(/OpenStreetMap/i);
    expect(world.projection.epsg).toBe(32618);
    expect(world.coordinateConvention.negZ).toBe('north');
    expect(world.origin.lat).toBe(40.7965);
    expect(world.origin.lon).toBe(-77.8628);

    const names = new Set(
      world.buildings.map((b) => b.name).filter((n): n is string => Boolean(n)),
    );
    expect(names.has('Old Main')).toBe(true);
    expect(names.has('Schwab Auditorium')).toBe(true);
    expect(names.has('Willard Building')).toBe(true);
    expect(names.has('Hetzel Union Building')).toBe(true);
    expect(names.has('Erickson Food Science Building')).toBe(true);

    const oldMain = world.buildings.find((b) => b.name === 'Old Main');
    expect(oldMain?.heightSource).toBe('levels');
    expect(oldMain?.suppressExtrusion).toBe(true);
    expect(world.landmarks.some((l) => l.name === 'Old Main')).toBe(true);
    expect(
      world.landmarks.some((l) => l.id === 'n593899120' && l.name === 'Berkey Creamery'),
    ).toBe(true);
    expect(world.buildings.some((b) => b.id === 'w65372430')).toBe(true);
    expect(world.buildings.some((b) => b.footprint.holes.length > 0)).toBe(true);
    expect(world.trees.length).toBeGreaterThan(0);
    expect(world.paths.length).toBeGreaterThan(0);
  });
});
