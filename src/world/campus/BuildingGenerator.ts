import * as THREE from 'three';
import type { RingPolygon, WorldBuilding, WorldData } from '../../data/WorldData';
import type { PolygonFootprint } from '../Collision';
import { ringToVec2 } from '../Collision';
import type { CampusMaterials } from '../materials';
import type { TerrainSampler } from '../terrain/TerrainSampler';
import {
  createExtrudedMesh,
  expandPolygon,
  expandRing,
  footprintAreaApprox,
} from './ringGeometry';
import {
  buildFacadeWalls,
  buildFootprintLid,
  createFacadeMaterials,
  wallColorFor,
} from './architecture/FacadeGeometry';
import {
  FLAG_LINTEL,
  FLAG_STONE_BASE,
  buildingSeed,
  facadeVariantFor,
  ordinaryWallTone,
  type FacadeArchetype,
} from './architecture/PennStateFacades';
import type { RoofStyleId } from './architecture/BuildingStyle';
import {
  createArchitectureMaterials,
  type ArchitectureMaterials,
} from './architecture/MaterialPalette';
import {
  getLandmarkKind,
  resolveBuildingStyle,
} from './architecture/StyleRegistry';
import {
  createCorniceMesh,
  createWindowInstances,
  createWindowSillInstances,
  type FacadeWindowSpec,
} from './architecture/FacadeGenerator';
import { pollockRoof } from './architecture/PollockRoofs';
import { createRoofMesh } from './architecture/RoofGenerator';
import { buildParapet } from './architecture/Parapet';
import { buildRoofPrisms } from './architecture/RoofEquipment';
import { DECK_PARAPET, isParkingDeck } from '../../data/campusCorrections';
import { type EntranceMaterials, buildEntrance, collectPathEnds, createEntranceJoinery, buildingEntrances } from './architecture/Entrances';
import {
  OLD_MAIN_FORECOURT_ID,
  createOldMainLandmark,
  isOldMainReplacedBuilding,
} from './landmarks/OldMain';
import { createStyledLandmarkBuilding } from './landmarks/SecondaryLandmarks';
import { createHubLandmark } from './landmarks/Hub';
import { createCreameryLandmark } from './landmarks/Creamery';
import { createBeaverStadiumLandmark } from './landmarks/BeaverStadium';
import { LANDMARK_BUILDERS } from './landmarks/LandmarkRegistry';
import { ensureFacadeDetailInTree } from '../facadeDetail';
import { findCoplanarInsets, visualFootprint } from './coplanarWalls';
import type { WalkDeck } from '../walkDecks';
import {
  mergePiecesByChunkMaterial,
  meshToMergePieces,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from './mergeChunkMeshes';

export interface BuildingGenerationResult {
  group: THREE.Group;
  collisionFootprints: PolygonFootprint[];
  renderedCount: number;
  skipped: Array<{ id: string; reason: string }>;
  triangleEstimate: number;
  windowCount: number;
  detailed: boolean;
  disposeExtras: () => void;
  walkDecks: WalkDeck[];
  /** Door assemblies placed where footways meet ordinary building walls. */
  entranceCount: number;
  /** Landmark plazas and gardens: no grass tufts grow through them. */
  pavedFootprints: PolygonFootprint[];
  /** Landmark overhangs: trees whose crowns would reach into them are not planted. */
  canopyClearFootprints: PolygonFootprint[];
  /** Parking deck roofs (outline and roof slab height): stall paint goes here. */
  roofDecks: Array<{ ring: number[][]; y: number }>;
  /** OPP rooftop items placed on ordinary flat roofs. */
  roofGearCount: number;
}

export interface BuildingGenerationOptions {
  /** When false, emit Phase-4-style plain extrusions for A/B comparison. */
  detailed?: boolean;
  /** Temporary bright magenta windows to verify placement. */
  debugWindows?: boolean;
}

const PLAYER_CLEARANCE = 2.0;
/** `?parapets=0` keeps flush flat roofs (for side-by-side checks). */
const PARAPETS_ON = typeof location === 'undefined' || new URLSearchParams(location.search).get('parapets') !== '0';
/** Canopy roofs: lowest top, slab depth and post size (m). */
const CANOPY_MIN_TOP = 3.2;
const CANOPY_SLAB = 0.35;
const CANOPY_POST = 0.22;
const CANOPY_POST_SPACING = 6;

/**
 * Buildings that bridge over a walkway, which OSM maps without `min_height`:
 * underside height above the footprint's base (m). The ground floor is an
 * open passage, so they get no wall collision.
 */
const SKYBRIDGE_CLEARANCE: Readonly<Record<string, number>> = {
  // Verne M. Willaman Gateway to the Sciences: the glass bridge between Huck
  // Life Sciences and Benkovic, over the walkway from Pollock Road.
  w430640931: 5.0,
};

function isCanopy(b: WorldBuilding): boolean {
  return (b.building === 'roof' || b.building === 'carport') && (b.minHeight ?? 0) < PLAYER_CLEARANCE;
}

/** Posts just inside each corner, plus intermediate ones along long edges. */
function canopyPosts(ring: number[][]): Array<[number, number]> {
  let cx = 0;
  let cz = 0;
  const n = ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1]
    ? ring.length - 1
    : ring.length;
  for (let i = 0; i < n; i++) {
    cx += ring[i]![0]!;
    cz += ring[i]![1]!;
  }
  cx /= n;
  cz /= n;
  const inset = (x: number, z: number): [number, number] => {
    const d = Math.hypot(cx - x, cz - z) || 1;
    const k = Math.min(0.35, d * 0.5) / d;
    return [x + (cx - x) * k, z + (cz - z) * k];
  };
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    out.push(inset(a[0]!, a[1]!));
    const len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    const extra = Math.floor(len / CANOPY_POST_SPACING);
    for (let k = 1; k <= extra; k++) {
      const t = k / (extra + 1);
      out.push(inset(a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t));
    }
  }
  return out.slice(0, 40);
}
const FOUNDATION_MIN = 0.75;
const FOUNDATION_MAX = 3.0;

