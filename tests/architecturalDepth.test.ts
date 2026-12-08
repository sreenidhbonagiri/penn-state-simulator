import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { WorldBuilding, WorldData } from '../src/data/WorldData';
import {
  ADDED_BUILDINGS,
  applyBuildingCorrections,
  fillPavingUnder,
  HUB_PORCH_PAVING,
  openHubPorch,
  REMOVED_TREES,
  removeListedTrees,
  isParkingDeck,
  removeDemolished,
} from '../src/data/campusCorrections';
import { applyRealisticHeights } from '../src/data/buildingHeights';
import { buildParapet, insetRingSafe } from '../src/world/campus/architecture/Parapet';
import { buildRoofPrisms } from '../src/world/campus/architecture/RoofEquipment';
import { facadeArchetypeIdFor } from '../src/world/campus/architecture/PennStateFacades';

function b(id: string, extra: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id,
    osmType: 'way',
    osmId: 1,
    name: null,
    building: 'university',
    height: 17.5,
    minHeight: 0,
    heightSource: 'building_type',
    levels: null,
    rawHeight: null,
    rawLevels: null,
    tags: { building: 'university' },
    isPart: false,
    parentId: null,
    hasParts: false,
    suppressExtrusion: false,
    footprint: { outer: [[0, 0], [20, 0], [20, 12], [0, 12]], holes: [] },
    ...extra,
  };
}

/** Every triangle's face normal, as unit vectors. */
function faceNormals(geo: THREE.BufferGeometry): THREE.Vector3[] {
  const p = geo.getAttribute('position');
  const idx = geo.index!;
  const out: THREE.Vector3[] = [];
  const a = new THREE.Vector3();
  const c = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(p, idx.getX(i));
    c.fromBufferAttribute(p, idx.getX(i + 1)).sub(a);
    d.fromBufferAttribute(p, idx.getX(i + 2)).sub(a);
    out.push(new THREE.Vector3().crossVectors(c, d).normalize());
  }
  return out;
}

