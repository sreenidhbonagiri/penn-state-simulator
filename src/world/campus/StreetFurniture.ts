import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldData, WorldPathLike } from '../../data/WorldData';
import { DEFAULT_CHUNK_SIZE_METERS, chunkKey, worldToChunk } from '../chunk/ChunkGrid';
import type { PolygonFootprint } from '../Collision';
import { planStreetSigns, streetSigns } from './StreetSigns';
import { boxCollider, circleCollider } from './propColliders';

/**
 * Lamp posts, benches and bins along the footpath network: dark iron lamps
 * with warm lanterns on the lawn edge every ~28 m, benches facing the walk
 * with a bin beside some (procedural: no campus inventory of these exists).
 * Located props come from data: blue-light emergency phones (Penn State OPP),
 * bollards and bike racks (OSM). Instanced per chunk so distance culling and
 * frustum culling work like the trees; every prop also gets a simple
 * collider (see propColliders.ts).
 */

export const LAMP_SPACING = 28;
export const BENCH_SPACING = 70;
const EDGE_GAP = 0.75;

export interface StreetFurnitureOptions {
  /** Drawn ground height (terrain + pavement). */
  groundAt: (x: number, z: number) => number;
  /** True where furniture must not stand (inside buildings). */
  blocked: (x: number, z: number) => boolean;
  /** Optional: true on pavement (furniture stays on the lawn edge). */
  onPavement?: (x: number, z: number) => boolean;
  /** Props at surveyed positions (phones, bollards, racks). */
  located?: readonly Placement[];
}

export interface Placement {
  kind: 'lamp' | 'bench' | 'bin' | 'phone' | 'bollard' | 'rack';
  x: number;
  z: number;
  /** Yaw so local +Z faces the path. */
  yaw: number;
}

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function walkable(path: WorldPathLike): boolean {
  if (!['footway', 'pedestrian', 'cycleway', 'path'].includes(path.highway)) return false;
  const t = path.tags ?? {};
  if (t.footway === 'crossing' || t.indoor === 'yes' || t.tunnel === 'yes' || t.bridge === 'yes') return false;
  if (typeof t.layer === 'string' && Number(t.layer) !== 0) return false;
  return true;
}

/** Points along each walkable centreline, offset onto the lawn beside it. */
export function planStreetFurniture(
  data: Pick<WorldData, 'paths'>,
  options: StreetFurnitureOptions,
): Placement[] {
  const out: Placement[] = [];
  const taken: Array<[number, number]> = [];
  const grid = new Map<string, number[]>();
  const cellOf = (x: number, z: number) => `${Math.floor(x / 10)},${Math.floor(z / 10)}`;
  const tooClose = (x: number, z: number, r: number) => {
    const cx = Math.floor(x / 10);
    const cz = Math.floor(z / 10);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const i of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
          const [px, pz] = taken[i]!;
          if ((px - x) ** 2 + (pz - z) ** 2 < r * r) return true;
        }
      }
    }
    return false;
  };
  const take = (x: number, z: number) => {
    taken.push([x, z]);
    const key = cellOf(x, z);
    const list = grid.get(key) ?? [];
    list.push(taken.length - 1);
    grid.set(key, list);
  };
  const ok = (x: number, z: number) =>
    !options.blocked(x, z) && !(options.onPavement?.(x, z) ?? false);

  for (const path of data.paths) {
    if (!walkable(path)) continue;
    const cl = path.centerline;
    if (cl.length < 2) continue;
    const half = Math.max(0.6, path.width / 2) + EDGE_GAP;
    let lampAt = LAMP_SPACING * (0.35 + hash01(path.osmId) * 0.5);
    let benchAt = BENCH_SPACING * (0.3 + hash01(path.osmId + 7) * 0.6);
    let walked = 0;
    let n = 0;
    for (let i = 0; i + 1 < cl.length; i++) {
      const ax = cl[i]![0]!;
      const az = cl[i]![1]!;
      const bx = cl[i + 1]![0]!;
      const bz = cl[i + 1]![1]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      // Left normal; lamps on one side, benches on the other.
      const nx = -uz;
      const nz = ux;
      const place = (at: number, side: number, kind: 'lamp' | 'bench', gap: number) => {
        const t = at - walked;
        // Keep clear of corners, where the path turns or meets another.
        if (t < 2 || t > len - 2) return false;
        const x = ax + ux * t + nx * side * (half + gap);
        const z = az + uz * t + nz * side * (half + gap);
        if (!ok(x, z) || tooClose(x, z, kind === 'lamp' ? 14 : 6)) return false;
        // Face the path: local +Z points back toward the centreline.
        const yaw = Math.atan2(-nx * side, -nz * side);
        out.push({ kind, x, z, yaw });
        take(x, z);
        if (kind === 'bench' && hash01(path.osmId + n * 13) > 0.45) {
          const bxp = x + ux * 1.35;
          const bzp = z + uz * 1.35;
          if (ok(bxp, bzp)) out.push({ kind: 'bin', x: bxp, z: bzp, yaw });
        }
        n += 1;
        return true;
      };
      while (lampAt < walked + len) {
        place(lampAt, 1, 'lamp', 0);
        lampAt += LAMP_SPACING;
      }
      while (benchAt < walked + len) {
        place(benchAt, -1, 'bench', 0.35);
        benchAt += BENCH_SPACING;
      }
      walked += len;
    }
  }
  return out;
}

