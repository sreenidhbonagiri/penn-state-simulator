import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GisSurfacePolygon, RecreationEquipment, RecreationFacilities } from '../../data/WorldData';
import type { PolygonFootprint } from '../Collision';
import { boxCollider, circleCollider } from './propColliders';
import { poolWaterLevel } from './GisSurfaces';

/**
 * Outdoor recreation details from gis-surfaces.json `facilities`
 * (tools/geo/facilities.py): nets, goals and hoops on the OPP court and field
 * lines, chain-link fences round the tennis complexes and the outdoor pool
 * deck, Jeffrey Field's grandstands, and the outdoor pool's lane grid.
 *
 * Dimensions are regulation sizes (NCAA, FIFA, FIH, ITF); every placement was
 * checked against the 2025 PASDA campus imagery.
 */

export interface RecreationResult {
  group: THREE.Group;
  colliders: PolygonFootprint[];
  counts: { equipment: number; fenceMetres: number; stands: number; poolLanes: number };
}

type Part = { mat: MatKey; geo: THREE.BufferGeometry };
type MatKey = 'white' | 'yellow' | 'orange' | 'steel' | 'net' | 'tennisNet' | 'board' | 'fence' | 'post' | 'seat' | 'riser' | 'lane' | 'coping';

const POST_SPACING = 3.0;
const LANE_SPACING = 2.5;

/** A grey-wire chain-link tile (one tile = 0.4 m), alpha where the wire is. */
function chainLinkTexture(): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // Two diamonds per tile: wires along both diagonals.
      const a = (x + y) % (n / 2);
      const b = (x - y + n) % (n / 2);
      const wire = a <= 1 || b <= 1;
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = wire ? 235 : 0;
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function materials(): Record<MatKey, THREE.Material> {
  const std = (color: number, roughness = 0.6, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const netTex = chainLinkTexture();
  const fenceTex = netTex;
  const see = (color: number, map: THREE.Texture, opacity: number) =>
    new THREE.MeshStandardMaterial({
      color,
      map,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 0.8,
    });
  return {
    white: std(0xf2f2ee, 0.45),
    yellow: std(0xf1c40f, 0.45),
    orange: std(0xf07020, 0.5),
    steel: std(0x8d949a, 0.45, 0.5),
    net: see(0xf4f4f4, netTex, 0.9),
    tennisNet: see(0x1d1f1d, netTex, 0.95),
    board: std(0xe9eef0, 0.3),
    fence: see(0x3b3f3c, fenceTex, 0.85),
    post: std(0x34393a, 0.55, 0.4),
    seat: std(0xc9ced3, 0.35, 0.6),
    riser: std(0x7d8186, 0.85),
    coping: std(0xe4e0d6, 0.8),
    lane: (() => {
      const m = std(0x1d3f8c, 0.3);
      m.side = THREE.DoubleSide;
      m.polygonOffset = true;
      m.polygonOffsetFactor = -2;
      return m;
    })(),
  };
}

/** Item frame: local +X across, +Z along the facing, Y up from `y0`. */
class Frame {
  readonly m: THREE.Matrix4;
  constructor(x: number, y0: number, z: number, yaw: number) {
    this.m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y0, z);
  }
  /** World point of a local point. */
  at(lx: number, ly: number, lz: number): THREE.Vector3 {
    return new THREE.Vector3(lx, ly, lz).applyMatrix4(this.m);
  }
}

/** A round bar between two world points. */
function bar(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 6): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, sides, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** A flat panel through four world corners (a-b-c-d, counter-clockwise), uv in metres / tile. */
function panel(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, tile: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, d].flatMap((p) => [p.x, p.y, p.z]), 3));
  const w = a.distanceTo(b) / tile;
  const h = a.distanceTo(d) / tile;
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, w, 0, w, h, 0, h], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}

/** Box in the item frame (centre and size in local metres). */
function box(fr: Frame, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.translate(cx, cy, cz);
  g.applyMatrix4(fr.m);
  return g;
}

/**
 * A goal frame with a net box behind it: mouth `w` x `h` on the goal line,
 * net back `depth` behind (local -Z) at `backH`.
 */
