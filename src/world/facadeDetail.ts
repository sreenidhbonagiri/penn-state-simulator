import * as THREE from 'three';
import { dataTexture, detailUniforms, fbm, getMacro, hash } from './surfaceDetail';
import { LIGHTING } from './lightingUniforms';

/**
 * Shared, original procedural façade and roof detail for building materials.
 *
 * Everything is generated in code (no downloaded art). Detail is sampled in
 * WORLD space with wall-aligned coordinates: u runs horizontally along each
 * wall (from the face normal), v is world height. Brick courses and stone
 * joints therefore line up across every building, every wall orientation and
 * every merged chunk mesh, with no UVs and no per-building textures, so
 * ordinary buildings keep batching by material. Horizontal faces (flat roofs)
 * use world x/z. Fine detail fades with distance; mipmaps keep it calm.
 */

export type FacadeKind =
  | 'brick'
  | 'limestone'
  | 'concrete'
  | 'curtain'
  | 'smooth'
  | 'membrane'
  | 'shingle'
  | 'slate'
  | 'metal';

interface FacadeParams {
  /** World metres covered by one texture tile (u, v). */
  tile: [number, number];
  /** Albedo contrast of the pattern (0 = none). */
  grain: number;
  /** Roughness variation from the pattern (+/-). */
  roughVar: number;
  /** Tall weathering streak strength. */
  streak: number;
  /** Normal bump strength from the pattern (joints read in grazing sun). */
  bump: number;
}

const PARAMS: Record<FacadeKind, FacadeParams> = {
  // 0.2 m x 0.075 m courses: 4 bricks x 8 courses per tile.
  brick: { tile: [0.8, 0.6], grain: 0.2, roughVar: 0.06, streak: 0.18, bump: 0.5 },
  // 1.2 m x 0.6 m ashlar blocks.
  limestone: { tile: [1.8, 1.4], grain: 0.2, roughVar: 0.05, streak: 0.22, bump: 0.35 },
  // 3 m x 1.5 m precast panels with tie holes and staining.
  concrete: { tile: [6, 3], grain: 0.22, roughVar: 0.06, streak: 0.3, bump: 0.3 },
  // 1.5 m mullion bays, 3.8 m floors with a spandrel band.
  curtain: { tile: [3, 3.8], grain: 0.5, roughVar: 0.35, streak: 0.05, bump: 0.25 },
  // Trim / columns / cornices: fine stone grain only.
  smooth: { tile: [1.6, 1.6], grain: 0.1, roughVar: 0.04, streak: 0.12, bump: 0 },
  // Flat roof membrane: 1 m seams, patches, ballast speckle.
  membrane: { tile: [4, 4], grain: 0.22, roughVar: 0.05, streak: 0, bump: 0.15 },
  // Asphalt shingles: 0.33 m tabs, 0.14 m exposure.
  shingle: { tile: [1.32, 1.12], grain: 0.3, roughVar: 0.05, streak: 0.1, bump: 0.45 },
  slate: { tile: [1.2, 1.2], grain: 0.3, roughVar: 0.07, streak: 0.1, bump: 0.45 },
  // Standing seams every 0.45 m.
  metal: { tile: [1.8, 1.8], grain: 0.18, roughVar: 0.12, streak: 0.15, bump: 0.35 },
};

const SIZE = 256;

