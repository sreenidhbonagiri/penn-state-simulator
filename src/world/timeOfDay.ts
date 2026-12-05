import * as THREE from 'three';

/**
 * Time of day for Nittany Valley: the real sun position for the campus, and a
 * keyframe table of sky, light and fog colours interpolated by clock hour.
 * Mood (DESIGN.md): calm and a little nostalgic, mid-October, clear with
 * fair-weather clouds; default 4:30 pm with long warm sun and cool shade.
 */

export const CAMPUS_LAT = 40.7965;
export const CAMPUS_LON = -77.8628;
/** Mid-October (autumn trees); EDT. */
export const DEFAULT_DATE = { month: 10, day: 15, utcOffset: -4 };
export const DEFAULT_HOUR = 16.5;

/**
 * Unit vector toward the sun in local coordinates (+X east, +Y up, -Z north)
 * from a simple solar position formula (NOAA approximation, ~0.5 deg).
 */
export function solarDirection(
  hour: number,
  date = DEFAULT_DATE,
  lat = CAMPUS_LAT,
  lon = CAMPUS_LON,
): THREE.Vector3 {
  const dayOfYear =
    [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][date.month - 1]! + date.day;
  const utcHour = hour - date.utcOffset;
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHour - 12) / 24);
  const decl =
    0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqTime =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));
  const solarMinutes = utcHour * 60 + eqTime + 4 * lon;
  const hourAngle = THREE.MathUtils.degToRad(solarMinutes / 4 - 180);
  const phi = THREE.MathUtils.degToRad(lat);
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hourAngle);
  const el = Math.asin(THREE.MathUtils.clamp(sinEl, -1, 1));
  // Azimuth clockwise from north.
  const cosAz = (Math.sin(decl) - Math.sin(el) * Math.sin(phi)) / (Math.cos(el) * Math.cos(phi));
  let az = Math.acos(THREE.MathUtils.clamp(cosAz, -1, 1));
  if (hourAngle > 0) az = 2 * Math.PI - az;
  const ce = Math.cos(el);
  return new THREE.Vector3(Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce);
}

export interface TimeOfDayKey {
  hour: number;
  skyTop: number;
  skyMid: number;
  horizon: number;
  /** Horizon toward the sun (warmer, brighter). */
  horizonSun: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** Sky-environment (IBL) fill and reflections. */
  envIntensity: number;
  /** Exponential fog density per metre. */
  fog: number;
  exposure: number;
  night: number;
}

/** Our own table for a clear mid-October day in Nittany Valley. */
export const TIME_OF_DAY: TimeOfDayKey[] = [
  { hour: 0, skyTop: 0x050a1c, skyMid: 0x0b1530, horizon: 0x1a2744, horizonSun: 0x1a2744, sunColor: 0x8fa6d6, sunIntensity: 0.32, hemiSky: 0x34497a, hemiGround: 0x141c26, hemiIntensity: 0.48, envIntensity: 0.45, fog: 0.0004, exposure: 1.35, night: 1 },
  { hour: 6.2, skyTop: 0x0d1838, skyMid: 0x22355f, horizon: 0x4a5a80, horizonSun: 0x6e6a8a, sunColor: 0x8fa6d6, sunIntensity: 0.25, hemiSky: 0x3a4c78, hemiGround: 0x182028, hemiIntensity: 0.4, envIntensity: 0.45, fog: 0.0005, exposure: 1.2, night: 0.85 },
  // Sunrise (~7:20 EDT): pink-gold horizon, low warm sun.
  { hour: 7.4, skyTop: 0x3a5f9a, skyMid: 0x7f97c0, horizon: 0xd4b9b0, horizonSun: 0xf2b27a, sunColor: 0xffb070, sunIntensity: 1.3, hemiSky: 0x9aaed0, hemiGround: 0x5a5040, hemiIntensity: 0.4, envIntensity: 0.7, fog: 0.0006, exposure: 1.05, night: 0.2 },
  { hour: 9, skyTop: 0x4f86c6, skyMid: 0x8db3dc, horizon: 0xcbd9e6, horizonSun: 0xe6e2d6, sunColor: 0xffe6c8, sunIntensity: 2.3, hemiSky: 0xdde8f4, hemiGround: 0x67724f, hemiIntensity: 0.42, envIntensity: 0.95, fog: 0.00045, exposure: 1.0, night: 0 },
  { hour: 13, skyTop: 0x4a84c8, skyMid: 0x8ab3df, horizon: 0xc8d8e6, horizonSun: 0xdfe4e6, sunColor: 0xfff2e2, sunIntensity: 2.7, hemiSky: 0xe4ecf6, hemiGround: 0x6a7652, hemiIntensity: 0.42, envIntensity: 1.0, fog: 0.0004, exposure: 1.0, night: 0 },
  // Default: late afternoon, long warm sun, cool blue-green shade.
  { hour: 16.5, skyTop: 0x4c80c0, skyMid: 0x8fb2d8, horizon: 0xcdd6dc, horizonSun: 0xf0dcbc, sunColor: 0xffdcae, sunIntensity: 2.75, hemiSky: 0xd6e2ef, hemiGround: 0x6e7650, hemiIntensity: 0.4, envIntensity: 0.95, fog: 0.00045, exposure: 1.0, night: 0 },
  // Golden hour.
  { hour: 17.8, skyTop: 0x4a6fa8, skyMid: 0x93a8c8, horizon: 0xd8c8b8, horizonSun: 0xf6bf80, sunColor: 0xffb468, sunIntensity: 2.2, hemiSky: 0xbac6dc, hemiGround: 0x6a6448, hemiIntensity: 0.4, envIntensity: 0.85, fog: 0.0005, exposure: 1.02, night: 0.05 },
  // Sunset (~18:35 EDT).
  { hour: 18.6, skyTop: 0x34508a, skyMid: 0x7a7fa8, horizon: 0xd09a8a, horizonSun: 0xf08a50, sunColor: 0xff8a48, sunIntensity: 0.9, hemiSky: 0x8a90b8, hemiGround: 0x4a4038, hemiIntensity: 0.42, envIntensity: 0.7, fog: 0.0006, exposure: 1.08, night: 0.3 },
  // Dusk / blue hour: deep blue carried by warm windows and lamps.
  { hour: 19.3, skyTop: 0x16244e, skyMid: 0x34487a, horizon: 0x6a6a8e, horizonSun: 0x8a6a78, sunColor: 0x8fa6d6, sunIntensity: 0.25, hemiSky: 0x3e5084, hemiGround: 0x1a2028, hemiIntensity: 0.45, envIntensity: 0.5, fog: 0.0005, exposure: 1.18, night: 0.8 },
  { hour: 21, skyTop: 0x060c22, skyMid: 0x0e1934, horizon: 0x1e2b4a, horizonSun: 0x1e2b4a, sunColor: 0x8fa6d6, sunIntensity: 0.32, hemiSky: 0x34497a, hemiGround: 0x141c26, hemiIntensity: 0.48, envIntensity: 0.45, fog: 0.0004, exposure: 1.35, night: 1 },
];

