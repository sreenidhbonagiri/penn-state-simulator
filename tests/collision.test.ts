import { describe, expect, it } from 'vitest';
import {
  clampToBounds,
  moveCircleWithCollisions,
  pointInPolygon,
  pointInSolid,
  rectangleFootprint,
  resolveCircleAgainstFootprints,
  separateCircleFromPolygon,
  type PolygonFootprint,
} from '../src/world/Collision';

const square = rectangleFootprint('square', 0, 0, 4, 4);

describe('pointInPolygon', () => {
  it('detects interior and exterior points', () => {
    expect(pointInPolygon({ x: 0, z: 0 }, square.vertices)).toBe(true);
    expect(pointInPolygon({ x: 5, z: 0 }, square.vertices)).toBe(false);
  });
});

describe('separateCircleFromPolygon', () => {
  it('keeps a circle outside the footprint by its radius', () => {
    const result = separateCircleFromPolygon(
      { position: { x: 2.1, z: 0 }, radius: 0.5 },
      square,
    );
    expect(result.collided).toBe(true);
    expect(result.position.x).toBeGreaterThanOrEqual(2.5 - 1e-6);
  });

  it('pushes a circle that starts inside the polygon to the exterior', () => {
    const result = separateCircleFromPolygon(
      { position: { x: 0, z: 0 }, radius: 0.4 },
      square,
    );
    expect(result.collided).toBe(true);
    expect(pointInPolygon(result.position, square.vertices)).toBe(false);
    const distanceToEdge = Math.min(
      Math.abs(Math.abs(result.position.x) - 2),
      Math.abs(Math.abs(result.position.z) - 2),
    );
    expect(Math.hypot(result.position.x, result.position.z)).toBeGreaterThan(2);
    expect(distanceToEdge).toBeLessThan(0.5);
  });
});

describe('wall sliding', () => {
  it('allows tangential motion while blocking penetration', () => {
    const start = { x: 2.6, z: -1 };
    const moved = moveCircleWithCollisions(
      { position: start, radius: 0.5 },
      { x: -1, z: 2 },
      [square],
    );
    expect(moved.position.x).toBeGreaterThanOrEqual(2.5 - 1e-6);
    expect(moved.position.z).toBeGreaterThan(start.z);
  });
});

describe('tunneling protection', () => {
  it('does not tunnel through a thin wall at a large timestep', () => {
    const wall = rectangleFootprint('wall', 0, 0, 1, 10);
    const result = moveCircleWithCollisions(
      { position: { x: -3, z: 0 }, radius: 0.35 },
      { x: 8, z: 0 },
      [wall],
      { maxStepDistance: 0.2 },
    );
    expect(result.position.x).toBeLessThanOrEqual(-0.5 - 0.35 + 0.05);
    expect(result.collided).toBe(true);
  });
});

describe('resolveCircleAgainstFootprints', () => {
  it('supports non-rectangular polygons', () => {
    const lShape = {
      id: 'l',
      vertices: [
        { x: -2, z: -2 },
        { x: 2, z: -2 },
        { x: 2, z: 0 },
        { x: 0, z: 0 },
        { x: 0, z: 2 },
        { x: -2, z: 2 },
      ],
    };
    const result = resolveCircleAgainstFootprints(
      { position: { x: -0.2, z: -0.2 }, radius: 0.4 },
      [lShape],
    );
    expect(result.collided).toBe(true);
    expect(pointInPolygon(result.position, lShape.vertices)).toBe(false);
  });
});

describe('courtyard holes', () => {
  const donut: PolygonFootprint = {
    id: 'donut',
    vertices: [
      { x: -5, z: -5 },
      { x: 5, z: -5 },
      { x: 5, z: 5 },
      { x: -5, z: 5 },
    ],
    holes: [
      [
        { x: -2, z: -2 },
        { x: 2, z: -2 },
        { x: 2, z: 2 },
        { x: -2, z: 2 },
      ],
    ],
  };

  it('treats courtyard interior as non-solid', () => {
    expect(pointInSolid({ x: 0, z: 0 }, donut)).toBe(false);
    expect(pointInSolid({ x: 4, z: 0 }, donut)).toBe(true);
  });

  it('keeps a player inside the courtyard walkable', () => {
    const result = separateCircleFromPolygon(
      { position: { x: 0, z: 0 }, radius: 0.4 },
      donut,
    );
    expect(pointInSolid(result.position, donut)).toBe(false);
    expect(Math.hypot(result.position.x, result.position.z)).toBeLessThan(2);
  });
});

describe('clampToBounds', () => {
  it('keeps the circle inside the playable rectangle', () => {
    const clamped = clampToBounds(
      { x: 100, z: -100 },
      0.5,
      { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
    );
    expect(clamped.x).toBeCloseTo(9.5);
    expect(clamped.z).toBeCloseTo(-9.5);
  });
});
