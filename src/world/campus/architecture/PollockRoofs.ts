import * as THREE from 'three';

/**
 * Two pitched roofs whose eaves run diagonally to the world axes. McAllister
 * also has a projecting central bay, so the generic box roof cannot fit it.
 * Local +Z points towards the entrance. Measurements follow the main wall
 * runs in world.json; the dormers and trim are photo-based approximations.
 * All parts enter the existing vertex-coloured entrance batch.
 */
export function pollockRoof(
  id: 'mcallister' | 'old_botany',
  eaveY: number,
  rise: number,
  joinery: THREE.Material,
): THREE.Mesh {
  const botany = id === 'old_botany';
  const slate = 0x404653;
  const stone = 0xd9bf91;
  const dark = 0x233242;
  const tile = 0x934831;
  const pos: number[] = [];
  const colors: number[] = [];
  const rm: number[] = [];
  const color = new THREE.Color();
  type Point = [number, number, number];
  function face(tint: number, a: Point, b: Point, c: Point, d?: Point) {
    color.setHex(tint);
    for (const p of d ? [a, b, c, a, c, d] : [a, b, c]) {
      pos.push(...p);
      colors.push(color.r, color.g, color.b);
      rm.push(tint === dark ? 0.14 : 0.83, tint === dark ? 0.28 : 0.02);
    }
  }
  function hip(w: number, back: number, front: number, inset: number, h: number) {
    const a: Point = [-w, 0, front], b: Point = [w, 0, front];
    const c: Point = [w, 0, back], d: Point = [-w, 0, back];
    const u = w - inset;
    const e: Point = [-u, h, front - inset], f: Point = [u, h, front - inset];
    const g: Point = [u, h, back + inset], k: Point = [-u, h, back + inset];
    face(slate, a, b, f, e);
    face(slate, b, c, g, f);
    face(slate, c, d, k, g);
    face(slate, d, a, e, k);
    face(slate, e, f, g, k);
  }
  function dormer(x: number, z: number, w: number, h: number, side: number) {
    const at = (u: number, y: number, depth = 0): Point => [x + side * u, y, side * (z + depth)];
    const panel = (tint: number, l: number, b: number, r: number, t: number, d: number) =>
      face(tint, at(l, b, d), at(r, b, d), at(r, t, d), at(l, t, d));
    const spring = botany ? 0.32 : h * 0.76;
    const run = botany ? 1.85 : 4.9;
    const trim = botany ? tile : stone;
    // A curved hood over the eye, or a shallow pediment over a sash.
    const segments = botany || w > 2 ? 10 : 2;
    for (let i = 0; i < segments; i++) {
      const arc = (j: number, depth: number, lift: number) => {
        const t = j / segments;
        return at(w * (2 * t - 1), spring + (h - spring) * Math.sin(t * Math.PI) + lift, depth);
      };
      const a = arc(i, 0, 0), b = arc(i + 1, 0, 0);
      face(trim, at(0, spring), b, a);
      face(slate, a, b, arc(i + 1, -run, 0.08), arc(i, -run, 0.08));
      face(trim, arc(i, 0.04, -0.1), arc(i + 1, 0.04, -0.1), arc(i + 1, 0.04, 0.02), arc(i, 0.04, 0.02));
    }
    face(trim, at(-w, 0), at(-w, spring), at(-w, spring, -run), at(-w, 0, -run));
    face(trim, at(w, 0), at(w, 0, -run), at(w, spring, -run), at(w, spring));
    panel(trim, -w, 0, w, spring, 0);
    const top = botany ? h * 0.68 : spring * 0.88;
    const panes = w > 2 ? 2 : 1;
    for (let j = 0; j < panes; j++) {
      const center = panes === 2 ? (j - 0.5) * w * 0.8 : 0;
      const half = 0.63 * w / panes;
      panel(dark, center - half, 0.2, center + half, top, 0.03);
      panel(trim, center - 0.035, 0.2, center + 0.035, top, 0.045);
      panel(trim, center - half, top * 0.56, center + half, top * 0.56 + 0.06, 0.045);
    }
  }
  if (botany) {
    hip(8.62, -5.46, 5.46, 5.25, rise);
    for (const side of [-1, 1]) {
      for (const x of [-3.6, 3.6]) dormer(x, 5.06, 1.45, 1.04, side);
      const z = 0.16 * side;
      face(tile, [-3.4 * side, rise, z], [3.4 * side, rise, z],
        [3.4 * side, rise + 0.23, z], [-3.4 * side, rise + 0.23, z]);
    }
  } else {
    hip(22.36, -17.1, 17.1, 7.8, rise);
    // Clip the two front corners to the chamfered projecting bay. A
    // rectangular eave here would hang in mid-air beyond the diagonal walls.
    const eaves: Point[] = [
      [-6.13, 0, 16.8], [-6.13, 0, 22.48], [-2.93, 0, 25.7],
      [2.72, 0, 25.7], [5.8, 0, 22.6], [5.8, 0, 16.8],
    ];
    for (let i = 0; i < eaves.length; i++) {
      face(slate, eaves[i]!, eaves[(i + 1) % eaves.length]!, [0, rise, 20]);
    }
    for (const side of [-1, 1]) {
      for (const x of [-16, -10.8, 10.8, 16]) dormer(x, 16.6, 1.47, 2.16, side);
    }
    dormer(-0.14, 25.68, 2.12, rise, 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aRM', new THREE.Float32BufferAttribute(rm, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, joinery);
  mesh.position.set(botany ? -118.8 : 53.64, eaveY, botany ? -52.46 : -120.08);
  mesh.rotation.y = botany ? Math.atan2(0.68, 0.733) : Math.atan2(-0.733, 0.68);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
