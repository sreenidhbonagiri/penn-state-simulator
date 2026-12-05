import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { WorldBuilding, WorldData } from '../src/data/WorldData';
import { COPLANAR_INSET, findCoplanarInsets, visualFootprint } from '../src/world/campus/coplanarWalls';

function box(id: string, x0: number, z0: number, x1: number, z1: number, height: number, minHeight = 0): WorldBuilding {
  return {
    id,
    height,
    minHeight,
    footprint: { outer: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], holes: [] },
  } as unknown as WorldBuilding;
}

describe('coplanar wall insets', () => {
  it('insets the shorter of two overlapping outlines that share a same-facing wall', () => {
    // Annex drawn over the south-west corner of a main block: west walls coincide.
    const main = box('main', 0, 0, 30, 20, 18);
    const annex = box('annex', 0, 10, 12, 20, 9);
    const inset = findCoplanarInsets([main, annex]);
    expect([...inset]).toEqual([['annex', COPLANAR_INSET]]);
    const drawn = visualFootprint(annex, inset);
    const xs = drawn.outer.map((p) => p[0]!);
    expect(Math.min(...xs)).toBeCloseTo(COPLANAR_INSET, 6);
  });

  it('leaves party walls, stacked parts and separate buildings alone', () => {
    const left = box('left', 0, 0, 10, 10, 12);
    const right = box('right', 10, 0, 20, 10, 12); // touching: faces point apart
    const lower = box('lower', 30, 0, 40, 10, 6);
    const upper = box('upper', 30, 0, 40, 10, 12, 6); // same outline, stacked floors
    const apart = box('apart', 50, 0, 60, 10, 12);
    expect(findCoplanarInsets([left, right, lower, upper, apart]).size).toBe(0);
  });

  it('clears every same-facing shared wall in the campus data', () => {
    const data = JSON.parse(readFileSync('public/data/world.json', 'utf8')) as WorldData;
    const inset = findCoplanarInsets(data.buildings);
    expect(inset.size).toBeGreaterThan(10);
    const drawn = data.buildings.map((b) => ({ ...b, footprint: visualFootprint(b, inset) }));
    expect(findCoplanarInsets(drawn).size).toBe(0);
  });

  it('steps insets when three outlines share one wall line', () => {
    const a = box('a', 0, 0, 30, 20, 18);
    const b = box('b', 0, 0, 20, 20, 12);
    const c = box('c', 0, 0, 10, 20, 6);
    const inset = findCoplanarInsets([a, b, c]);
    expect(inset.get('a')).toBeUndefined();
    expect(inset.get('b')).toBeCloseTo(COPLANAR_INSET);
    expect(inset.get('c')).toBeCloseTo(2 * COPLANAR_INSET);
    const drawn = [a, b, c].map((x) => ({ ...x, footprint: visualFootprint(x, inset) }));
    expect(findCoplanarInsets(drawn).size).toBe(0);
  });
});
