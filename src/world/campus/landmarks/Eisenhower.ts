import * as THREE from 'three';
import type { RingPolygon, WorldBuilding } from '../../../data/WorldData';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import { buildFootprintLid } from '../architecture/FacadeGeometry';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Eisenhower Auditorium (w55880032), Brutalist brick hall of 1971-74.
 *
 * Massing comes from the six OSM building:parts (house 21.5 m, fly tower
 * 26.5 m, service wings 5-7.5 m, entrance canopy 4-5 m). What the photos add:
 *  - one dark red-brown brick for every mass, blank walls, a thin light coping
 *    on every parapet (Wikimedia "Penn_State_University_Eisenhower_Auditorium",
 *    Penn State 1976 archive photo);
 *  - the entrance front (the finely toothed SW edge of the outline): five
 *    double brick fins proud of a recessed wall, with the six tall slot windows
 *    ("six vertical windows" of Extended Sunset) between them, divided by dark
 *    horizontal mullions;
 *  - a flat dark-grey canopy with a light soffit over a glass lobby, carried on
 *    square brick piers at its front edge (CPA winter entrance photo); the piers
 *    sit at the notches OSM draws in the canopy outline.
 * All static pieces are merged into one mesh per material.
 */

const BRICK = 0x7a4e40;
const DARK_METAL = 0x5b5e62;

/** Entrance-front axis from the toothed SW edge of w390925817 (fitted). */
const FRONT_A: [number, number] = [83.45, -536.2];
const FRONT_B: [number, number] = [95.73, -526.59];
/** Recessed wall / glass line, metres out from A-B; fin tips. */
const FRONT_GLASS_OFFSET = 1.0;
const FRONT_FIN_TIP = 2.25;
/** Fin group centres along A-B (OSM teeth: five groups ~3.27 m apart). */
const FIN_CENTRES = [0.95, 4.12, 7.35, 10.55, 13.95];
/** Canopy pier positions = notches in the w390925820 outline. */
const PIERS: Array<[number, number]> = [
  [78.0, -531.9],
  [83.9, -525.6],
  [91.25, -521.0],
];

type V3 = [number, number, number];

