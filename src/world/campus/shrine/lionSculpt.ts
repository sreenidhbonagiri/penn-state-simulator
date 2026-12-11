/**
 * The Nittany Lion Shrine sculpture (lion and its limestone block), sculpted
 * in code as signed distance fields and meshed offline by
 * tools/shrine/bake.ts into public/data/shrine-lion.bin. No scanned or
 * downloaded art: every form below is written by hand from reference photos.
 *
 * Why a distance field: smooth unions blend the forms into one carved
 * surface (shoulder blades, deltoid, tucked belly, heavy thigh, carved eyes,
 * toes) instead of separate primitives with seams between them, and the
 * field gives exact normals and ambient occlusion for the bake.
 *
 * Local frame (metres): +x along the lion toward the tail (head at -x),
 * +y up from the shrine's ground pad, +z toward the visitors' plaza.
 */

// ---------------------------------------------------------------- layout

/** Flagstone wall under the block (built at runtime). */
export const BASE = { x0: -2.6, x1: 2.4, halfDepth: 1.15, headTop: 1.0, tailTop: 0.42 } as const;
/** The limestone block the lion is carved on. */
export const BLOCK = { x0: -2.3, x1: 2.1, halfDepth: 0.8, headThick: 0.78, tailThick: 0.5 } as const;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Top of the flagstone wall (= bottom of the block) along the lion. */
export const baseTop = (x: number) => lerp(BASE.headTop, BASE.tailTop, (x - BASE.x0) / (BASE.x1 - BASE.x0));
/** Top of the block (before its crown), where the paws rest. */
export const blockTop = (x: number) =>
  baseTop(x) + lerp(BLOCK.headThick, BLOCK.tailThick, (x - BLOCK.x0) / (BLOCK.x1 - BLOCK.x0));

// ---------------------------------------------------------------- field primitives

type V3 = [number, number, number];
type Sdf = (x: number, y: number, z: number) => number;

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/** Ellipsoid with radii r along orthonormal axes (default world axes). Approximate (iq). */
function ellipsoid(c: V3, r: V3, axes?: [V3, V3, V3]): Sdf {
  const [ax, ay, az] = axes ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return (x, y, z) => {
    const px = x - c[0], py = y - c[1], pz = z - c[2];
    const u = (px * ax[0] + py * ax[1] + pz * ax[2]) / r[0];
    const v = (px * ay[0] + py * ay[1] + pz * ay[2]) / r[1];
    const w = (px * az[0] + py * az[1] + pz * az[2]) / r[2];
    const k0 = Math.sqrt(u * u + v * v + w * w);
    const k1 = Math.sqrt((u * u) / (r[0] * r[0]) + (v * v) / (r[1] * r[1]) + (w * w) / (r[2] * r[2]));
    return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(r[0], r[1], r[2]);
  };
}

/** Axes pitched by `t` radians about z (nose-down positive toward -x). */
function pitched(t: number): [V3, V3, V3] {
  const c = Math.cos(t), s = Math.sin(t);
  return [[c, s, 0], [-s, c, 0], [0, 0, 1]];
}

/** Capsule from a (radius ra) to b (radius rb): iq's round cone. */
function cone(a: V3, b: V3, ra: number, rb: number): Sdf {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return (x, y, z) => {
    const pax = x - a[0], pay = y - a[1], paz = z - a[2];
    const yy = pax * bax + pay * bay + paz * baz;
    const zz = yy - l2;
    const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
  };
}

/** `f` scaled by `k` about `c` (the head is modelled at unit scale, then sized). */
function scaled(f: Sdf, c: V3, k: number): Sdf {
  return (x, y, z) => f(c[0] + (x - c[0]) / k, c[1] + (y - c[1]) / k, c[2] + (z - c[2]) / k) * k;
}

