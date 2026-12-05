import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { validateWorldData } from '../src/data/loadWorldData';
import type { WorldPathLike } from '../src/data/WorldData';
import { generateBuildings } from '../src/world/campus/BuildingGenerator';
import {
  CROSSWALK_LIFT,
  generateSurfaces,
  PATH_COVERAGE_EXPAND,
  pathSurfaceClass,
} from '../src/world/campus/SurfaceGenerator';
import { createCampusMaterials } from '../src/world/materials';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { loadPublicTerrain } from './helpers/loadTerrain';

const root = resolve(__dirname, '..');
const world = validateWorldData(
  JSON.parse(readFileSync(resolve(root, 'public/data/world.json'), 'utf8')),
);

const way = (surface: string | null): WorldPathLike =>
  ({ id: 'x', surface, tags: surface ? { surface } : {} }) as unknown as WorldPathLike;

describe('path network', () => {
  it('maps OSM surface tags to intentional pavement classes', () => {
    expect(pathSurfaceClass(way('concrete'))).toBe('concrete');
    expect(pathSurfaceClass(way(null))).toBe('concrete');
    expect(pathSurfaceClass(way('paved'))).toBe('concrete');
    expect(pathSurfaceClass(way('asphalt'))).toBe('asphalt');
    expect(pathSurfaceClass(way('paving_stones'))).toBe('pavers');
    expect(pathSurfaceClass(way('fine_gravel'))).toBe('gravel');
    // A desire line across lawn is lawn, not a concrete strip.
    expect(pathSurfaceClass(way('grass'))).toBeNull();
  });

  it('keeps mapped widths, closes junction wedges, and paints crosswalks', { timeout: 60_000 }, () => {
    expect(PATH_COVERAGE_EXPAND).toBeLessThanOrEqual(0.15);
    const sampler = new TerrainSampler(loadPublicTerrain());
    const materials = createCampusMaterials();
    const solids = generateBuildings(world, materials, sampler, { detailed: false })
      .collisionFootprints;
    const surfaces = generateSurfaces(world, materials, sampler, solids);

    // Old Main east footway (2.5 m default): paved at 1.2 m off the
    // centerline, lawn at 2.2 m (the old 0.85 m grow paved out to 2.1 m).
    const east = world.paths.find((p) => p.id === 'w37861543')!;
    const [a, b] = [east.centerline[0]!, east.centerline[1]!];
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    const nx = -(b[1]! - a[1]!) / len;
    const nz = (b[0]! - a[0]!) / len;
    const mx = (a[0]! + b[0]!) / 2;
    const mz = (a[1]! + b[1]!) / 2;
    for (const side of [-1, 1]) {
      expect(surfaces.pavementOffsetAt(mx + nx * side * 1.2, mz + nz * side * 1.2)).toBeGreaterThan(0);
    }
    const lawnSides = [-1, 1].filter(
      (side) => surfaces.pavementOffsetAt(mx + nx * side * 2.2, mz + nz * side * 2.2) === 0,
    );
    expect(lawnSides.length).toBeGreaterThan(0);

    // Every shared footway node is paved all round (no flat-cap lawn wedge).
    const owners = new Map<string, Set<string>>();
    for (const p of world.paths) {
      if (pathSurfaceClass(p) === null) continue;
      for (const pt of p.centerline) {
        const key = `${Math.round(pt[0]! * 10)},${Math.round(pt[1]! * 10)}`;
        const set = owners.get(key) ?? new Set<string>();
        set.add(p.id.split('#')[0]!);
        owners.set(key, set);
      }
    }
    const skippedIds = new Set(surfaces.skipped.map((s) => s.id));
    let checked = 0;
    let wedges = 0;
    for (const p of world.paths) {
      if (skippedIds.has(p.id) || p.width < 2) continue;
      for (const pt of p.centerline) {
        const key = `${Math.round(pt[0]! * 10)},${Math.round(pt[1]! * 10)}`;
        if ((owners.get(key)?.size ?? 0) < 2) continue;
        checked++;
        const r = p.width / 2 - 0.15;
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2;
          const x = pt[0]! + Math.cos(ang) * r;
          const z = pt[1]! + Math.sin(ang) * r;
          if (surfaces.pavementOffsetAt(x, z) === 0) {
            wedges++;
            break;
          }
        }
      }
      if (checked > 1500) break;
    }
    expect(checked).toBeGreaterThan(300);
    // A few nodes sit against building walls (joins are skipped inside solids).
    expect(wedges / checked).toBeLessThan(0.03);

    // Crosswalk bars exist, sit on roads, just above the road surface.
    const bars = surfaces.group.getObjectByName('Crosswalks') as THREE.Mesh;
    expect(bars).toBeTruthy();
    expect(surfaces.counts.crosswalkBars).toBeGreaterThan(500);
    const pos = bars.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i += 211) {
      const lift = pos.getY(i) - sampler.sample(pos.getX(i), pos.getZ(i));
      expect(lift).toBeCloseTo(CROSSWALK_LIFT, 3);
    }

    surfaces.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    materials.dispose();
  });
});
