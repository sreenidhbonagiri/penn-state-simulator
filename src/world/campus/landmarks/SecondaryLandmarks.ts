import * as THREE from 'three';
import type { WorldBuilding } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import type { BuildingStyle } from '../architecture/BuildingStyle';
import { createExtrudedMesh } from '../ringGeometry';
import {
  collectWallWindows,
  createCorniceMesh,
  type FacadeWindowSpec,
} from '../architecture/FacadeGenerator';
import { createRoofMesh } from '../architecture/RoofGenerator';

export interface StyledBuildingResult {
  group: THREE.Group;
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
}

/**
 * Enhanced extrusion for secondary landmarks (Schwab, Willard, HUB):
 * distinctive wall colors, cornice, optional pitched roof, denser windows.
 */
export function createStyledLandmarkBuilding(
  building: WorldBuilding,
  style: BuildingStyle,
  groundY: number,
  foundation: number,
  materials: ArchitectureMaterials,
  options?: { accentColor?: number; skipEntranceHint?: boolean },
): StyledBuildingResult {
  const group = new THREE.Group();
  group.name = building.name ?? building.id;
  let triangleEstimate = 0;

  const wallMat = materials.walls[style.id].clone();
  wallMat.color.setHex(options?.accentColor ?? style.wallColor);
  const roofMat =
    style.roofStyle === 'flat'
      ? materials.roofs.flat
      : style.roofStyle === 'hipped'
        ? materials.roofs.slate
        : materials.roofs.shingle;

  const minHeight = Math.max(0, building.minHeight ?? 0);
  const mesh = createExtrudedMesh(
    building.footprint,
    building.height + foundation,
    [wallMat, roofMat],
    {
      minHeight: minHeight + foundation,
      castShadow: true,
      receiveShadow: true,
    },
  );
  if (mesh) {
    mesh.position.y = groundY - foundation;
    group.add(mesh);
    const index = mesh.geometry.index;
    triangleEstimate += index
      ? Math.floor(index.count / 3)
      : Math.floor((mesh.geometry.getAttribute('position')?.count ?? 0) / 3);
  }

  const baseY = groundY + minHeight;
  const wallTopY = groundY + building.height;
  const cornice = createCorniceMesh(
    building.footprint,
    wallTopY,
    style.corniceHeight,
    materials.trim,
  );
  if (cornice) group.add(cornice);

  const roof = createRoofMesh(building.footprint, style, wallTopY, roofMat);
  if (roof.mesh) {
    group.add(roof.mesh);
  }

  if (!options?.skipEntranceHint) {
    addEntranceHint(group, building, baseY, materials);
  }

  const windowSpecs = collectWallWindows(building.footprint, style, {
    baseY,
    wallTopY,
    minWorldY: groundY,
  });

  group.userData.disposeExtras = () => {
    wallMat.dispose();
  };

  return { group, windowSpecs, triangleEstimate };
}

function addEntranceHint(
  group: THREE.Group,
  building: WorldBuilding,
  baseY: number,
  materials: ArchitectureMaterials,
): void {
  const ring = building.footprint.outer;
  if (ring.length < 2) return;
  let bestI = 0;
  let bestLen = 0;
  let bestMidZ = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    const midZ = (a[1]! + b[1]!) * 0.5;
    if (len > bestLen && midZ >= bestMidZ - 5) {
      bestLen = len;
      bestI = i;
      bestMidZ = midZ;
    }
  }
  const a = ring[bestI]!;
  const b = ring[(bestI + 1) % ring.length]!;
  const mx = (a[0]! + b[0]!) * 0.5;
  const mz = (a[1]! + b[1]!) * 0.5;
  const dx = b[0]! - a[0]!;
  const dz = b[1]! - a[1]!;
  const len = Math.hypot(dx, dz) || 1;
  // OSM rings are CW in local XZ → outward is left-of-edge.
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    area += p[0]! * q[1]! - q[0]! * p[1]!;
  }
  const sign = area >= 0 ? 1 : -1;
  const outX = sign * (dz / len);
  const outZ = sign * (-dx / len);
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 3.2, 0.35),
    materials.frame,
  );
  door.position.set(mx + outX * 0.3, baseY + 1.7, mz + outZ * 0.3);
  door.rotation.y = Math.atan2(outX, outZ);
  group.add(door);
}
