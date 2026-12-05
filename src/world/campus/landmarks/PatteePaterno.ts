import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldBuilding } from '../../../data/WorldData';
import type { FacadeWindowSpec } from '../architecture/FacadeGenerator';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Pattee Library (r359265) and Paterno Library (w431940744), one joined cluster.
 *
 * Modelled from ground photos (Wikimedia Commons: "Pattee Library PSU",
 * "Pattee library main entrance", "Pattee Mall PSU", "Penn State University
 * Paterno Library 1-3", "East Entrance Penn State Library") and the OSM plan.
 *
 * Pattee (1940, Mall front): buff brick with limestone trim. A 32 m central
 * pavilion with a three-bay loggia of four square limestone columns, a frieze
 * with roundels, a set-back attic with five tall windows rising to 20.4 m, and
 * lower three-bay wings of two-storey windows between brick piers. Two flights
 * of steps with a landing come down to the Mall.
 * Paterno (2000): paler buff brick, the OSM sawtooth of projecting bays, tall
 * slot windows stacked in dark metal strips, a glazed stair tower, and the
 * low limestone East Entrance pavilion on Curtin Road (absorbed from OSM
 * w431940756) in front of a hipped atrium roof.
 *
 * All geometry is built in a "hand" frame aligned with Pattee's front:
 * +u along the façade (ENE), +v toward the Mall (SSE). Hand coordinates are
 * the values measured from the OSM outline; a small offset keeps them exact.
 */

const PATTEE_ID = 'r359265';
const EAST_ENTRANCE_ID = 'w431940756';
const FALLBACK_THETA = 0.7454;
/** Hand coordinates of the pavilion front centre (from the OSM outline). */
const HAND_PAV_U = -91.05;
const HAND_PAV_V = -277.3;

const COLORS = {
  patteeBrick: 0xc0b394,
  patteeStone: 0xd9d1bd,
  paternoBrick: 0xd6c99a,
  paternoStone: 0xe3dbc6,
};

// ---------------------------------------------------------------------------
// Frame

interface Frame {
  theta: number;
  cos: number;
  sin: number;
  du: number;
  dv: number;
  /** Entrance floor level (top of the Mall steps), world y. */
  floorY: number;
}

function frameFromPattee(pattee: WorldBuilding | undefined, sampleGround: (x: number, z: number) => number): Frame {
  let theta = FALLBACK_THETA;
  const ring = pattee?.footprint.outer ?? [];
  if (ring.length >= 3) {
    let c = 0;
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      const phi = Math.atan2(-dz, dx);
      c += len * Math.cos(4 * phi);
      s += len * Math.sin(4 * phi);
    }
    const base = Math.atan2(s, c) / 4;
    const k = Math.round((FALLBACK_THETA - base) / (Math.PI / 2));
    theta = base + k * (Math.PI / 2);
  }
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  let du = 0;
  let dv = 0;
  if (ring.length >= 3) {
    const local = ring.map((p) => [p[0]! * cos - p[1]! * sin, p[0]! * sin + p[1]! * cos] as const);
    const vF = Math.max(...local.map((p) => p[1]));
    const front = local.filter((p) => Math.abs(p[1] - vF) < 0.5);
    const uMid = (Math.min(...front.map((p) => p[0])) + Math.max(...front.map((p) => p[0]))) * 0.5;
    du = uMid - HAND_PAV_U;
    dv = vF - HAND_PAV_V;
  }
  const frame: Frame = { theta, cos, sin, du, dv, floorY: 0 };
  const [fx, fz] = handToWorld(frame, HAND_PAV_U, HAND_PAV_V - 2.5);
  frame.floorY = sampleGround(fx, fz);
  return frame;
}

function handToWorld(f: Frame, hu: number, hv: number): [number, number] {
  const u = hu + f.du;
  const v = hv + f.dv;
  return [u * f.cos + v * f.sin, -u * f.sin + v * f.cos];
}

function worldToHand(f: Frame, x: number, z: number): [number, number] {
  return [x * f.cos - z * f.sin - f.du, x * f.sin + z * f.cos - f.dv];
}

// ---------------------------------------------------------------------------
// Geometry batch: everything in hand coordinates, merged per material.

type Face = 'S' | 'N' | 'E' | 'W';
const FACE_N: Record<Face, [number, number]> = { S: [0, 1], N: [0, -1], E: [1, 0], W: [-1, 0] };

class Batch {
  private readonly byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  readonly windows: FacadeWindowSpec[] = [];

  constructor(private readonly frame: Frame) {}