function lampGeometry(): { iron: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.CylinderGeometry(0.16, 0.2, 0.35, 10);
  base.translate(0, 0.175, 0);
  parts.push(base);
  const collar = new THREE.CylinderGeometry(0.1, 0.13, 0.25, 10);
  collar.translate(0, 0.47, 0);
  parts.push(collar);
  const post = new THREE.CylinderGeometry(0.055, 0.075, 3.1, 8);
  post.translate(0, 0.35 + 1.55, 0);
  parts.push(post);
  const ring = new THREE.CylinderGeometry(0.11, 0.08, 0.1, 10);
  ring.translate(0, 3.5, 0);
  parts.push(ring);
  const cap = new THREE.ConeGeometry(0.26, 0.22, 10);
  cap.translate(0, 4.06, 0);
  parts.push(cap);
  const finial = new THREE.SphereGeometry(0.045, 8, 6);
  finial.translate(0, 4.2, 0);
  parts.push(finial);
  const iron = mergeGeometries(parts.map((g) => g.toNonIndexed()), false)!;
  for (const g of parts) g.dispose();
  // Lantern glass: a tapered barrel between the ring and the cap.
  const glass = new THREE.CylinderGeometry(0.2, 0.13, 0.42, 10);
  glass.translate(0, 3.76, 0);
  return { iron, glass };
}

function benchGeometry(): { wood: THREE.BufferGeometry; iron: THREE.BufferGeometry } {
  const wood: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.BoxGeometry(1.7, 0.035, 0.11);
    slat.translate(0, 0.45, 0.13 - i * 0.135);
    wood.push(slat);
  }
  for (let i = 0; i < 2; i++) {
    const slat = new THREE.BoxGeometry(1.7, 0.1, 0.03);
    slat.rotateX(-0.22);
    slat.translate(0, 0.62 + i * 0.15, -0.2 - i * 0.033);
    wood.push(slat);
  }
  const iron: THREE.BufferGeometry[] = [];
  for (const sx of [-0.72, 0.72]) {
    const leg = new THREE.BoxGeometry(0.06, 0.45, 0.5);
    leg.translate(sx, 0.225, 0);
    iron.push(leg);
    const back = new THREE.BoxGeometry(0.05, 0.4, 0.05);
    back.rotateX(-0.22);
    back.translate(sx, 0.66, -0.21);
    iron.push(back);
    const arm = new THREE.BoxGeometry(0.06, 0.04, 0.42);
    arm.translate(sx + Math.sign(sx) * 0.02, 0.64, -0.02);
    iron.push(arm);
  }
  const w = mergeGeometries(wood, false)!;
  const m = mergeGeometries(iron, false)!;
  for (const g of [...wood, ...iron]) g.dispose();
  return { wood: w, iron: m };
}

function binGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.27, 0.24, 0.85, 12);
  body.translate(0, 0.425, 0);
  const lid = new THREE.CylinderGeometry(0.3, 0.3, 0.07, 12);
  lid.translate(0, 0.88, 0);
  const g = mergeGeometries([body, lid], false)!;
  body.dispose();
  lid.dispose();
  return g;
}

/** Blue-light emergency phone: a dark pillar with a call box and a blue lamp. */
function phoneGeometry(): { body: THREE.BufferGeometry; light: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [];
  const pillar = new THREE.BoxGeometry(0.3, 2.45, 0.26);
  pillar.translate(0, 1.225, 0);
  parts.push(pillar);
  const box = new THREE.BoxGeometry(0.36, 0.5, 0.12);
  box.translate(0, 1.35, 0.17);
  parts.push(box);
  const cap = new THREE.BoxGeometry(0.36, 0.06, 0.32);
  cap.translate(0, 2.48, 0);
  parts.push(cap);
  const body = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  const light = new THREE.CylinderGeometry(0.11, 0.13, 0.26, 12);
  light.translate(0, 2.64, 0);
  return { body, light };
}

function bollardGeometry(): THREE.BufferGeometry {
  const post = new THREE.CylinderGeometry(0.1, 0.11, 0.92, 10);
  post.translate(0, 0.46, 0);
  const cap = new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.translate(0, 0.92, 0);
  const g = mergeGeometries([post.toNonIndexed(), cap.toNonIndexed()], false)!;
  post.dispose();
  cap.dispose();
  return g;
}

/** Row of four inverted-U staples (bikes lock across them). */
function rackGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const x = -1.35 + i * 0.9;
    for (const zz of [-0.36, 0.36]) {
      const leg = new THREE.CylinderGeometry(0.03, 0.03, 0.82, 6);
      leg.translate(x, 0.41, zz);
      parts.push(leg.toNonIndexed());
      leg.dispose();
    }
    const top = new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6);
    top.rotateX(Math.PI / 2);
    top.translate(x, 0.82, 0);
    parts.push(top.toNonIndexed());
    top.dispose();
  }
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return g;
}

/** Collider and top height (above its ground) for one placed prop. */
export function propCollider(p: Placement, groundY: number, index: number): PolygonFootprint {
  const id = `prop:${p.kind}:${index}`;
  switch (p.kind) {
    case 'lamp':
      return circleCollider(id, p.x, p.z, 0.2, groundY + 4.3);
    case 'bench':
      return boxCollider(id, p.x, p.z, 1.76, 0.56, p.yaw, groundY + 0.9, -0.03);
    case 'bin':
      return circleCollider(id, p.x, p.z, 0.3, groundY + 0.95);
    case 'phone':
      return boxCollider(id, p.x, p.z, 0.36, 0.34, p.yaw, groundY + 2.7, 0.04);
    case 'bollard':
      return circleCollider(id, p.x, p.z, 0.12, groundY + 1.0);
    case 'rack':
      return boxCollider(id, p.x, p.z, 2.8, 0.8, p.yaw, groundY + 0.9);
  }
}

export interface StreetFurnitureResult {
  group: THREE.Group;
  counts: { lamps: number; benches: number; bins: number; phones: number; bollards: number; racks: number };
  colliders: PolygonFootprint[];
  dispose: () => void;
}

