import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { installTwoToneLighting } from '../src/world/lightingUniforms';
import { parseHour, sampleTimeOfDay, solarDirection } from '../src/world/timeOfDay';

const deg = (v: number) => THREE.MathUtils.radToDeg(v);

describe('time of day', () => {
  it('puts the mid-October sun where it really is over State College', () => {
    // Solar noon is about 13:00 EDT: due south, about 41 deg up.
    const noon = solarDirection(13);
    expect(deg(Math.asin(noon.y))).toBeGreaterThan(38);
    expect(deg(Math.asin(noon.y))).toBeLessThan(44);
    expect(noon.z).toBeGreaterThan(0.7); // +Z is south
    // 4:30 pm: low (about 20 deg) in the south-west.
    const late = solarDirection(16.5);
    expect(deg(Math.asin(late.y))).toBeGreaterThan(16);
    expect(deg(Math.asin(late.y))).toBeLessThan(26);
    expect(late.x).toBeLessThan(-0.5); // west
    // Down at night, rising in the east in the morning.
    expect(solarDirection(23).y).toBeLessThan(0);
    expect(solarDirection(8).x).toBeGreaterThan(0.5);
  });

  it('interpolates the table and hands the light to the moon at night', () => {
    const day = sampleTimeOfDay(16.5);
    expect(day.night).toBe(0);
    expect(day.lightDir.y).toBeGreaterThan(0.2);
    const night = sampleTimeOfDay(23);
    expect(night.night).toBe(1);
    expect(night.lightDir.y).toBeGreaterThan(0.3);
    expect(night.sunIntensity).toBeLessThan(day.sunIntensity * 0.2);
    // Night is deep blue, never black.
    expect(night.skyMid.b).toBeGreaterThan(night.skyMid.r);
    expect(night.skyMid.b).toBeGreaterThan(0);
  });

  it('parses ?time= values', () => {
    expect(parseHour('19:30')).toBeCloseTo(19.5);
    expect(parseHour('7.25')).toBeCloseTo(7.25);
    expect(parseHour(null)).toBe(16.5);
  });

  it('patches the direct-light chunks for a two-tone terminator', () => {
    installTwoToneLighting();
    const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
    expect(chunks.lights_physical_pars_fragment).toContain('smoothstep( -0.04, 0.14, ndlRaw )');
    expect(chunks.lights_lambert_pars_fragment).toContain('smoothstep( -0.04, 0.14, ndlRaw )');
  });
});
