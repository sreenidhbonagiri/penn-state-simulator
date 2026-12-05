import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import {
  DEFAULT_CHUNK_SIZE_METERS,
  chunkKey,
  worldToChunk,
} from '../../chunk/ChunkGrid';
import { ringPolygonToShape } from '../ringGeometry';
import type { BuildingStyle } from './BuildingStyle';
import type { ArchitectureMaterials } from './MaterialPalette';

export interface FacadeWindowSpec {
  x: number;
  y: number;
  z: number;
  rotY: number;
  width: number;
  height: number;
}

/** Signed area in XZ. Positive ⇒ CCW when viewed from +Y. */
export function ringSignedAreaXZ(ring: number[][]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return area * 0.5;
}

/**
 * Place window quads along exterior walls of a footprint.
 * Uses signed ring area so CW OSM rings get outward normals (not inward).
 */
export function collectWallWindows(
  footprint: RingPolygon,
  style: BuildingStyle,
  options: {
    baseY: number;
    wallTopY: number;
    minWorldY: number;
    /** Most edges to fill (longest first). Default 16. */
    maxEdges?: number;
  },
): FacadeWindowSpec[] {
  const specs: FacadeWindowSpec[] = [];
  const ring = footprint.outer;
  if (ring.length < 3) return specs;

  const win = style.window;
  const usableHeight = options.wallTopY - options.baseY - win.sillHeight - 0.4;
  if (usableHeight < win.windowHeight * 0.8) return specs;

  const floors = Math.max(
    1,
    Math.min(
      win.floors,
      6,
      Math.floor(usableHeight / (win.windowHeight + win.gapY)) || 1,
    ),
  );

  // OSM bake rings are clockwise in local XZ; still handle both orientations.
  const outwardSign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;

  const minRun = win.windowWidth + win.edgeMargin * 2 + 0.5;
  const stride = Math.max(win.windowWidth + win.gapX, win.windowWidth + 0.45);
  // Glass sits just proud of the wall face (was 0.35 m out: boxes stuck on).
  const PROUD = 0.1;

  // Group consecutive edges that turn by < 28° into runs, so curved and
  // finely segmented walls (HUB's rounded tower, bay fronts) get a window
  // rhythm too; straight walls are single-edge runs as before.
  const n = ring.length;
  const segs = ring.map((a, i) => {
    const b = ring[(i + 1) % n]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const len = Math.hypot(dx, dz);
    return { a, dx, dz, len, ang: Math.atan2(dz, dx) };
  });
  const turn = (i: number) => {
    const d = segs[(i + 1) % n]!.ang - segs[i]!.ang;
    return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
  };
  // Start runs at a sharp corner so a run never wraps across one.
  let startIdx = 0;
  for (let i = 0; i < n; i++) {
    if (turn((i + n - 1) % n) >= 0.49) {
      startIdx = i;
      break;
    }
  }
  const runs: Array<{ idx: number[]; len: number }> = [];
  let cur: number[] = [];
  let curLen = 0;
  for (let k = 0; k < n; k++) {
    const i = (startIdx + k) % n;
    if (segs[i]!.len < 1e-6) continue;
    cur.push(i);
    curLen += segs[i]!.len;
    if (turn(i) >= 0.49 || k === n - 1) {
      runs.push({ idx: cur, len: curLen });
      cur = [];
      curLen = 0;
    }
  }
  const eligible = runs.filter((r) => r.len >= minRun).sort((a, b) => b.len - a.len);
  // Prefer covering most exterior walls so ordinary buildings do not look
  // blank (street views showed blank walls past the 8 longest edges);
  // windows are instanced, so fill up to 16 runs by default.
  const maxRuns = Math.min(eligible.length, options.maxEdges ?? 16);

  for (let e = 0; e < maxRuns; e++) {
    const run = eligible[e]!;
    const usable = run.len - win.edgeMargin * 2;
    const count = Math.min(40, Math.max(1, Math.floor((usable + win.gapX) / stride)));
    const span = count * win.windowWidth + (count - 1) * (stride - win.windowWidth);
    const start = (run.len - span) * 0.5;

    for (let col = 0; col < count; col++) {
      let along = start + col * stride + win.windowWidth * 0.5;
      // Walk the run to the segment holding this arc position.
      let seg = segs[run.idx[0]!]!;
      for (const i of run.idx) {
        seg = segs[i]!;
        if (along <= seg.len || i === run.idx[run.idx.length - 1]) break;
        along -= seg.len;
      }
      const dirX = seg.dx / seg.len;
      const dirZ = seg.dz / seg.len;
      // For CCW rings, outward is right-of-edge (dz, -dx). Flip for CW OSM rings.
      const outX = outwardSign * dirZ;
      const outZ = outwardSign * -dirX;
      const rotY = Math.atan2(outX, outZ);
      const t = Math.min(seg.len, Math.max(0, along));
      const x = seg.a[0]! + dirX * t + outX * PROUD;
      const z = seg.a[1]! + dirZ * t + outZ * PROUD;

      for (let floor = 0; floor < floors; floor++) {
        const y =
          options.baseY +
          win.sillHeight +
          floor * (win.windowHeight + win.gapY) +
          win.windowHeight * 0.5;
        if (y - win.windowHeight * 0.5 < options.minWorldY + 0.35) continue;
        if (y + win.windowHeight * 0.5 > options.wallTopY - 0.25) continue;
        specs.push({
          x,
          y,
          z,
          rotY,
          width: win.windowWidth,
          height: win.windowHeight,
        });
      }
    }
  }

  return specs;
}

