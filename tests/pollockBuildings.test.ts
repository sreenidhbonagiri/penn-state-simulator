import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { WorldData } from '../src/data/WorldData';
import { buildingEntrances, collectPathEnds, isEntranceBay } from '../src/world/campus/architecture/Entrances';
import { floorLayout } from '../src/world/campus/architecture/FacadeGeometry';
import { facadeVariantFor } from '../src/world/campus/architecture/PennStateFacades';
import { pollockRoof } from '../src/world/campus/architecture/PollockRoofs';

const world = JSON.parse(readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8')) as WorldData;
const ends = collectPathEnds(world.paths);

describe('Pollock Road elevations', () => {
  it.each([
    ['w37094461', 'mcallister', 3, ['fanlight']],
    ['w431740625', 'osmond', 2, ['lab', 'lab']],
    ['w431740622', 'davey', 5, ['portico']],
    ['w431943795', 'old_botany', 2, ['classic']],
  ] as const)('fits %s to its mapped footprint and window rows', (id, expected, rows, fronts) => {
    const building = world.buildings.find(b => b.id === id)!;
    const arch = facadeVariantFor(building);
    expect(arch.id).toBe(expected);
    const height = building.height - arch.roofRise;
    const layout = floorLayout(arch, height, building.levels);
    expect(layout.groundH + (rows - 1) * layout.floorH).toBeCloseTo(height - 0.6);
    const ring = building.footprint.outer;
    const doors = buildingEntrances(arch.id, ring, ends);
    expect(doors.length).toBeLessThanOrEqual(3);
    expect(doors.slice(0, fronts.length).map(d => d.kind)).toEqual(fronts);
    if (arch.id === 'mcallister' || arch.id === 'davey') {
      const { x, z } = doors[0]!.spec;
      expect(isEntranceBay(arch.id, x, z)).toBe(true);
    }
    if (arch.id === 'mcallister' || arch.id === 'old_botany') {
      const mat = new THREE.MeshStandardMaterial();
      const mesh = pollockRoof(arch.id, height, arch.roofRise, mat);
      const box = new THREE.Box3().setFromObject(mesh);
      expect(box.min.y).toBeCloseTo(height);
      expect(box.max.y).toBeCloseTo(building.height, 0);
      const geo = mesh.geometry;
      const n = geo.getAttribute('position').count;
      expect(geo.getAttribute('aRM').count).toBe(n);
      expect(geo.getAttribute('color').count).toBe(n);
      expect(n / 3).toBeLessThan(500);
      geo.dispose();
      mat.dispose();
    }
  });
});