describe('building corrections at the spring 2025 reference date', () => {
  const data = () =>
    ({ buildings: [b('psu:0806010', { height: 8 }), b('psu:0806011', { height: 22 }), b('w1')] }) as unknown as WorldData;

  it('drops the seasonal practice dome, adds the Calder Way deck and sets the soccer complex height', () => {
    const d = data();
    removeDemolished(d);
    applyBuildingCorrections(d);
    applyRealisticHeights(d);
    const ids = d.buildings.map((x) => x.id);
    expect(ids).not.toContain('psu:0806011');
    expect(ids).toContain('fix:calder-deck');
    const soccer = d.buildings.find((x) => x.id === 'psu:0806010')!;
    expect(soccer.height).toBe(9);
    expect(soccer.heightSource).toBe('explicit');
    // The type default (17.5 m) no longer applies; untouched buildings keep it.
    expect(d.buildings.find((x) => x.id === 'w1')!.height).toBe(17.5);
    const deck = d.buildings.find((x) => x.id === 'fix:calder-deck')!;
    expect(deck.height).toBeCloseTo(10.6);
    expect(isParkingDeck(deck)).toBe(true);
    expect(facadeArchetypeIdFor(deck)).toBe('parking_deck');
    // Applying twice does not duplicate the deck.
    applyBuildingCorrections(d);
    expect(d.buildings.filter((x) => x.id === 'fix:calder-deck')).toHaveLength(1);
  });

  it('draws the small untagged structure on the walk west of Steidle as one storey', () => {
    const d = { buildings: [b('w450237028', { height: 10 })] } as unknown as WorldData;
    applyBuildingCorrections(d);
    applyRealisticHeights(d);
    const kiosk = d.buildings[0]!;
    expect(kiosk.height).toBe(4.5);
    expect(kiosk.levels).toBe(1);
    expect(kiosk.heightSource).toBe('explicit');
  });

  it('fills the paving hole under the open CATA canopy at Pattee, and no other', () => {
    const ring = [[0, 0], [28, 0], [28, 2], [0, 2]];
    const other = [[50, 0], [52, 0], [52, 2], [50, 2]];
    const d = {
      buildings: [b('w1106942135', { footprint: { outer: ring, holes: [] } }), b('w2', { footprint: { outer: other, holes: [] } })],
      gisSurfaces: { polygons: [{ c: 'brick', o: [[-5, -5], [60, -5], [60, 8], [-5, 8]], h: [[...ring, ring[0]!].map((p) => [p[0]! + 0.02, p[1]!]), other] }] },
    } as unknown as WorldData;
    expect(fillPavingUnder(d)).toBe(1);
    expect(d.gisSurfaces!.polygons[0]!.h).toEqual([other]);
  });

  it('trims the HUB porch off its outline and paves the notch once', () => {
    const h = Math.hypot(0.681, 0.733);
    const xz = (a: number, c: number) => [(a * 0.681) / h + (c * 0.733) / h, (-a * 0.733) / h + (c * 0.681) / h];
    // Entrance wall at c -55.35 between a 208.5 and 219; the porch out to c -66.
    const outer = [xz(200, -54.5), xz(208.5, -54.5), xz(208.5, -55.35), xz(208.5, -66), xz(213, -66), xz(219, -66), xz(219, -55.35), xz(219, -54.5), xz(230, -54.5), xz(230, -20), xz(200, -20)];
    const d = { buildings: [b('w431712457', { footprint: { outer, holes: [] } })], gisSurfaces: { polygons: [] } } as unknown as WorldData;
    expect(openHubPorch(d)).toBe(3);
    expect(d.buildings[0]!.footprint.outer).toHaveLength(8);
    expect(d.gisSurfaces!.polygons).toHaveLength(1);
    expect(d.gisSurfaces!.polygons[0]).toMatchObject({ c: 'brick', o: HUB_PORCH_PAVING });
    expect(openHubPorch(d)).toBe(0);
    expect(d.gisSurfaces!.polygons).toHaveLength(1);
  });

  it('paves the HUB porch notch exactly where the baked brick plaza leaves it', async () => {
    const { readFileSync } = await import('node:fs');
    const gis = JSON.parse(readFileSync('public/data/gis-surfaces.json', 'utf8')) as { polygons: Array<{ c: string; o: number[][] }> };
    // The patch's notch edge (all but its last two points, on the entrance wall) is a run of one brick polygon's ring.
    const edge = HUB_PORCH_PAVING.slice(0, -2);
    const hit = gis.polygons.filter((p) => p.c === 'brick' && edge.every((q) => p.o.some((v) => Math.hypot(v[0]! - q[0]!, v[1]! - q[1]!) < 0.01)));
    expect(hit).toHaveLength(1);
  });

  it('takes out the line of LiDAR trees at the ECoRE east corner, and nothing else', async () => {
    const { readFileSync } = await import('node:fs');
    const lidar = JSON.parse(readFileSync('public/data/lidar-heights.json', 'utf8')) as { treetops: Array<[number, number, number, number]> };
    // Every listed tree is a real tree top in the survey (so a re-run that moves them shows up here).
    for (const t of REMOVED_TREES) expect(lidar.treetops.some((v) => Math.hypot(v[0] - t.x, v[1] - t.z) < 0.01)).toBe(true);
    const d = {
      buildings: [],
      trees: [{ x: -611.2, z: 401.1 }, { x: -600, z: 380 }],
      lidar: { treetops: lidar.treetops.map((v) => [...v]) },
    } as unknown as WorldData;
    expect(removeListedTrees(d)).toBe(REMOVED_TREES.length + 1);
    expect(d.lidar!.treetops).toHaveLength(lidar.treetops.length - REMOVED_TREES.length);
    expect(d.trees).toEqual([{ x: -600, z: 380 }]);
    // The nearest survey tree left is well clear of the corner.
    const nearest = Math.min(...d.lidar!.treetops.map((v) => Math.hypot(v[0] + 615, v[1] - 396)));
    expect(nearest).toBeGreaterThan(10);
  });

  it('places the deck against the Elliott Building, about 41 m by 23.5 m', () => {
    const o = ADDED_BUILDINGS[0]!.footprint.outer;
    const len = (i: number, j: number) => Math.hypot(o[j]![0]! - o[i]![0]!, o[j]![1]! - o[i]![1]!);
    expect(len(0, 1)).toBeCloseTo(41, 0);
    expect(len(1, 2)).toBeCloseTo(23.5, 0);
    // First corner at the Elliott Building's west corner (OSM w66093711).
    expect(Math.hypot(o[0]![0]! + 93.3, o[0]![1]! - 490.9)).toBeLessThan(0.6);
  });
});

