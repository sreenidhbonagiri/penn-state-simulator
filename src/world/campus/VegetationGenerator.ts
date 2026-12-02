import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldData } from '../../data/WorldData';
import {
  DEFAULT_CHUNK_SIZE_METERS,
  chunkKey,
  worldToChunk,
} from '../chunk/ChunkGrid';
import { pointInSolid, type PolygonFootprint } from '../Collision';
import type { CampusMaterials } from '../materials';
import type { TerrainSampler } from '../terrain/TerrainSampler';

export interface VegetationGenerationResult {
  group: THREE.Group;
  treeCount: number;
  generatedExtra: number;
  skipped: Array<{ id: string; reason: string }>;
}

type CanopyKind = 'round' | 'broad' | 'cone';

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Clustered low-poly canopy (icosa blobs) for a softer silhouette than one sphere. */
function pickCanopy(kind: CanopyKind): THREE.BufferGeometry {
  if (kind === 'cone') {
    const layers: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const geo = new THREE.ConeGeometry(1.05 - i * 0.2, 0.62, 8);
      geo.translate((i % 2) * 0.08 - 0.04, 0.28 + i * 0.4, ((i + 1) % 2) * 0.06 - 0.03);
      layers.push(geo);
    }
    const merged = mergeGeometries(layers, false);
    for (const g of layers) g.dispose();
    return merged ?? new THREE.ConeGeometry(1, 1.6, 8).translate(0, 0.8, 0);
  }

  const blobs: THREE.BufferGeometry[] = [];
  const offsets =
    kind === 'broad'
      ? [
          [0, 0.5, 0, 1.0],
          [0.62, 0.32, 0.18, 0.72],
          [-0.58, 0.38, -0.22, 0.68],
          [0.18, 0.78, -0.5, 0.58],
          [-0.28, 0.7, 0.42, 0.55],
          [0.42, 0.55, -0.08, 0.48],
        ]
      : [
          [0, 0.52, 0, 1.0],
          [0.5, 0.38, 0.22, 0.64],
          [-0.46, 0.42, -0.28, 0.6],
          [0.12, 0.88, -0.38, 0.52],
          [-0.22, 0.72, 0.4, 0.5],
          [0.35, 0.62, 0.08, 0.45],
        ];
  for (const [ox, oy, oz, s] of offsets) {
    const geo = new THREE.IcosahedronGeometry(s!, 0);
    geo.translate(ox!, oy!, oz!);
    blobs.push(geo);
  }
  const merged = mergeGeometries(blobs, false);
  for (const g of blobs) g.dispose();
  if (merged) {
    if (kind === 'broad') merged.scale(1.25, 0.82, 1.25);
    return merged;
  }
  return new THREE.IcosahedronGeometry(1, 0);
}

