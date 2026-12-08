import { describe, expect, it } from 'vitest';
import {
  cameraRelativeDirection,
  displacementFromSpeed,
  normalizeDirection,
  blockByCircles,
} from '../src/game/movement';

describe('normalizeDirection', () => {
  it('returns zero for a zero vector', () => {
    expect(normalizeDirection(0, 0)).toEqual({ x: 0, z: 0 });
  });

  it('normalizes diagonal input so length is 1', () => {
    const result = normalizeDirection(1, 1);
    expect(Math.hypot(result.x, result.z)).toBeCloseTo(1, 8);
    expect(result.x).toBeCloseTo(Math.SQRT1_2, 8);
    expect(result.z).toBeCloseTo(Math.SQRT1_2, 8);
  });
});

describe('displacementFromSpeed', () => {
  it('scales with delta time for frame-rate independence', () => {
    const direction = { x: 0, z: -1 };
    const slow = displacementFromSpeed(direction, 4, 1 / 30);
    const fast = displacementFromSpeed(direction, 4, 1 / 60);
    expect(slow.z).toBeCloseTo(-4 / 30, 8);
    expect(fast.z).toBeCloseTo(-4 / 60, 8);
    expect(Math.abs(slow.z)).toBeCloseTo(Math.abs(fast.z) * 2, 8);
  });

  it('ignores negative delta time', () => {
    expect(displacementFromSpeed({ x: 1, z: 0 }, 3, -0.5)).toEqual({
      x: 0,
      z: 0,
    });
  });
});

describe('cameraRelativeDirection', () => {
  it('moves along -Z when pressing forward at yaw 0', () => {
    const result = cameraRelativeDirection(1, 0, 0);
    expect(result.x).toBeCloseTo(0, 8);
    expect(result.z).toBeCloseTo(-1, 8);
  });

  it('normalizes combined forward and strafe input', () => {
    const result = cameraRelativeDirection(1, 1, 0);
    expect(Math.hypot(result.x, result.z)).toBeCloseTo(1, 8);
  });
});

describe('blockByCircles', () => {
  const body = [{ x: 0, z: -1, r: 0.3 }];

  it('walks up to a body and stops at contact', () => {
    const m = blockByCircles({ x: 0, z: 0 }, 0.35, { x: 0, z: -1 }, body);
    expect(m.x).toBeCloseTo(0, 8);
    expect(m.z).toBeCloseTo(-(1 - 0.65), 8);
  });

  it('slides round a body met at an angle', () => {
    const m = blockByCircles({ x: 0.3, z: -0.35 }, 0.35, { x: 0, z: -0.2 }, body);
    // Some of the step survives, turned away from the body, without overlap.
    expect(Math.hypot(m.x, m.z)).toBeGreaterThan(0.05);
    expect(m.x).toBeGreaterThan(0);
    expect(Math.hypot(0.3 + m.x, -0.35 + m.z + 1)).toBeGreaterThanOrEqual(0.65 - 1e-9);
  });

  it('lets an overlapped mover step away but not further in', () => {
    const away = blockByCircles({ x: 0, z: -0.5 }, 0.35, { x: 0, z: 0.1 }, body);
    expect(away.z).toBeCloseTo(0.1, 8);
    const into = blockByCircles({ x: 0, z: -0.5 }, 0.35, { x: 0, z: -0.1 }, body);
    expect(into.z).toBeCloseTo(0, 8);
  });
});
