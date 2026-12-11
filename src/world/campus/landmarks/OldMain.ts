import * as THREE from 'three';
import type { RingPolygon, WorldBuilding, WorldLandmark, WorldPathLike } from '../../../data/WorldData';
import type { WalkDeck } from '../../walkDecks';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import { createExtrudedMesh, ringPolygonToShape } from '../ringGeometry';
import { collectWallWindows, ringSignedAreaXZ, type FacadeWindowSpec } from '../architecture/FacadeGenerator';
import { STYLE_CATALOG } from '../architecture/StyleRegistry';
import {
  mergePiecesByChunkMaterial,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

export interface OldMainBuildResult {
  group: THREE.Group;
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
  replacedIds: string[];
  /** Walkable surfaces: stair flight, terrace, forecourt and its steps. */
  walkDecks: WalkDeck[];
  /** World rings that are always solid (stair cheeks, parapets). */
  solids: number[][][];
  /** World rings solid only for bodies below `maxY` (raised paving). */
  raised: Array<{ ring: number[][]; maxY: number }>;
  /** OSM part ids under a walk surface: solid only below this absolute Y. */
  partMaxY: Record<string, number>;
}

/** OSM ids of the Old Main front: the forecourt and the portico steps plinth. */
export const OLD_MAIN_FORECOURT_ID = 'w37861541';
export const OLD_MAIN_TERRACE_PART_ID = 'w387468597';
export const OLD_MAIN_STEPS_ID = 'w387468599';

interface FrontEdge {
  /** Index of the edge start vertex in the outline ring. */
  index: number;
  midX: number;
  midZ: number;
  dirX: number;
  dirZ: number;
  outX: number;
  outZ: number;
  len: number;
  rotY: number;
}

/*
 * Old Main (1930 rebuild), from ground photos of the south front:
 *  - three storeys of rough tan fieldstone with round-arched ground-floor
 *    windows, a light limestone cornice, then a steep grey-green slate
 *    mansard with white pedimented dormers over every bay;
 *  - a giant-order portico of eight Ionic columns carrying a flat
 *    entablature ("OLD MAIN" frieze) and a tall plain attic with two
 *    roundels; no pediment;
 *  - the tower rises behind the attic from a hipped central block:
 *    plain square base, clock stage (round dial under a small gablet,
 *    louvre below, corner pilasters), an open arched belfry with paired
 *    corner columns, entablature, a stone dome, lantern and spire;
 *  - a raised terrace with low stone walls across the front, reached by a
 *    single central stair flight from the lawn.
 *
 * Plan figures come from the OSM building:parts (measured in the portico's
 * local frame: +X along the facade, +Z out to the lawn, origin at the
 * middle of the portico's front edge):
 *  - wall behind the portico / wing fronts at z ≈ -5.8, portico ±11.8;
 *  - columns at z ≈ -1.35, x = -10.3 … +10.3 (8 at 2.95 m), plus a rear
 *    pair at the ends (z ≈ -4.3);
 *  - tower + hipped central block centred at (0, -14.4), block 16.8 m;
 *  - terrace front at z = +3.4 (x -15.5 … 13.9), side strips to x ±25;
 *    steps from z = 3.4 to 8.4;
 *  - chimneys at (±24.6, -8.6); spire top ≈ 46 m.
 * Heights are anchored to the portico floor (terrace level).
 */
const WALL_Z_FALLBACK = -5.8;
const TOWER_Z = -14.4;
const COLUMN_SPACING = 2.951;
const COLUMN_Z = -1.15;
const REAR_COLUMN_Z = -4.3;
/** Portico floor above the lawn at the stair foot (8 risers). */
const TERRACE_RISE = 1.76;
/** Floor → top of column capitals. */
const COLUMN_TOP = 11.6;
/** Floor → wing cornice (the wing walls stop at the portico capitals). */
const WALL_TOP = 11.6;
const MANSARD_RISE = 4.2;
const MANSARD_INSET = 1.7;
const MANSARD_START = 0.25;

/**
 * Hand-built Old Main. Every static piece is merged by material into one
 * mesh each (plus the extruded body, the clock stage and four dials, which
 * tests and tools look up by name).
 */
export function createOldMainLandmark(
  outline: WorldBuilding,
  landmark: WorldLandmark | undefined,
  groundY: number,
  materials: ArchitectureMaterials,
  sampleGround?: (x: number, z: number) => number,
  approach?: {
    forecourt?: WorldBuilding | undefined;
    steps?: readonly WorldPathLike[];
    /** Shared campus paving (world-space detail), used for the forecourt top. */
    paving?: THREE.Material;
  },
): OldMainBuildResult {
  const group = new THREE.Group();
  group.name = 'LandmarkOldMain';
  // Include the OSM `building=steps` plinth in front of Old Main so the
  // batched extrusion does not cover our readable stair flight.
  const replacedIds = [outline.id, OLD_MAIN_STEPS_ID];
  if (approach?.forecourt) replacedIds.push(approach.forecourt.id);

  // Rough fieldstone walls are darker and greyer than the portico limestone
  // (photo, sunlit: stone #d0bd97 vs limestone #efdbb9).
  const stoneMat = materials.walls.historic_stone.clone();
  stoneMat.color.setHex(0xb2a48c);
  stoneMat.roughness = 0.92;
  // Weathered slate reads grey-green, not blue (photo, sunlit #858a7c).
  const slateMat = materials.roofs.slate.clone();
  slateMat.color.setHex(0x5b6159);
  const limeMat = materials.walls.historic_stone;
  const trimMat = materials.trim;
  const columnMat = materials.column;
  const darkMat = materials.glass;
  const brickMat = materials.walls.modern_brick;

  const b = boundsOf(outline.footprint);
  const cx = landmark?.x ?? (b.minX + b.maxX) * 0.5;
  const cz = landmark?.z ?? (b.minZ + b.maxZ) * 0.5;
  const front = findSouthFrontEdge(outline.footprint, cx, cz);

  const frontGroundY = sampleGround
    ? sampleGround(front.midX + front.outX * 6, front.midZ + front.outZ * 6)
    : groundY + 0.05;
  const floorY = Math.max(groundY + 0.6, frontGroundY + TERRACE_RISE);
  const wallTopY = floorY + WALL_TOP;
  const colTopY = floorY + COLUMN_TOP;

  // --- local frame helpers ---
  const frame = new THREE.Matrix4()
    .makeTranslation(front.midX, 0, front.midZ)
    .multiply(new THREE.Matrix4().makeRotationY(front.rotY));
  const toWorld = (lx: number, lz: number) => ({
    x: front.midX + front.dirX * lx + front.outX * lz,
    z: front.midZ + front.dirZ * lx + front.outZ * lz,
  });
  const toLocal = (x: number, z: number) => ({
    x: (x - front.midX) * front.dirX + (z - front.midZ) * front.dirZ,
    z: (x - front.midX) * front.outX + (z - front.midZ) * front.outZ,
  });

  const chunk = primaryChunkKeyForRing(outline.footprint.outer);
  const pieces: ChunkMergePiece[] = [];
  const extraDisposers: Array<() => void> = [];
  const tmp = new THREE.Matrix4();
  const rot = new THREE.Matrix4();
  const putWorld = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    geo.clearGroups();
    pieces.push({ geometry: geo, material: mat, castShadow: true, receiveShadow: true, chunkKey: chunk });
  };
  /** Place geometry at local (lx, y, lz), rotated ry about local Y. */
  const put = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    lx: number,
    y: number,
    lz: number,
    ry = 0,
  ) => {
    tmp.makeTranslation(lx, y, lz);
    if (ry) tmp.multiply(rot.makeRotationY(ry));
    tmp.premultiply(frame);
    geo.applyMatrix4(tmp);
    putWorld(geo, mat);
  };
  /** Axis-aligned local box from its bottom face: x/z centre, y0 = bottom. */
  const box = (
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    lx: number,
    y0: number,
    lz: number,
    ry = 0,
  ) => put(new THREE.BoxGeometry(w, h, d), mat, lx, y0 + h * 0.5, lz, ry);
  /** Local box spanning [x0,x1] × [y0,y1] × [z0,z1]. */
  const span = (
    mat: THREE.Material,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
  ) => box(x1 - x0, y1 - y0, z1 - z0, mat, (x0 + x1) * 0.5, y0, (z0 + z1) * 0.5);

  // --- body: the outline with the portico pulled back to the wall plane ---
  const ring = outline.footprint.outer;
  const n = ring.length;
  const prev = ring[(front.index - 1 + n) % n]!;
  const next = ring[(front.index + 2) % n]!;
  const prevZ = toLocal(prev[0]!, prev[1]!).z;
  const nextZ = toLocal(next[0]!, next[1]!).z;
  let wallZ = WALL_Z_FALLBACK;
  let visualOuter: number[][];
  if (prevZ < -2 && nextZ < -2 && n > 5) {
    // Drop the two portico corners: the wing fronts meet behind the columns.
    wallZ = (prevZ + nextZ) * 0.5;
    visualOuter = ring.filter((_, i) => i !== front.index && i !== (front.index + 1) % n);
  } else {
    visualOuter = insetFrontEdge(ring, front, -WALL_Z_FALLBACK);
  }
  const visualFootprint: RingPolygon = { outer: visualOuter, holes: outline.footprint.holes };

  const body = createExtrudedMesh(visualFootprint, wallTopY - groundY, [stoneMat, slateMat], {
    castShadow: true,
    receiveShadow: true,
  });
  if (body) {
    body.position.y = groundY;
    body.name = 'OldMainBody';
    group.add(body);
  }

  // Limestone cornice band at the wall head.
  const corniceRing = offsetRingMiter(visualOuter, 0.45);
  const cornice = extrudeRing(corniceRing, wallTopY - 0.55, 0.55);
  if (cornice) putWorld(cornice, trimMat);
  // Ground-floor string course (photo: light band under the first-floor sills).
  const course = extrudeRing(offsetRingMiter(visualOuter, 0.12), floorY + 3.95, 0.25);
  if (course) putWorld(course, trimMat);

  // --- slate mansard over the whole outline ---
  const mansardTopY = wallTopY + MANSARD_RISE;
  const r0 = offsetRingMiter(visualOuter, MANSARD_START);
  let r1: number[][] | null = null;
  for (const inset of [MANSARD_INSET, 1.2, 0.8]) {
    const candidate = offsetRingMiter(visualOuter, -inset);
    if (ringKeepsEdgeDirections(visualOuter, candidate)) {
      r1 = candidate;
      break;
    }
  }
  if (r1) {
    putWorld(createMansardGeometry(r0, r1, wallTopY, mansardTopY), slateMat);
    const cap = createFlatCapGeometry(r1, mansardTopY);
    if (cap) putWorld(cap, slateMat);
  }

  // Hipped roof over the central block, from which the tower rises.
  {
    const geo = new THREE.CylinderGeometry(11.6 / Math.SQRT2 * 1.0, 16.8 / Math.SQRT2, 1.9, 4, 1);
    geo.rotateY(Math.PI / 4);
    put(geo, slateMat, 0, mansardTopY - 0.1 + 0.95, TOWER_Z);
  }

  // Brick chimneys at the pavilion junctions.
  for (const side of [-1, 1]) {
    box(2.2, floorY + 20.4 - wallTopY, 1.7, brickMat, side * 24.6, wallTopY, -8.6);
    box(2.6, 0.3, 2.1, trimMat, side * 24.6, floorY + 20.4, -8.6);
  }

  // --- tower ---
  const baseTop = floorY + 18.9;
  box(9.0, baseTop - (floorY + 14.6), 9.0, limeMat, 0, floorY + 14.6, TOWER_Z);
  box(9.5, 0.4, 9.5, trimMat, 0, baseTop, TOWER_Z);

  const stageY0 = baseTop + 0.4;
  const stageH = 5.6;
  const stageW = 6.2;
  const towerWorld = toWorld(0, TOWER_Z);
  const clockStage = new THREE.Mesh(new THREE.BoxGeometry(stageW, stageH, stageW), limeMat);
  clockStage.position.set(towerWorld.x, stageY0 + stageH * 0.5, towerWorld.z);
  clockStage.rotation.y = front.rotY;
  clockStage.castShadow = true;
  clockStage.receiveShadow = true;
  clockStage.name = 'OldMainClockStage';
  group.add(clockStage);
  box(6.8, 0.35, 6.8, trimMat, 0, stageY0, TOWER_Z);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(0.7, stageH, 0.7, trimMat, sx * 2.95, stageY0, TOWER_Z + sz * 2.95);
    }
  }
  const stageTop = stageY0 + stageH;
  box(7.0, 0.45, 7.0, trimMat, 0, stageTop, TOWER_Z);

  const clockY = stageY0 + 3.7;
  const clockR = 0.85;
  const dialGeo = new THREE.CircleGeometry(clockR, 16);
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2;
    const sn = Math.sin(ry);
    const cs = Math.cos(ry);
    const at = (d: number, lat = 0) => ({ lx: sn * d + cs * lat, lz: TOWER_Z + cs * d - sn * lat });
    // Dial (named, separate: tests check it sits outside the stage).
    const dialPos = at(stageW * 0.5 + 0.06);
    const dw = toWorld(dialPos.lx, dialPos.lz);
    const dial = new THREE.Mesh(dialGeo, materials.clockFace);
    dial.position.set(dw.x, clockY, dw.z);
    dial.rotation.y = front.rotY + ry;
    dial.name = 'OldMainClockFace';
    group.add(dial);
    // Bezel and hands (painted-size details, merged into the dark group).
    const bz = at(stageW * 0.5 + 0.04);
    put(new THREE.RingGeometry(clockR, clockR + 0.16, 16), darkMat, bz.lx, clockY, bz.lz, ry);
    const hp = at(stageW * 0.5 + 0.09);
    const hour = new THREE.BoxGeometry(0.12, 0.55, 0.04);
    hour.translate(0, 0.24, 0);
    hour.rotateZ(-0.9);
    put(hour, darkMat, hp.lx, clockY, hp.lz, ry);
    const minute = new THREE.BoxGeometry(0.08, 0.75, 0.04);
    minute.translate(0, 0.34, 0);
    minute.rotateZ(0.35);
    put(minute, darkMat, hp.lx, clockY, hp.lz, ry);
    // Louvre below the dial.
    const lv = at(stageW * 0.5 + 0.03);
    box(1.3, 1.8, 0.08, slateMat, lv.lx, stageY0 + 0.9, lv.lz, ry);
    // Small gablet over the dial, just under the stage cornice.
    const pd = at(stageW * 0.5);
    put(createPedimentGeometry(3.6, 0.8, 0.6), trimMat, pd.lx, stageTop - 0.95, pd.lz, ry);
    box(3.6, 0.2, 0.6, trimMat, pd.lx, stageTop - 1.15, pd.lz, ry);
  }

  // Open belfry: four arched panels with real openings (sky shows through).
  const belY0 = stageTop + 0.45;
  const belH = 7.0;
  const belHalf = 2.7;
  const panelDepth = 0.8;
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2;
    const width = k % 2 === 0 ? belHalf * 2 : (belHalf - panelDepth) * 2;
    const geo = createArchedPanelGeometry(width, belH, 0.85, 0.8, 5.0, panelDepth);
    geo.translate(0, 0, belHalf - panelDepth);
    put(geo, limeMat, Math.sin(ry) * 0, belY0, TOWER_Z, ry);
    // Balustrade in the opening.
    const sn = Math.sin(ry);
    const cs = Math.cos(ry);
    const d = belHalf - panelDepth * 0.5;
    box(1.7, 0.7, 0.22, trimMat, sn * d, belY0 + 0.8, TOWER_Z + cs * d, ry);
  }
  const belColGeo = () => new THREE.CylinderGeometry(0.22, 0.26, belH, 8, 1, true);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      put(belColGeo(), columnMat, sx * 2.85, belY0 + belH * 0.5, TOWER_Z + sz * 2.2);
      put(belColGeo(), columnMat, sx * 2.2, belY0 + belH * 0.5, TOWER_Z + sz * 2.85);
    }
  }
  const belTop = belY0 + belH;
  box(6.5, 1.25, 6.5, trimMat, 0, belTop, TOWER_Z);
  box(7.0, 0.32, 7.0, trimMat, 0, belTop + 1.25, TOWER_Z);

  const drumY0 = belTop + 1.57;
  put(new THREE.CylinderGeometry(2.55, 2.6, 0.7, 16, 1, true), limeMat, 0, drumY0 + 0.35, TOWER_Z);
  const domeGeo = new THREE.SphereGeometry(2.5, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  domeGeo.scale(1, 1.1, 1);
  put(domeGeo, limeMat, 0, drumY0 + 0.7, TOWER_Z);
  const lanternY0 = drumY0 + 0.7 + 2.5 * 1.1 - 0.25;
  put(new THREE.CylinderGeometry(0.6, 0.72, 1.8, 8, 1, true), limeMat, 0, lanternY0 + 0.9, TOWER_Z);
  put(new THREE.CylinderGeometry(0.85, 0.85, 0.22, 8), trimMat, 0, lanternY0 + 1.91, TOWER_Z);
  put(new THREE.ConeGeometry(0.5, 2.7, 8), limeMat, 0, lanternY0 + 2.02 + 1.35, TOWER_Z);
  // Tests and tools look the dome up by name: keep a marker at its apex.
  const domeMarker = new THREE.Object3D();
  domeMarker.name = 'OldMainDome';
  const domeApex = toWorld(0, TOWER_Z);
  domeMarker.position.set(domeApex.x, drumY0 + 0.7 + 2.75, domeApex.z);
  group.add(domeMarker);

  // --- terrace, stairs, portico ---
  const terraceBottom = Math.min(groundY, frontGroundY) - 0.4;
  const stairX = -0.45;
  const stairHalf = 5.2;
  const terraceFront = 3.4;
  const stairFoot = 8.4;
  // Centre terrace (under the portico) and side strips along the wings.
  span(stoneMat, -15.5, 13.9, terraceBottom, floorY, wallZ - 0.3, terraceFront);
  span(stoneMat, -25.4, -15.5, terraceBottom, floorY, wallZ - 0.3, 0.4);
  span(stoneMat, 13.9, 23.8, terraceBottom, floorY, wallZ - 0.3, 0.0);
  // Paving on top.
  span(trimMat, -15.2, 13.6, floorY - 0.03, floorY + 0.03, wallZ, terraceFront - 0.3);
  // Low walls along the terrace edges (planter walls in the photos).
  const parapetTop = floorY + 0.6;
  const wall = (x0: number, x1: number, z0: number, z1: number) => {
    span(stoneMat, x0, x1, floorY - 0.05, parapetTop, z0, z1);
    span(trimMat, x0 - 0.05, x1 + 0.05, parapetTop, parapetTop + 0.12, z0 - 0.05, z1 + 0.05);
  };
  wall(-15.5, stairX - stairHalf - 0.6, terraceFront - 0.45, terraceFront);
  wall(stairX + stairHalf + 0.6, 13.9, terraceFront - 0.45, terraceFront);
  wall(-25.4, -15.5, -0.05, 0.4);
  wall(13.9, 23.8, -0.45, 0.0);
  wall(-15.95, -15.5, 0.4, terraceFront);
  wall(13.9, 14.35, 0.0, terraceFront);

  // The flight lands on the forecourt paving when there is one.
  const forecourtTopY = (() => {
    const ring = approach?.forecourt?.footprint.outer;
    if (!ring || !sampleGround) return frontGroundY;
    let top = frontGroundY;
    for (const p of ring) top = Math.max(top, sampleGround(p[0]!, p[1]!));
    return top + 0.04;
  })();
  const stairBaseY = forecourtTopY;
  // Single central flight from the lawn (sized to the OSM steps plinth,
  // which stays in collision) between stone cheek walls.
  const steps = 8;
  const rise = (floorY - stairBaseY) / steps;
  const run = (stairFoot - terraceFront) / steps;
  for (let s = 0; s < steps; s++) {
    const z1 = stairFoot - s * run;
    span(trimMat, stairX - stairHalf, stairX + stairHalf, terraceBottom, stairBaseY + (s + 1) * rise, z1 - run, z1);
  }
  for (const side of [-1, 1]) {
    const x = stairX + side * (stairHalf + 0.3);
    span(stoneMat, x - 0.3, x + 0.3, terraceBottom, parapetTop, terraceFront - 0.45, stairFoot + 0.2);
    span(trimMat, x - 0.35, x + 0.35, parapetTop, parapetTop + 0.12, terraceFront - 0.5, stairFoot + 0.25);
  }

  // --- walkable front: terrace decks, forecourt, step flights ---
  // The terrace, its flight and the semicircular forecourt are OSM building
  // parts; as solids they stopped the player at the foot of the stairs and
  // the west footway ran into the terrace end. Walk surfaces + raised-only
  // collision make the real route work: lawn walks → forecourt steps →
  // forecourt → central flight → terrace, and the west footway → steps →
  // landing → terrace walk along the wing.
  const walkDecks: WalkDeck[] = [];
  const solids: number[][][] = [];
  const raised: Array<{ ring: number[][]; maxY: number }> = [];
  const partMaxY: Record<string, number> = {};
  const ground = (x: number, z: number) => (sampleGround ? sampleGround(x, z) : groundY);
  const localRing = (x0: number, x1: number, z0: number, z1: number): number[][] =>
    [toWorld(x0, z0), toWorld(x1, z0), toWorld(x1, z1), toWorld(x0, z1)].map((p) => [p.x, p.z]);
  /** Flat or sloped deck over local x0..x1 × z0..z1, rising along `axis`. */
  const localDeck = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    y0: number,
    y1 = y0,
    axis: 'x' | 'z' = 'x',
  ) => {
    const a = axis === 'x' ? toWorld(x0, (z0 + z1) / 2) : toWorld((x0 + x1) / 2, z0);
    const b = axis === 'x' ? toWorld(x1, (z0 + z1) / 2) : toWorld((x0 + x1) / 2, z1);
    const half = axis === 'x' ? Math.abs(z1 - z0) / 2 : Math.abs(x1 - x0) / 2;
    walkDecks.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, halfWidth: half, ya: y0, yb: y1 });
  };
  // Terrace top (centre + wing strips) and the central flight.
  localDeck(-15.5, 13.9, wallZ, terraceFront, floorY);
  localDeck(-25.4, -15.5, wallZ, 0.4, floorY);
  localDeck(13.9, 23.8, wallZ, 0.0, floorY);
  localDeck(stairX - stairHalf, stairX + stairHalf, stairFoot + 0.3, terraceFront, stairBaseY, floorY, 'z');
  // Parapets and stair cheeks are solid at every height.
  const parapetRings: Array<[number, number, number, number]> = [
    [-15.5, stairX - stairHalf - 0.6, terraceFront - 0.45, terraceFront],
    [stairX + stairHalf + 0.6, 13.9, terraceFront - 0.45, terraceFront],
    [-25.4, -15.5, -0.05, 0.4],
    [13.9, 23.8, -0.45, 0.0],
    [-15.95, -15.5, 0.4, terraceFront],
    [13.9, 14.35, 0.0, terraceFront],
  ];
  for (const side of [-1, 1]) {
    const x = stairX + side * (stairHalf + 0.3);
    parapetRings.push([x - 0.3, x + 0.3, terraceFront - 0.45, stairFoot + 0.2]);
  }
  for (const [x0, x1, z0, z1] of parapetRings) solids.push(localRing(x0, x1, z0, z1));
  partMaxY[OLD_MAIN_TERRACE_PART_ID] = floorY - 0.3;

  // West approach: the footway along the west pavilion climbs to a landing
  // at the end of the terrace walk (OSM steps w482124776, footway w482124778).
  {
    const landing0 = -27.6;
    const flight0 = -33.6;
    const zIn = -1.7;
    const zOut = 1.0;
    const footY = ground(toWorld(flight0, (zIn + zOut) / 2).x, toWorld(flight0, (zIn + zOut) / 2).z);
    const rise = floorY - footY;
    if (rise > 0.3) {
      span(stoneMat, landing0, -25.4, terraceBottom, floorY, zIn, zOut);
      span(trimMat, landing0 + 0.15, -25.4, floorY - 0.03, floorY + 0.03, zIn, zOut - 0.15);
      const n = Math.max(2, Math.round(rise / 0.17));
      const runW = (landing0 - flight0) / n;
      for (let i = 0; i < n; i++) {
        span(trimMat, flight0 + i * runW, landing0, Math.min(footY, terraceBottom), footY + (i + 1) * (rise / n), zIn, zOut);
      }
      // Outer cheek wall + coping along the flight and landing.
      span(stoneMat, flight0, -25.4, terraceBottom, floorY + 0.6, zOut, zOut + 0.35);
      span(trimMat, flight0 - 0.05, -25.4, floorY + 0.6, floorY + 0.72, zOut - 0.05, zOut + 0.4);
      solids.push(localRing(flight0, -25.4, zOut, zOut + 0.35));
      localDeck(landing0, -25.4, zIn, zOut, floorY);
      localDeck(flight0, landing0, zIn, zOut, footY, floorY);
    }
  }

  // Forecourt: the raised semicircular paving the flight lands on.
  const forecourt = approach?.forecourt;
  if (forecourt) {
    const ring = forecourt.footprint.outer;
    const topY = forecourtTopY;
    let lowY = Infinity;
    for (const p of ring) lowY = Math.min(lowY, ground(p[0]!, p[1]!));
    const base = Math.min(lowY, terraceBottom) - 0.3;
    const ownPaving = approach?.paving ? null : new THREE.MeshStandardMaterial({ color: 0xc9c2b4, roughness: 0.9 });
    const paving = approach?.paving ?? ownPaving!;
    const slab = createExtrudedMesh(forecourt.footprint, topY - base, [stoneMat, paving], {
      castShadow: false,
      receiveShadow: true,
    });
    if (slab) {
      slab.position.y = base;
      slab.name = 'OldMainForecourt';
      group.add(slab);
      extraDisposers.push(() => {
        slab.geometry.dispose();
        ownPaving?.dispose();
      });
    }
    walkDecks.push({ ax: 0, az: 0, bx: 0, bz: 0, halfWidth: 0, ya: topY, yb: topY, polygon: ring });
    raised.push({ ring, maxY: topY - 0.3 });

    // Short flights where the lawn walks meet the forecourt wall (OSM steps
    // polygons just outside its edge).
    const signedArea = ringSignedAreaXZ(ring);
    for (const st of approach?.steps ?? []) {
      const poly = st.polygon?.outer;
      if (!poly || poly.length < 3) continue;
      let cx0 = 0;
      let cz0 = 0;
      for (const p of poly) {
        cx0 += p[0]!;
        cz0 += p[1]!;
      }
      cx0 /= poly.length;
      cz0 /= poly.length;
      // Nearest forecourt edge.
      let best: { d: number; ex: number; ez: number; nx: number; nz: number; tx: number; tz: number } | null = null;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        const dx = b[0]! - a[0]!;
        const dz = b[1]! - a[1]!;
        const len = Math.hypot(dx, dz);
        if (len < 0.5) continue;
        const t = Math.max(0, Math.min(1, ((cx0 - a[0]!) * dx + (cz0 - a[1]!) * dz) / (len * len)));
        const ex = a[0]! + dx * t;
        const ez = a[1]! + dz * t;
        const d = Math.hypot(cx0 - ex, cz0 - ez);
        // Outward normal: right of the edge for a clockwise ring.
        const sgn = signedArea > 0 ? 1 : -1;
        const nx = (dz / len) * sgn;
        const nz = (-dx / len) * sgn;
        if (!best || d < best.d) best = { d, ex, ez, nx, nz, tx: dx / len, tz: dz / len };
      }
      if (!best || best.d > 2.5) continue;
      // Make sure the normal points away from the forecourt interior.
      if ((cx0 - best.ex) * best.nx + (cz0 - best.ez) * best.nz < 0) {
        best.nx = -best.nx;
        best.nz = -best.nz;
      }
      const span0 = 1.1; // half width along the wall
      let length = 1.4;
      let footY = ground(best.ex + best.nx * length, best.ez + best.nz * length);
      let rise = topY - footY;
      if (rise < 0.12) continue;
      length = Math.max(1.0, (Math.ceil(rise / 0.16) * 0.34));
      footY = ground(best.ex + best.nx * length, best.ez + best.nz * length);
      rise = topY - footY;
      const n = Math.max(2, Math.ceil(rise / 0.16));
      const run = length / n;
      const ang = Math.atan2(-best.tz, best.tx);
      for (let i = 0; i < n; i++) {
        const d0 = i * run;
        const top = topY - i * (rise / n);
        const geo = new THREE.BoxGeometry(span0 * 2, top - base, run);
        geo.applyMatrix4(
          new THREE.Matrix4()
            .makeTranslation(
              best.ex + best.nx * (d0 + run / 2),
              base + (top - base) / 2,
              best.ez + best.nz * (d0 + run / 2),
            )
            .multiply(new THREE.Matrix4().makeRotationY(ang)),
        );
        putWorld(geo, trimMat);
      }
      walkDecks.push({
        ax: best.ex - best.nx * 0.05,
        az: best.ez - best.nz * 0.05,
        bx: best.ex + best.nx * length,
        bz: best.ez + best.nz * length,
        halfWidth: span0,
        ya: topY,
        yb: footY,
      });
    }
  }

  // Giant Ionic order: eight across the front plus a rear pair at the ends.
  const columnSpots: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) columnSpots.push([(i - 3.5) * COLUMN_SPACING, COLUMN_Z]);
  columnSpots.push([-3.5 * COLUMN_SPACING, REAR_COLUMN_Z], [3.5 * COLUMN_SPACING, REAR_COLUMN_Z]);
  const shaftH = COLUMN_TOP - 0.3 - 0.25 - 0.45 - 0.15;
  for (const [x, z] of columnSpots) {
    box(1.3, 0.3, 1.3, trimMat, x, floorY, z);
    put(new THREE.CylinderGeometry(0.62, 0.68, 0.25, 12), trimMat, x, floorY + 0.3 + 0.125, z);
    put(new THREE.CylinderGeometry(0.45, 0.53, shaftH, 12, 1, true), columnMat, x, floorY + 0.55 + shaftH * 0.5, z);
    // Ionic capital: volute block wider across the facade, then the abacus.
    box(1.45, 0.45, 1.0, trimMat, x, floorY + 0.55 + shaftH, z);
    box(1.25, 0.15, 1.25, trimMat, x, colTopY - 0.15, z);
  }
  // Antae pilasters where the portico meets the wall.
  for (const side of [-1, 1]) {
    span(limeMat, side * 10.33 - 0.5, side * 10.33 + 0.5, floorY, colTopY, wallZ - 0.1, wallZ + 0.25);
  }
  // Flat entablature, cornice and tall attic (no pediment).
  span(trimMat, -11.5, 11.5, colTopY, colTopY + 1.3, wallZ - 0.2, -0.5);
  span(trimMat, -11.9, 11.9, colTopY + 1.3, colTopY + 1.65, wallZ - 0.2, 0.05);
  span(limeMat, -11.6, 11.6, colTopY + 1.65, colTopY + 3.95, wallZ - 0.2, -0.45);
  span(trimMat, -11.8, 11.8, colTopY + 3.95, colTopY + 4.2, wallZ - 0.2, -0.3);
  // Attic panel and roundels.
  span(trimMat, -6.3, 6.3, colTopY + 2.15, colTopY + 3.45, -0.45, -0.39);
  for (const side of [-1, 1]) {
    const disc = new THREE.CylinderGeometry(0.62, 0.62, 0.12, 12);
    disc.rotateX(Math.PI / 2);
    put(disc, trimMat, side * 9.3, colTopY + 2.8, -0.39);
  }

  // --- windows ---
  const windowSpecs: FacadeWindowSpec[] = [];
  const archSpecs: FacadeWindowSpec[] = [];
  const style = {
    ...STYLE_CATALOG.historic_stone,
    window: {
      ...STYLE_CATALOG.historic_stone.window,
      floors: 3,
      windowWidth: 1.3,
      windowHeight: 2.2,
      gapX: 2.1,
      gapY: 1.9,
      edgeMargin: 1.5,
      sillHeight: 0.7,
    },
  };
  const collected = collectWallWindows(visualFootprint, style, {
    baseY: floorY,
    // collectWallWindows reserves headroom per floor; give it the mansard
    // height so the third storey is laid out (rows stay under the cornice).
    wallTopY: floorY + 13.5,
    minWorldY: groundY,
    maxEdges: Number.POSITIVE_INFINITY,
  });
  for (const w of collected) {
    const l = toLocal(w.x, w.z);
    // The bays behind the portico are placed by hand below.
    if (Math.abs(l.x) < 12.2 && l.z > wallZ - 1.5 && l.z < 1) continue;
    windowSpecs.push(w);
    if (w.y < floorY + 2.6) archSpecs.push(w);
  }
  const pushLocalWin = (lx: number, y: number, w: number, h: number, arched: boolean) => {
    const p = toWorld(lx, wallZ + 0.1);
    const spec = { x: p.x, y, z: p.z, rotY: front.rotY, width: w, height: h };
    windowSpecs.push(spec);
    if (arched) archSpecs.push(spec);
  };
  for (let j = 0; j < 7; j++) {
    const lx = (j - 3) * COLUMN_SPACING;
    if (j >= 2 && j <= 4) pushLocalWin(lx, floorY + 1.3, 1.6, 2.6, true);
    else pushLocalWin(lx, floorY + 1.7, 1.3, 2.0, true);
    pushLocalWin(lx, floorY + 5.9, 1.3, 2.4, false);
    pushLocalWin(lx, floorY + 9.9, 1.3, 2.0, false);
  }
  // Round heads over the ground-floor openings, with light voussoirs.
  for (const s of archSpecs) {
    const r = s.width * 0.5;
    const nx = Math.sin(s.rotY);
    const nz = Math.cos(s.rotY);
    const top = s.y + s.height * 0.5;
    const head = new THREE.CircleGeometry(r, 10, 0, Math.PI);
    head.rotateY(s.rotY);
    head.translate(s.x + nx * 0.06, top, s.z + nz * 0.06);
    putWorld(head, darkMat);
    const vous = new THREE.RingGeometry(r + 0.02, r + 0.18, 10, 1, 0, Math.PI);
    vous.rotateY(s.rotY);
    vous.translate(s.x - nx * 0.02, top, s.z - nz * 0.02);
    putWorld(vous, trimMat);
  }
  // White pedimented dormers on the mansard above every top-floor bay.
  const topRow = windowSpecs.filter((w) => w.y > floorY + 8.5 && w.y < wallTopY);
  for (const s of topRow) {
    const l = toLocal(s.x, s.z);
    if (Math.abs(l.x) < 12.2 && l.z > wallZ - 1.5 && l.z < 1) continue; // attic covers these
    const nx = Math.sin(s.rotY);
    const nz = Math.cos(s.rotY);
    const wx = s.x - nx * 0.1;
    const wz = s.z - nz * 0.1;
    const m = new THREE.Matrix4()
      .makeTranslation(wx, 0, wz)
      .multiply(new THREE.Matrix4().makeRotationY(s.rotY));
    const dormer = new THREE.BoxGeometry(1.55, 2.2, 2.0);
    dormer.translate(0, wallTopY + 0.3 + 1.1, -1.0);
    dormer.applyMatrix4(m);
    putWorld(dormer, trimMat);
    const gable = createPedimentGeometry(1.85, 0.7, 2.2);
    gable.translate(0, wallTopY + 2.5, -0.95);
    gable.applyMatrix4(m);
    putWorld(gable, trimMat);
    windowSpecs.push({
      x: wx + nx * 0.08,
      y: wallTopY + 1.4,
      z: wz + nz * 0.08,
      rotY: s.rotY,
      width: 0.95,
      height: 1.35,
    });
  }

  // --- merge everything static by material ---
  const merged = mergePiecesByChunkMaterial(pieces, 'OldMainPortico', { groupByShadow: true });
  for (const mesh of merged.meshes) group.add(mesh);
  let triangleEstimate = merged.triangleEstimate + windowSpecs.length * 12;
  if (body) triangleEstimate += estimateTris(body);
  triangleEstimate += 12 + 4 * 16;
  group.userData.disposeExtras = () => {
    for (const d of extraDisposers) d();
    merged.dispose();
    dialGeo.dispose();
    stoneMat.dispose();
    slateMat.dispose();
  };

  return { group, windowSpecs, triangleEstimate, replacedIds, walkDecks, solids, raised, partMaxY };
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
        index: i,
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
      index: -1,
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

