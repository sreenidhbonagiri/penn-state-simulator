import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { WorldPathLike } from '../src/data/WorldData';
import { GRASS_CELL, GrassField } from '../src/world/campus/GrassField';
import { LAMP_SPACING, planStreetFurniture } from '../src/world/campus/StreetFurniture';
import { horizonHeight } from '../src/world/horizon';

describe('blade grass', () => {
  it('grows on lawn but never on pavement, and follows the viewer', () => {
    // A 2 m strip of "pavement" along x = 0.
    const grass = new GrassField({
      groundAt: () => 0,
      blocked: (x) => Math.abs(x) < 1,
      color: 0x5f9a3c,
    });
    grass.update(0, 0, 0, 10_000);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    let shown = 0;
    for (let i = 0; i < grass.mesh.count; i++) {
      grass.mesh.getMatrixAt(i, m);
      if (m.elements[5] === 0) continue; // hidden slot
      p.setFromMatrixPosition(m);
      expect(Math.abs(p.x)).toBeGreaterThanOrEqual(1);
      shown += 1;
    }
    // Tufts grow in clumps with lawn showing between them: a good share of
    // the slots, but not an even carpet.
    expect(shown).toBeGreaterThan(grass.mesh.count * 0.4);
    expect(shown).toBeLessThan(grass.mesh.count * 0.8);
    // Moving one cell refills only the cells that scrolled into range.
    expect(grass.update(GRASS_CELL, 0, 0, 10_000)).toBe(14);
    grass.dispose();
  });
});

describe('street furniture', () => {
  const path = {
    id: 'p1',
    osmId: 42,
    highway: 'footway',
    width: 2,
    tags: {},
    centerline: [[0, 0], [200, 0]],
  } as unknown as WorldPathLike;

  it('spaces lamps along a footway on the lawn beside it, facing the walk', () => {
    const placed = planStreetFurniture({ paths: [path] }, {
      groundAt: () => 0,
      blocked: () => false,
      onPavement: (_x, z) => Math.abs(z) < 1,
    });
    const lamps = placed.filter((p) => p.kind === 'lamp');
    expect(lamps.length).toBeGreaterThanOrEqual(Math.floor(200 / LAMP_SPACING) - 1);
    for (const lamp of lamps) expect(Math.abs(lamp.z)).toBeGreaterThan(1);
    const benches = placed.filter((p) => p.kind === 'bench');
    expect(benches.length).toBeGreaterThan(0);
    // Benches sit opposite the lamps and face the path (local +Z toward it).
    for (const b of benches) {
      expect(Math.sign(b.z)).toBe(-Math.sign(lamps[0]!.z));
      expect(Math.cos(b.yaw) * Math.sign(-b.z)).toBeGreaterThan(0.99);
    }
  });

  it('skips crossings and anything inside buildings', () => {
    const crossing = { ...path, tags: { footway: 'crossing' } } as WorldPathLike;
    expect(planStreetFurniture({ paths: [crossing] }, { groundAt: () => 0, blocked: () => false })).toEqual([]);
    expect(planStreetFurniture({ paths: [path] }, { groundAt: () => 0, blocked: () => true })).toEqual([]);
  });
});

describe('horizon', () => {
  it('raises Mount Nittany and Tussey Ridge well above the valley floor', () => {
    expect(horizonHeight(5200, -3300)).toBeGreaterThan(220); // Mount Nittany crest
    expect(horizonHeight(2500, 4300)).toBeGreaterThan(250); // Tussey Ridge
    expect(horizonHeight(0, 0)).toBeLessThan(40); // campus valley
  });
});
