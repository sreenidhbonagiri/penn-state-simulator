import * as THREE from 'three';
import type { RingPolygon, WorldBuilding, WorldLandmark } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import { createExtrudedMesh } from '../ringGeometry';
import { collectWallWindows, ringSignedAreaXZ, type FacadeWindowSpec } from '../architecture/FacadeGenerator';
import { STYLE_CATALOG } from '../architecture/StyleRegistry';
import {
  mergePiecesByChunkMaterial,
  meshWorldToMergePieces,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

export interface OldMainBuildResult {
  group: THREE.Group;
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
  replacedIds: string[];
}

interface FrontEdge {
  midX: number;
  midZ: number;
  dirX: number;
  dirZ: number;
  outX: number;
  outZ: number;
  len: number;
  rotY: number;
}

/**
 * Recognizable procedural Old Main. Portico is aligned to the OSM south facade
 * edge (not forced axis-aligned), so aerial views match the footprint.
 */
export function createOldMainLandmark(
  outline: WorldBuilding,
  landmark: WorldLandmark | undefined,
  groundY: number,
  materials: ArchitectureMaterials,
  sampleGround?: (x: number, z: number) => number,
): OldMainBuildResult {
  const group = new THREE.Group();
  group.name = 'LandmarkOldMain';
  // Include the OSM `building=steps` plinth in front of Old Main so the
  // batched extrusion does not cover our readable stair flight.
  const replacedIds = [outline.id, 'w387468599'];
  let triangleEstimate = 0;

  const wallMat = materials.walls.historic_stone;
  // Darker fieldstone for the wings so the light portico limestone reads clearly.
  const wingMat = wallMat.clone();
  wingMat.color.setHex(0xc4a882);
  wingMat.roughness = 0.9;
  const roofMat = materials.roofs.slate;
  const columnMat = materials.column;
  const trimMat = materials.trim;

  const b = boundsOf(outline.footprint);
  const cx = landmark?.x ?? (b.minX + b.maxX) * 0.5;
  const cz = landmark?.z ?? (b.minZ + b.maxZ) * 0.5;
  const front = findSouthFrontEdge(outline.footprint, cx, cz);

  // Pull the visual south face behind the colonnade so the extruded OSM
  // plinth edge does not fill the portico as a flat slab (collision unchanged).
  const porticoInset = 2.6;
  const visualFootprint: RingPolygon = {
    outer: insetFrontEdge(outline.footprint.outer, front, porticoInset),
    holes: outline.footprint.holes,
  };

  const mainHeight = 15.5;
  const body = createExtrudedMesh(visualFootprint, mainHeight, [wingMat, roofMat], {
    castShadow: true,
    receiveShadow: true,
  });
  if (body) {
    body.position.y = groundY;
    body.name = 'OldMainBody';
    group.add(body);
    triangleEstimate += estimateTris(body);
  }
  // Tower on the central mass, slightly toward the lawn along facade outward.
  const towerZ = cz + front.outZ * 2.2;
  const towerX = cx + front.outX * 0.5;

  const roofCap = createExtrudedMesh(
    visualFootprint,
    0.7,
    [roofMat, roofMat],
    { castShadow: true, receiveShadow: true },
  );
  if (roofCap) {
    roofCap.position.y = groundY + mainHeight - 0.05;
    roofCap.name = 'OldMainRoofCap';
    group.add(roofCap);
  }

  const towerBaseY = groundY + mainHeight - 0.4;
  const shaftW = 7.6;
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(shaftW, 20, shaftW), wallMat);
  shaft.position.set(towerX, towerBaseY + 10, towerZ);
  shaft.rotation.y = front.rotY;
  shaft.castShadow = true;
  shaft.receiveShadow = true;
  shaft.name = 'OldMainTower';
  group.add(shaft);
  triangleEstimate += 12;

  const belt = new THREE.Mesh(
    new THREE.BoxGeometry(shaftW + 1.4, 0.55, shaftW + 1.4),
    trimMat,
  );
  belt.position.set(towerX, towerBaseY + 17.6, towerZ);
  belt.rotation.y = front.rotY;
  belt.castShadow = true;
  group.add(belt);

  // Clock stage with recessed faces so dials are not clipped by limestone.
  // Stage center Y=21.4, half-height 2.8 → top at towerBaseY+24.2.
  const clockStage = new THREE.Mesh(new THREE.BoxGeometry(6.0, 5.6, 6.0), wallMat);
  clockStage.position.set(towerX, towerBaseY + 21.4, towerZ);
  clockStage.rotation.y = front.rotY;
  clockStage.castShadow = true;
  clockStage.name = 'OldMainClockStage';
  group.add(clockStage);

  // Solid limestone plug from stage top through dome equator — eliminates sky seams.
  // Wider than the dome radius so no corner/rim can silhouette against the sky.
  const plug = new THREE.Mesh(new THREE.BoxGeometry(6.6, 3.2, 6.6), wallMat);
  plug.position.set(towerX, towerBaseY + 25.8, towerZ);
  plug.rotation.y = front.rotY;
  plug.castShadow = true;
  plug.name = 'OldMainDomeDrum';
  group.add(plug);

  const drum = new THREE.Mesh(
    new THREE.CylinderGeometry(3.25, 3.3, 1.4, 20),
    wallMat,
  );
  drum.position.set(towerX, towerBaseY + 26.7, towerZ);
  drum.castShadow = true;
  group.add(drum);

  // Cap seals the open hemisphere equator so sky cannot show through the rim.
  const domeCap = new THREE.Mesh(new THREE.CircleGeometry(3.35, 24), wallMat);
  domeCap.rotation.x = -Math.PI / 2;
  domeCap.position.set(towerX, towerBaseY + 27.15, towerZ);
  domeCap.castShadow = true;
  group.add(domeCap);

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(3.25, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
    wallMat,
  );
  // Slightly past hemisphere so the skirt overlaps the plug/cap.
  dome.position.set(towerX, towerBaseY + 27.15, towerZ);
  dome.castShadow = true;
  dome.name = 'OldMainDome';
  group.add(dome);

  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 2.4, 10), trimMat);
  lantern.position.set(towerX, towerBaseY + 29.7, towerZ);
  lantern.castShadow = true;
  group.add(lantern);

  const finial = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 8), roofMat);
  finial.position.set(towerX, towerBaseY + 31.6, towerZ);
  finial.castShadow = true;
  group.add(finial);

  const clockOffset = 3.15;
  const clockR = 1.35;
  // Center dial on the stage face so the lower arc clears the stage bottom edge.
  const clockY = towerBaseY + 21.55;
  const faceGeo = new THREE.CircleGeometry(clockR, 32);
  const rimGeo = new THREE.TorusGeometry(clockR * 0.98, 0.07, 8, 32);
  const handMat = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
  group.userData.disposeClockHands = () => handMat.dispose();

  const faceDirs: Array<[number, number, number]> = [
    [front.outX, front.outZ, front.rotY],
    [-front.outX, -front.outZ, front.rotY + Math.PI],
    [front.dirX, front.dirZ, front.rotY + Math.PI / 2],
    [-front.dirX, -front.dirZ, front.rotY - Math.PI / 2],
  ];

  for (const [fx, fz, rotY] of faceDirs) {
    const px = towerX + fx * clockOffset;
    const pz = towerZ + fz * clockOffset;
    const face = new THREE.Mesh(faceGeo, materials.clockFace);
    face.position.set(px, clockY, pz);
    face.rotation.y = rotY;
    face.name = 'OldMainClockFace';
    group.add(face);

    const rim = new THREE.Mesh(rimGeo, handMat);
    rim.position.set(px + fx * 0.04, clockY, pz + fz * 0.04);
    rim.rotation.y = rotY;
    group.add(rim);

    const hour = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.0, 0.09), handMat);
    hour.position.set(px + fx * 0.08, clockY + 0.22, pz + fz * 0.08);
    hour.rotation.y = rotY;
    hour.rotation.z = -0.45;
    group.add(hour);

    const minute = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.08), handMat);
    minute.position.set(px + fx * 0.09, clockY + 0.02, pz + fz * 0.09);
    minute.rotation.y = rotY;
    minute.rotation.z = 1.05;
    group.add(minute);

    for (let t = 0; t < 12; t++) {
      const ang = (t / 12) * Math.PI * 2;
      const tick = new THREE.Mesh(
        new THREE.BoxGeometry(t % 3 === 0 ? 0.12 : 0.08, t % 3 === 0 ? 0.32 : 0.22, 0.06),
        handMat,
      );
      const localX = Math.sin(ang) * clockR * 0.78;
      const localY = Math.cos(ang) * clockR * 0.78;
      tick.position.set(
        px + fx * 0.05 + Math.cos(rotY) * localX,
        clockY + localY,
        pz + fz * 0.05 - Math.sin(rotY) * localX,
      );
      tick.rotation.y = rotY;
      tick.rotation.z = -ang;
      group.add(tick);
    }
  }

  // --- Portico aligned to south facade edge ---
  // Stair base follows the lawn at the front edge (not footprint-min groundY),
  // otherwise the flight sits buried and reads as a single slab.
  const frontGroundY = sampleGround
    ? sampleGround(front.midX + front.outX * 3.5, front.midZ + front.outZ * 3.5)
    : groundY + 0.05;
  const triBeforePortico = triangleEstimate;
  const porticoGroup = new THREE.Group();
  porticoGroup.name = 'OldMainPortico';
  porticoGroup.position.set(front.midX, frontGroundY, front.midZ);
  porticoGroup.rotation.y = front.rotY;

  // Readable stair flights + cheek walls. Sized to the OSM `building=steps`
  // plinth (kept in collision) so the blocked approach matches visible stone —
  // no invisible wall in front of the flight, and no fake open door route.
  const stairRise = 0.22;
  const stairRun = 0.92;
  const stairCount = 8;
  const stairBottomZ = 7.6; // ≈ outer face of OSM steps collision
  const stairTopY = stairCount * stairRise;
  const stairs = new THREE.Group();
  stairs.name = 'OldMainStairs';
  // Full-height slabs from the lawn up to each tread — no coplanar tread/riser
  // pairs (which striped) and solid lower faces from the flanks.
  for (let step = 0; step < stairCount; step++) {
    const width = 15.5 - step * 0.15;
    const height = (step + 1) * stairRise;
    const solid = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, stairRun),
      trimMat,
    );
    // Local +Z is facade outward (toward lawn); steps climb inward toward columns.
    solid.position.set(0, height * 0.5, stairBottomZ - step * stairRun);
    solid.castShadow = true;
    solid.receiveShadow = true;
    solid.name = 'OldMainStairTread';
    stairs.add(solid);
    triangleEstimate += 12;
  }
  // Cheek walls flanking the flight (stop at the bottom tread — avoid a front slab).
  const cheekH = stairTopY + 0.4;
  const cheekDepth = stairCount * stairRun + 0.15;
  const cheekZ = stairBottomZ - (stairCount - 1) * stairRun * 0.5;
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.55, cheekH, cheekDepth), trimMat);
    cheek.position.set(side * 8.2, cheekH * 0.5, cheekZ);
    cheek.castShadow = true;
    cheek.receiveShadow = true;
    stairs.add(cheek);
    triangleEstimate += 12;
  }
  porticoGroup.add(stairs);

  // Narrow landing under the columns only — keep the stair flight readable out front.
  const landingZ = stairBottomZ - (stairCount - 0.5) * stairRun;
  const landing = new THREE.Mesh(new THREE.BoxGeometry(24.5, 0.35, 2.0), trimMat);
  landing.position.set(0, stairTopY + 0.175, Math.max(0.9, landingZ));
  landing.castShadow = true;
  landing.receiveShadow = true;
  landing.name = 'OldMainLanding';
  porticoGroup.add(landing);
  triangleEstimate += 12;

  const colBaseY = stairTopY + 0.35;
  const colGeo = new THREE.CylinderGeometry(0.5, 0.58, 9.4, 12);
  for (let i = 0; i < 8; i++) {
    const x = -12.25 + i * 3.5;
    const col = new THREE.Mesh(colGeo, columnMat);
    col.position.set(x, colBaseY + 4.7, 1.1);
    col.castShadow = true;
    col.name = 'OldMainColumn';
    porticoGroup.add(col);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.72, 0.3, 10), trimMat);
    base.position.set(x, colBaseY, 1.1);
    porticoGroup.add(base);
    const capital = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.52, 0.3, 10), trimMat);
    capital.position.set(x, colBaseY + 9.4, 1.1);
    porticoGroup.add(capital);
    triangleEstimate += 12 * 3;
  }

  const entablature = new THREE.Mesh(new THREE.BoxGeometry(29.2, 1.35, 5.4), trimMat);
  entablature.position.set(0, colBaseY + 9.75, 0.55);
  entablature.castShadow = true;
  entablature.name = 'OldMainEntablature';
  porticoGroup.add(entablature);

  // Light frieze strip on the entablature front (reads against darker wing stone).
  const frieze = new THREE.Mesh(new THREE.BoxGeometry(28.6, 0.7, 0.28), wallMat);
  frieze.position.set(0, colBaseY + 9.75, 0.55 + 2.55);
  frieze.name = 'OldMainFrieze';
  porticoGroup.add(frieze);
  triangleEstimate += 12;

  // Seat pediment flush on entablature top (no visible gap).
  const entTopY = colBaseY + 9.75 + 0.675;
  const pediment = new THREE.Mesh(createPedimentGeometry(29.4, 4.6, 5.4), trimMat);
  pediment.position.set(0, entTopY, 0.55);
  pediment.castShadow = true;
  pediment.name = 'OldMainPediment';
  porticoGroup.add(pediment);

  // Recessed limestone face behind the columns for portico depth.
  const recessDepth = 1.8;
  const southFacade = new THREE.Mesh(
    new THREE.BoxGeometry(27.5, mainHeight - 1.2, 0.55),
    wallMat,
  );
  southFacade.position.set(0, (mainHeight - 1.2) * 0.5 + 0.2, -recessDepth);
  southFacade.castShadow = true;
  southFacade.receiveShadow = true;
  southFacade.name = 'OldMainSouthFacade';
  porticoGroup.add(southFacade);

  // Three dark arched door openings recessed into the south face (visual only).
  // Keep them flush with the façade so they do not read as floating slabs.
  const doorMat = materials.glass;
  const archPositions = [-5.2, 0, 5.2];
  const doorZ = -recessDepth + 0.12;
  for (const ax of archPositions) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.6, 4.4, 0.22), doorMat);
    door.position.set(ax, colBaseY + 2.2, doorZ);
    door.name = 'OldMainDoor';
    porticoGroup.add(door);
    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(1.3, 1.3, 0.22, 12, 1, false, 0, Math.PI),
      doorMat,
    );
    arch.rotation.z = Math.PI / 2;
    arch.rotation.y = Math.PI / 2;
    arch.position.set(ax, colBaseY + 4.4, doorZ);
    porticoGroup.add(arch);
    triangleEstimate += 12 + 24;
  }

  // Side returns so the recess reads as a volume, not a flat painted wall.
  for (const side of [-1, 1]) {
    const ret = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, mainHeight - 1.2, recessDepth + 0.4),
      wallMat,
    );
    ret.position.set(side * 13.5, (mainHeight - 1.2) * 0.5 + 0.2, -recessDepth * 0.5);
    ret.castShadow = true;
    porticoGroup.add(ret);
    triangleEstimate += 12;
  }

  // Merge stairs / cheeks / portico by material + shadow flags (same path as
  // ordinary building chunk merges) so the entrance reads the same with fewer draws.
  group.add(porticoGroup);
  porticoGroup.updateMatrixWorld(true);
  const porticoChunkKey = primaryChunkKeyForRing(outline.footprint.outer);
  const porticoPieces: ChunkMergePiece[] = [];
  porticoGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    porticoPieces.push(...meshWorldToMergePieces(obj, porticoChunkKey));
  });
  const porticoMerged = mergePiecesByChunkMaterial(porticoPieces, 'OldMainPortico', {
    groupByShadow: true,
  });
  group.remove(porticoGroup);
  const seenPorticoGeo = new Set<THREE.BufferGeometry>();
  porticoGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (seenPorticoGeo.has(obj.geometry)) return;
    seenPorticoGeo.add(obj.geometry);
    obj.geometry.dispose();
  });
  for (const mesh of porticoMerged.meshes) {
    group.add(mesh);
  }
  triangleEstimate = triBeforePortico + porticoMerged.triangleEstimate;
  const disposeClockHands = group.userData.disposeClockHands as (() => void) | undefined;
  group.userData.disposeExtras = () => {
    disposeClockHands?.();
    porticoMerged.dispose();
  };

  const style = {
    ...STYLE_CATALOG.historic_stone,
    window: {
      ...STYLE_CATALOG.historic_stone.window,
      floors: 4,
      windowWidth: 1.15,
      windowHeight: 1.8,
      gapX: 1.1,
      gapY: 0.95,
      edgeMargin: 1.8,
      sillHeight: 1.15,
    },
  };
  const collected = collectWallWindows(outline.footprint, style, {
    baseY: groundY,
    wallTopY: groundY + mainHeight - 0.8,
    minWorldY: groundY,
    maxEdges: Number.POSITIVE_INFINITY,
  });
  // Keep outline windows that sit clearly behind the portico plane.
  const porticoPlane =
    front.midX * front.outX + front.midZ * front.outZ;
  // Only the portico's own width is cleared: the wings' south walls lie on or
  // in front of that plane and used to lose every window (a blank 60 m wall).
  const porticoHalfWidth = Math.min(front.len * 0.55, 14);
  const windowSpecs = collected.filter((w) => {
    const alongOut = w.x * front.outX + w.z * front.outZ;
    const lateral = (w.x - front.midX) * front.dirX + (w.z - front.midZ) * front.dirZ;
    return alongOut < porticoPlane - 1.2 || Math.abs(lateral) > porticoHalfWidth;
  });

  // South facade windows in portico local space, clamped inside facade width.
  const halfFacade = 12.5;
  for (let col = 0; col < 9; col++) {
    const localX = -12 + col * 3.0;
    if (Math.abs(localX) < 2.0) continue;
    if (Math.abs(localX) > halfFacade) continue;
    for (let floor = 0; floor < 3; floor++) {
      const localY = 3.0 + floor * 3.3;
      const localZ = -1.15 + 0.35;
      const world = localToWorld(front, localX, localY, localZ, groundY + 0.05);
      windowSpecs.push({
        x: world.x,
        y: world.y,
        z: world.z,
        rotY: front.rotY,
        width: 1.25,
        height: 2.0,
      });
    }
  }

  const winOut = shaftW * 0.5 + 0.18;
  for (const [ox, oz, rot] of faceDirs) {
    for (let level = 0; level < 5; level++) {
      windowSpecs.push({
        x: towerX + ox * winOut,
        y: towerBaseY + 2.2 + level * 3.1,
        z: towerZ + oz * winOut,
        rotY: rot,
        width: 1.1,
        height: 1.9,
      });
    }
  }

  return { group, windowSpecs, triangleEstimate, replacedIds };
}

