import { describe, expect, it } from 'vitest';
import { formatEasternTime } from '../src/ui/CampusClock';
import {
  CampusTime,
  campusInstantAt,
  campusLightingAt,
  campusLocalTime,
  dayPhase,
  paletteHourFor,
} from '../src/world/campusTime';

/** HUD text and lighting from the same instant. */
function both(iso: string) {
  const d = new Date(iso);
  return { hud: formatEasternTime(d), light: campusLightingAt(d) };
}

/** The HUD's "h:mm AM" back to a 24 h hour, to compare with the lighting's clock. */
function hudHour(time: string): number {
  const m = /^(\d+):(\d+) (AM|PM)$/.exec(time)!;
  return (Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0) + Number(m[2]) / 60;
}

describe('campus local time', () => {
  it('reads America/New_York with daylight saving', () => {
    expect(campusLocalTime(new Date('2026-12-07T23:47:00Z'))).toMatchObject({ month: 12, day: 7, utcOffset: -5, zone: 'EST' });
    expect(campusLocalTime(new Date('2026-07-04T13:05:00Z'))).toMatchObject({ month: 7, day: 4, utcOffset: -4, zone: 'EDT' });
    expect(campusLocalTime(new Date('2026-12-07T23:47:00Z')).hour).toBeCloseTo(18 + 47 / 60, 6);
  });

  it('holds a preview hour on the campus date', () => {
    const base = new Date('2026-12-07T23:47:00Z');
    const at = campusInstantAt(base, 7.5);
    expect(campusLocalTime(at)).toMatchObject({ day: 7, month: 12 });
    expect(campusLocalTime(at).hour).toBeCloseTo(7.5, 6);
    const clock = new CampusTime(() => base);
    expect(clock.getMode()).toBe('live');
    expect(clock.now()).toEqual(base);
    clock.setPreview(22);
    expect(campusLocalTime(clock.now()).hour).toBeCloseTo(22, 6);
    clock.setLive();
    expect(clock.now()).toEqual(base);
  });
});

describe('HUD clock and lighting agree', () => {
  const cases: Array<[string, string, string, (phase: string, night: number, el: number) => void]> = [
    ['morning (Oct)', '2026-10-15T12:30:00Z', '8:30 AM', (p, n, el) => { expect(p).toBe('day'); expect(el).toBeGreaterThan(6); expect(n).toBeLessThan(0.1); }],
    ['midday (Jun)', '2026-06-21T17:00:00Z', '1:00 PM', (p, n, el) => { expect(p).toBe('day'); expect(el).toBeGreaterThan(70); expect(n).toBe(0); }],
    ['dusk (Oct)', '2026-10-15T23:05:00Z', '7:05 PM', (p, n) => { expect(p).toBe('twilight'); expect(n).toBeGreaterThan(0.3); expect(n).toBeLessThan(1); }],
    ['night (Oct)', '2026-10-16T02:00:00Z', '10:00 PM', (p, n) => { expect(p).toBe('night'); expect(n).toBe(1); }],
    ['winter evening 8:25 PM', '2026-12-08T01:25:00Z', '8:25 PM', (p, n) => { expect(p).toBe('night'); expect(n).toBe(1); }],
    ['winter 5:30 PM, after sunset', '2026-12-07T22:30:00Z', '5:30 PM', (p, n) => { expect(['twilight', 'night']).toContain(p); expect(n).toBeGreaterThan(0.5); }],
    ['summer 8:00 PM, sun still up', '2026-07-05T00:00:00Z', '8:00 PM', (p, n, el) => { expect(el).toBeGreaterThan(3); expect(['day', 'golden']).toContain(p); expect(n).toBeLessThan(0.3); }],
    ['summer 8:25 PM', '2026-07-05T00:25:00Z', '8:25 PM', (p, n) => { expect(p).toBe('golden'); expect(n).toBeLessThan(0.5); }],
  ];
  for (const [name, iso, hudTime, check] of cases) {
    it(name, () => {
      const { hud, light } = both(iso);
      expect(hud.time).toBe(hudTime);
      expect(light.local.hour).toBeCloseTo(hudHour(hud.time), 6);
      expect(light.local.zone).toBe(hud.zone);
      check(light.phase, light.sample.night, light.elevationDeg);
    });
  }

  it('real sunset times: about 4:46 PM in early December, 8:50 PM in late June', () => {
    // Sunset is −0.83°; the sun drops about 0.15° a minute then, so ±1.2° is about ±7 minutes.
    for (const iso of ['2026-12-07T21:46:00Z', '2026-06-22T00:50:00Z']) {
      expect(Math.abs(campusLightingAt(new Date(iso)).elevationDeg + 0.83)).toBeLessThan(1.2);
    }
  });

  it('the same clock time is light in July and dark in December', () => {
    const july = both('2026-07-05T00:25:00Z').light;
    const dec = both('2026-12-08T01:25:00Z').light;
    expect(july.sample.sunIntensity).toBeGreaterThan(dec.sample.sunIntensity * 2);
    expect(dec.sample.night - july.sample.night).toBeGreaterThan(0.5);
  });
});

