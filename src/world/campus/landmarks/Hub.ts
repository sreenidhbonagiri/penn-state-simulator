import * as THREE from 'three';
import type { WorldBuilding } from '../../../data/WorldData';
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

export interface HubBuildResult {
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
 * HUB–Robeson: styled massing plus a southwest glass entrance bay that reads
 * from the walk (Commons west-entrance / west-side views). Details are
 * static-merged by material + shadow like Old Main. Collision stays on the OSM
 * footprint — canopy/glass are visual only and sit outside the solid.
 */
export function createHubLandmark(
  building: WorldBuilding,
  style: BuildingStyle,
  groundY: number,
  foundation: number,
  materials: ArchitectureMaterials,
  sampleGround?: (x: number, z: number) => number,
): HubBuildResult {
  const styled = createStyledLandmarkBuilding(
    building,
    style,
    groundY,
    foundation,
    materials,
    { accentColor: 0x9b735c, skipEntranceHint: true },
  );
  const group = styled.group;
  group.name = 'LandmarkHub';
  let triangleEstimate = styled.triangleEstimate;

  const front = findSouthwestApproachEdge(building.footprint.outer);
  // Seat the entrance on lawn height at the approach face (not footprint-min).
  const approachY = sampleGround
    ? sampleGround(front.midX + front.outX * 2.5, front.midZ + front.outZ * 2.5)
    : groundY + Math.max(0, building.minHeight ?? 0);
  const detailRoot = new THREE.Group();
  detailRoot.name = 'HubEntranceDetails';
  detailRoot.position.set(front.midX, approachY, front.midZ);
  detailRoot.rotation.y = front.rotY;

  const brickMat = materials.walls.modern_brick.clone();
  brickMat.color.setHex(0x9b735c);
  brickMat.roughness = 0.88;
  const stoneMat = materials.walls.historic_stone.clone();
  stoneMat.color.setHex(0xc9c2b4);
  stoneMat.roughness = 0.86;
  const glassMat = materials.glass;
  const frameMat = materials.frame;

  // Glass curtain + doors proud of the OSM face (collision stays on footprint).
  const bayW = Math.min(14, front.len * 0.55);
  // Curtain wall: shared world-space mullion/spandrel material (one big pane
  // with the per-window glass shader read as a pale slab).
  const curtain = new THREE.Mesh(new THREE.BoxGeometry(bayW, 9.2, 0.28), materials.walls.modern_glass);
  curtain.position.set(0, 5.0, 0.22);
  curtain.name = 'HubGlassCurtain';
  detailRoot.add(curtain);

  const door = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.4, 0.22), glassMat);
  door.position.set(0, 1.75, 0.4);
  door.name = 'HubDoor';
  detailRoot.add(door);

  // Flat canopy over the doors (west-side entrance cue).
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.85, 0.28, 2.4), frameMat);
  canopy.position.set(0, 3.7, 1.35);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  canopy.name = 'HubCanopy';
  detailRoot.add(canopy);

  // Thin canopy posts — outside the solid so they never imply a blocked walk.
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.5, 0.22), frameMat);
    post.position.set(side * (bayW * 0.32), 1.75, 2.15);
    post.castShadow = true;
    detailRoot.add(post);
  }

  // Sign band above canopy (paint-scale lettering is a dark strip).
  const sign = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.7, 0.55, 0.18), frameMat);
  sign.position.set(0, 4.55, 0.35);
  sign.name = 'HubSignBand';
  detailRoot.add(sign);

  // Light stone cheek on the west side of the bay for material contrast.
  const stoneCheek = new THREE.Mesh(new THREE.BoxGeometry(4.2, 11.5, 0.45), stoneMat);
  stoneCheek.position.set(-bayW * 0.5 - 2.3, 5.8, 0.28);
  stoneCheek.castShadow = true;
  stoneCheek.receiveShadow = true;
  stoneCheek.name = 'HubStoneCheek';
  detailRoot.add(stoneCheek);

  // Brick return on the opposite side so the bay reads as a break in the mass.
  const brickReturn = new THREE.Mesh(new THREE.BoxGeometry(0.55, 10.5, 1.2), brickMat);
  brickReturn.position.set(bayW * 0.5 + 0.25, 5.3, 0.55);
  brickReturn.castShadow = true;
  detailRoot.add(brickReturn);

  // Ground-floor storefront strip flanking the doors.
  for (const side of [-1, 1]) {
    const store = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.28, 2.6, 0.2), glassMat);
    store.position.set(side * (bayW * 0.32), 1.5, 0.35);
    detailRoot.add(store);
  }

  group.add(detailRoot);
  detailRoot.updateMatrixWorld(true);

  const chunkKey = primaryChunkKeyForRing(building.footprint.outer);
  const pieces: ChunkMergePiece[] = [];
  detailRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    pieces.push(...meshWorldToMergePieces(obj, chunkKey));
  });
  const merged = mergePiecesByChunkMaterial(pieces, 'HubEntrance', {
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
    merged.dispose();
  };

  // Keep outline windows that are not on the entrance bay face.
  const plane = front.midX * front.outX + front.midZ * front.outZ;
  const windowSpecs = styled.windowSpecs.filter((w) => {
    const along = w.x * front.outX + w.z * front.outZ;
    return along < plane - 0.8;
  });

  return { group, windowSpecs, triangleEstimate };
}

function findSouthwestApproachEdge(ring: number[][]): FrontEdge {
  const area = ringSignedAreaXZ(ring);
  const sign = area >= 0 ? 1 : -1;
  let best: FrontEdge | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const len = Math.hypot(dx, dz);
    if (len < 8) continue;
    const dirX = dx / len;
    const dirZ = dz / len;
    const outX = sign * (dz / len);
    const outZ = sign * (-dx / len);
    // Prefer faces that look southwest (toward the walk from Old Main / Pollock).
    if (outZ < 0.25 || outX > 0.15) continue;
    const midX = (a[0]! + b[0]!) * 0.5;
    const midZ = (a[1]! + b[1]!) * 0.5;
    const sw = -outX + outZ;
    const score = len * sw * (1 + midZ * 0.01) - midX * 0.02;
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
      midX: 94,
      midZ: -131,
      outX: -0.7,
      outZ: 0.7,
      dirX: 0.7,
      dirZ: 0.7,
      len: 16,
      rotY: Math.atan2(-0.7, 0.7),
    };
  }
  return best;
}
