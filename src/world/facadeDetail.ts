import * as THREE from 'three';
import { dataTexture, detailUniforms, fbm, getMacro, hash } from './surfaceDetail';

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
export function applyFacadeDetail(material: THREE.MeshStandardMaterial, kind: FacadeKind): void {
  const p = PARAMS[kind];
  const uniforms = {
    uFdTex: { value: getFacade(kind) },
    uFdMacro: { value: getMacro() },
    uFdTile: { value: new THREE.Vector2(1 / p.tile[0], 1 / p.tile[1]) },
    uFdGrain: { value: p.grain },
    uFdRoughVar: { value: p.roughVar },
    uFdStreak: { value: p.streak },
    uFdBump: { value: p.bump },
  };
  material.userData.facadeKind = kind;
  detailUniforms.set(material, uniforms);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFdWorld;\nvarying vec3 vFdNormal;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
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
vec3 fdTangent;`,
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
  float fdToneFade = 1.0 - smoothstep(15.0, 80.0, dist);
  // +0.75 LOD bias: slightly softer mips, no shimmer on fine courses.
  fdSample = texture2D(uFdTex, uv * uFdTile, 0.75).rgb;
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
roughnessFactor = clamp(roughnessFactor + (fdSample.b - 0.5) * 2.0 * uFdRoughVar, 0.03, 1.0);`,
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
  normal = normalize(abs(det) * normal - grad * uFdBump * fdFade * 0.6);
}`,
      );
  };
  material.customProgramCacheKey = () => `facade-detail-${kind}`;
  material.needsUpdate = true;
}

/** Re-attach façade detail to clones (Material.clone keeps userData only). */
export function ensureFacadeDetail(material: THREE.Material): void {
  if (!(material instanceof THREE.MeshStandardMaterial)) return;
  const kind = material.userData?.facadeKind as FacadeKind | undefined;
  if (!kind || detailUniforms.has(material)) return;
  applyFacadeDetail(material, kind);
}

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
  diffuseColor.rgb = mix(interior, vec3(0.9, 0.89, 0.86), winFrame);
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
  float lit = step(0.93, winHash(vWinSeed + 41.0));
  totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.0), winFrame);
  totalEmissiveRadiance += (1.0 - winFrame) * lit * vec3(0.16, 0.13, 0.08);
}`,
      );
  };
  material.customProgramCacheKey = () => 'window-glass';
  material.needsUpdate = true;
}
