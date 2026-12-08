import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldData } from '../../data/WorldData';
import {
  DEFAULT_CHUNK_SIZE_METERS,
  chunkKey,
  worldToChunk,
} from '../chunk/ChunkGrid';
import { pointInSolid, type PolygonFootprint } from '../Collision';
import { CollisionSpatialIndex } from '../CollisionSpatialIndex';
import { inLidarCoverage } from '../../data/lidarHeights';
import { circleCollider } from './propColliders';
import type { CampusMaterials } from '../materials';
import type { TerrainSampler } from '../terrain/TerrainSampler';
import { dataTexture, fbm, hash } from '../surfaceDetail';
import { siteTree, type ClearanceQuery, type CrownEnvelope, type TreeSource, type TrunkSurface } from './treeSiting';

export interface VegetationGenerationResult {
  group: THREE.Group;
  treeCount: number;
  generatedExtra: number;
  skipped: Array<{ id: string; reason: string }>;
  /** One simple collider per trunk (player index only). */
  trunkColliders: PolygonFootprint[];
  /** What the siting rules did (see treeSiting.ts). */
  siting: TreeSitingStats;
}

export interface TreeSitingStats {
  kept: number;
  trimmed: number;
  moved: number;
  /** Per source and cause, e.g. "lidar: trunk on a walk". */
  movedFrom: Record<string, number>;
  removed: Record<string, number>;
  /** Time spent on the siting checks (ms). */
  ms: number;
}

/** GIS surface classes cars use, and paved classes people walk on. */
const VEHICLE_CLASSES = new Set(['road', 'road_concrete', 'asphalt', 'parking', 'parking_concrete']);
const WALK_CLASSES = new Set(['concrete', 'pavers', 'brick', 'steps']);

/**
 * Crown shapes seen on campus: rounded maples, broad spreading oaks, vase
 * American elms (the Old Main lawn and malls), narrow columnar street trees
 * and conifers.
 */
/**
 * One BatchedMesh per chunk for trunks, crowns and far crowns, holding every
 * canopy kind (multi-draw, per-tree culling), instead of an InstancedMesh per
 * chunk and kind: a fifth of the tree draw calls. `?treebatch=0` restores the
 * instanced path for comparison.
 */
const TREE_BATCH =
  typeof location === 'undefined' || new URLSearchParams(location.search).get('treebatch') !== '0';

type CanopyKind = 'round' | 'broad' | 'cone' | 'vase' | 'column';
const CANOPY_KINDS: readonly CanopyKind[] = ['round', 'broad', 'cone', 'vase', 'column'];

/** Per-kind proportions (fractions of tree height). */
const SHAPE: Record<CanopyKind, { trunk: number; radius: number; lift: number; tall: number }> = {
  round: { trunk: 0.3, radius: 0.32, lift: 0.15, tall: 0.95 },
  broad: { trunk: 0.3, radius: 0.32, lift: 0.15, tall: 0.95 },
  cone: { trunk: 0.16, radius: 0.24, lift: 0.2, tall: 1.15 },
  // Elms: a tall clear bole forking into limbs, crown high and wide.
  vase: { trunk: 0.42, radius: 0.4, lift: -0.05, tall: 0.7 },
  column: { trunk: 0.16, radius: 0.19, lift: 0.25, tall: 2.3 },
};

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Canopy: a cluster of jittered blobs with SMOOTH foliage normals (blended
 * from each blob toward the whole crown), so crowns shade as soft masses of
 * leaves instead of faceted gems while staying cheap (~240 triangles).
 */
