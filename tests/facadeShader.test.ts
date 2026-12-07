import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { RingPolygon, WorldBuilding } from '../src/data/WorldData';
import {
  ARCHETYPE_ORDER,
  buildFacadeWalls,
  buildFootprintLid,
  floorLayout,
  wallColorFor,
  wallRuns,
} from '../src/world/campus/architecture/FacadeGeometry';
import {
  FACADE_ARCHETYPES,
  facadeArchetypeIdFor,
} from '../src/world/campus/architecture/PennStateFacades';

// 20 m x 10 m box, clockwise in local XZ like the OSM bake.
const box: RingPolygon = {
  outer: [
    [0, 0],
    [0, 10],
    [20, 10],
    [20, 0],
  ],
  holes: [],
} as unknown as RingPolygon;

function building(partial: Partial<WorldBuilding>): WorldBuilding {
  return {
    id: 'w1',
    name: null,
    building: 'university',
    height: 12,
    minHeight: 0,
    levels: null,
    tags: {},
    isPart: false,
    parentId: null,
    footprint: box,
    ...partial,
  } as unknown as WorldBuilding;
}

describe('façade wall geometry', () => {
  const arch = FACADE_ARCHETYPES.georgian_brick;
  const geo = buildFacadeWalls(box, {
    bottomY: -1,
    baseY: 0,
    topY: 12,
    archetype: arch,
    seed: 0.5,
    wallColor: wallColorFor(arch, 0.5),
  })!;

  it('emits one quad per wall with outward normals and front faces outside', () => {
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    expect(pos.count).toBe(4 * 6);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let t = 0; t < pos.count; t += 3) {
      a.fromBufferAttribute(pos, t);
      b.fromBufferAttribute(pos, t + 1);
      c.fromBufferAttribute(pos, t + 2);
      const face = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
      const n = new THREE.Vector3().fromBufferAttribute(nor, t);
      // Winding agrees with the normal, and the normal points away from the centre.
      expect(face.dot(n)).toBeGreaterThan(0.99);
      const mid = a.clone().add(b).add(c).divideScalar(3);
      expect(n.x * (mid.x - 10) + n.z * (mid.z - 5)).toBeGreaterThan(0);
    }
  });

  it('carries the storey, bay and run data the shader reads', () => {
    const fcA = geo.getAttribute('aFcA');
    const fcB = geo.getAttribute('aFcB');
    const fcC = geo.getAttribute('aFcC');
    expect(fcA.getX(0)).toBeCloseTo(arch.floorH);
    expect(fcA.getY(0)).toBeCloseTo(arch.bay);
    expect(fcB.getX(0)).toBe(0); // baseY
    expect(fcB.getY(0)).toBe(12); // topY
    expect(fcC.getW(0)).toBe(ARCHETYPE_ORDER.indexOf('georgian_brick'));
    // u spans each wall run: run lengths are 10 or 20 m.
    const runLens = new Set<number>();
    for (let i = 0; i < fcB.count; i++) runLens.add(Math.round(fcB.getW(i)));
    expect([...runLens].sort((x, y) => x - y)).toEqual([10, 20]);
  });

  it('gives courtyard walls normals that face into the courtyard', () => {
    const court = {
      outer: box.outer,
      holes: [[
        [5, 3],
        [15, 3],
        [15, 7],
        [5, 7],
      ]],
    } as unknown as RingPolygon;
    const g = buildFacadeWalls(court, {
      bottomY: 0,
      baseY: 0,
      topY: 8,
      archetype: arch,
      seed: 0,
      wallColor: new THREE.Color(1, 1, 1),
    })!;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    // The last 4 quads are the courtyard ring: normals point toward (10, 5).
    for (let i = pos.count - 24; i < pos.count; i++) {
      const toCentre = new THREE.Vector2(10 - pos.getX(i), 5 - pos.getZ(i));
      expect(nor.getX(i) * toCentre.x + nor.getZ(i) * toCentre.y).toBeGreaterThan(0);
    }
  });

  it('merges nearly straight edges into one run so curved walls keep one rhythm', () => {
    const arc: number[][] = [];
    for (let i = 0; i <= 8; i++) {
      const t = (i / 8) * (Math.PI / 2);
      arc.push([Math.cos(t) * 30, Math.sin(t) * 30]);
    }
    arc.push([0, 0]);
    const runs = wallRuns(arc);
    const curved = runs.filter((r) => r.index < 8);
    expect(new Set(curved.map((r) => r.runLen.toFixed(3))).size).toBe(1);
    expect(curved[0]!.runLen).toBeGreaterThan(45);
  });

  it('fits tagged storeys to the wall height', () => {
    const tall = floorLayout(FACADE_ARCHETYPES.midcentury_brick, 30, 10);
    expect(tall.groundH + 9 * tall.floorH).toBeLessThanOrEqual(30);
    expect(tall.floorH).toBeGreaterThan(2.6);
    // Ten floors of windows: one per storey, no cap.
    expect(Math.floor((30 - tall.groundH) / tall.floorH) + 1).toBe(10);
    expect(floorLayout(FACADE_ARCHETYPES.blank, 12).floorH).toBe(0);
  });

  it('lids face up over the footprint, and undersides face down', () => {
    const up = buildFootprintLid(box, 12, 'up')!;
    const down = buildFootprintLid(box, 3, 'down')!;
    up.computeBoundingBox();
    expect(up.boundingBox!.min.z).toBeCloseTo(0);
    expect(up.boundingBox!.max.z).toBeCloseTo(10);
    const tri = (g: THREE.BufferGeometry) => {
      const p = g.getAttribute('position');
      const i = g.index!;
      const a = new THREE.Vector3().fromBufferAttribute(p, i.getX(0));
      const b = new THREE.Vector3().fromBufferAttribute(p, i.getX(1));
      const c = new THREE.Vector3().fromBufferAttribute(p, i.getX(2));
      return new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)).normalize().y;
    };
    expect(tri(up)).toBeGreaterThan(0.99);
    expect(tri(down)).toBeLessThan(-0.99);
  });
});

