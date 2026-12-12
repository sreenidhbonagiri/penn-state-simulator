import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { loadPublicTerrain } from './helpers/loadTerrain';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import {
  createConformedPolygonGeometry,
  createDrapedSurfaceGeometry,
} from '../src/world/campus/ringGeometry';
import {
  GIS_CLASS_STYLE,
  buildGisLineGeometry,
  gisLift,
  pavePolygon,
  sidewalkAxis,
} from '../src/world/campus/GisSurfaces';
import { attachGisSurfaces } from '../src/data/loadWorldData';
import type { GisSurfaces, RingPolygon, WorldData } from '../src/data/WorldData';

const gis = JSON.parse(
  readFileSync(new URL('../public/data/gis-surfaces.json', import.meta.url), 'utf8'),
) as GisSurfaces;

function xzArea(geo: THREE.BufferGeometry): { area: number; tris: number; down: number } {
  const p = geo.getAttribute('position');
  let area = 0;
  let down = 0;
  for (let i = 0; i < p.count; i += 3) {
    const ax = p.getX(i + 1) - p.getX(i);
    const az = p.getZ(i + 1) - p.getZ(i);
    const bx = p.getX(i + 2) - p.getX(i);
    const bz = p.getZ(i + 2) - p.getZ(i);
    const cy = az * bx - ax * bz; // y of cross(a, b)
    area += Math.abs(cy) / 2;
    if (cy < -1e-9) down += 1;
  }
  return { area, tris: p.count / 3, down };
}

function ringArea(r: number[][]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  return Math.abs(a) / 2;
}

describe('PSU GIS ground surfaces', () => {
  const sampler = new TerrainSampler(loadPublicTerrain());

  it('conforms polygons per terrain cell: same area, faces up, on the terrain plane, fewer triangles', () => {
    // A sample of real sidewalk, road and bed polygons (with holes where present).
    const sample = gis.polygons
      .filter((p) => ['concrete', 'road', 'bed', 'parking'].includes(p.c))
      .filter((_, i) => i % 37 === 0)
      .slice(0, 60);
    expect(sample.length).toBeGreaterThan(20);
    let oldTris = 0;
    let newTris = 0;
    for (const p of sample) {
      const poly: RingPolygon = { outer: p.o, holes: p.h ?? [] };
      const expected = ringArea(p.o) - (p.h ?? []).reduce((s, h) => s + ringArea(h), 0);
      const geo = createConformedPolygonGeometry(poly, sampler, 0.05)!;
      expect(geo).toBeTruthy();
      const m = xzArea(geo);
      expect(m.down).toBe(0);
      expect(Math.abs(m.area - expected)).toBeLessThan(Math.max(0.05, expected * 0.002));
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i += 7) {
        // Centroid of each face sits on the terrain + lift (planar per cell).
        const t = i - (i % 3);
        const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
        const cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
        const cy = (pos.getY(t) + pos.getY(t + 1) + pos.getY(t + 2)) / 3;
        expect(Math.abs(cy - (sampler.sample(cx, cz) + 0.05))).toBeLessThan(0.002);
      }
      newTris += m.tris;
      const old = createDrapedSurfaceGeometry(poly, sampler, 0.05, 1.0, { conformToTerrain: true });
      if (old) oldTris += old.getAttribute('position').count / 3;
    }
    expect(newTris).toBeLessThan(oldTris * 0.6);
  });

  it('orders classes so paving always beats land cover and paint beats paving', () => {
    const order = gis.classOrder;
    const lift = (c: string) => gisLift(c, order);
    for (const c of order) expect(GIS_CLASS_STYLE[c], c).toBeTruthy();
    expect(lift('concrete')).toBeGreaterThan(lift('bed'));
    expect(lift('concrete')).toBeGreaterThan(lift('synthetic_turf'));
    expect(lift('road')).toBeGreaterThan(lift('brick'));
    expect(lift('paint_white')).toBeGreaterThan(lift('road'));
    expect(lift('curb')).toBeGreaterThan(lift('road') + 0.1);
    // Natural sports grass and paint let the grass layer show; pavement does not.
    expect(GIS_CLASS_STYLE.sports_grass!.blocksGrass).toBe(false);
    expect(GIS_CLASS_STYLE.concrete!.blocksGrass).toBe(true);
    // Distinct lifts inside a band (no coplanar overlaps).
    const lifts = order.map(lift);
    expect(new Set(lifts.map((l) => l.toFixed(5))).size).toBe(lifts.length);
  });

  it('bakes the expected PSU layers around campus', () => {
    const count = (c: string) => gis.polygons.filter((p) => p.c === c).length;
    expect(count('concrete')).toBeGreaterThan(1000);
    expect(count('road')).toBeGreaterThan(50);
    expect(count('parking')).toBeGreaterThan(100);
    expect(count('court_blue') + count('court_green')).toBeGreaterThan(20);
    expect(count('track_red')).toBeGreaterThan(3);
    expect(gis.lines.filter((l) => l.c === 'stripe_white').length).toBeGreaterThan(5000);
    expect(gis.suppress.roads.length).toBeGreaterThan(100);
  });

  it('draws painted lines as upward quads on the surface', () => {
    const geo = buildGisLineGeometry([{ c: 'stripe_white', w: 0.1, p: [[0, 0], [5, 0], [5, 4]] }], 'stripe_white', () => 1)!;
    const m = xzArea(geo);
    expect(m.down).toBe(0);
    expect(m.area).toBeCloseTo(0.1 * 5 + 0.1 * 4, 2);
    expect(buildGisLineGeometry([], 'stripe_white', () => 0)).toBeNull();
  });

  it('attaches the bake to world data, adding official buildings OSM lacks once', () => {
    const data = { buildings: [], roads: [], paths: [] } as unknown as WorldData;
    attachGisSurfaces(data, gis);
    expect(data.gisSurfaces?.polygons.length).toBe(gis.polygons.length);
    const names = data.buildings.map((b) => b.name);
    expect(names).toContain('Indoor Practice Structure');
    expect(names).toContain('East Classroom Building');
    expect(data.buildings.every((b) => b.id.startsWith('psu:') && b.height > 0)).toBe(true);
    const n = data.buildings.length;
    attachGisSurfaces(data, gis);
    expect(data.buildings.length).toBe(n);
  });

  it('keeps the OSM world file free of PSU-derived features', () => {
    const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8')) as WorldData;
    expect(world.buildings.some((b) => b.id.startsWith('psu:'))).toBe(false);
  });
});