function sphere(c: V3, r: number): Sdf {
  return (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
}

/** Smooth 3D value noise in [0, 1]. */
function hash3(i: number, j: number, k: number): number {
  let h = (i * 374761393 + j * 668265263 + k * 1440662683) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise3(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const fx = x - i, fy = y - j, fz = z - k;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  let v = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
    v += hash3(i + dx, j + dy, k + dz) * (dx ? ux : 1 - ux) * (dy ? uy : 1 - uy) * (dz ? uz : 1 - uz);
  }
  return v;
}

// ---------------------------------------------------------------- the lion

/** A point `h` metres above the block top at x. */
const at = (x: number, h: number, z: number): V3 => [x, blockTop(x) + h, z];
/** Shoulder reference height: block top under the shoulders. */
const T0 = blockTop(-0.9);
const w = (x: number, dh: number, z: number): V3 => [x, T0 + dh, z];

interface Op {
  f: Sdf;
  /** Blend radius into what came before (0 = hard union, < 0 = smooth carve). */
  k: number;
}

function buildLion(): { ops: Op[]; box: { min: V3; max: V3 }; head: { c: V3; r: number } } {
  const ops: Op[] = [];
  const add = (f: Sdf, k: number) => ops.push({ f, k });
  const carve = (f: Sdf, k: number) => ops.push({ f, k: -k });

  // --- torso: deep chest, high shoulder blades, tucked belly, big haunches
  add(ellipsoid(w(-0.78, 0.72, 0), [0.6, 0.47, 0.39], pitched(0.12)), 0);
  add(cone(w(-0.45, 0.84, 0), w(0.55, 0.93, 0), 0.41, 0.31), 0.16);
  add(ellipsoid(w(0.95, 0.96, 0), [0.47, 0.41, 0.37], pitched(-0.15)), 0.18);
  // Back line: a long low ridge over the spine so the top reads straight.
  add(cone(w(-0.95, 1.05, 0), w(1.05, 1.15, 0), 0.17, 0.2), 0.14);
  for (const s of [1, -1]) {
    // Shoulder blades standing up over the back.
    add(ellipsoid(w(-0.95, 1.1, s * 0.19), [0.36, 0.2, 0.14], pitched(0.45)), 0.1);
    // Deltoid / triceps mass over the forelegs.
    add(ellipsoid(w(-0.82, 0.62, s * 0.27), [0.3, 0.36, 0.15], pitched(-0.25)), 0.09);
    // Ribcage flank.
    add(ellipsoid(w(-0.3, 0.8, s * 0.2), [0.42, 0.33, 0.2], pitched(0.05)), 0.12);
  }

  // --- neck and head: low and forward, face turned toward the plaza.
  // Proportions measured off the reference photo (face seen nearly square on),
  // in metres for a face 0.56 m across at the cheeks, then sized by HS.
  add(cone(w(-1.05, 0.88, 0.01), w(-1.6, 0.74, 0.14), 0.37, 0.3), 0.12);
  const turn = 0.85; // face turned this far from the body axis toward the plaza
  const dip = 0.26; // and pitched this far down: the head is lowered over the paw
  const HS = 1.15;
  const hc = w(-1.8, 0.76, 0.22);
  // Face frame: F out of the face, U up the face, S across it (the lion's left).
  const F: V3 = [-Math.cos(turn) * Math.cos(dip), -Math.sin(dip), Math.sin(turn) * Math.cos(dip)];
  const S: V3 = [Math.sin(turn), 0, Math.cos(turn)];
  const U: V3 = [S[1] * F[2] - S[2] * F[1], S[2] * F[0] - S[0] * F[2], S[0] * F[1] - S[1] * F[0]];
  if (U[1] < 0) U.forEach((_, i) => (U[i] = -U[i]!));
  const P = (df: number, du: number, ds: number): V3 => [
    hc[0] + F[0] * df + U[0] * du + S[0] * ds,
    hc[1] + F[1] * df + U[1] * du + S[1] * ds,
    hc[2] + F[2] * df + U[2] * du + S[2] * ds,
  ];
  const ax: [V3, V3, V3] = [F, U, S];
  const H = (g: Sdf): Sdf => scaled(g, hc, HS);
  const ell = (c: V3, r: V3) => H(ellipsoid(c, r, ax));
  const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm3 = (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  /** A torus round the face's forward axis: centre c, ring radius R, tube r. */
  const ring = (c: V3, R: number, r: number): Sdf => (x, y, z) => {
    const d: V3 = [x - c[0], y - c[1], z - c[2]];
    const a = dot3(d, F);
    const rad = Math.sqrt(Math.max(0, d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - a * a));
    return Math.hypot(rad - R, a) - r;
  };
  /** Shave everything beyond the plane through p (normal n), within radius rad of q. */
  const facet = (p: V3, n: V3, q: V3, rad: number): void => {
    carve(H((x, y, z) => smax(-dot3([x - p[0], y - p[1], z - p[2]], n), Math.hypot(x - q[0], y - q[1], z - q[2]) - rad, 0.06)), 0.012);
  };

  // Skull: a round dome; broad flat forehead; full cheeks and jowls.
  add(ell(hc, [0.23, 0.24, 0.25]), 0.12);
  add(ell(P(0.1, 0.15, 0), [0.13, 0.1, 0.19]), 0.06); // forehead
  for (const s of [1, -1]) add(ell(P(0.04, -0.08, s * 0.16), [0.15, 0.16, 0.12]), 0.1); // cheeks
  for (const s of [1, -1]) add(ell(P(0.08, -0.18, s * 0.11), [0.12, 0.11, 0.1]), 0.09); // jowls

  // Cheek planes: shave a flat facet on the side and one on the front of each
  // cheek, so the stone turns at a crisp edge instead of a round bulge.
  for (const s of [1, -1]) {
    facet(P(0.04, -0.1, s * 0.255), [S[0] * s, S[1] * s, S[2] * s], P(0.04, -0.1, s * 0.2), 0.15);
    const nf = norm3([F[0] * 0.62 + S[0] * s * 0.78 - U[0] * 0.1, F[1] * 0.62 + S[1] * s * 0.78 - U[1] * 0.1, F[2] * 0.62 + S[2] * s * 0.78 - U[2] * 0.1]);
    facet(P(0.155, -0.12, s * 0.19), nf, P(0.13, -0.13, s * 0.17), 0.1);
  }

  // Brow: a heavy arch over each eye, inner ends dipping to the bridge (a slight frown).
  for (const s of [1, -1]) {
    add(H(cone(P(0.19, 0.1, s * 0.05), P(0.155, 0.135, s * 0.19), 0.042, 0.045)), 0.07);
  }
  // Nose: a broad straight bridge widening down to a big rounded nose.
  add(H(cone(P(0.21, 0.08, 0), P(0.285, -0.075, 0), 0.08, 0.095)), 0.05);
  add(ell(P(0.305, -0.11, 0), [0.06, 0.055, 0.1]), 0.03); // nose pad
  carve(H(sphere(P(0.35, -0.14, 0), 0.012)), 0.008); // notch under the nose

  // Muzzle: the cat's "w" of whisker pads round a groove, lips parted on the tongue.
  for (const s of [1, -1]) add(ell(P(0.23, -0.2, s * 0.062), [0.055, 0.05, 0.065]), 0.045);
  carve(ell(P(0.29, -0.2, 0), [0.03, 0.05, 0.008]), 0.004); // philtrum
  carve(ell(P(0.235, -0.255, 0), [0.05, 0.008, 0.095]), 0.003); // lip line
  carve(ell(P(0.225, -0.262, 0), [0.04, 0.014, 0.04]), 0.003); // parted lips
  add(ell(P(0.235, -0.27, 0), [0.022, 0.012, 0.024]), 0.003); // tongue tip
  add(ell(P(0.15, -0.3, 0), [0.07, 0.045, 0.07]), 0.035); // chin

  // Eyes: large, round and bulging, wide set, each in a carved ring.
  for (const s of [1, -1]) {
    // The ball sits forward of the ring's centre, so it bulges out of the socket.
    carve(H(sphere(P(0.2, 0.035, s * 0.12), 0.064)), 0.008);
    add(H(sphere(P(0.205, 0.035, s * 0.12), 0.05)), 0.006);
    // Lid outline: a fine raised rim round the ball, heavier along the upper lid.
    const lc = P(0.235, 0.035, s * 0.12);
    add(H(ring(lc, 0.053, 0.012)), 0.006);
    add(H((x, y, z) => smax(ring(lc, 0.055, 0.017)(x, y, z), 0.01 - dot3([x - lc[0], y - lc[1], z - lc[2]], U), 0.02)), 0.008);
  }

  // Ears: big, upright and rounded, high on the sides of the dome, cupped forward.
  for (const s of [1, -1]) {
    const lean: [V3, V3, V3] = [F, [U[0] * 0.94 + S[0] * 0.34 * s, U[1] * 0.94 + S[1] * 0.34 * s, U[2] * 0.94 + S[2] * 0.34 * s], [S[0] * 0.94 - U[0] * 0.34 * s, S[1] * 0.94 - U[1] * 0.34 * s, S[2] * 0.94 - U[2] * 0.34 * s]];
    add(H(ellipsoid(P(-0.02, 0.23, s * 0.2), [0.04, 0.09, 0.08], lean)), 0.03);
    carve(H(ellipsoid(P(0.015, 0.235, s * 0.2), [0.02, 0.062, 0.052], lean)), 0.008);
  }

  // --- forelegs. Near (plaza side): planted under the shoulder, slightly ahead.
  add(cone(w(-0.82, 0.62, 0.3), at(-0.7, 0.4, 0.33), 0.2, 0.16), 0.08);
  add(cone(at(-0.7, 0.4, 0.33), at(-0.96, 0.12, 0.36), 0.155, 0.12), 0.05);
  paw(at(-1.02, 0.065, 0.37), 0.19, 0.075, 0.14, -1);
  // Far: reaching forward, the paw resting over the high end of the block.
  add(cone(w(-0.92, 0.74, -0.24), at(-1.25, 0.3, -0.17), 0.2, 0.155), 0.08);
  add(cone(at(-1.25, 0.3, -0.17), at(-1.92, 0.14, -0.04), 0.145, 0.115), 0.05);
  paw(at(-2.02, 0.08, -0.02), 0.22, 0.09, 0.16, -1);

  // --- hindquarters: thigh mass slanting down-forward, crouched hocks
  for (const s of [1, -1]) {
    add(ellipsoid(w(0.82, 0.74, s * 0.25), [0.6, 0.52, 0.21], pitched(0.5)), 0.07);
    const knee = at(0.42, 0.38, s * 0.31);
    const hock = at(1.28, 0.2, s * 0.33);
    add(cone(knee, hock, 0.17, 0.125), 0.06);
    add(cone(hock, at(0.78, 0.08, s * 0.35), 0.12, 0.115), 0.05);
    paw(at(0.7, 0.06, s * 0.36), 0.18, 0.07, 0.12, -1);
  }

  // --- tail: off the rump, down behind the haunch, tip curled forward on the block
  // Hugging the back of the thigh, wrapping toward the plaza side.
  const tail: V3[] = [w(1.32, 0.92, 0), w(1.5, 0.7, 0.12), at(1.52, 0.45, 0.3), at(1.38, 0.2, 0.42), at(1.15, 0.08, 0.5), at(0.85, 0.07, 0.53)];
  for (let i = 0; i < tail.length - 1; i++) {
    const r0 = lerp(0.115, 0.075, i / (tail.length - 1));
    const r1 = lerp(0.115, 0.075, (i + 1) / (tail.length - 1));
    add(cone(tail[i]!, tail[i + 1]!, r0, r1), i === 0 ? 0.08 : 0.035);
  }

  /** A paw: pad mass plus four toes toward `dir` (-1 = -x), sunk a touch into the block. */
  function paw(c: V3, rx: number, ry: number, rz: number, dir: number): void {
    add(ellipsoid(c, [rx, ry, rz]), 0.04);
    for (let t = 0; t < 4; t++) {
      const zt = c[2] + (t - 1.5) * rz * 0.52;
      const xt = c[0] + dir * rx * (t === 0 || t === 3 ? 0.62 : 0.78);
      add(sphere([xt, c[1] - ry * 0.15, zt], ry * 0.62), 0.012);
    }
  }

  // The head is baked finer than the body: everything within this sphere.
  const head = { c: P(0.06, -0.03, 0), r: 0.5 };
  return { ops, box: { min: [-2.45, blockTop(2.2) - 0.06, -0.62], max: [2.15, T0 + 1.42, 0.78] }, head };
}

const LION = buildLion();
const HEAD = LION.head;
/**
 * Body and head overlap by twice this at the join: both lie on the same
 * surface and shade from the same field, so the band is invisible, where an
 * exact cut left a hairline crack between the two tessellations.
 */
const HEAD_OVERLAP = 0.015;

/** The lion alone. */
export function lionSdf(x: number, y: number, z: number): number {
  let d = Infinity;
  for (const op of LION.ops) {
    const v = op.f(x, y, z);
    if (op.k === 0) d = Math.min(d, v);
    else if (op.k > 0) d = smin(d, v, op.k);
    else d = smax(d, -v, -op.k);
  }
  return d;
}

/** The lion minus the head sphere (baked at the body's resolution). */
export function lionBodySdf(x: number, y: number, z: number): number {
  return Math.max(lionSdf(x, y, z), HEAD.r - HEAD_OVERLAP - Math.hypot(x - HEAD.c[0], y - HEAD.c[1], z - HEAD.c[2]));
}
/** The head sphere's share of the lion (baked finely: eyes, mouth, nose). */
export function lionHeadSdf(x: number, y: number, z: number): number {
  return Math.max(lionSdf(x, y, z), Math.hypot(x - HEAD.c[0], y - HEAD.c[1], z - HEAD.c[2]) - HEAD.r - HEAD_OVERLAP);
}

// ---------------------------------------------------------------- the block

const TOP_SLOPE = (blockTop(BLOCK.x1) - blockTop(BLOCK.x0)) / (BLOCK.x1 - BLOCK.x0);
const BOT_SLOPE = (baseTop(BLOCK.x1) - baseTop(BLOCK.x0)) / (BLOCK.x1 - BLOCK.x0);

/** The rough-hewn block: chamfered top edges, a bevelled head end, chisel-rough sides. */
export function blockSdf(x: number, y: number, z: number): number {
  const hw = BLOCK.halfDepth;
  // A gently crowned top, higher along the middle.
  const top = blockTop(x) + 0.05 * (1 - Math.min(1, (z / hw) ** 2));
  const dx = Math.max(BLOCK.x0 - x, x - BLOCK.x1);
  const dz = Math.abs(z) - hw;
  const dTop = (y - top) / Math.sqrt(1 + TOP_SLOPE * TOP_SLOPE);
  const dBot = (baseTop(x) - 0.03 - y) / Math.sqrt(1 + BOT_SLOPE * BOT_SLOPE);
  const dy = Math.max(dTop, dBot);
  const ox = Math.max(dx, 0), oy = Math.max(dy, 0), oz = Math.max(dz, 0);
  let d = Math.hypot(ox, oy, oz) + Math.min(Math.max(dx, dy, dz), 0);
  // Long top edges chamfered; the head end bevelled steeply (photos).
  d = smax(d, (Math.abs(z) - hw + 0.13 + (y - top)) / Math.SQRT2, 0.05);
  d = smax(d, (BLOCK.x0 - x + 0.24 + (y - top)) / Math.SQRT2, 0.06);
  d = smax(d, (x - BLOCK.x1 + 0.1 + (y - top)) / Math.SQRT2, 0.04);
  // Chisel: coarse pitting on the sides, a softer undulation on top.
  const nearTop = Math.min(1, Math.max(0, (y - top + 0.14) / 0.12));
  const amp = lerp(1, 0.3, nearTop);
  const rough = (noise3(x * 7.3, y * 7.3, z * 7.3) - 0.5) * 0.045 + (noise3(x * 19, y * 19, z * 19) - 0.5) * 0.016;
  return d + rough * amp;
}

/** Everything nearby, for ambient occlusion: lion, block, wall and ground. */
function sceneSdf(x: number, y: number, z: number): number {
  const wallDx = Math.max(BASE.x0 - x, x - BASE.x1);
  const wallDz = Math.abs(z) - BASE.halfDepth;
  const wallDy = y - baseTop(x);
  const wall = Math.hypot(Math.max(wallDx, 0), Math.max(wallDy, 0), Math.max(wallDz, 0)) + Math.min(Math.max(wallDx, wallDy, wallDz), 0);
  return Math.min(lionSdf(x, y, z), blockSdf(x, y, z), wall, y);
}

export const SCULPT_BOXES = {
  lion: LION.box,
  head: {
    min: [HEAD.c[0] - HEAD.r - 0.04, HEAD.c[1] - HEAD.r - 0.04, HEAD.c[2] - HEAD.r - 0.04] as V3,
    max: [HEAD.c[0] + HEAD.r + 0.04, HEAD.c[1] + HEAD.r + 0.04, HEAD.c[2] + HEAD.r + 0.04] as V3,
  },
  block: {
    min: [BLOCK.x0 - 0.06, baseTop(BLOCK.x1) - 0.08, -BLOCK.halfDepth - 0.06] as V3,
    max: [BLOCK.x1 + 0.06, blockTop(BLOCK.x0) + 0.1, BLOCK.halfDepth + 0.06] as V3,
  },
};

// ---------------------------------------------------------------- meshing

export interface SculptMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** Ambient occlusion per vertex, 0 (dark) to 1 (open). */
  ao: Float32Array;
  indices: Uint32Array;
}

function gradient(f: Sdf, x: number, y: number, z: number, out: number[]): void {
  const e = 0.0015;
  out[0] = f(x + e, y, z) - f(x - e, y, z);
  out[1] = f(x, y + e, z) - f(x, y - e, z);
  out[2] = f(x, y, z + e) - f(x, y, z - e);
  const l = Math.hypot(out[0]!, out[1]!, out[2]!) || 1;
  out[0]! /= l;
  out[1]! /= l;
  out[2]! /= l;
}

/**
 * Surface nets over a regular grid: one vertex per cell the surface crosses
 * (projected onto the surface along the gradient), one quad per crossed edge.
 * Normals come from `shade` (default `f`): a mesh cut out of a larger field
 * shades from the whole field, so neighbouring pieces meet without a seam.
 */
export function meshSdf(f: Sdf, box: { min: V3; max: V3 }, cell: number, shade: Sdf = f): SculptMesh {
  const nx = Math.ceil((box.max[0] - box.min[0]) / cell) + 1;
  const ny = Math.ceil((box.max[1] - box.min[1]) / cell) + 1;
  const nz = Math.ceil((box.max[2] - box.min[2]) / cell) + 1;
  const field = new Float32Array(nx * ny * nz);
  const id = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) field[id(i, j, k)] = f(box.min[0] + i * cell, box.min[1] + j * cell, box.min[2] + k * cell);

  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cid = (i: number, j: number, k: number) => (k * (ny - 1) + j) * (nx - 1) + i;
  const pos: number[] = [];
  const nrm: number[] = [];
  const g = [0, 0, 0];
  const corner = new Float32Array(8);
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          const v = field[id(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]!;
          corner[c] = v;
          if (v < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a]!, vb = corner[b]!;
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += (a & 1) + ((b & 1) - (a & 1)) * t;
          sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          sz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
          n++;
        }
        let x = box.min[0] + (i + sx / n) * cell;
        let y = box.min[1] + (j + sy / n) * cell;
        let z = box.min[2] + (k + sz / n) * cell;
        for (let it = 0; it < 2; it++) {
          const d = f(x, y, z);
          gradient(f, x, y, z, g);
          const step = Math.max(-cell, Math.min(cell, d));
          x -= g[0]! * step;
          y -= g[1]! * step;
          z -= g[2]! * step;
        }
        gradient(shade, x, y, z, g);
        cellVert[cid(i, j, k)] = pos.length / 3;
        pos.push(x, y, z);
        nrm.push(g[0]!, g[1]!, g[2]!);
      }

  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const v0 = field[id(i, j, k)]! < 0;
        if (i < nx - 1 && v0 !== field[id(i + 1, j, k)]! < 0)
          quad(cellVert[cid(i, j - 1, k - 1)]!, cellVert[cid(i, j, k - 1)]!, cellVert[cid(i, j, k)]!, cellVert[cid(i, j - 1, k)]!, !v0);
        if (j < ny - 1 && v0 !== field[id(i, j + 1, k)]! < 0)
          quad(cellVert[cid(i - 1, j, k - 1)]!, cellVert[cid(i - 1, j, k)]!, cellVert[cid(i, j, k)]!, cellVert[cid(i, j, k - 1)]!, !v0);
        if (k < nz - 1 && v0 !== field[id(i, j, k + 1)]! < 0)
          quad(cellVert[cid(i - 1, j - 1, k)]!, cellVert[cid(i, j - 1, k)]!, cellVert[cid(i, j, k)]!, cellVert[cid(i - 1, j, k)]!, !v0);
      }

  // Wind every triangle outward (along the field's gradient).
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3;
    const e1x = pos[b]! - pos[a]!, e1y = pos[b + 1]! - pos[a + 1]!, e1z = pos[b + 2]! - pos[a + 2]!;
    const e2x = pos[c]! - pos[a]!, e2y = pos[c + 1]! - pos[a + 1]!, e2z = pos[c + 2]! - pos[a + 2]!;
    const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
    const gx = nrm[a]! + nrm[b]! + nrm[c]!, gy = nrm[a + 1]! + nrm[b + 1]! + nrm[c + 1]!, gz = nrm[a + 2]! + nrm[b + 2]! + nrm[c + 2]!;
    if (fx * gx + fy * gy + fz * gz < 0) {
      const tmp = idx[t + 1]!;
      idx[t + 1] = idx[t + 2]!;
      idx[t + 2] = tmp;
    }
  }

  // Ambient occlusion from the whole shrine's field.
  const vcount = pos.length / 3;
  const ao = new Float32Array(vcount);
  const H = [0.006, 0.015, 0.04, 0.09, 0.17, 0.3];
  for (let v = 0; v < vcount; v++) {
    const x = pos[v * 3]!, y = pos[v * 3 + 1]!, z = pos[v * 3 + 2]!;
    const gx = nrm[v * 3]!, gy = nrm[v * 3 + 1]!, gz = nrm[v * 3 + 2]!;
    let occ = 0;
    let sca = 1;
    for (const h of H) {
      const d = sceneSdf(x + gx * h, y + gy * h, z + gz * h);
      occ += Math.max(0, h - d) / h * sca;
      sca *= 0.75;
    }
    ao[v] = Math.max(0, Math.min(1, 1 - occ * 0.42));
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), ao, indices: new Uint32Array(idx) };
}

