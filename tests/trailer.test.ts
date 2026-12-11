import { describe, expect, it } from 'vitest';
import { SHOT, SKY_HOURS, HOUR_NIGHT, HOUR_START, trailerRequested, trailerViewport } from '../src/trailer/trailer';

describe('trailer mode', () => {
  it('runs only with ?trailer=1', () => {
    expect(trailerRequested('?trailer=1')).toBe(true);
    expect(trailerRequested('?trailer=1&time=12')).toBe(true);
    expect(trailerRequested('')).toBe(false);
    expect(trailerRequested('?trailer=0')).toBe(false);
  });

  it('fits a 16:9 frame inside any window', () => {
    expect(trailerViewport(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(trailerViewport(1024, 768)).toEqual({ width: 1024, height: 576 });
    const tall = trailerViewport(800, 1200);
    expect(tall.width).toBe(800);
    expect(tall.height).toBe(450);
    const wide = trailerViewport(3000, 900);
    expect(wide).toEqual({ width: 1600, height: 900 });
  });

  it('keeps the shots in order inside 15 seconds and bakes skies across the hours used', () => {
    const t = [SHOT.aerialEnd, SHOT.landEnd, SHOT.rideEnd, SHOT.revealEnd, SHOT.nightEnd, SHOT.end];
    for (let i = 1; i < t.length; i++) expect(t[i]!).toBeGreaterThan(t[i - 1]!);
    expect(SHOT.end).toBe(15);
    expect(Math.min(...SKY_HOURS)).toBeLessThanOrEqual(HOUR_START);
    expect(Math.max(...SKY_HOURS)).toBeGreaterThanOrEqual(HOUR_NIGHT);
  });
});
