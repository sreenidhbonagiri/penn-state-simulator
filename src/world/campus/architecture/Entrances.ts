import * as THREE from 'three';
import type { FacadeArchetypeId } from './PennStateFacades';
import type { WorldPathLike } from '../../../data/WorldData';

/**
 * Building entrances for ordinary campus buildings.
 *
 * OSM rarely maps doors, but the footways do lead to them: a walk that ends
 * at (or within a step of) a wall marks a real entrance. Each such point gets
 * a door assembly in the building's idiom, so walls stop reading as unbroken
 * window grids and every footway arrives somewhere:
 *  - 'classic' (Georgian brick, limestone halls, mid-century brick): a pair of
 *    dark panelled doors under a glazed transom, framed by limestone
 *    pilasters and an entablature, with steps when the door sits above grade;
 *  - 'modern' (ribbon, curtain wall, utility): aluminium-framed glass doors
 *    and sidelights under a flat metal canopy.
 * The assemblies are visual only; collision stays on the footprint.
 */

export type EntranceKind = 'classic' | 'modern' | 'fanlight' | 'lab' | 'portico' | 'colonnade';

export interface EntranceSpec {
  x: number;
  z: number;
  /** Unit vector along the wall. */
  dirX: number;
  dirZ: number;
  /** Unit outward normal. */
  outX: number;
  outZ: number;
}

export interface PathEnd {
  x: number;
  z: number;
}

const ENTRANCE_PATHS = new Set(['footway', 'pedestrian', 'path', 'steps', 'cycleway', 'service']);
/** A walk ending this close to a wall (m) is treated as arriving at a door. */
export const ENTRANCE_REACH = 1.6;
/** Doors keep this far from a wall corner (m). */
const CORNER_CLEAR = 2.0;
const MIN_WALL = 4.5;
const MIN_SPACING = 8;
const MAX_PER_BUILDING = 3;

/** End points of every footway-like way (both ends). */
export function collectPathEnds(paths: readonly WorldPathLike[]): PathEnd[] {
  const out: PathEnd[] = [];
  for (const p of paths) {
    if (!ENTRANCE_PATHS.has(p.highway)) continue;
    if (p.tags?.footway === 'crossing' || p.tags?.footway === 'sidewalk') continue;
    const cl = p.centerline ?? [];
    if (cl.length < 2) continue;
    out.push({ x: cl[0]![0]!, z: cl[0]![1]! }, { x: cl[cl.length - 1]![0]!, z: cl[cl.length - 1]![1]! });
  }
  return out;
}

// Front approaches take priority over service walks in the three-door budget.
// Osmond's walk ends at the centre of a terrace with a door at either end.
// Project the photo-based anchors onto the mapped wall, as for any footway.
const FRONTAGES: Partial<Record<FacadeArchetypeId, PathEnd[]>> = {
  osmond: [{ x: 41.5, z: -197.06 }, { x: 59.54, z: -216.33 }],
  davey: [{ x: 29.07, z: -168.67 }],
  mcallister: [{ x: 34.62, z: -102.54 }],
};

/** These two narrow entrance bays have no ground-floor window behind the door. */
export function isEntranceBay(id: FacadeArchetypeId, x: number, z: number): boolean {
  if (id !== 'mcallister' && id !== 'davey') return false;
  const center = FRONTAGES[id]![0]!;
  return Math.hypot(x - center.x, z - center.z) < 0.5;
}

// Mapped approaches to the columned fronts. Give the principal doors
// priority over rear service walks without increasing the entrance cap.
const PORTALS = new Map<string, PathEnd>([
  ['Carnegie Building', { x: -162.01, z: -16.49 }],
  ['Burrowes Building', { x: -193.93, z: -157.04 }],
  ['Sparks Building', { x: -216.92, z: -26.72 }],
  ['Sackett Building', { x: -3.78, z: 194.89 }],
  ['Willard Building', { x: -90.65, z: 90.35 }],
  ['Henderson Building', { x: 112.52, z: -41.99 }],
]);

