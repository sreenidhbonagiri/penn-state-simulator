import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PolygonFootprint } from '../Collision';
import { applyFacadeDetail } from '../facadeDetail';
import { BASE, baseTop, decodeSculpt } from './shrine/lionSculpt';

export { blockTop } from './shrine/lionSculpt';

/**
 * The Nittany Lion Shrine (Heinz Warneke, 1942) in its grove beside Rec Hall,
 * near Curtin and Burrowes Roads. Modelled in code from reference photos, no
 * scanned or downloaded art. The lion and its block are sculpted as distance
 * fields (shrine/lionSculpt.ts) and baked offline to public/data/shrine-lion.bin,
 * loaded here once the campus is up: a crouching mountain lion, head low and turned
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

/** Flagstone courses: thickness range (m). */
const COURSE = { min: 0.2, max: 0.34 } as const;
/** Baked sculpture (lion and block), local frame. */
export const SCULPTURE_URL = '/data/shrine-lion.bin';

/** Warm buff limestone (photos: tan in shade, pale pink-cream in sun). */
const LIMESTONE = 0xd8c5ac;
const GRAVEL = 0x76624f; // dark brown pea gravel (photos)
const BOULDER = 0xb9a68d;
/** Flagstone: blue-grey, buff, pinkish brown and pale tan (photos). */
// Thick sandstone slabs: blue-grey and buff, a few warmer (photos).
const FLAGSTONE = [0x8a8f93, 0x979b9d, 0xc6b79e, 0xbcab90, 0xa69a88, 0xcfc2a9, 0x7c8185, 0xb2a48e];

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

/**
 * Stacked flagstone courses of uneven thickness, stepping down under the
 * block's line; stones stand a little proud of or back from the face.
 */
function flagstoneWall(rand: () => number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const crossing = (y: number) => BASE.x0 + ((BASE.headTop - y) / (BASE.headTop - BASE.tailTop)) * (BASE.x1 - BASE.x0);
  const sink = 0.35; // below grade, so slopes never show a gap
  let y0 = 0;
  for (let k = 0; y0 < BASE.headTop - 0.02; k++) {
    const y1 = Math.min(BASE.headTop, y0 + lerpR(rand, COURSE.min, COURSE.max));
    const end = Math.min(BASE.x1, crossing(y0));
    const full = Math.min(end, crossing(y1)); // past here this course is cut by the slope
    let x = BASE.x0 + rand() * 0.06;
    while (x < end - 0.05) {
      let xb = Math.min(end, x + lerpR(rand, 0.35, 1.25));
      if (end - xb < 0.2) xb = end;
      if (x < full && xb > full) xb = full; // split where the top turns sloped
      const front = BASE.halfDepth + (rand() - 0.45) * 0.07;
      const back = BASE.halfDepth + (rand() - 0.45) * 0.07;
      const tA = Math.min(y1, baseTop(x));
      const tB = Math.min(y1, baseTop(xb));
      const bot = k === 0 ? y0 - sink : y0;
      const shade = new THREE.Color(FLAGSTONE[Math.floor(rand() * FLAGSTONE.length)]!).multiplyScalar(0.9 + rand() * 0.16);
      // Joints: each stone stops a little short of its neighbours.
      out.push(paint(slab(x + 0.008, xb - 0.008, -back, front, [bot, bot], [tA - 0.012, tB - 0.012]), shade.getHex()));
      x = xb;
    }
    y0 = y1;
  }
  return out;
}

function lerpR(rand: () => number, a: number, b: number): number {
  return a + (b - a) * rand();
}

/** Turn the baked sculpture into meshes in the shrine's frame. */
export function sculptureMeshes(buffer: ArrayBuffer, frame: THREE.Matrix4, material: THREE.Material): THREE.Mesh[] {
  return decodeSculpt(buffer).map((m, i) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
    // Baked occlusion as vertex colour: crevices, eye rings, toes, the belly over the block.
    const col = new Float32Array(m.ao.length * 3);
    for (let v = 0; v < m.ao.length; v++) {
      const a = 0.5 + 0.5 * m.ao[v]!;
      col[v * 3] = a;
      col[v * 3 + 1] = a;
      col[v * 3 + 2] = a;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
    geo.applyMatrix4(frame);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = ['ShrineBlock', 'ShrineLion', 'ShrineLionHead'][i] ?? `ShrineSculpt${i}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.detailRole = 'surface';
    mesh.userData.surfaceRange = 450;
    return mesh;
  });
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
export function buildNittanyLionShrine(
  groundAt: (x: number, z: number) => number,
  options: { loadSculpture?: boolean } = {},
): ShrineResult {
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

  const limestone = new THREE.MeshStandardMaterial({ color: LIMESTONE, vertexColors: true, roughness: 0.78, metalness: 0 });
  applyFacadeDetail(limestone, 'smooth'); // fine stone grain in world space
  const flag = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, metalness: 0 });
  applyFacadeDetail(flag, 'limestone');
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
  // The sculpture streams in after the campus is built (it is the heaviest prop).
  if (options.loadSculpture ?? (typeof window !== 'undefined' && typeof fetch === 'function')) {
    fetch(SCULPTURE_URL)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${SCULPTURE_URL}: ${r.status}`))))
      .then((buf) => {
        for (const mesh of sculptureMeshes(buf, frame, limestone)) group.add(mesh);
      })
      .catch((err) => console.warn('Nittany Lion Shrine sculpture not loaded:', err));
  }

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