describe('daylight-saving transitions', () => {
  it('fall back (1 Nov 2026): 1:30 AM happens twice, EDT then EST', () => {
    const a = both('2026-11-01T05:30:00Z');
    const b = both('2026-11-01T06:30:00Z');
    expect(a.hud.time).toBe('1:30 AM');
    expect(b.hud.time).toBe('1:30 AM');
    expect([a.hud.zone, b.hud.zone]).toEqual(['EDT', 'EST']);
    expect([a.light.local.zone, b.light.local.zone]).toEqual(['EDT', 'EST']);
    // The sun follows UTC, not the clock: an hour apart in real time, still night both times.
    expect(a.light.phase).toBe('night');
    expect(b.light.phase).toBe('night');
  });

  it('the sun keeps real time across the change: 5 PM EST is the old 6 PM EDT', () => {
    const before = both('2026-10-31T22:00:00Z');
    const after = both('2026-11-01T22:00:00Z');
    expect(before.hud.time).toBe('6:00 PM');
    expect(after.hud.time).toBe('5:00 PM');
    // Same instant of day in UTC on consecutive days: same sun height (within a degree).
    expect(Math.abs(before.light.elevationDeg - after.light.elevationDeg)).toBeLessThan(1);
  });

  it('spring forward (8 Mar 2026): 1:59 EST is followed by 3:00 EDT', () => {
    expect(both('2026-03-08T06:59:00Z').hud).toMatchObject({ time: '1:59 AM', zone: 'EST' });
    expect(both('2026-03-08T07:00:00Z').hud).toMatchObject({ time: '3:00 AM', zone: 'EDT' });
    // Evening after the change: 7:15 PM EDT is just after sunset.
    const eve = both('2026-03-08T23:15:00Z').light;
    expect(eve.local.zone).toBe('EDT');
    expect(eve.elevationDeg).toBeLessThan(0);
    expect(eve.elevationDeg).toBeGreaterThan(-5);
  });
});

describe('palette mapping', () => {
  it('maps sun height to the October table on the right side of noon', () => {
    expect(dayPhase(20)).toBe('day');
    expect(dayPhase(-3)).toBe('twilight');
    expect(dayPhase(-15)).toBe('night');
    // −6° in the evening is October dusk, around 7 PM.
    const dusk = paletteHourFor(-6, true);
    expect(dusk).toBeGreaterThan(18.7);
    expect(dusk).toBeLessThan(19.4);
    // The same height in the morning is around 6:30 AM.
    const dawn = paletteHourFor(-6, false);
    expect(dawn).toBeGreaterThan(6);
    expect(dawn).toBeLessThan(7.2);
  });
});
