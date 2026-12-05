import * as THREE from 'three';
import { LIGHTING } from './lightingUniforms';

/**
 * Distant ridges around Nittany Valley (stylised, not survey data): Mount
 * Nittany rising east of the stadium, Tussey Ridge along the south-east and
 * Bald Eagle Ridge far to the north-west, plus gentle valley swells.
 *
 * The mesh is laid out at its true distance (kilometres away), but the vertex
 * shader pulls every vertex onto a 1500 m sphere around the camera along its
 * true direction. That keeps correct parallax and silhouette while staying
 * inside the camera's far plane. It draws first with no depth writes, so it
 * acts as part of the background behind every campus object.
 */

interface Ridge {
  /** Polyline in world metres (x east, z south). */
  line: Array<[number, number]>;
  height: number;
  halfWidth: number;
}

// Coordinates: Old Main near the origin, −Z is north.
export const RIDGES: Ridge[] = [
  // Mount Nittany: steep south-west nose by Lemont, ridge running north-east.
  { line: [[3600, -1900], [5200, -3300], [7600, -5600], [10500, -8200]], height: 285, halfWidth: 650 },
  // Tussey Ridge: long even crest south-east of town.
  { line: [[-16000, 9500], [-7000, 6200], [2500, 4300], [9000, 900], [15000, -4200]], height: 330, halfWidth: 1000 },
  // Bald Eagle Ridge: far and low to the north-west.
  { line: [[-24000, -1500], [-12000, -8500], [-2000, -12500], [9000, -18500]], height: 260, halfWidth: 1100 },
];

function segDistance(px: number, pz: number, a: [number, number], b: [number, number]): [number, number] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return [Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t)), t];
}

function noise2(x: number, z: number): number {
  const s = Math.sin(x * 0.00031 + 1.3) * Math.cos(z * 0.00027 - 0.4);
  const t = Math.sin(x * 0.00091 - z * 0.00067 + 2.1);
  const u = Math.sin(x * 0.0023 + z * 0.0019) * 0.35;
  return s * 0.6 + t * 0.4 + u * 0.25;
}

/** Height (m above the valley floor) of the distant terrain at x, z. */
export function horizonHeight(x: number, z: number): number {
  let h = 0;
  for (const ridge of RIDGES) {
    for (let i = 0; i + 1 < ridge.line.length; i++) {
      const [d, t] = segDistance(x, z, ridge.line[i]!, ridge.line[i + 1]!);
      const first = i === 0;
      const last = i + 2 === ridge.line.length;
      // Ends round off instead of stopping as a wall.
      const endFade = (first ? Math.min(1, t * 6 + 0.15) : 1) * (last ? Math.min(1, (1 - t) * 4 + 0.2) : 1);
      const crest = 1 + noise2(x * 2.3, z * 2.3) * 0.08;
      const profile = Math.exp(-((d / ridge.halfWidth) ** 2));
      h = Math.max(h, ridge.height * crest * profile * Math.min(1, endFade));
    }
  }
  // Rolling farmland in the valley.
  h += (noise2(x, z) * 0.5 + 0.5) * 28;
  return h;
}

export interface HorizonResult {
  object: THREE.Mesh;
  dispose: () => void;
}

export interface HorizonOptions {
  /** Campus terrain (clamped at its edge), continued outward by the far land. */
  nearGround?: (x: number, z: number) => number;
  /** Campus terrain rectangle; the far land blends in beyond it. */
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export function createHorizon(options: HorizonOptions = {}): HorizonResult {
  const b = options.bounds ?? { minX: -500, maxX: 850, minZ: -2000, maxZ: 300 };
  const near = options.nearGround ?? (() => 0);
  const centerX = (b.minX + b.maxX) / 2;
  const centerZ = (b.minZ + b.maxZ) / 2;
  const rings = 90;
  const segs = 320;
  const r0 = 150;
  const r1 = 26000;
  const positions = new Float32Array((rings + 1) * (segs + 1) * 3);
  const heights = new Float32Array((rings + 1) * (segs + 1));
  for (let j = 0; j <= rings; j++) {
    // Dense near the campus edge, sparse far out.
    const f = j / rings;
    const r = r0 + (r1 - r0) * Math.pow(f, 2.4);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = centerX + Math.cos(a) * r;
      const z = centerZ + Math.sin(a) * r;
      // Distance beyond the campus terrain: continue its edge height, then
      // ease into the valley and ridges.
      const ox = Math.max(b.minX - x, 0, x - b.maxX);
      const oz = Math.max(b.minZ - z, 0, z - b.maxZ);
      const out = Math.hypot(ox, oz);
      const w = Math.min(1, out / 2500);
      const blend = w * w * (3 - 2 * w);
      const far = horizonHeight(x, z);
      const h = near(x, z) * (1 - blend) + far * blend - 1.5;
      const k = j * (segs + 1) + i;
      positions.set([x, h, z], k * 3);
      heights[k] = far * blend;
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * (segs + 1) + i;
      const b = a + segs + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('terrainH', new THREE.BufferAttribute(heights, 1));
  geo.setIndex(index);
  geo.computeVertexNormals();

  const lin = (hex: number) => new THREE.Color(hex).convertSRGBToLinear();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uForest: { value: lin(0x3d5a36) },
      uField: { value: lin(0x6f9c48) },
      // Shared with the time-of-day system (lightingUniforms).
      uHaze: LIGHTING.uHaze,
      uSunDir: LIGHTING.uSunDir,
      uSunLight: LIGHTING.uSunLight,
      uAmbient: LIGHTING.uAmbient,
    },
    vertexShader: /* glsl */ `
attribute float terrainH;
varying vec3 vNormal;
varying float vDist;
varying float vH;
varying float vElev;
varying vec2 vWorld;
void main() {
  vec3 world = position;
  vWorld = position.xz;
  vec3 dir = world - cameraPosition;
  vDist = length(dir);
  vec3 n = dir / vDist;
  vElev = n.y;
  vNormal = normal;
  vH = terrainH;
  vec3 placed = cameraPosition + n * 1500.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(placed, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uForest;
uniform vec3 uField;
uniform vec3 uHaze;
uniform vec3 uSunDir;
uniform vec3 uSunLight;
uniform vec3 uAmbient;
varying vec3 vNormal;
varying float vDist;
varying float vH;
varying float vElev;
varying vec2 vWorld;
float cellHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 n = normalize(vNormal);
  float lambert = max(dot(n, uSunDir), 0.0);
  // Patchwork farm fields on the valley floor, woods on the ridges.
  vec2 cell = floor(vWorld / vec2(380.0, 260.0));
  float f = cellHash(cell);
  vec3 field = uField * mix(0.8, 1.15, f);
  field = mix(field, vec3(0.42, 0.36, 0.16), step(0.78, f) * 0.6);
  field = mix(field, uForest, step(0.9, cellHash(cell + 17.0)));
  vec3 base = mix(field, uForest, smoothstep(35.0, 110.0, vH));
  vec3 lit = base * (uAmbient + uSunLight * 0.8 * lambert);
  // Aerial perspective: distance haze, a little thicker at the horizon line.
  float haze = 1.0 - exp(-vDist / 7000.0);
  haze = clamp(haze * 0.85 + 0.1 + (1.0 - smoothstep(0.0, 0.02, vElev)) * 0.12, 0.0, 0.9);
  gl_FragColor = vec4(mix(lit, uHaze, haze), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'Horizon';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return {
    object: mesh,
    dispose: () => {
      geo.dispose();
      material.dispose();
    },
  };
}
