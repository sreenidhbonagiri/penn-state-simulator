import * as THREE from 'three';
import { LIGHTING } from './lightingUniforms';

/**
 * Shared, original procedural surface detail for ground materials.
 *
 * Every texture here is generated in code (no downloaded art), tiles
 * seamlessly, and is sampled in WORLD space (x/z) inside the shader, so
 * terrain chunks, OSM land-cover overlays and pavement meshes that use the
 * same surface type line up with no seams and need no UVs. Detail is mixed at
 * three scales (fine grain, mid clumps, macro patches tens of metres wide) and
 * fades with distance so far ground stays calm and cheap.
 */

export type SurfaceKind =
  | 'lawn'
  | 'garden'
  | 'wood'
  | 'pitch'
  | 'concrete'
  | 'asphalt'
  | 'pavers'
  | 'gravel';

/** Deterministic hash → [0, 1). */
export function hash(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Tileable value noise on a `period`-cell lattice, sampled at (x, y) in cells. */
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (v: number) => ((v % period) + period) % period;
  const a = hash(w(x0), w(y0), seed);
  const b = hash(w(x0 + 1), w(y0), seed);
  const c = hash(w(x0), w(y0 + 1), seed);
  const d = hash(w(x0 + 1), w(y0 + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Tileable fractal noise in [0, 1] over a texture of `size` px. */
export function fbm(px: number, py: number, size: number, baseCells: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise((px / size) * cells, (py / size) * cells, cells, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    cells *= 2;
  }
  return sum / norm;
}

export function dataTexture(size: number, fill: (x: number, y: number) => [number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fill(x, y);
      const i = (y * size + x) * 4;
      data[i] = Math.round(Math.min(1, Math.max(0, r)) * 255);
      data[i + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
      data[i + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  // Data, not colour: keep linear.
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Fine detail (one tile ≈ 2–4 m in world). Channels:
 *  R = albedo grain (0.5 neutral), G = secondary grain, B = roughness grain.
 */
function makeDetail(kind: SurfaceKind, size = 256): THREE.DataTexture {
  switch (kind) {
    case 'lawn':
    case 'pitch':
      return dataTexture(size, (x, y) => {
        // Grass: anisotropic blade streaks + clumps.
        const blades = fbm(x * 0.35, y * 1.6, size, 24, 3, 11);
        const clumps = fbm(x, y, size, 6, 3, 23);
        const speck = hash(x, y, 5);
        return [0.5 + (blades - 0.5) * 0.9 + (clumps - 0.5) * 0.6, speck, clumps];
      });
    case 'wood':
    case 'garden':
      return dataTexture(size, (x, y) => {
        const litter = fbm(x, y, size, 12, 4, 31);
        // Short overlapping chips at two angles.
        const chips = hash(((x + y) & 255) >> 3, ((y - x) & 255) >> 1, 7)
          + hash(((x - y) & 255) >> 3, ((y + x) & 255) >> 1, 17);
        return [0.5 + (litter - 0.5) * 1.2 + (chips - 1) * 0.42, hash(x, y, 7), litter];
      });
    case 'concrete':
      return dataTexture(size, (x, y) => {
        const mottle = fbm(x, y, size, 4, 4, 41);
        const aggregate = hash(x, y, 9);
        const fine = fbm(x, y, size, 32, 2, 43);
        return [0.5 + (mottle - 0.5) * 0.55 + (fine - 0.5) * 0.25, aggregate, fine];
      });
    case 'pavers':
      return dataTexture(size, (x, y) => {
        // Running-bond brick pavers: 8 columns x 16 rows per tile (real
        // 0.2 m x 0.1 m bricks at a 1.6 m tile), sand joints, per-brick tone.
        const rowH = size / 16;
        const colW = size / 8;
        const row = Math.floor(y / rowH);
        const xo = x + (row % 2 ? colW / 2 : 0);
        const col = Math.floor(xo / colW) % 8;
        const jx = Math.min(xo % colW, colW - (xo % colW));
        const jy = Math.min(y % rowH, rowH - (y % rowH));
        const joint = Math.min(1, Math.min(jx, jy) / 2.2);
        const tone = hash(col, row, 81);
        const wear = fbm(x, y, size, 16, 2, 83);
        return [
          (0.5 + (tone - 0.5) * 0.45 + (wear - 0.5) * 0.22) * (0.62 + 0.38 * joint),
          hash(x, y, 85),
          1 - joint * 0.6,
        ];
      });
    case 'gravel':
      return dataTexture(size, (x, y) => {
        const stones = fbm(x, y, size, 64, 2, 91);
        const patch = fbm(x, y, size, 5, 3, 93);
        return [0.5 + (stones - 0.5) * 1.1 + (patch - 0.5) * 0.4, hash(x, y, 95), stones];
      });
    case 'asphalt':
    default:
      return dataTexture(size, (x, y) => {
        const patch = fbm(x, y, size, 3, 4, 51);
        const stone = hash(x, y, 13);
        const fine = fbm(x, y, size, 48, 2, 53);
        return [0.5 + (patch - 0.5) * 0.45 + (fine - 0.5) * 0.2, stone, fine];
      });
  }
}

/** Macro variation (one tile ≈ 60–180 m): R/G/B independent soft patches. */
export function makeMacro(size = 128): THREE.DataTexture {
  return dataTexture(size, (x, y) => [
    fbm(x, y, size, 3, 4, 61),
    fbm(x, y, size, 5, 3, 67),
    fbm(x, y, size, 2, 3, 71),
  ]);
}

interface DetailParams {
  /** World metres per fine-detail tile. */
  tile: number;
  /** Albedo contrast of fine grain (0 = none). */
  grain: number;
  /** Bright speck amount (aggregate / clover / stones). */
  speck: number;
  /** World metres per macro tile. */
  macroTile: number;
  /** Macro patch strength toward `macroTint`. */
  macro: number;
  /** Multiplier colour patches blend toward (linear-ish, around 1). */
  macroTint: [number, number, number];
  /** Roughness variation (+/-). */
  roughVar: number;
  /** Mowing stripe width in metres (0 = none). */
  stripe: number;
  /** Control-joint spacing along a path in metres (0 = none). */
  joint: number;
}

const PARAMS: Record<SurfaceKind, DetailParams> = {
  lawn: { tile: 2.6, grain: 0.31, speck: 0.03, macroTile: 120, macro: 0.5, macroTint: [1.07, 1.05, 0.84], roughVar: 0.04, stripe: 0, joint: 0 },
  garden: { tile: 1.6, grain: 0.45, speck: 0.12, macroTile: 30, macro: 0.4, macroTint: [1.1, 1.0, 0.9], roughVar: 0.05, stripe: 0, joint: 0 },
  wood: { tile: 3.5, grain: 0.35, speck: 0.08, macroTile: 90, macro: 0.5, macroTint: [1.2, 1.0, 0.8], roughVar: 0.05, stripe: 0, joint: 0 },
  pitch: { tile: 2.0, grain: 0.12, speck: 0.02, macroTile: 180, macro: 0.25, macroTint: [1.06, 1.04, 0.9], roughVar: 0.03, stripe: 6, joint: 0 },
  concrete: { tile: 1.6, grain: 0.2, speck: 0.06, macroTile: 40, macro: 0.32, macroTint: [0.9, 0.9, 0.9], roughVar: 0.06, stripe: 0, joint: 1.5 },
  pavers: { tile: 1.6, grain: 0.62, speck: 0.03, macroTile: 50, macro: 0.3, macroTint: [1.03, 0.99, 0.96], roughVar: 0.08, stripe: 0, joint: 0 },
  gravel: { tile: 2.0, grain: 0.3, speck: 0.1, macroTile: 40, macro: 0.4, macroTint: [1.1, 1.02, 0.9], roughVar: 0.06, stripe: 0, joint: 0 },
  asphalt: { tile: 1.8, grain: 0.22, speck: 0.08, macroTile: 45, macro: 0.38, macroTint: [1.12, 1.1, 1.08], roughVar: 0.05, stripe: 0, joint: 0 },
};

let macroTexture: THREE.DataTexture | null = null;
/** Per-material uniforms (not in userData, which Material.clone JSON-copies). */
export const detailUniforms = new WeakMap<THREE.Material, Record<string, { value: unknown }>>();
const detailTextures = new Map<SurfaceKind, THREE.DataTexture>();

function getDetail(kind: SurfaceKind): THREE.DataTexture {
  let tex = detailTextures.get(kind);
  if (!tex) {
    tex = makeDetail(kind);
    detailTextures.set(kind, tex);
  }
  return tex;
}

export function getMacro(): THREE.DataTexture {
  if (!macroTexture) macroTexture = makeMacro();
  return macroTexture;
}

/** Bytes of GPU texture data the shared detail set uploads (for budgets). */
export function surfaceDetailTextureBytes(): number {
  let bytes = 0;
  for (const tex of [...detailTextures.values(), ...(macroTexture ? [macroTexture] : [])]) {
    const img = tex.image as { width: number; height: number };
    bytes += img.width * img.height * 4 * (4 / 3); // + mip chain
  }
  return Math.round(bytes);
}

/**
 * Add world-space surface detail to a standard material. Safe to call once per
 * material; materials of the same kind share textures and shader programs.
 */
export function applySurfaceDetail(material: THREE.MeshStandardMaterial, kind: SurfaceKind): void {
  const p = PARAMS[kind];
  const uniforms = {
    uFootContact: LIGHTING.uFootContact,
    uNight: LIGHTING.uNight,
    uSdDetail: { value: getDetail(kind) },
    uSdMacro: { value: getMacro() },
    uSdTile: { value: 1 / p.tile },
    uSdMacroTile: { value: 1 / p.macroTile },
    uSdGrain: { value: p.grain },
    uSdSpeck: { value: p.speck },
    uSdMacroAmt: { value: p.macro },
    uSdMacroTint: { value: new THREE.Vector3(...p.macroTint) },
    uSdRoughVar: { value: p.roughVar },
    uSdStripe: { value: p.stripe > 0 ? Math.PI / p.stripe : 0 },
    uSdJoint: { value: p.joint },
  };
  // userData is JSON-cloned by Material.clone(): keep only plain strings there.
  material.userData.surfaceKind = kind;
  detailUniforms.set(material, uniforms);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const joints = PARAMS[kind].joint > 0;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vSdWorld;${joints ? '\nattribute vec2 aSdDir;\nvarying vec2 vSdDir;' : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>\nvSdWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;${joints ? '\nvSdDir = aSdDir;' : ''}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vSdWorld;
uniform vec4 uFootContact;
uniform float uNight;
uniform sampler2D uSdDetail;
uniform sampler2D uSdMacro;
uniform float uSdTile, uSdMacroTile, uSdGrain, uSdSpeck, uSdMacroAmt, uSdRoughVar, uSdStripe;
uniform vec3 uSdMacroTint;
${joints ? 'varying vec2 vSdDir;\nuniform float uSdJoint;' : ''}
float sdFade;
vec3 sdDetail;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec2 wp = vSdWorld.xz;
  float dist = length(vSdWorld - cameraPosition);
  sdFade = 1.0 - smoothstep(45.0, 220.0, dist);
  #ifdef PAVING_UV
    vec2 detailPos = vUv;
  #else
    vec2 detailPos = wp;
  #endif
  vec3 d1 = texture2D(uSdDetail, detailPos * uSdTile).rgb;
  vec3 d2 = texture2D(uSdDetail, mat2(0.8, -0.6, 0.6, 0.8) * detailPos * uSdTile * 0.37 + 0.31).rgb;
  sdDetail = mix(d1, d2, 0.35);
  float grain = (sdDetail.r - 0.5) * 2.0 * uSdGrain * sdFade;
  float speck = smoothstep(0.93, 1.0, d1.g) * uSdSpeck * sdFade;
  vec3 macro = texture2D(uSdMacro, wp * uSdMacroTile).rgb;
  vec3 macro2 = texture2D(uSdMacro, wp * uSdMacroTile * 0.29 + 0.5).rgb;
  float patchA = smoothstep(0.38, 0.72, macro.r);
  float patchB = smoothstep(0.42, 0.7, macro2.g);
  vec3 tint = mix(vec3(1.0), uSdMacroTint, patchA * uSdMacroAmt);
  tint *= mix(1.0, 0.88, patchB * uSdMacroAmt);
  diffuseColor.rgb *= tint * (1.0 + grain) ;
  diffuseColor.rgb += speck;
  // A soft core at the shoes survives canopy shade and low shadow resolution.
  // Height attenuation keeps it off the road below a bridge and softens jumps.
  vec3 delta = vSdWorld - uFootContact.xyz;
  if (uFootContact.w > 0.0 && abs(delta.y) < 1.6) {
    float r = length(delta.xz) / (uFootContact.w + 0.28 * abs(delta.y));
    float core = 1.0 - smoothstep(0.0, 0.54, r);
    float skirt = 1.0 - smoothstep(0.0, 1.0, r);
    diffuseColor.rgb *= 1.0 - (0.38 * core + 0.32 * skirt) * (1.0 - smoothstep(0.12, 1.6, abs(delta.y)));
  }
  ${
    joints
      ? `// Sawn control joints across the walk, one slab per uSdJoint metres.
  float dl = length(vSdDir);
  if (dl > 0.5) {
    float along = dot(wp, vSdDir / dl) / uSdJoint;
    float aa = max(fwidth(along), 1e-4);
    float j = 1.0 - smoothstep(0.012 / uSdJoint, 0.012 / uSdJoint + aa * 1.5, abs(fract(along + 0.5) - 0.5));
    float near = 1.0 - smoothstep(25.0, 70.0, dist);
    diffuseColor.rgb *= 1.0 - 0.28 * j * near;
  }`
      : ''
  }
  if (uSdStripe > 0.0) {
    float s = step(0.0, sin((wp.x * 0.8 + wp.y * 0.6) * uSdStripe));
    diffuseColor.rgb *= mix(0.94, 1.05, s);
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
${['concrete', 'pavers', 'asphalt', 'gravel'].includes(kind)
  ? 'totalEmissiveRadiance += diffuseColor.rgb * vec3(0.033, 0.044, 0.068) * uNight;'
  : ''}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (sdDetail.b - 0.5) * 2.0 * uSdRoughVar, 0.04, 1.0);`,
      );
  };
  material.customProgramCacheKey = () => `surface-detail-${kind}-j${PARAMS[kind].joint}`;
  material.needsUpdate = true;
}