  add(mat: THREE.Material, geo: THREE.BufferGeometry): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    }
    g.clearGroups();
    const list = this.byMat.get(mat);
    if (list) list.push(g);
    else this.byMat.set(mat, [g]);
  }

  /** Axis-aligned box in hand coordinates (u along the front, v toward the Mall). */
  box(mat: THREE.Material, u0: number, u1: number, y0: number, y1: number, v0: number, v1: number): void {
    const w = Math.abs(u1 - u0);
    const h = Math.abs(y1 - y0);
    const d = Math.abs(v1 - v0);
    if (w < 0.01 || h < 0.01 || d < 0.01) return;
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate((u0 + u1) * 0.5, (y0 + y1) * 0.5, (v0 + v1) * 0.5);
    this.add(mat, g);
  }

  /** Box along an arbitrary edge: `out` metres proud of the wall, `inn` metres into it. */
  edgeBox(
    mat: THREE.Material,
    a: readonly number[],
    b: readonly number[],
    n: readonly number[],
    out: number,
    inn: number,
    y0: number,
    y1: number,
    ext: number,
  ): void {
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    if (len < 0.05 || y1 - y0 < 0.01) return;
    const g = new THREE.BoxGeometry(len + ext * 2, y1 - y0, out + inn);
    g.rotateY(Math.atan2(n[0]!, n[1]!));
    const off = (out - inn) * 0.5;
    g.translate(
      (a[0]! + b[0]!) * 0.5 + n[0]! * off,
      (y0 + y1) * 0.5,
      (a[1]! + b[1]!) * 0.5 + n[1]! * off,
    );
    this.add(mat, g);
  }

  /** A disc (roundel) facing a direction. */
  disc(mat: THREE.Material, u: number, y: number, v: number, r: number, depth: number, face: Face): void {
    const g = new THREE.CylinderGeometry(r, r, depth, 10);
    g.rotateX(Math.PI / 2);
    const [nu, nv] = FACE_N[face];
    g.rotateY(Math.atan2(nu, nv));
    g.translate(u + nu * depth * 0.5, y, v + nv * depth * 0.5);
    this.add(mat, g);
  }

  /** Hipped roof over a hand-space rectangle, ridge along the longer side. */
  hipRoof(mat: THREE.Material, u0: number, u1: number, v0: number, v1: number, y0: number, rise: number): void {
    const pos: number[] = [];
    const tri = (p: number[], q: number[], r: number[]) => {
      const e1 = new THREE.Vector3(q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!);
      const e2 = new THREE.Vector3(r[0]! - p[0]!, r[1]! - p[1]!, r[2]! - p[2]!);
      const ny = e1.cross(e2).y;
      if (ny >= 0) pos.push(...p, ...q, ...r);
      else pos.push(...p, ...r, ...q);
    };
    const alongU = u1 - u0 >= v1 - v0;
    const half = alongU ? (v1 - v0) * 0.5 : (u1 - u0) * 0.5;
    const yr = y0 + rise;
    const c00 = [u0, y0, v0];
    const c10 = [u1, y0, v0];
    const c11 = [u1, y0, v1];
    const c01 = [u0, y0, v1];
    if (alongU) {
      const vm = (v0 + v1) * 0.5;
      const r0 = [u0 + half, yr, vm];
      const r1 = [u1 - half, yr, vm];
      tri(c00, c10, r1); tri(c00, r1, r0);
      tri(c01, c11, r1); tri(c01, r1, r0);
      tri(c00, c01, r0);
      tri(c10, c11, r1);
    } else {
      const um = (u0 + u1) * 0.5;
      const r0 = [um, yr, v0 + half];
      const r1 = [um, yr, v1 - half];
      tri(c00, c01, r1); tri(c00, r1, r0);
      tri(c10, c11, r1); tri(c10, r1, r0);
      tri(c00, c10, r0);
      tri(c01, c11, r1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    this.add(mat, g);
  }

  /** Non-indexed geometry with groups (ExtrudeGeometry): one material per group. */
  addGrouped(geo: THREE.BufferGeometry, mats: THREE.Material[]): void {
    const src = geo.index ? geo.toNonIndexed() : geo;
    for (const group of src.groups) {
      const mat = mats[group.materialIndex ?? 0] ?? mats[0]!;
      const part = new THREE.BufferGeometry();
      for (const name of ['position', 'normal']) {
        const attr = src.getAttribute(name) as THREE.BufferAttribute | undefined;
        if (!attr) continue;
        const arr = (attr.array as Float32Array).slice(
          group.start * attr.itemSize,
          (group.start + group.count) * attr.itemSize,
        );
        part.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
      }
      this.add(mat, part);
    }
    if (src !== geo) src.dispose();
    geo.dispose();
  }

  /** Window glass (instanced by BuildingGenerator) on a wall plane in hand space. */
  window(u: number, y: number, v: number, w: number, h: number, face: Face): void {
    const [nu, nv] = FACE_N[face];
    this.windowDir(u, y, v, w, h, nu, nv);
  }

  windowDir(u: number, y: number, v: number, w: number, h: number, nu: number, nv: number): void {
    const [x, z] = handToWorld(this.frame, u + nu * 0.02, v + nv * 0.02);
    this.windows.push({ x, y, z, rotY: this.frame.theta + Math.atan2(nu, nv), width: w, height: h });
  }

  build(name: string): { group: THREE.Group; triangles: number; dispose: () => void } {
    const group = new THREE.Group();
    group.name = name;
    group.rotation.y = this.frame.theta;
    const [ox, oz] = handToWorld(this.frame, 0, 0);
    group.position.set(ox, 0, oz);
    const geos: THREE.BufferGeometry[] = [];
    let triangles = 0;
    for (const [mat, list] of this.byMat) {
      const merged = list.length === 1 ? list[0]! : mergeGeometries(list, false);
      if (list.length > 1) for (const g of list) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${name}_${mat.name || mat.uuid.slice(0, 6)}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      geos.push(merged);
      triangles += merged.getAttribute('position').count / 3;
    }
    group.updateMatrixWorld(true);
    return {
      group,
      triangles,
      dispose: () => {
        for (const g of geos) g.dispose();
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Shared helpers

function tinted(base: THREE.MeshStandardMaterial, hex: number, name: string): THREE.MeshStandardMaterial {
  const m = base.clone();
  m.color.setHex(hex);
  m.name = name;
  return m;
}

function pointInRing(ring: readonly (readonly number[])[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1]! > z !== b[1]! > z && x < ((b[0]! - a[0]!) * (z - a[1]!)) / (b[1]! - a[1]!) + a[0]!) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Rows of windows on one rectangular face (hand space), with stone sills.
 * `plane` is the wall's v (S/N) or u (E/W); [a0, a1] the extent along it.
 */
function faceWindows(
  batch: Batch,
  sill: THREE.Material,
  face: Face,
  plane: number,
  a0: number,
  a1: number,
  o: { bay: number; w: number; h: number; floorH: number; firstY: number; topY: number; strip?: THREE.Material },
): void {
  const len = a1 - a0;
  const n = Math.floor(len / o.bay);
  if (n < 1) return;
  const margin = (len - n * o.bay) * 0.5;
  const [nu, nv] = FACE_N[face];
  const alongU = face === 'S' || face === 'N';
  for (let i = 0; i < n; i++) {
    const a = a0 + margin + o.bay * (i + 0.5);
    let lowest = Infinity;
    let highest = -Infinity;
    for (let yc = o.firstY + o.h * 0.5; yc + o.h * 0.5 < o.topY; yc += o.floorH) {
      const u = alongU ? a : plane;
      const v = alongU ? plane : a;
      batch.window(u, yc, v, o.w, o.h, face);
      lowest = Math.min(lowest, yc - o.h * 0.5);
      highest = Math.max(highest, yc + o.h * 0.5);
      if (!o.strip) {
        const sy = yc - o.h * 0.5;
        if (alongU) batch.box(sill, a - o.w * 0.5 - 0.12, a + o.w * 0.5 + 0.12, sy - 0.16, sy, plane, plane + nv * 0.22);
        else batch.box(sill, plane, plane + nu * 0.22, sy - 0.16, sy, a - o.w * 0.5 - 0.12, a + o.w * 0.5 + 0.12);
      }
    }
    if (o.strip && Number.isFinite(lowest)) {
      // Dark metal strip behind a stacked column of windows (spandrels read between panes).
      if (alongU) batch.box(o.strip, a - o.w * 0.5 - 0.1, a + o.w * 0.5 + 0.1, lowest - 0.1, highest + 0.1, plane, plane + nv * 0.03);
      else batch.box(o.strip, plane, plane + nu * 0.03, lowest - 0.1, highest + 0.1, a - o.w * 0.5 - 0.1, a + o.w * 0.5 + 0.1);
    }
  }
}

/** Brick volume with a membrane roof deck and a stone coping all round. */
function volume(
  batch: Batch,
  mats: { brick: THREE.Material; stone: THREE.Material; roof: THREE.Material },
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  bottom: number,
  top: number,
): void {
  batch.box(mats.brick, u0, u1, bottom, top, v0, v1);
  batch.box(mats.roof, u0 + 0.35, u1 - 0.35, top, top + 0.04, v0 + 0.35, v1 - 0.35);
  const c = 0.1;
  const w = 0.45;
  const h = 0.4;
  batch.box(mats.stone, u0 - c, u1 + c, top - 0.25, top + h, v1 - w, v1 + c);
  batch.box(mats.stone, u0 - c, u1 + c, top - 0.25, top + h, v0 - c, v0 + w);
  batch.box(mats.stone, u0 - c, u0 + w, top - 0.25, top + h - 0.01, v0 + w, v1 - w);
  batch.box(mats.stone, u1 - w, u1 + c, top - 0.25, top + h - 0.01, v0 + w, v1 - w);
}

// ---------------------------------------------------------------------------
// Pattee

export function createPatteeLandmark(ctx: LandmarkContext): LandmarkResult {
  const { materials } = ctx;
  const frame = frameFromPattee(ctx.building, ctx.sampleGround);
  const F = frame.floorY;
  const y = (h: number) => F + h;
  const B = Math.min(ctx.groundY, F) - ctx.foundation;
  const batch = new Batch(frame);

  const brick = tinted(materials.walls.historic_brick, COLORS.patteeBrick, 'PatteeBrick');
  const stone = tinted(materials.walls.historic_stone, COLORS.patteeStone, 'PatteeLimestone');
  const metal = materials.roofs.metal;
  const roof = materials.roofs.flat;
  const vm = { brick, stone, roof };
  const glassDark = materials.roofs.slate;
  /**
   * Large steel-sash window on a south-facing wall: dark glazing with a
   * bronze muntin grid (the photos show dark multi-pane sash, not white).
   */
  const pane = (c: number, yc: number, plane: number, w: number, h: number) => {
    const y0 = yc - h * 0.5;
    const y1 = yc + h * 0.5;
    batch.box(glassDark, c - w * 0.5, c + w * 0.5, y0, y1, plane, plane + 0.05);
    for (const t of [-1 / 6, 1 / 6]) {
      batch.box(metal, c + t * w * 1.5 - 0.035, c + t * w * 1.5 + 0.035, y0, y1, plane + 0.05, plane + 0.09);
    }
    const rows = Math.max(1, Math.round(h / 1.1));
    for (let r = 1; r < rows; r++) {
      const yy = y0 + (h * r) / rows;
      batch.box(metal, c - w * 0.5, c + w * 0.5, yy - 0.035, yy + 0.035, plane + 0.05, plane + 0.09);
    }
    batch.box(metal, c - w * 0.5 - 0.06, c + w * 0.5 + 0.06, y1, y1 + 0.08, plane, plane + 0.1);
  };
  const groundAt = (hu: number, hv: number) => {
    const [x, z] = handToWorld(frame, hu, hv);
    return ctx.sampleGround(x, z);
  };

  // --- Central pavilion (1940) -------------------------------------------
  const PU0 = -107;
  const PU1 = -75.1;
  const PV = -277.3; // front of the end bays
  const LV = -280.9; // loggia back wall
  const LU0 = -98.8;
  const LU1 = -83.2;
  const CU = (PU0 + PU1) * 0.5;
  batch.box(brick, PU0, PU1, B, y(12.5), -295, LV);
  batch.box(brick, PU0, LU0, B, y(11), LV, PV);
  batch.box(brick, LU1, PU1, B, y(11), LV, PV);
  // Limestone base course on the end bays.
  batch.box(stone, PU0 - 0.06, LU0 + 0.06, B, y(0.9), LV, PV + 0.06);
  batch.box(stone, LU1 - 0.06, PU1 + 0.06, B, y(0.9), LV, PV + 0.06);
  // Entablature: frieze band over the loggia and end bays, then the cornice.
  batch.box(stone, PU0 - 0.05, PU1 + 0.05, y(11), y(12.5), LV, PV + 0.08);
  batch.box(stone, PU0 - 0.45, PU1 + 0.45, y(12.5), y(13.25), -295.2, PV + 0.5);
  batch.box(stone, PU0 - 0.2, PU1 + 0.2, y(12.25), y(12.5), LV, PV + 0.3);
  batch.box(roof, PU0 + 0.2, PU1 - 0.2, y(13.25), y(13.29), -295, PV + 0.2);
  // Four square limestone columns with simple capitals and bases.
  const colU = [-6.54, -2.18, 2.18, 6.54].map((d) => CU + d);
  for (const c of colU) {
    batch.box(stone, c - 0.72, c + 0.72, y(0.4), y(10.5), PV - 1.45, PV - 0.01);
    batch.box(stone, c - 0.9, c + 0.9, y(10.5), y(11), PV - 1.63, PV + 0.17);
    batch.box(stone, c - 0.88, c + 0.88, y(0), y(0.4), PV - 1.61, PV + 0.15);
    // Roundel in the frieze above each column.
    batch.disc(stone, c, y(11.75), PV + 0.08, 0.42, 0.1, 'S');
  }
  // Loggia floor and the recessed wall: three tall windows over three doors.
  batch.box(stone, LU0, LU1, B, y(0.02), LV, PV);
  const bayU = [-95.36, -91, -86.64];
  for (const c of bayU) {
    pane(c, y(7.55), LV, 2.0, 4.7);
    batch.box(stone, c - 1.15, c + 1.15, y(5.0), y(5.2), LV, LV + 0.2);
    const central = Math.abs(c - CU) < 0.5;
    if (central) {
      // Stone frontispiece round the main door.
      batch.box(stone, c - 1.7, c + 1.7, y(0.02), y(4.9), LV, LV + 0.22);
      batch.box(stone, c - 1.95, c + 1.95, y(4.6), y(5.0), LV, LV + 0.4);
      batch.box(metal, c - 1.1, c + 1.1, y(0.02), y(3.6), LV + 0.22, LV + 0.27);
    } else {
      batch.box(stone, c - 1.2, c + 1.2, y(3.4), y(4.8), LV, LV + 0.1);
      batch.box(metal, c - 0.9, c + 0.9, y(0.02), y(3.4), LV, LV + 0.06);
    }
  }
  // End bays: one tall window above a carved stone panel.
  for (const c of [(PU0 + LU0) * 0.5, (LU1 + PU1) * 0.5]) {
    pane(c, y(8.25), PV, 2.3, 4.7);
    batch.box(stone, c - 1.35, c + 1.35, y(5.75), y(5.9), PV, PV + 0.25);
    batch.box(stone, c - 0.85, c + 0.85, y(1.4), y(4.6), PV, PV + 0.07);
    batch.box(stone, c - 0.55, c + 0.55, y(2.0), y(4.1), PV, PV + 0.14);
  }

  // --- Attic (reading-room clerestory), set back above the pavilion ---------
  const AU0 = CU - 9.5;
  const AU1 = CU + 9.5;
  const AV0 = -292;
  const AV1 = -281;
  batch.box(brick, AU0, AU1, y(13.2), y(19.6), AV0, AV1);
  batch.box(stone, AU0 - 0.06, AU1 + 0.06, y(13.25), y(13.75), AV0 - 0.06, AV1 + 0.06);
  batch.box(stone, AU0 - 0.35, AU1 + 0.35, y(19.6), y(20.4), AV0 - 0.35, AV1 + 0.35);
  batch.box(stone, AU0 - 0.15, AU1 + 0.15, y(19.35), y(19.6), AV0 - 0.15, AV1 + 0.15);
  batch.box(roof, AU0 + 0.1, AU1 - 0.1, y(20.4), y(20.44), AV0 + 0.1, AV1 - 0.1);
  const atticWin = [-6.6, -3.3, 0, 3.3, 6.6].map((d) => CU + d);
  for (let i = 0; i <= atticWin.length; i++) {
    const left = i === 0 ? AU0 : atticWin[i - 1]! + 1.05;
    const right = i === atticWin.length ? AU1 : atticWin[i]! - 1.05;
    batch.box(brick, left, right, y(13.75), y(19.35), AV1, AV1 + 0.3);
  }
  for (const c of atticWin) {
    pane(c, y(15.15), AV1, 2.1, 2.5);
    pane(c, y(17.85), AV1, 2.1, 2.5);
    batch.box(metal, c - 1.05, c + 1.05, y(16.4), y(16.6), AV1, AV1 + 0.12);
    batch.box(stone, c - 1.15, c + 1.15, y(13.75), y(13.9), AV1, AV1 + 0.35);
  }

  // --- Wings: three tall two-storey windows between brick piers -----------
  const WV = -282.4;
  for (const [w0, w1] of [[-126.4, PU0], [PU1, -55.8]] as const) {
    batch.box(brick, w0, w1, B, y(12.4), -298, WV);
    batch.box(roof, w0 + 0.3, w1 - 0.3, y(12.75), y(12.79), -297.8, WV - 0.3);
    const bay = (w1 - w0) / 3;
    const centres = [0, 1, 2].map((i) => w0 + bay * (i + 0.5));
    for (let i = 0; i <= 3; i++) {
      const left = i === 0 ? w0 : centres[i - 1]! + 1.2;
      const right = i === 3 ? w1 : centres[i]! - 1.2;
      batch.box(brick, left, right, y(0.9), y(11.0), WV, WV + 0.38);
    }
    for (const c of centres) {
      pane(c, y(3.15), WV, 2.3, 4.3);
      pane(c, y(8.1), WV, 2.3, 4.4);
      batch.box(metal, c - 1.2, c + 1.2, y(5.3), y(5.9), WV, WV + 0.1);
      batch.box(stone, c - 1.3, c + 1.3, y(0.85), y(1.0), WV, WV + 0.4);
    }
    batch.box(stone, w0 - 0.04, w1 + 0.04, B, y(0.9), WV, WV + 0.45);
    batch.box(stone, w0 - 0.04, w1 + 0.04, y(11.0), y(12.4), WV, WV + 0.45);
    batch.box(stone, w0 - 0.3, w1 + 0.3, y(12.4), y(12.75), -298, WV + 0.75);
  }

  // --- Stack building (1953) and later wings behind ----------------------
  volume(batch, vm, -124.6, -57.7, -329.9, -295, B, y(14));
  const backFirst = Math.max(F, groundAt(-91, -331)) + 1.0;
  faceWindows(batch, stone, 'N', -329.9, -124.6, -57.7, { bay: 4.6, w: 1.7, h: 3.0, floorH: 3.45, firstY: backFirst, topY: y(13.2), strip: metal });
  faceWindows(batch, stone, 'E', -57.7, -329.9, -313.4, { bay: 4.0, w: 1.7, h: 3.0, floorH: 3.45, firstY: y(6.0), topY: y(13.2), strip: metal });
  // West Pattee (1966), lower and stepping down the slope.
  volume(batch, vm, -170.4, -133.4, -329.6, -288.6, B, y(11.5));
  volume(batch, vm, -133.4, -124.6, -326.7, -288.6, B, y(11.5));
  const westG = groundAt(-150, -287);
  const westOpts = { bay: 3.6, w: 1.5, h: 2.2, floorH: 3.4, firstY: Math.min(F, westG) + 0.9, topY: y(10.8) };
  faceWindows(batch, stone, 'S', -288.6, -170.4, -128, westOpts);
  faceWindows(batch, stone, 'W', -170.4, -329.6, -288.6, { ...westOpts, firstY: Math.min(F, groundAt(-171, -309)) + 0.9 });
  faceWindows(batch, stone, 'N', -329.6, -170.4, -133.4, { ...westOpts, firstY: Math.max(F, groundAt(-150, -331)) + 0.9 });
  // East Pattee (1973), now part of the Paterno side.
  volume(batch, vm, -55.8, -48.4, -298, -286.5, B, y(14));
  volume(batch, vm, -48.4, -30.2, -310.6, -294.4, B, y(14));
  volume(batch, vm, -57.7, -37.4, -309.1, -298, B, y(14));
  volume(batch, vm, -49.8, -39, -315.2, -309.1, B, y(14));
  batch.box(brick, -57.7, -56.2, B, y(14), -313.2, -309.1);
  const eastOpts = { bay: 3.4, w: 1.0, h: 2.3, floorH: 3.1, firstY: F + 1.15, topY: y(13.3), strip: metal };
  faceWindows(batch, stone, 'S', -294.4, -48.4, -30.2, { ...eastOpts, firstY: Math.min(F, groundAt(-40, -293)) + 1.15 });
  faceWindows(batch, stone, 'S', -286.5, -55.8, -48.4, eastOpts);

  // --- Front steps down to the Mall: landing between stone cheek blocks ---
  const g0 = groundAt(CU, -264.0);
  const rise = F - g0;
  if (rise > 0.3) {
    const yL = g0 + rise * 0.5;
    const foot = Math.min(g0, F) - 0.8;
    const flight = (uA: number, uB: number, vTop: number, vBottom: number, yTop: number, yBottom: number) => {
      const n = Math.max(1, Math.round((yTop - yBottom) / 0.17));
      const depth = (vBottom - vTop) / n;
      for (let i = 0; i < n; i++) {
        const tread = yBottom + ((i + 1) * (yTop - yBottom)) / n;
        const vFront = vBottom - i * depth;
        batch.box(stone, uA, uB, foot, tread, vFront - depth, vFront);
      }
    };
    flight(-98.0, -84.1, PV, -274, F, yL);
    batch.box(stone, -104, -78.1, foot, yL, -274, -268);
    flight(-104, -78.1, -268, -264.4, yL, g0);
    // Cheek blocks (inscribed plinths) flanking the upper flight.
    batch.box(stone, -104, -98.0, foot, F + 0.95, PV, -274);
    batch.box(stone, -84.1, -78.1, foot, F + 0.95, PV, -274);
    batch.box(stone, -104.1, -97.9, F + 0.95, F + 1.1, PV + 0.1, -273.9);
    batch.box(stone, -84.2, -78.0, F + 0.95, F + 1.1, PV + 0.1, -273.9);
    // Low terrace walls in front of the wings.
    batch.box(stone, -126.4, -104, foot, F + 0.6, -282.4, -280.4);
    batch.box(stone, -78.1, -55.8, foot, F + 0.6, -282.4, -280.4);
  }

  const built = batch.build('LandmarkPattee');
  built.group.userData.disposeExtras = () => {
    built.dispose();
    brick.dispose();
    stone.dispose();
  };
  return { group: built.group, windowSpecs: batch.windows, triangleEstimate: Math.round(built.triangles) };
}

// ---------------------------------------------------------------------------
// Paterno

export function createPaternoLandmark(ctx: LandmarkContext): LandmarkResult {
  const { materials } = ctx;
  const pattee = ctx.data.buildings.find((b) => b.id === PATTEE_ID);
  const frame = frameFromPattee(pattee, ctx.sampleGround);
  const F = frame.floorY;
  const y = (h: number) => F + h;
  const B = Math.min(ctx.groundY, F) - ctx.foundation;
  const batch = new Batch(frame);

  const brick = tinted(materials.walls.historic_brick, COLORS.paternoBrick, 'PaternoBrick');
  const stone = tinted(materials.walls.historic_stone, COLORS.paternoStone, 'PaternoStone');
  const metal = materials.roofs.metal;
  const roof = materials.roofs.flat;
  const groundAt = (hu: number, hv: number) => {
    const [x, z] = handToWorld(frame, hu, hv);
    return ctx.sampleGround(x, z);
  };

  const ring = ctx.building.footprint.outer.map((p) => worldToHand(frame, p[0]!, p[1]!));
  const top = y(17);

  // Body: the OSM outline (with its sawtooth of projecting bays) extruded.
  const shape = new THREE.Shape();
  ring.forEach((p, i) => (i === 0 ? shape.moveTo(p[0], -p[1]) : shape.lineTo(p[0], -p[1])));
  shape.closePath();
  const body = new THREE.ExtrudeGeometry(shape, { depth: top - B, bevelEnabled: false });
  body.rotateX(-Math.PI / 2);
  body.translate(0, B, 0);
  batch.addGrouped(body, [roof, brick]);

  const patteeRing = pattee?.footprint.outer ?? [];
  const isShared = (p: readonly number[]) =>
    patteeRing.some((q) => Math.abs(q[0]! - p[0]!) < 0.05 && Math.abs(q[1]! - p[1]!) < 0.05);
  const worldRing = ctx.building.footprint.outer;

  // Stair tower: the projecting bay facing Curtin Road next to the court.
  let stairEdge = -1;
  let best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const d = Math.hypot((a[0] + b[0]) * 0.5 + 19.55, (a[1] + b[1]) * 0.5 + 332.2);
    if (len > 4 && len < 7.5 && d < best) {
      best = d;
      stairEdge = i;
    }
  });
  if (best > 3) stairEdge = -1;

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    let n = [dz / len, -dx / len];
    const mx = (a[0] + b[0]) * 0.5;
    const mz = (a[1] + b[1]) * 0.5;
    if (pointInRing(ring, mx + n[0]! * 0.2, mz + n[1]! * 0.2)) n = [-n[0]!, -n[1]!];
    const shared = isShared(worldRing[i]!) && isShared(worldRing[(i + 1) % ring.length]!);
    const zig = i % 2 === 0 ? 0 : 0.01;
    // Precast coping all round.
    batch.edgeBox(stone, a, b, n, 0.14, 0.35, y(16.35), top + 0.35 + zig, 0.14);
    if (shared) continue;
    const gMid = groundAt(mx, mz);
    batch.edgeBox(stone, a, b, n, 0.06, 0.2, B, Math.max(F, gMid) + 0.5 + zig, 0.06);
    const ux = dx / len;
    const uz = dz / len;
    if (i === stairEdge) {
      // Glazed stair tower: full-height curtain wall on a dark frame.
      batch.edgeBox(metal, [a[0] + ux * 0.4, a[1] + uz * 0.4], [b[0] - ux * 0.4, b[1] - uz * 0.4], n, 0.04, 0.05, Math.max(F, gMid) + 0.5, y(16.2), 0);
      const cols = 2;
      const cw = (len - 1.0) / cols;
      for (let c = 0; c < cols; c++) {
        const t = 0.5 + cw * (c + 0.5);
        for (let k = 0; k < 5; k++) {
          const yc = y(2.1 + k * 3.0);
          if (yc - 1.4 < gMid + 0.4) continue;
          batch.windowDir(a[0] + ux * t + n[0]! * 0.04, yc, a[1] + uz * t + n[1]! * 0.04, cw - 0.12, 2.8, n[0]!, n[1]!);
        }
      }
      continue;
    }
    if (len < 3.5) continue;
    const count = Math.max(1, Math.round(len / 3.4));
    const step = len / count;
    for (let c = 0; c < count; c++) {
      const t = step * (c + 0.5);
      const px = a[0] + ux * t;
      const pz = a[1] + uz * t;
      let lowest = Infinity;
      let highest = -Infinity;
      for (let k = -2; k < 5; k++) {
        const yc = y(2.3 + k * 3.1);
        if (yc - 1.15 < gMid + 0.45) continue;
        batch.windowDir(px + n[0]! * 0.03, yc, pz + n[1]! * 0.03, 1.0, 2.3, n[0]!, n[1]!);
        lowest = Math.min(lowest, yc - 1.15);
        highest = Math.max(highest, yc + 1.15);
      }
      if (Number.isFinite(lowest)) {
        batch.edgeBox(
          metal,
          [px - ux * 0.6, pz - uz * 0.6],
          [px + ux * 0.6, pz + uz * 0.6],
          n,
          0.03,
          0.02,
          lowest - 0.15,
          highest + 0.15,
          0,
        );
      }
    }
  }

  // --- East Entrance on Curtin Road (OSM w431940756) and the atrium roof ---
  const replacedIds: string[] = [];
  const extraCollision: number[][][] = [];
  const entrance = ctx.data.buildings.find((b) => b.id === EAST_ENTRANCE_ID);
  if (entrance) {
    replacedIds.push(EAST_ENTRANCE_ID);
    extraCollision.push(entrance.footprint.outer.map((p) => [p[0]!, p[1]!]));
  }
  const Ge = groundAt(-44.5, -336);
  const eb = Math.min(Ge, F) - 1.2;
  const ey = (h: number) => Ge + h;
  // End blocks projecting toward the road.
  for (const [u0, u1] of [[-60, -56], [-33, -29]] as const) {
    // Shallow returns (the photo shows a pier-and-lantern return, not a block).
    batch.box(stone, u0, u1, eb, ey(4.4), -334.8, -330);
    batch.box(stone, u0 - 0.25, u1 + 0.25, ey(4.4), ey(4.95), -335.05, -330);
    batch.box(stone, u0 - 0.08, u1 + 0.08, eb, ey(0.6), -334.88, -330);
  }
  // Back wall with three bronze door bays between four square piers.
  batch.box(stone, -56, -33, eb, ey(4.6), -332.4, -330);
  batch.box(stone, -56, -51.25, eb, ey(3.8), -334, -332.4);
  batch.box(stone, -36.75, -33, eb, ey(3.8), -334, -332.4);
  for (const c of [-50.75, -46.25, -41.75, -37.25]) {
    batch.box(stone, c - 0.5, c + 0.5, eb, ey(3.8), -334, -332.4);
  }
  for (const c of [-48.5, -44, -39.5]) {
    batch.box(metal, c - 1.5, c + 1.5, ey(0), ey(2.5), -332.48, -332.4);
    batch.window(c, ey(3.1), -332.4, 3.0, 1.1, 'N');
  }
  batch.box(stone, -56, -33, eb, ey(0.02), -336.5, -334);
  // Entablature (the inscribed band) and cornice.
  batch.box(stone, -56, -33, ey(3.8), ey(4.6), -334.1, -332.4);
  batch.box(stone, -56.1, -32.9, ey(4.6), ey(4.95), -334.45, -330);
  // Hipped atrium roof over the court between Pattee and Paterno.
  batch.box(brick, -57.6, -30.9, eb, ey(5.0), -330, -315.3);
  batch.hipRoof(metal, -57.9, -30.6, -330.2, -315.0, ey(5.0), 3.0);

  const built = batch.build('LandmarkPaterno');
  built.group.userData.disposeExtras = () => {
    built.dispose();
    brick.dispose();
    stone.dispose();
  };
  return {
    group: built.group,
    windowSpecs: batch.windows,
    triangleEstimate: Math.round(built.triangles),
    replacedIds,
    extraCollision,
  };
}
