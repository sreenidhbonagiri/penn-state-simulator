import * as THREE from 'three';
import type { WorldBuilding } from '../../data/WorldData';
import type { TerrainSampler } from '../terrain/TerrainSampler';
import type { PolygonFootprint } from '../Collision';
import { expandRing } from './ringGeometry';

/**
 * Ground contact shading round building footprints: a 2 m band draped on
 * the terrain, darkest at the wall and fading out, the occlusion a wall
 * casts on the ground beside it under sky light. The shadow map only adds
 * this on the sun side; without it walls on the shaded side look pasted
 * onto the lawn. One unlit, depth-tested, non-writing mesh (split by grid
 * by the caller), drawn over paths, paint and lawn alike.
 */

export const CONTACT_WIDTH = 2.0;
const CONTACT_ALPHA = 0.4;
/** Above the highest pavement lift (roads 6 cm) so no surface covers it. */
const CONTACT_LIFT = 0.09;
const STEP = 1.0;

function openRing(ring: number[][]): number[][] {
  if (ring.length > 1) {
    const a = ring[0]!;
    const b = ring[ring.length - 1]!;
    if (a[0] === b[0] && a[1] === b[1]) return ring.slice(0, -1);
  }
  return ring;
}

export function buildContactShade(
  buildings: readonly WorldBuilding[],
  terrain: TerrainSampler,
  trunks: readonly PolygonFootprint[] = [],
): THREE.Mesh | null {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const push = (x: number, z: number, a: number) => {
    pos.push(x, terrain.sample(x, z) + CONTACT_LIFT, z);
    col.push(0, 0, 0, a);
    return pos.length / 3 - 1;
  };
  for (const b of buildings) {
    const inner = openRing(b.footprint.outer);
    if (inner.length < 3) continue;
    const outer = expandRing(inner, CONTACT_WIDTH);
    // Start slightly inside the masonry to avoid a bright seam at grade.
    const near = expandRing(inner, -0.04);
    for (let i = 0; i < inner.length; i++) {
      const j = (i + 1) % inner.length;
      const a0 = near[i]!;
      const a1 = near[j]!;
      const b0 = outer[i]!;
      const b1 = outer[j]!;
      const len = Math.hypot(a1[0]! - a0[0]!, a1[1]! - a0[1]!);
      const n = Math.max(1, Math.ceil(len / STEP));
      let pi = push(a0[0]!, a0[1]!, CONTACT_ALPHA);
      let po = push(b0[0]!, b0[1]!, 0);
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const ni = push(a0[0]! + (a1[0]! - a0[0]!) * t, a0[1]! + (a1[1]! - a0[1]!) * t, CONTACT_ALPHA);
        const no = push(b0[0]! + (b1[0]! - b0[0]!) * t, b0[1]! + (b1[1]! - b0[1]!) * t, 0);
        // Double-sided material: winding does not matter.
        idx.push(pi, po, no, pi, no, ni);
        pi = ni;
        po = no;
      }
    }
  }
  // Use the same terrain drape, grid batches and draw order at the tree line.
  for (const { vertices } of trunks) {
    // Trunk colliders are regular octagons with opposite vertices.
    const a = vertices[0]!;
    const b = vertices[vertices.length / 2]!;
    const x = (a.x + b.x) / 2;
    const z = (a.z + b.z) / 2;
    const center = push(x, z, 0.65);
    for (const v of vertices) {
      push(x + (v.x - x) * 1.6, z + (v.z - z) * 1.6, 0.35);
      push(x + (v.x - x) * 5, z + (v.z - z) * 5, 0);
    }
    for (let i = 0; i < vertices.length; i++) {
      const p = center + 1 + i * 2;
      const q = center + 1 + ((i + 1) % vertices.length) * 2;
      idx.push(center, p, q, p, p + 1, q, q, p + 1, q + 1);
    }
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ContactShade';
  mesh.renderOrder = 4;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