export function buildingEntrances(id: FacadeArchetypeId, ring: number[][], ends: readonly PathEnd[], name?: string | null) {
  const classic = ['west_hall', 'classical', 'mcallister', 'old_botany', 'georgian_brick', 'limestone_hall', 'midcentury_brick',
    'midcentury_plain', 'buff_brick', 'residential'].includes(id);
  if (id === 'auditorium') {
    // Three paired doors across the 17 m entrance facing the Mall.
    const main = planEntrances(ring, [{ x: -92.16, z: 4.27 }])[0];
    if (!main) return [];
    return [-4.8, 0, 4.8].map(t => ({
      spec: { ...main, x: main.x + t * main.dirX, z: main.z + t * main.dirZ },
      kind: 'lab' as const,
    }));
  }
  const portal = name ? PORTALS.get(name) : undefined;
  const front = portal ? [portal] : FRONTAGES[id];
  const specs = planEntrances(ring, front ? [...front, ...ends] : ends, id === 'mcallister' || portal ? 3.8 : MIN_WALL);
  return specs.map((spec) => {
    let kind: EntranceKind = classic ? 'classic' : 'modern';
    if (front?.some(p => Math.hypot(p.x - spec.x, p.z - spec.z) < ENTRANCE_REACH)) {
      kind = portal ? 'colonnade' : id === 'mcallister' ? 'fanlight' : id === 'osmond' ? 'lab' : 'portico';
    }
    return { spec, kind };
  });
}

/** Entrances on one footprint ring for the path ends that arrive at it. */
export function planEntrances(ring: number[][], ends: readonly PathEnd[], minWall = MIN_WALL): EntranceSpec[] {
  if (ring.length < 3) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x!);
    maxX = Math.max(maxX, x!);
    minZ = Math.min(minZ, z!);
    maxZ = Math.max(maxZ, z!);
  }
  const inside = (x: number, z: number) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i]!;
      const [xj, zj] = ring[j]!;
      if (zi! > z !== zj! > z && x < ((xj! - xi!) * (z - zi!)) / (zj! - zi!) + xi!) hit = !hit;
    }
    return hit;
  };
  const out: EntranceSpec[] = [];
  for (const end of ends) {
    if (end.x < minX - ENTRANCE_REACH || end.x > maxX + ENTRANCE_REACH) continue;
    if (end.z < minZ - ENTRANCE_REACH || end.z > maxZ + ENTRANCE_REACH) continue;
    let best: { d: number; spec: EntranceSpec } | null = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const len = Math.hypot(dx, dz);
      if (len < minWall) continue;
      const t = ((end.x - a[0]!) * dx + (end.z - a[1]!) * dz) / (len * len);
      const along = len < CORNER_CLEAR * 2 ? len / 2 : THREE.MathUtils.clamp(t * len, CORNER_CLEAR, len - CORNER_CLEAR);
      const px = a[0]! + (dx / len) * along;
      const pz = a[1]! + (dz / len) * along;
      const d = Math.hypot(end.x - px, end.z - pz);
      if (d > ENTRANCE_REACH || (best && d >= best.d)) continue;
      let outX = dz / len;
      let outZ = -dx / len;
      if (inside(px + outX * 0.3, pz + outZ * 0.3)) {
        outX = -outX;
        outZ = -outZ;
      }
      best = { d, spec: { x: px, z: pz, dirX: dx / len, dirZ: dz / len, outX, outZ } };
    }
    if (!best) continue;
    if (out.some((e) => Math.hypot(e.x - best!.spec.x, e.z - best!.spec.z) < MIN_SPACING)) continue;
    out.push(best.spec);
    if (out.length >= MAX_PER_BUILDING) break;
  }
  return out;
}

export interface EntranceMaterials {
  /** Doors, frames, stone surrounds, steps and canopies: one vertex-coloured material. */
  joinery: THREE.Material;
  glass: THREE.Material;
}

export type EntrancePart = 'door' | 'frame' | 'stone' | 'canopy';

/**
 * Colour (sRGB hex), roughness and metalness of each entrance part. They
 * travel per vertex, so every opaque part of every entrance in a chunk merges
 * into a single draw while doors stay dark painted timber, frames clear
 * anodised aluminium, surrounds limestone and canopies standing-seam metal.
 */