/** Channels: R = albedo (0.5 neutral), G = height (for bump), B = roughness grain. */
function makeFacade(kind: FacadeKind): THREE.DataTexture {
  switch (kind) {
    case 'brick':
      return dataTexture(SIZE, (x, y) => {
        const courseH = SIZE / 8;
        const brickW = SIZE / 4;
        const course = Math.floor(y / courseH);
        const xo = x + (course % 2 ? brickW / 2 : 0);
        const col = Math.floor(xo / brickW) % 4;
        const mx = Math.min(xo % brickW, brickW - (xo % brickW));
        const my = Math.min(y % courseH, courseH - (y % courseH));
        const mortar = 1 - Math.min(1, Math.min(mx / 1.6, my / 1.4));
        const tone = hash(col, course, 101);
        const tone2 = hash(col, course, 103);
        const face = fbm(x, y, SIZE, 32, 2, 105);
        // Brick face: per-brick tone (some fired darker), fine pitting.
        const brick = 0.5 + (tone - 0.5) * 0.42 + (tone2 > 0.9 ? -0.12 : 0) + (face - 0.5) * 0.18;
        // Mortar is lighter and rougher.
        const albedo = brick * (1 - mortar) + 0.66 * mortar;
        return [albedo, 1 - mortar * 0.9, 0.45 + mortar * 0.4 + (face - 0.5) * 0.2];
      });
    case 'limestone':
      return dataTexture(SIZE, (x, y) => {
        const rowH = SIZE / 4;
        const blockW = SIZE / 2;
        const row = Math.floor(y / rowH);
        const xo = x + (row % 2 ? blockW / 2 : 0);
        const col = Math.floor(xo / blockW) % 2;
        const jx = Math.min(xo % blockW, blockW - (xo % blockW));
        const jy = Math.min(y % rowH, rowH - (y % rowH));
        const joint = 1 - Math.min(1, Math.min(jx, jy) / 1.3);
        const tone = hash(col, row, 111);
        const pit = fbm(x, y, SIZE, 48, 2, 113);
        const cloud = fbm(x, y, SIZE, 6, 3, 115);
        const stone = 0.5 + (tone - 0.5) * 0.16 + (cloud - 0.5) * 0.22 + (pit - 0.5) * 0.12;
        return [stone * (1 - joint * 0.35), 1 - joint * 0.8, 0.5 + (pit - 0.5) * 0.4];
      });
    case 'concrete':
      return dataTexture(SIZE, (x, y) => {
        // 2 x 2 panels per tile; thin recessed joints and four tie holes.
        const pw = SIZE / 2;
        const ph = SIZE / 2;
        const jx = Math.min(x % pw, pw - (x % pw));
        const jy = Math.min(y % ph, ph - (y % ph));
        const joint = 1 - Math.min(1, Math.min(jx, jy) / 1.2);
        const lx = (x % pw) / pw;
        const ly = (y % ph) / ph;
        let tie = 0;
        for (const tx of [0.2, 0.8]) {
          for (const ty of [0.25, 0.75]) {
            if (Math.hypot((lx - tx) * pw, (ly - ty) * ph) < 1.6) tie = 1;
          }
        }
        const panel = hash(Math.floor(x / pw), Math.floor(y / ph), 121);
        const mottle = fbm(x, y, SIZE, 8, 4, 123);
        const fine = fbm(x, y, SIZE, 64, 2, 125);
        const v = 0.5 + (panel - 0.5) * 0.12 + (mottle - 0.5) * 0.35 + (fine - 0.5) * 0.12;
        return [v * (1 - joint * 0.4) * (1 - tie * 0.35), 1 - Math.max(joint, tie) * 0.8, 0.5 + (fine - 0.5) * 0.3];
      });
    case 'curtain':
      return dataTexture(SIZE, (x, y) => {
        // Tile = 2 bays x 1 floor. Mullions 8 px, transom, spandrel band.
        const bay = SIZE / 2;
        const mx = Math.min(x % bay, bay - (x % bay));
        const mullion = mx < 4 ? 1 : 0;
        const spandrel = y < SIZE * 0.22 ? 1 : 0;
        const transom = Math.abs(y - SIZE * 0.24) < 3 || y > SIZE - 4 ? 1 : 0;
        const frame = Math.max(mullion, transom);
        const paneTone = hash(Math.floor(x / bay), 0, 131);
        // Glass dark & smooth; spandrel panel mid & matte; frame light & matte.
        const albedo = frame ? 0.82 : spandrel ? 0.55 : 0.18 + paneTone * 0.12;
        const rough = frame ? 0.75 : spandrel ? 0.7 : 0.05;
        return [albedo, frame ? 1 : spandrel ? 0.7 : 0.3, rough];
      });
    case 'smooth':
      return dataTexture(SIZE, (x, y) => {
        const cloud = fbm(x, y, SIZE, 8, 4, 141);
        const pit = fbm(x, y, SIZE, 64, 2, 143);
        return [0.5 + (cloud - 0.5) * 0.3 + (pit - 0.5) * 0.15, 0.5, 0.5 + (pit - 0.5) * 0.3];
      });
    case 'membrane':
      return dataTexture(SIZE, (x, y) => {
        const seam = Math.min(y % (SIZE / 4), SIZE / 4 - (y % (SIZE / 4))) < 1.2 ? 1 : 0;
        const patch = fbm(x, y, SIZE, 4, 3, 151);
        const ballast = hash(x, y, 153);
        const v = 0.5 + (patch - 0.5) * 0.4 + (ballast - 0.5) * 0.18 - seam * 0.12;
        return [v, 1 - seam * 0.5, 0.5 + (ballast - 0.5) * 0.3];
      });
    case 'shingle':
    case 'slate':
    default: {
      const rows = kind === 'metal' ? 1 : 8;
      if (kind === 'metal') {
        return dataTexture(SIZE, (x, y) => {
          const seamW = SIZE / 4;
          const sx = Math.min(x % seamW, seamW - (x % seamW));
          const seam = sx < 2.5 ? 1 : 0;
          const oil = fbm(x, y * 0.25, SIZE, 6, 3, 161);
          return [0.5 + (oil - 0.5) * 0.25 + seam * 0.15, seam ? 1 : 0.4 - (sx / seamW) * 0.1, 0.5 + (oil - 0.5) * 0.5];
        });
      }
      return dataTexture(SIZE, (x, y) => {
        const rowH = SIZE / rows;
        const tabs = kind === 'slate' ? 6 : 4;
        const tabW = SIZE / tabs;
        const row = Math.floor(y / rowH);
        const xo = x + (row % 2 ? tabW / 2 : 0);
        const col = Math.floor(xo / tabW) % tabs;
        const ly = (y % rowH) / rowH;
        const gap = Math.min(xo % tabW, tabW - (xo % tabW)) < 1.3 ? 1 : 0;
        const tone = hash(col, row, kind === 'slate' ? 171 : 173);
        const grit = hash(x, y, 175);
        // Shadow line under each course's butt edge.
        const butt = ly < 0.12 ? 0.55 : 1;
        const v = (0.5 + (tone - 0.5) * 0.4 + (grit - 0.5) * 0.15) * butt * (gap ? 0.6 : 1);
        return [v, ly * (gap ? 0.3 : 1), 0.5 + (grit - 0.5) * 0.3];
      });
    }
  }
}