function fillWindowInstances(
  mesh: THREE.InstancedMesh,
  specs: readonly FacadeWindowSpec[],
): void {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  specs.forEach((spec, i) => {
    position.set(spec.x, spec.y, spec.z);
    euler.set(0, spec.rotY, 0);
    quaternion.setFromEuler(euler);
    scale.set(spec.width, spec.height, 1);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(i, matrix);
    const pad = Math.max(spec.width, spec.height) * 0.5;
    minX = Math.min(minX, spec.x - pad);
    minY = Math.min(minY, spec.y - pad);
    minZ = Math.min(minZ, spec.z - pad);
    maxX = Math.max(maxX, spec.x + pad);
    maxY = Math.max(maxY, spec.y + pad);
    maxZ = Math.max(maxZ, spec.z + pad);
  });
  mesh.instanceMatrix.needsUpdate = true;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 2;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);
}

/**
 * Chunk-local instanced windows so frustum culling drops off-screen batches.
 */
export function createWindowInstances(
  specs: readonly FacadeWindowSpec[],
  materials: ArchitectureMaterials,
  options?: { debugColor?: boolean; chunkSizeMeters?: number },
): THREE.Group | null {
  if (specs.length === 0) return null;

  const chunkSize = options?.chunkSizeMeters ?? DEFAULT_CHUNK_SIZE_METERS;
  const buckets = new Map<string, FacadeWindowSpec[]>();
  for (const spec of specs) {
    const key = chunkKey(worldToChunk(spec.x, spec.z, chunkSize));
    const list = buckets.get(key);
    if (list) list.push(spec);
    else buckets.set(key, [spec]);
  }

  const geo = new THREE.BoxGeometry(1, 1, 0.12);
  const material = options?.debugColor
    ? new THREE.MeshBasicMaterial({ color: 0xff00ff })
    : materials.glass;
  const group = new THREE.Group();
  group.name = options?.debugColor ? 'CampusWindowsDebug' : 'CampusWindows';

  for (const [key, list] of buckets) {
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    mesh.name = `Windows_${key}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
    mesh.userData.chunkKey = key;
    mesh.userData.detailRole = 'architecture';
    fillWindowInstances(mesh, list);
    group.add(mesh);
  }

  group.userData.disposeGeometry = () => {
    geo.dispose();
    if (options?.debugColor) material.dispose();
  };
  return group;
}

/** Thin limestone/trim sills under a subset of windows (chunk-local). */
export function createWindowSillInstances(
  specs: readonly FacadeWindowSpec[],
  materials: ArchitectureMaterials,
  options?: { chunkSizeMeters?: number },
): THREE.Group | null {
  if (specs.length === 0) return null;
  const picked = specs.filter((_, i) => i % 2 === 0);
  if (picked.length === 0) return null;

  const chunkSize = options?.chunkSizeMeters ?? DEFAULT_CHUNK_SIZE_METERS;
  const buckets = new Map<string, FacadeWindowSpec[]>();
  for (const spec of picked) {
    const key = chunkKey(worldToChunk(spec.x, spec.z, chunkSize));
    const list = buckets.get(key);
    if (list) list.push(spec);
    else buckets.set(key, [spec]);
  }

  const geo = new THREE.BoxGeometry(1, 0.08, 0.16);
  const group = new THREE.Group();
  group.name = 'CampusWindowSills';

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  for (const [key, list] of buckets) {
    const mesh = new THREE.InstancedMesh(geo, materials.trim, list.length);
    mesh.name = `WindowSills_${key}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
    mesh.userData.chunkKey = key;
    mesh.userData.detailRole = 'architectureReduced';

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    list.forEach((spec, i) => {
      position.set(spec.x, spec.y - spec.height * 0.5 - 0.05, spec.z);
      euler.set(0, spec.rotY, 0);
      quaternion.setFromEuler(euler);
      scale.set(spec.width * 1.08, 1, 1);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(i, matrix);
      const pad = Math.max(spec.width, 0.2);
      minX = Math.min(minX, spec.x - pad);
      maxX = Math.max(maxX, spec.x + pad);
      minY = Math.min(minY, spec.y - 1);
      maxY = Math.max(maxY, spec.y);
      minZ = Math.min(minZ, spec.z - pad);
      maxZ = Math.max(maxZ, spec.z + pad);
    });
    mesh.instanceMatrix.needsUpdate = true;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 2;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);
    group.add(mesh);
  }

  group.userData.disposeGeometry = () => geo.dispose();
  return group;
}

/**
 * Cornice band at wallTopY following the footprint, including courtyard holes.
 * Using the outer ring alone would cap openings (e.g. Beaver Stadium's field).
 */
export function createCorniceMesh(
  footprint: RingPolygon,
  wallTopY: number,
  height: number,
  material: THREE.Material,
): THREE.Mesh | null {
  if (height <= 0.05 || footprint.outer.length < 3) return null;
  const shape = ringPolygonToShape(footprint);
  if (!shape) return null;
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, wallTopY, 0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.name = 'Cornice';
  return mesh;
}
