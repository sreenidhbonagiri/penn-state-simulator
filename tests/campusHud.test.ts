import { describe, expect, it } from 'vitest';
import { formatEasternTime } from '../src/ui/CampusClock';
import { AREA_EXIT_MARGIN, AREA_REANNOUNCE_S, AreaTracker, buildAreaZones, zoneContains } from '../src/game/AreaTracker';
import { mapLayerForClass, shortBuildingLabel } from '../src/ui/map/mapStyle';
import { buildMapIndex, MAP_TILE, screenToWorld, tileKey, worldToScreen } from '../src/ui/map/MapRenderer';
import { northMarkerOffset } from '../src/ui/MiniMap';
import type { WorldData } from '../src/data/WorldData';

const square = (x0: number, z0: number, s: number) => [
  [x0, z0],
  [x0 + s, z0],
  [x0 + s, z0 + s],
  [x0, z0 + s],
];

function building(id: string, name: string, ring: number[][]) {
  return { id, name, isPart: false, parentId: null, footprint: { outer: ring, holes: [] } };
}

const data = {
  buildings: [
    building('A', 'Alpha Building', square(0, 0, 20)),
    building('B', 'Beta Hall', square(300, 0, 20)),
    building('C', 'Commons', square(600, 0, 10)),
  ],
  areas: [{ id: 'L', kind: 'grass', name: 'Alpha Lawn', tags: {}, polygon: { outer: square(0, 40, 30), holes: [] } }],
} as unknown as Pick<WorldData, 'buildings' | 'areas'>;

const defs = [
  { id: 'alpha', title: 'Alpha', subtitle: 'a', buildings: ['A'], areas: ['L'] },
  { id: 'beta', title: 'Beta', subtitle: 'b', buildings: ['B'], pad: 5 },
  { id: 'halls', title: 'Halls', subtitle: 'c', circle: { around: ['C'], radius: 50 } },
  { id: 'inside', title: 'Commons', subtitle: 'd', buildings: ['C'], pad: 2 },
  { id: 'gone', title: 'Missing', subtitle: 'e', buildings: ['nope'] },
];

describe('Eastern clock', () => {
  it('shows EST in winter and EDT in summer, 12-hour', () => {
    const winter = formatEasternTime(new Date('2026-12-07T23:47:00Z'));
    expect(winter).toMatchObject({ time: '6:47 PM', zone: 'EST', weekday: 'Mon' });
    const summer = formatEasternTime(new Date('2026-07-04T13:05:00Z'));
    expect(summer).toMatchObject({ time: '9:05 AM', zone: 'EDT' });
  });
});

describe('area zones', () => {
  it('builds zones from footprints, lawns and circles, skipping unknown ids', () => {
    const zones = buildAreaZones(data, defs);
    expect(zones.map((z) => z.id)).toEqual(['alpha', 'beta', 'halls', 'inside']);
    const alpha = zones[0]!;
    expect(zoneContains(alpha, 10, 10)).toBe(true); // in the footprint
    expect(zoneContains(alpha, 25, 10)).toBe(true); // within the 10 m pad
    expect(zoneContains(alpha, 35, 10)).toBe(false);
    expect(zoneContains(alpha, 15, 60)).toBe(true); // on the lawn
    expect(zoneContains(alpha, 35, 10, AREA_EXIT_MARGIN)).toBe(true); // slack used for leaving
  });

  it('announces once on entry, holds through the boundary and waits before re-announcing', () => {
    const t = new AreaTracker(data, defs);
    t.reset(-200, -200);
    expect(t.update(-40, 10, 0.1)).toBeNull();
    expect(t.update(-5, 10, 0.1)?.id).toBe('alpha');
    // Hovering on the edge: just outside the pad but inside the exit margin keeps the zone.
    expect(t.update(-12, 10, 0.1)).toBeNull();
    expect(t.getCurrent()?.id).toBe('alpha');
    // Out, then straight back in: no repeat title.
    expect(t.update(-40, 10, 0.1)).toBeNull();
    expect(t.getCurrent()).toBeNull();
    expect(t.update(5, 10, 0.1)).toBeNull();
    expect(t.getCurrent()?.id).toBe('alpha');
    // After the wait it announces again.
    t.update(-40, 10, AREA_REANNOUNCE_S + 1);
    expect(t.update(5, 10, 0.1)?.id).toBe('alpha');
  });

  it('prefers the smaller zone inside a larger one and does not announce the spawn zone', () => {
    const t = new AreaTracker(data, defs);
    t.reset(640, 0);
    expect(t.getCurrent()?.id).toBe('halls');
    expect(t.update(604, 5, 0.1)?.id).toBe('inside');
    expect(t.update(630, 5, 0.1)).toBeNull(); // back in the circle, announced at spawn
    expect(t.getCurrent()?.id).toBe('halls');
  });
});