export interface TimeOfDaySample {
  hour: number;
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  horizon: THREE.Color;
  horizonSun: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  envIntensity: number;
  fog: number;
  exposure: number;
  night: number;
  /** Direction of the main light: the sun by day, the moon at night. */
  lightDir: THREE.Vector3;
  /** Direction of the sun itself (for the sky's sun disc and glow). */
  sunDir: THREE.Vector3;
}

const COLOR_KEYS = ['skyTop', 'skyMid', 'horizon', 'horizonSun', 'sunColor', 'hemiSky', 'hemiGround'] as const;
const NUM_KEYS = ['sunIntensity', 'hemiIntensity', 'envIntensity', 'fog', 'exposure', 'night'] as const;
/** A fixed moon high in the south-west, so night has soft cool shadows. */
const MOON_DIR = new THREE.Vector3(-0.45, 0.62, 0.64).normalize();

/** Interpolate the table at a clock hour (wraps at midnight). */
export function sampleTimeOfDay(hour: number, date = DEFAULT_DATE): TimeOfDaySample {
  const h = ((hour % 24) + 24) % 24;
  const keys = TIME_OF_DAY;
  let i = keys.length - 1;
  for (let k = 0; k < keys.length; k++) if (keys[k]!.hour <= h) i = k;
  const a = keys[i]!;
  const b = keys[(i + 1) % keys.length]!;
  const span = (b.hour - a.hour + 24) % 24 || 24;
  const t = THREE.MathUtils.smoothstep(((h - a.hour + 24) % 24) / span, 0, 1);
  const out = { hour: h } as TimeOfDaySample;
  for (const key of COLOR_KEYS) {
    out[key] = new THREE.Color(a[key]).lerp(new THREE.Color(b[key]), t);
  }
  for (const key of NUM_KEYS) out[key] = a[key] + (b[key] - a[key]) * t;
  const sun = solarDirection(h, date);
  out.sunDir = sun;
  // Below the horizon the main light becomes the moon (intensity is low there,
  // so the hand-over is not visible).
  out.lightDir = sun.y > 0.02 ? sun.clone() : MOON_DIR.clone();
  return out;
}

/** Hour from a `?time=` URL parameter like 16.5 or 19:30; default otherwise. */
export function parseHour(value: string | null | undefined): number {
  if (!value) return DEFAULT_HOUR;
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(value.trim());
  if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
  const n = Number(value);
  return Number.isFinite(n) ? n : DEFAULT_HOUR;
}
