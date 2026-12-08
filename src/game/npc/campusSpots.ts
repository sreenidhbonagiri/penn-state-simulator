import { FISHER_SHELTER_ROOF, PATTEE_SHELTER_ROOF, shelterLayout } from '../../world/campus/landmarks/PatteeBusShelter';

/**
 * Where the crowd gathers. Hotspots draw more students and more destinations;
 * linger spots are places a student stops for a while: beside an entrance (never
 * in the doorway or on the steps' line) or at a CATA stop, behind the
 * library-side row of columns so the curb and the boarding area stay clear.
 */

export interface Hotspot {
  name: string;
  x: number;
  z: number;
  /** Radius (m) over which it draws people. */
  radius: number;
}

export interface LingerSpot {
  name: string;
  x: number;
  z: number;
  /** Facing while waiting (player yaw convention: 0 faces -Z). */
  yaw: number;
  /** How many students may wait here at once. */
  capacity: number;
  /** Walk-graph node it is reached from (set when the crowd is built). */
  node?: number;
}

export const HOTSPOTS: readonly Hotspot[] = [
  { name: 'Old Main', x: -2, z: 60, radius: 170 },
  { name: 'HUB-Robeson Center', x: 120, z: -190, radius: 170 },
  { name: 'Pattee-Paterno Library', x: -260, z: -150, radius: 170 },
  { name: 'Westgate passage', x: -470, z: 300, radius: 160 },
];

/** Yaw that faces from (x, z) toward (tx, tz). */
export function yawToward(x: number, z: number, tx: number, tz: number): number {
  return Math.atan2(-(tx - x), -(tz - z));
}

// HUB frame (landmarks/Hub.ts): a along the building, c toward the lawn.
const HUB_H = Math.hypot(0.681, 0.733);
const HUB_U = [0.681 / HUB_H, -0.733 / HUB_H] as const;
const hub = (a: number, c: number): [number, number] => [a * HUB_U[0] - c * HUB_U[1], a * HUB_U[1] + c * HUB_U[0]];

// Pattee hand frame (LandmarkPattee): u along the front, v toward the road.
const PAT_TH = 0.7446451541330611;
const pattee = (u: number, v: number): [number, number] => [
  u * Math.cos(PAT_TH) + v * Math.sin(PAT_TH) + 0.3167,
  -u * Math.sin(PAT_TH) + v * Math.cos(PAT_TH) + 0.3281,
];

function shelterSpots(name: string, roof: ReadonlyArray<[number, number]>): LingerSpot[] {
  const L = shelterLayout(roof);
  const [ax, az] = roof[0]!;
  const out: LingerSpot[] = [];
  // Between the library-side columns (s 1.1, 7.6, 14.2 ...), just behind the row.
  for (const s of [4.4, 10.9]) {
    const x = ax + L.u[0] * s + L.n[0] * 3.25;
    const z = az + L.u[1] * s + L.n[1] * 3.25;
    out.push({ name, x, z, yaw: yawToward(x, z, x - L.n[0], z - L.n[1]), capacity: 2 });
  }
  return out;
}

export function lingerSpots(): LingerSpot[] {
  const spots: LingerSpot[] = [];
  const add = (name: string, [x, z]: [number, number], face: [number, number], capacity = 2) =>
    spots.push({ name, x, z, yaw: yawToward(x, z, face[0], face[1]), capacity });
  // Old Main: on the semicircular plaza either side of the portico steps
  // (foot near (13, 21.6)), out of their line, facing the mall.
  add('Old Main steps (west)', [10, 31], [24, 40]);
  add('Old Main steps (east)', [25, 22], [24, 40]);
  // HUB Pollock Road entrance: flanking the portico, clear of the doors.
  add('HUB entrance (west)', hub(206, -70), hub(206, -80));
  add('HUB entrance (east)', hub(223, -70), hub(223, -80));
  // Pattee: beside the foot of the front steps.
  add('Pattee steps (west)', pattee(-102, -260.5), pattee(-102, -250));
  add('Pattee steps (east)', pattee(-80, -260.5), pattee(-80, -250));
  // CATA stops on Curtin Road.
  spots.push(...shelterSpots('CATA stop, Pattee', PATTEE_SHELTER_ROOF));
  spots.push(...shelterSpots('CATA stop, Fisher Plaza', FISHER_SHELTER_ROOF));
  // None at Westgate: its ramp feet open straight onto crossings, and anyone
  // waiting there would stand in the way.
  return spots;
}

/** 0..1: how busy a point is (nearest hotspot, falling off with distance). */
export function busyness(x: number, z: number): number {
  let best = 0;
  for (const h of HOTSPOTS) {
    const d = Math.hypot(h.x - x, h.z - z);
    best = Math.max(best, Math.max(0, 1 - d / h.radius));
  }
  return best;
}
