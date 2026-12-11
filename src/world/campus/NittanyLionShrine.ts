import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PolygonFootprint } from '../Collision';

/**
 * The Nittany Lion Shrine (Heinz Warneke, 1942) in its grove beside Rec Hall,
 * near Curtin and Burrowes Roads. Modelled in code from reference photos, no
 * scanned or downloaded art: a crouching mountain lion, head low and turned
 * toward the visitors' walk, one forepaw reaching over the high end of a
 * sloped, rough-hewn limestone block. The block lies on a low wall of stacked
 * flagstone courses that steps down toward the tail, in a gravel clearing
 * with a few sandstone boulders.
 *
 * Position: the OSM artwork node (n2667525196, 40.7968202 N, 77.8690661 W)
 * in world UTM metres. Orientation: the long axis of Penn State OPP's paved
 * "Lion Shrine" pad (C-MISC-PAVED 1013), head at its west end, the lion's
 * side facing the plaza to the south-south-east (the walk from Curtin Road).
 */

/** Pad centre in world XZ. */
export const SHRINE_CENTER = { x: -527.4, z: -53.0 } as const;
/** Unit vector from the head end to the tail end (west to east-south-east). */
const ALONG: [number, number] = [0.887, -0.463];
/** Unit vector out of the lion's flank toward the plaza (south-south-east). */
const FRONT: [number, number] = [0.463, 0.887];

/** Flagstone wall, local metres: x along the lion (head at -x), z toward the plaza. */
const BASE = { x0: -2.9, x1: 2.7, halfDepth: 1.25, headTop: 1.05, tailTop: 0.4, course: 0.19 };
/** Limestone block lying on the wall. */
const BLOCK = { x0: -2.6, x1: 2.4, halfDepth: 0.85, headThick: 0.8, tailThick: 0.55, chamfer: 0.14 };

const LIMESTONE = 0xdcc6a6;
const GRAVEL = 0x8e8172;
const BOULDER = 0xb8a48a;
const FLAGSTONE = [0xb9ab98, 0xa89a88, 0x9c8f80, 0xc4b5a0, 0x8f877e, 0xb0a08c];

export interface ShrineResult {
  group: THREE.Group;
  /** Solid wall and boulders for the player. */
  colliders: PolygonFootprint[];
  /** The wall footprint: keeps tree trunks off the shrine. */
  trunkClear: PolygonFootprint;
}

/** Seeded so the stones are the same every load. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Top of the flagstone wall (= bottom of the block) along the lion. */
const baseTop = (x: number) => lerp(BASE.headTop, BASE.tailTop, (x - BASE.x0) / (BASE.x1 - BASE.x0));
/** Top of the limestone block, where the lion's paws rest. */
export const blockTop = (x: number) =>
  baseTop(x) + lerp(BLOCK.headThick, BLOCK.tailThick, (x - BLOCK.x0) / (BLOCK.x1 - BLOCK.x0));

/** Local (x, z) to world XZ. */
export function shrineToWorld(x: number, z: number): { x: number; z: number } {
  return {
    x: SHRINE_CENTER.x + x * ALONG[0] + z * FRONT[0],
    z: SHRINE_CENTER.z + x * ALONG[1] + z * FRONT[1],
  };
}

/**
 * A six-sided block between x0 and x1 whose bottom and top heights may differ
 * at each end (stones under the sloping block are cut to its line).
 */