describe('flat-roof parapets', () => {
  it('lowers the roof inside a rim whose inner faces look at the roof', () => {
    const fp = { outer: [[0, 0], [20, 0], [20, 12], [0, 12]], holes: [] };
    const p = buildParapet(fp, 15, 0.9, 0.3)!;
    expect(p).not.toBeNull();
    expect(p.roofY).toBeCloseTo(14.1);
    const lidY = p.lid.getAttribute('position');
    for (let i = 0; i < lidY.count; i++) expect(lidY.getY(i)).toBeCloseTo(14.1);
    // Inner faces point toward the centre (10, 6).
    const pos = p.inner.getAttribute('position');
    const idx = p.inner.index!;
    faceNormals(p.inner).forEach((n, t) => {
      const v = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(t * 3));
      const toCentre = new THREE.Vector3(10 - v.x, 0, 6 - v.z);
      expect(n.dot(toCentre)).toBeGreaterThan(0);
      expect(Math.abs(n.y)).toBeLessThan(1e-6);
    });
  });

  it('refuses outlines that would fold when inset, and courtyards', () => {
    // A 0.4 m wide fin turns inside out under a 0.3 m inset from both sides.
    expect(insetRingSafe([[0, 0], [10, 0], [10, 4], [12, 4], [12, 4.4], [10, 4.4], [10, 10], [0, 10]], 0.3)).toBeNull();
    expect(insetRingSafe([[0, 0], [10, 0], [10, 10], [0, 10]], 0.3)).not.toBeNull();
    const withHole = { outer: [[0, 0], [30, 0], [30, 30], [0, 30]], holes: [[[10, 10], [20, 10], [20, 20], [10, 20]]] };
    expect(buildParapet(withHole, 12, 0.9, 0.3)).toBeNull();
  });
});

describe('OPP rooftop equipment prisms', () => {
  it('stands each item on the roof (or on what it sits on) with outward sides and an upward top', () => {
    const geo = buildRoofPrisms(
      [
        [1.6, 0, [[0, 0], [3, 0], [3, 2], [0, 2]]],
        [0.9, 4, [[10, 10], [10, 11], [11, 11], [11, 10]]], // clockwise ring, on a penthouse
      ],
      20,
    )!;
    const p = geo.getAttribute('position');
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < p.count; i++) {
      minY = Math.min(minY, p.getY(i));
      maxY = Math.max(maxY, p.getY(i));
    }
    expect(minY).toBeCloseTo(20);
    expect(maxY).toBeCloseTo(24.9);
    const idx = geo.index!;
    faceNormals(geo).forEach((n, t) => {
      const v = new THREE.Vector3().fromBufferAttribute(p, idx.getX(t * 3));
      const centre = v.x < 5 ? new THREE.Vector3(1.5, v.y, 1) : new THREE.Vector3(10.5, v.y, 10.5);
      if (Math.abs(n.y) > 0.5) expect(n.y).toBeGreaterThan(0);
      else expect(n.dot(v.clone().sub(centre))).toBeGreaterThan(0);
    });
  });
});