export function generateBuildings(
  data: WorldData,
  materials: CampusMaterials,
  terrain: TerrainSampler,
  options: BuildingGenerationOptions = {},
): BuildingGenerationResult {
  const detailed = options.detailed !== false;
  const debugWindows = options.debugWindows === true;
  const group = new THREE.Group();
  group.name = 'CampusBuildings';
  const collisionFootprints: PolygonFootprint[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  let renderedCount = 0;
  let triangleEstimate = 0;
  const windowSpecs: FacadeWindowSpec[] = [];
  const disposers: Array<() => void> = [];
  const collisionIds = new Set<string>();
  const walkDecks: WalkDeck[] = [];
  const roofDecks: Array<{ ring: number[][]; y: number }> = [];
  let roofGearCount = 0;
  const pavedFootprints: PolygonFootprint[] = [];
  const canopyClearFootprints: PolygonFootprint[] = [];

  const archMats: ArchitectureMaterials | null = detailed
    ? createArchitectureMaterials()
    : null;
  if (archMats) {
    disposers.push(() => archMats.dispose());
  }
  const facadeMats = createFacadeMaterials();
  disposers.push(() => facadeMats.dispose());

  const wallMats = new Map<number, THREE.MeshStandardMaterial>();
  function wallMat(color: number): THREE.MeshStandardMaterial {
    let mat = wallMats.get(color);
    if (!mat) {
      mat = materials.buildingWall.clone();
      mat.color.setHex(color);
      wallMats.set(color, mat);
    }
    return mat;
  }

  const byId = new Map(data.buildings.map((b) => [b.id, b] as const));
  const mergePieces: ChunkMergePiece[] = [];
  function enqueueOrdinaryMesh(
    mesh: THREE.Mesh,
    footprintOuter: number[][],
  ): void {
    const ck = primaryChunkKeyForRing(footprintOuter);
    mergePieces.push(...meshToMergePieces(mesh, ck));
    mesh.geometry.dispose();
  }

  const replacedIds = new Set<string>();

  // Footway ends that arrive at walls mark entrances (Entrances.ts).
  const pathEnds = collectPathEnds(data.paths);
  let entranceMats: EntranceMaterials | null = null;
  if (archMats) {
    // Doors, frames, surrounds, steps and canopies share one material (per-part
    // colour, roughness and metalness ride on the vertices): one draw per chunk.
    const joinery = createEntranceJoinery();
    entranceMats = { joinery, glass: archMats.glass };
    disposers.push(() => joinery.dispose());
  }
  let entranceCount = 0;

  if (detailed && archMats) {
    const oldMainOutline = data.buildings.find((b) => b.id === 'w35026793');
    const oldMainLandmark = data.landmarks.find((l) => l.name === 'Old Main');
    if (oldMainOutline) {
      const groundY = terrain.sampleFootprintBase(oldMainOutline.footprint.outer);
      const landmark = createOldMainLandmark(
        oldMainOutline,
        oldMainLandmark,
        groundY,
        archMats,
        (x, z) => terrain.sample(x, z),
        {
          forecourt: byId.get(OLD_MAIN_FORECOURT_ID),
          steps: data.paths.filter((p) => p.highway === 'steps'),
          paving: materials.path,
        },
      );
      group.add(landmark.group);
      walkDecks.push(...landmark.walkDecks);
      landmark.solids.forEach((ring, i) => {
        collisionFootprints.push({ id: `${oldMainOutline.id}:solid${i}`, vertices: ringToVec2(ring), holes: [] });
      });
      landmark.raised.forEach(({ ring, maxY }, i) => {
        collisionFootprints.push({ id: `${oldMainOutline.id}:raised${i}`, vertices: ringToVec2(ring), holes: [], maxY });
      });
      windowSpecs.push(...landmark.windowSpecs);
      triangleEstimate += landmark.triangleEstimate;
      renderedCount += 1;
      const disposeOldMain = landmark.group.userData.disposeExtras as
        | (() => void)
        | undefined;
      if (disposeOldMain) disposers.push(disposeOldMain);
      for (const id of landmark.replacedIds) replacedIds.add(id);
      for (const b of data.buildings) {
        if (isOldMainReplacedBuilding(b, oldMainOutline.id)) {
          replacedIds.add(b.id);
        }
      }
      // Outline hull matches the rendered landmark shell so gaps between
      // building:parts cannot be walked through the visible walls.
      if (footprintAreaApprox(oldMainOutline.footprint) >= 1) {
        addCollision(oldMainOutline, collisionFootprints, collisionIds);
      }
      for (const b of data.buildings) {
        if (b.parentId === oldMainOutline.id && (b.minHeight ?? 0) < PLAYER_CLEARANCE) {
          if (footprintAreaApprox(b.footprint) >= 1) {
            addCollision(b, collisionFootprints, collisionIds);
            const maxY = landmark.partMaxY[b.id];
            if (maxY !== undefined) collisionFootprints[collisionFootprints.length - 1]!.maxY = maxY;
          }
        }
      }
      // Preserve collision for the replaced OSM steps plinth, unless the
      // landmark made the flight walkable (its cheek walls are solid instead).
      // Grow it slightly so the stop lines up with the wider stair stone.
      const oldMainSteps = data.buildings.find((b) => b.id === 'w387468599');
      if (landmark.walkDecks.length === 0 && oldMainSteps && footprintAreaApprox(oldMainSteps.footprint) >= 1) {
        if (collisionIds.has(oldMainSteps.id)) {
          // already added
        } else {
          collisionIds.add(oldMainSteps.id);
          const grown = expandPolygon(oldMainSteps.footprint, 0.85);
          collisionFootprints.push({
            id: oldMainSteps.id,
            vertices: ringToVec2(grown.outer),
            holes: grown.holes.map((hole) => ringToVec2(hole)),
            minHeight: oldMainSteps.minHeight,
          });
        }
      }
    }

    // Schwab: outline is suppressExtrusion; render outline as styled landmark, skip parts.
    const schwabOutline = data.buildings.find((b) => b.id === 'w431238086');
    if (schwabOutline && !replacedIds.has(schwabOutline.id)) {
      const groundY = terrain.sampleFootprintBase(schwabOutline.footprint.outer);
      let maxY = Number.NEGATIVE_INFINITY;
      for (const p of schwabOutline.footprint.outer) {
        maxY = Math.max(maxY, terrain.sample(p[0]!, p[1]!));
      }
      const slopeSpan = Number.isFinite(maxY) ? Math.max(0, maxY - groundY) : 0;
      const foundation = Math.min(
        FOUNDATION_MAX,
        Math.max(FOUNDATION_MIN, slopeSpan + 0.5),
      );
      const style = resolveBuildingStyle(schwabOutline);
      const styled = createStyledLandmarkBuilding(
        schwabOutline,
        style,
        groundY,
        foundation,
        archMats,
      );
      group.add(styled.group);
      windowSpecs.push(...styled.windowSpecs);
      triangleEstimate += styled.triangleEstimate;
      renderedCount += 1;
      replacedIds.add(schwabOutline.id);
      for (const b of data.buildings) {
        if (b.parentId === schwabOutline.id) {
          replacedIds.add(b.id);
          if ((b.minHeight ?? 0) < PLAYER_CLEARANCE && footprintAreaApprox(b.footprint) >= 1) {
            addCollision(b, collisionFootprints, collisionIds);
          }
        }
      }
      const disposeStyled = styled.group.userData.disposeExtras as
        | (() => void)
        | undefined;
      if (disposeStyled) disposers.push(disposeStyled);
    }
  }

  // Hand-built landmarks from the registry (one file per landmark).
  if (detailed && archMats) {
    for (const [id, entry] of Object.entries(LANDMARK_BUILDERS)) {
      const outline = data.buildings.find((b) => b.id === id);
      if (!outline || replacedIds.has(id)) continue;
      const parts = data.buildings.filter((b) => b.parentId === id);
      const groundY = terrain.sampleFootprintBase(outline.footprint.outer);
      let maxY = Number.NEGATIVE_INFINITY;
      for (const p of outline.footprint.outer) {
        maxY = Math.max(maxY, terrain.sample(p[0]!, p[1]!));
      }
      const slopeSpan = Number.isFinite(maxY) ? Math.max(0, maxY - groundY) : 0;
      const foundation = Math.min(FOUNDATION_MAX, Math.max(FOUNDATION_MIN, slopeSpan + 0.5));
      const result = entry.build({
        building: outline,
        parts,
        style: resolveBuildingStyle(outline),
        groundY,
        foundation,
        materials: archMats,
        sampleGround: (x, z) => terrain.sample(x, z),
        data,
      });
      result.group.userData.landmarkId = id;
      group.add(result.group);
      windowSpecs.push(...result.windowSpecs);
      triangleEstimate += result.triangleEstimate;
      renderedCount += 1;
      const disposeExtras = result.group.userData.disposeExtras as (() => void) | undefined;
      if (disposeExtras) disposers.push(disposeExtras);
      replacedIds.add(id);
      for (const p of parts) replacedIds.add(p.id);
      for (const extra of result.replacedIds ?? []) replacedIds.add(extra);
      if (result.replaceOutlineCollision) {
        collisionIds.add(id);
      } else if (footprintAreaApprox(outline.footprint) >= 1) {
        addCollision(outline, collisionFootprints, collisionIds);
      }
      (result.extraCollision ?? []).forEach((ring, i) => {
        const limits = result.extraCollisionLimits?.[i];
        collisionFootprints.push({
          id: `${id}:extra${i}`,
          vertices: ringToVec2(ring),
          holes: [],
          ...(limits?.maxY !== undefined ? { maxY: limits.maxY } : {}),
          ...(limits?.minY !== undefined ? { minY: limits.minY } : {}),
          ...(limits?.overhead ? { overhead: true } : {}),
        });
      });
      walkDecks.push(...(result.walkDecks ?? []));
      (result.paved ?? []).forEach((ring, i) => {
        pavedFootprints.push({ id: `${id}:paved${i}`, vertices: ringToVec2(ring), holes: [] });
      });
      (result.canopyClear ?? []).forEach((ring, i) => {
        canopyClearFootprints.push({ id: `${id}:canopy${i}`, vertices: ringToVec2(ring), holes: [] });
      });
    }
  }

  // Overlapping outlines that share a same-facing wall would z-fight: draw
  // the shorter one a few centimetres inside (collision keeps the outline).
  const insetIds = findCoplanarInsets(data.buildings.filter((b) => !replacedIds.has(b.id)));

  for (const osmBuilding of data.buildings) {
    let building = insetIds.has(osmBuilding.id)
      ? { ...osmBuilding, footprint: visualFootprint(osmBuilding, insetIds) }
      : osmBuilding;
    const bridgeClearance = SKYBRIDGE_CLEARANCE[building.id];
    if (bridgeClearance !== undefined && (building.minHeight ?? 0) < bridgeClearance && building.height > bridgeClearance + 1) {
      building = { ...building, minHeight: bridgeClearance };
    }
    // Canopies (building=roof / carport) stand on posts: the audit found 60
    // footways ending against them because they were solid 3.5 m blocks.
    // Draw the roof slab raised (no walls, no wall collision) plus posts.
    if (isCanopy(building) && !replacedIds.has(building.id) && !building.suppressExtrusion) {
      const top = Math.max(building.height, CANOPY_MIN_TOP);
      building = { ...building, height: top, minHeight: Math.max(PLAYER_CLEARANCE + 0.2, top - CANOPY_SLAB) };
      const posts = canopyPosts(building.footprint.outer);
      const base = terrain.sampleFootprintBase(building.footprint.outer);
      for (const [px, pz] of posts) {
        const g = terrain.sample(px, pz);
        const h = base + building.minHeight - g + 0.05;
        const post = new THREE.Mesh(new THREE.BoxGeometry(CANOPY_POST, h, CANOPY_POST), materials.buildingAccent);
        post.position.set(px, g + h / 2, pz);
        post.castShadow = true;
        post.updateMatrixWorld();
        post.geometry.applyMatrix4(post.matrixWorld);
        post.position.set(0, 0, 0);
        post.updateMatrixWorld();
        enqueueOrdinaryMesh(post, building.footprint.outer);
        const r = CANOPY_POST / 2 + 0.02;
        collisionFootprints.push({
          id: `${building.id}:post${collisionFootprints.length}`,
          vertices: [
            { x: px - r, z: pz - r },
            { x: px + r, z: pz - r },
            { x: px + r, z: pz + r },
            { x: px - r, z: pz + r },
          ],
          holes: [],
        });
      }
    }
    if (replacedIds.has(building.id)) {
      skipped.push({ id: building.id, reason: 'landmark_replaced' });
      continue;
    }
    if (building.suppressExtrusion) {
      skipped.push({ id: building.id, reason: 'suppressExtrusion' });
      continue;
    }
    if (footprintAreaApprox(building.footprint) < 1) {
      skipped.push({ id: building.id, reason: 'degenerate_area' });
      continue;
    }
    if (!(building.height > 0)) {
      skipped.push({ id: building.id, reason: 'non_positive_height' });
      continue;
    }

    const minHeight = Math.max(0, building.minHeight ?? 0);
    const groundY = terrain.sampleFootprintBase(building.footprint.outer);
    let maxY = Number.NEGATIVE_INFINITY;
    for (const p of building.footprint.outer) {
      maxY = Math.max(maxY, terrain.sample(p[0]!, p[1]!));
    }
    const slopeSpan = Number.isFinite(maxY) ? Math.max(0, maxY - groundY) : 0;
    const foundation =
      minHeight >= PLAYER_CLEARANCE
        ? 0
        : Math.min(FOUNDATION_MAX, Math.max(FOUNDATION_MIN, slopeSpan + 0.5));

    if (!detailed || !archMats) {
      const color = hashWallColor(building.id, building.building);
      const mesh = createExtrudedMesh(
        building.footprint,
        building.height + foundation,
        [wallMat(color), materials.buildingRoof],
        {
          minHeight: minHeight + foundation,
          castShadow: true,
          receiveShadow: true,
        },
      );
      if (!mesh) {
        skipped.push({ id: building.id, reason: 'shape_failed' });
        continue;
      }
      mesh.position.y = groundY - foundation;
      mesh.name = building.name ?? building.id;
      mesh.userData.buildingId = building.id;
      enqueueOrdinaryMesh(mesh, building.footprint.outer);
      renderedCount += 1;
    } else {
      const style = resolveBuildingStyle(building);
      const landmarkKind = getLandmarkKind(building);

      if (landmarkKind === 'hub') {
        const hub = createHubLandmark(
          building,
          style,
          groundY,
          foundation,
          archMats,
          (x, z) => terrain.sample(x, z),
        );
        group.add(hub.group);
        hub.extraCollision.forEach((ring, i) => {
          collisionFootprints.push({ id: `${building.id}:extra${i}`, vertices: ringToVec2(ring), holes: [] });
        });
        windowSpecs.push(...hub.windowSpecs);
        triangleEstimate += hub.triangleEstimate;
        renderedCount += 1;
        const disposeHub = hub.group.userData.disposeExtras as
          | (() => void)
          | undefined;
        if (disposeHub) disposers.push(disposeHub);
      } else if (landmarkKind === 'creamery') {
        const creameryLandmark = data.landmarks.find(
          (l) => l.name === 'Berkey Creamery',
        );
        const creamery = createCreameryLandmark(
          building,
          style,
          groundY,
          foundation,
          archMats,
          creameryLandmark,
          (x, z) => terrain.sample(x, z),
        );
        group.add(creamery.group);
        windowSpecs.push(...creamery.windowSpecs);
        triangleEstimate += creamery.triangleEstimate;
        renderedCount += 1;
        const disposeCreamery = creamery.group.userData.disposeExtras as
          | (() => void)
          | undefined;
        if (disposeCreamery) disposers.push(disposeCreamery);
      } else if (landmarkKind === 'beaver_stadium') {
        const stadium = createBeaverStadiumLandmark(
          building,
          style,
          groundY,
          foundation,
          archMats,
          (x, z) => terrain.sample(x, z),
        );
        group.add(stadium.group);
        for (const c of stadium.colliders) {
          collisionFootprints.push({ id: c.id, vertices: ringToVec2(c.ring), holes: [] });
        }
        windowSpecs.push(...stadium.windowSpecs);
        triangleEstimate += stadium.triangleEstimate;
        renderedCount += 1;
        const disposeStadium = stadium.group.userData.disposeExtras as
          | (() => void)
          | undefined;
        if (disposeStadium) disposers.push(disposeStadium);
      } else if (landmarkKind === 'willard' || landmarkKind === 'schwab') {
        const styled = createStyledLandmarkBuilding(
          building,
          style,
          groundY,
          foundation,
          archMats,
        );
        group.add(styled.group);
        windowSpecs.push(...styled.windowSpecs);
        triangleEstimate += styled.triangleEstimate;
        renderedCount += 1;
        const disposeStyled = styled.group.userData.disposeExtras as
          | (() => void)
          | undefined;
        if (disposeStyled) disposers.push(disposeStyled);
      } else {
        // Ordinary building: one shared façade shader draws every storey's
        // windows, the base course, floor bands and frieze from per-vertex
        // attributes (PennStateFacades archetypes), so no window instances.
        const parent = building.parentId ? byId.get(building.parentId) : null;
        const arch = facadeVariantFor(building, parent);
        // Parts share their building's seed so tone and blinds match.
        const seed = buildingSeed(parent?.id ?? building.id);
        const roofStyle = roofStyleFor(building, arch);
        const roofMat =
          roofStyle === 'gabled'
            ? arch.id === 'greenhouse'
              ? archMats.roofs.metal
              : arch.id === 'residential'
                ? archMats.roofs.shingle
                : archMats.roofs.slate
            : roofStyle === 'hipped'
              ? archMats.roofs.slate
              : archMats.roofs.flat;
        const ck = primaryChunkKeyForRing(building.footprint.outer);
        // Flat roofs sit inside a parapet. A LiDAR height is the roof
        // membrane, so there the parapet rises above it; mapped and default
        // heights are taken as the wall top.
        const deck = isParkingDeck(building);
        const parapetH =
          roofStyle !== 'flat' || building.height < 5 || arch.id === 'blank' || arch.id === 'greenhouse' || arch.id === 'residential'
            ? 0
            : deck
              ? DECK_PARAPET
              : arch.id === 'utility'
                ? 0.6
                : 0.9;
        const parapetLift = PARAPETS_ON && parapetH > 0 && building.heightSource === 'lidar' && !deck ? parapetH : 0;
        // The measured cap includes the attic. Split it at the eave.
        const pitched = arch.id === 'old_botany' || arch.id === 'mcallister';
        const wallTopY = groundY + building.height + parapetLift - (pitched ? arch.roofRise : 0);
        const baseY = groundY + minHeight;
        const raised = minHeight >= PLAYER_CLEARANCE;
        const walls = buildFacadeWalls(building.footprint, {
          bottomY: raised ? baseY : groundY - foundation,
          // Set the window datum by the upper walk, not the lowest
          // courtyard vertex. The foundation still extends below grade.
          baseY: arch.windowRows ? Math.max(baseY, maxY - 0.35) : baseY,
          onGround: minHeight < 0.05,
          topY: wallTopY,
          archetype: arch,
          levels: building.levels,
          seed,
          wallColor: arch.windowRows ? new THREE.Color(arch.wall) : wallColorFor({ ...arch, wall: ordinaryWallTone(arch, parent?.id ?? building.id) }, seed),
        });
        if (!walls) {
          skipped.push({ id: building.id, reason: 'shape_failed' });
          continue;
        }
        mergePieces.push({
          geometry: walls,
          material: facadeMats.get(arch.kind),
          castShadow: true,
          receiveShadow: true,
          chunkKey: ck,
        });
        const parapet = PARAPETS_ON ? buildParapet(building.footprint, wallTopY, parapetH, deck ? 0.3 : 0.28) : null;
        if (parapet) {
          mergePieces.push({ geometry: parapet.lid, material: deck ? archMats.roofs.deck : roofMat, castShadow: true, receiveShadow: true, chunkKey: ck });
          mergePieces.push({ geometry: parapet.cap, material: archMats.trim, castShadow: true, receiveShadow: true, chunkKey: ck });
          mergePieces.push({ geometry: parapet.inner, material: archMats.trim, castShadow: true, receiveShadow: true, chunkKey: ck });
          if (deck) roofDecks.push({ ring: building.footprint.outer, y: parapet.roofY });
        }
        // OPP rooftop units and penthouses on flat roofs, on the membrane.
        const gear = roofStyle === 'flat' ? data.roofDetails?.[building.id] : undefined;
        if (gear && gear.length) {
          const roofY = parapet ? parapet.roofY : wallTopY;
          const units = buildRoofPrisms(gear, roofY);
          if (units) mergePieces.push({ geometry: units, material: archMats.roofs.equipment, castShadow: true, receiveShadow: true, chunkKey: ck });
          roofGearCount += gear.length;
        }
        if (!parapet) {
          const lid = buildFootprintLid(building.footprint, wallTopY, 'up');
          if (lid) {
            mergePieces.push({ geometry: lid, material: roofMat, castShadow: true, receiveShadow: true, chunkKey: ck });
          }
        }
        if (raised) {
          const under = buildFootprintLid(building.footprint, baseY, 'down');
          if (under) {
            mergePieces.push({ geometry: under, material: archMats.trim, castShadow: false, receiveShadow: true, chunkKey: ck });
          }
        }
        renderedCount += 1;

        // A projecting cornice or coping: real depth whose shadow reads.
        const stone = (arch.flags & (FLAG_LINTEL | FLAG_STONE_BASE)) !== 0;
        if (arch.id !== 'blank' && building.height >= 3) {
          const ledge = ledgeRing(building.footprint, stone ? 0.22 : 0.08);
          const cornice = createCorniceMesh(
            ledge,
            wallTopY - (stone ? 0.18 : 0.02),
            stone ? 0.3 : 0.16,
            archMats.trim,
          );
          if (cornice) {
            cornice.castShadow = stone;
            enqueueOrdinaryMesh(cornice, building.footprint.outer);
          }
        }

        if (entranceMats && (arch.id === 'old_botany' || arch.id === 'mcallister')) {
          enqueueOrdinaryMesh(pollockRoof(arch.id, wallTopY, arch.roofRise, entranceMats.joinery), building.footprint.outer);
        } else {
          const roof = createRoofMesh(
            building.footprint,
            { ...style, roofStyle, roofRise: arch.roofRise > 0 ? arch.roofRise : style.roofRise },
            wallTopY,
            roofMat,
          );
          if (roof.mesh) enqueueOrdinaryMesh(roof.mesh, building.footprint.outer);
        }

        // Entrances where footways arrive (ground-level buildings only).
        if (entranceMats && !raised && building.height >= 4 && arch.id !== 'blank' && arch.id !== 'greenhouse') {
          for (const { spec, kind } of buildingEntrances(arch.id, building.footprint.outer, pathEnds)) {
            const outside = terrain.sample(spec.x + spec.outX * 1.2, spec.z + spec.outZ * 1.2);
            const doorY = Math.max(baseY, outside);
            for (const mesh of buildEntrance(spec, kind, doorY, outside, entranceMats)) {
              enqueueOrdinaryMesh(mesh, building.footprint.outer);
            }
            entranceCount += 1;
          }
        }
      }
    }

    if (minHeight >= PLAYER_CLEARANCE) {
      continue;
    }
    addCollision(osmBuilding, collisionFootprints, collisionIds);
  }

  // Merge ordinary static façades/roofs/cornices that share a material inside
  // each 256 m render chunk (landmarks stay as separate groups above).
  if (mergePieces.length > 0) {
    const merged = mergePiecesByChunkMaterial(mergePieces, 'MergedBuildings');
    for (const mesh of merged.meshes) {
      group.add(mesh);
    }
    triangleEstimate += merged.triangleEstimate;
    disposers.push(merged.dispose);
  }

  if (detailed && archMats) {
    const windows = createWindowInstances(windowSpecs, archMats, {
      debugColor: debugWindows,
    });
    if (windows) {
      group.add(windows);
      disposers.push(() => {
        const disposeGeo = windows.userData.disposeGeometry as (() => void) | undefined;
        disposeGeo?.();
        windows.traverse((obj) => {
          if (obj instanceof THREE.InstancedMesh) obj.dispose();
        });
      });
    }
    if (!debugWindows) {
      const sills = createWindowSillInstances(windowSpecs, archMats);
      if (sills) {
        group.add(sills);
        disposers.push(() => {
          const disposeGeo = sills.userData.disposeGeometry as (() => void) | undefined;
          disposeGeo?.();
          sills.traverse((obj) => {
            if (obj instanceof THREE.InstancedMesh) obj.dispose();
          });
        });
      }
    }
  }

  disposers.push(() => {
    for (const mat of wallMats.values()) mat.dispose();
    wallMats.clear();
  });
  // Material.clone() drops shader hooks: re-attach the shared façade detail
  // to every cloned wall / roof / trim material (landmarks clone a lot).
  ensureFacadeDetailInTree(group);

  return {
    group,
    collisionFootprints,
    renderedCount,
    skipped,
    triangleEstimate,
    windowCount: windowSpecs.length,
    detailed,
    walkDecks,
    entranceCount,
    pavedFootprints,
    canopyClearFootprints,
    roofDecks,
    roofGearCount,
    disposeExtras: () => {
      for (const dispose of disposers) dispose();
    },
  };
}

/** A ring just outside the outer wall (a cornice or coping), open over the roof. */
function ledgeRing(footprint: RingPolygon, amount: number): RingPolygon {
  return { outer: expandRing(footprint.outer, amount), holes: [footprint.outer] };
}

/** OSM roof:shape first; else the archetype's roof on simple, low footprints. */
function roofStyleFor(building: WorldBuilding, arch: FacadeArchetype): RoofStyleId {
  if (arch.windowRows) return arch.roof;
  const shape = building.tags['roof:shape'];
  if (shape === 'gabled' || shape === 'hipped') return shape;
  if (shape === 'pyramidal') return 'hipped';
  if (shape) return 'flat';
  if (arch.roof === 'flat' || building.isPart) return 'flat';
  if (building.footprint.outer.length > 10 || building.height >= 24) return 'flat';
  return arch.roof;
}

function addCollision(
  building: WorldBuilding,
  footprints: PolygonFootprint[],
  ids: Set<string>,
): void {
  if (ids.has(building.id)) return;
  ids.add(building.id);
  footprints.push(buildingToCollision(building));
}

export function buildingToCollision(building: WorldBuilding): PolygonFootprint {
  return {
    id: building.id,
    vertices: ringToVec2(building.footprint.outer),
    holes: building.footprint.holes.map((hole) => ringToVec2(hole)),
    minHeight: building.minHeight,
  };
}

function hashWallColor(
  id: string,
  buildingType: string | null | undefined,
): number {
  const palette = [0xc2b6a4, 0xb7a790, 0xa89882, 0xb0a69a, 0x9e8f7c, 0xada497];
  if (buildingType === 'dormitory' || buildingType === 'apartments') return 0x9a7f6a;
  if (buildingType === 'garage' || buildingType === 'shed' || buildingType === 'roof') {
    return 0x8f8a84;
  }
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 33 + id.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length]!;
}
