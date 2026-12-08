import * as THREE from 'three';

/**
 * Original procedural daylight sky for the whole campus.
 *
 * One float equirect texture (generated in code, no downloaded HDRI) is used
 * both as the visible background and, through PMREM, as the scene environment
 * so glass, stone and pavement get consistent sky reflections and soft sky
 * fill everywhere. The fog colour is taken from the same horizon colour so
 * distant buildings fade into the sky instead of into a flat band.
 */

export interface CampusSkyParams {
  /** Unit vector from the ground toward the sun. */
  sunDir: THREE.Vector3;
  /** Linear colours from the time-of-day table; defaults to the old fixed sky. */
  colors?: {
    top: THREE.Color;
    mid: THREE.Color;
    horizon: THREE.Color;
    horizonSun: THREE.Color;
    sun: THREE.Color;
    /** 0 day .. 1 night (stars). */
    night: number;
  };
}

const lin = (hex: number) => new THREE.Color(hex).convertSRGBToLinear();

export const SKY_COLORS = {
  zenith: 0x5f8fc9,
  upper: 0x8fb4dc,
  horizon: 0xcfdbe6,
  haze: 0xd9e1e6,
  ground: 0x5d6a48,
  /** Matches the horizon band: use for fog. */
  fog: 0xc4d3df,
};