// ---------------------------------------------------------------- file format

/**
 * shrine-lion.bin, little endian:
 *   u32 magic 'SHL1', u32 mesh count; per mesh:
 *   u32 vertexCount, u32 indexCount, f32 min[3], f32 max[3],
 *   u16 position[3 * V] (quantized over min..max), i8 normal[3 * V], u8 ao[V],
 *   pad to 4, u32 index[I] when V > 65535 else u16 index[I], pad to 4.
 */
const MAGIC = 0x314c4853; // 'SHL1'

export function encodeSculpt(meshes: SculptMesh[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const head = new DataView(new ArrayBuffer(8));
  head.setUint32(0, MAGIC, true);
  head.setUint32(4, meshes.length, true);
  parts.push(new Uint8Array(head.buffer));
  for (const m of meshes) {
    const V = m.positions.length / 3;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < V; i++)
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, m.positions[i * 3 + a]!);
        max[a] = Math.max(max[a]!, m.positions[i * 3 + a]!);
      }
    const hdr = new DataView(new ArrayBuffer(32));
    hdr.setUint32(0, V, true);
    hdr.setUint32(4, m.indices.length, true);
    for (let a = 0; a < 3; a++) {
      hdr.setFloat32(8 + a * 4, min[a]!, true);
      hdr.setFloat32(20 + a * 4, max[a]!, true);
    }
    parts.push(new Uint8Array(hdr.buffer));
    const q = new Uint16Array(V * 3);
    for (let i = 0; i < V * 3; i++) {
      const a = i % 3;
      q[i] = Math.round(((m.positions[i]! - min[a]!) / (max[a]! - min[a]! || 1)) * 65535);
    }
    parts.push(new Uint8Array(q.buffer));
    const n = new Int8Array(V * 3);
    for (let i = 0; i < V * 3; i++) n[i] = Math.round(Math.max(-1, Math.min(1, m.normals[i]!)) * 127);
    parts.push(new Uint8Array(n.buffer));
    const ao = new Uint8Array(V);
    for (let i = 0; i < V; i++) ao[i] = Math.round(m.ao[i]! * 255);
    parts.push(ao);
    const used = V * 6 + V * 3 + V;
    parts.push(new Uint8Array((4 - (used % 4)) % 4));
    const ind = V > 65535 ? new Uint32Array(m.indices) : new Uint16Array(m.indices);
    parts.push(new Uint8Array(ind.buffer));
    parts.push(new Uint8Array((4 - (ind.byteLength % 4)) % 4));
  }
  const total = parts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

