import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import { buildFootprintLid } from '../architecture/FacadeGeometry';

/** Triangle soup for hand-built landmarks: one merged mesh per material. */
export type V3 = [number, number, number];

export class Batch {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];

  tri(a: V3, b: V3, c: V3, n: V3, ua: [number, number], ub: [number, number], uc: [number, number]) {
    this.pos.push(...a, ...b, ...c);
    this.nor.push(...n, ...n, ...n);
    this.uv.push(...ua, ...ub, ...uc);
  }

  /** Quad p0-p1-p2-p3 (around the face) facing `n`; winding fixed to match. */
  quad(p0: V3, p1: V3, p2: V3, p3: V3, n: V3, uv0 = [0, 0], uv1 = [1, 1]) {
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const cx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const cy = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const cz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    const u00: [number, number] = [uv0[0]!, uv0[1]!];
    const u10: [number, number] = [uv1[0]!, uv0[1]!];
    const u11: [number, number] = [uv1[0]!, uv1[1]!];
    const u01: [number, number] = [uv0[0]!, uv1[1]!];
    if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) {
      this.tri(p0, p1, p2, n, u00, u10, u11);
      this.tri(p0, p2, p3, n, u00, u11, u01);
    } else {
      this.tri(p0, p2, p1, n, u00, u11, u10);
      this.tri(p0, p3, p2, n, u00, u01, u11);
    }
  }

  /**
   * Oriented box: centre (x, z), y from y0 to y1, `w` along (ux, uz), `d`
   * along the normal (nx, nz) = (-uz, ux) rotated; bottom face omitted.
   */
  box(x: number, z: number, y0: number, y1: number, ux: number, uz: number, w: number, d: number) {
    const nx = -uz;
    const nz = ux;
    const hw = w * 0.5;
    const hd = d * 0.5;
    const c = (su: number, sn: number, y: number): V3 => [
      x + ux * hw * su + nx * hd * sn,
      y,
      z + uz * hw * su + nz * hd * sn,
    ];
    // +n, -n, +u, -u, top
    this.quad(c(-1, 1, y0), c(1, 1, y0), c(1, 1, y1), c(-1, 1, y1), [nx, 0, nz]);
    this.quad(c(1, -1, y0), c(-1, -1, y0), c(-1, -1, y1), c(1, -1, y1), [-nx, 0, -nz]);
    this.quad(c(1, 1, y0), c(1, -1, y0), c(1, -1, y1), c(1, 1, y1), [ux, 0, uz]);
    this.quad(c(-1, -1, y0), c(-1, 1, y0), c(-1, 1, y1), c(-1, -1, y1), [-ux, 0, -uz]);
    this.quad(c(-1, -1, y1), c(1, -1, y1), c(1, 1, y1), c(-1, 1, y1), [0, 1, 0]);
  }

  /** Outward-facing walls of a ring from y0 to y1, pushed out by `offset`. */
  walls(ring: number[][], y0: number, y1: number, offset = 0) {
    const sign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % n]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 1e-3) continue;
      const nx = (sign * dz) / len;
      const nz = (-sign * dx) / len;
      const ax = a[0]! + nx * offset;
      const az = a[1]! + nz * offset;
      const bx = b[0]! + nx * offset;
      const bz = b[1]! + nz * offset;
      this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], [nx, 0, nz]);
    }
  }

  lid(footprint: RingPolygon, y: number, facing: 'up' | 'down' = 'up') {
    const geo = buildFootprintLid(footprint, y, facing);
    if (!geo) return;
    const flat = geo.index ? geo.toNonIndexed() : geo;
    const p = flat.getAttribute('position') as THREE.BufferAttribute;
    const nn = flat.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(nn.getX(i), nn.getY(i), nn.getZ(i));
      this.uv.push(0, 0);
    }
    geo.dispose();
    if (flat !== geo) flat.dispose();
  }

  toMesh(material: THREE.Material, name: string, castShadow = true): THREE.Mesh | null {
    if (this.pos.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  get triangles(): number {
    return this.pos.length / 9;
  }
}
