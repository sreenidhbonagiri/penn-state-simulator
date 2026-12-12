import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { obstructionFraction } from '../src/game/ThirdPersonCamera';
import { rectangleFootprint } from '../src/world/Collision';
import { circleCollider } from '../src/world/campus/propColliders';

const origin = new Vector3(0, 2, 0);
const boom = new Vector3(0, 0, 14);
const trunk = circleCollider('trunk:test', 0, 0.55, 0.15, 4);
const wall = rectangleFootprint('wall', 0, 6, 10, 2);

describe('follow camera clearance', () => {
  it('catches a trunk between samples at full zoom, independent of obstacle order', () => {
    for (const obstacles of [[wall, trunk], [trunk, wall]]) {
      expect(obstructionFraction(origin, boom, obstacles, 0.4) * 14).toBeCloseTo(0.12);
    }
  });

  it('measures clearance along a sloped boom and respects height limits', () => {
    const slope = new Vector3(0, 6, 8);
    expect(obstructionFraction(origin, slope, [wall], 0.4)).toBeCloseTo(0.585);
    expect(obstructionFraction(origin, slope, [{ ...wall, maxY: 5 }], 0.4)).toBe(1);
    expect(obstructionFraction(origin, slope, [{ ...wall, overhead: true }], 0.4)).toBe(1);
  });

  it('keeps padding even when the eased lens falls just short of the wall', () => {
    const short = new Vector3(0, 0, 4.9);
    const closer = rectangleFootprint('closer', 0, 5.8, 10, 2);
    expect(obstructionFraction(origin, short, [wall], 0.4) * 4.9).toBeCloseTo(4.6);
    expect(obstructionFraction(origin, short, [wall, closer], 0.4) * 4.9).toBeCloseTo(4.4);
  });

  it('stops at the inner wall when looking out of a courtyard', () => {
    const court = rectangleFootprint('court', 0, 0, 20, 20);
    court.holes = [rectangleFootprint('inside', 0, 0, 8, 8).vertices];
    expect(obstructionFraction(origin, boom, [court], 0.4) * 14).toBeCloseTo(3.6);
  });
});
