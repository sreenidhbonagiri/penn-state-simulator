import type { PolygonFootprint } from '../Collision';

/**
 * Simplified colliders for small props (lamps, benches, bins, trunks, posts).
 * They join the player's broad-phase index only: the follow camera and the
 * ground/grass masks keep using building solids. `maxY` is the prop's top,
 * so a body standing above it (a bridge deck, a raised plaza) passes over.
 */

/** Regular polygon around a circle (radius is the inscribed radius). */
export function circleCollider(
  id: string,
  x: number,
  z: number,
  radius: number,
  topY: number,
  sides = 8,
): PolygonFootprint {
  // Circumradius so the flat sides sit at `radius`.
  const r = radius / Math.cos(Math.PI / sides);
  const vertices = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    vertices.push({ x: x + Math.cos(a) * r, z: z + Math.sin(a) * r });
  }
  return { id, vertices, maxY: topY };
}

/**
 * Box of width `w` (local X) and depth `d` (local Z) centred at local
 * (0, offsetZ), turned by `yaw` about +Y (three.js convention: local +X maps
 * to (cos, -sin), local +Z to (sin, cos)).
 */
export function boxCollider(
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  yaw: number,
  topY: number,
  offsetZ = 0,
): PolygonFootprint {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const corners: Array<[number, number]> = [
    [-w / 2, offsetZ - d / 2],
    [w / 2, offsetZ - d / 2],
    [w / 2, offsetZ + d / 2],
    [-w / 2, offsetZ + d / 2],
  ];
  return {
    id,
    vertices: corners.map(([lx, lz]) => ({ x: x + lx * c + lz * s, z: z - lx * s + lz * c })),
    maxY: topY,
  };
}
