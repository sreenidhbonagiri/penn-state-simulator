import * as THREE from 'three';
import type { WorldBuilding, WorldLandmark } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import type { BuildingStyle } from '../architecture/BuildingStyle';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import { createStyledLandmarkBuilding } from './SecondaryLandmarks';
import {
  mergePiecesByChunkMaterial,
  meshWorldToMergePieces,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

export interface CreameryBuildResult {
  group: THREE.Group;
  windowSpecs: ReturnType<typeof createStyledLandmarkBuilding>['windowSpecs'];
  triangleEstimate: number;
}

interface FrontEdge {
  midX: number;
  midZ: number;
  outX: number;
  outZ: number;
  dirX: number;
  dirZ: number;
  len: number;
  rotY: number;
}

/**
 * Erickson Food Science / Berkey Creamery: brick massing plus a south Curtin Rd
 * glass storefront, canopy, and sign band that read from the verified approach
 * near (68.7, −763.6). Details are static-merged by material + shadow. Collision
 * stays on the OSM footprint — glass/canopy sit proud of the solid.
 */
export function createCreameryLandmark(
  building: WorldBuilding,
  style: BuildingStyle,
  groundY: number,
  foundation: number,
  materials: ArchitectureMaterials,
  landmark?: WorldLandmark,
  sampleGround?: (x: number, z: number) => number,
): CreameryBuildResult {
  const styled = createStyledLandmarkBuilding(
    building,
    style,
    groundY,
    foundation,
    materials,
    { accentColor: 0xa86b52, skipEntranceHint: true },
  );
  const group = styled.group;
  group.name = 'LandmarkCreamery';
  let triangleEstimate = styled.triangleEstimate;

  const poiX = landmark?.x ?? 59.11;
  const poiZ = landmark?.z ?? -799.58;
  const front = findCreamerySouthEdge(building.footprint.outer, poiX, poiZ);
  const approachY = sampleGround
    ? sampleGround(front.midX + front.outX * 3, front.midZ + front.outZ * 3)
    : groundY + Math.max(0, building.minHeight ?? 0);

  const detailRoot = new THREE.Group();
  detailRoot.name = 'CreameryEntranceDetails';
  detailRoot.position.set(front.midX, approachY, front.midZ);
  detailRoot.rotation.y = front.rotY;

  const brickMat = materials.walls.modern_brick.clone();
  brickMat.color.setHex(0xa86b52);
  brickMat.roughness = 0.88;
  const stoneMat = materials.walls.historic_stone.clone();
  stoneMat.color.setHex(0xd4cbb8);
  stoneMat.roughness = 0.86;
  const glassMat = materials.glass;
  const frameMat = materials.frame;
  const signMat = frameMat.clone();
  signMat.color.setHex(0xe8eef5);
  const checkMat = materials.column.clone();
  checkMat.color.setHex(0x1e3a6e);

  const bayW = Math.min(22, Math.max(12, front.len * 0.7));

  // Light stone base course under the storefront (brick-to-glass contrast).
  const baseCourse = new THREE.Mesh(new THREE.BoxGeometry(bayW + 2.5, 1.1, 0.5), stoneMat);
  baseCourse.position.set(0, 0.55, 0.28);
  baseCourse.castShadow = true;
  baseCourse.receiveShadow = true;
  detailRoot.add(baseCourse);

  // Ground-floor glass storefront + doors.
  const storefront = new THREE.Mesh(new THREE.BoxGeometry(bayW, 3.6, 0.28), glassMat);
  storefront.position.set(0, 2.85, 0.35);
  storefront.name = 'CreameryStorefront';
  detailRoot.add(storefront);

  const door = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.2, 0.22), glassMat);
  door.position.set(-bayW * 0.22, 2.7, 0.5);
  door.name = 'CreameryDoor';
  detailRoot.add(door);

  // Thin metal canopy (Curtin Rd entrance cue).
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.9, 0.18, 2.8), frameMat);
  canopy.position.set(0, 4.55, 1.55);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  canopy.name = 'CreameryCanopy';
  detailRoot.add(canopy);

  // Blue canopy edge strip.
  const canopyEdge = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.9, 0.08, 0.12), checkMat);
  canopyEdge.position.set(0, 4.68, 2.9);
  detailRoot.add(canopyEdge);

  // Simple tension-rod stand-ins (diagonal boxes) + posts outside the solid.
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.3, 0.16), frameMat);
    post.position.set(side * (bayW * 0.28), 2.15, 2.4);
    post.castShadow = true;
    detailRoot.add(post);

    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.2, 0.08), frameMat);
    rod.position.set(side * (bayW * 0.2), 5.6, 0.9);
    rod.rotation.x = -0.55;
    detailRoot.add(rod);
  }

  // Sign band + navy/white checkered strip (reads as BERKEY CREAMERY at distance).
  const signBand = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.62, 0.85, 0.16), signMat);
  signBand.position.set(-bayW * 0.08, 4.2, 0.48);
  signBand.name = 'CreamerySignBand';
  detailRoot.add(signBand);
  const checkCount = 10;
  const checkW = (bayW * 0.62) / checkCount;
  for (let i = 0; i < checkCount; i++) {
    const mat = i % 2 === 0 ? checkMat : signMat;
    const cell = new THREE.Mesh(new THREE.BoxGeometry(checkW * 0.92, 0.28, 0.14), mat);
    cell.position.set(
      -bayW * 0.08 - bayW * 0.31 + checkW * (i + 0.5),
      3.65,
      0.52,
    );
    detailRoot.add(cell);
  }

  // Brick pier returns so the glass bay breaks the mass.
  for (const side of [-1, 1]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(1.1, 8.5, 0.7), brickMat);
    pier.position.set(side * (bayW * 0.5 + 0.4), 4.4, 0.45);
    pier.castShadow = true;
    detailRoot.add(pier);
  }

  group.add(detailRoot);
  detailRoot.updateMatrixWorld(true);

  const chunkKey = primaryChunkKeyForRing(building.footprint.outer);
  const pieces: ChunkMergePiece[] = [];
  detailRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    pieces.push(...meshWorldToMergePieces(obj, chunkKey));
  });
  const merged = mergePiecesByChunkMaterial(pieces, 'CreameryEntrance', {
    groupByShadow: true,
  });
  group.remove(detailRoot);
  const seen = new Set<THREE.BufferGeometry>();
  detailRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (seen.has(obj.geometry)) return;
    seen.add(obj.geometry);
    obj.geometry.dispose();
  });
  for (const mesh of merged.meshes) group.add(mesh);
  triangleEstimate += merged.triangleEstimate;

  const prevDispose = group.userData.disposeExtras as (() => void) | undefined;
  group.userData.disposeExtras = () => {
    prevDispose?.();
    brickMat.dispose();
    stoneMat.dispose();
    signMat.dispose();
    checkMat.dispose();
    merged.dispose();
  };

  // Drop the ground-floor windows that sit on the storefront plane so the
  // glass reads cleanly; upper floors keep theirs (a blank wall above the
  // shop read as a windowless warehouse).
  const plane = front.midX * front.outX + front.midZ * front.outZ;
  const storefrontTop = approachY + 5.2;
  const windowSpecs = styled.windowSpecs.filter((w) => {
    const along = w.x * front.outX + w.z * front.outZ;
    const alongDir =
      (w.x - front.midX) * front.dirX + (w.z - front.midZ) * front.dirZ;
    if (Math.abs(alongDir) < bayW * 0.55 && along > plane - 1.5 && w.y < storefrontTop) return false;
    return true;
  });

  return { group, windowSpecs, triangleEstimate };
}

