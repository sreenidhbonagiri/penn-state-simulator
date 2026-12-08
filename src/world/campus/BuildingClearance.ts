import * as THREE from 'three';

/**
 * Height-aware clearance against the built geometry: every triangle of the
 * building meshes (walls, roofs, overhangs, covered passages), bucketed on an
 * XZ grid. A tree crown asks how far, horizontally, the nearest structure is
 * within the crown's own height band, so a tree beside a low wing may spread
 * over its roof while one beside a tall wall is trimmed or dropped.
 */
export class BuildingClearance {
  private readonly cell: number;
  private readonly tris: Float32Array;
  private readonly buckets = new Map<number, number[]>();
  /** Per-triangle stamp of the last query that saw it (no per-query sets). */
  private readonly stamp: Uint32Array;
  private query = 0;
  readonly triangleCount: number;

  /** `tris`: 9 floats per triangle (x, y, z of each corner), world space. */
  constructor(tris: Float32Array, cell = 8) {
    this.cell = cell;
    this.tris = tris;
    this.triangleCount = Math.floor(tris.length / 9);
    this.stamp = new Uint32Array(this.triangleCount);
    for (let t = 0; t < this.triangleCount; t++) {
      const o = t * 9;
      const x0 = Math.min(tris[o]!, tris[o + 3]!, tris[o + 6]!);
      const x1 = Math.max(tris[o]!, tris[o + 3]!, tris[o + 6]!);
      const z0 = Math.min(tris[o + 2]!, tris[o + 5]!, tris[o + 8]!);
      const z1 = Math.max(tris[o + 2]!, tris[o + 5]!, tris[o + 8]!);
      const i0 = Math.floor(x0 / cell);
      const i1 = Math.floor(x1 / cell);
      const j0 = Math.floor(z0 / cell);
      const j1 = Math.floor(z1 / cell);
      // Huge triangles (terrain-scale lids) are rare; cap the spread anyway.
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) continue;
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const k = key(i, j);
          const list = this.buckets.get(k);
          if (list) list.push(t);
          else this.buckets.set(k, [t]);
        }
      }
    }
  }

  /** Triangles of every non-instanced mesh under `root` (world space). */
  static fromObject(root: THREE.Object3D, cell = 8): BuildingClearance {
    return new BuildingClearance(collectTriangles(root), cell);
  }

  /**
   * Horizontal distance from (x, z) to the nearest structure between heights
   * y0 and y1, looking no further than `maxR` (returns Infinity beyond it).
   * Zero when the point lies under or over a roof, soffit or floor in that band.
   * With `stopBelow`, returns as soon as anything closer than that is found.
   */
  distance(x: number, z: number, y0: number, y1: number, maxR: number, stopBelow = 0): number {
    const c = this.cell;
    const i0 = Math.floor((x - maxR) / c);
    const i1 = Math.floor((x + maxR) / c);
    const j0 = Math.floor((z - maxR) / c);
    const j1 = Math.floor((z + maxR) / c);
    let best = Infinity;
    const q = ++this.query;
    const stamp = this.stamp;
    const T = this.tris;
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const list = this.buckets.get(key(i, j));
        if (!list) continue;
        for (const t of list) {
          if (stamp[t] === q) continue;
          stamp[t] = q;
          const o = t * 9;
          const ya = T[o + 1]!;
          const yb = T[o + 4]!;
          const yc = T[o + 7]!;
          if (Math.max(ya, yb, yc) < y0 || Math.min(ya, yb, yc) > y1) continue;
          const xa = T[o]!;
          const xb = T[o + 3]!;
          const xc = T[o + 6]!;
          const za = T[o + 2]!;
          const zb = T[o + 5]!;
          const zc = T[o + 8]!;
          if (Math.min(xa, xb, xc) > x + maxR || Math.max(xa, xb, xc) < x - maxR) continue;
          if (Math.min(za, zb, zc) > z + maxR || Math.max(za, zb, zc) < z - maxR) continue;
          const poly = clipSlab(
            [
              [xa, ya, za],
              [xb, yb, zb],
              [xc, yc, zc],
            ],
            y0,
            y1,
          );
          if (poly.length === 0) continue;
          const d = pointPolygonDistance(x, z, poly);
          if (d < best) {
            best = d;
            if (best <= stopBelow) return best;
          }
        }
      }
    }
    return best <= maxR ? best : Infinity;
  }
}

/** World-space triangles (9 floats each) of every plain mesh under `root`. */
export function collectTriangles(root: THREE.Object3D): Float32Array {
  root.updateMatrixWorld(true);
  const parts: Float32Array[] = [];
  let total = 0;
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.BatchedMesh).isBatchedMesh) return;
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.index;
    const n = index ? index.count : pos.count;
    const out = new Float32Array(Math.floor(n / 3) * 9);
    for (let k = 0; k + 2 < n; k += 3) {
      for (let c = 0; c < 3; c++) {
        const vi = index ? index.getX(k + c) : k + c;
        v.fromBufferAttribute(pos, vi).applyMatrix4(mesh.matrixWorld);
        out[(k / 3) * 9 + c * 3] = v.x;
        out[(k / 3) * 9 + c * 3 + 1] = v.y;
        out[(k / 3) * 9 + c * 3 + 2] = v.z;
      }
    }
    parts.push(out);
    total += out.length;
  });
  const all = new Float32Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

function key(i: number, j: number): number {
  return (i + 32768) * 65536 + (j + 32768);
}

type P3 = [number, number, number];

/** The part of a triangle between heights y0 and y1 (Sutherland–Hodgman on two planes). */
function clipSlab(poly: P3[], y0: number, y1: number): P3[] {
  return clipPlane(clipPlane(poly, (p) => p[1] - y0), (p) => y1 - p[1]);
}

function clipPlane(poly: P3[], f: (p: P3) => number): P3[] {
  const out: P3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const s = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]);
    }
  }
  return out;
}

/** XZ distance from a point to a (convex, possibly degenerate) polygon; 0 inside. */
function pointPolygonDistance(x: number, z: number, poly: P3[]): number {
  let best = Infinity;
  let sign = 0;
  let inside = poly.length >= 3;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const cross = dx * (z - a[2]) - dz * (x - a[0]);
    if (Math.abs(cross) > 1e-9) {
      const s = Math.sign(cross);
      if (sign === 0) sign = s;
      else if (s !== sign) inside = false;
    }
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / len2)) : 0;
    best = Math.min(best, Math.hypot(a[0] + dx * t - x, a[2] + dz * t - z));
  }
  return inside && sign !== 0 ? 0 : best;
}