function lattice(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = lattice(ix, iz);
  const b = lattice(ix + 1, iz);
  const c = lattice(ix, iz + 1);
  const d = lattice(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Fair-weather cumulus coverage (0..1) for a sky direction. */
export function cloudCover(x: number, y: number, z: number): number {
  if (y <= 0.02) return 0;
  // Project onto a cloud deck so clouds shrink and flatten toward the horizon.
  const k = 1 / (y + 0.12);
  const px = x * k * 1.6 + 3.1;
  const pz = z * k * 1.6 - 7.4;
  let n = 0;
  let amp = 0.55;
  let f = 1;
  for (let o = 0; o < 5; o++) {
    n += valueNoise(px * f, pz * f) * amp;
    f *= 2.07;
    amp *= 0.5;
  }
  const cover = Math.min(1, Math.max(0, (n - 0.5) / 0.22));
  // Thin out overhead and right at the horizon.
  return cover * Math.min(1, (y - 0.02) / 0.08) * (1 - Math.max(0, y - 0.75) * 1.4);
}

/** Cloud cover per sky texel depends only on direction, so it is computed once per size. */
const coverCache = new Map<string, Float32Array>();
function cloudCoverGrid(width: number, height: number): Float32Array {
  const key = `${width}x${height}`;
  let grid = coverCache.get(key);
  if (grid) return grid;
  grid = new Float32Array(width * height);
  for (let j = 0; j < height; j++) {
    const lat = ((j + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(lat);
    if (y <= 0) continue;
    const cl = Math.cos(lat);
    for (let i = 0; i < width; i++) {
      const lon = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      grid[j * width + i] = cloudCover(Math.cos(lon) * cl, y, Math.sin(lon) * cl);
    }
  }
  coverCache.set(key, grid);
  return grid;
}

/** Fill sky rows [j0, j1) of an RGBA float buffer (lets a rebuild be spread over frames). */
export function fillSkyRows(
  params: CampusSkyParams,
  data: Float32Array,
  width: number,
  height: number,
  j0 = 0,
  j1 = height,
): void {
  const coverGrid = cloudCoverGrid(width, height);
  const white = new THREE.Color(1, 1, 1);
  const cloudTint = new THREE.Color();
  const pc = params.colors;
  const zenith = pc ? pc.top.clone() : lin(SKY_COLORS.zenith);
  const upper = pc ? pc.mid.clone() : lin(SKY_COLORS.upper);
  const horizonC = pc ? pc.horizon.clone() : lin(SKY_COLORS.horizon);
  const horizonSun = pc ? pc.horizonSun.clone() : lin(SKY_COLORS.horizon);
  const ground = lin(SKY_COLORS.ground).multiplyScalar(pc ? 0.35 + 0.65 * (1 - pc.night) : 1);
  const sunCol = pc ? pc.sun.clone() : new THREE.Color(1, 0.93, 0.8);
  const night = pc ? pc.night : 0;
  const sun = params.sunDir.clone().normalize();
  const sunUp = sun.y > -0.02;
  const sunH = new THREE.Vector2(sun.x, sun.z);
  if (sunH.lengthSq() > 1e-6) sunH.normalize();
  const c = new THREE.Color();
  const hor = new THREE.Color();
  const haze = new THREE.Color();
  const cloud = new THREE.Color();
  const cloudBelly = new THREE.Color();
  for (let j = j0; j < Math.min(j1, height); j++) {
    const v = (j + 0.5) / height;
    const lat = (v - 0.5) * Math.PI;
    const y = Math.sin(lat);
    const cl = Math.cos(lat);
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width;
      const lon = (u - 0.5) * Math.PI * 2;
      const x = Math.cos(lon) * cl;
      const z = Math.sin(lon) * cl;
      // Horizon colour depends on direction: warmer toward the sun.
      const hl = Math.hypot(x, z) || 1;
      const toSun = Math.pow(Math.max(0, (x / hl) * sunH.x + (z / hl) * sunH.y), 4);
      hor.copy(horizonC).lerp(horizonSun, toSun);
      haze.copy(hor).lerp(white, 0.06 * (1 - night));
      if (y >= 0) {
        // Horizon haze → mid sky → deeper zenith; darker opposite the sun.
        const t1 = Math.min(1, y / 0.12);
        const t2 = Math.min(1, Math.max(0, (y - 0.08) / 0.6));
        c.copy(haze).lerp(hor, t1);
        c.lerp(upper, Math.pow(t2, 0.7));
        c.lerp(zenith, Math.pow(Math.max(0, (y - 0.35) / 0.65), 1.2) * 0.85);
        const away = 0.5 - 0.5 * ((x / hl) * sunH.x + (z / hl) * sunH.y);
        c.multiplyScalar(1 - 0.1 * away * Math.min(1, y / 0.5));
      } else {
        // Below the horizon: haze fading into a lawn bounce colour
        // (only seen by reflections and diffuse fill).
        const t = Math.min(1, -y / 0.25);
        c.copy(haze).lerp(ground, Math.pow(t, 0.6));
      }
      // Clouds: sunlit tops tinted by the sun; bellies are the sky lightened.
      const cover = coverGrid[j * width + i]!;
      if (cover > 0) {
        const shade = 0.78 + 0.22 * Math.min(1, cover * 1.6);
        const lightK = 0.25 + 0.8 * (1 - night);
        cloud.setRGB(shade * lightK, shade * lightK, shade * lightK);
        cloud.multiply(cloudTint.copy(white).lerp(sunCol, 0.35 + 0.25 * toSun));
        cloudBelly.copy(upper).lerp(white, 0.35 * (1 - night)).multiplyScalar(0.9);
        cloud.lerp(cloudBelly, Math.max(0, 0.55 - cover) * 0.6);
        c.lerp(cloud, Math.min(1, cover * 1.25));
      }
      const cosSun = x * sun.x + y * sun.y + z * sun.z;
      let gr = 0;
      let gg = 0;
      let gb = 0;
      if (sunUp) {
        // Sun: soft wide glow everywhere, a tight bright core for speculars.
        const glow = Math.pow(Math.max(0, cosSun), 8) * 0.35 + Math.pow(Math.max(0, cosSun), 64) * 0.9;
        const core = cosSun > 0.9993 ? 30 : 0;
        gr = (glow + core) * sunCol.r;
        gg = (glow + core) * sunCol.g;
        gb = (glow + core) * sunCol.b;
      }
      // Stars at night, fading out near the horizon and behind clouds.
      if (night > 0.3 && y > 0.05) {
        const sx = Math.floor(u * 2048);
        const sy = Math.floor(v * 1024);
        const hsh = lattice(sx, sy);
        if (hsh > 0.9985) {
          const b = (night - 0.3) / 0.7 * Math.min(1, (y - 0.05) * 4) * (1 - cover) * (0.6 + 2 * (hsh - 0.9985) / 0.0015);
          gr += b;
          gg += b;
          gb += b * 1.05;
        }
      }
      const idx = (j * width + i) * 4;
      data[idx] = c.r + gr;
      data[idx + 1] = c.g + gg;
      data[idx + 2] = c.b + gb;
      data[idx + 3] = 1;
    }
  }
}

function skyTexture(data: Float32Array, width: number, height: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function createSkyTexture(params: CampusSkyParams, width = 1024, height = 512): THREE.DataTexture {
  const data = new Float32Array(width * height * 4);
  fillSkyRows(params, data, width, height);
  return skyTexture(data, width, height);
}

/** A sky rebuilt a band of rows at a time; `step` returns the texture once it is complete. */
export class SkyBuilder {
  private readonly data: Float32Array;
  private row = 0;

  constructor(
    readonly params: CampusSkyParams,
    private readonly width = 1024,
    private readonly height = 512,
  ) {
    this.data = new Float32Array(width * height * 4);
  }

  step(rows: number): THREE.DataTexture | null {
    fillSkyRows(this.params, this.data, this.width, this.height, this.row, this.row + rows);
    this.row += rows;
    return this.row >= this.height ? skyTexture(this.data, this.width, this.height) : null;
  }
}

const pmremByRenderer = new WeakMap<THREE.WebGLRenderer, THREE.PMREMGenerator>();

/**
 * Install the sky as background + PMREM environment. Returns a disposer.
 * The background copy has the sun core clipped so it does not bloom.
 */
export function installCampusSky(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  params: CampusSkyParams,
  prebuilt?: THREE.DataTexture,
): () => void {
  const sky = prebuilt ?? createSkyTexture(params);
  // One generator per renderer: a new one recompiles its shaders (tens of ms) on every sky change.
  let pmrem = pmremByRenderer.get(renderer);
  if (!pmrem) {
    pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    pmremByRenderer.set(renderer, pmrem);
  }
  const env = pmrem.fromEquirectangular(sky).texture;
  scene.environment = env;
  scene.background = sky;
  scene.backgroundIntensity = 1.0;
  return () => {
    env.dispose();
    sky.dispose();
    if (scene.environment === env) scene.environment = null;
    if (scene.background === sky) scene.background = null;
  };
}
