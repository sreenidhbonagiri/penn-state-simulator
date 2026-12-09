import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { validateWorldData } from '../src/data/loadWorldData';
import worldJson from '../public/data/world.json';
import { createArchitectureMaterials } from '../src/world/campus/architecture/MaterialPalette';
import { resolveBuildingStyle } from '../src/world/campus/architecture/StyleRegistry';
import { LANDMARK_BUILDERS } from '../src/world/campus/landmarks/LandmarkRegistry';
import {
  BJC_ARENA_PART,
  BJC_CANOPY_DEPTH,
  BJC_DOOR_RECESS,
  BJC_H,
  BJC_LOBES,
  bjcArenaRing,
  bjcBaseRing,
  bjcLobeFloor,
  createBryceJordanLandmark,
  lobeFrame,
  pointInRing,
} from '../src/world/campus/landmarks/BryceJordanCenter';
import { deckHeightAt } from '../src/world/walkDecks';

const world = validateWorldData(worldJson);
const outlineB = world.buildings.find((b) => b.id === 'w432216054')!;
const outline = outlineB.footprint.outer;
const parts = world.buildings.filter((b) => b.parentId === 'w432216054');
const arenaPart = parts.find((p) => p.id === BJC_ARENA_PART)!;

function build(ground = 0) {
  return createBryceJordanLandmark({
    building: outlineB,
    parts,
    style: resolveBuildingStyle(outlineB),
    groundY: ground,
    foundation: 1,
    materials: createArchitectureMaterials(),
    sampleGround: () => ground,
    data: world,
  });
}

describe('Bryce Jordan Center landmark', () => {
  it('is registered for the OSM outline and replaces its parts', () => {
    expect(LANDMARK_BUILDERS.w432216054?.name).toBe('Bryce Jordan Center');
    expect(arenaPart).toBeTruthy();
    expect(parts.length).toBe(9);
  });

  it('puts every entrance on the outline, opening outward, with the main one facing University Drive', () => {
    const centre = [646, -1331];
    for (const lobe of BJC_LOBES) {
      const f = lobeFrame(lobe, outline);
      const mid = f.at(f.length / 2, 0);
      // n points into the building.
      expect(f.n[0] * (centre[0]! - mid[0]) + f.n[1] * (centre[1]! - mid[1])).toBeGreaterThan(0);
      // Chord 20-24 m wide, ends on the OSM outline.
      expect(f.length).toBeGreaterThan(20);
      expect(f.length).toBeLessThan(24);
      // Canopy floor reaches out beyond the chord, not into the building.
      const floor = bjcLobeFloor(lobe, outline);
      const far = Math.min(...floor.map(([x, z]) => (x - lobe.a[0]) * f.n[0] + (z - lobe.a[1]) * f.n[1]));
      expect(far).toBeLessThan(-(lobe.main ? BJC_CANOPY_DEPTH.main : BJC_CANOPY_DEPTH.side) + 0.1);
    }
    const main = BJC_LOBES.filter((l) => l.main);
    expect(main.map((l) => l.id)).toEqual(['S']);
    // University Drive lies south (+z) of the arena: the main lobe opens that way.
    expect(lobeFrame(main[0]!, outline).n[1]).toBeLessThan(-0.9);
  });

  it('keeps the drum inside the brick base and the canopy floors outside the solid', () => {
    const { ring: base, doorEdges } = bjcBaseRing(outline);
    expect(doorEdges.every((i) => i >= 0)).toBe(true);
    const ring = bjcArenaRing(arenaPart.footprint.outer);
    for (const [x, z] of ring) expect(pointInRing(x, z, base)).toBe(true);
    for (const lobe of BJC_LOBES) {
      const f = lobeFrame(lobe, outline);
      // In front of the doors: open; just behind the glass: solid.
      for (let s = 2; s < f.length - 2; s += 2) {
        const open = f.at(s, BJC_DOOR_RECESS - 0.6);
        const solid = f.at(s, BJC_DOOR_RECESS + 0.6);
        expect(pointInRing(open[0], open[1], base)).toBe(false);
        expect(pointInRing(solid[0], solid[1], base)).toBe(true);
      }
    }
  });

  it('collides like the photos: walls and columns solid, the canopy walk open', () => {
    const r = build(0);
    expect(r.replaceOutlineCollision).toBe(true);
    const rings = r.extraCollision!;
    const solidAt = (x: number, z: number) => rings.some((ring) => pointInRing(x, z, ring));
    expect(solidAt(646, -1331)).toBe(true);
    for (const lobe of BJC_LOBES) {
      const f = lobeFrame(lobe, outline);
      const depth = lobe.main ? BJC_CANOPY_DEPTH.main : BJC_CANOPY_DEPTH.side;
      // Columns at 30% and 70% of the chord, near the canopy front.
      for (const s of [0.3, 0.7]) {
        const c = f.at(f.length * s, -(depth - 1.3));
        expect(solidAt(c[0], c[1])).toBe(true);
      }
      // A walk straight in down the middle is clear right up to the glass.
      for (let d = -depth - 4; d < BJC_DOOR_RECESS - 0.4; d += 0.25) {
        const p = f.at(f.length / 2, d);
        expect(solidAt(p[0], p[1])).toBe(false);
      }
      // The glass itself stops you.
      const g = f.at(f.length / 2, BJC_DOOR_RECESS + 0.3);
      expect(solidAt(g[0], g[1])).toBe(true);
    }
    // The canopy floors and plaza ramp are walk decks the player stands on.
    expect(r.walkDecks!.length).toBe(BJC_LOBES.length + 1);
    const main = lobeFrame(BJC_LOBES[0]!, outline);
    const under = main.at(main.length / 2, -2);
    expect(r.walkDecks!.some((d) => deckHeightAt(d, under[0], under[1]) !== null)).toBe(true);
  });

  it('keeps tree crowns off the roof, canopies and plaza, and the triangle budget modest', () => {
    const r = build(0);
    const ring = bjcArenaRing(arenaPart.footprint.outer);
    const clear = r.canopyClear!;
    expect(clear.length).toBe(BJC_LOBES.length + 2);
    for (const [x, z] of ring) expect(pointInRing(x, z, clear[0]!)).toBe(true);
    expect(r.triangleEstimate).toBeGreaterThan(5000);
    expect(r.triangleEstimate).toBeLessThan(60000);
  });

  it('stands at the photo heights: shallow roof inside a rim at 19-24.5 m, housings on top', () => {
    const r = build(0);
    r.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const byName = (name: string) => {
      const m = r.group.getObjectByName(name) as THREE.Mesh;
      m.geometry.computeBoundingBox();
      return m.geometry.boundingBox!;
    };
    box.setFromObject(r.group);
    const rim = byName('BJCRim');
    const roof = byName('BJCRoof');
    const housings = byName('BJCHousings');
    expect(rim.min.y).toBeCloseTo(BJC_H.rimBottom, 0);
    expect(roof.max.y - roof.min.y).toBeLessThan(BJC_H.domeRise + 0.6);
    expect(roof.max.y).toBeGreaterThan(BJC_H.rimTop + BJC_H.domeRise);
    expect(housings.max.y).toBeGreaterThan(roof.max.y + 2);
    // The broad roof spans the arena plan (OSM part ~123 x 127 m) plus the flared rim.
    expect(roof.max.x - roof.min.x).toBeGreaterThan(120);
    expect(roof.max.z - roof.min.z).toBeGreaterThan(120);
    expect(box.max.y).toBeLessThan(BJC_H.rimTop + BJC_H.domeRise + 5);
  });
});