const textures = new Map<FacadeKind, THREE.DataTexture>();
function getFacade(kind: FacadeKind): THREE.DataTexture {
  let tex = textures.get(kind);
  if (!tex) {
    tex = makeFacade(kind);
    textures.set(kind, tex);
  }
  return tex;
}

/** Bytes of GPU texture data the shared façade set uploads (for budgets). */
export function facadeTextureBytes(): number {
  let bytes = 0;
  for (const tex of textures.values()) {
    const img = tex.image as { width: number; height: number };
    bytes += img.width * img.height * 4 * (4 / 3);
  }
  return Math.round(bytes);
}

/**
 * Add wall-aligned world-space façade detail to a standard material. Clones
 * made with Material.clone() keep `userData.facadeKind` but lose the shader
 * hook; call `ensureFacadeDetail` on them (BuildingGenerator does this for
 * every building material after generation).
 */
/**
 * Per-archetype façade constants the window shader looks up by index
 * (trim and frame colours, flag bits). See FacadeGeometry for the attributes.
 */
export interface FacadeWindowTable {
  trim: THREE.Color[];
  frame: THREE.Color[];
  flags: number[];
}

export function applyFacadeDetail(
  material: THREE.MeshStandardMaterial,
  kind: FacadeKind,
  windowTable?: FacadeWindowTable,
): void {
  const p = PARAMS[kind];
  const uniforms: Record<string, { value: unknown }> = {
    uFdTex: { value: getFacade(kind) },
    uFdMacro: { value: getMacro() },
    uFdTile: { value: new THREE.Vector2(1 / p.tile[0], 1 / p.tile[1]) },
    uFdGrain: { value: p.grain },
    uFdRoughVar: { value: p.roughVar },
    uFdStreak: { value: p.streak },
    uFdBump: { value: p.bump },
  };
  const windows = Boolean(windowTable);
  if (windowTable) {
    uniforms.uFcTrim = { value: windowTable.trim };
    uniforms.uFcFrame = { value: windowTable.frame };
    uniforms.uFcFlags = { value: windowTable.flags };
    uniforms.uNight = LIGHTING.uNight;
    material.vertexColors = true;
    material.defines = {
      ...(material.defines ?? {}),
      FACADE_WINDOWS: '',
      FC_COUNT: String(windowTable.flags.length),
    };
    material.userData.facadeWindows = windowTable;
    // Keep these through chunk merging (mergeChunkMeshes).
    material.userData.mergeAttributes = ['color', 'aFcA', 'aFcB', 'aFcC'];
  }
  material.userData.facadeKind = kind;
  detailUniforms.set(material, uniforms);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vFdWorld;
varying vec3 vFdNormal;
#ifdef FACADE_WINDOWS
attribute vec4 aFcA;
attribute vec4 aFcB;
attribute vec4 aFcC;
varying vec4 vFcA;
varying vec4 vFcB;
varying vec4 vFcC;
#endif`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
#ifdef FACADE_WINDOWS
vFcA = aFcA;
vFcB = aFcB;
vFcC = aFcC;
#endif
{
  vec4 fdW = vec4(transformed, 1.0);
  vec3 fdN = objectNormal;
  #ifdef USE_INSTANCING
  fdW = instanceMatrix * fdW;
  fdN = mat3(instanceMatrix) * fdN;
  #endif
  vFdWorld = (modelMatrix * fdW).xyz;
  vFdNormal = normalize(mat3(modelMatrix) * fdN);
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vFdWorld;
varying vec3 vFdNormal;
uniform sampler2D uFdTex;
uniform sampler2D uFdMacro;
uniform vec2 uFdTile;
uniform float uFdGrain, uFdRoughVar, uFdStreak, uFdBump;
vec3 fdSample;
float fdFade;
float fdToneFade;
vec3 fdTangent;
float fcWin = 0.0;
float fcGlass = 0.0;
float fcLit = 0.0;
#ifdef FACADE_WINDOWS
${FACADE_WINDOW_COMMON}
#endif`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
#ifdef FACADE_WINDOWS
${FACADE_WINDOW_FRAGMENT}
#endif`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = mix(metalnessFactor, 0.35, fcGlass);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
#ifdef FACADE_WINDOWS
totalEmissiveRadiance += fcLit * mix(vec3(0.16, 0.125, 0.075), vec3(1.15, 0.82, 0.46), uNight);
#endif`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec3 n = normalize(vFdNormal);
  vec2 uv;
  if (abs(n.y) > 0.9) {
    uv = vFdWorld.xz;
    fdTangent = vec3(1.0, 0.0, 0.0);
  } else {
    vec2 t = normalize(vec2(-n.z, n.x) + 1e-5);
    uv = vec2(dot(vFdWorld.xz, t), vFdWorld.y);
    fdTangent = vec3(t.x, 0.0, t.y);
  }
  float dist = length(vFdWorld - cameraPosition);
  // Fine joints (and their bump) only up close: beyond ~40 m brick courses
  // are below a pixel and alias into moiré on big walls.
  fdFade = 1.0 - smoothstep(8.0, 40.0, dist);
  // ... and only while the pattern is resolved. The bump comes from dFdx/dFdy
  // of the height, which is constant over each 2x2 pixel quad: once several
  // texels fall in a pixel (grazing walls, big façades at mid range) it turns
  // mortar into blocky full-contrast steps and specular sparkle (moiré in
  // motion). Fade it by texels per pixel along the more compressed axis.
  vec2 fdTexels = fwidth(uv * uFdTile) * ${SIZE}.0;
  fdFade *= 1.0 - smoothstep(1.5, 4.0, max(fdTexels.x, fdTexels.y));
  fdToneFade = 1.0 - smoothstep(15.0, 80.0, dist);
  // +0.25 LOD bias: trilinear + anisotropic mips keep the albedo calm; the
  // shimmer that once needed a stronger bias came from the bump (see above).
  fdSample = texture2D(uFdTex, uv * uFdTile, 0.25).rgb;
  // Fine pattern fades out with distance (mortar lines would shimmer); the
  // mip-averaged tone remains.
  float grain = (fdSample.r - 0.5) * 2.0 * uFdGrain * mix(0.08, 1.0, fdToneFade);
  // Tall soft weathering streaks (rain runoff) and broad tone patches.
  vec3 macro = texture2D(uFdMacro, vec2(uv.x * 0.045, uv.y * 0.012)).rgb;
  float streak = smoothstep(0.45, 0.8, macro.g) * uFdStreak;
  float patchTone = (macro.b - 0.5) * 0.12;
  diffuseColor.rgb *= (1.0 + grain) * (1.0 - streak * 0.35) * (1.0 + patchTone);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (fdSample.b - 0.5) * 2.0 * uFdRoughVar, 0.03, 1.0);
roughnessFactor = mix(roughnessFactor, 0.07, fcGlass);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
if (uFdBump > 0.0 && fdFade > 0.0) {
  // Screen-space bump from the height channel: joints and courses recess.
  float h = fdSample.g;
  vec2 dh = vec2(dFdx(h), dFdy(h));
  vec3 dpx = dFdx(-vViewPosition);
  vec3 dpy = dFdy(-vViewPosition);
  vec3 r1 = cross(dpy, normal);
  vec3 r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
  normal = normalize(abs(det) * normal - grad * uFdBump * fdFade * 0.6 * (1.0 - fcWin));
}`,
      );
  };
  material.customProgramCacheKey = () => `facade-detail-${kind}${windows ? '-windows' : ''}`;
  material.needsUpdate = true;
}

/** Re-attach façade detail to clones (Material.clone keeps userData only). */
export function ensureFacadeDetail(material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial)) return;
  const kind = material.userData?.facadeKind as FacadeKind | undefined;
  if (!kind || detailUniforms.has(material)) return;
  applyFacadeDetail(material, kind, material.userData.facadeWindows as FacadeWindowTable | undefined);
}

/**
 * Procedural windows for ordinary buildings, drawn from the wall attributes
 * (FacadeGeometry): storeys, a centred bay rhythm per wall run, recessed
 * glass with frames and sash rails, blinds and the odd lit room, stone
 * lintels and sills, floor-line bands, base course and frieze. Beyond a few
 * hundred metres the pattern blends to its average so it never shimmers.
 */
const FACADE_WINDOW_COMMON = /* glsl */ `
varying vec4 vFcA;
varying vec4 vFcB;
varying vec4 vFcC;
uniform vec3 uFcTrim[FC_COUNT];
uniform vec3 uFcFrame[FC_COUNT];
uniform float uFcFlags[FC_COUNT];
uniform float uNight;
float fcHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float fcBox(float x, float lo, float hi, float aa) {
  return smoothstep(lo - aa, lo + aa, x) * (1.0 - smoothstep(hi - aa, hi + aa, x));
}
`;

const FACADE_WINDOW_FRAGMENT = /* glsl */ `
{
  float floorH = vFcA.x;
  vec3 fcN = normalize(vFdNormal);
  if (abs(fcN.y) < 0.5) {
    int ai = int(vFcC.w + 0.5);
    vec3 trim = uFcTrim[ai];
    vec3 frameCol = uFcFrame[ai];
    int flags = int(uFcFlags[ai] + 0.5);
    bool lintel = (flags & 1) != 0;
    bool storefront = (flags & 2) != 0;
    bool bands = (flags & 4) != 0;
    bool stoneBase = (flags & 8) != 0;
    bool greenhouse = (flags & 16) != 0;
    bool openBay = (flags & 32) != 0;
    bool arches = (flags & 64) != 0;
    bool grid = (flags & 128) != 0;
    bool spandrel = (flags & 256) != 0;
    bool rusticated = (flags & 512) != 0;

    float baseY = vFcB.x;
    float topY = vFcB.y;
    float u = vFcB.z;
    float runLen = vFcB.w;
    float y = vFdWorld.y;
    float yb = y - baseY;
    float aaU = max(fwidth(u), 0.003);
    // Wall runs may wind either way. Orient the tangent toward increasing u
    // before entering divergent window branches (derivatives need a full quad).
    float along = sign(dot(dFdx(vFdWorld) * dFdx(u) + dFdy(vFdWorld) * dFdy(u), fdTangent));
    float aaY = max(fwidth(y), 0.003);
    float dist = length(vFdWorld - cameraPosition);
    vec3 wallCol = diffuseColor.rgb;
    vec3 col = wallCol;
    // Trim carries a little of the wall's weathering so it is not flat paint.
    vec3 trimCol = trim * mix(1.0, 0.93, smoothstep(0.45, 0.8, fdSample.r) * fdToneFade);

    // Water table: every building stands on a stone or concrete plinth with
    // a projecting cap (light top, shadow under it), and the wall darkens
    // where it meets the ground, so it reads as built into the site.
    bool onGround = vFcC.z < 1.5;
    float baseTop = stoneBase ? 0.75 : 0.62;
    float base = onGround ? 1.0 - smoothstep(baseTop - aaY, baseTop + aaY, yb) : 0.0;
    vec3 plinthCol = stoneBase ? trimCol * 0.86 : mix(trimCol, vec3(0.6, 0.58, 0.55), 0.45) * 0.8;
    col = mix(col, plinthCol, base);
    if (onGround) {
      col = mix(col, trimCol * 1.04, fcBox(yb, baseTop, baseTop + (stoneBase ? 0.14 : 0.08), aaY));
      col *= 1.0 - 0.2 * fcBox(yb, baseTop - 0.12, baseTop, aaY);
      col *= mix(0.76, 1.0, smoothstep(-0.1, 1.1, yb));
    }
    if (stoneBase) {
      col = mix(col, trimCol, smoothstep(topY - 0.62 - aaY, topY - 0.62 + aaY, y));
    } else {
      col = mix(col, wallCol * 0.9, smoothstep(topY - 0.3 - aaY, topY - 0.3 + aaY, y));
    }

    if (floorH > 0.0 && dist >= 650.0) {
      // Past the fade: only the wall/glass average (cheap for the far field).
      float cov = clamp((vFcA.z / vFcA.y) * (vFcA.w / floorH), 0.0, 0.85);
      col = mix(wallCol, vec3(0.08, 0.09, 0.1), cov * 0.9);
      fcLit = cov * 0.5 * uNight;
    } else if (floorH > 0.0) {
      float bay = vFcA.y;
      float winW = vFcA.z;
      float winH = vFcA.w;
      float groundH = vFcC.x;
      float sill = abs(vFcC.y);
      float seed = fract(vFcC.z);

      float fi;
      float rowBase;
      if (yb < groundH) {
        fi = 0.0;
        rowBase = baseY;
      } else {
        fi = 1.0 + floor((yb - groundH) / floorH);
        rowBase = baseY + groundH + (fi - 1.0) * floorH;
      }
      if (rusticated && fi < 0.5) {
        // Old Botany: rough stone below the brick upper storey.
        float coursing = abs(fract(yb * 2.2) - 0.5);
        col = trimCol * (0.77 + 0.19 * fdSample.r - 0.19 * (1.0 - smoothstep(0.01, 0.06, coursing)) * fdFade);
      }
      float ws = sill;
      float wh = winH;
      float ww = winW;
      bool store = storefront && fi < 0.5;
      if (store) {
        ws = 0.35;
        wh = max(1.0, groundH - 0.95);
        ww = bay - 0.1;
      } else if (fi < 0.5) {
        ws = sill + max(0.0, groundH - floorH) * 0.5;
      }
      bool blindArch = (flags & 4096) != 0 && fi > 0.5;
      bool archHead = arches && fi < 0.5;
      if (archHead && winH < 4.0) wh = rusticated ? 2.36 : 3.18;
      if (grid && fi < 0.5) wh = 2.1;
      // Fit the window inside its own storey (tall windows on short floors).
      float fh = fi < 0.5 ? groundH : floorH;
      wh = min(wh, fh - ws - 0.35);
      float wb = rowBase + ws;
      float wt = wb + wh;
      float rowOk = step(0.0, yb) * step(wt, topY - 0.45) * step(0.6, wh);

      if (vFcC.y < 0.0 && fi < 0.5) rowOk = 0.0;

      // Bays centred on the run, with ~0.6 m kept clear at each corner.
      float nCols = floor((runLen - 1.2 + (bay - ww)) / bay);
      float offset = (runLen - nCols * bay) * 0.5;
      float lu = u - offset;
      float ci = floor(lu / bay);
      float cx = lu - ci * bay - (bay - ww) * 0.5;
      float colOk = step(0.5, nCols) * step(0.0, ci) * step(ci, nCols - 1.0);
      float cy = y - wb;

      // Floor-line slab bands (mid-century and concrete frames).
      if (bands && fi >= 1.0) {
        float slab = fcBox(y, rowBase - 0.05, rowBase + 0.32, aaY);
        col = mix(col, trimCol, slab);
      }

      float inWin = fcBox(cx, 0.0, ww, aaU) * fcBox(cy, 0.0, wh, aaY) * colOk * rowOk;

      // The arch remains on the masonry plane as the sash moves in parallax.
      float crown = 0.0;
      if ((archHead || blindArch) && colOk * rowOk > 0.5) {
        float radius = ww * 0.5;
        crown = length(vec2(cx - radius, max(0.0, cy - wh + radius))) - radius;
        float aa = max(aaU, aaY);
        inWin *= 1.0 - smoothstep(-aa, aa, crown);
        col = mix(col, trimCol, fcBox(crown, 0.0, 0.18, aa) * smoothstep(-aaY, aaY, cy));
      }
      if (blindArch) {
        col = mix(col, trimCol * 0.89, inWin);
        inWin = 0.0;
      }
      // A pale pier on a bay boundary, or continuous recessed infill
      // behind the sashes at Pollock. Keep the slab edge visible.
      if ((flags & 1024) != 0) {
        float pier = abs(fract(lu / bay + 0.5) - 0.5) * bay;
        float limit = step(abs(u - runLen * 0.5), nCols * bay * 0.5 + 0.2) * step(0.5, nCols);
        col = mix(col, trimCol, limit * (1.0 - smoothstep(0.115, 0.145 + aaU, pier)));
      }
      if ((flags & 2048) != 0 && yb > 0.6) {
        float panel = fcBox(cx, -0.05, ww + 0.05, aaU) * colOk * step(0.29, y - rowBase);
        col = mix(col, frameCol * 0.83, panel);
      }
      // Davey's dark infill joins pairs of windows into vertical strips.
      if (spandrel && (fi == 1.0 || fi == 3.0)) {
        col = mix(col, frameCol * 0.74, fcBox(cx, 0.0, ww, aaU) * step(wh, cy) * colOk);
      }
      if (spandrel && (fi == 2.0 || fi == 4.0)) {
        col = mix(col, frameCol * 0.74, fcBox(cx, 0.0, ww, aaU) * step(cy, 0.0) * colOk);
      }

      // Stone lintel (with a flat arch reading) and a projecting sill.
      if (lintel && colOk * rowOk > 0.5) {
        float hw = ww * 0.5;
        float dx = abs(cx - hw);
        float lin = fcBox(cy, wh, wh + 0.34, aaY) * (1.0 - smoothstep(hw + 0.14 - aaU, hw + 0.14 + aaU, dx));
        float sil = fcBox(cy, -0.12, 0.0, aaY) * (1.0 - smoothstep(hw + 0.1 - aaU, hw + 0.1 + aaU, dx));
        col = mix(col, trimCol, max(lin, sil));
        // Shadow cast by the sill's projection onto the brick below.
        col *= 1.0 - 0.25 * fcBox(cy, -0.24, -0.12, aaY) * (1.0 - step(hw + 0.1, dx));
      }

      if (inWin > 0.0 && openBay) {
        // Unglazed deck opening: the slab soffit catches daylight at the head,
        // the deck behind is in shade, car roofs show over the spandrel, and
        // the reveal is the slab and column edge. No glass, no reflection.
        vec3 cellId = vec3(ci, fi, seed * 97.0);
        float slot = floor(cx / 2.6);
        float hc = fcHash(cellId + slot * 7.0);
        float soffit = 1.0 - smoothstep(0.0, 0.45, wh - cy);
        vec3 deep = mix(vec3(0.06, 0.065, 0.07), wallCol * 0.32, smoothstep(0.0, wh, cy));
        vec3 inner = mix(deep, wallCol * 0.55, soffit);
        float car = step(0.35, hc) * (1.0 - smoothstep(0.42 - aaY, 0.42 + aaY, cy))
          * fcBox(cx - slot * 2.6, 0.35, 2.25, aaU);
        vec3 paint = mix(vec3(0.12, 0.13, 0.15), vec3(0.62, 0.62, 0.6), fcHash(cellId + slot * 13.0));
        paint = mix(paint, vec3(0.42, 0.1, 0.08), step(0.86, fcHash(cellId + slot * 3.0)));
        inner = mix(inner, paint * 0.75, car);
        float edge = min(min(cx, ww - cx), wh - cy);
        float revealM = 1.0 - smoothstep(0.12 - aaU, 0.12 + aaU, edge);
        inner = mix(inner, wallCol * (cx < ww * 0.5 ? 0.62 : 0.86), revealM);
        col = mix(col, inner, inWin);
        fcWin = inWin;
        fcGlass = 0.0;
        // Deck lighting under each slab at night.
        fcLit = inWin * uNight * (0.25 + 0.5 * soffit) * (1.0 - revealM);
      } else if (inWin > 0.0) {
        float fw = greenhouse ? 0.03 : (store ? 0.05 : 0.065);
        // Project through the fixed masonry opening onto a second plane.
        // Clamp the ray at grazing angles so it cannot sample the next bay.
        vec3 ray = vFdWorld - cameraPosition;
        float depth = (greenhouse ? 0.0 : (store ? 0.08 : 0.16)) * fdToneFade;
        vec2 shift = vec2(dot(ray, fdTangent) * along, ray.y)
          * depth / max(abs(dot(ray, vFdNormal)), dist * 0.32);
        cx += shift.x;
        cy += shift.y;
        float edge = min(min(cx, ww - cx), min(cy, wh - cy));
        if (archHead) edge = min(edge, -crown);
        float near = 1.0 - smoothstep(25.0, 70.0, dist);
        // Reveal: the frame sits back in the opening; up close the jambs,
        // head and sill show (head and one jamb in shade, sill catching light).
        float rb = greenhouse ? 0.0 : (store ? 0.025 : 0.045) * (1.0 - smoothstep(40.0, 120.0, dist));
        float revealM = 1.0 - smoothstep(rb - aaU, rb + aaU, edge);
        if (rb < 0.005) revealM = 0.0;
        float frameM = 1.0 - smoothstep(rb + fw - aaU, rb + fw + aaU, edge);
        // Punched windows: meeting rail and a centre mullion when wide.
        if (!store && ww / bay < 0.85) {
          frameM = max(frameM, fcBox(cy, wh * 0.55 - 0.03, wh * 0.55 + 0.03, aaY));
          if (ww > 1.3) frameM = max(frameM, fcBox(cx, ww * 0.5 - 0.035, ww * 0.5 + 0.035, aaU));
          if (grid || arches) {
            // Osmond has multi-storey metal sash. Fade fine bars before aliasing.
            float rows = grid && fi > 0.5 ? 10.0 : 3.0;
            float bar = abs(fract(cy * rows / wh + 0.5) - 0.5) * wh / rows;
            float post = abs(fract(cx * 4.0 / ww + 0.5) - 0.5) * ww * 0.25;
            frameM = max(frameM, near * (1.0 - smoothstep(0.012, 0.032 + aaU, min(post, bar))));
          }
          // Divided lights on the Georgian sash, only up close.
          if (lintel) {
            float mu = fcBox(cx, ww / 3.0 - 0.015, ww / 3.0 + 0.015, aaU)
              + fcBox(cx, ww * 2.0 / 3.0 - 0.015, ww * 2.0 / 3.0 + 0.015, aaU)
              + fcBox(cy, wh * 0.27 - 0.015, wh * 0.27 + 0.015, aaY)
              + fcBox(cy, wh * 0.82 - 0.015, wh * 0.82 + 0.015, aaY);
            frameM = max(frameM, clamp(mu, 0.0, 1.0) * near);
          }
        } else if (!greenhouse) {
          // Curtain walls and ribbons: a transom near the head.
          frameM = max(frameM, fcBox(cy, wh - 0.72, wh - 0.66, aaY) * near);
        }

        vec3 cellId = vec3(ci, fi, seed * 97.0);
        float h1 = fcHash(cellId);
        float h2 = fcHash(cellId + 11.0);
        float h3 = fcHash(cellId + 29.0);
        float blindLine = wh * (1.0 - h1 * 0.75);
        float blind = step(blindLine, cy) * step(0.45, h2);
        vec3 interior = mix(vec3(0.05, 0.06, 0.075), vec3(0.11, 0.1, 0.09), h2);
        interior = mix(interior, vec3(0.6, 0.57, 0.5), blind * 0.7);
        if (grid && fi > 0.5) interior = mix(vec3(0.048, 0.067, 0.091), vec3(0.105, 0.13, 0.16), h2);
        if (greenhouse) interior = mix(vec3(0.34, 0.42, 0.3), vec3(0.5, 0.55, 0.45), h2);
        float sky = smoothstep(0.05, 0.95, cy / wh);
        interior *= mix(vec3(0.57, 0.64, 0.71), vec3(1.08, 1.21, 1.32), sky);
        float inset = edge - rb - fw;
        float shade = 0.42 * (1.0 - smoothstep(0.0, 0.16, inset))
          + 0.24 * (1.0 - smoothstep(0.0, 0.38, wh - cy));
        vec3 glassCol = mix(interior * (1.0 - shade), frameCol, frameM);
        glassCol *= mix(0.64, 1.0, smoothstep(rb, rb + 0.10, edge));
        float dHead = wh - cy;
        float dSide = min(cx, ww - cx);
        float jambShade = dHead <= min(cy, dSide) ? 0.32 : (cy <= dSide ? 1.12 : (cx < ww - cx ? 0.47 : 0.64));
        glassCol = mix(glassCol, wallCol * jambShade, revealM);
        col = mix(col, glassCol, inWin);
        fcWin = inWin;
        float pane = (1.0 - frameM) * (1.0 - revealM);
        fcGlass = inWin * pane * (greenhouse ? 0.5 : 1.0);
        // A few lit rooms by day; most of a dorm or hall at night.
        fcLit = inWin * pane * step(mix(0.93, 0.45, uNight), h3);
      }

      // Far away: the average of wall and glass, so no moiré.
      float far = smoothstep(220.0, 650.0, dist);
      float cov = clamp((winW / bay) * (winH / floorH), 0.0, 0.85);
      vec3 avg = mix(wallCol, vec3(0.08, 0.09, 0.1), cov * 0.9);
      col = mix(col, avg, far);
      fcGlass *= 1.0 - far;
      fcWin *= 1.0 - far;
      fcLit = mix(fcLit, cov * 0.5 * uNight, far);
    }
    diffuseColor.rgb = col;
  }
}
`;

/** Walk a scene subtree and re-attach façade detail to any cloned material. */
export function ensureFacadeDetailInTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mat = (obj as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) ensureFacadeDetail(m);
  });
}

/**
 * Window glass: framed, divided panes with per-window interior variation
 * (blinds drawn to different heights, a few lit rooms) under real sky
 * reflections from the scene environment map. Works on the instanced window
 * boxes (frame width in metres from the instance scale) and on landmark glass.
 */
export function applyWindowGlass(material: THREE.MeshStandardMaterial): void {
  material.defines = { ...(material.defines ?? {}), USE_UV: '' };
  material.userData.windowGlass = true;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = LIGHTING.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWinSize;\nvarying vec3 vWinSeed;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
#ifdef USE_INSTANCING
vWinSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
vWinSeed = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#else
vWinSize = vec2(1.4, 2.2);
vWinSeed = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vWinSize;
varying vec3 vWinSeed;
uniform float uNight;
float winFrame;
float winHash(vec3 p) { return fract(sin(dot(floor(p * 2.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec2 m = vUv * vWinSize;              // metres across the pane
  float fw = 0.075;                     // outer frame
  float edge = min(min(m.x, vWinSize.x - m.x), min(m.y, vWinSize.y - m.y));
  float frame = 1.0 - smoothstep(fw - 0.01, fw + 0.01, edge);
  // Meeting rail of a double-hung sash, and a centre mullion on wide windows.
  float rail = 1.0 - smoothstep(0.025, 0.04, abs(m.y - vWinSize.y * 0.56));
  float mull = vWinSize.x > 1.15 ? 1.0 - smoothstep(0.02, 0.035, abs(m.x - vWinSize.x * 0.5)) : 0.0;
  winFrame = max(frame, max(rail, mull));
  float h1 = winHash(vWinSeed);
  float h2 = winHash(vWinSeed + 17.0);
  // Blinds drawn down from the head to a per-window height.
  float blindLine = vWinSize.y * (1.0 - h1 * 0.7);
  float blind = step(blindLine, m.y) * step(0.35, h2);
  vec3 interior = mix(vec3(0.05, 0.065, 0.08), vec3(0.11, 0.1, 0.085), h2);
  interior = mix(interior, vec3(0.62, 0.58, 0.5), blind * 0.75);
  interior *= mix(vec3(0.59, 0.64, 0.7), vec3(1.08, 1.2, 1.32), smoothstep(0.0, 1.0, vUv.y));
  interior *= mix(0.46, 1.0, smoothstep(fw, fw + 0.18, edge));
  diffuseColor.rgb = mix(interior, vec3(0.9, 0.89, 0.86), winFrame);
  diffuseColor.rgb *= mix(0.58, 1.0, smoothstep(0.0, fw, edge));
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.6, winFrame);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = mix(metalnessFactor, 0.0, winFrame);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float lit = step(mix(0.93, 0.45, uNight), winHash(vWinSeed + 41.0));
  totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.0), winFrame);
  totalEmissiveRadiance += (1.0 - winFrame) * lit * mix(vec3(0.16, 0.13, 0.08), vec3(1.15, 0.82, 0.46), uNight);
}`,
      );
  };
  material.customProgramCacheKey = () => 'window-glass';
  material.needsUpdate = true;
}