describe('map style and index', () => {
  it('shortens building labels', () => {
    expect(shortBuildingLabel('Hetzel Union Building')).toBe('HUB');
    expect(shortBuildingLabel('Sackett Building')).toBe('Sackett');
    expect(shortBuildingLabel('Materials Research Laboratory')).toBe('Materials Research Lab');
    expect(shortBuildingLabel(null)).toBeNull();
    expect(mapLayerForClass('curb')).toBeNull();
    expect(mapLayerForClass('pavers')).toBe('walk');
  });

  it('buckets small shapes into tiles and keeps big ones whole', () => {
    const world = {
      ...data,
      buildings: [...data.buildings, building('W', 'Wide', [[0, 0], [400, 0], [400, 10], [0, 10]])],
      roads: [],
      paths: [],
      landmarks: [{ id: 'A', name: 'Alpha', x: 10, z: 10 }],
      gisSurfaces: undefined,
    } as unknown as WorldData;
    const index = buildMapIndex(world);
    expect(index.tiles.get(tileKey(0, 0))?.some((s) => s.layer === 'building')).toBe(true);
    expect(index.tiles.get(tileKey(300, 0))?.length).toBe(1);
    expect(index.large.map((s) => s.bounds.maxX)).toEqual([400]);
    expect(MAP_TILE).toBe(128);
    expect(index.labels.find((l) => l.kind === 'poi')?.text).toBe('Alpha');
    expect(index.labels.find((l) => l.kind === 'area')?.text).toBe('Alpha Lawn');
  });

  it('round-trips world and screen points under a heading-up rotation', () => {
    const view = { cx: 100, cz: -50, scale: 2, rotation: 0.7, width: 300, height: 300 };
    const s = worldToScreen(view, 130, -10);
    const w = screenToWorld(view, s.x, s.y);
    expect(w.x).toBeCloseTo(130, 6);
    expect(w.z).toBeCloseTo(-10, 6);
    // Facing east (camera yaw −π/2): the camera's forward point lands straight above centre.
    const east = { ...view, rotation: -Math.PI / 2 };
    const ahead = worldToScreen(east, view.cx + 10, view.cz);
    expect(ahead.x).toBeCloseTo(150, 6);
    expect(ahead.y).toBeLessThan(150);
    // ...and north sits to the left, where the rim N marker goes.
    expect(northMarkerOffset(-Math.PI / 2, 10).x).toBeCloseTo(-10, 6);
    const north = worldToScreen(east, view.cx, view.cz - 10);
    expect(north.x).toBeLessThan(150);
  });
});

describe('baked campus areas', () => {
  it('resolves every announced place against world.json', async () => {
    const { readFileSync } = await import('node:fs');
    const { CAMPUS_AREAS } = await import('../src/data/campusAreas');
    const world = JSON.parse(readFileSync('public/data/world.json', 'utf8')) as WorldData;
    const zones = buildAreaZones(world);
    expect(zones.map((z) => z.id)).toEqual(CAMPUS_AREAS.map((a) => a.id));
    const t = new AreaTracker(world);
    t.reset(3, 72); // the spawn, on Old Main's front lawn
    expect(t.getCurrent()?.title).toBe('Old Main');
  });
});