export interface DecodedSculptMesh {
  positions: Float32Array;
  normals: Float32Array;
  ao: Float32Array;
  indices: Uint16Array | Uint32Array;
}

export function decodeSculpt(buffer: ArrayBuffer): DecodedSculptMesh[] {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('shrine-lion.bin: bad magic');
  const count = view.getUint32(4, true);
  let o = 8;
  const out: DecodedSculptMesh[] = [];
  for (let m = 0; m < count; m++) {
    const V = view.getUint32(o, true);
    const I = view.getUint32(o + 4, true);
    const min = [0, 1, 2].map((a) => view.getFloat32(o + 8 + a * 4, true));
    const max = [0, 1, 2].map((a) => view.getFloat32(o + 20 + a * 4, true));
    o += 32;
    const q = new Uint16Array(buffer.slice(o, o + V * 6));
    o += V * 6;
    const n = new Int8Array(buffer, o, V * 3);
    o += V * 3;
    const a8 = new Uint8Array(buffer, o, V);
    o += V;
    o += (4 - ((V * 10) % 4)) % 4;
    const positions = new Float32Array(V * 3);
    const normals = new Float32Array(V * 3);
    const ao = new Float32Array(V);
    for (let i = 0; i < V * 3; i++) {
      const a = i % 3;
      positions[i] = min[a]! + (q[i]! / 65535) * (max[a]! - min[a]!);
      normals[i] = n[i]! / 127;
    }
    for (let i = 0; i < V; i++) ao[i] = a8[i]! / 255;
    const bytes = V > 65535 ? I * 4 : I * 2;
    const indices = V > 65535 ? new Uint32Array(buffer.slice(o, o + bytes)) : new Uint16Array(buffer.slice(o, o + bytes));
    o += bytes + ((4 - (bytes % 4)) % 4);
    out.push({ positions, normals, ao, indices });
  }
  return out;
}
