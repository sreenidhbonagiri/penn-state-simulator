import * as THREE from 'three';

/**
 * Rooftop equipment and penthouses from Penn State OPP's roof-detail lines
 * (tools/geo/roof_details.py): each item is a footprint ring, a height by
 * size, and the height of whatever it stands on. Built as plain prisms
 * (top cap and sides, no bottom) merged per building, so a roof full of
 * units costs one piece per material in the chunk merge.
 */

export type RoofItem = [height: number, base: number, ring: number[][]];

function area2(ring: number[][]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  return a;
}

/** One indexed geometry (position, normal) holding a prism per item. */
export function buildRoofPrisms(items: readonly RoofItem[], roofY: number): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (const [h, base, ring] of items) {
    if (ring.length < 3 || h <= 0) continue;
    const y0 = roofY + base;
    const y1 = y0 + h;
    const a2 = area2(ring);
    if (Math.abs(a2) < 1e-3) continue;
    const sign = a2 > 0 ? 1 : -1;
    // Sides: outward is the right-hand normal for a positive-area ring.
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const ex = b[0]! - a[0]!;
      const ez = b[1]! - a[1]!;
      const len = Math.hypot(ex, ez);
      if (len < 1e-4) continue;
      const nx = (ez / len) * sign;
      const nz = (-ex / len) * sign;
      const v = pos.length / 3;
      pos.push(a[0]!, y0, a[1]!, b[0]!, y0, b[1]!, b[0]!, y1, b[1]!, a[0]!, y1, a[1]!);
      for (let k = 0; k < 4; k++) nor.push(nx, 0, nz);
      // Triangle (a0, b0, b1) has normal along (-ez, 0, ex), the left
      // normal; wind the other way when outward is the right one.
      const leftIsOut = -ez * nx + ex * nz > 0;
      if (leftIsOut) idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      else idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
    }
    // Top cap (ShapeGeometry triangulates concave rings; shape space is (x, -z)).
    const shape = new THREE.Shape(ring.map((p) => new THREE.Vector2(p[0]!, -p[1]!)));
    const cap = new THREE.ShapeGeometry(shape);
    cap.rotateX(-Math.PI / 2);
    const cp = cap.getAttribute('position');
    const ci = cap.index;
    const v0 = pos.length / 3;
    for (let i = 0; i < cp.count; i++) {
      pos.push(cp.getX(i), y1, cp.getZ(i));
      nor.push(0, 1, 0);
    }
    if (ci) for (let i = 0; i < ci.count; i++) idx.push(v0 + ci.getX(i));
    cap.dispose();
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(idx);
  return geo;
}
