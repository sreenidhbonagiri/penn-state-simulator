/**
 * A main walking route along a street: its sidewalks are the walks within
 * `band` m either side of the street's centreline `line` (and more than
 * `inner` m from it, clear of the roadway). Positions are measured as
 * distance along the line (s, from its first point) and signed offset from
 * it (d, + on the right looking along the line).
 */
export interface Corridor {
  name: string;
  line: readonly (readonly [number, number])[];
  inner: number;
  band: number;
}

export interface CorridorPos {
  /** Distance along the line (m), clamped to its ends. */
  s: number;
  /** Signed offset from the line (m): + right of travel along s. */
  d: number;
  /** Beyond either end of the line (s is then clamped). */
  off: boolean;
}

export function corridorLength(c: Corridor): number {
  let len = 0;
  for (let i = 0; i + 1 < c.line.length; i++) {
    const [ax, az] = c.line[i]!;
    const [bx, bz] = c.line[i + 1]!;
    len += Math.hypot(bx - ax, bz - az);
  }
  return len;
}

export function corridorPos(c: Corridor, x: number, z: number): CorridorPos {
  let best = Infinity;
  let out: CorridorPos = { s: 0, d: 0, off: true };
  let acc = 0;
  const last = c.line.length - 2;
  for (let i = 0; i <= last; i++) {
    const [ax, az] = c.line[i]!;
    const [bx, bz] = c.line[i + 1]!;
    const dx = bx - ax;
    const dz = bz - az;
    const l = Math.hypot(dx, dz) || 1;
    const raw = ((x - ax) * dx + (z - az) * dz) / (l * l);
    const t = Math.max(0, Math.min(1, raw));
    const px = ax + dx * t;
    const pz = az + dz * t;
    const dist = Math.hypot(x - px, z - pz);
    if (dist < best) {
      best = dist;
      // Right of travel (ux, uz) is (-uz, ux).
      const side = (x - px) * (-dz / l) + (z - pz) * (dx / l) >= 0 ? 1 : -1;
      out = { s: acc + t * l, d: dist * side, off: (i === 0 && raw < 0) || (i === last && raw > 1) };
    }
    acc += l;
  }
  return out;
}
