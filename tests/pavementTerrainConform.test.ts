import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateWorldData } from '../src/data/loadWorldData';
import { pointInSolid, ringToVec2 } from '../src/world/Collision';
import { generateBuildings } from '../src/world/campus/BuildingGenerator';
import {
  generateSurfaces,
  PATH_SURFACE_LIFT,
} from '../src/world/campus/SurfaceGenerator';
import { createDrapedSurfaceGeometry } from '../src/world/campus/ringGeometry';
import { createCampusMaterials } from '../src/world/materials';
import type { TerrainGrid } from '../src/world/terrain/TerrainData';
import { TerrainSampler } from '../src/world/terrain/TerrainSampler';
import { loadPublicTerrain } from './helpers/loadTerrain';

/**
 * Shared cause of "grass/terrain cuts through sidewalks and roads": draped
 * pavement only followed the terrain at outline vertices, so flat triangles
 * spanning the 2 m terrain grid sank below convex ground (up to ~1.6 m) and
 * terrain rendered over them from any camera angle. Pavement must instead sit
 * exactly on the rendered terrain + lift everywhere.
 */

type Tri = [number, number, number, number, number, number, number, number, number];

/** Highest face Y at (x, z) over a set of triangles, via a 2 m bucket grid. */
class FaceHeightIndex {
  private readonly cell = 2;
  private readonly buckets = new Map<string, Tri[]>();

  constructor(meshes: THREE.Mesh[], box: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.index;
      const n = idx ? idx.count : pos.count;
      for (let t = 0; t + 2 < n; t += 3) {
        const v = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
        const tri = v.flatMap((i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]) as Tri;
        const minX = Math.min(tri[0], tri[3], tri[6]);
        const maxX = Math.max(tri[0], tri[3], tri[6]);
        const minZ = Math.min(tri[2], tri[5], tri[8]);
        const maxZ = Math.max(tri[2], tri[5], tri[8]);
        if (maxX < box.minX || minX > box.maxX || maxZ < box.minZ || minZ > box.maxZ) continue;
        for (let bx = Math.floor(minX / this.cell); bx <= Math.floor(maxX / this.cell); bx++) {
          for (let bz = Math.floor(minZ / this.cell); bz <= Math.floor(maxZ / this.cell); bz++) {
            const key = `${bx},${bz}`;
            const list = this.buckets.get(key);
            if (list) list.push(tri);
            else this.buckets.set(key, [tri]);
          }
        }
      }
    }
  }

  height(x: number, z: number): number | null {
    const list = this.buckets.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!list) return null;
    let best: number | null = null;
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of list) {
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const w = 1 - u - v;
      // Float32 vertices: samples exactly on an outline edge land ~1e-7 outside.
      if (u < -1e-5 || v < -1e-5 || w < -1e-5) continue;
      const y = u * ay + v * by + w * cy;
      if (best === null || y > best) best = y;
    }
    return best;
  }
}

/** 2 m grid with a sharp diagonal ridge (convex crease) — worst case for chords. */
function ridgeSampler(): TerrainSampler {
  const width = 40;
  const height = 40;
  const heights = new Float32Array(width * height);
  for (let iz = 0; iz < height; iz++) {
    for (let ix = 0; ix < width; ix++) {
      heights[iz * width + ix] = 3 - Math.abs(ix - iz) * 0.6 + Math.sin(ix * 1.3) * 0.4;
    }
  }
  const grid: TerrainGrid = {
    meta: {
      version: 1,
      schema: 'terrain-grid-v1',
      regionId: 'ridge',
      encoding: 'int16_cm',
      quantizationMeters: 0.01,
      spacingMeters: 2,
      width,
      height,
      originLocal: { x: 0, z: 0 },
      boundsLocal: { minX: 0, maxX: 78, minZ: 0, maxZ: 78 },
      referenceElevationMeters: 0,
      localElevationRangeMeters: { min: -20, max: 4 },
      files: { heights: 'ridge', byteOrder: 'little-endian', dtype: 'int16' },
    },
    heights,
  };
  return new TerrainSampler(grid);
}

