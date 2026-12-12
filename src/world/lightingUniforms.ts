import * as THREE from 'three';

/**
 * Lighting values every custom shader reads, updated once per time-of-day
 * change (see timeOfDay.ts). Shared uniform objects: a shader that puts one of
 * these in its uniforms sees updates with no recompile.
 */
export const LIGHTING = {
  /** World-space feet, with a negative radius when the student is offstage. */
  uFootContact: { value: new THREE.Vector4(0, 0, 0, -1) },
  /** 0 day .. 1 night: lit windows, lamps, stars. */
  uNight: { value: 0 },
  /** Horizon colour (linear) for meshes that fog themselves, e.g. the far horizon. */
  uHaze: { value: new THREE.Color(0xc4d3df).convertSRGBToLinear() },
  /** Unit vector toward the sun (or the moon at night). */
  uSunDir: { value: new THREE.Vector3(70, 80, 55).normalize() },
  /** Sun colour times intensity, for self-lit meshes (linear). */
  uSunLight: { value: new THREE.Color(1, 0.95, 0.88) },
  /** Ambient (sky) light for self-lit meshes (linear). */
  uAmbient: { value: new THREE.Color(0.55, 0.6, 0.68) },
};

/**
 * Painterly two-tone direct light for every lit three.js material: a tight
 * terminator instead of a long cosine falloff, so a sunlit face reads as one
 * even tone and walls step down only slightly as they turn from the sun.
 * Shade then comes from the sky's fill alone, which is the surface colour times
 * a cool sky colour: it keeps its hue (red brick stays red, grass stays green).
 */
let patched = false;
export function installTwoToneLighting(): void {
  if (patched) return;
  patched = true;
  const tone = (n: string) => `float ndlRaw = dot( ${n}, directLight.direction );
	float dotNL = smoothstep( -0.04, 0.14, ndlRaw ) * mix( 0.8, 1.0, saturate( ndlRaw * 1.6 ) );`;
  const line = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  // Only RE_Direct uses this exact line (whitespace differs between builds,
  // so match the line, not its surroundings).
  const physSrc = chunks.lights_physical_pars_fragment!;
  if (physSrc.includes(line)) {
    chunks.lights_physical_pars_fragment = physSrc.replace(line, tone('geometryNormal'));
  }
  const lamSrc = chunks.lights_lambert_pars_fragment!;
  if (lamSrc.includes(line)) {
    chunks.lights_lambert_pars_fragment = lamSrc.replace(line, tone('geometryNormal'));
  }
}
