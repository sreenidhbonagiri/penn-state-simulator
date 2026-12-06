import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { WorldBuilding, WorldData } from '../src/data/WorldData';
import { removeDemolished } from '../src/data/campusCorrections';
import { facadeVariantFor, ordinaryWallTone } from '../src/world/campus/architecture/PennStateFacades';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8')) as WorldData;

describe('campus corrections', () => {
  it('drops Oswald Tower (demolished 2025) and keeps its neighbours', () => {
    const data = { ...world, buildings: [...world.buildings] };
    expect(removeDemolished(data)).toBeGreaterThanOrEqual(1);
    const names = new Set(data.buildings.map((b) => b.name));
    expect(names.has('Oswald Tower')).toBe(false);
    expect(names.has('Pond Laboratory')).toBe(true);
    expect(names.has('Burrowes Building')).toBe(true);
  });

  it('gives neighbouring halls of one archetype different window grids and tones', () => {
    const halls = world.buildings.filter((b) => b.building === 'dormitory' && !b.isPart && b.height >= 20) as WorldBuilding[];
    expect(halls.length).toBeGreaterThan(8);
    const grids = new Set(halls.map((b) => {
      const a = facadeVariantFor(b);
      return `${a.id}:${a.bay.toFixed(1)}:${a.winW.toFixed(1)}:${a.winH.toFixed(1)}`;
    }));
    const tones = new Set(halls.map((b) => ordinaryWallTone(facadeVariantFor(b), b.id)));
    expect(grids.size).toBeGreaterThan(halls.length * 0.6);
    expect(tones.size).toBeGreaterThanOrEqual(3);
    // Stable per building.
    expect(facadeVariantFor(halls[0]!)).toEqual(facadeVariantFor(halls[0]!));
  });
});