export const ENTRANCE_PARTS: Record<EntrancePart, { color: number; roughness: number; metalness: number }> = {
  door: { color: 0x2b2a27, roughness: 0.55, metalness: 0.05 },
  frame: { color: 0xc9cdd0, roughness: 0.4, metalness: 0.4 },
  stone: { color: 0xf0e4d0, roughness: 0.74, metalness: 0.02 },
  canopy: { color: 0x6e7580, roughness: 0.45, metalness: 0.5 },
};

/** The shared entrance material: vertex colour plus per-vertex roughness/metalness. */
export function createEntranceJoinery(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ name: 'EntranceJoinery', vertexColors: true, roughness: 1, metalness: 1 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRM;\nvarying vec2 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRM;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vRM.y;');
  };
  mat.customProgramCacheKey = () => 'entrance-joinery';
  // Keep these through chunk merging (mergeChunkMeshes).
  mat.userData.mergeAttributes = ['color', 'aRM'];
  return mat;
}

const _partColor = new THREE.Color();
function paint(geo: THREE.BufferGeometry, part: EntrancePart): void {
  const spec = ENTRANCE_PARTS[part];
  _partColor.setHex(spec.color);
  const n = geo.getAttribute('position')!.count;
  const color = new Float32Array(n * 3);
  const rm = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    color[i * 3] = _partColor.r;
    color[i * 3 + 1] = _partColor.g;
    color[i * 3 + 2] = _partColor.b;
    rm[i * 2] = spec.roughness;
    rm[i * 2 + 1] = spec.metalness;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geo.setAttribute('aRM', new THREE.BufferAttribute(rm, 2));
}

/**
 * World-space meshes (geometry already transformed) for one entrance. `doorY`
 * is the door threshold, `groundY` the grade outside it.
 */
