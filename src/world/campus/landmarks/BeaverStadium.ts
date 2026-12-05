import * as THREE from 'three';
import type { WorldBuilding } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import type { BuildingStyle } from '../architecture/BuildingStyle';
import {
  createCorniceMesh,
  ringSignedAreaXZ,
  type FacadeWindowSpec,
} from '../architecture/FacadeGenerator';
import { createExtrudedMesh, expandPolygon } from '../ringGeometry';
import {
  mergePiecesByChunkMaterial,
  meshWorldToMergePieces,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

export interface BeaverStadiumBuildResult {
  group: THREE.Group;
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
}

interface Edge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  midX: number;
  midZ: number;
  outX: number;
  outZ: number;
  dirX: number;
  dirZ: number;
  len: number;
}

/**
 * Beaver Stadium (r1637058): taller open bowl with south Curtin structural
 * bays so the shell reads from the verified arrival near (615, −1500).
 * Keeps the baked outer footprint + field hole; no office window rows.
 * Collision stays on the OSM multipolygon — façade extras are visual only.
 */
export function createBeaverStadiumLandmark(
  building: WorldBuilding,
  _style: BuildingStyle,
  groundY: number,
  foundation: number,
  materials: ArchitectureMaterials,
  sampleGround?: (x: number, z: number) => number,
): BeaverStadiumBuildResult {
  const group = new THREE.Group();
  group.name = 'LandmarkBeaverStadium';
  let triangleEstimate = 0;

  // Bowl height for recognition from Curtin (~60 m). Baked OSM height stays
  // for data; collision is 2D footprint and is unchanged by this visual rise.
  const bowlHeight = 32;
  const minHeight = Math.max(0, building.minHeight ?? 0);

  const concreteMat = materials.walls.utility.clone();
  concreteMat.color.setHex(0xb0aea6);
  concreteMat.roughness = 0.9;
  concreteMat.metalness = 0.04;

  const steelMat = materials.roofs.metal.clone();
  steelMat.color.setHex(0x9aa0a8);
  steelMat.roughness = 0.45;
  steelMat.metalness = 0.55;

  const stoneMat = materials.walls.historic_stone.clone();
  stoneMat.color.setHex(0xd2c7b4);
  stoneMat.roughness = 0.88;

  const deckMat = materials.trim.clone();
  deckMat.color.setHex(0xcfc8bc);
  deckMat.roughness = 0.78;

  const scoreMat = materials.roofs.flat.clone();
  scoreMat.color.setHex(0x2c3036);
  scoreMat.roughness = 0.7;

  // Single material: multi-material Extrude groups are dropped by merge when
  // groups are empty after transform, which painted the whole shell roof-dark.
  const shell = createExtrudedMesh(
    building.footprint,
    bowlHeight + foundation,
    concreteMat,
    {
      minHeight: minHeight + foundation,
      castShadow: true,
      receiveShadow: true,
    },
  );
  if (shell) {
    shell.position.y = groundY - foundation;
    shell.name = 'BeaverStadiumShell';
    group.add(shell);
    const index = shell.geometry.index;
    triangleEstimate += index
      ? Math.floor(index.count / 3)
      : Math.floor((shell.geometry.getAttribute('position')?.count ?? 0) / 3);
  }

  const wallTopY = groundY + bowlHeight;
  const cornice = createCorniceMesh(
    building.footprint,
    wallTopY,
    0.45,
    materials.trim,
  );
  if (cornice) {
    group.add(cornice);
  }
  // Painted upper-deck fascia band in a deep navy (generic school colour, no
  // lettering) so the bowl edge reads against the sky from Curtin Road.
  const fasciaMat = materials.roofs.metal.clone();
  fasciaMat.color.setHex(0x1f3355);
  fasciaMat.roughness = 0.55;
  fasciaMat.metalness = 0.3;
  // Grown 0.15 m so it does not share (and z-fight with) the shell's walls.
  const fascia = createCorniceMesh(expandPolygon(building.footprint, 0.15), wallTopY - 2.6, 2.1, fasciaMat);
  if (fascia) {
    fascia.name = 'BeaverStadiumFascia';
    group.add(fascia);
  }

  const southEdges = findSouthEdges(building.footprint.outer);
  const approachY = sampleGround
    ? sampleGround(615, -1500)
    : groundY + minHeight;
  // Southernmost long edge gets the scoreboard crown.
  let scoreEdge: Edge | null = null;
  for (const edge of southEdges) {
    if (!scoreEdge || edge.midZ > scoreEdge.midZ) scoreEdge = edge;
  }

  const detailRoot = new THREE.Group();
  detailRoot.name = 'BeaverStadiumSouthDetails';

  // Stepped south terrace + steel bay grid (reads as bowl silhouette / structure).
  for (const edge of southEdges) {
    addSouthBayStructure(detailRoot, edge, approachY, {
      steelMat,
      stoneMat,
      deckMat,
      scoreMat,
      addScoreboard: edge === scoreEdge,
    });
  }

  group.add(detailRoot);
  detailRoot.updateMatrixWorld(true);

  // Keep the open-bowl extrude + cornice as intact meshes (merge was dropping
  // Extrude side groups for this multipolygon). Batch only south bay details.
  const chunkKey = primaryChunkKeyForRing(building.footprint.outer);
  const pieces: ChunkMergePiece[] = [];
  detailRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    pieces.push(...meshWorldToMergePieces(obj, chunkKey));
  });
  const merged = mergePiecesByChunkMaterial(pieces, 'BeaverStadiumBays', {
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

  group.userData.disposeExtras = () => {
    concreteMat.dispose();
    steelMat.dispose();
    stoneMat.dispose();
    deckMat.dispose();
    scoreMat.dispose();
    fasciaMat.dispose();
    merged.dispose();
  };

  // Stadium façades are open steel/concrete — office window rows do not belong.
  return { group, windowSpecs: [], triangleEstimate };
}

function findSouthEdges(ring: number[][]): Edge[] {
  const area = ringSignedAreaXZ(ring);
  const sign = area >= 0 ? 1 : -1;
  const approachX = 615;
  const approachZ = -1500;
  const edges: Edge[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const len = Math.hypot(dx, dz);
    if (len < 6) continue;
    const dirX = dx / len;
    const dirZ = dz / len;
    const outX = sign * (dz / len);
    const outZ = sign * (-dx / len);
    // Curtin Rd faces south (+Z).
    if (outZ < 0.45) continue;
    const midX = (a[0]! + b[0]!) * 0.5;
    const midZ = (a[1]! + b[1]!) * 0.5;
    edges.push({
      ax: a[0]!,
      az: a[1]!,
      bx: b[0]!,
      bz: b[1]!,
      midX,
      midZ,
      outX,
      outZ,
      dirX,
      dirZ,
      len,
    });
  }
  // Prefer Curtin-facing edges near the verified south arrival.
  edges.sort((e0, e1) => {
    const score = (e: Edge) => {
      const toAx = approachX - e.midX;
      const toAz = approachZ - e.midZ;
      const distA = Math.hypot(toAx, toAz);
      const facing =
        distA > 1e-3 ? (e.outX * toAx + e.outZ * toAz) / distA : 0;
      return e.len * 0.4 + facing * 35 + e.midZ * 0.02 - distA * 0.15;
    };
    return score(e1) - score(e0);
  });
  return edges.slice(0, 8);
}

function addSouthBayStructure(
  root: THREE.Group,
  edge: Edge,
  baseY: number,
  mats: {
    steelMat: THREE.Material;
    stoneMat: THREE.Material;
    deckMat: THREE.Material;
    scoreMat: THREE.Material;
    addScoreboard: boolean;
  },
): void {
  const bay = 14;
  const count = Math.max(2, Math.floor(edge.len / bay));
  const rotY = Math.atan2(edge.outX, edge.outZ);

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const x = edge.ax + (edge.bx - edge.ax) * t;
    const z = edge.az + (edge.bz - edge.az) * t;

    // Vertical steel column.
    const col = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 30, 0.55),
      mats.steelMat,
    );
    col.position.set(
      x + edge.outX * 0.9,
      baseY + 15,
      z + edge.outZ * 0.9,
    );
    // Bay filigree stays visual-only for shadows; the shell casts the bowl.
    col.castShadow = false;
    root.add(col);

    if (i < count) {
      const mx = edge.ax + (edge.bx - edge.ax) * ((i + 0.5) / count);
      const mz = edge.az + (edge.bz - edge.az) * ((i + 0.5) / count);

      // Horizontal deck bands (stepped concourse cue).
      for (const [h, depth] of [
        [7, 3.2],
        [14, 2.6],
        [21, 2.2],
        [28, 1.8],
      ] as const) {
        const band = new THREE.Mesh(
          new THREE.BoxGeometry(bay * 0.92, 0.35, depth),
          mats.deckMat,
        );
        band.position.set(
          mx + edge.outX * (0.4 + depth * 0.35),
          baseY + h,
          mz + edge.outZ * (0.4 + depth * 0.35),
        );
        band.rotation.y = rotY;
        band.castShadow = false;
        band.receiveShadow = true;
        root.add(band);
      }

      // X-brace in alternate bays.
      if (i % 2 === 0) {
        for (const side of [-1, 1]) {
          const brace = new THREE.Mesh(
            new THREE.BoxGeometry(0.18, 11.5, 0.18),
            mats.steelMat,
          );
          brace.position.set(
            mx + edge.outX * 1.1 + edge.dirX * side * 2.5,
            baseY + 12,
            mz + edge.outZ * 1.1 + edge.dirZ * side * 2.5,
          );
          brace.rotation.z = side * 0.55;
          brace.rotation.y = rotY;
          root.add(brace);
        }
      }
    }
  }

  // Stone base course along the edge.
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(edge.len * 0.98, 2.2, 1.1),
    mats.stoneMat,
  );
  base.position.set(
    edge.midX + edge.outX * 0.7,
    baseY + 1.1,
    edge.midZ + edge.outZ * 0.7,
  );
  base.rotation.y = rotY;
  base.castShadow = false;
  base.receiveShadow = true;
  root.add(base);

  // Upper-deck lip / overhang for stepped silhouette.
  const lip = new THREE.Mesh(
    new THREE.BoxGeometry(edge.len * 0.95, 1.2, 4.5),
    mats.deckMat,
  );
  lip.position.set(
    edge.midX + edge.outX * 2.4,
    baseY + 30.5,
    edge.midZ + edge.outZ * 2.4,
  );
  lip.rotation.y = rotY;
  lip.castShadow = false;
  root.add(lip);

  // Scoreboard crown on the longest southern edge only.
  if (mats.addScoreboard && edge.len > 12) {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(28, Math.max(14, edge.len * 0.9)), 8, 2.2),
      mats.scoreMat,
    );
    board.position.set(
      edge.midX + edge.dirX * edge.len * 0.15 + edge.outX * 1.2,
      baseY + 36,
      edge.midZ + edge.dirZ * edge.len * 0.15 + edge.outZ * 1.2,
    );
    board.rotation.y = rotY;
    board.castShadow = false;
    board.name = 'BeaverStadiumScoreboard';
    root.add(board);
  }
}