class Batch {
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

function nearestIndex(ring: number[][], p: [number, number]): number {
  let best = 0;
  let bestD = Infinity;
  ring.forEach((q, i) => {
    const d = Math.hypot(q[0]! - p[0], q[1]! - p[1]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Main house ring with the OSM fin teeth replaced by the recessed wall line. */
function houseRing(part: WorldBuilding, nx: number, nz: number): number[][] {
  const ring = part.footprint.outer;
  const ia = nearestIndex(ring, FRONT_A);
  const ib = nearestIndex(ring, FRONT_B);
  const n = ring.length;
  // The teeth are the path between A and B made only of short edges.
  const forward = (ib - ia + n) % n;
  let maxEdge = 0;
  for (let k = 0; k < forward; k++) {
    const p = ring[(ia + k) % n]!;
    const q = ring[(ia + k + 1) % n]!;
    maxEdge = Math.max(maxEdge, Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!));
  }
  const out: number[][] = [];
  const a = ring[ia]!;
  const b = ring[ib]!;
  const a2 = [a[0]! + nx * FRONT_GLASS_OFFSET, a[1]! + nz * FRONT_GLASS_OFFSET];
  const b2 = [b[0]! + nx * FRONT_GLASS_OFFSET, b[1]! + nz * FRONT_GLASS_OFFSET];
  if (maxEdge < 2.5) {
    // ring: A [teeth] B [rest]; keep B..A, then A2, B2.
    for (let k = 0; k <= n - forward; k++) out.push(ring[(ib + k) % n]!);
    out.push(a2, b2);
  } else {
    for (let k = 0; k <= forward; k++) out.push(ring[(ia + k) % n]!);
    out.push(b2, a2);
  }
  return out;
}

export function createEisenhowerLandmark(ctx: LandmarkContext): LandmarkResult {
  const { parts, groundY, foundation, materials } = ctx;
  const group = new THREE.Group();
  group.name = 'LandmarkEisenhower';

  const brickMat = materials.walls.modern_brick.clone();
  brickMat.color.setHex(BRICK);
  brickMat.roughness = 0.9;
  // Smooth painted metal (frame has no procedural seam pattern).
  const darkMat = materials.frame.clone();
  darkMat.color.setHex(DARK_METAL);
  darkMat.metalness = 0.25;
  darkMat.roughness = 0.5;
  const trimMat = materials.trim;
  const roofMat = materials.roofs.flat;
  // Plain tinted glass: the shared window-glass shader draws light frames,
  // blinds and lit rooms per pane, but these tall slots read as one dark sheet
  // with dark mullions in every photo.
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x24272b,
    roughness: 0.1,
    metalness: 0.4,
    envMapIntensity: 1.2,
  });

  const brick = new Batch();
  const trim = new Batch();
  const dark = new Batch();
  const glass = new Batch();
  const roof = new Batch();

  const base = groundY;
  const bottom = groundY - foundation;

  // Front axis.
  const fdx = FRONT_B[0] - FRONT_A[0];
  const fdz = FRONT_B[1] - FRONT_A[1];
  const frontLen = Math.hypot(fdx, fdz);
  const ux = fdx / frontLen;
  const uz = fdz / frontLen;
  // Outward (south-west) normal of the entrance front.
  const nx = -uz;
  const nz = ux;
  const along = (s: number, off: number): [number, number] => [
    FRONT_A[0] + ux * s + nx * off,
    FRONT_A[1] + uz * s + nz * off,
  ];

  // The entrance plaza sits ~2 m above the median outline ground (the site
  // falls to the north-east): seat the lobby, canopy and fins on it.
  const plazaSamples = [-2, 4, 8, 12, 17].map((s) => {
    const p = along(s, 4.5);
    return ctx.sampleGround(p[0], p[1]);
  });
  plazaSamples.sort((a, b) => a - b);
  const floorY = Math.max(base, plazaSamples[2]!);

  const byHeight = (h: number) => parts.find((p) => Math.abs(p.height - h) < 0.05);
  const house = byHeight(21.5);
  const canopy = parts.find((p) => p.minHeight > 0);
  const COPING = 0.38;
  let houseTop = base + 21.5;

  for (const part of parts) {
    if (part === canopy) continue;
    const top = base + part.height;
    const ring = part === house ? houseRing(part, nx, nz) : part.footprint.outer;
    if (part === house) houseTop = top;
    // Thin screen walls (OSM w390925815 is ~0.5 m wide): plain brick slab.
    brick.walls(ring, bottom, top - COPING);
    trim.walls(ring, top - COPING, top + 0.04, 0.05);
    roof.lid({ outer: ring, holes: [] }, top + 0.04);
  }
  if (parts.length === 0) {
    const ring = ctx.building.footprint.outer;
    const top = base + ctx.building.height;
    brick.walls(ring, bottom, top - COPING);
    trim.walls(ring, top - COPING, top + 0.04, 0.05);
    roof.lid(ctx.building.footprint, top + 0.04);
  }

  // --- Entrance front: recessed brick wall (from the house ring), slot glass,
  // dark mullions, and five double brick fins. -------------------------------
  const glassTop = houseTop - 2.6;
  const glassBase = floorY;
  const g0 = along(-0.2, FRONT_GLASS_OFFSET + 0.04);
  const g1 = along(frontLen + 0.2, FRONT_GLASS_OFFSET + 0.04);
  const glassN: V3 = [nx, 0, nz];
  // Slot glazing in storeys so the per-pane shader reads as tall divided lights.
  // UVs stay inside the pane so the shader's light frame is not drawn; the
  // dark mullions are modelled instead.
  const tiers = 6;
  const tierH = (glassTop - glassBase) / tiers;
  for (let t = 0; t < tiers; t++) {
    const y0 = glassBase + t * tierH;
    const y1 = y0 + tierH;
    glass.quad([g0[0], y0, g0[1]], [g1[0], y0, g1[1]], [g1[0], y1, g1[1]], [g0[0], y1, g0[1]], glassN, [0.08, 0.06], [0.44, 0.28]);
    // Mullion band at each tier line (above the lobby doors).
    if (t > 0) {
      const m = along(frontLen * 0.5, FRONT_GLASS_OFFSET + 0.1);
      dark.box(m[0], m[1], y0 - 0.09, y0 + 0.09, ux, uz, frontLen + 0.4, 0.14);
    }
  }
  // Head of the glazing: dark sill band where glass meets brick.
  {
    const m = along(frontLen * 0.5, FRONT_GLASS_OFFSET + 0.1);
    dark.box(m[0], m[1], glassTop - 0.05, glassTop + 0.12, ux, uz, frontLen + 0.4, 0.14);
  }

  const finDepth = FRONT_FIN_TIP - FRONT_GLASS_OFFSET;
  const pierW = 0.6;
  const groupW = 1.75;
  // Fins stand ~0.7 m proud of the recessed parapet (Wikimedia photo).
  const finRise = 0.7;
  const finTop = houseTop - COPING + finRise;
  for (const s of FIN_CENTRES) {
    for (const side of [-1, 1]) {
      const c = along(s + side * (groupW - pierW) * 0.5, FRONT_GLASS_OFFSET + finDepth * 0.5);
      brick.box(c[0], c[1], bottom, finTop, ux, uz, pierW, finDepth);
      trim.box(c[0], c[1], finTop, houseTop + finRise + 0.04, ux, uz, pierW + 0.08, finDepth + 0.08);
    }
    // Shallow web between the two piers (the notch OSM draws in each tooth).
    const web = along(s, FRONT_GLASS_OFFSET + 0.3);
    brick.box(web[0], web[1], bottom, finTop, ux, uz, groupW - 2 * pierW + 0.02, 0.6);
    trim.box(web[0], web[1], finTop, houseTop + finRise + 0.04, ux, uz, groupW - 2 * pierW + 0.02, 0.68);
  }

  // --- Canopy (w390925820): dark fascia, light soffit, brick piers. ---------
  const extraCollision: number[][][] = [];
  if (canopy) {
    const cBot = floorY + canopy.minHeight;
    const cTop = floorY + canopy.height;
    // Deep fascia proud of the slab edge, roof deck on top, light soffit below.
    dark.walls(canopy.footprint.outer, cBot - 0.45, cTop + 0.2, 0.06);
    // Paved entrance terrace under the canopy, with a stone skirt where the
    // ground falls away to the east.
    const pad = canopy.footprint.outer;
    trim.lid({ outer: pad, holes: [] }, floorY + 0.06);
    brick.walls(pad, bottom, floorY + 0.06, 0.02);
    roof.lid(canopy.footprint, cTop + 0.02);
    trim.lid(canopy.footprint, cBot, 'down');
    // Steps down from the terrace wherever the plaza falls away below it
    // (1976 archive photo: a broad flight up to the doors).
    const padSign = ringSignedAreaXZ(pad) >= 0 ? 1 : -1;
    const outline = ctx.building.footprint.outer;
    for (let i = 0; i < pad.length; i++) {
      const a = pad[i]!;
      const b = pad[(i + 1) % pad.length]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < 1.5) continue;
      const ex = (padSign * dz) / len;
      const ez = (-padSign * dx) / len;
      const mx = (a[0]! + b[0]!) * 0.5;
      const mz = (a[1]! + b[1]!) * 0.5;
      if (pointInRing(mx + ex * 0.6, mz + ez * 0.6, outline)) continue;
      const drop = floorY + 0.06 - ctx.sampleGround(mx + ex * 1.4, mz + ez * 1.4);
      if (drop < 0.22) continue;
      const k = Math.min(9, Math.ceil(drop / 0.17));
      const riser = drop / k;
      for (let j = 1; j < k; j++) {
        const off = 0.36 * (j - 0.5) + 0.03;
        trim.box(mx + ex * off, mz + ez * off, bottom, floorY + 0.06 - j * riser, dx / len, dz / len, len + 0.02, 0.36);
      }
    }
    // White block letters standing on the fascia (CPA winter photo):
    // "EISENHOWER" over the doors, "AUDITORIUM" on the east return.
    const cx0 = (FRONT_A[0] + FRONT_B[0]) * 0.5;
    const cz0 = (FRONT_A[1] + FRONT_B[1]) * 0.5;
    const sign = (text: string, a: [number, number], b: [number, number]) => {
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      let ex = -(b[1] - a[1]);
      let ez = b[0] - a[0];
      const el = Math.hypot(ex, ez);
      ex /= el;
      ez /= el;
      if (ex * (mx - cx0) + ez * (mz - cz0) < 0) {
        ex = -ex;
        ez = -ez;
      }
      // Reader faces -e; their right is (ez, -ex).
      const rx = ez;
      const rz = -ex;
      const unit = 0.11;
      letterStrokes(text, unit, (x0, y0, x1, y1, width) => {
        const along0 = (x0 + x1) * 0.5 - width * 0.5;
        const px = mx + rx * along0 * unit - ex * 0.25;
        const pz = mz + rz * along0 * unit - ez * 0.25;
        trim.box(px, pz, cTop + 0.2 + y0 * unit, cTop + 0.2 + y1 * unit, rx, rz, (x1 - x0) * unit, 0.06);
      });
    };
    sign('EISENHOWER', [83.5, -524.0], [90.0, -520.0]);
    sign('AUDITORIUM', [91.3, -519.4], [99.3, -520.8]);

    for (const [px, pz] of PIERS) {
      // Nudge each pier from the edge notch toward the building.
      const x = px - nx * 0.5;
      const z = pz - nz * 0.5;
      brick.box(x, z, bottom, cBot - 0.45, ux, uz, 0.85, 0.85);
      const h = 0.43;
      extraCollision.push([
        [x - ux * h - nx * h, z - uz * h - nz * h],
        [x + ux * h - nx * h, z + uz * h - nz * h],
        [x + ux * h + nx * h, z + uz * h + nz * h],
        [x - ux * h + nx * h, z - uz * h + nz * h],
      ]);
    }
    // Lobby glass on the plain house walls under the canopy, either side of
    // the fin front (the canopy runs past both ends of it).
    const house817 = house ? houseRing(house, nx, nz) : null;
    if (house817) {
      const sign = ringSignedAreaXZ(house817) >= 0 ? 1 : -1;
      const m = house817.length;
      const inCanopy = (x: number, z: number) => pointInRing(x, z, canopy.footprint.outer);
      for (let i = 0; i < m; i++) {
        const a = house817[i]!;
        const b = house817[(i + 1) % m]!;
        const dx = b[0]! - a[0]!;
        const dz = b[1]! - a[1]!;
        const len = Math.hypot(dx, dz);
        if (len < 0.8) continue;
        const ex = (sign * dz) / len;
        const ez = (-sign * dx) / len;
        // Skip the recessed front line itself (already glazed).
        if (Math.abs(ex * nx + ez * nz) > 0.98 && Math.abs((a[0]! - FRONT_A[0]) * nx + (a[1]! - FRONT_A[1]) * nz - FRONT_GLASS_OFFSET) < 0.2) continue;
        const mx = (a[0]! + b[0]!) * 0.5 + ex * 1.5;
        const mz = (a[1]! + b[1]!) * 0.5 + ez * 1.5;
        if (!inCanopy(mx, mz)) continue;
        const o = 0.05;
        const y1 = cBot - 0.4;
        glass.quad(
          [a[0]! + ex * o, floorY, a[1]! + ez * o],
          [b[0]! + ex * o, floorY, b[1]! + ez * o],
          [b[0]! + ex * o, y1, b[1]! + ez * o],
          [a[0]! + ex * o, y1, a[1]! + ez * o],
          [ex, 0, ez],
          [0.08, 0.06],
          [0.44, 0.28],
        );
        // Door-frame head.
        dark.quad(
          [a[0]! + ex * (o + 0.02), y1, a[1]! + ez * (o + 0.02)],
          [b[0]! + ex * (o + 0.02), y1, b[1]! + ez * (o + 0.02)],
          [b[0]! + ex * (o + 0.02), y1 + 0.2, b[1]! + ez * (o + 0.02)],
          [a[0]! + ex * (o + 0.02), y1 + 0.2, a[1]! + ez * (o + 0.02)],
          [ex, 0, ez],
        );
      }
    }
  }

  let triangleEstimate = 0;
  const disposables: THREE.BufferGeometry[] = [];
  const add = (b: Batch, mat: THREE.Material, name: string, cast = true) => {
    const mesh = b.toMesh(mat, name, cast);
    if (!mesh) return;
    group.add(mesh);
    disposables.push(mesh.geometry);
    triangleEstimate += b.triangles;
  };
  add(brick, brickMat, 'EisenhowerBrick');
  add(trim, trimMat, 'EisenhowerTrim');
  add(dark, darkMat, 'EisenhowerMetal');
  add(glass, glassMat, 'EisenhowerGlass', false);
  add(roof, roofMat, 'EisenhowerRoof');

  group.userData.disposeExtras = () => {
    for (const g of disposables) g.dispose();
    brickMat.dispose();
    darkMat.dispose();
    glassMat.dispose();
  };

  return { group, windowSpecs: [], triangleEstimate, extraCollision };
}

function pointInRing(x: number, z: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const zi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const zj = ring[j]![1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Block-letter strokes on a 5-unit-tall grid: [x0, y0, x1, y1]. */
const GLYPHS: Record<string, { w: number; s: number[][] }> = {
  E: { w: 3, s: [[0, 0, 1, 5], [1, 4, 3, 5], [1, 2, 2.6, 3], [1, 0, 3, 1]] },
  I: { w: 1, s: [[0, 0, 1, 5]] },
  S: { w: 3, s: [[0, 4, 3, 5], [0, 2.5, 1, 4], [0, 2, 3, 3], [2, 1, 3, 2.5], [0, 0, 3, 1]] },
  N: { w: 3.4, s: [[0, 0, 1, 5], [2.4, 0, 3.4, 5], [1, 3, 1.7, 4.4], [1.7, 1.6, 2.4, 3.4]] },
  H: { w: 3, s: [[0, 0, 1, 5], [2, 0, 3, 5], [1, 2, 2, 3]] },
  O: { w: 3, s: [[0, 0, 1, 5], [2, 0, 3, 5], [1, 4, 2, 5], [1, 0, 2, 1]] },
  W: { w: 4, s: [[0, 0, 1, 5], [3, 0, 4, 5], [1.5, 0, 2.5, 3], [1, 0, 3, 1]] },
  R: { w: 3, s: [[0, 0, 1, 5], [1, 4, 2.4, 5], [2, 2.6, 3, 4.4], [1, 2, 2.4, 3], [2, 0, 3, 2]] },
  A: { w: 3, s: [[0, 0, 1, 4.4], [2, 0, 3, 4.4], [0.6, 4, 2.4, 5], [1, 2, 2, 3]] },
  U: { w: 3, s: [[0, 0, 1, 5], [2, 0, 3, 5], [1, 0, 2, 1]] },
  D: { w: 3, s: [[0, 0, 1, 5], [1, 4, 2.2, 5], [1, 0, 2.2, 1], [2, 0.6, 3, 4.4]] },
  T: { w: 3, s: [[0, 4, 3, 5], [1, 0, 2, 4]] },
  M: { w: 4, s: [[0, 0, 1, 5], [3, 0, 4, 5], [1, 3.4, 1.6, 4.6], [2.4, 3.4, 3, 4.6], [1.6, 2.4, 2.4, 4]] },
};

/** Calls `emit` for each stroke with x in units from the text start. */
function letterStrokes(
  text: string,
  _unit: number,
  emit: (x0: number, y0: number, x1: number, y1: number, width: number) => void,
): void {
  const gap = 1;
  let width = -gap;
  for (const ch of text) width += (GLYPHS[ch]?.w ?? 2) + gap;
  let x = 0;
  for (const ch of text) {
    const g = GLYPHS[ch];
    if (g) for (const st of g.s) emit(x + st[0]!, st[1]!, x + st[2]!, st[3]!, width);
    x += (g?.w ?? 2) + gap;
  }
}
