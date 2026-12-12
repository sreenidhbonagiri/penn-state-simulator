import * as THREE from 'three';

/**
 * Blade grass around the player: tufts of tapered blades on every lawn within
 * ~26 m, swaying in the wind and fading out toward the edge of the patch so
 * it never pops. The patch is a ring buffer of 4 m cells; cells that scroll
 * into range are refilled from a deterministic hash, skipping pavement and
 * buildings, so the same spot always grows the same grass.
 */

export const GRASS_CELL = 4;
export const GRASS_CELLS_ACROSS = 14;
export const GRASS_TUFTS_PER_CELL = 72;
// Moving the field translates the same nearest-first refill order.
const CELL_OFFSETS: [number, number][] = [];
const half = GRASS_CELLS_ACROSS / 2;
for (let z = -half; z < half; z++) {
  for (let x = -half; x < half; x++) CELL_OFFSETS.push([x, z]);
}
CELL_OFFSETS.sort(([x, z], [u, v]) => x * x + z * z - (u * u + v * v));

const BLADES_PER_TUFT = 7;
const FADE_RADIUS = ((GRASS_CELLS_ACROSS - 2) * GRASS_CELL) / 2;

export interface GrassFieldOptions {
  /** Terrain height (the lawn surface). */
  groundAt: (x: number, z: number) => number;
  /** True where no grass may grow (pavement, buildings, water). */
  blocked: (x: number, z: number) => boolean;
  /** Lawn colour, linear-agnostic hex (sRGB). */
  color: number;
}

function mix32(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return h ^ (h >>> 16);
}

