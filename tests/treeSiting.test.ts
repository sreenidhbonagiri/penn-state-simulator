import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BuildingClearance } from '../src/world/campus/BuildingClearance';
import { MIN_TRIM, crownFit, siteTree, type SitingContext, type TrunkSurface } from '../src/world/campus/treeSiting';

/** A box building: x0..x1, z0..z1, y0..y1 (walls, roof and soffit as real triangles). */
function box(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): THREE.Mesh {
  const geo = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return new THREE.Mesh(geo);
}

function scene(...meshes: THREE.Mesh[]): BuildingClearance {
  const g = new THREE.Group();
  for (const m of meshes) g.add(m);
  return BuildingClearance.fromObject(g);
}

/** Flat ground; a 20 m deep, 12 m tall building at x 0..20; a 3 m walk along x -3..0. */
function ctxWith(clearance: BuildingClearance, surface?: (x: number, z: number) => TrunkSurface): SitingContext {
  return {
    clearance,
    ground: () => 0,
    surface:
      surface ??
      ((x) => (x >= 0 && x <= 20 ? 'building' : x >= -3 && x < 0 ? 'walk' : 'ground')),
  };
}

// A street tree: crown from 3 m to 11 m, 3.5 m wide each way.
const crown = { radius: 3.5, bottom: 3, top: 11 };

describe('tree siting', () => {
  const tall = scene(box(0, 20, -30, 30, 0, 12));

  it('drops a trunk outside the footprint whose crown clips the wall', () => {
    // Trunk 1 m from the wall: a 3.5 m crown cannot be trimmed to fit.
    expect(crownFit(tall, -1, 0, 0, crown)).toBeLessThan(MIN_TRIM);
    const filler = siteTree('filler', -1, 0, crown, ctxWith(tall, (x) => (x >= 0 ? 'building' : 'ground')));
    expect(filler).toEqual({ action: 'remove', reason: 'crown clips a building' });
    // A surveyed tree 2 m out with a 6.5 m crown: trimming or a 1.5 m shift
    // cannot clear the wall, so it is not left growing into it.
    expect(siteTree('lidar', -2, 0, { ...crown, radius: 6.5 }, ctxWith(tall, (x) => (x >= 0 ? 'building' : 'ground')))).toEqual({
      action: 'remove',
      reason: 'crown clips a building',
    });
  });

  it('keeps a mapped sidewalk tree whose crown clears the building', () => {
    // In a tree pit on the walk, 1.5 m from the wall, with a narrow 1.4 m crown.
    const site = siteTree('osm', -1.5, 0, { ...crown, radius: 1.4 }, ctxWith(tall));
    expect(site).toEqual({ action: 'keep', x: -1.5, z: 0, spread: 1 });
  });

  it('trims a surveyed crown back from a wall when most of it fits', () => {
    const site = siteTree('lidar', -3.2, 0, crown, ctxWith(tall, () => 'ground'));
    expect(site.action).toBe('trim');
    if (site.action === 'trim') {
      expect(site.spread).toBeGreaterThanOrEqual(MIN_TRIM);
      expect(site.spread).toBeLessThan(1);
    }
  });

  it('lets a crown spread over a low roof it clears', () => {
    // A 2.5 m single-storey wing: the crown starts at 3 m, above its roof.
    const low = scene(box(0, 20, -30, 30, 0, 2.5));
    expect(crownFit(low, -1, 0, 0, crown)).toBeGreaterThanOrEqual(1);
    expect(siteTree('filler', -1, 0, crown, ctxWith(low, () => 'ground')).action).toBe('keep');
  });

  it('drops a tree whose crown would grow into a cantilever overhead', () => {
    // Soffit at 8 m over open ground (nothing below it to stand on).
    const cantilever = scene(box(-10, 10, -10, 10, 8, 14));
    const site = siteTree('osm', 0, 0, crown, ctxWith(cantilever, () => 'ground'));
    expect(site.action).toBe('remove');
    // A small tree that stays under the soffit is fine.
    expect(siteTree('osm', 0, 0, { radius: 2, bottom: 2.5, top: 7 }, ctxWith(cantilever, () => 'ground')).action).toBe('keep');
  });

  it('never stands a trunk in a road, but keeps a planted island inside one', () => {
    const open = scene();
    // Road x -10..10, with a planted island at x -1..1; verge beyond.
    const surface = (x: number): TrunkSurface => (Math.abs(x) <= 1 ? 'planted' : Math.abs(x) <= 10 ? 'vehicle' : 'ground');
    const ctx = ctxWith(open, surface);
    expect(siteTree('osm', 0.5, 0, crown, ctx).action).toBe('keep');
    expect(siteTree('filler', 5, 0, crown, ctx)).toEqual({ action: 'remove', reason: 'trunk on a road or car park' });
    // A surveyed point 1.5 m into the road edge moves onto the verge.
    const moved = siteTree('lidar', 8.6, 0, crown, ctx);
    expect(moved.action).toBe('move');
    if (moved.action === 'move') expect(surface(moved.x)).not.toBe('vehicle');
    expect(siteTree('lidar', 5, 0, crown, ctx).action).toBe('remove');
  });

  it('reads distance only within the asked height band', () => {
    const c = scene(box(0, 10, 0, 10, 0, 6));
    expect(c.distance(-2, 5, 1, 2, 5)).toBeCloseTo(2, 5);
    expect(c.distance(-2, 5, 7, 9, 5)).toBe(Infinity);
    expect(c.distance(5, 5, 7, 9, 5)).toBe(Infinity);
    expect(c.distance(5, 5, 5, 7, 5)).toBe(0);
  });
});