function slab(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  bottom: [number, number],
  top: [number, number],
): THREE.BufferGeometry {
  const v = [
    [x0, bottom[0], z0], [x1, bottom[1], z0], [x1, bottom[1], z1], [x0, bottom[0], z1],
    [x0, top[0], z0], [x1, top[1], z0], [x1, top[1], z1], [x0, top[0], z1],
  ];
  // Outward-facing quads (counter-clockwise seen from outside).
  const quads = [
    [0, 1, 2, 3], // bottom
    [4, 7, 6, 5], // top
    [3, 2, 6, 7], // front (+z)
    [1, 0, 4, 5], // back (-z)
    [0, 3, 7, 4], // head end (-x)
    [2, 1, 5, 6], // tail end (+x)
  ];
  const pos: number[] = [];
  for (const [a, b, c, d] of quads) {
    for (const i of [a, b, c, a, c, d]) pos.push(...(v[i!] as number[]));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function paint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Stacked flagstone courses, stepping down with the block's line. */
function flagstoneWall(rand: () => number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const crossing = (y: number) => BASE.x0 + ((BASE.headTop - y) / (BASE.headTop - BASE.tailTop)) * (BASE.x1 - BASE.x0);
  const sink = 0.35; // below grade, so slopes never show a gap
  for (let k = 0; ; k++) {
    const y0 = k * BASE.course;
    if (y0 >= BASE.headTop) break;
    const y1 = y0 + BASE.course;
    const end = Math.min(BASE.x1, crossing(y0));
    const full = Math.min(end, crossing(y1)); // past here this course is cut by the slope
    let x = BASE.x0 + (k % 2 ? 0 : -0.04);
    while (x < end - 0.05) {
      let xb = Math.min(end, x + 0.45 + rand() * 0.75);
      if (x < full && xb > full) xb = full; // split where the top turns sloped
      const zIn = rand() * 0.05;
      const zOut = rand() * 0.05;
      const tA = Math.min(y1, baseTop(x));
      const tB = Math.min(y1, baseTop(xb));
      const bot = k === 0 ? y0 - sink : y0;
      const shade = FLAGSTONE[Math.floor(rand() * FLAGSTONE.length)]!;
      const c = new THREE.Color(shade).multiplyScalar(0.92 + rand() * 0.14);
      out.push(paint(slab(x, xb - 0.012, -BASE.halfDepth + zIn, BASE.halfDepth - zOut, [bot, bot], [tA - 0.008, tB - 0.008]), c.getHex()));
      x = xb;
    }
  }
  return out;
}

/** The rough-hewn limestone block: chamfered top edges, chisel-rough faces. */
function limestoneBlock(rand: () => number): THREE.BufferGeometry {
  const { x0, x1, halfDepth: w, chamfer: ch } = BLOCK;
  const steps = 20;
  // Cross-section (z, height above the bottom, or depth below the top when `fromTop`).
  const section: Array<{ z: number; y: number; fromTop: boolean; rough: number }> = [
    { z: w, y: 0, fromTop: false, rough: 0 },
    { z: w, y: 0.2, fromTop: false, rough: 1 },
    { z: w, y: ch + 0.12, fromTop: true, rough: 1 },
    { z: w, y: ch, fromTop: true, rough: 0 },
    { z: w - ch, y: 0, fromTop: true, rough: 0 },
    { z: -w + ch, y: 0, fromTop: true, rough: 0 },
    { z: -w, y: ch, fromTop: true, rough: 0 },
    { z: -w, y: ch + 0.12, fromTop: true, rough: 1 },
    { z: -w, y: 0.2, fromTop: false, rough: 1 },
    { z: -w, y: 0, fromTop: false, rough: 0 },
  ];
  const rings: THREE.Vector3[][] = [];
  for (let s = 0; s <= steps; s++) {
    const x = lerp(x0, x1, s / steps);
    const bottom = baseTop(x);
    const top = blockTop(x);
    rings.push(
      section.map((p) => {
        const r = p.rough && s > 0 && s < steps ? (rand() - 0.3) * 0.035 : 0;
        return new THREE.Vector3(x, p.fromTop ? top - p.y : bottom + p.y, p.z + Math.sign(p.z) * r);
      }),
    );
  }
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  const m = section.length;
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < m - 1; i++) {
      const a = rings[s]![i]!;
      const b = rings[s + 1]![i]!;
      const c = rings[s + 1]![i + 1]!;
      const d = rings[s]![i + 1]!;
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  // End caps (fans from the first point; the section is convex).
  const capHead = rings[0]!;
  const capTail = rings[steps]!;
  for (let i = 1; i < m - 1; i++) {
    tri(capHead[0]!, capHead[i]!, capHead[i + 1]!);
    tri(capTail[0]!, capTail[i + 1]!, capTail[i]!);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Fix winding per face: the section runs clockwise seen from the head end.
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const centre = new THREE.Vector3((x0 + x1) / 2, (blockTop(0) + baseTop(0)) / 2, 0);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), mid = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.subVectors(b, a).cross(c.clone().sub(a));
    mid.copy(a).add(b).add(c).divideScalar(3).sub(centre);
    if (n.dot(mid) < 0) {
      p.setXYZ(i + 1, c.x, c.y, c.z);
      p.setXYZ(i + 2, b.x, b.y, b.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** An ellipsoid at `c` with radii `r`, yawed by `yaw` and pitched by `pitch` (radians). */
function blob(c: [number, number, number], r: [number, number, number], yaw = 0, pitch = 0, seg = 18): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7));
  g.scale(r[0], r[1], r[2]);
  if (pitch) g.rotateZ(pitch);
  if (yaw) g.rotateY(yaw);
  g.translate(c[0], c[1], c[2]);
  return g;
}

/** A round-ended limb from `a` to `b`. */
function limb(a: THREE.Vector3, b: THREE.Vector3, radius: number): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CapsuleGeometry(radius, Math.max(0.01, len), 5, 12);
  const dir = b.clone().sub(a).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/**
 * One smooth torso lofted along a spine: elliptical rings of (height, width)
 * radii, interpolated so the chest, waist and haunches flow together.
 */
function loft(spine: Array<[number, number, number, number, number]>, ringSeg = 22, steps = 48): THREE.BufferGeometry {
  const path = new THREE.CatmullRomCurve3(spine.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'centripetal');
  const radii = new THREE.CatmullRomCurve3(spine.map(([, , , ry, rz]) => new THREE.Vector3(ry, rz, 0)), false, 'centripetal');
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= steps; s++) {
    const c = path.getPoint(s / steps);
    const r = radii.getPoint(s / steps);
    for (let i = 0; i < ringSeg; i++) {
      const a = (i / ringSeg) * Math.PI * 2;
      pos.push(c.x, c.y + Math.sin(a) * r.x, c.z + Math.cos(a) * r.y);
    }
  }
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < ringSeg; i++) {
      const a = s * ringSeg + i;
      const b = s * ringSeg + ((i + 1) % ringSeg);
      const c = a + ringSeg;
      const d = b + ringSeg;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** The crouching lion, standing on the block's sloped top. */
function lion(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const at = (x: number, up: number, z: number) => new THREE.Vector3(x, blockTop(x) + up, z);
  const p3 = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
  const sp = (x: number, up: number, ry: number, rz: number): [number, number, number, number, number] => [x, blockTop(x) + up, 0, ry, rz];

  // Torso: neck base, deep chest and shoulders, tucked waist, high haunches.
  parts.push(
    loft([
      sp(-1.62, 0.92, 0.36, 0.33),
      sp(-1.25, 0.9, 0.52, 0.44),
      sp(-0.8, 0.92, 0.58, 0.48),
      sp(-0.3, 0.98, 0.47, 0.42),
      sp(0.2, 1.06, 0.47, 0.42),
      sp(0.7, 1.16, 0.58, 0.48),
      sp(1.15, 1.13, 0.5, 0.43),
      sp(1.45, 1.02, 0.28, 0.28),
    ]),
  );
  parts.push(blob(p3(at(1.42, 1.02, 0)), [0.3, 0.3, 0.3])); // round the rump

  // Neck and head: low, reaching forward, face turned toward the plaza.
  const turn = 0.85; // radians toward +z
  const face = new THREE.Vector3(-Math.cos(turn), 0, Math.sin(turn));
  const side = new THREE.Vector3(face.z, 0, -face.x);
  parts.push(blob(p3(at(-1.6, 0.9, 0.1)), [0.44, 0.4, 0.4], 0.3, 0.25));
  // rotateY(turn) lays an ellipsoid's x radius along the face direction.
  const head = at(-1.88, 0.84, 0.24);
  parts.push(blob(p3(head), [0.42, 0.34, 0.37], turn, 0));
  const bridge = head.clone().addScaledVector(face, 0.28).add(new THREE.Vector3(0, 0.03, 0));
  parts.push(blob(p3(bridge), [0.2, 0.1, 0.11], turn, -0.25, 12));
  const muzzle = head.clone().addScaledVector(face, 0.33).add(new THREE.Vector3(0, -0.11, 0));
  parts.push(blob(p3(muzzle), [0.23, 0.15, 0.18], turn, 0));
  const nose = head.clone().addScaledVector(face, 0.53).add(new THREE.Vector3(0, -0.05, 0));
  parts.push(blob(p3(nose), [0.07, 0.07, 0.09], turn, 0, 10));
  const chin = head.clone().addScaledVector(face, 0.3).add(new THREE.Vector3(0, -0.24, 0));
  parts.push(blob(p3(chin), [0.14, 0.07, 0.12], turn, 0, 10));
  for (const s of [1, -1]) {
    // Big round eyes, wide set and prominent, under a light brow.
    const eye = head.clone().addScaledVector(face, 0.39).addScaledVector(side, s * 0.16).add(new THREE.Vector3(0, 0.07, 0));
    parts.push(blob(p3(eye), [0.09, 0.09, 0.09], 0, 0, 12));
    const brow = head.clone().addScaledVector(face, 0.3).addScaledVector(side, s * 0.17).add(new THREE.Vector3(0, 0.2, 0));
    parts.push(blob(p3(brow), [0.06, 0.03, 0.08], turn, 0, 10));
    // Small rounded ears, set back and wide on the skull.
    const ear = head.clone().addScaledVector(face, -0.12).addScaledVector(side, s * 0.25).add(new THREE.Vector3(0, 0.28, 0));
    parts.push(blob(p3(ear), [0.06, 0.11, 0.1], turn, 0, 10));
  }

  // Forelegs. Near (plaza side): heavy, planted under the shoulder.
  parts.push(blob(p3(at(-0.85, 0.66, 0.3)), [0.32, 0.42, 0.2], 0, 0.15));
  parts.push(limb(at(-0.9, 0.55, 0.33), at(-1.08, 0.13, 0.38), 0.2));
  parts.push(blob(p3(at(-1.15, 0.08, 0.4)), [0.26, 0.1, 0.19], 0, 0, 12));
  // Far: reaching forward, the paw curled over the block's high end.
  const elbow = at(-1.38, 0.32, -0.1);
  parts.push(limb(at(-0.95, 0.72, -0.24), elbow, 0.2));
  const paw = at(-2.2, 0.13, 0.06);
  parts.push(limb(elbow, paw, 0.17));
  parts.push(blob(p3(paw.clone().add(new THREE.Vector3(-0.08, 0, 0))), [0.29, 0.14, 0.22], 0, 0, 12));

  // Hindquarters: big thighs, hocks low, hind paws forward under the hips.
  for (const s of [1, -1]) {
    parts.push(blob(p3(at(0.78, 0.8, s * 0.3)), [0.62, 0.56, 0.22], 0, -0.3));
    const hock = at(1.32, 0.24, s * 0.34);
    parts.push(limb(at(1.05, 0.5, s * 0.32), hock, 0.17));
    const hindPaw = at(0.62, 0.07, s * 0.38);
    parts.push(limb(hock, hindPaw, 0.14));
    parts.push(blob(p3(hindPaw.clone().add(new THREE.Vector3(-0.07, 0, 0))), [0.25, 0.09, 0.16], 0, 0, 12));
  }

  // Tail: off the rump, curling down behind the haunch to lie on the block.
  const curve = new THREE.CatmullRomCurve3([
    at(1.45, 1.05, 0),
    at(1.86, 0.86, 0.05),
    at(2.04, 0.42, 0.17),
    at(1.86, 0.08, 0.38),
    at(1.3, 0.07, 0.55),
  ]);
  parts.push(new THREE.TubeGeometry(curve, 28, 0.085, 8, false));
  return parts;
}

/** Keep only position + normal, non-indexed, so parts merge. */
function plain(g: THREE.BufferGeometry, keepColor = false): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) {
    if (name !== 'position' && name !== 'normal' && !(keepColor && name === 'color')) out.deleteAttribute(name);
  }
  return out;
}