/** Offset a ring by `amount` (positive = outward) keeping edges parallel (mitred corners). */
function offsetRingMiter(ring: number[][], amount: number): number[][] {
  const n = ring.length;
  const sign = ringSignedAreaXZ(ring) >= 0 ? 1 : -1;
  const normal = (a: number[], b: number[]) => {
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const l = Math.hypot(dx, dz) || 1;
    return [(sign * dz) / l, (-sign * dx) / l] as const;
  };
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i - 1 + n) % n]!;
    const c = ring[i]!;
    const q = ring[(i + 1) % n]!;
    const n0 = normal(p, c);
    const n1 = normal(c, q);
    const denom = Math.max(0.25, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
    const k = amount / denom;
    out.push([c[0]! + (n0[0] + n1[0]) * k, c[1]! + (n0[1] + n1[1]) * k]);
  }
  return out;
}

/** True when every offset edge still points the same way as its source edge. */
function ringKeepsEdgeDirections(src: number[][], off: number[][]): boolean {
  const n = src.length;
  for (let i = 0; i < n; i++) {
    const a = src[i]!;
    const b = src[(i + 1) % n]!;
    const c = off[i]!;
    const d = off[(i + 1) % n]!;
    const dot = (b[0]! - a[0]!) * (d[0]! - c[0]!) + (b[1]! - a[1]!) * (d[1]! - c[1]!);
    if (dot <= 0.05) return false;
  }
  return Math.sign(ringSignedAreaXZ(off)) === Math.sign(ringSignedAreaXZ(src));
}

