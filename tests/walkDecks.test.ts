import { describe, expect, it } from 'vitest';
import { deckHeightAt, surfaceHeightAt, type WalkDeck } from '../src/world/walkDecks';
import { moveCircleWithCollisions, type PolygonFootprint } from '../src/world/Collision';
import { realisticHeight } from '../src/data/buildingHeights';

const ramp: WalkDeck = { ax: 0, az: 0, bx: 20, bz: 0, halfWidth: 2, ya: 0, yb: 4 };

describe('walk decks', () => {
  it('interpolates height along the deck and is null off it', () => {
    expect(deckHeightAt(ramp, 10, 0)).toBeCloseTo(2);
    expect(deckHeightAt(ramp, 10, 1.9)).toBeCloseTo(2);
    expect(deckHeightAt(ramp, 10, 2.5)).toBeNull();
    expect(deckHeightAt(ramp, -1, 0)).toBeNull();
  });

  it('only steps onto a deck within reach of the feet', () => {
    // Walking up the ramp: feet just below the deck surface -> on the deck.
    expect(surfaceHeightAt([ramp], 10, 0, 1.6, 0)).toBeCloseTo(2);
    // Standing on the ground beneath the high end -> stays on the ground.
    expect(surfaceHeightAt([ramp], 19, 0, 0, 0)).toBe(0);
  });
});

describe('height-limited collision', () => {
  const wall: PolygonFootprint = {
    id: 'w',
    vertices: [
      { x: 1, z: -5 },
      { x: 2, z: -5 },
      { x: 2, z: 5 },
      { x: 1, z: 5 },
    ],
  };
  const move = (fp: PolygonFootprint, y?: number) =>
    moveCircleWithCollisions(
      y === undefined ? { position: { x: 0, z: 0 }, radius: 0.4 } : { position: { x: 0, z: 0 }, radius: 0.4, y },
      { x: 3, z: 0 },
      [fp],
    ).position.x;

  it('maxY solids block only below their height', () => {
    const under = { ...wall, maxY: 5 };
    expect(move(under, 0)).toBeLessThan(1);
    expect(move(under, 6)).toBeCloseTo(3);
  });

  it('building min_height (relative) never switches collision off', () => {
    // Regression: ordinary buildings carry minHeight 0; a body standing at
    // y = 1 must still be blocked by them.
    expect(move({ ...wall, minHeight: 0 }, 1)).toBeLessThan(1);
    expect(move({ ...wall, minHeight: 0 }, 40)).toBeLessThan(1);
  });

  it('minY solids block only at or above their height', () => {
    const rail = { ...wall, minY: 5 };
    expect(move(rail, 0)).toBeCloseTo(3);
    expect(move(rail, 6)).toBeLessThan(1);
    // Bodies without a height (traffic) ignore raised rails.
    expect(move(rail)).toBeCloseTo(3);
  });
});

describe('building heights', () => {
  it('uses a real storey height instead of 3.4 m per level', () => {
    const b = { building: 'university', height: 10.2, minHeight: 0, heightSource: 'levels', levels: 3 } as never;
    expect(realisticHeight(b).height).toBeCloseTo(3 * 4.1 + 0.8);
    const explicit = { building: 'university', height: 9, minHeight: 0, heightSource: 'explicit' } as never;
    expect(realisticHeight(explicit).height).toBe(9);
  });
});