function goal(fr: Frame, w: number, h: number, depth: number, backH: number, r: number, mat: MatKey, parts: Part[]): void {
  const hw = w / 2;
  const L = fr.at(-hw, 0, 0);
  const R = fr.at(hw, 0, 0);
  const LT = fr.at(-hw, h, 0);
  const RT = fr.at(hw, h, 0);
  const LB = fr.at(-hw, 0, -depth);
  const RB = fr.at(hw, 0, -depth);
  const LBT = fr.at(-hw, backH, -depth);
  const RBT = fr.at(hw, backH, -depth);
  parts.push(
    { mat, geo: bar(L, LT, r) },
    { mat, geo: bar(R, RT, r) },
    { mat, geo: bar(LT, RT, r) },
    { mat: 'steel', geo: bar(LB, RB, r * 0.6) },
    { mat: 'steel', geo: bar(LB, LBT, r * 0.6) },
    { mat: 'steel', geo: bar(RB, RBT, r * 0.6) },
    { mat: 'steel', geo: bar(LBT, RBT, r * 0.6) },
    { mat: 'net', geo: panel(RB, LB, LBT, RBT, 0.4) },
    { mat: 'net', geo: panel(LT, RT, RBT, LBT, 0.4) },
    { mat: 'net', geo: panel(L, LB, LBT, LT, 0.4) },
    { mat: 'net', geo: panel(RB, R, RT, RBT, 0.4) },
  );
}

/** A net strung between two posts `w` apart: bottom `y0`, top `y1` at posts, `sag` lower mid-court. */
function strungNet(fr: Frame, w: number, y0: number, y1: number, sag: number, postH: number, postR: number, netMat: MatKey, postMat: MatKey, parts: Part[]): void {
  const hw = w / 2;
  parts.push({ mat: postMat, geo: bar(fr.at(-hw, 0, 0), fr.at(-hw, postH, 0), postR) });
  parts.push({ mat: postMat, geo: bar(fr.at(hw, 0, 0), fr.at(hw, postH, 0), postR) });
  const n = 8;
  for (let i = 0; i < n; i++) {
    const xa = -hw + (w * i) / n;
    const xb = -hw + (w * (i + 1)) / n;
    const top = (x: number) => y1 - sag * (1 - (x / hw) ** 2);
    parts.push({ mat: netMat, geo: panel(fr.at(xa, y0, 0), fr.at(xb, y0, 0), fr.at(xb, top(xb), 0), fr.at(xa, top(xa), 0), 0.2) });
    // White headband.
    parts.push({ mat: 'white', geo: panel(fr.at(xa, top(xa) - 0.06, 0.005), fr.at(xb, top(xb) - 0.06, 0.005), fr.at(xb, top(xb), 0.005), fr.at(xa, top(xa), 0.005), 1) });
  }
}