function pickCanopy(kind: CanopyKind): THREE.BufferGeometry {
  const blobs: THREE.BufferGeometry[] = [];
  const centre = new THREE.Vector3(0, kind === 'cone' ? 0.9 : 0.6, 0);
  const salt = { round: 0, broad: 3, cone: 11, vase: 17, column: 23 }[kind];
  const rand = (i: number) => hash01(i * 7.31 + salt);
  const count = kind === 'cone' ? 10 : kind === 'vase' ? 15 : kind === 'column' ? 11 : 13;
  for (let i = 0; i < count; i++) {
    let ox: number;
    let oy: number;
    let oz: number;
    let r: number;
    if (kind === 'cone') {
      // Stacked, narrowing tiers for conifers.
      const t = i / (count - 1);
      const a = rand(i) * Math.PI * 2;
      const spread = (1 - t) * 0.55;
      ox = Math.cos(a) * spread;
      oz = Math.sin(a) * spread;
      oy = 0.1 + t * 1.65;
      r = 0.62 * (1 - t) + 0.18;
    } else if (kind === 'vase') {
      // Umbrella of blobs: wide at the top, thin underneath, open below.
      const a = (i / count) * Math.PI * 2 + rand(i) * 0.8;
      const ring = i < 4 ? 0.35 : 0.95;
      const spread = ring * (0.85 + rand(i + 40) * 0.3);
      ox = Math.cos(a) * spread;
      oz = Math.sin(a) * spread;
      oy = 0.55 + (i < 4 ? 0.45 : 0.15 + rand(i + 60) * 0.3);
      r = 0.38 + rand(i + 20) * 0.18;
    } else if (kind === 'column') {
      // Stacked along the axis, widest a third of the way up.
      const t = i / (count - 1);
      const a = rand(i) * Math.PI * 2;
      const spread = 0.28 * Math.sin(Math.PI * (0.2 + t * 0.75));
      ox = Math.cos(a) * spread;
      oz = Math.sin(a) * spread;
      oy = 0.15 + t * 1.1;
      r = 0.5 * Math.sin(Math.PI * (0.15 + t * 0.8)) + 0.12;
    } else {
      // Points on a squashed sphere shell plus a core blob.
      const a = rand(i) * Math.PI * 2;
      const e = (rand(i + 50) - 0.3) * 1.2;
      const shell = i === 0 ? 0 : 0.55 + rand(i + 90) * 0.15;
      ox = Math.cos(a) * Math.cos(e) * shell;
      oz = Math.sin(a) * Math.cos(e) * shell;
      oy = 0.6 + Math.sin(e) * shell * 0.7;
      r = i === 0 ? 0.85 : 0.42 + rand(i + 20) * 0.22;
    }
    const geo = new THREE.IcosahedronGeometry(r, 0);
    geo.rotateY(rand(i + 7) * Math.PI);
    geo.translate(ox, oy, oz);
    // Smooth normals: mostly crown-outward, a little blob-outward for lumps.
    const pos = geo.getAttribute('position');
    const normals = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    const nb = new THREE.Vector3();
    const nc = new THREE.Vector3();
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k);
      nb.set(v.x - ox, v.y - oy, v.z - oz).normalize();
      nc.copy(v).sub(centre);
      if (kind === 'cone' || kind === 'column') nc.y *= 0.4;
      if (kind === 'vase') nc.y = Math.max(nc.y, 0.1);
      nc.normalize();
      nb.lerp(nc, 0.7).normalize();
      normals.set([nb.x, nb.y, nb.z], k * 3);
    }
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.deleteAttribute('uv');
    blobs.push(geo);
  }
  const merged = mergeGeometries(blobs, false);
  for (const g of blobs) g.dispose();
  if (merged) {
    if (kind === 'broad') merged.scale(1.25, 0.82, 1.25);
    if (kind === 'column') merged.scale(1, 1 / SHAPE.column.tall * 1.6, 1);
    return merged;
  }
  return new THREE.IcosahedronGeometry(1, 0);
}

/**
 * Trunk in unit height (scaled by the trunk height per tree). Elms fork into
 * three or four limbs that climb into the crown; the rest keep one stub.
 */
function makeTrunk(kind: CanopyKind): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bole = new THREE.CylinderGeometry(0.11, 0.22, 1, 8);
  bole.translate(0, 0.5, 0);
  parts.push(bole);
  if (kind === 'vase') {
    for (let i = 0; i < 4; i++) {
      const limb = new THREE.CylinderGeometry(0.045, 0.085, 0.75, 6);
      limb.translate(0, 0.375, 0);
      limb.rotateZ(0.5 + (i % 2) * 0.12);
      limb.rotateY((i / 4) * Math.PI * 2 + 0.4);
      limb.translate(0, 0.72, 0);
      parts.push(limb);
    }
  } else {
    const branch = new THREE.CylinderGeometry(0.04, 0.07, 0.6, 5);
    branch.rotateZ(Math.PI / 3);
    branch.translate(0.28, 0.78, 0);
    parts.push(branch);
  }
  const merged = mergeGeometries(parts, false);
  if (!merged) return bole;
  for (const g of parts) g.dispose();
  return merged;
}

let leafTexture: THREE.DataTexture | null = null;
function getLeafTexture(): THREE.DataTexture {
  if (!leafTexture) {
    leafTexture = dataTexture(128, (x, y) => {
      const clumps = fbm(x, y, 128, 8, 3, 201);
      const leaves = fbm(x, y, 128, 32, 2, 203);
      return [clumps, leaves, hash(x, y, 205)];
    });
  }
  return leafTexture;
}

