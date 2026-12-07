import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validateWorldData } from '../src/data/loadWorldData';
import worldJson from '../public/data/world.json';
import { createArchitectureMaterials } from '../src/world/campus/architecture/MaterialPalette';
import { resolveBuildingStyle } from '../src/world/campus/architecture/StyleRegistry';
import {
  MS_WING_END,
  createMillenniumLandmark,
  msAB,
  msEnclosed,
  msSoffit,
  msW,
} from '../src/world/campus/landmarks/MillenniumScience';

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

  it('ends both wings at the OPP wall line: nothing stands on the Pollock sidewalk or the dock drive', () => {
    const world = validateWorldData(worldJson);
    const building = world.buildings.find((b) => b.id === 'r5760727')!;
    const r = createMillenniumLandmark({
      building,
      parts: [],
      style: resolveBuildingStyle(building),
      groundY: 0,
      foundation: 1,
      materials: createArchitectureMaterials(),
      sampleGround: () => 0,
      data: world,
    });
    // Every vertex and collider stays within 1.3 m of the end walls (fins 1 m, trim) (OPP 135.6 / 169.2).
    r.group.updateMatrixWorld(true);
    let maxA = -Infinity;
    let maxB = -Infinity;
    r.group.traverse((o) => {
      const m = o as THREE.Mesh;
      // Instanced garden plants carry local coordinates; they sit in the garden.
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const [a, b] = msAB(pos.getX(i), pos.getZ(i));
        if (b < 37) maxA = Math.max(maxA, a);
        if (a < 37) maxB = Math.max(maxB, b);
      }
    });
    expect(maxA).toBeLessThanOrEqual(MS_WING_END[0] + 1.3);
    expect(maxB).toBeLessThanOrEqual(MS_WING_END[1] + 1.3);
    for (const ring of r.extraCollision ?? []) {
      for (const [x, z] of ring) {
        const [a, b] = msAB(x!, z!);
        if (b < 37) expect(a).toBeLessThanOrEqual(MS_WING_END[0] + 1.3);
        if (a < 37) expect(b).toBeLessThanOrEqual(MS_WING_END[1] + 1.3);
      }
    }
    // The near Pollock sidewalk (OPP brick, a 135.2-141.8) is clear from a = 137.
    expect(maxA).toBeLessThan(137);
  });
});