export function generateStreetFurniture(
  data: Pick<WorldData, 'paths'> & Partial<Pick<WorldData, 'roads'>>,
  options: StreetFurnitureOptions,
): StreetFurnitureResult {
  const group = new THREE.Group();
  group.name = 'StreetFurniture';
  const placements = [...planStreetFurniture(data, options), ...(options.located ?? [])];

  const ironMat = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.55, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xfff1d0,
    emissive: 0xffc977,
    emissiveIntensity: 0.9,
    roughness: 0.3,
  });
  // Lamps glow softly by day and brightly at night (World.applyTimeOfDay).
  glassMat.userData.nightGlow = { day: 0.25, night: 3.2 };
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: 0.85 });
  const binMat = new THREE.MeshStandardMaterial({ color: 0x24402f, roughness: 0.7, metalness: 0.2 });
  const phoneMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.5, metalness: 0.3 });
  const blueMat = new THREE.MeshStandardMaterial({
    color: 0x4f7dff,
    emissive: 0x2a5cff,
    emissiveIntensity: 0.8,
    roughness: 0.3,
  });
  blueMat.userData.nightGlow = { day: 0.5, night: 3.0 };
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.4, metalness: 0.6 });

  const lamp = lampGeometry();
  const bench = benchGeometry();
  const bin = binGeometry();
  const phone = phoneGeometry();
  const bollard = bollardGeometry();
  const rack = rackGeometry();
  const kinds: Array<[Placement['kind'], THREE.BufferGeometry, THREE.Material, boolean]> = [
    ['lamp', lamp.iron, ironMat, true],
    ['lamp', lamp.glass, glassMat, false],
    ['bench', bench.wood, woodMat, true],
    ['bench', bench.iron, ironMat, true],
    ['bin', bin, binMat, true],
    ['phone', phone.body, phoneMat, true],
    ['phone', phone.light, blueMat, false],
    ['bollard', bollard, ironMat, true],
    ['rack', rack, steelMat, true],
  ];

  const byChunk = new Map<string, Placement[]>();
  for (const p of placements) {
    const key = chunkKey(worldToChunk(p.x, p.z, DEFAULT_CHUNK_SIZE_METERS));
    const list = byChunk.get(key) ?? [];
    list.push(p);
    byChunk.set(key, list);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  for (const [key, list] of byChunk) {
    for (const [kind, geo, mat, shadow] of kinds) {
      const items = list.filter((p) => p.kind === kind);
      if (items.length === 0) continue;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.name = `Furniture_${kind}_${key}`;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.userData.chunkKey = key;
      mesh.userData.detailRole = 'vegetation';
      items.forEach((p, i) => {
        pos.set(p.x, options.groundAt(p.x, p.z), p.z);
        q.setFromAxisAngle(up, p.yaw);
        m.compose(pos, q, one);
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }

  const counts = {
    lamps: placements.filter((p) => p.kind === 'lamp').length,
    benches: placements.filter((p) => p.kind === 'bench').length,
    bins: placements.filter((p) => p.kind === 'bin').length,
    phones: placements.filter((p) => p.kind === 'phone').length,
    bollards: placements.filter((p) => p.kind === 'bollard').length,
    racks: placements.filter((p) => p.kind === 'rack').length,
  };
  const posts = planStreetSigns(data.roads ?? [], { ...options, located: placements });
  const signs = streetSigns(posts, options.groundAt);
  if (signs) group.add(signs.mesh);
  const colliders = placements.map((p, i) => propCollider(p, options.groundAt(p.x, p.z), i));
  posts.forEach((p, i) => colliders.push(circleCollider('street-sign:' + i, p.x, p.z, 0.07, options.groundAt(p.x, p.z) + 3.4)));
  return {
    group,
    counts,
    colliders,
    dispose: () => {
      signs?.dispose();
      for (const g of [lamp.iron, lamp.glass, bench.wood, bench.iron, bin, phone.body, phone.light, bollard, rack]) g.dispose();
      for (const mt of [ironMat, glassMat, woodMat, binMat, phoneMat, blueMat, steelMat]) mt.dispose();
    },
  };
}