describe('surveyed pavement', () => {
  it('retains distinct stone finishes without changing the walkway class', () => {
    const finishes = new Set(gis.polygons.filter(p => p.c === 'pavers').map(p => p.m));
    for (const finish of ['bluestone', 'flagstone', 'granite', 'concrete']) expect(finishes.has(finish)).toBe(true);
  });

  it('orients bond along the long edge and leaves the terrain vertices untouched', () => {
    const ring = [[0, 0], [1, 0], [1, 10], [0, 10]];
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.Float32BufferAttribute([0, 1, 0, 1, 2, 0, 1, 3, 10], 3);
    geo.setAttribute('position', pos);
    pavePolygon(geo, ring, true);
    const brick = geo.getAttribute('color');
    expect(brick.normalized).toBe(true);
    expect(geo.getAttribute('uv').getX(2)).toBeCloseTo(10);
    pavePolygon(geo, ring, false, 'bluestone');
    expect(geo.getAttribute('uv').getX(2)).toBeCloseTo(3.4);
    expect(geo.getAttribute('color').getZ(0)).toBeGreaterThan(brick.getZ(0));
    expect(Array.from(pos.array)).toEqual([0, 1, 0, 1, 2, 0, 1, 3, 10]);
    geo.dispose();
  });

  it('only cuts transverse joints on narrow straight walks', () => {
    expect(sidewalkAxis([[0, 0], [10, 0], [10, 2], [0, 2]])).toEqual([[0, 0], [1, 0]]);
    expect(sidewalkAxis([[0, 0], [10, 0], [10, 10], [0, 10]])).toBeUndefined();
  });
});