function pointOnRoadOrPath(
  x: number,
  z: number,
  blocked: readonly PolygonFootprint[],
): boolean {
  return blocked.some((fp) => pointInSolid({ x, z }, fp));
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
  };

  const specs: TreeSpec[] = [];

  for (const tree of data.trees) {
    const point = { x: tree.x, z: tree.z };
    if (buildingSolids.some((fp) => pointInSolid(point, fp))) {
      skipped.push({ id: tree.id, reason: 'inside_building' });
      continue;
    }
    const h = Math.abs(tree.osmId);
    const kind: CanopyKind =
      h % 11 === 0 ? 'cone' : h % 3 === 0 ? 'broad' : 'round';
    const palette =
      kind === 'cone'
        ? [0x35633c, 0x3a6840, 0x406e46]
        : [0x457840, 0x4f8648, 0x3c6e3a, 0x4a7c44];
    specs.push({
      id: tree.id,
      x: tree.x,
      z: tree.z,
      height: Math.max(4, Math.min(16, tree.height || 10)),
      kind,
      foliageColor: palette[h % palette.length]!,
      trunkScale: 0.85 + (h % 5) * 0.06,
    });
  }

  let generatedExtra = 0;
  const woods = data.areas.filter((a) => a.kind === 'wood');
  for (const wood of woods) {
    const ring = wood.polygon.outer;
    if (ring.length < 3) continue;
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
        kind: hash01(seed + 3) > 0.55 ? 'cone' : 'round',
        foliageColor: 0x35633c,
        trunkScale: 0.9,
      });
      placed += 1;
      generatedExtra += 1;
    }
  }

  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.2, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  // Slight branch stub near canopy for silhouette variety (still shared geo).
  const branchGeo = new THREE.CylinderGeometry(0.04, 0.06, 0.55, 4);
  branchGeo.rotateZ(Math.PI / 3);
  branchGeo.translate(0.28, 0.78, 0);
  const trunkMerged = mergeGeometries([trunkGeo, branchGeo], false) ?? trunkGeo;
  if (trunkMerged !== trunkGeo) {
    trunkGeo.dispose();
    branchGeo.dispose();
  }

  const canopyGeos: Record<CanopyKind, THREE.BufferGeometry> = {
    round: pickCanopy('round'),
    broad: pickCanopy('broad'),
    cone: pickCanopy('cone'),
  };

  // Bucket by geographic chunk + canopy variant so frustum culling works.
  const buckets = new Map<string, TreeSpec[]>();
  for (const spec of specs) {
    const ck = chunkKey(worldToChunk(spec.x, spec.z, DEFAULT_CHUNK_SIZE_METERS));
    const key = `${ck}|${spec.kind}:${spec.foliageColor}`;
    const list = buckets.get(key) ?? [];
    list.push(spec);
    buckets.set(key, list);
  }

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let treeCount = 0;

  const foliageMats = new Map<number, THREE.MeshStandardMaterial>();
  function foliageMat(color: number): THREE.MeshStandardMaterial {
    let mat = foliageMats.get(color);
    if (!mat) {
      mat = materials.foliage.clone();
      mat.color.setHex(color);
      foliageMats.set(color, mat);
    }
    return mat;
  }

  for (const [key, list] of buckets) {
    const [chunkPart, variant] = key.split('|');
    const kind = variant!.split(':')[0] as CanopyKind;
    const color = Number(variant!.split(':')[1]);
    const trunks = new THREE.InstancedMesh(trunkMerged, materials.trunk, list.length);
    const canopies = new THREE.InstancedMesh(
      canopyGeos[kind],
      foliageMat(color),
      list.length,
    );
    trunks.name = `TreeTrunks_${chunkPart}`;
    canopies.name = `TreeCanopies_${chunkPart}`;
    trunks.castShadow = true;
    canopies.castShadow = true;
    trunks.receiveShadow = true;
    canopies.receiveShadow = true;
    trunks.frustumCulled = true;
    canopies.frustumCulled = true;
    trunks.userData.chunkKey = chunkPart;
    canopies.userData.chunkKey = chunkPart;
    trunks.userData.detailRole = 'vegetation';
    canopies.userData.detailRole = 'vegetation';

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    list.forEach((spec, i) => {
      const groundY = terrain.sample(spec.x, spec.z);
      const trunkHeight = spec.height * 0.42 * spec.trunkScale;
      const canopyRadius = Math.max(0.8, spec.height * (kind === 'cone' ? 0.2 : 0.24));
      const lean = (hash01(spec.x * 12.3 + spec.z * 7.1) - 0.5) * 0.1;
      const yaw = hash01(spec.x * 3.1 + spec.z) * Math.PI * 2;

      position.set(spec.x, groundY, spec.z);
      quaternion.setFromEuler(new THREE.Euler(lean, yaw, 0, 'YXZ'));
      scale.set(spec.trunkScale, trunkHeight, spec.trunkScale);
      matrix.compose(position, quaternion, scale);
      trunks.setMatrixAt(i, matrix);

      const canopyY =
        groundY +
        trunkHeight +
        (kind === 'cone' ? canopyRadius * 0.2 : canopyRadius * 0.15);
      position.set(spec.x, canopyY, spec.z);
      scale.set(
        canopyRadius,
        kind === 'cone' ? canopyRadius * 1.15 : canopyRadius * 0.95,
        canopyRadius,
      );
      matrix.compose(position, quaternion, scale);
      canopies.setMatrixAt(i, matrix);
      treeCount += 1;

      minX = Math.min(minX, spec.x - canopyRadius);
      maxX = Math.max(maxX, spec.x + canopyRadius);
      minZ = Math.min(minZ, spec.z - canopyRadius);
      maxZ = Math.max(maxZ, spec.z + canopyRadius);
      minY = Math.min(minY, groundY);
      maxY = Math.max(maxY, canopyY + canopyRadius * 1.5);
    });

    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5 + 2;
    const sphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);
    trunks.boundingSphere = sphere.clone();
    canopies.boundingSphere = sphere;
    group.add(trunks);
    group.add(canopies);
  }

  group.userData.disposeFoliageMats = () => {
    for (const mat of foliageMats.values()) mat.dispose();
    foliageMats.clear();
    for (const geo of Object.values(canopyGeos)) geo.dispose();
    trunkMerged.dispose();
  };

  return { group, treeCount, generatedExtra, skipped };
}