/**
 * Foliage shading: world-space leaf clusters (two projections so crown sides
 * are not stretched), darker crown interior/underside, and a soft sun-side
 * lift. Per-tree colour comes from instance colours (one material for all).
 */
function applyFoliageDetail(material: THREE.MeshStandardMaterial): void {
  const uniforms = { uLeaf: { value: getLeafTexture() } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeafWorld;\nvarying float vLeafY;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vLeafY = transformed.y;
#if defined( USE_BATCHING )
vLeafWorld = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;
#elif defined( USE_INSTANCING )
vLeafWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
vLeafWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vLeafWorld;
varying float vLeafY;
uniform sampler2D uLeaf;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 a = texture2D(uLeaf, vLeafWorld.xz * 0.45).rgb;
  vec3 b = texture2D(uLeaf, vLeafWorld.xy * 0.45 + 0.37).rgb;
  vec3 c = texture2D(uLeaf, vLeafWorld.zy * 0.45 + 0.71).rgb;
  float clumps = (a.r + b.r + c.r) / 3.0;
  float leaves = (a.g + b.g + c.g) / 3.0;
  float shade = mix(0.62, 1.12, smoothstep(0.32, 0.68, clumps)) * mix(0.85, 1.12, leaves);
  // Crown underside / interior sits in its own shade.
  float occ = mix(0.55, 1.0, smoothstep(0.05, 1.05, vLeafY));
  diffuseColor.rgb *= shade * occ;
}`,
      );
  };
  material.customProgramCacheKey = () => 'foliage-detail';
  material.needsUpdate = true;
}

function pointOnRoadOrPath(
  x: number,
  z: number,
  blocked: readonly PolygonFootprint[],
): boolean {
  return blocked.some((fp) => pointInSolid({ x, z }, fp));
}

/** Rough crown radius of a tree spec (surveyed where known). */
function crownRadius(spec: { kind: CanopyKind; height: number; crown?: number }): number {
  return spec.crown ?? Math.max(1.1, spec.height * SHAPE[spec.kind].radius);
}

/** Does a tree's crown disc reach into any overhead ring (cantilever, covered walk)? */
export function crownHitsOverhang(
  spec: { x: number; z: number; kind: CanopyKind; height: number; crown?: number },
  rings: readonly PolygonFootprint[],
): boolean {
  const r = crownRadius(spec);
  for (const fp of rings) {
    const v = fp.vertices;
    let inside = false;
    let near = Infinity;
    for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
      const a = v[j]!;
      const b = v[i]!;
      if (a.z > spec.z !== b.z > spec.z && spec.x < ((b.x - a.x) * (spec.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((spec.x - a.x) * dx + (spec.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      near = Math.min(near, Math.hypot(a.x + dx * t - spec.x, a.z + dz * t - spec.z));
    }
    if (inside || near < r) return true;
  }
  return false;
}

/**
 * Instanced procedural trees with layered canopy variants, OSM positions first,
 * optional extras inside wood polygons.
 */
export function generateVegetation(
  data: WorldData,
  materials: CampusMaterials,
  buildingSolids: readonly PolygonFootprint[],
  terrain: TerrainSampler,
  pathRoadSolids: readonly PolygonFootprint[] = [],
  canopyClear: readonly PolygonFootprint[] = [],
  clearance: ClearanceQuery | null = null,
): VegetationGenerationResult {
  const group = new THREE.Group();
  group.name = 'CampusVegetation';
  const skipped: Array<{ id: string; reason: string }> = [];

  type TreeSpec = {
    id: string;
    x: number;
    z: number;
    height: number;
    kind: CanopyKind;
    foliageColor: number;
    trunkScale: number;
    source: TreeSource;
    /** Crown width multiplier from the siting rules (trimmed back from a wall). */
    trim?: number;
    /** Measured (LiDAR) top above ground and crown radius, when known. */
    top?: number;
    crown?: number;
  };

  const specs: TreeSpec[] = [];

  for (const tree of data.trees) {
    const point = { x: tree.x, z: tree.z };
    if (buildingSolids.some((fp) => pointInSolid(point, fp))) {
      skipped.push({ id: tree.id, reason: 'inside_building' });
      continue;
    }
    const h = Math.abs(tree.osmId);
    const pick = (h >> 2) % 20;
    const kind: CanopyKind =
      h % 11 === 0
        ? 'cone'
        : pick < 6
          ? 'vase'
          : pick < 8
            ? 'column'
            : h % 3 === 0
              ? 'broad'
              : 'round';
    // Early autumn: mostly rich greens, with maples and oaks turning
    // orange, red and gold (about one broadleaf in four).
    const autumn = kind !== 'cone' && (h >> 3) % 5 === 0;
    const palette =
      kind === 'cone'
        ? [0x24502e, 0x2b5a33, 0x30613a, 0x214a2b]
        : autumn
          ? [0xd0702a, 0xd9a12e, 0xc65a24, 0xb8432a, 0xe0b23a, 0xc98a2a]
          : [0x4d8a34, 0x5a963a, 0x3f7a30, 0x4a8638, 0x68a13c, 0x3a6e2e];
    specs.push({
      id: tree.id,
      x: tree.x,
      z: tree.z,
      height: Math.max(4, Math.min(16, tree.height || 10)),
      kind,
      foliageColor: palette[h % palette.length]!,
      trunkScale: 0.85 + (h % 5) * 0.06,
      source: 'osm',
      ...(tree.heightSource === 'lidar' ? { top: tree.height, crown: tree.crown } : {}),
    });
  }

  let generatedExtra = 0;
  const woods = data.areas.filter((a) => a.kind === 'wood');
  const lidar = data.lidar;
  for (const wood of woods) {
    const ring = wood.polygon.outer;
    if (ring.length < 3) continue;
    // Surveyed crowns (below) stand in for filler inside the LiDAR bounds.
    if (inLidarCoverage(lidar, ring[0]![0]!, ring[0]![1]!)) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of ring) {
      minX = Math.min(minX, p[0]!);
      maxX = Math.max(maxX, p[0]!);
      minZ = Math.min(minZ, p[1]!);
      maxZ = Math.max(maxZ, p[1]!);
    }
    const area = Math.max(1, (maxX - minX) * (maxZ - minZ));
    const target = Math.min(40, Math.max(4, Math.floor(area / 220)));
    let seed = wood.osmId >>> 0;
    let placed = 0;
    let attempts = 0;
    while (placed < target && attempts < target * 12) {
      attempts += 1;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const u = hash01(seed);
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = hash01(seed);
      const x = minX + u * (maxX - minX);
      const z = minZ + v * (maxZ - minZ);
      if (!pointInSolid({ x, z }, {
        id: wood.id,
        vertices: ring.map(([px, pz]) => ({ x: px!, z: pz! })),
        holes: wood.polygon.holes.map((hole) =>
          hole.map(([px, pz]) => ({ x: px!, z: pz! })),
        ),
      })) {
        continue;
      }
      if (buildingSolids.some((fp) => pointInSolid({ x, z }, fp))) continue;
      if (pointOnRoadOrPath(x, z, pathRoadSolids)) continue;
      specs.push({
        id: `${wood.id}-gen-${placed}`,
        x,
        z,
        height: 6 + hash01(seed + 9) * 6,
        kind: hash01(seed + 3) > 0.55 ? 'cone' : hash01(seed + 4) > 0.7 ? 'broad' : 'round',
        foliageColor: [0x35603b, 0x416f35, 0x2f5636, 0x4b7a3f][Math.floor(hash01(seed + 5) * 4)]!,
        trunkScale: 0.9,
        source: 'filler',
      });
      placed += 1;
      generatedExtra += 1;
    }
  }

  // Penn State OPP wooded areas OSM does not map: deterministic filler
  // inside the surveyed outlines (no tree inventory is public), about one
  // tree per 90 m², skipping OSM woods (filled above), buildings and paths.
  const osmWoodSolids: PolygonFootprint[] = woods.map((w) => ({
    id: w.id,
    vertices: w.polygon.outer.map(([px, pz]) => ({ x: px!, z: pz! })),
    holes: w.polygon.holes.map((hole) => hole.map(([px, pz]) => ({ x: px!, z: pz! }))),
  }));
  (data.gisSurfaces?.polygons ?? []).forEach((poly, wi) => {
    if (poly.c !== 'wood' || poly.o.length < 3) return;
    const solid: PolygonFootprint = {
      id: `gis-wood-${wi}`,
      vertices: poly.o.map(([px, pz]) => ({ x: px!, z: pz! })),
      holes: (poly.h ?? []).map((hole) => hole.map(([px, pz]) => ({ x: px!, z: pz! }))),
    };
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let area2 = 0;
    for (let i = 0; i < poly.o.length; i++) {
      const p = poly.o[i]!;
      const q = poly.o[(i + 1) % poly.o.length]!;
      area2 += p[0]! * q[1]! - q[0]! * p[1]!;
      minX = Math.min(minX, p[0]!);
      maxX = Math.max(maxX, p[0]!);
      minZ = Math.min(minZ, p[1]!);
      maxZ = Math.max(maxZ, p[1]!);
    }
    const target = Math.floor(Math.abs(area2) / 2 / 90);
    let seed = (wi * 2654435761) >>> 0;
    let placed = 0;
    for (let attempt = 0; placed < target && attempt < target * 6; attempt++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const x = minX + hash01(seed) * (maxX - minX);
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const z = minZ + hash01(seed) * (maxZ - minZ);
      const pt = { x, z };
      if (!pointInSolid(pt, solid)) continue;
      placed += 1; // count area coverage even where a tree is skipped
      if (inLidarCoverage(lidar, x, z)) continue;
      if (osmWoodSolids.some((fp) => pointInSolid(pt, fp))) continue;
      if (buildingSolids.some((fp) => pointInSolid(pt, fp))) continue;
      if (pointOnRoadOrPath(x, z, pathRoadSolids)) continue;
      const r = hash01(seed + 3);
      specs.push({
        id: `gis-wood-${wi}-${placed}`,
        x,
        z,
        height: 8 + hash01(seed + 9) * 9,
        kind: r > 0.7 ? 'cone' : r > 0.45 ? 'broad' : 'round',
        foliageColor: [0x35603b, 0x416f35, 0x2f5636, 0x4b7a3f, 0x3a6a32][Math.floor(hash01(seed + 5) * 5)]!,
        trunkScale: 0.85 + hash01(seed + 11) * 0.2,
        source: 'filler',
      });
      generatedExtra += 1;
    }
  });

  // Every crown the LiDAR found that OSM does not map: the real positions and
  // sizes of street, lawn and woodland trees (Penn State OPP 2022 survey).
  if (lidar && lidar.treetops.length) {
    const buildingIndex = new CollisionSpatialIndex(buildingSolids, { cellSize: 32 });
    const hits = (index: CollisionSpatialIndex, pt: { x: number; z: number }) =>
      index.query(pt, 0).some((fp) => pointInSolid(pt, fp));
    lidar.treetops.forEach(([x, z, top, crown], i) => {
      const pt = { x, z };
      if (hits(buildingIndex, pt)) return;
      // On a walk or road: the siting rules look for the trunk close by.
      const r = hash01(x * 1.37 + z * 0.61 + 11);
      const kind: CanopyKind = r < 0.2 ? 'cone' : r < 0.45 ? 'broad' : r < 0.55 ? 'vase' : r < 0.6 ? 'column' : 'round';
      const autumn = kind !== 'cone' && hash01(x * 0.29 - z * 0.83) < 0.2;
      const palette =
        kind === 'cone'
          ? [0x24502e, 0x2b5a33, 0x30613a, 0x214a2b]
          : autumn
            ? [0xd0702a, 0xd9a12e, 0xc65a24, 0xb8432a, 0xe0b23a, 0xc98a2a]
            : [0x4d8a34, 0x5a963a, 0x3f7a30, 0x4a8638, 0x416f35, 0x3a6e2e];
      specs.push({
        id: `lidar-${i}`,
        x,
        z,
        height: top,
        kind,
        foliageColor: palette[Math.floor(hash01(x * 2.1 + z * 3.7) * palette.length)]!,
        trunkScale: 0.85 + hash01(z * 1.9 - x) * 0.2,
        source: 'lidar',
        top,
        crown,
      });
      generatedExtra += 1;
    });
  }

  const trunkColliders: PolygonFootprint[] = [];
  const trunkGeos = {} as Record<CanopyKind, THREE.BufferGeometry>;
  const canopyGeos = {} as Record<CanopyKind, THREE.BufferGeometry>;
  for (const kind of CANOPY_KINDS) {
    trunkGeos[kind] = makeTrunk(kind);
    canopyGeos[kind] = pickCanopy(kind);
  }
  // Unit-canopy top, to fit a measured tree top exactly.
  const canopyTop = {} as Record<CanopyKind, number>;
  const canopyBottom = {} as Record<CanopyKind, number>;
  // Far crowns: one smooth 80-triangle mass filling the same bounds, swapped
  // in beyond the full-detail vegetation range (World.applyDetailDistances).
  const farCanopyGeos = {} as Record<CanopyKind, THREE.BufferGeometry>;
  for (const kind of CANOPY_KINDS) {
    canopyGeos[kind].computeBoundingBox();
    const box = canopyGeos[kind].boundingBox!;
    canopyTop[kind] = box.max.y;
    canopyBottom[kind] = box.min.y;
    const far = new THREE.IcosahedronGeometry(1, 1);
    far.deleteAttribute('uv');
    const size = box.getSize(new THREE.Vector3()).multiplyScalar(0.47);
    const centre = box.getCenter(new THREE.Vector3());
    far.scale(size.x, size.y, size.z);
    far.translate(centre.x, centre.y, centre.z);
    // Normals of the unit sphere, squashed like the crown: soft shading.
    const pos = far.getAttribute('position');
    const nor = far.getAttribute('normal');
    const n = new THREE.Vector3();
    for (let k = 0; k < pos.count; k++) {
      n.set((pos.getX(k) - centre.x) / size.x ** 2, (pos.getY(k) - centre.y) / size.y ** 2, (pos.getZ(k) - centre.z) / size.z ** 2).normalize();
      nor.setXYZ(k, n.x, n.y, n.z);
    }
    farCanopyGeos[kind] = far;
  }

  // Unit crown: widest horizontal reach (any yaw), for the siting checks.
  const canopyReach = {} as Record<CanopyKind, number>;
  for (const kind of CANOPY_KINDS) {
    const pos = canopyGeos[kind].getAttribute('position');
    let reach = 0;
    for (let k = 0; k < pos.count; k++) reach = Math.max(reach, Math.hypot(pos.getX(k), pos.getZ(k)));
    canopyReach[kind] = reach;
  }

  /** Trunk and crown proportions of a tree, relative to its ground point. */
  const proportions = (spec: TreeSpec) => {
    const kind = spec.kind;
    // Full, low crowns: short trunks under big rounded canopies.
    const shape = SHAPE[kind];
    let height = spec.height;
    if (spec.top !== undefined) {
      // Measured: size the tree so its crown top meets the surveyed
      // height, keeping the species' crown proportions.
      const perUnit = shape.trunk * spec.trunkScale + shape.radius * (shape.lift + shape.tall * canopyTop[kind]);
      height = spec.top / perUnit;
    }
    let trunkHeight = height * shape.trunk * spec.trunkScale;
    const canopyRadius = Math.max(1.1, height * shape.radius);
    // Surveyed crown width, within reason for the species shape.
    const spread = spec.crown !== undefined ? Math.min(1.35, Math.max(0.75, spec.crown / canopyRadius)) : 1;
    let canopyY = trunkHeight + canopyRadius * shape.lift;
    let crownTall = canopyRadius * shape.tall;
    if (spec.top !== undefined) {
      // Campus trees are limbed up: the crown keeps clear of a walker
      // (and the follow camera) and spans clearance..surveyed top.
      const clear = Math.min(3, spec.top * 0.3);
      const bottom = canopyY + crownTall * canopyBottom[kind];
      if (bottom < clear) {
        crownTall = (spec.top - clear) / (canopyTop[kind] - canopyBottom[kind]);
        canopyY = spec.top - crownTall * canopyTop[kind];
        trunkHeight = Math.max(trunkHeight, clear + (spec.top - clear) * 0.25);
      }
    }
    return { height, trunkHeight, canopyRadius, spread, canopyY, crownTall };
  };
  const envelope = (spec: TreeSpec): CrownEnvelope => {
    const p = proportions(spec);
    return {
      radius: p.canopyRadius * p.spread * canopyReach[spec.kind],
      bottom: p.canopyY + p.crownTall * canopyBottom[spec.kind],
      top: p.canopyY + p.crownTall * canopyTop[spec.kind],
    };
  };

  // Ground cover under a trunk: buildings, planted beds, roads, walks.
  const toSolid = (id: string, outer: readonly (readonly number[])[], holes: readonly (readonly (readonly number[])[])[] = []): PolygonFootprint => ({
    id,
    vertices: outer.map((p) => ({ x: p[0]!, z: p[1]! })),
    holes: holes.map((h) => h.map((p) => ({ x: p[0]!, z: p[1]! }))),
  });
  const bedSolids: PolygonFootprint[] = [];
  // OSM outlines: carriageways (data.roads) for cars, the rest walked on.
  const roadIds = new Set((data.roads ?? []).map((r) => r.id));
  const vehicleSolids: PolygonFootprint[] = pathRoadSolids.filter((fp) => roadIds.has(fp.id));
  const walkSolids: PolygonFootprint[] = pathRoadSolids.filter((fp) => !roadIds.has(fp.id));
  (data.gisSurfaces?.polygons ?? []).forEach((poly, i) => {
    if (poly.o.length < 3) return;
    const list = poly.c === 'bed' ? bedSolids : VEHICLE_CLASSES.has(poly.c) ? vehicleSolids : WALK_CLASSES.has(poly.c) ? walkSolids : null;
    list?.push(toSolid(`gis-${poly.c}-${i}`, poly.o, poly.h ?? []));
  });
  const surfaceIndex = (solids: PolygonFootprint[]) => new CollisionSpatialIndex(solids, { cellSize: 32 });
  const buildingIdx = surfaceIndex([...buildingSolids]);
  const bedIdx = surfaceIndex(bedSolids);
  const vehicleIdx = surfaceIndex(vehicleSolids);
  const walkIdx = surfaceIndex(walkSolids);
  const inIdx = (index: CollisionSpatialIndex, x: number, z: number) =>
    index.query({ x, z }, 0).some((fp) => pointInSolid({ x, z }, fp));
  const surfaceAt = (x: number, z: number): TrunkSurface =>
    inIdx(buildingIdx, x, z)
      ? 'building'
      : inIdx(bedIdx, x, z)
        ? 'planted'
        : inIdx(vehicleIdx, x, z)
          ? 'vehicle'
          : inIdx(walkIdx, x, z)
            ? 'walk'
            : 'ground';
  const sitingCtx = { clearance, surface: surfaceAt, ground: (x: number, z: number) => terrain.sample(x, z) };
  const siting: TreeSitingStats = { kept: 0, trimmed: 0, moved: 0, movedFrom: {}, removed: {}, ms: 0 };
  const bump = (rec: Record<string, number>, k: string) => {
    rec[k] = (rec[k] ?? 0) + 1;
  };
  const drop = (spec: TreeSpec, reason: string) => {
    skipped.push({ id: spec.id, reason });
    bump(siting.removed, `${spec.source}: ${reason}`);
  };
  const sitingStart = performance.now();

  // Bucket by geographic chunk + canopy variant so frustum culling works.
  const buckets = new Map<string, TreeSpec[]>();
  for (const spec of specs) {
    if (canopyClear.length && crownHitsOverhang(spec, canopyClear)) {
      drop(spec, 'crown under a landmark overhang');
      continue;
    }
    const site = siteTree(spec.source, spec.x, spec.z, envelope(spec), sitingCtx);
    if (site.action === 'remove') {
      drop(spec, site.reason);
      continue;
    }
    if (site.action === 'keep') siting.kept += 1;
    else if (site.action === 'trim') siting.trimmed += 1;
    else {
      siting.moved += 1;
      bump(siting.movedFrom, `${spec.source}: ${site.from === 'crown' ? 'crown clipped a building' : `trunk on ${site.from === 'vehicle' ? 'a road or car park' : 'a walk'}`}`);
    }
    spec.x = site.x;
    spec.z = site.z;
    if (site.spread < 1) spec.trim = site.spread;
    const ck = chunkKey(worldToChunk(spec.x, spec.z, DEFAULT_CHUNK_SIZE_METERS));
    const key = TREE_BATCH ? `${ck}|all` : `${ck}|${spec.kind}`;
    const list = buckets.get(key) ?? [];
    list.push(spec);
    buckets.set(key, list);
  }

  siting.ms = Math.round(performance.now() - sitingStart);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let treeCount = 0;

  // One foliage material; each tree's green is its instance colour.
  const foliage = materials.foliage.clone();
  foliage.color.setHex(0xffffff);
  foliage.roughness = 0.82;
  applyFoliageDetail(foliage);
  const foliageMats = new Map<number, THREE.MeshStandardMaterial>([[0, foliage]]);
  const tint = new THREE.Color();

  for (const [key, list] of buckets) {
    const [chunkPart] = key.split('|');
    const trunkMs: THREE.Matrix4[] = [];
    const canopyMs: THREE.Matrix4[] = [];
    const tints: THREE.Color[] = [];

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    list.forEach((spec) => {
      const groundY = terrain.sample(spec.x, spec.z);
      const p = proportions(spec);
      const { height, trunkHeight, canopyRadius, crownTall } = p;
      const spread = p.spread * (spec.trim ?? 1);
      const canopyY = groundY + p.canopyY;
      const lean = (hash01(spec.x * 12.3 + spec.z * 7.1) - 0.5) * 0.1;
      const yaw = hash01(spec.x * 3.1 + spec.z) * Math.PI * 2;

      position.set(spec.x, groundY, spec.z);
      quaternion.setFromEuler(new THREE.Euler(lean, yaw, 0, 'YXZ'));
      const girth = spec.trunkScale * Math.max(1, height / 9);
      scale.set(girth, trunkHeight, girth);
      matrix.compose(position, quaternion, scale);
      trunkMs.push(matrix.clone());
      // Bole base radius 0.22 m in the unit trunk, scaled by girth.
      trunkColliders.push(circleCollider(`trunk:${spec.id}`, spec.x, spec.z, Math.max(0.15, 0.2 * girth), groundY + trunkHeight));

      position.set(spec.x, canopyY, spec.z);
      scale.set(canopyRadius * spread, crownTall, canopyRadius * spread);
      matrix.compose(position, quaternion, scale);
      canopyMs.push(matrix.clone());
      // Small per-tree hue / value jitter on top of the species green.
      tint.setHex(spec.foliageColor);
      const j = hash01(spec.x * 0.71 + spec.z * 1.37);
      tint.offsetHSL((j - 0.5) * 0.03, (j - 0.5) * 0.08, (hash01(spec.z * 0.53 - spec.x) - 0.5) * 0.06);
      tints.push(tint.clone());
      treeCount += 1;

      minX = Math.min(minX, spec.x - canopyRadius * spread);
      maxX = Math.max(maxX, spec.x + canopyRadius * spread);
      minZ = Math.min(minZ, spec.z - canopyRadius * spread);
      maxZ = Math.max(maxZ, spec.z + canopyRadius * spread);
      minY = Math.min(minY, groundY);
      maxY = Math.max(maxY, canopyY + canopyRadius * 1.5);
    });

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 2;
    const sphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);

    const tag = (mesh: THREE.Mesh, name: string, role: string) => {
      mesh.name = `${name}_${chunkPart}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;
      mesh.userData.chunkKey = chunkPart;
      mesh.userData.detailRole = role;
      group.add(mesh);
    };

    if (TREE_BATCH) {
      // Every kind in the chunk, one multi-draw each; per-tree frustum and
      // shadow culling come with BatchedMesh.
      const kinds = [...new Set(list.map((t) => t.kind))];
      const build = (geos: Record<CanopyKind, THREE.BufferGeometry>, mat: THREE.Material, ms: THREE.Matrix4[], colors: boolean) => {
        let verts = 0;
        let idx = 0;
        for (const k of kinds) {
          verts += geos[k].getAttribute('position').count;
          idx += geos[k].index ? geos[k].index!.count : geos[k].getAttribute('position').count;
        }
        const bm = new THREE.BatchedMesh(list.length, verts, idx, mat);
        const ids = new Map<CanopyKind, number>();
        for (const k of kinds) ids.set(k, bm.addGeometry(geos[k]));
        list.forEach((spec, i) => {
          const id = bm.addInstance(ids.get(spec.kind)!);
          bm.setMatrixAt(id, ms[i]!);
          if (colors) bm.setColorAt(id, tints[i]!);
        });
        bm.sortObjects = false;
        bm.boundingSphere = sphere.clone();
        return bm;
      };
      tag(build(trunkGeos, materials.trunk, trunkMs, false), 'TreeTrunks', 'vegetation');
      tag(build(canopyGeos, foliage, canopyMs, true), 'TreeCanopies', 'vegetationNear');
      const far = build(farCanopyGeos, foliage, canopyMs, true);
      tag(far, 'TreeFarCanopies', 'vegetationFar');
      far.visible = false;
      continue;
    }

    const kind = list[0]!.kind;
    const trunks = new THREE.InstancedMesh(trunkGeos[kind], materials.trunk, list.length);
    const canopies = new THREE.InstancedMesh(canopyGeos[kind], foliage, list.length);
    list.forEach((_, i) => {
      trunks.setMatrixAt(i, trunkMs[i]!);
      canopies.setMatrixAt(i, canopyMs[i]!);
      canopies.setColorAt(i, tints[i]!);
    });
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    trunks.boundingSphere = sphere.clone();
    canopies.boundingSphere = sphere;
    tag(trunks, 'TreeTrunks', 'vegetation');
    tag(canopies, 'TreeCanopies', 'vegetationNear');
    // Same instances (matrices and tints shared), low-poly crown.
    const far = new THREE.InstancedMesh(farCanopyGeos[kind], foliage, list.length);
    far.instanceMatrix = canopies.instanceMatrix;
    if (canopies.instanceColor) far.instanceColor = canopies.instanceColor;
    far.boundingSphere = sphere.clone();
    tag(far, 'TreeFarCanopies', 'vegetationFar');
    far.visible = false;
  }

  group.userData.disposeFoliageMats = () => {
    for (const mat of foliageMats.values()) mat.dispose();
    foliageMats.clear();
    for (const geo of Object.values(canopyGeos)) geo.dispose();
    for (const geo of Object.values(farCanopyGeos)) geo.dispose();
    for (const geo of Object.values(trunkGeos)) geo.dispose();
  };

  group.userData.siting = siting;
  return { group, treeCount, generatedExtra, skipped, trunkColliders, siting };
}