function findSouthFrontEdge(
  footprint: RingPolygon,
  cx: number,
  cz: number,
): FrontEdge {
  const ring = footprint.outer;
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
    // Prefer edges facing the lawn (+Z / south).
    if (outZ < 0.35) continue;
    const midX = (a[0]! + b[0]!) * 0.5;
    const midZ = (a[1]! + b[1]!) * 0.5;
    const dist = Math.hypot(midX - cx, midZ - cz);
    const score = len * outZ * (1 / (1 + dist * 0.08)) + midZ * 0.15;
    if (score > bestScore) {
      bestScore = score;
      // rotY: local +Z should align with outward (atan2(outX, outZ)).
      best = {
        midX,
        midZ,
        dirX,
        dirZ,
        outX,
        outZ,
        len,
        rotY: Math.atan2(outX, outZ),
      };
    }
  }

  if (!best) {
    return {
      midX: cx,
      midZ: cz + 20,
      dirX: 1,
      dirZ: 0,
      outX: 0,
      outZ: 1,
      len: 30,
      rotY: 0,
    };
  }
  return best;
}

function localToWorld(
  front: FrontEdge,
  localX: number,
  localY: number,
  localZ: number,
  originY: number,
): { x: number; y: number; z: number } {
  // Local X along facade, local Z along outward.
  const x = front.midX + front.dirX * localX + front.outX * localZ;
  const z = front.midZ + front.dirZ * localX + front.outZ * localZ;
  return { x, y: originY + localY, z };
}

