import * as THREE from 'three';

/** Approach fog / key light — gentle depth separation for the Old Main walk. */
export function applyOldMainApproachAtmosphere(
  scene: THREE.Scene,
  sun: THREE.DirectionalLight,
  hemi: THREE.HemisphereLight,
): void {
  scene.background = new THREE.Color(0xa8c6e0);
  // Nearer fog so the portico lawn separates from far campus blocks.
  scene.fog = new THREE.Fog(0xb6cce4, 70, 320);
  hemi.color.set(0xf2f6fc);
  hemi.groundColor.set(0x6f8558);
  hemi.intensity = 1.08;
  sun.color.set(0xffe4c0);
  sun.intensity = 1.3;
  sun.shadow.radius = 2.8;
}
