import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import { expandRing } from '../ringGeometry';
import { buildFootprintLid } from './FacadeGeometry';

/**
 * Flat-roof parapets for ordinary buildings: the roof membrane sits below
 * the wall top, a parapet wall of the same outline rises round it with an
 * inner face and a cap. Seen from above (the follow camera, upper floors of
 * neighbours) a flat roof then reads as a recessed deck with a rim instead
 * of a lid flush with the walls.
 */

/** Signed doubled area in XZ (positive = the ring's interior is to the left). */
function area2(ring: number[][]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  return a;
}

/** Open ring (no repeated closing vertex). */
function openRing(ring: number[][]): number[][] {
  if (ring.length > 1) {
    const a = ring[0]!;
    const b = ring[ring.length - 1]!;
    if (Math.abs(a[0]! - b[0]!) < 1e-6 && Math.abs(a[1]! - b[1]!) < 1e-6) return ring.slice(0, -1);
  }
  return ring;
}

/**
 * The outline moved `d` metres inward, or null where that would fold over
 * itself (an edge reversed or collapsed, or most of the area lost): short
 * jogs in simplified footprints, slivers. Those buildings keep a flush lid.
 */
export function insetRingSafe(ring: number[][], d: number): number[][] | null {
  const r = openRing(ring);
  if (r.length < 3) return null;
  const a0 = area2(r);
  if (Math.abs(a0) < 40) return null;
  const inset = expandRing(r, -d);
  const n = r.length;
  for (let i = 0; i < n; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % n]!;
    const pi = inset[i]!;
    const qi = inset[(i + 1) % n]!;
    const ex = q[0]! - p[0]!;
    const ez = q[1]! - p[1]!;
    const fx = qi[0]! - pi[0]!;
    const fz = qi[1]! - pi[1]!;
    if (ex * fx + ez * fz <= 0 || Math.hypot(fx, fz) < 0.05) return null;
  }
  const a1 = area2(inset);
  if (Math.sign(a1) !== Math.sign(a0) || Math.abs(a1) < Math.abs(a0) * 0.5) return null;
  return inset;
}

export interface ParapetGeometry {
  /** Roof membrane at the lowered roof level. */
  lid: THREE.BufferGeometry;
  /** Cap on the parapet wall, between the outline and the inset ring. */
  cap: THREE.BufferGeometry;
  /** Inner faces of the parapet, facing the roof. */
  inner: THREE.BufferGeometry;
  /** Roof membrane height. */
  roofY: number;
}

/**
 * Parapet of height `h` and thickness `t` on a footprint whose walls end at
 * `wallTopY`. Null when the outline cannot be inset cleanly or has
 * courtyards (their walls would need their own parapets).
 */
export function buildParapet(
  footprint: RingPolygon,
  wallTopY: number,
  h: number,
  t: number,
): ParapetGeometry | null {
  if (h <= 0 || footprint.holes.length > 0) return null;
  const outer = openRing(footprint.outer);
  const inset = insetRingSafe(outer, t);
  if (!inset) return null;
  const roofY = wallTopY - h;
  const lid = buildFootprintLid({ outer: inset, holes: [] }, roofY, 'up');
  const cap = buildFootprintLid({ outer, holes: [inset] }, wallTopY, 'up');
  if (!lid || !cap) {
    lid?.dispose();
    cap?.dispose();
    return null;
  }
  // Inner faces: interior is to the left of each edge when area2 > 0.
  const sign = area2(inset) > 0 ? 1 : -1;
  const pos: number[] = [];
  const nor: number[] = [];
  for (let i = 0; i < inset.length; i++) {
    const a = inset[i]!;
    const b = inset[(i + 1) % inset.length]!;
    const ex = b[0]! - a[0]!;
    const ez = b[1]! - a[1]!;
    const len = Math.hypot(ex, ez);
    if (len < 1e-4) continue;
    const nx = (-ez / len) * sign;
    const nz = (ex / len) * sign;
    const quad = [
      [a[0]!, roofY, a[1]!],
      [b[0]!, roofY, b[1]!],
      [b[0]!, wallTopY, b[1]!],
      [a[0]!, wallTopY, a[1]!],
    ] as const;
    for (const [i0, i1, i2] of [
      [0, 1, 2],
      [0, 2, 3],
    ] as const) {
      let p0 = quad[i0];
      let p1 = quad[i1];
      const p2 = quad[i2];
      // Wind so the face normal points into the roof.
      const ux = p1[0] - p0[0];
      const uy = p1[1] - p0[1];
      const uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0];
      const vy = p2[1] - p0[1];
      const vz = p2[2] - p0[2];
      const cx = uy * vz - uz * vy;
      const cz = ux * vy - uy * vx;
      if (cx * nx + cz * nz < 0) [p0, p1] = [p1, p0];
      pos.push(...p0, ...p1, ...p2);
      for (let k = 0; k < 3; k++) nor.push(nx, 0, nz);
    }
  }
  const inner = new THREE.BufferGeometry();
  inner.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  inner.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  // Match the lids, which are indexed: the chunk merge needs one layout.
  const indexed = inner.index ? inner : withIndex(inner);
  return { lid, cap, inner: indexed, roofY };
}

function withIndex(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = geo.getAttribute('position').count;
  const idx = new Array<number>(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  geo.setIndex(idx);
  return geo;
}