/** Extrude a ring from y0 by `height` (sides + lids, no groups). */
function extrudeRing(ring: number[][], y0: number, height: number): THREE.BufferGeometry | null {
  const shape = ringPolygonToShape({ outer: ring, holes: [] });
  if (!shape) return null;
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  return geo;
}

/** Sloped mansard skirt between the lower ring (y0) and the inset upper ring (y1). */
function createMansardGeometry(
  lower: number[][],
  upper: number[][],
  y0: number,
  y1: number,
): THREE.BufferGeometry {
  const n = lower.length;
  const sign = ringSignedAreaXZ(lower) >= 0 ? 1 : -1;
  const pos: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a0 = lower[i]!;
    const b0 = lower[j]!;
    const a1 = upper[i]!;
    const b1 = upper[j]!;
    const A = new THREE.Vector3(a0[0]!, y0, a0[1]!);
    const B = new THREE.Vector3(b0[0]!, y0, b0[1]!);
    const C = new THREE.Vector3(b1[0]!, y1, b1[1]!);
    const D = new THREE.Vector3(a1[0]!, y1, a1[1]!);
    // Outward horizontal normal of this edge.
    const dx = b0[0]! - a0[0]!;
    const dz = b0[1]! - a0[1]!;
    const ox = sign * dz;
    const oz = -sign * dx;
    const fn = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A));
    const flip = fn.x * ox + fn.z * oz < 0;
    const quad = flip ? [A, C, B, A, D, C] : [A, B, C, A, C, D];
    for (const v of quad) pos.push(v.x, v.y, v.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Flat upward-facing cap over a ring. */
function createFlatCapGeometry(ring: number[][], y: number): THREE.BufferGeometry | null {
  const contour = ring.map((p) => new THREE.Vector2(p[0]!, p[1]!));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  if (faces.length === 0) return null;
  const pos: number[] = [];
  for (const [i0, i1, i2] of faces) {
    const a = contour[i0!]!;
    let b = contour[i1!]!;
    let c = contour[i2!]!;
    // Face up: three.js normals are (b - a) × (c - a); with points in XZ its
    // Y component is (b.z - a.z)(c.x - a.x) - (b.x - a.x)(c.z - a.z).
    const ny = (b.y - a.y) * (c.x - a.x) - (b.x - a.x) * (c.y - a.y);
    if (ny < 0) [b, c] = [c, b];
    pos.push(a.x, y, a.y, b.x, y, b.y, c.x, y, c.y);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Wall panel with a round-arched opening, extruded along +Z from 0 to depth. */
function createArchedPanelGeometry(
  width: number,
  height: number,
  openHalf: number,
  sill: number,
  spring: number,
  depth: number,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, height);
  shape.lineTo(-hw, height);
  shape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-openHalf, sill);
  hole.lineTo(openHalf, sill);
  hole.lineTo(openHalf, spring);
  const segs = 10;
  for (let s = 1; s < segs; s++) {
    const t = (s / segs) * Math.PI;
    hole.lineTo(Math.cos(t) * openHalf, spring + Math.sin(t) * openHalf);
  }
  hole.lineTo(-openHalf, spring);
  hole.closePath();
  shape.holes.push(hole);
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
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

/** Triangular prism: base on y = 0, ridge along Z at `rise`. */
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
  // Flat facets: split vertices so the gable faces do not smooth into the slopes.
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.computeVertexNormals();
  return flat;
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