/** Long 2.5 m ribbon crossing the ridge (like OSM sidewalk w37861543). */
const ribbon = { outer: [[5, 60], [62, 8], [64, 10], [7, 62]], holes: [] };

function triangles(geometry: THREE.BufferGeometry): Tri[] {
  const mesh = new THREE.Mesh(geometry);
  const pos = mesh.geometry.getAttribute('position');
  const idx = mesh.geometry.index;
  const n = idx ? idx.count : pos.count;
  const out: Tri[] = [];
  for (let t = 0; t + 2 < n; t += 3) {
    const v = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
    out.push(v.flatMap((i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]) as Tri);
  }
  return out;
}

describe('pavement conforms to the rendered terrain grid', () => {
  it('a ribbon over a ridge sits exactly at terrain + lift, with no cracks', () => {
    const sampler = ridgeSampler();
    const lift = 0.05;
    const box = { minX: 0, maxX: 78, minZ: 0, maxZ: 78 };

    const plain = createDrapedSurfaceGeometry(ribbon, sampler, lift, 1.0)!;
    const conformed = createDrapedSurfaceGeometry(ribbon, sampler, lift, 1.0, {
      conformToTerrain: true,
    })!;
    const plainIdx = new FaceHeightIndex([new THREE.Mesh(plain)], box);
    const confIdx = new FaceHeightIndex([new THREE.Mesh(conformed)], box);

    const fp = { id: 'ribbon', vertices: ringToVec2(ribbon.outer), holes: [] };
    let samples = 0;
    let plainBelow = 0;
    let missing = 0;
    let worst = 0;
    for (let x = 5; x <= 64; x += 0.2) {
      for (let z = 8; z <= 62; z += 0.2) {
        if (!pointInSolid({ x, z }, fp)) continue;
        samples++;
        const terr = sampler.sample(x, z);
        const p = plainIdx.height(x, z);
        if (p !== null && p < terr) plainBelow++;
        const c = confIdx.height(x, z);
        if (c === null) {
          missing++;
          continue;
        }
        worst = Math.max(worst, Math.abs(c - terr - lift));
      }
    }
    expect(samples).toBeGreaterThan(2000);
    // The old drape really does sink under the ridge (test can catch the bug).
    expect(plainBelow).toBeGreaterThan(50);
    expect(missing).toBe(0);
    expect(worst).toBeLessThan(1e-4);

    // Crack-free: every edge interior to the ribbon is shared by two faces.
    const key = (x: number, z: number) => `${Math.round(x * 1e4)},${Math.round(z * 1e4)}`;
    const edges = new Map<string, number>();
    for (const t of triangles(conformed)) {
      const pts = [key(t[0], t[2]), key(t[3], t[5]), key(t[6], t[8])];
      for (let i = 0; i < 3; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % 3]!;
        const e = a < b ? `${a}|${b}` : `${b}|${a}`;
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    let openInterior = 0;
    for (const [e, n] of edges) {
      if (n !== 1) continue;
      const [a, b] = e.split('|').map((s) => s.split(',').map((v) => Number(v) / 1e4));
      const mx = (a![0]! + b![0]!) / 2;
      const mz = (a![1]! + b![1]!) / 2;
      // Boundary edges lie on the outline; anything else open is a crack.
      const shrunk = { x: mx, z: mz };
      const nearOutline = ribbon.outer.some((p, i) => {
        const q = ribbon.outer[(i + 1) % ribbon.outer.length]!;
        const dx = q[0]! - p[0]!;
        const dz = q[1]! - p[1]!;
        const t = Math.max(0, Math.min(1, ((shrunk.x - p[0]!) * dx + (shrunk.z - p[1]!) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(p[0]! + dx * t - shrunk.x, p[1]! + dz * t - shrunk.z) < 1e-3;
      });
      if (!nearOutline) openInterior++;
    }
    expect(openInterior).toBe(0);
    plain.dispose();
    conformed.dispose();
  });

  it('campus pavement never sits below terrain at the three repro sites', () => {
    const root = resolve(__dirname, '..');
    const world = validateWorldData(
      JSON.parse(readFileSync(resolve(root, 'public/data/world.json'), 'utf8')),
    );
    const sampler = new TerrainSampler(loadPublicTerrain());
    const materials = createCampusMaterials();
    const solids = generateBuildings(world, materials, sampler, { detailed: false })
      .collisionFootprints;
    const surfaces = generateSurfaces(world, materials, sampler, solids);
    // Paths are batched per surface class (concrete / asphalt / pavers / gravel).
    const pavementMeshes = surfaces.group.children.filter(
      (o): o is THREE.Mesh =>
        o instanceof THREE.Mesh && (o.name === 'Roads' || o.name.startsWith('Paths')),
    );
    expect(pavementMeshes.length).toBeGreaterThanOrEqual(3);

    // Old Main east footway + neighbouring cycleway (was ~1.6 m under terrain),
    // the junction north of it, and HUB plaza / service road / road.
    const features = [
      'w37861543',
      'w261478913',
      'w257803607',
      'w37094456',
      'w591024241',
      'w466678212',
    ];
    const all = [...world.paths, ...world.roads];
    const report: Record<string, { samples: number; missing: number; minLift: number }> = {};
    for (const id of features) {
      const feature = all.find((f) => f.id === id);
      expect(feature, id).toBeTruthy();
      const outer = feature!.polygon.outer;
      const box = {
        minX: Math.min(...outer.map((p) => p[0]!)),
        maxX: Math.max(...outer.map((p) => p[0]!)),
        minZ: Math.min(...outer.map((p) => p[1]!)),
        maxZ: Math.max(...outer.map((p) => p[1]!)),
      };
      const index = new FaceHeightIndex(pavementMeshes, box);
      const fp = {
        id,
        vertices: ringToVec2(outer),
        holes: feature!.polygon.holes.map((h) => ringToVec2(h)),
      };
      const r = { samples: 0, missing: 0, minLift: Infinity };
      for (let x = box.minX; x <= box.maxX; x += 0.3) {
        for (let z = box.minZ; z <= box.maxZ; z += 0.3) {
          if (!pointInSolid({ x, z }, fp)) continue;
          r.samples++;
          const y = index.height(x, z);
          if (y === null) {
            r.missing++;
            continue;
          }
          r.minLift = Math.min(r.minLift, y - sampler.sample(x, z));
        }
      }
      report[id] = r;
    }
    for (const [id, r] of Object.entries(report)) {
      expect(r.samples, id).toBeGreaterThan(100);
      expect(r.missing, `${id} missing pavement`).toBe(0);
      expect(r.minLift, `${id} pavement below terrain + lift`).toBeGreaterThan(
        PATH_SURFACE_LIFT - 1e-3,
      );
    }

    // Grounding matches the drawn surface: feet on pavement, not 5 cm inside.
    expect(surfaces.pavementOffsetAt(25.5, 100)).toBeCloseTo(PATH_SURFACE_LIFT, 6); // east footway
    expect(surfaces.pavementOffsetAt(15, 60)).toBe(0); // lawn between the footways

    // Bent sidewalks whose vertex-mean centroid falls inside a building are
    // still drawn; genuinely indoor paths are still skipped.
    const insideBuilding = surfaces.skipped.filter((s) => s.reason === 'inside_building');
    const skippedIds = new Set(insideBuilding.map((s) => s.id));
    expect(skippedIds.has('w405558551')).toBe(false); // wraps Osmond Lab corner
    expect(skippedIds.has('w431718430')).toBe(false); // near HUB lawn
    expect(insideBuilding.length).toBeGreaterThan(0);

    surfaces.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    materials.dispose();
    // Builds the whole campus surface set (~1–2 s, more under parallel load).
  }, 60_000);
});