function findCreamerySouthEdge(
  ring: number[][],
  poiX: number,
  poiZ: number,
): FrontEdge {
  const area = ringSignedAreaXZ(ring);
  const sign = area >= 0 ? 1 : -1;
  // Verified south approach — prefer the SE diagonal wall visible from here.
  const approachX = 68.7;
  const approachZ = -763.6;
  let best: FrontEdge | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const len = Math.hypot(dx, dz);
    if (len < 10) continue;
    const dirX = dx / len;
    const dirZ = dz / len;
    const outX = sign * (dz / len);
    const outZ = sign * (-dx / len);
    // Curtin Rd / creamery storefront faces south (+Z) / SE.
    if (outZ < 0.4) continue;
    const midX = (a[0]! + b[0]!) * 0.5;
    const midZ = (a[1]! + b[1]!) * 0.5;
    const toAx = approachX - midX;
    const toAz = approachZ - midZ;
    const distA = Math.hypot(toAx, toAz);
    const facingApproach = distA > 1e-3 ? (outX * toAx + outZ * toAz) / distA : 0;
    const distPoi = Math.hypot(midX - poiX, midZ - poiZ);
    // Prefer long edges that face the walk and sit near the approach.
    const score =
      len * 0.35 + facingApproach * 40 - distA * 0.9 - distPoi * 0.15;
    if (score > bestScore) {
      bestScore = score;
      best = {
        midX,
        midZ,
        outX,
        outZ,
        dirX,
        dirZ,
        len,
        rotY: Math.atan2(outX, outZ),
      };
    }
  }

  if (!best) {
    return {
      midX: 62.5,
      midZ: -785.8,
      outX: 0.79,
      outZ: 0.61,
      dirX: -0.61,
      dirZ: 0.79,
      len: 32,
      rotY: Math.atan2(0.79, 0.61),
    };
  }
  return best;
}
