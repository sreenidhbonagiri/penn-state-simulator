import * as THREE from 'three';
import type { ArchitecturalStyleId } from './BuildingStyle';

export interface ArchitectureMaterials {
  walls: Record<ArchitecturalStyleId, THREE.MeshStandardMaterial>;
  roofs: {
    flat: THREE.MeshStandardMaterial;
    shingle: THREE.MeshStandardMaterial;
    metal: THREE.MeshStandardMaterial;
    slate: THREE.MeshStandardMaterial;
  };
  glass: THREE.MeshStandardMaterial;
  frame: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  column: THREE.MeshStandardMaterial;
  clockFace: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createArchitectureMaterials(): ArchitectureMaterials {
  const walls: ArchitectureMaterials['walls'] = {
    historic_stone: new THREE.MeshStandardMaterial({
      // Warm limestone so Old Main reads against lawn/sky without washing out.
      color: 0xe8d4b4,
      roughness: 0.82,
      metalness: 0.025,
    }),
    historic_brick: new THREE.MeshStandardMaterial({
      // Match STYLE_CATALOG historic_brick wallColor (warm buff academic brick).
      color: 0xb8956e,
      roughness: 0.9,
      metalness: 0.02,
    }),
    modern_brick: new THREE.MeshStandardMaterial({
      color: 0x8f6a52,
      roughness: 0.88,
      metalness: 0.03,
    }),
    modern_glass: new THREE.MeshStandardMaterial({
      color: 0xb8c2ca,
      roughness: 0.48,
      metalness: 0.2,
    }),
    residential: new THREE.MeshStandardMaterial({
      color: 0xccb89e,
      roughness: 0.88,
      metalness: 0.02,
    }),
    utility: new THREE.MeshStandardMaterial({
      color: 0x8e8b85,
      roughness: 0.93,
      metalness: 0.04,
    }),
  };

  const roofs = {
    flat: new THREE.MeshStandardMaterial({
      color: 0x5a5652,
      roughness: 0.9,
      metalness: 0.05,
    }),
    shingle: new THREE.MeshStandardMaterial({
      color: 0x5c4238,
      roughness: 0.88,
      metalness: 0.04,
    }),
    metal: new THREE.MeshStandardMaterial({
      color: 0x6e7580,
      roughness: 0.5,
      metalness: 0.35,
    }),
    slate: new THREE.MeshStandardMaterial({
      color: 0x3f4550,
      roughness: 0.84,
      metalness: 0.08,
    }),
  };

  // Cool dark glass so panes read against both limestone and brick walls.
  const glass = new THREE.MeshStandardMaterial({
    color: 0x0e1824,
    roughness: 0.28,
    metalness: 0.25,
    emissive: new THREE.Color(0x1a3048),
    emissiveIntensity: 0.55,
    side: THREE.DoubleSide,
  });
  const frame = new THREE.MeshStandardMaterial({
    color: 0xf2ece4,
    roughness: 0.62,
    metalness: 0.05,
  });
  const trim = new THREE.MeshStandardMaterial({
    color: 0xf0e4d0,
    roughness: 0.74,
    metalness: 0.035,
  });
  const column = new THREE.MeshStandardMaterial({
    color: 0xf7efdf,
    roughness: 0.68,
    metalness: 0.03,
  });
  const clockFace = new THREE.MeshStandardMaterial({
    color: 0xfffaf0,
    roughness: 0.45,
    metalness: 0.02,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.18,
    side: THREE.DoubleSide,
  });

  return {
    walls,
    roofs,
    glass,
    frame,
    trim,
    column,
    clockFace,
    dispose() {
      for (const mat of Object.values(walls)) mat.dispose();
      for (const mat of Object.values(roofs)) mat.dispose();
      glass.dispose();
      frame.dispose();
      trim.dispose();
      column.dispose();
      clockFace.dispose();
    },
  };
}
