import * as THREE from 'three';
import type { PitchedRoof } from '../../../data/WorldData';
import { ringSignedAreaXZ } from './FacadeGenerator';

const FINISH = {
  dormers: 0x424652, slate: 0x474952, copper: 0x457775,
  shingle: 0x645950, metal: 0x878987, glass: 0x94adb4,
};

/** Roof triangles and dormers share the existing coloured joinery batch.
 * The offline bake preserves the eaves, including the courtyard rings. */
export function campusRoof(
  roof: PitchedRoof, ring: number[][], eaveY: number, material: THREE.Material,
): THREE.Mesh {
  const [finish, rise, xyz, indices] = roof;
  const pos: number[] = [];
  const colors: number[] = [];
  const rm: number[] = [];
  const color = new THREE.Color();
  function vertex(x: number, y: number, z: number, tint: number) {
    pos.push(x, y + eaveY, z);
    color.setHex(tint);
    colors.push(color.r, color.g, color.b);
    rm.push(tint === 0x283747 ? 0.22 : 0.8, 0.06);
  }
  for (const i of indices) {
    vertex(xyz[i * 3]!, xyz[i * 3 + 1]!, xyz[i * 3 + 2]!, FINISH[finish]);
  }
  if (finish === 'dormers') {
    const sign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const dx = b[0]! - a[0]!, dz = b[1]! - a[1]!;
      const length = Math.hypot(dx, dz);
      if (length < 13) continue;
      const count = Math.floor((length - 4) / 5.7);
      const u = sign * dx / length, v = sign * dz / length;
      for (let j = 0; j < count; j++) {
        const t = (j + 0.5) / count;
        const x = a[0]! + dx * t, z = a[1]! + dz * t;
        // Local +Z faces the walk. Keep the sill and cheek bottoms buried.
        type Point = [number, number, number];
        const face = (tint: number, a: Point, b: Point, c: Point, d?: Point) => {
          for (const [s, y, depth] of d ? [a, b, c, a, c, d] : [a, b, c]) {
            vertex(x - u * s + v * depth, y, z - v * s - u * depth, tint);
          }
        };
        const trim = 0xe6dbc5;
        const pane = 0x283747;
        const h = Math.min(2.3, rise * 0.6);
        const back = -h * 1.9;
        face(trim, [-0.72, 0, -0.65], [0.72, 0, -0.65], [0.72, h, -0.65], [-0.72, h, -0.65]);
        face(trim, [-0.72, h, -0.65], [0.72, h, -0.65], [0, h + 0.45, -0.65]);
        for (const side of [-1, 1]) {
          const w = 0.72 * side;
          const lo = side < 0 ? -0.65 : back, hi = side < 0 ? back : -0.65;
          face(trim, [w, 0, hi], [w, 0, lo], [w, h, lo], [w, h, hi]);
          face(FINISH.dormers, [w, h, lo], [0, h + 0.45, lo], [0, h + 0.45, hi], [w, h, hi]);
        }
        for (const left of [-0.52, 0.035]) {
          face(pane, [left, 0.62, -0.62], [left + 0.485, 0.62, -0.62],
            [left + 0.485, h - 0.16, -0.62], [left, h - 0.16, -0.62]);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aRM', new THREE.Float32BufferAttribute(rm, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
