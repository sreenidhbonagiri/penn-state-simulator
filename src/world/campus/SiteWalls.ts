import * as THREE from 'three';
import type { PolygonFootprint } from '../Collision';
import { pointInSolid } from '../Collision';
import type { TerrainSampler } from '../terrain/TerrainSampler';

/**
 * Site and retaining walls from the Penn State OPP walls layer (outlines
 * only: the layer has no heights). Height is read from the ground around
 * each vertex:
 *
 * - retaining walls hold back higher ground, so the top sits a cap above the
 *   high side (`CAP`) and the face shows the full drop on the low side;
 * - on level ground a wall stands at least seat height (`FREESTANDING`).
 *
 * The bottom follows the low side into the ground so no gap shows. Each wall
 * is also a collider whose `maxY` is its highest top.
 */
const CAP = 0.15;
const FREESTANDING = 0.45;
const MAX_HEIGHT = 2.6;
const PROBE = 1.4;

export interface SiteWallResult {
  geometry: THREE.BufferGeometry | null;
  colliders: PolygonFootprint[];
  count: number;
}

function ringArea2(r: number[][]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  return a;
}

/** Top and bottom Y at a wall vertex from the surrounding ground. */
export function wallHeightsAt(terrain: TerrainSampler, x: number, z: number): { top: number; bottom: number } {
  const g = terrain.sample(x, z);
  let hi = g;
  let lo = g;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const y = terrain.sample(x + Math.cos(a) * PROBE, z + Math.sin(a) * PROBE);
    hi = Math.max(hi, y);
    lo = Math.min(lo, y);
  }
  const top = Math.min(lo + MAX_HEIGHT, Math.max(hi + CAP, g + FREESTANDING));
  return { top, bottom: lo - 0.1 };
}

export function buildSiteWalls(
  walls: ReadonlyArray<{ o: number[][] }>,
  terrain: TerrainSampler,
  isInsideBuilding: (x: number, z: number) => boolean,
): SiteWallResult {
  const pos: number[] = [];
  const nor: number[] = [];
  const colliders: PolygonFootprint[] = [];
  let count = 0;
  walls.forEach((wall, wi) => {
    let ring = wall.o.map((p) => [p[0]!, p[1]!]);
    if (ring.length > 3) {
      const f = ring[0]!;
      const l = ring[ring.length - 1]!;
      if (f[0] === l[0] && f[1] === l[1]) ring = ring.slice(0, -1);
    }
    if (ring.length < 3) return;
    // Walls drawn under a building outline belong to the building.
    let cx = 0;
    let cz = 0;
    for (const p of ring) {
      cx += p[0]!;
      cz += p[1]!;
    }
    cx /= ring.length;
    cz /= ring.length;
    if (isInsideBuilding(cx, cz)) return;
    if (ringArea2(ring) < 0) ring.reverse(); // CCW in (x, z)
    const h = ring.map((p) => wallHeightsAt(terrain, p[0]!, p[1]!));
    // Sides: outward normal of a CCW (x, z) ring edge a->b is (dz, -dx).
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const a = ring[i]!;
      const b = ring[j]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const nx = dz / len;
      const nz = -dx / len;
      const quad = [
        [a[0]!, h[i]!.bottom, a[1]!],
        [b[0]!, h[j]!.bottom, b[1]!],
        [b[0]!, h[j]!.top, b[1]!],
        [a[0]!, h[i]!.top, a[1]!],
      ];
      // Winding chosen so the face points along (nx, nz).
      for (const k of [0, 2, 1, 0, 3, 2]) {
        pos.push(...(quad[k] as number[]));
        nor.push(nx, 0, nz);
      }
    }
    // Top cap.
    const contour = ring.map((p) => new THREE.Vector2(p[0]!, p[1]!));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const t of tris) {
      // A triangle with positive (x, z) area faces -Y; order it to face up.
      const [i0, i1, i2] = [t[0]!, t[1]!, t[2]!];
      const p0 = ring[i0]!;
      const p1 = ring[i1]!;
      const p2 = ring[i2]!;
      const a2 = (p1[0]! - p0[0]!) * (p2[1]! - p0[1]!) - (p2[0]! - p0[0]!) * (p1[1]! - p0[1]!);
      for (const k of a2 > 0 ? [i0, i2, i1] : [i0, i1, i2]) {
        pos.push(ring[k]![0]!, h[k]!.top, ring[k]![1]!);
        nor.push(0, 1, 0);
      }
    }
    colliders.push({
      id: `wall:${wi}`,
      vertices: ring.map((p) => ({ x: p[0]!, z: p[1]! })),
      maxY: Math.max(...h.map((v) => v.top)),
    });
    count += 1;
  });
  let geometry: THREE.BufferGeometry | null = null;
  if (pos.length) {
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geometry.computeBoundingSphere();
  }
  return { geometry, colliders, count };
}

/** True when a point is inside any of the footprints (helper for callers). */
export function insideAny(footprints: readonly PolygonFootprint[], x: number, z: number): boolean {
  return footprints.some((fp) => pointInSolid({ x, z }, fp));
}
