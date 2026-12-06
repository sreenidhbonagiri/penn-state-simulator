import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import { buildFacadeWalls, createFacadeMaterials } from '../architecture/FacadeGeometry';
import { FACADE_ARCHETYPES, type FacadeArchetype } from '../architecture/PennStateFacades';
import { Batch, type V3 } from './meshBatch';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Engineering Collaborative Research and Education Building (ECoRE; Payette,
 * opened 2024), w1204345414, on West Campus north of Earth and Engineering
 * Sciences, with EDIB beyond it and Leonhard to the south-east (College of
 * Engineering master plan).
 *
 * From Payette, Dezeen and Architectural Record photos and text:
 *  - five storeys above grade (one below), ~280,000 sq ft;
 *  - the campus-facing (east / south-east) head is a glass volume with
 *    folded, sloping rooflines, wrapped in dense vertical copper-anodised
 *    aluminium fins with copper spandrel panels;
 *  - the five-storey "Vertical Commons" atrium is the main entrance, glazed
 *    clear at the corner that meets the walk from Westgate, onto a plaza;
 *  - the lab wings behind are iron-spot red-brown brick with punched windows.
 *
 * Approximations: floor heights (ground 5.4 m, then 4.25 m), the crease of
 * the folded roof (a ridge through the atrium corner), fin spacing and
 * twist, and the split between the glass head and the brick wing (x = -668,
 * where the outline narrows) are read off photos, not drawings.
 */

type P2 = [number, number];

const SPLIT_X = -668;
const GROUND_H = 5.4;
const FLOOR_H = 4.25;
const WING_TOP = GROUND_H + 4 * FLOOR_H; // 22.4
const PEAK = 27.2;
const FALL = 0.14;
const ATRIUM_R = 11;
const CAMPUS: P2 = [0.95, 0.31];

const IRONSPOT = 0x5c3226;
const COPPER = 0xa8683e;
const COPPER_DARK = 0x6e4630;
const MULLION = 0x34373b;

/** Plain brick (no shader windows): the wing's openings are modelled below. */
const WING_ARCH: FacadeArchetype = { ...FACADE_ARCHETYPES.blank };

