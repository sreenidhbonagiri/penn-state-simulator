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
  stoneMat.color.setHex(0xd8cfbc);
  stoneMat.roughness = 0.86;
  // Storefront glazing: the shared world-space curtain wall (mullions every
  // bay), not the single-window shader, which stretched one sash over 20 m.
  const glassMat = materials.walls.modern_glass.clone();
  glassMat.color.setHex(0x9aa7b0);
  // Clear-anodised frames, white sign band, blue-green standing-seam canopy
  // and navy patio umbrellas (Penn State Magazine / Wikimedia photos).
  const frameMat = materials.frame.clone();
  frameMat.color.setHex(0xdfe3e6);
  frameMat.metalness = 0.35;
  frameMat.roughness = 0.4;
  const signMat = materials.frame.clone();
  signMat.color.setHex(0xf1f3f4);
  const checkMat = materials.column.clone();
  checkMat.color.setHex(0x1e3a6e);
  const canopyMat = materials.roofs.metal.clone();
  canopyMat.color.setHex(0x5e9ea3);
  canopyMat.metalness = 0.45;
  canopyMat.roughness = 0.42;
  const umbrellaMat = new THREE.MeshStandardMaterial({ color: 0x1f3f86, roughness: 0.8, side: THREE.DoubleSide });
  const tableMat = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.55, metalness: 0.5 });

  const bayW = Math.min(22, Math.max(12, front.len * 0.7));
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, shadow = true) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    detailRoot.add(m);
    return m;
  };

  // Limestone base course and water table under the storefront.
  box(bayW + 2.5, 0.75, 0.5, stoneMat, 0, 0.375, 0.28);
  box(bayW + 2.7, 0.12, 0.62, stoneMat, 0, 0.78, 0.3);

  // Storefront: curtain glass from the base to the canopy, framed in metal,
  // with two pairs of glass doors left of centre.
  const storeTop = 4.3;
  const glass = box(bayW, storeTop - 0.84, 0.16, glassMat, 0, (storeTop + 0.84) / 2, 0.36, false);
  glass.name = 'CreameryStorefront';
  box(bayW + 0.2, 0.16, 0.3, frameMat, 0, storeTop, 0.42); // head
  box(bayW + 0.2, 0.12, 0.3, frameMat, 0, 0.9, 0.42); // sill
  for (const side of [-1, 1]) box(0.16, storeTop - 0.8, 0.3, frameMat, side * (bayW / 2), (storeTop + 0.8) / 2, 0.42);
  const doorX = -bayW * 0.18;
  for (const dx of [-1.15, 1.15]) {
    const cx = doorX + dx;
    // Pair of 1 m leaves: frame, push bars, a dark recess behind.
    box(2.1, 2.45, 0.1, tableMat, cx, 0.84 + 1.22, 0.3, false);
    box(2.2, 0.12, 0.2, frameMat, cx, 0.84 + 2.5, 0.48);
    for (const ex of [-1.05, 0, 1.05]) box(0.1, 2.5, 0.2, frameMat, cx + ex, 0.84 + 1.25, 0.48);
    for (const ex of [-0.5, 0.5]) box(0.7, 0.05, 0.08, frameMat, cx + ex, 0.84 + 1.05, 0.56);
  }

  // Sign band over the doors: white with navy lettering (drawn in code) and a
  // small navy/white check strip at its foot.
  const bandW = bayW * 0.62;
  const bandX = -bayW * 0.08;
  const band = box(bandW, 0.7, 0.14, signMat, bandX, 3.72, 0.5);
  band.name = 'CreamerySignBand';
  const checkCount = 16;
  const checkW = bandW / checkCount;
  for (let i = 0; i < checkCount; i++) {
    box(checkW, 0.16, 0.12, i % 2 === 0 ? checkMat : signMat, bandX - bandW / 2 + checkW * (i + 0.5), 3.29, 0.52, false);
  }

  // Standing-seam canopy, falling 0.35 m to the front, on slim round posts.
  const canopyD = 3.3;
  const canopyW = bayW * 0.92;
  const slope = 0.35 / canopyD;
  const canopy = new THREE.Group();
  canopy.position.set(0, storeTop + 0.35, 0.45);
  canopy.rotation.x = Math.atan(slope);
  detailRoot.add(canopy);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(canopyW, 0.1, canopyD), canopyMat);
  deck.position.set(0, 0, canopyD / 2);
  deck.castShadow = true;
  deck.name = 'CreameryCanopy';
  canopy.add(deck);
  for (let x = -canopyW / 2 + 0.25; x < canopyW / 2; x += 0.45) {
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.06, canopyD), canopyMat);
    seam.position.set(x, 0.08, canopyD / 2);
    canopy.add(seam);
  }
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(canopyW + 0.1, 0.28, 0.12), frameMat);
  fascia.position.set(0, -0.06, canopyD);
  canopy.add(fascia);
  const frontY = storeTop + 0.35 - 0.35;
  // Posts clear of the sign band so none crosses the lettering.
  for (const x of [-canopyW / 2 + 0.5, bandX + bandW / 2 + 1.0, canopyW / 2 - 0.5]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, frontY, 10), frameMat);
    post.position.set(x, frontY / 2, 0.45 + canopyD - 0.25);
    post.castShadow = true;
    detailRoot.add(post);
  }

  // Brick piers framing the bay so the glass breaks the mass.
  for (const side of [-1, 1]) box(1.1, 8.5, 0.7, brickMat, side * (bayW * 0.5 + 0.55), 4.25, 0.45);

  // Patio beside the entrance: navy umbrellas over dark metal tables.
  for (let i = 0; i < 4; i++) {
    const x = bayW * 0.5 + 3 + (i % 2) * 3.4;
    const z = 3.2 + Math.floor(i / 2) * 3.3;
    box(0.9, 0.05, 0.9, tableMat, x, 0.74, z);
    box(0.06, 0.74, 0.06, tableMat, x, 0.37, z, false);
    box(0.04, 1.6, 0.04, tableMat, x, 1.55, z, false);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(1.35, 0.45, 8, 1, true), umbrellaMat);
    shade.position.set(x, 2.45, z);
    shade.castShadow = true;
    detailRoot.add(shade);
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
  // Small entrance detail: drop it with façade detail beyond the reduced
  // architecture range (it was drawn from across campus, 14 calls for 1k triangles).
  for (const mesh of merged.meshes) {
    mesh.userData.detailRole = 'architectureReduced';
    group.add(mesh);
  }
  triangleEstimate += merged.triangleEstimate;

  // Lettering on the sign band (browser only: drawn on a canvas in code).
  const lettering = createSignLettering('BERKEY \u25AA CREAMERY', bandW * 0.94, 0.52);
  if (lettering) {
    lettering.position.set(front.midX, approachY, front.midZ);
    lettering.rotation.y = front.rotY;
    lettering.children[0]!.position.set(bandX, 3.72, 0.58);
    group.add(lettering);
  }

  const prevDispose = group.userData.disposeExtras as (() => void) | undefined;
  group.userData.disposeExtras = () => {
    prevDispose?.();
    brickMat.dispose();
    stoneMat.dispose();
    signMat.dispose();
    checkMat.dispose();
    glassMat.dispose();
    frameMat.dispose();
    canopyMat.dispose();
    umbrellaMat.dispose();
    tableMat.dispose();
    merged.dispose();
    lettering?.userData.dispose?.();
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

/** A plane carrying dark-navy capitals on transparent canvas, or null without a DOM. */
function createSignLettering(text: string, width: number, height: number): THREE.Group | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = Math.round((1024 * height) / width);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#1b2f5c';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(canvas.height * 0.62)}px Georgia, 'Times New Roman', serif`;
  // Letter-spaced capitals, as on the real band.
  const spaced = text.split('').join('\u200A');
  ctx.fillText(spaced, canvas.width / 2, canvas.height / 2 + 2, canvas.width * 0.98);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, depthWrite: false });
  const geo = new THREE.PlaneGeometry(width, height);
  const root = new THREE.Group();
  root.name = 'CreameryLettering';
  root.add(new THREE.Mesh(geo, mat));
  root.userData.dispose = () => {
    tex.dispose();
    mat.dispose();
    geo.dispose();
  };
  return root;
}
