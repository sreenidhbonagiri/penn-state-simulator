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

export function createSkyTexture(params: CampusSkyParams, width = 1024, height = 512): THREE.DataTexture {
  const data = new Float32Array(width * height * 4);
  const zenith = lin(SKY_COLORS.zenith);
  const upper = lin(SKY_COLORS.upper);
  const horizon = lin(SKY_COLORS.horizon);
  const haze = lin(SKY_COLORS.haze);
  const ground = lin(SKY_COLORS.ground);
  const sun = params.sunDir.clone().normalize();
  const c = new THREE.Color();
  const cloud = new THREE.Color();
  const cloudBelly = new THREE.Color();
  for (let j = 0; j < height; j++) {
    const v = (j + 0.5) / height;
    const lat = (v - 0.5) * Math.PI;
    const y = Math.sin(lat);
    const cl = Math.cos(lat);
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width;
      const lon = (u - 0.5) * Math.PI * 2;
      const x = Math.cos(lon) * cl;
      const z = Math.sin(lon) * cl;
      if (y >= 0) {
        // Horizon haze → pale upper sky → deeper zenith.
        const t1 = Math.min(1, y / 0.12);
        const t2 = Math.min(1, Math.max(0, (y - 0.08) / 0.6));
        c.copy(haze).lerp(horizon, t1);
        c.lerp(upper, Math.pow(t2, 0.7));
        c.lerp(zenith, Math.pow(Math.max(0, (y - 0.35) / 0.65), 1.2) * 0.85);
      } else {
        // Below the horizon: haze fading into a lawn / pavement bounce colour
        // (only seen by reflections and diffuse fill).
        const t = Math.min(1, -y / 0.25);
        c.copy(haze).lerp(ground, Math.pow(t, 0.6));
      }
      // Clouds: bright sunlit tops, soft blue-grey bellies.
      const cover = y > 0 ? cloudCover(x, y, z) : 0;
      if (cover > 0) {
        const shade = 0.78 + 0.22 * Math.min(1, cover * 1.6);
        cloud.setRGB(1.05 * shade, 1.04 * shade, 1.02 * shade);
        cloudBelly.setRGB(0.62, 0.68, 0.76);
        cloud.lerp(cloudBelly, Math.max(0, 0.55 - cover) * 0.6);
        c.lerp(cloud, Math.min(1, cover * 1.25));
      }
      // Sun: soft wide glow everywhere, a tight bright core for speculars.
      const cosSun = x * sun.x + y * sun.y + z * sun.z;
      const glow = Math.pow(Math.max(0, cosSun), 8) * 0.35 + Math.pow(Math.max(0, cosSun), 64) * 0.9;
      const core = cosSun > 0.9993 ? 30 : 0;
      const k = 1.0;
      const idx = (j * width + i) * 4;
      data[idx] = (c.r + glow * 1.0 + core) * k;
      data[idx + 1] = (c.g + glow * 0.93 + core * 0.95) * k;
      data[idx + 2] = (c.b + glow * 0.8 + core * 0.85) * k;
      data[idx + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Install the sky as background + PMREM environment. Returns a disposer.
 * The background copy has the sun core clipped so it does not bloom.
 */
export function installCampusSky(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  params: CampusSkyParams,
): () => void {
  const sky = createSkyTexture(params);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(sky).texture;
  pmrem.dispose();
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