describe('Penn State façade archetypes', () => {
  it('picks archetypes from names, materials and types', () => {
    expect(facadeArchetypeIdFor(building({ name: 'Westgate Building' }))).toBe('modern_glass');
    expect(facadeArchetypeIdFor(building({ name: 'Eisenhower Parking Deck', tags: { 'building:material': 'brick' } }))).toBe('parking_deck');
    expect(facadeArchetypeIdFor(building({ building: 'parking' }))).toBe('parking_deck');
    expect(facadeArchetypeIdFor(building({ name: 'Steam Plant' }))).toBe('utility');
    expect(facadeArchetypeIdFor(building({ tags: { 'building:material': 'stone' } }))).toBe('limestone_hall');
    expect(facadeArchetypeIdFor(building({ building: 'dormitory', height: 30 }))).toBe('midcentury_brick');
    expect(facadeArchetypeIdFor(building({ building: 'dormitory', height: 14 }))).toBe('georgian_brick');
    expect(facadeArchetypeIdFor(building({ building: 'greenhouse' }))).toBe('greenhouse');
    expect(facadeArchetypeIdFor(building({ building: 'roof' }))).toBe('blank');
  });

  it('lets building parts follow their outline', () => {
    const parent = building({ id: 'w9', name: 'Westgate Building' });
    const part = building({ id: 'w10', isPart: true, parentId: 'w9' });
    expect(facadeArchetypeIdFor(part, parent)).toBe('modern_glass');
  });

  it('keeps most unknown academic buildings in red brick', () => {
    let brick = 0;
    for (let i = 0; i < 400; i++) {
      const id = facadeArchetypeIdFor(building({ id: `w${i}`, height: 12 }));
      if (id === 'georgian_brick' || id === 'midcentury_brick') brick += 1;
    }
    expect(brick / 400).toBeGreaterThan(0.6);
  });
});
