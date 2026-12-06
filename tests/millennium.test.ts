import { describe, expect, it } from 'vitest';
import { msAB, msEnclosed, msSoffit, msW } from '../src/world/campus/landmarks/MillenniumScience';

describe('Millennium Science Complex plan', () => {
  it('maps plan coordinates onto the OSM outline corners and back', () => {
    // OSM r5760727 outer corners: wing ends at Pollock (143.5, 0) and Bigler (0, 175.5).
    const p = msW(143.5, 0);
    expect(p[0]).toBeCloseTo(309.69, 0);
    expect(p[1]).toBeCloseTo(-486.46, 0);
    const q = msW(0, 175.5);
    expect(q[0]).toBeCloseTo(309.9, 0);
    expect(q[1]).toBeCloseTo(-712.7, 0);
    const [a, b] = msAB(...msW(37.5, 81.25));
    expect(a).toBeCloseTo(37.5, 6);
    expect(b).toBeCloseTo(81.25, 6);
  });

  it('keeps the plaza under the cantilever open where the footways cross', () => {
    // OSM footways run along a = 42 under wing 1 and along b = 42 under wing 2.
    for (let s = 0; s <= 36; s += 2) {
      expect(msEnclosed(42, s)).toBe(false);
      expect(msEnclosed(s, 42)).toBe(false);
    }
    // Enclosed ground floors behind the plaza.
    expect(msEnclosed(90, 18)).toBe(true);
    expect(msEnclosed(18, 120)).toBe(true);
  });

  it('gives head room everywhere under the soffit and rises toward the tip', () => {
    let prev = Infinity;
    for (let m = 0; m <= 51; m += 1) {
      const h = msSoffit(m, 10);
      expect(h).toBeGreaterThanOrEqual(4.2 - 1e-9);
      expect(h).toBeLessThanOrEqual(prev + 1e-9);
      prev = h;
    }
    expect(msSoffit(1, 1)).toBeGreaterThan(7.5);
    // No step at the inner chamfer (it sawtoothed when the soffit jumped there).
    expect(Math.abs(msSoffit(51.0, 40) - msSoffit(51.2, 40))).toBeLessThan(0.05);
  });
});
