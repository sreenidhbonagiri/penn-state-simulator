import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { PitchedRoof, WorldData } from '../src/data/WorldData';
import { facadeVariantFor } from '../src/world/campus/architecture/PennStateFacades';
import { ARCHETYPE_ORDER, buildFacadeWalls } from '../src/world/campus/architecture/FacadeGeometry';
import { buildingEntrances } from '../src/world/campus/architecture/Entrances';
import { campusRoof } from '../src/world/campus/architecture/CampusRoofs';
import { planStreetSigns } from '../src/world/campus/StreetSigns';

const data = JSON.parse(readFileSync('public/data/world.json', 'utf8')) as WorldData;
const extra = JSON.parse(readFileSync('public/data/gis-surfaces.json', 'utf8')) as Pick<WorldData, 'buildings'>;
const roofs = JSON.parse(readFileSync('public/data/roof-details.json', 'utf8')).pitches as Record<string, PitchedRoof>;
const named = (name: string) => data.buildings.find(b => b.name === name)!;

describe('campus elevations', () => {
  it.each([
    ['Hamilton Hall', 'west_hall'], ['Pennypacker Hall', 'east_hall'], ['Ritner Hall', 'pollock_hall'],
    ['Rec Hall', 'rec_hall'], ['Sparks Building', 'classical'], ['Deike Building', 'pier_lab'],
    ['Schwab Auditorium', 'auditorium'], ['Willard Building', 'georgian_brick'],
  ])('keeps the design of %s stable across seeds and parts', (name, id) => {
    const b = named(name);
    const arch = facadeVariantFor(b);
    expect(arch.id).toEqual(id);
    expect(facadeVariantFor({ ...b, id: 'other', name: null, isPart: true }, b)).toEqual(arch);
    expect(facadeVariantFor({ ...b, building: 'roof' }, b).id).toBe('blank');
  });

  it('includes East stair glazing in the original wall batch with no overlapping masonry', () => {
    const b = named('Pennypacker Hall');
    const arch = facadeVariantFor(b);
    const geo = buildFacadeWalls(b.footprint, {
      baseY: 0, bottomY: -1, topY: 22, seed: 0, wallColor: new THREE.Color(arch.wall), archetype: arch,
    })!;
    const p = geo.getAttribute('aFcB');
    const ids = geo.getAttribute('aFcC');
    let width = 0, glass = 0;
    for (let i = 0; i < p.count; i += 6) {
      const w = Math.max(p.getZ(i + 1), p.getZ(i + 2)) - p.getZ(i);
      width += w;
      if (ARCHETYPE_ORDER[ids.getW(i)] === 'modern_glass') glass += w;
    }
    const ring = b.footprint.outer;
    const perimeter = ring.reduce((sum, a, i) => {
      const c = ring[(i + 1) % ring.length]!;
      return sum + Math.hypot(a[0]! - c[0]!, a[1]! - c[1]!);
    }, 0);
    expect(width).toBeCloseTo(perimeter, 2);
    expect(glass).toBeCloseTo(2 * arch.stairWidth!, 2);
    geo.dispose();
  });

  it('fits the three Schwab doors to the portico and preserves apartment roof coverage', () => {
    const doors = buildingEntrances('auditorium', named('Schwab Auditorium').footprint.outer, []);
    expect(doors).toHaveLength(3);
    const apartments = data.buildings.filter(b => b.building === 'apartments');
    expect(apartments.length).toBe(30);
    for (const b of apartments) expect(roofs[b.id]?.[0]).toBe('shingle');
  });

  it('keeps the pitched roofs finite, capped and in a single joinery material', () => {
    const mat = new THREE.MeshStandardMaterial();
    let triangles = 0;
    for (const [id, roof] of Object.entries(roofs)) {
      const b = [...data.buildings, ...extra.buildings].find(b => b.id === id)!;
      const mesh = campusRoof(roof, b.footprint.outer, 7, mat);
      const geo = mesh.geometry;
      geo.computeBoundingBox();
      expect(geo.boundingBox!.min.y).toBeCloseTo(7);
      expect(geo.boundingBox!.max.y).toBeLessThanOrEqual(7 + roof[1] + 0.001);
      const n = geo.getAttribute('position').count;
      expect(geo.getAttribute('aRM').count).toBe(n);
      expect(mesh.material).toBe(mat);
      triangles += n / 3;
      geo.dispose();
    }
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThan(16000);
    mat.dispose();
  });

  it('pairs the mapped Shortlidge and Curtin blades and skips blocked corners', () => {
    const options = { groundAt: () => 0, blocked: () => false };
    const posts = planStreetSigns(data.roads, options);
    const near = posts.filter(p => Math.hypot(p.x + 60.37, p.z + 604.72) < 19);
    expect(near).toHaveLength(1);
    expect(near[0]!.blades.map(b => b.name).sort()).toEqual(['Curtin Road', 'Shortlidge Road']);
    expect(planStreetSigns(data.roads, { ...options, onPavement: () => true })).toEqual([]);
    expect(planStreetSigns(data.roads, { ...options, blocked: () => true })).toEqual([]);
  });
});