function equipmentParts(e: RecreationEquipment, y0: number, parts: Part[], colliders: PolygonFootprint[]): void {
  const fr = new Frame(e.x, y0, e.z, e.yaw);
  const id = `rec_${e.k}_${e.x.toFixed(1)}_${e.z.toFixed(1)}`;
  switch (e.k) {
    case 'tennis_net': {
      // ITF: posts 12.8 m apart, net 1.07 m at the posts and 0.914 m at the centre.
      // The net spans local X; the court runs along local Z.
      const w = e.w ?? 12.8;
      strungNet(fr, w, 0.02, 1.07, 0.156, 1.07, 0.04, 'tennisNet', 'post', parts);
      colliders.push(boxCollider(id, e.x, e.z, w, 0.12, e.yaw, y0 + 1.07));
      break;
    }
    case 'volley_net': {
      // Net top 2.43 m, 1 m deep, posts 9.5 m apart.
      const w = e.w ?? 9.5;
      strungNet(fr, w, 1.43, 2.43, 0, 2.55, 0.05, 'net', 'post', parts);
      colliders.push(boxCollider(id, e.x, e.z, w, 0.12, e.yaw, y0 + 2.43));
      break;
    }
    case 'hoop': {
      // Backboard face 1.22 m in from the baseline, rim 3.05 m; the pole
      // stands behind the baseline on an overhang arm.
      const poleZ = -2.0;
      parts.push({ mat: 'post', geo: bar(fr.at(0, 0, poleZ), fr.at(0, 3.9, poleZ), 0.09, 8) });
      parts.push({ mat: 'post', geo: bar(fr.at(0, 3.4, poleZ), fr.at(0, 3.4, -0.08), 0.05) });
      parts.push({ mat: 'board', geo: box(fr, 0, 3.35, -0.04, 1.83, 1.07, 0.05) });
      const rim = new THREE.TorusGeometry(0.23, 0.012, 4, 14);
      rim.rotateX(Math.PI / 2);
      rim.translate(0, 3.05, 0.15 + 0.23);
      rim.applyMatrix4(fr.m);
      parts.push({ mat: 'orange', geo: rim });
      const p = fr.at(0, 0, poleZ);
      colliders.push(circleCollider(id, p.x, p.z, 0.15, y0 + 3.9));
      break;
    }
    case 'uprights': {
      // NCAA: crossbar 3.05 m high, uprights 5.64 m apart rising 9.14 m
      // above it; a gooseneck post 1.8 m behind the end line.
      const back = -1.8;
      parts.push({ mat: 'yellow', geo: bar(fr.at(0, 0, back), fr.at(0, 3.05, back), 0.11, 8) });
      parts.push({ mat: 'yellow', geo: bar(fr.at(0, 3.05, back), fr.at(0, 3.05, 0), 0.08) });
      parts.push({ mat: 'yellow', geo: bar(fr.at(-2.82, 3.05, 0), fr.at(2.82, 3.05, 0), 0.07) });
      parts.push({ mat: 'yellow', geo: bar(fr.at(-2.82, 3.05, 0), fr.at(-2.82, 12.19, 0), 0.05) });
      parts.push({ mat: 'yellow', geo: bar(fr.at(2.82, 3.05, 0), fr.at(2.82, 12.19, 0), 0.05) });
      const p = fr.at(0, 0, back);
      colliders.push(circleCollider(id, p.x, p.z, 0.2, y0 + 3.05));
      break;
    }
    case 'soccer_goal':
      // FIFA: 7.32 x 2.44 m mouth on the goal line; local -Z is off the field.
      goal(fr, 7.32, 2.44, 2.0, 1.0, 0.06, 'white', parts);
      colliders.push(boxCollider(id, e.x, e.z, 7.5, 2.1, e.yaw, y0 + 2.44, -1.0));
      break;
    case 'lacrosse_goal':
      // 1.83 m square mouth, net 2.13 m deep, orange frame.
      goal(fr, 1.83, 1.83, 2.13, 0.05, 0.04, 'orange', parts);
      colliders.push(boxCollider(id, e.x, e.z, 1.95, 2.2, e.yaw, y0 + 1.83, -1.05));
      break;
    case 'hockey_goal': {
      // FIH: 3.66 x 2.14 m mouth, 1.2 m deep, with a 0.46 m backboard.
      goal(fr, 3.66, 2.14, 1.2, 0.46, 0.04, 'white', parts);
      parts.push({ mat: 'post', geo: box(fr, 0, 0.23, -1.2, 3.66, 0.46, 0.03) });
      colliders.push(boxCollider(id, e.x, e.z, 3.8, 1.3, e.yaw, y0 + 2.14, -0.6));
      break;
    }
  }
}

/** Oriented rectangle of a ring: centre, unit long axis, unit short axis, length, width. */
export function orientedRect(ring: number[][]): { c: [number, number]; u: [number, number]; v: [number, number]; L: number; W: number } {
  let best: ReturnType<typeof orientedRect> | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const ux = dx / len;
    const uz = dz / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) {
      const pu = p[0]! * ux + p[1]! * uz;
      const pv = -p[0]! * uz + p[1]! * ux;
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu);
      v0 = Math.min(v0, pv); v1 = Math.max(v1, pv);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea) {
      bestArea = area;
      const cu = (u0 + u1) / 2;
      const cv = (v0 + v1) / 2;
      const c: [number, number] = [cu * ux - cv * uz, cu * uz + cv * ux];
      const du = u1 - u0;
      const dv = v1 - v0;
      best = du >= dv
        ? { c, u: [ux, uz], v: [-uz, ux], L: du, W: dv }
        : { c, u: [-uz, ux], v: [ux, uz], L: dv, W: du };
    }
  }
  return best!;
}

