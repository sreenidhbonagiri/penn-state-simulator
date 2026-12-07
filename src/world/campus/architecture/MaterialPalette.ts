import * as THREE from 'three';
import type { ArchitecturalStyleId } from './BuildingStyle';
import { applyFacadeDetail, applyWindowGlass, type FacadeKind } from '../../facadeDetail';

export interface ArchitectureMaterials {
  walls: Record<ArchitecturalStyleId, THREE.MeshStandardMaterial>;
  roofs: {
    flat: THREE.MeshStandardMaterial;
    shingle: THREE.MeshStandardMaterial;
    metal: THREE.MeshStandardMaterial;
    slate: THREE.MeshStandardMaterial;
    /** Parking deck slab (sealed concrete, lighter than a membrane). */
    deck: THREE.MeshStandardMaterial;
    /** Rooftop units and penthouses (painted sheet metal, matte). */
    equipment: THREE.MeshStandardMaterial;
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
    deck: new THREE.MeshStandardMaterial({
      color: 0x8f8c86,
      roughness: 0.93,
      metalness: 0.02,
    }),
    equipment: new THREE.MeshStandardMaterial({
      color: 0x9c9e9a,
      roughness: 0.62,
      metalness: 0.08,
    }),
  };

  // Physically based glass: dark interior + Fresnel sky reflection from the
  // scene environment map; frames, sash rails and blinds come from the shader.
  const glass = new THREE.MeshStandardMaterial({
    color: 0x10161c,
    roughness: 0.06,
    metalness: 0.35,
    envMapIntensity: 1.25,
    // Base emissive stays black; the shader adds the occasional lit room.
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 1,
    side: THREE.DoubleSide,
  });
  applyWindowGlass(glass);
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

  // Shared procedural PBR detail (wall-aligned world space, batch-safe).
  const wallKinds: Record<ArchitecturalStyleId, FacadeKind> = {
    historic_stone: 'limestone',
    historic_brick: 'brick',
    modern_brick: 'brick',
    modern_glass: 'curtain',
    residential: 'brick',
    utility: 'concrete',
  };
  for (const [id, mat] of Object.entries(walls) as Array<[ArchitecturalStyleId, THREE.MeshStandardMaterial]>) {
    applyFacadeDetail(mat, wallKinds[id]);
  }
  walls.modern_glass.metalness = 0.45;
  walls.modern_glass.roughness = 0.3;
  applyFacadeDetail(roofs.flat, 'membrane');
  applyFacadeDetail(roofs.shingle, 'shingle');
  applyFacadeDetail(roofs.slate, 'slate');
  applyFacadeDetail(roofs.metal, 'metal');
  applyFacadeDetail(roofs.deck, 'membrane');
  applyFacadeDetail(trim, 'smooth');
  applyFacadeDetail(column, 'smooth');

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