/** Move ring vertices on the front-edge band inward so the body clears the portico void. */
function insetFrontEdge(
  outer: number[][],
  front: FrontEdge,
  inset: number,
): number[][] {
  const half = front.len * 0.55;
  return outer.map((p) => {
    const x = p[0]!;
    const z = p[1]!;
    const alongOut = (x - front.midX) * front.outX + (z - front.midZ) * front.outZ;
    const alongDir = (x - front.midX) * front.dirX + (z - front.midZ) * front.dirZ;
    if (alongOut > -0.8 && alongOut < 1.5 && Math.abs(alongDir) <= half) {
      const pull = alongOut + inset;
      return [x - front.outX * pull, z - front.outZ * pull];
    }
    return [x, z];
  });
}

function boundsOf(polygon: RingPolygon) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of polygon.outer) {
    minX = Math.min(minX, p[0]!);
    maxX = Math.max(maxX, p[0]!);
    minZ = Math.min(minZ, p[1]!);
    maxZ = Math.max(maxZ, p[1]!);
  }
  return { minX, maxX, minZ, maxZ };
}

function estimateTris(mesh: THREE.Mesh): number {
  const index = mesh.geometry.index;
  if (index) return Math.floor(index.count / 3);
  return Math.floor((mesh.geometry.getAttribute('position')?.count ?? 0) / 3);
}

function createPedimentGeometry(width: number, rise: number, depth: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const positions = [
    -hw, 0, -hd,
    hw, 0, -hd,
    hw, 0, hd,
    -hw, 0, hd,
    0, rise, -hd,
    0, rise, hd,
  ];
  const indices = [
    3, 2, 5,
    1, 0, 4,
    0, 3, 5, 0, 5, 4,
    2, 1, 4, 2, 4, 5,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function isOldMainReplacedBuilding(
  building: WorldBuilding,
  oldMainId: string,
): boolean {
  if (building.id === oldMainId) return true;
  if (building.parentId === oldMainId) return true;
  if (building.name === 'Old Main') return true;
  // OSM entrance plinth extruded as building=steps in front of the south facade.
  if (building.id === 'w387468599') return true;
  return false;
}