function clipX(ring: P2[], keepEast: boolean): P2[] {
  const f = (p: P2) => (keepEast ? p[0] - SPLIT_X : SPLIT_X - p[0]);
  const out: P2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export function createECoRELandmark(ctx: LandmarkContext): LandmarkResult {
  const { building, groundY: base, foundation, materials, sampleGround } = ctx;
  const group = new THREE.Group();
  group.name = 'LandmarkECoRE';
  const osm = building.footprint.outer.map((p) => [p[0]!, p[1]!] as P2);
  const sign = ringSignedAreaXZ(osm) >= 0 ? 1 : -1;
  const bottom = base - foundation;

  // Atrium corner: the head vertex nearest the walk from Westgate (-615, 395).
  let corner = osm[0]!;
  for (const p of osm) if (Math.hypot(p[0] + 615, p[1] - 395) < Math.hypot(corner[0] + 615, corner[1] - 395)) corner = p;
  const ci = osm.indexOf(corner);
  const prev = osm[(ci - 1 + osm.length) % osm.length]!;
  const next = osm[(ci + 1) % osm.length]!;
  const unit = (a: P2, b: P2): P2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const u1 = unit(corner, prev);
  const u2 = unit(corner, next);
  /** Folded roof: a ridge through the atrium corner, falling both ways. */
  const roofAt = (x: number, z: number) => {
    const d1 = (x - corner[0]) * u1[0] + (z - corner[1]) * u1[1];
    const d2 = (x - corner[0]) * u2[0] + (z - corner[1]) * u2[1];
    return base + Math.max(WING_TOP + 0.6, PEAK - FALL * Math.max(d1, d2, 0));
  };

  const wing = clipX(osm, false);
  const head = clipX(osm, true);

  const facade = createFacadeMaterials();
  const brickMat = facade.get('brick');
  const copperMat = new THREE.MeshStandardMaterial({ color: COPPER, roughness: 0.38, metalness: 0.65, envMapIntensity: 1.2 });
  const panelMat = new THREE.MeshStandardMaterial({ color: COPPER_DARK, roughness: 0.5, metalness: 0.55 });
  const mullionMat = new THREE.MeshStandardMaterial({ color: MULLION, roughness: 0.45, metalness: 0.4 });
  const storeMat = new THREE.MeshStandardMaterial({ color: 0x5d6d74, roughness: 0.1, metalness: 0.35, emissive: 0x3a3a34 });
  storeMat.userData.nightGlow = { day: 0.4, night: 2.2 };
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2a3640, roughness: 0.08, metalness: 0.55, envMapIntensity: 1.2 });
  const clearMat = new THREE.MeshStandardMaterial({ color: 0x8fa6b0, roughness: 0.06, metalness: 0.2, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
  const slabMat = new THREE.MeshStandardMaterial({ color: 0xeeece6, roughness: 0.7, emissive: 0x9a958a });
  slabMat.userData.nightGlow = { day: 0.25, night: 0.9 };
  const pavingMat = new THREE.MeshStandardMaterial({ color: 0xc9c3b6, roughness: 0.92 });
  const ownMats = [storeMat, copperMat, panelMat, mullionMat, glassMat, clearMat, slabMat, pavingMat];

  const disposables: THREE.BufferGeometry[] = [];
  let triangleEstimate = 0;
  const addGeo = (geo: THREE.BufferGeometry | null, mat: THREE.Material, name: string, cast = true) => {
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    disposables.push(geo);
    triangleEstimate += (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
  };
  const add = (b: Batch, mat: THREE.Material, name: string, cast = true) => {
    const mesh = b.toMesh(mat, name, cast);
    if (!mesh) return;
    group.add(mesh);
    disposables.push(mesh.geometry);
    triangleEstimate += b.triangles;
  };

  // ---- Brick wing: iron-spot brick, punched windows, five storeys. ----
  const wingPoly: RingPolygon = { outer: wing, holes: [] };
  const wingWalls = buildFacadeWalls(wingPoly, {
    bottomY: bottom,
    baseY: base,
    topY: base + WING_TOP + 0.9,
    levels: null,
    seed: 0.53,
    archetype: WING_ARCH,
    wallColor: new THREE.Color(IRONSPOT),
  });
  addGeo(dropEdge(wingWalls), brickMat, 'ECoREBrickWing');
  const roof = new Batch();
  roof.lid(wingPoly, base + WING_TOP + 0.3, 'up');
  const metal = new Batch();
  // Mechanical penthouses set back on the wing roof.
  {
    const cx = wing.reduce((s, p) => s + p[0], 0) / wing.length;
    const cz = wing.reduce((s, p) => s + p[1], 0) / wing.length;
    const ax = unit(osm[(ci + 3) % osm.length]!, osm[(ci + 4) % osm.length]!);
    metal.box(cx, cz, base + WING_TOP + 0.3, base + WING_TOP + 4.2, ax[0], ax[1], 22, 9);
    metal.box(cx - ax[0] * 18, cz - ax[1] * 18, base + WING_TOP + 0.3, base + WING_TOP + 2.6, ax[0], ax[1], 7, 6);
  }

  // Punched windows in pairs with dark frames, stacked per storey; taller
  // lab-height glazing on the ground floor.
  const wingGlass = new Batch();
  const frames = new Batch();
  {
    const wsign = ringSignedAreaXZ(wing) >= 0 ? 1 : -1;
    for (let i = 0; i < wing.length; i++) {
      const a = wing[i]!;
      const b = wing[(i + 1) % wing.length]!;
      if (Math.abs(a[0] - SPLIT_X) < 0.05 && Math.abs(b[0] - SPLIT_X) < 0.05) continue;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 5) continue;
      const dx = (b[0] - a[0]) / len;
      const dz = (b[1] - a[1]) / len;
      const n: P2 = [wsign * dz, -wsign * dx];
      const nv: V3 = [n[0], 0, n[1]];
      const pairs = Math.floor((len - 3) / 4.8);
      const start = (len - pairs * 4.8) / 2 + 2.4;
      for (let k = 0; k < pairs; k++) {
        const s0 = start + k * 4.8;
        for (let f = 0; f < 5; f++) {
          const yb = base + (f === 0 ? 0.9 : GROUND_H + (f - 1) * FLOOR_H + 0.85);
          const yt = yb + (f === 0 ? 3.6 : 2.75);
          for (const off of [-0.8, 0.8]) {
            const c = s0 + off;
            const w = 0.65;
            const p: P2 = [a[0] + dx * (c - w) + n[0] * 0.03, a[1] + dz * (c - w) + n[1] * 0.03];
            const q: P2 = [a[0] + dx * (c + w) + n[0] * 0.03, a[1] + dz * (c + w) + n[1] * 0.03];
            wingGlass.quad([p[0], yb, p[1]], [q[0], yb, q[1]], [q[0], yt, q[1]], [p[0], yt, p[1]], nv);
            const cx = a[0] + dx * c + n[0] * 0.08;
            const cz = a[1] + dz * c + n[1] * 0.08;
            frames.box(cx, cz, yb - 0.12, yb, dx, dz, 1.46, 0.16);
            frames.box(cx, cz, yt, yt + 0.1, dx, dz, 1.46, 0.12);
            frames.box(cx, cz, yb, yt, dx, dz, 0.07, 0.08);
          }
        }
      }
    }
  }

  // ---- Glass head with copper fins and the folded roof. ----
  const glass = new Batch();
  const store = new Batch();
  const clear = new Batch();
  const fins = new Batch();
  const panels = new Batch();
  const mullions = new Batch();
  const slabs = new Batch();
  const distCorner = (p: P2) => Math.hypot(p[0] - corner[0], p[1] - corner[1]);
  const door = { a: 0, b: 0, set: false };
  const floorLines = [GROUND_H, GROUND_H + FLOOR_H, GROUND_H + 2 * FLOOR_H, GROUND_H + 3 * FLOOR_H, WING_TOP];
  for (let i = 0; i < head.length; i++) {
    const a = head[i]!;
    const b = head[(i + 1) % head.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.2) continue;
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    const n: P2 = [sign * dz, -sign * dx];
    const onCut = Math.abs(a[0] - SPLIT_X) < 0.05 && Math.abs(b[0] - SPLIT_X) < 0.05;
    const glazed = !onCut;
    const steps = Math.max(1, Math.ceil(len / 1.5));
    const pt = (k: number): P2 => [a[0] + dx * ((len * k) / steps), a[1] + dz * ((len * k) / steps)];
    const nv: V3 = [n[0], 0, n[1]];
    if (!glazed) {
      // Copper-panel back walls (above the wing roof on the cut line).
      const y0 = onCut ? base + WING_TOP : bottom;
      for (let k = 0; k < steps; k++) {
        const p = pt(k);
        const q = pt(k + 1);
        panels.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], roofAt(q[0], q[1]), q[1]], [p[0], roofAt(p[0], p[1]), p[1]], nv);
      }
      continue;
    }
    // The entrance: 4 m from the atrium corner along the longer glazed run.
    if (!door.set && (a === corner || b === corner) && len > 14) {
      const s0 = a === corner ? 2.5 : len - 6.5;
      door.a = s0;
      door.b = s0 + 4;
      door.set = true;
      const da: P2 = [a[0] + dx * door.a, a[1] + dz * door.a];
      const db: P2 = [a[0] + dx * door.b, a[1] + dz * door.b];
      // Folded copper canopy over the doors and a darker door frame.
      const o = (p: P2, d: number): P2 => [p[0] + n[0] * d, p[1] + n[1] * d];
      const ya = base + 4.6;
      const ca = o([da[0] - dx * 1.5, da[1] - dz * 1.5], 4.2);
      const cb = o([db[0] + dx * 1.5, db[1] + dz * 1.5], 3.2);
      panels.quad([da[0] - dx * 1.5, ya, da[1] - dz * 1.5], [db[0] + dx * 1.5, ya, db[1] + dz * 1.5], [cb[0], ya + 0.5, cb[1]], [ca[0], ya + 0.7, ca[1]], [0, 1, 0]);
      panels.quad([da[0] - dx * 1.5, ya - 0.2, da[1] - dz * 1.5], [db[0] + dx * 1.5, ya - 0.2, db[1] + dz * 1.5], [cb[0], ya + 0.3, cb[1]], [ca[0], ya + 0.5, ca[1]], [0, -1, 0]);
      for (const p of [da, db]) mullions.box(p[0] + n[0] * 0.05, p[1] + n[1] * 0.05, base, base + 3.1, dx, dz, 0.18, 0.18);
      mullions.box((da[0] + db[0]) / 2 + n[0] * 0.05, (da[1] + db[1]) / 2 + n[1] * 0.05, base + 3.0, base + 3.2, dx, dz, 4, 0.18);
    }
    for (let k = 0; k < steps; k++) {
      const p = pt(k);
      const q = pt(k + 1);
      const mid: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const atrium = distCorner(mid) < ATRIUM_R;
      const tp = roofAt(p[0], p[1]);
      const tq = roofAt(q[0], q[1]);
      const sheet = atrium ? clear : glass;
      const gf = base + GROUND_H - 0.45;
      sheet.quad([p[0], atrium ? bottom : gf, p[1]], [q[0], atrium ? bottom : gf, q[1]], [q[0], tq, q[1]], [p[0], tp, p[1]], nv);
      if (!atrium) store.quad([p[0], bottom, p[1]], [q[0], bottom, q[1]], [q[0], gf, q[1]], [p[0], gf, p[1]], nv);
      // Copper spandrels at each floor (none in the atrium's clear wall).
      if (!atrium) {
        for (const f of floorLines) {
          const y0 = base + f - 0.45;
          const y1 = base + f + 0.55;
          panels.quad([p[0] + n[0] * 0.03, y0, p[1] + n[1] * 0.03], [q[0] + n[0] * 0.03, y0, q[1] + n[1] * 0.03], [q[0] + n[0] * 0.03, Math.min(y1, tq), q[1] + n[1] * 0.03], [p[0] + n[0] * 0.03, Math.min(y1, tp), p[1] + n[1] * 0.03], nv);
        }
      } else {
        // Vertical Commons: the stacked floors read through the glass.
        for (const f of floorLines.slice(0, 4)) {
          const y = base + f;
          const ip: P2 = [p[0] - n[0] * 0.4, p[1] - n[1] * 0.4];
          const iq: P2 = [q[0] - n[0] * 0.4, q[1] - n[1] * 0.4];
          const jp: P2 = [p[0] - n[0] * 5, p[1] - n[1] * 5];
          const jq: P2 = [q[0] - n[0] * 5, q[1] - n[1] * 5];
          slabs.quad([ip[0], y, ip[1]], [iq[0], y, iq[1]], [jq[0], y, jq[1]], [jp[0], y, jp[1]], [0, 1, 0]);
          slabs.quad([ip[0], y - 0.45, ip[1]], [iq[0], y - 0.45, iq[1]], [iq[0], y, iq[1]], [ip[0], y, ip[1]], nv);
          slabs.quad([ip[0], y - 0.45, ip[1]], [iq[0], y - 0.45, iq[1]], [jq[0], y - 0.45, jq[1]], [jp[0], y - 0.45, jp[1]], [0, -1, 0]);
        }
      }
      // Mullions and the cap that follows the folded roofline.
      mullions.box(p[0] + n[0] * 0.04, p[1] + n[1] * 0.04, base - 0.2, tp, dx, dz, 0.07, 0.1);
      panels.quad([p[0] + n[0] * 0.1, tp - 0.5, p[1] + n[1] * 0.1], [q[0] + n[0] * 0.1, tq - 0.5, q[1] + n[1] * 0.1], [q[0] + n[0] * 0.1, tq + 0.35, q[1] + n[1] * 0.1], [p[0] + n[0] * 0.1, tp + 0.35, p[1] + n[1] * 0.1], nv);
    }
    // Dense vertical copper fins, twisting slowly along the run (photos);
    // they start above the glazed ground floor and stop short of the doors.
    for (let s = 0.45; s < len - 0.2; s += 0.85) {
      const p: P2 = [a[0] + dx * s, a[1] + dz * s];
      if (distCorner(p) < ATRIUM_R - 2 && (s % 1.7) < 0.85) continue;
      const along = Math.hypot(p[0] - corner[0], p[1] - corner[1]);
      const twist = 0.42 * Math.sin(along / 6.5);
      const depth = 0.38 + 0.22 * (0.5 + 0.5 * Math.sin(along / 4.3 + 1));
      const fu: P2 = [n[0] * Math.cos(twist) - n[1] * Math.sin(twist), n[1] * Math.cos(twist) + n[0] * Math.sin(twist)];
      const top = roofAt(p[0], p[1]) - 0.15;
      const y0 = base + (distCorner(p) < ATRIUM_R ? GROUND_H + FLOOR_H : GROUND_H);
      fins.box(p[0] + fu[0] * (depth / 2 + 0.08), p[1] + fu[1] * (depth / 2 + 0.08), y0, top, fu[0], fu[1], depth, 0.07);
    }
  }
  // Folded roof over the head (fine triangles so the crease reads).
  heightLid(roof, head, (x, z) => roofAt(x, z) - 0.15);

  // ---- Plaza in front of the atrium, out to the walk from Westgate. ----
  const plaza: P2[] = [];
  {
    const n1: P2 = [-u1[1] * sign, u1[0] * sign];
    const n2: P2 = [u2[1] * sign, -u2[0] * sign];
    const out = (p: P2, nn: P2, d: number): P2 => [p[0] + nn[0] * d, p[1] + nn[1] * d];
    const far1: P2 = [corner[0] + u1[0] * 26, corner[1] + u1[1] * 26];
    const far2: P2 = [corner[0] + u2[0] * 18, corner[1] + u2[1] * 18];
    const fixN = (nn: P2): P2 => (nn[0] * CAMPUS[0] + nn[1] * CAMPUS[1] >= 0 ? nn : [-nn[0], -nn[1]]);
    const m1 = fixN(n1);
    const m2 = fixN(n2);
    const bis = unit([0, 0], [m1[0] + m2[0], m1[1] + m2[1]]);
    plaza.push(far1, [corner[0], corner[1]], far2, out(far2, m2, 14), out(corner, bis, 20), out(far1, m1, 14));
  }
  const paving = new Batch();
  pavedPatch(paving, plaza, sampleGround);
  add(paving, pavingMat, 'ECoREPlaza', false);

  add(roof, materials.roofs.flat, 'ECoRERoof');
  add(metal, materials.frame, 'ECoREPenthouse');
  add(glass, glassMat, 'ECoREGlass', false);
  add(wingGlass, glassMat, 'ECoREWingWindows', false);
  add(frames, mullionMat, 'ECoREWindowFrames');
  add(store, storeMat, 'ECoREStorefront', false);
  add(clear, clearMat, 'ECoREAtriumGlass', false);
  add(slabs, slabMat, 'ECoREAtriumFloors');
  add(panels, panelMat, 'ECoRECopperPanels');
  add(fins, copperMat, 'ECoRECopperFins');
  add(mullions, mullionMat, 'ECoREMullions');

  group.userData.disposeExtras = () => {
    for (const g of disposables) g.dispose();
    for (const m of ownMats) m.dispose();
    facade.dispose();
  };

  return { group, windowSpecs: [], triangleEstimate, paved: [plaza] };
}

