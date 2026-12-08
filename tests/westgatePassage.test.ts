import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { validateWorldData } from '../src/data/loadWorldData';
import worldJson from '../public/data/world.json';
import { createArchitectureMaterials } from '../src/world/campus/architecture/MaterialPalette';
import { resolveBuildingStyle } from '../src/world/campus/architecture/StyleRegistry';
import { createWestgateLandmark } from '../src/world/campus/landmarks/Westgate';

// The walk frame used by Westgate.ts: t along the walk (west to east), w across it (+ south).
const W: [number, number] = [-559.0, 359.5];
const E: [number, number] = [-395.0, 245.5];
const L = Math.hypot(E[0] - W[0], E[1] - W[1]);
const u = [(E[0] - W[0]) / L, (E[1] - W[1]) / L] as const;
const s = [-u[1], u[0]] as const;
const at = (t: number, w: number): [number, number] => [W[0] + u[0] * t + s[0] * w, W[1] + u[1] * t + s[1] * w];
const tOf = (x: number, z: number) => (x - W[0]) * u[0] + (z - W[1]) * u[1];
const wOf = (x: number, z: number) => (x - W[0]) * s[0] + (z - W[1]) * s[1];

function inRing(p: [number, number], ring: number[][]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1]! > p[1] !== b[1]! > p[1] && p[0] < ((b[0]! - a[0]!) * (p[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!) hit = !hit;
  }
  return hit;
}

describe('Westgate passage', () => {
  const world = validateWorldData(worldJson);
  const building = world.buildings.find((b) => b.id === 'w431220608')!;
  const r = createWestgateLandmark({
    building,
    parts: [],
    style: resolveBuildingStyle(building),
    groundY: 0,
    foundation: 1,
    materials: createArchitectureMaterials(),
    sampleGround: () => 0,
    data: world,
  });
  const decks = r.walkDecks ?? [];
  const passage = decks.reduce((a, b) => (Math.hypot(b.bx - b.ax, b.bz - b.az) > Math.hypot(a.bx - a.ax, a.bz - a.az) ? b : a));
  const deckY = passage.ya;
  const tA = Math.min(tOf(passage.ax, passage.az), tOf(passage.bx, passage.bz));
  const tB = Math.max(tOf(passage.ax, passage.az), tOf(passage.bx, passage.bz));
  const rings = r.extraCollision ?? [];
  const limits = r.extraCollisionLimits ?? [];
  const solidAt = (p: [number, number], y: number) =>
    rings.some((ring, i) => {
      const lim = limits[i];
      if (lim?.minY !== undefined && y < lim.minY) return false;
      if (lim?.maxY !== undefined && y > lim.maxY) return false;
      return inRing(p, ring);
    });

  it('covers the walk as far as the building stands over it (the east lobe included)', () => {
    expect(tA).toBeLessThan(0);
    expect(tB).toBeGreaterThan(214);
  });

  it('has no lower hall: just the passage and its two ramps, no stairs or room floors', () => {
    expect(decks).toHaveLength(3);
    expect(decks.some((d) => d.polygon)).toBe(false);
    expect(r.paved ?? []).toHaveLength(0);
    for (const d of decks) {
      if (d === passage) continue;
      // Ramps start at the passage ends and only go down, outward.
      const t0 = tOf(d.ax, d.az);
      const t1 = tOf(d.bx, d.bz);
      expect(d.ya).toBeCloseTo(deckY, 6);
      expect(d.yb).toBeLessThanOrEqual(d.ya);
      expect(Math.min(t0, t1) >= tB - 0.01 || Math.max(t0, t1) <= tA + 0.01).toBe(true);
    }
  });

  it('is walled on both sides from end to end at walking height', () => {
    const missing: string[] = [];
    for (let t = tA + 0.6; t <= tB - 0.6; t += 0.5) {
      for (const sgn of [-1, 1]) {
        if (!solidAt(at(t, sgn * 6.15), deckY + 1)) missing.push(`${t.toFixed(1)}/${sgn}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('leaves the walking lanes free (no invisible barriers inside)', () => {
    const blocked: string[] = [];
    // The deck runs 0.4 m past each end; the brick entrance returns stand in the first 0.45 m.
    for (let t = tA + 0.9; t <= tB - 0.9; t += 0.5) {
      for (const w of [-3.5, 0, 3.5]) if (solidAt(at(t, w), deckY + 1)) blocked.push(`${t.toFixed(1)}/${w}`);
    }
    expect(blocked).toEqual([]);
  });

  it('keeps tree crowns out of the passage and the ribbon', () => {
    const clear = r.canopyClear ?? [];
    expect(clear.length).toBeGreaterThanOrEqual(2);
    for (let t = tA; t <= tB; t += 5) expect(clear.some((ring) => inRing(at(t, 6.5), ring) && inRing(at(t, -6.5), ring))).toBe(true);
  });
  it('keeps the base wall beside the west ramp where the passage has not started', () => {
    // North of the west ramp the ground block is cut at w = -6 like the passage
    // band (t -15.7 to -3.4), but no passage wall stands there: the cut face
    // itself must be drawn.
    const tris: Array<[number, number, number, number]> = []; // tMin, tMax, yMin, yMax
    r.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i + 2 < pos.count; i += 3) {
        const pts = [0, 1, 2].map((k) => [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)] as const);
        if (!pts.every(([x, , z]) => Math.abs(wOf(x, z) + 6) < 0.06)) continue;
        const ts = pts.map(([x, , z]) => tOf(x, z));
        const ys = pts.map(([, y]) => y);
        tris.push([Math.min(...ts), Math.max(...ts), Math.min(...ys), Math.max(...ys)]);
      }
    });
    const open: string[] = [];
    for (let t = -15; t <= -4; t += 1) {
      for (const y of [2, 6, 10]) if (!tris.some(([a, b, c, d]) => a <= t && t <= b && c <= y && y <= d)) open.push(`${t}/${y}`);
    }
    expect(open).toEqual([]);
  });
});