function hash2(x: number, z: number, s: number): number {
  const h = mix32(mix32(mix32(x | 0) + (z | 0)) + (s | 0));
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise on a `cell`-metre lattice, in [0, 1). */
function valueNoise(x: number, z: number, cell: number, seed: number): number {
  const gx = x / cell;
  const gz = z / cell;
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const fx = gx - x0;
  const fz = gz - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Probability that a tuft grows here: dense clumps, sparse gaps. */
export function clumpDensity(x: number, z: number): number {
  const n = valueNoise(x, z, 3.5, 71) * 0.65 + valueNoise(x, z, 11, 73) * 0.35;
  const t = Math.min(1, Math.max(0, (n - 0.3) / 0.4));
  return 0.15 + 0.85 * t * t * (3 - 2 * t);
}

/** One tuft: a few tapered, slightly curved blades fanned around the origin. */
export function createTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const heights: number[] = [];
  const indices: number[] = [];
  for (let b = 0; b < BLADES_PER_TUFT; b++) {
    const yaw = (b / BLADES_PER_TUFT) * Math.PI * 2 + hash2(b, 7, 3) * 0.9;
    const lean = 0.12 + hash2(b, 3, 9) * 0.22;
    const h = 0.7 + hash2(b, 5, 1) * 0.3;
    const w = 0.013 + hash2(b, 11, 2) * 0.008;
    const ox = Math.cos(yaw) * 0.05;
    const oz = Math.sin(yaw) * 0.05;
    const dx = Math.cos(yaw);
    const dz = Math.sin(yaw);
    // Blade faces sideways to its lean direction.
    const sx = -dz;
    const sz = dx;
    const base = positions.length / 3;
    const rows: Array<[number, number]> = [
      [0, 1],
      [0.5, 0.62],
      [1, 0],
    ];
    for (const [t, widthScale] of rows) {
      const y = t * h;
      const bend = lean * t * t * h;
      const cx = ox + dx * bend;
      const cz = oz + dz * bend;
      const hw = w * widthScale;
      if (widthScale > 0) {
        positions.push(cx - sx * hw, y, cz - sz * hw, cx + sx * hw, y, cz + sz * hw);
        heights.push(t, t);
      } else {
        positions.push(cx, y, cz);
        heights.push(t);
      }
    }
    indices.push(base, base + 1, base + 3, base, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('bladeT', new THREE.Float32BufferAttribute(heights, 1));
  // Lit like the lawn beneath it so the blades melt into the ground colour.
  const normals = new Float32Array(positions.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

export class GrassField {
  readonly mesh: THREE.InstancedMesh;
  private readonly slotCell: Array<string | null>;
  private readonly uniforms = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector2() },
    uFade: { value: FADE_RADIUS },
  };
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(private readonly options: GrassFieldOptions) {
    const slots = GRASS_CELLS_ACROSS * GRASS_CELLS_ACROSS;
    this.slotCell = new Array<string | null>(slots).fill(null);
    const material = new THREE.MeshStandardMaterial({
      color: options.color,
      roughness: 0.92,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const u = this.uniforms;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float bladeT;
uniform float uTime;
uniform vec2 uCenter;
uniform float uFade;
varying float vBladeT;
varying float vTuftTint;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vBladeT = bladeT;
vec3 tuftPos = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vTuftTint = fract(sin(dot(tuftPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
float fade = 1.0 - smoothstep(uFade * 0.72, uFade, distance(tuftPos.xz, uCenter));
transformed *= fade;
// Wind: slow rolling gusts plus a quick flutter, strongest at the tips.
float gust = sin(uTime * 1.3 + tuftPos.x * 0.21 + tuftPos.z * 0.17) * 0.5 + 0.5;
float flutter = sin(uTime * 4.1 + tuftPos.x * 1.7 - tuftPos.z * 1.3);
float bendAmt = bladeT * bladeT * (0.06 + 0.1 * gust) + bladeT * 0.015 * flutter;
transformed.x += bendAmt;
transformed.z += bendAmt * 0.45;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying float vBladeT;
varying float vTuftTint;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
// Light both faces of a blade like the lawn under it: DoubleSide flips the
// normal on back faces, which turned half of every tuft into a black stroke.
normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
// Roots match the lawn beneath so tufts read as texture, not dark specks;
// tips a touch lighter and warmer; small per-tuft value jitter.
vec3 tip = diffuseColor.rgb * vec3(1.16, 1.14, 0.95);
diffuseColor.rgb = mix(diffuseColor.rgb * 0.84, tip, smoothstep(0.0, 1.0, vBladeT));
diffuseColor.rgb *= 0.86 + vTuftTint * 0.26;`,
        );
    };
    material.customProgramCacheKey = () => 'grass-field';

    this.mesh = new THREE.InstancedMesh(createTuftGeometry(), material, slots * GRASS_TUFTS_PER_CELL);
    this.mesh.name = 'GrassField';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    for (let i = 0; i < this.mesh.count; i++) this.mesh.setMatrixAt(i, this.zero);
  }

  /** Follow the player; refills at most `budget` cells per call. Returns cells refilled. */
  update(x: number, z: number, timeSeconds: number, budget = 24): number {
    this.uniforms.uTime.value = timeSeconds;
    this.uniforms.uCenter.value.set(x, z);
    const ccx = Math.floor(x / GRASS_CELL);
    const ccz = Math.floor(z / GRASS_CELL);
    let refilled = 0;
    for (const [dx, dz] of CELL_OFFSETS) {
      if (refilled >= budget) break;
      const cx = ccx + dx;
      const cz = ccz + dz;
      const n = GRASS_CELLS_ACROSS;
      const slot = (((cz % n) + n) % n) * n + (((cx % n) + n) % n);
      const key = `${cx},${cz}`;
      if (this.slotCell[slot] === key) continue;
      this.fillCell(slot, cx, cz);
      this.slotCell[slot] = key;
      refilled += 1;
    }
    if (refilled > 0) this.mesh.instanceMatrix.needsUpdate = true;
    return refilled;
  }

  private fillCell(slot: number, cx: number, cz: number): void {
    const { groundAt, blocked } = this.options;
    const start = slot * GRASS_TUFTS_PER_CELL;
    for (let i = 0; i < GRASS_TUFTS_PER_CELL; i++) {
      const x = (cx + hash2(cx, cz, i * 2 + 1)) * GRASS_CELL;
      const z = (cz + hash2(cx, cz, i * 2 + 2)) * GRASS_CELL;
      // Clumps with lawn showing between them, not an even carpet of tufts.
      if (hash2(cx, cz, i + 4000) > clumpDensity(x, z) || blocked(x, z)) {
        this.mesh.setMatrixAt(start + i, this.zero);
        continue;
      }
      const r = hash2(cx, cz, i + 1000);
      const height = 0.14 + r * r * 0.2;
      this.p.set(x, groundAt(x, z) - 0.01, z);
      this.q.setFromAxisAngle(this.up, hash2(cx, cz, i + 2000) * Math.PI * 2);
      const spread = 0.8 + hash2(cx, cz, i + 3000) * 0.7;
      this.s.set(spread, height, spread);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(start + i, this.m);
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
