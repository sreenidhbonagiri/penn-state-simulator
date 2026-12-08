import * as THREE from 'three';
import { DEFAULT_DATE, sampleTimeOfDay, solarDirection, type TimeOfDaySample } from './timeOfDay';

/**
 * One clock for the whole game: the HUD time and the campus lighting both
 * read it. Live mode is the real wall clock at University Park
 * (America/New_York, so daylight saving is automatic); preview mode holds a
 * chosen local time today for testing the look.
 */

export const CAMPUS_TIME_ZONE = 'America/New_York';

export interface CampusLocalTime {
  /** Local clock hour with fraction (0 to 24). */
  hour: number;
  year: number;
  month: number;
  day: number;
  /** Hours from UTC (−5 in EST, −4 in EDT). */
  utcOffset: number;
  zone: 'EST' | 'EDT';
}

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: CAMPUS_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** Local date and time at University Park for an instant. */
export function campusLocalTime(date: Date): CampusLocalTime {
  const p: Record<string, number> = {};
  for (const part of partsFormat.formatToParts(date)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const hour24 = p.hour! % 24;
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, hour24, p.minute!, p.second!);
  const utcOffset = Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000) / 60;
  return {
    hour: hour24 + p.minute! / 60 + p.second! / 3600,
    year: p.year!,
    month: p.month!,
    day: p.day!,
    utcOffset,
    zone: utcOffset === -4 ? 'EDT' : 'EST',
  };
}

/** The instant when the campus clock reads `hour` on the campus date of `base`. */
export function campusInstantAt(base: Date, hour: number): Date {
  let t = base.getTime() + (hour - campusLocalTime(base).hour) * 3600_000;
  // Correct once or twice across a daylight-saving change.
  for (let i = 0; i < 2; i++) {
    t += (hour - campusLocalTime(new Date(t)).hour) * 3600_000;
  }
  return new Date(t);
}

/** Solar elevation (deg) at State College for a campus local time. */
export function solarElevationDeg(local: Pick<CampusLocalTime, 'hour' | 'month' | 'day' | 'utcOffset'>): number {
  const dir = solarDirection(local.hour, { month: local.month, day: local.day, utcOffset: local.utcOffset });
  return THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)));
}

export type DayPhase = 'day' | 'golden' | 'twilight' | 'night';

/** Daylight phase from the sun's elevation (civil twilight ends at −6°, nautical at −12°). */
export function dayPhase(elevationDeg: number): DayPhase {
  if (elevationDeg >= 6) return 'day';
  if (elevationDeg >= -0.833) return 'golden';
  if (elevationDeg >= -10) return 'twilight';
  return 'night';
}

/**
 * The sky and light palette was authored for a clock hour on a mid-October
 * day. For any real date, find the October hour with the same sun height on
 * the same side of noon, so summer evenings stay light later and winter
 * evenings go dark at five.
 */
const REF_CURVE: Array<{ hour: number; el: number }> = (() => {
  const out: Array<{ hour: number; el: number }> = [];
  for (let m = 0; m <= 24 * 60; m += 5) {
    const hour = m / 60;
    out.push({ hour, el: solarElevationDeg({ hour, ...DEFAULT_DATE }) });
  }
  return out;
})();
const REF_NOON = REF_CURVE.reduce((a, b) => (b.el > a.el ? b : a)).hour;

export function paletteHourFor(elevationDeg: number, afternoon: boolean): number {
  const half = REF_CURVE.filter((p) => (afternoon ? p.hour >= REF_NOON : p.hour <= REF_NOON));
  // Elevation is monotonic on each side of noon (bar the night minimum): first bracket, interpolated.
  const seq = half;
  let best = seq[0]!;
  for (let i = 1; i < seq.length; i++) {
    const a = seq[i - 1]!;
    const b = seq[i]!;
    const lo = Math.min(a.el, b.el);
    const hi = Math.max(a.el, b.el);
    if (elevationDeg >= lo && elevationDeg <= hi && hi > lo) {
      return a.hour + ((elevationDeg - a.el) / (b.el - a.el)) * (b.hour - a.hour);
    }
    if (Math.abs(b.el - elevationDeg) < Math.abs(best.el - elevationDeg)) best = b;
  }
  return best.hour;
}

export interface CampusLighting {
  local: CampusLocalTime;
  elevationDeg: number;
  phase: DayPhase;
  /** Palette hour the colours were taken from. */
  paletteHour: number;
  sample: TimeOfDaySample;
}

/** Lighting for a real instant: palette by sun height, sun direction from the real date. */
export function campusLightingAt(date: Date): CampusLighting {
  const local = campusLocalTime(date);
  const when = { month: local.month, day: local.day, utcOffset: local.utcOffset };
  const elevationDeg = solarElevationDeg(local);
  // Afternoon: the sun is west of the meridian.
  const afternoon = solarDirection(local.hour, when).x < 0;
  const paletteHour = paletteHourFor(elevationDeg, afternoon);
  const sample = sampleTimeOfDay(paletteHour);
  const sun = solarDirection(local.hour, when);
  sample.hour = local.hour;
  sample.sunDir = sun;
  if (sun.y > 0.02) sample.lightDir = sun.clone();
  return { local, elevationDeg, phase: dayPhase(elevationDeg), paletteHour, sample };
}

export type CampusTimeMode = 'live' | 'preview';

/** The shared clock. `now()` is what the HUD shows and what the lighting uses. */
export class CampusTime {
  private mode: CampusTimeMode = 'live';
  private previewHour = 16.5;

  constructor(private readonly realNow: () => Date = () => new Date()) {}

  getMode(): CampusTimeMode {
    return this.mode;
  }

  getPreviewHour(): number | null {
    return this.mode === 'preview' ? this.previewHour : null;
  }

  setLive(): void {
    this.mode = 'live';
  }

  /** Hold the campus clock at a local hour today (testing the look). */
  setPreview(hour: number): void {
    this.mode = 'preview';
    this.previewHour = ((hour % 24) + 24) % 24;
  }

  now(): Date {
    const real = this.realNow();
    return this.mode === 'live' ? real : campusInstantAt(real, this.previewHour);
  }
}
