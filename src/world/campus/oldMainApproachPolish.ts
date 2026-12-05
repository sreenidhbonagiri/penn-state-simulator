import * as THREE from 'three';

/** Old Main lawn / approach bbox in local metres (spawn looks north at the portico). */
export const OLD_MAIN_APPROACH_BOUNDS = {
  minX: -35,
  maxX: 48,
  minZ: 8,
  maxZ: 95,
} as const;

function inApproach(x: number, z: number): boolean {
  const b = OLD_MAIN_APPROACH_BOUNDS;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

/** Cheap value hash in [0, 1). */
function hash2(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Local Old Main approach polish: restrained grass vertex variation inside the
 * lawn bbox only (terrain chunks + OSM grass/garden overlays). Outside the box
 * vertices keep the base lawn albedo. Own materials/geometry only — baked
 * world.json is untouched.
 */
export function polishOldMainApproachSurfaces(root: THREE.Object3D): void {
  const base = new THREE.Color(0x5c8748);
  const warm = new THREE.Color(0x6a9250);
  const cool = new THREE.Color(0x537a42);
  const scratch = new THREE.Color();

  const paintMesh = (mesh: THREE.Mesh, onlyInside: boolean) => {
    const pos = mesh.geometry.getAttribute('position');
    if (!pos) return;
    // Quick reject for terrain chunks that miss the approach bbox entirely.
    if (onlyInside) {
      const box = mesh.geometry.boundingBox;
      if (box) {
        const b = OLD_MAIN_APPROACH_BOUNDS;
        if (
          box.max.x < b.minX ||
          box.min.x > b.maxX ||
          box.max.z < b.minZ ||
          box.min.z > b.maxZ
        ) {
          return;
        }
      }
    }
    let colors = mesh.geometry.getAttribute('color') as THREE.BufferAttribute | null;
    if (!colors || colors.count !== pos.count) {
      colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
      // Default every vert to base lawn so unpainted regions stay green.
      for (let i = 0; i < pos.count; i++) {
        colors.setXYZ(i, base.r, base.g, base.b);
      }
      mesh.geometry.setAttribute('color', colors);
    }
    let touched = false;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (!inApproach(x, z)) {
        colors.setXYZ(i, base.r, base.g, base.b);
        continue;
      }
      touched = true;
      const h = hash2(x * 0.35, z * 0.35);
      const h2 = hash2(x * 1.1 + 3.1, z * 0.9 - 1.7);
      scratch.copy(base);
      scratch.lerp(h > 0.55 ? warm : cool, 0.28 + 0.2 * h2);
      // Large-scale soft patches so the lawn is not noisy at player height.
      const patch = hash2(x * 0.08, z * 0.08);
      scratch.multiplyScalar(0.92 + 0.14 * patch);
      colors.setXYZ(i, scratch.r, scratch.g, scratch.b);
    }
    if (!touched && onlyInside) return;
    colors.needsUpdate = true;
    const mat = mesh.material;
    if (!Array.isArray(mat) && mat instanceof THREE.MeshStandardMaterial) {
      // Clone so campus-wide shared materials are not forced into vertexColors.
      if (!mesh.userData.oldMainApproachMat) {
        const clone = mat.clone();
        clone.vertexColors = true;
        clone.color.set(base);
        clone.needsUpdate = true;
        mesh.material = clone;
        mesh.userData.oldMainApproachMat = clone;
      } else {
        mat.vertexColors = true;
        mat.color.set(base);
        mat.needsUpdate = true;
      }
    }
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.name === 'GrassAreas' || obj.name === 'GardenAreas') {
      paintMesh(obj, false);
      return;
    }
    // Terrain under the approach lawn — most of what the player actually walks on.
    if (obj.name.startsWith('TerrainChunk_')) {
      paintMesh(obj, true);
    }
  });
}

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