export function buildEntrance(
  spec: EntranceSpec,
  kind: EntranceKind,
  doorY: number,
  groundY: number,
  mats: EntranceMaterials,
): THREE.Mesh[] {
  const root = new THREE.Group();
  root.position.set(spec.x, doorY, spec.z);
  root.rotation.y = Math.atan2(spec.outX, spec.outZ);
  const box = (w: number, h: number, d: number, part: EntrancePart | 'glass', x: number, y: number, z: number, shadow = false) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (part !== 'glass') paint(geo, part);
    const m = new THREE.Mesh(geo, part === 'glass' ? mats.glass : mats.joinery);
    m.userData.entrancePart = part;
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    root.add(m);
    return m;
  };
  if (kind === 'fanlight' || kind === 'lab') {
    const arch = kind === 'fanlight';
    // Painted paired leaves with glazed upper panels.
    box(2.16, 2.76, 0.15, arch ? 'stone' : 'door', 0, 1.38, 0.08);
    for (const sign of [-1, 1]) {
      box(0.35, 2.86, 0.35, 'stone', sign * 1.23, 1.43, 0.18, true);
      box(0.78, 1.06, 0.04, arch ? 'door' : 'glass', sign * 0.54, 1.95, 0.17);
      box(0.045, 0.42, 0.08, 'frame', sign * 0.15, 1.2, 0.2);
    }
    box(2.84, 0.16, 0.43, 'stone', 0, 2.8, 0.21, true);
    if (arch) {
      // McAllister's semicircular transom and radial glazing bars.
      for (const outer of [true, false]) {
        const geo = new THREE.CircleGeometry(outer ? 1.42 : 1.19, 20, 0, Math.PI);
        paint(geo, outer ? 'stone' : 'door');
        const mesh = new THREE.Mesh(geo, mats.joinery);
        mesh.position.set(0, 2.85, outer ? 0.2 : 0.22);
        root.add(mesh);
      }
      for (let i = -2; i <= 2; i++) {
        const angle = i * Math.PI / 6;
        box(0.044, 1.2, 0.04, 'stone', -0.6 * Math.sin(angle), 2.85 + 0.6 * Math.cos(angle), 0.25).rotation.z = angle;
      }
    } else {
      box(3.04, 0.2, 0.5, 'stone', 0, 3, 0.25, true);
    }
  } else if (kind === 'classic' || kind === 'colonnade') {
    if (kind === 'colonnade') {
      for (const x of [-3.65, -1.68, 1.68, 3.65]) {
        const shaft = new THREE.CylinderGeometry(0.32, 0.4, 7.62, 10, 1, true);
        paint(shaft, 'stone');
        const column = new THREE.Mesh(shaft, mats.joinery);
        column.position.set(x, 4.26, 0.63);
        column.castShadow = column.receiveShadow = true;
        root.add(column);
        box(0.94, 0.62, 0.94, 'stone', x, 0.18, 0.63);
        box(0.96, 0.38, 0.96, 'stone', x, 8.15, 0.63);
      }
      box(8.6, 0.72, 1.24, 'stone', 0, 8.7, 0.62, true);
      box(9, 0.2, 1.5, 'stone', 0, 9.14, 0.75, true);
    }
    // Paired panelled doors (with a centre stile) under a glazed transom.
    box(1.84, 2.6, 0.08, 'door', 0, 1.3, 0.04);
    box(0.06, 2.6, 0.1, 'stone', 0, 1.3, 0.06);
    for (const sx of [-0.46, 0.46]) {
      box(0.62, 0.9, 0.03, 'stone', sx, 0.75, 0.1);
      box(0.62, 1.1, 0.03, 'stone', sx, 1.95, 0.1);
      box(0.5, 0.78, 0.04, 'door', sx, 0.75, 0.11);
      box(0.5, 0.98, 0.04, 'door', sx, 1.95, 0.11);
    }
    box(1.84, 0.62, 0.06, 'glass', 0, 2.95, 0.05);
    // Limestone surround: pilasters, entablature and a projecting cornice.
    for (const sx of [-1.12, 1.12]) box(0.36, 3.45, 0.24, 'stone', sx, 1.72, 0.12, true);
    box(2.96, 0.5, 0.3, 'stone', 0, 3.6, 0.15, true);
    box(3.2, 0.14, 0.46, 'stone', 0, 3.92, 0.23, true);
  } else {
    // Glass doors and sidelights in a clear-anodised frame, flat canopy.
    for (const sx of [-0.5, 0.5]) box(0.94, 2.4, 0.05, 'glass', sx, 1.2, 0.04);
    for (const sx of [-1.45, 1.45]) box(0.82, 2.4, 0.05, 'glass', sx, 1.2, 0.04);
    for (const sx of [-1.88, -1.0, 0, 1.0, 1.88]) box(0.08, 2.5, 0.12, 'frame', sx, 1.25, 0.06);
    box(3.84, 0.1, 0.12, 'frame', 0, 2.45, 0.06);
    box(0.7, 0.04, 0.05, 'frame', -0.5, 1.05, 0.1);
    box(0.7, 0.04, 0.05, 'frame', 0.5, 1.05, 0.1);
    if (kind === 'portico') {
      box(6.8, 0.35, 2.1, 'stone', 0, 3.56, 1.05, true);
      box(3.84, 0.84, 0.15, 'door', 0, 2.94, 0.08);
      for (const x of [-2.8, 2.8]) box(0.37, 3.6, 0.37, 'stone', x, 1.6, 1.78, true);
    } else {
      box(4.4, 0.18, 1.7, 'canopy', 0, 3.0, 0.85, true);
      box(4.44, 0.3, 0.06, 'frame', 0, 2.98, 1.71);
    }
  }
  // Steps down to grade when the threshold sits above it.
  const rise = doorY - groundY;
  if (rise > 0.1) {
    const n = Math.min(6, Math.ceil(rise / 0.17));
    const r = rise / n;
    const w = kind === 'classic' ? 3.3 : 4.0;
    for (let i = 0; i < n; i++) {
      const top = -i * r;
      // Each step extends down to grade so nothing floats on slopes.
      const h = top + rise + 0.05;
      box(w + i * 0.1, h, 0.34, 'stone', 0, top - h / 2, 0.2 + i * 0.34);
    }
  }
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  // Bake into world space and detach, so the meshes carry no transform.
  for (const m of meshes) {
    m.geometry.applyMatrix4(m.matrixWorld);
    root.remove(m);
    m.position.set(0, 0, 0);
    m.rotation.set(0, 0, 0);
    m.updateMatrixWorld(true);
  }
  return meshes;
}