/**
 * Build the shrine. `groundAt` is the walking surface (terrain plus paving).
 */
export function buildNittanyLionShrine(groundAt: (x: number, z: number) => number): ShrineResult {
  const rand = rng(1942);
  // Level pad: the lowest walking surface under the wall, so it never floats.
  let groundY = Infinity;
  for (const [x, z] of [[BASE.x0, -BASE.halfDepth], [BASE.x1, -BASE.halfDepth], [BASE.x1, BASE.halfDepth], [BASE.x0, BASE.halfDepth], [0, 0]]) {
    const w = shrineToWorld(x!, z!);
    groundY = Math.min(groundY, groundAt(w.x, w.z));
  }
  groundY -= 0.04;

  const group = new THREE.Group();
  group.name = 'NittanyLionShrine';
  // Local frame: +x along the lion toward the tail, +y up, +z toward the plaza.
  // Baked into the geometry: distance culling reads world bounding spheres.
  const frame = new THREE.Matrix4().set(
    ALONG[0], 0, FRONT[0], SHRINE_CENTER.x,
    0, 1, 0, groundY,
    ALONG[1], 0, FRONT[1], SHRINE_CENTER.z,
    0, 0, 0, 1,
  );

  const limestone = new THREE.MeshStandardMaterial({ color: LIMESTONE, roughness: 0.82, metalness: 0 });
  const flag = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, metalness: 0 });
  const gravel = new THREE.MeshStandardMaterial({
    color: GRAVEL,
    roughness: 1,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const boulder = new THREE.MeshStandardMaterial({ color: BOULDER, roughness: 0.9, metalness: 0, flatShading: true });

  const add = (geo: THREE.BufferGeometry | null, mat: THREE.Material, name: string, shadow = true) => {
    if (!geo) return;
    geo.applyMatrix4(frame);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.userData.detailRole = 'surface';
    mesh.userData.surfaceRange = 450;
    group.add(mesh);
  };

  add(mergeGeometries(flagstoneWall(rand).map((g) => plain(g, true)), false), flag, 'ShrineWall');
  add(limestoneBlock(rand), limestone, 'ShrineBlock');
  add(mergeGeometries(lion().map((g) => plain(g)), false), limestone, 'ShrineLion');

  // Gravel clearing: an ellipse draped on the ground, a hair above the paving.
  {
    const seg = 32;
    const rings = 5;
    const rx = 4.4;
    const rz = 3.3;
    const cz = 0.6;
    const vert = (x: number, z: number) => {
      const w = shrineToWorld(x, z);
      return [x, groundAt(w.x, w.z) - groundY + 0.08, z];
    };
    const pt = (r: number, i: number) => vert(Math.cos((i / seg) * Math.PI * 2) * rx * r, cz + Math.sin((i / seg) * Math.PI * 2) * rz * r);
    const pos: number[] = [];
    const centre = vert(0, cz);
    for (let i = 0; i < seg; i++) pos.push(...centre, ...pt(1 / rings, i + 1), ...pt(1 / rings, i));
    for (let k = 1; k < rings; k++) {
      const r0 = k / rings;
      const r1 = (k + 1) / rings;
      for (let i = 0; i < seg; i++) {
        const a = pt(r0, i), b = pt(r0, i + 1), c = pt(r1, i + 1), d = pt(r1, i);
        pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    // Face up whatever the ring order: flip any downward triangle.
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i += 3) {
      const ax = p.getX(i), az = p.getZ(i);
      const ny = (p.getZ(i + 1) - az) * (p.getX(i + 2) - ax) - (p.getX(i + 1) - ax) * (p.getZ(i + 2) - az);
      if (ny < 0) {
        const bx = p.getX(i + 1), by = p.getY(i + 1), bz = p.getZ(i + 1);
        p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
        p.setXYZ(i + 2, bx, by, bz);
      }
    }
    geo.computeVertexNormals();
    add(geo, gravel, 'ShrineGravel', false);
  }

  // Sandstone boulders at the edge of the clearing.
  const colliders: PolygonFootprint[] = [];
  const boulders: THREE.BufferGeometry[] = [];
  const spots: Array<[number, number, number]> = [
    [-4.0, 1.4, 0.75],
    [3.8, 1.9, 0.6],
    [-3.5, -1.5, 0.55],
    [3.4, -1.3, 0.7],
    [0.4, -2.1, 0.5],
  ];
  for (const [x, z, r] of spots) {
    const g = new THREE.DodecahedronGeometry(1, 0);
    g.scale(r * (1.2 + rand() * 0.4), r * (0.55 + rand() * 0.2), r * (0.9 + rand() * 0.3));
    g.rotateY(rand() * Math.PI);
    const w = shrineToWorld(x, z);
    g.translate(x, groundAt(w.x, w.z) - groundY + r * 0.15, z);
    boulders.push(plain(g));
    const ring = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([dx, dz]) => shrineToWorld(x + dx! * 0.9, z + dz! * 0.75));
    colliders.push({ id: `shrine_boulder_${colliders.length}`, vertices: ring });
  }
  add(mergeGeometries(boulders, false), boulder, 'ShrineBoulders');

  const wallRing = [
    [BASE.x0, -BASE.halfDepth],
    [BASE.x1, -BASE.halfDepth],
    [BASE.x1, BASE.halfDepth],
    [BASE.x0, BASE.halfDepth],
  ].map(([x, z]) => shrineToWorld(x!, z!));
  const trunkClear: PolygonFootprint = { id: 'nittany_lion_shrine', vertices: wallRing };
  colliders.unshift(trunkClear);

  return { group, colliders, trunkClear };
}