/** Drop wall triangles on the head/wing split line (hidden inside). */
function dropEdge(geo: THREE.BufferGeometry | null): THREE.BufferGeometry | null {
  if (!geo) return null;
  const src = geo.index ? geo.toNonIndexed() : geo;
  const pos = src.getAttribute('position');
  const keep: number[] = [];
  for (let t = 0; t < pos.count; t += 3) {
    let onCut = true;
    for (let k = 0; k < 3; k++) if (Math.abs(pos.getX(t + k) - SPLIT_X) > 0.05) onCut = false;
    if (!onCut) keep.push(t);
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(src.attributes)) {
    const attr = src.getAttribute(name) as THREE.BufferAttribute;
    const arr = new (attr.array.constructor as Float32ArrayConstructor)(keep.length * 3 * attr.itemSize);
    let o = 0;
    for (const t of keep) {
      for (let k = 0; k < 3; k++) {
        for (let c = 0; c < attr.itemSize; c++) arr[o++] = attr.array[(t + k) * attr.itemSize + c]!;
      }
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize, attr.normalized));
  }
  if (src !== geo) src.dispose();
  geo.dispose();
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

function heightLid(batch: Batch, ring: P2[], height: (x: number, z: number) => number): void {
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const emit = (p: P2, q: P2, r: P2, depth: number) => {
    const l = Math.max(Math.hypot(q[0] - p[0], q[1] - p[1]), Math.hypot(r[0] - q[0], r[1] - q[1]), Math.hypot(p[0] - r[0], p[1] - r[1]));
    if (l > 2.5 && depth < 9) {
      const m = (u: P2, v: P2): P2 => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
      const pq = m(p, q);
      const qr = m(q, r);
      const rp = m(r, p);
      emit(p, pq, rp, depth + 1);
      emit(pq, q, qr, depth + 1);
      emit(rp, qr, r, depth + 1);
      emit(pq, qr, rp, depth + 1);
      return;
    }
    const v = [p, q, r].map(([x, z]): V3 => [x, height(x, z), z]);
    const e1 = [v[1]![0] - v[0]![0], v[1]![2] - v[0]![2]];
    const e2 = [v[2]![0] - v[0]![0], v[2]![2] - v[0]![2]];
    const ny = e1[1]! * e2[0]! - e1[0]! * e2[1]!;
    if (ny >= 0) batch.tri(v[0]!, v[1]!, v[2]!, [0, 1, 0], [0, 0], [1, 0], [0, 1]);
    else batch.tri(v[0]!, v[2]!, v[1]!, [0, 1, 0], [0, 0], [0, 1], [1, 0]);
  };
  for (const [i, j, k] of faces) {
    const p = contour[i!]!;
    const q = contour[j!]!;
    const r = contour[k!]!;
    emit([p.x, p.y], [q.x, q.y], [r.x, r.y], 0);
  }
}

/** Paving that follows the ground, as a fine triangulation of the ring. */
function pavedPatch(batch: Batch, ring: P2[], ground: (x: number, z: number) => number): void {
  heightLid(batch, ring, (x, z) => ground(x, z) + 0.06);
}
