import { describe, expect, it } from 'vitest';
import { breath, createIdleLife, IDLE_LIFE, stepIdleLife } from '../src/game/character/idleLife';
import { fingerKeep } from '../src/game/character/relaxedStance';

const run = (seconds: number, idle = 1, seed = 7) => {
  const s = createIdleLife(seed);
  const trace: Array<{ shift: number; yaw: number }> = [];
  for (let i = 0; i < seconds * 60; i++) {
    stepIdleLife(s, 1 / 60, idle);
    trace.push({ shift: s.shift, yaw: s.yaw });
  }
  return { s, trace };
};

describe('idle life', () => {
  it('starts square and still right after stopping', () => {
    const { trace } = run(1.5);
    expect(Math.max(...trace.map((t) => Math.abs(t.shift)))).toBeLessThan(1e-6);
    expect(Math.max(...trace.map((t) => Math.abs(t.yaw)))).toBeLessThan(1e-6);
  });

  it('shifts weight to both feet and glances both ways within half a minute', () => {
    const { trace } = run(30);
    const shifts = trace.map((t) => t.shift);
    const yaws = trace.map((t) => t.yaw);
    expect(Math.max(...shifts)).toBeGreaterThan(0.5);
    expect(Math.min(...shifts)).toBeLessThan(-0.5);
    expect(Math.max(...yaws)).toBeGreaterThan(0.1);
    expect(Math.min(...yaws)).toBeLessThan(-0.1);
    // Never beyond the glance range, and eased (no jumps between frames).
    expect(Math.max(...yaws.map(Math.abs))).toBeLessThanOrEqual(IDLE_LIFE.lookYaw + 1e-9);
    for (let i = 1; i < trace.length; i++) {
      expect(Math.abs(trace[i]!.shift - trace[i - 1]!.shift)).toBeLessThan(0.05);
      expect(Math.abs(trace[i]!.yaw - trace[i - 1]!.yaw)).toBeLessThan(0.05);
    }
  });

  it('resets while moving and repeats for the same seed', () => {
    const a = run(20).s;
    const b = run(20).s;
    expect(a.shift).toBe(b.shift);
    stepIdleLife(a, 1 / 60, 0);
    expect(a.t).toBe(0);
    expect(a.shift).toBe(0);
    expect(a.yaw).toBe(0);
  });

  it('breathes about once every four seconds', () => {
    const s = createIdleLife();
    s.t = IDLE_LIFE.breathPeriod / 4;
    expect(breath(s)).toBeCloseTo(1, 5);
  });

  it('curls fingers most at the knuckles, least at the tips', () => {
    for (const f of ['index', 'middle', 'ring', 'pinky']) {
      expect(fingerKeep(f, 1)).toBeGreaterThan(fingerKeep(f, 2));
      expect(fingerKeep(f, 2)).toBeGreaterThan(fingerKeep(f, 3));
    }
    expect(fingerKeep('pinky', 1)).toBeGreaterThan(fingerKeep('index', 1));
  });
});