export function buildRecreation(
  facilities: RecreationFacilities | undefined,
  pools: readonly GisSurfacePolygon[],
  poolLift: number,
  groundAt: (x: number, z: number) => number,
  terrainAt: (x: number, z: number) => number,
): RecreationResult {
  const parts: Part[] = [];
  const colliders: PolygonFootprint[] = [];
  const counts = { equipment: 0, fenceMetres: 0, stands: 0, poolLanes: 0 };

  for (const e of facilities?.equipment ?? []) {
    equipmentParts(e, groundAt(e.x, e.z), parts, colliders);
    counts.equipment += 1;
  }

  // Chain-link fences: posts at every vertex and at most 3 m apart, a top
  // rail, fabric to the ground; each run is a thin collider.
  (facilities?.fences ?? []).forEach((fence, fi) => {
    const h = fence.h;
    const pts = fence.p;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = [pts[i]![0]!, pts[i]![1]!];
      const [bx, bz] = [pts[i + 1]![0]!, pts[i + 1]![1]!];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      counts.fenceMetres += len;
      const n = Math.max(1, Math.ceil(len / POST_SPACING));
      for (let k = 0; k < n; k++) {
        const t0 = k / n;
        const t1 = (k + 1) / n;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const g0 = groundAt(x0, z0);
        const g1 = groundAt(x1, z1);
        const p0 = new THREE.Vector3(x0, g0, z0);
        const p1 = new THREE.Vector3(x1, g1, z1);
        const p0t = new THREE.Vector3(x0, g0 + h, z0);
        const p1t = new THREE.Vector3(x1, g1 + h, z1);
        parts.push({ mat: 'fence', geo: panel(p0, p1, p1t, p0t, 0.4) });
        parts.push({ mat: 'post', geo: bar(p0t, p1t, 0.021, 5) });
        parts.push({ mat: 'post', geo: bar(p0, p0t, 0.03, 6) });
      }
      const angle = Math.atan2(bx - ax, bz - az);
      colliders.push(boxCollider(`rec_fence_${fi}_${i}`, (ax + bx) / 2, (az + bz) / 2, 0.12, len, angle, groundAt((ax + bx) / 2, (az + bz) / 2) + h));
    }
    const last = pts[pts.length - 1]!;
    const gl = groundAt(last[0]!, last[1]!);
    parts.push({ mat: 'post', geo: bar(new THREE.Vector3(last[0]!, gl, last[1]!), new THREE.Vector3(last[0]!, gl + h, last[1]!), 0.03, 6) });
  });

  // Grandstands: aluminium rows rising away from the pitch.
  (facilities?.stands ?? []).forEach((st, si) => {
    const o = st.o;
    const [fx, fz] = st.f;
    const c = o.reduce((s, p) => [s[0]! + p[0]! / 4, s[1]! + p[1]! / 4], [0, 0]);
    // Extent along the front direction and across it.
    let f0 = Infinity, f1 = -Infinity, s0 = Infinity, s1 = -Infinity;
    for (const p of o) {
      const df = (p[0]! - c[0]!) * fx + (p[1]! - c[1]!) * fz;
      const ds = -(p[0]! - c[0]!) * fz + (p[1]! - c[1]!) * fx;
      f0 = Math.min(f0, df); f1 = Math.max(f1, df);
      s0 = Math.min(s0, ds); s1 = Math.max(s1, ds);
    }
    const depth = f1 - f0;
    const width = s1 - s0;
    let base = Infinity;
    for (const p of o) base = Math.min(base, terrainAt(p[0]!, p[1]!));
    const rows = Math.max(2, Math.round(depth / 0.85));
    const rise = st.h / rows;
    // Local frame: +Z toward the pitch (front), so rows climb toward -Z.
    const fr = new Frame(c[0]!, base, c[1]!, Math.atan2(fx, fz));
    const rowDepth = depth / rows;
    for (let r = 0; r < rows; r++) {
      const zFront = f1 - r * rowDepth; // row r starts here
      const zBack = f0;
      const top = (r + 1) * rise;
      // Concrete steps, with an aluminium bench along each row's front edge.
      parts.push({ mat: 'riser', geo: box(fr, (s0 + s1) / 2, top / 2, (zFront + zBack) / 2, width, top, zFront - zBack) });
      parts.push({ mat: 'seat', geo: box(fr, (s0 + s1) / 2, top + 0.22, zFront - rowDepth * 0.35, width - 0.4, 0.06, 0.32) });
      parts.push({ mat: 'seat', geo: box(fr, (s0 + s1) / 2, top + 0.1, zFront - rowDepth * 0.35, width - 0.4, 0.2, 0.04) });
    }
    // Back rail.
    parts.push({ mat: 'post', geo: box(fr, (s0 + s1) / 2, st.h + 0.55, f0 + 0.05, width, 1.1, 0.06) });
    colliders.push({ id: `rec_stand_${si}`, vertices: o.map((p) => ({ x: p[0]!, z: p[1]! })), maxY: base + st.h });
    counts.stands += 1;
  });

  // The outdoor pool's lane grid (both ways, 2.5 m lanes), seen in the imagery.
  for (const pool of pools) {
    const r = orientedRect(pool.o);
    const laneY = poolWaterLevel(pool.o, terrainAt) + poolLift + 0.015;
    const lanes = (n: number, along: [number, number], across: [number, number], len: number, span: number) => {
      for (let i = 1; i < n; i++) {
        const off = -span / 2 + (span * i) / n;
        const steps = 1;
        for (let k = 0; k < steps; k++) {
          const a = -len / 2 + 1.5 + ((len - 3) * k) / steps;
          const b = -len / 2 + 1.5 + ((len - 3) * (k + 1)) / steps;
          const pa = [r.c[0] + along[0] * a + across[0] * off, r.c[1] + along[1] * a + across[1] * off];
          const pb = [r.c[0] + along[0] * b + across[0] * off, r.c[1] + along[1] * b + across[1] * off];
          const hw = 0.13;
          const q = (p: number[], s: number) =>
            new THREE.Vector3(p[0]! + across[0] * hw * s, laneY, p[1]! + across[1] * hw * s);
          parts.push({ mat: 'lane', geo: panel(q(pa, -1), q(pb, -1), q(pb, 1), q(pa, 1), 1) });
        }
        counts.poolLanes += 1;
      }
    };
    lanes(Math.round(r.W / LANE_SPACING), r.u, r.v, r.L, r.W);
    lanes(Math.round(r.L / LANE_SPACING), r.v, r.u, r.W, r.L);
    // Coping: a stone lip round the basin, its outer face down into the deck.
    const ring = pool.o;
    let area2 = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      area2 += a[0]! * b[1]! - b[0]! * a[1]!;
    }
    const outSign = area2 > 0 ? -1 : 1; // outward normal side for this winding
    const copeY = laneY + 0.02;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const dx = b[0]! - a[0]!, dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const nx = (dz / len) * outSign, nz = (-dx / len) * outSign;
      const pt = (p: number[], off: number, y: number) => new THREE.Vector3(p[0]! + nx * off, y, p[1]! + nz * off);
      // Extend along the edge so corners close.
      const ux = dx / len, uz = dz / len;
      const a2 = [a[0]! - ux * 0.3, a[1]! - uz * 0.3], b2 = [b[0]! + ux * 0.3, b[1]! + uz * 0.3];
      parts.push({ mat: 'coping', geo: panel(pt(a2, -0.25, copeY), pt(b2, -0.25, copeY), pt(b2, 0.3, copeY), pt(a2, 0.3, copeY), 1) });
      const low = Math.min(terrainAt(a[0]!, a[1]!), terrainAt(b[0]!, b[1]!)) - 0.1;
      parts.push({ mat: 'coping', geo: panel(pt(a2, 0.3, low), pt(b2, 0.3, low), pt(b2, 0.3, copeY), pt(a2, 0.3, copeY), 1) });
    }
    // Nobody walks on the water.
    colliders.push({ id: `rec_pool_${counts.poolLanes}`, vertices: ring.map((p) => ({ x: p[0]!, z: p[1]! })), maxY: laneY + 0.6 });
  }

  const group = new THREE.Group();
  group.name = 'RecreationFacilities';
  const mats = materials();
  const byMat = new Map<MatKey, THREE.BufferGeometry[]>();
  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((g.getAttribute('position').count) * 2), 2));
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    (byMat.get(p.mat) ?? byMat.set(p.mat, []).get(p.mat)!).push(g);
  }
  for (const [key, list] of byMat) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mats[key]);
    mesh.name = `Recreation_${key}`;
    const see = key === 'net' || key === 'tennisNet' || key === 'fence';
    if (key === 'coping') (mats[key] as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    mesh.castShadow = !see && key !== 'lane' && key !== 'coping';
    mesh.receiveShadow = !see;
    group.add(mesh);
  }
  for (const [key, m] of Object.entries(mats)) if (!byMat.has(key as MatKey)) m.dispose();
  counts.fenceMetres = Math.round(counts.fenceMetres);
  return { group, colliders, counts };
}
