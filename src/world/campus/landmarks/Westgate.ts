import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';
import type { WalkDeck } from '../../walkDecks';
import { ringSignedAreaXZ } from '../architecture/FacadeGenerator';
import {
  buildFacadeWalls,
  buildFootprintLid,
  createFacadeMaterials,
} from '../architecture/FacadeGeometry';
import { FACADE_ARCHETYPES, type FacadeArchetype } from '../architecture/PennStateFacades';
import {
  mergePiecesByChunkMaterial,
  primaryChunkKeyForRing,
  type ChunkMergePiece,
} from '../mergeChunkMeshes';

/**
 * Westgate Building (formerly the IST Building; Rafael Viñoly, 2004), w431220608.
 *
 * Read from ground photos (Wikimedia Commons category "Information Sciences and
 * Technology Building", Viñoly's project photo):
 *  - floors 1–2: an orthogonal base, glass curtain between brick, set back under
 *  - floor 3: a serpentine ribbon of pale silver metal panels with one long
 *    glass band, cantilevered past the base over a deep dark-grey soffit;
 *  - tall red-brown brick "box columns" that rise through and above the ribbon;
 *  - a raised student walkway runs straight through the building as a covered
 *    passage (glass curtain on one side, brick on the other, a warm lit
 *    soffit), crosses North Atherton Street in a glazed bridge under the
 *    ribbon, and leaves both ends as open bridges with brick parapets, stone
 *    coping, a dark steel rail and an LED strip, ramping down to grade.
 *
 * Heights come from the photos (OSM says 3 levels / 10.2 m; the building reads
 * ~20 m to the ribbon top with towers ~5 m above it).
 */

// Section heights above the pad (metres). Real Westgate reads ~25 m to the
// tower tops: two tall base storeys, a three-storey-tall metal ribbon.
const BASE_TOP = 12.4;
const RIBBON_TOP = 20.5;
const PARAPET = 0.45;
/** Ribbon cantilever past the base face. */
const CANTILEVER = 3.0;
/** Half-width of the opening for North Atherton Street (12 m road + verges). */
const ROAD_HALF = 12.5;

// North Atherton Street centreline where it passes under (OSM w487455617).
const ROAD_A: [number, number] = [-467.4, 316.2];
const ROAD_B: [number, number] = [-486.0, 287.3];

/**
 * The raised student walkway (OSM footways 46196524 / 472263708 / 472263707):
 * it runs through the building as a covered passage, crosses Atherton in a
 * glazed bridge, and leaves both ends as open bridges with brick parapets.
 * Straightened between its two ends (it bends by under 9 m).
 */
const WALK_W: [number, number] = [-559.0, 359.5];
const WALK_E: [number, number] = [-395.0, 245.5];
/** Half-width of the passage through the building. */
const CORR_HALF = 6.0;
/** Clear height of the passage (deck to lit soffit). */
const CORR_CLEAR = 4.8;
const SLAB = 0.7;
/** Open approach bridges: half-width, parapet, ramp grade. */
const RAMP_HALF = 2.6;
const WALL_T = 0.35;
const PARAPET_H = 1.05;
const RAMP_GRADE = 0.07;
/** Clearance from the road surface to the underside of the bridge slab. */
const ROAD_CLEAR = 5.0;

// Penn State campus grid here is turned ~43° (the base blocks follow it).
const GRID_U: [number, number] = [Math.cos((137 * Math.PI) / 180), Math.sin((137 * Math.PI) / 180)];
const GRID_V: [number, number] = [GRID_U[1], -GRID_U[0]];

/** OSM ring indices that outline the ribbon (tower notches dropped). */
const RIBBON_INDICES = [
  0, 1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 24, 25, 30, 31, 36, 37, 38,
  39, 40, 41, 42, 43, 44, 45, 46, 47, 51, 52, 53, 58,
];

/** Brick box columns: OSM notches (vertex groups) and their height above the pad. */
const TOWER_GROUPS: Array<{ idx: number[]; top: number }> = [
  { idx: [2, 3, 4, 5], top: 25.8 }, // north face, east block
  { idx: [26, 27, 28, 29], top: 24.8 }, // west end
  { idx: [32, 33, 34, 35], top: 25.4 }, // south-west
  { idx: [54, 55, 56, 57], top: 24.2 }, // east end (toward campus)
  { idx: [47, 48, 49, 50], top: 25.6 }, // south face, east of the road
  { idx: [17, 18, 19, 20], top: 25.2 }, // north wing, west of the road
];

const RIBBON_SILL = 1.6;
const RIBBON_GLASS = 3.2;
/** Dark, slightly blue-green tinted glass (never black, never sky-blue). */
const RIBBON_GLASS_COLOR = 0x2a3a40;
/** Outward normal z below this = a north-facing base run (glass curtain). */
const NORTH_NZ = -0.45;
const CURTAIN_FRAME = 0x3e464c;
/** Curtain wall: tall lights, thin mullions, a low knee. */
const CURTAIN_ARCH: FacadeArchetype = {
  ...FACADE_ARCHETYPES.modern_glass,
  floorH: BASE_TOP / 3,
  groundH: BASE_TOP / 3,
  sill: 0.35,
  winH: BASE_TOP / 3 - 0.8,
  bay: 1.6,
  winW: 1.52,
};

/**
 * East atrium (walk-frame t/w): a double-height public hall south of the
 * passage with the grand stair up to the bridge level and the café at its
 * foot, entered through a glazed south front. Viñoly's interior photos show
 * a straight stair with solid white balustrades along tall glazing in a
 * skylit hall, polished pale stone floors, café tables at the stair foot and
 * white ceilings with round downlights. Its plan position is an approximation
 * (the public tour plan could not be read); sizes follow the photos.
 */
const ATRIUM_T0 = 150;
const ATRIUM_T1 = 178;
const STAIR_T = 158;
const STAIR_HALF = 1.9;
const STAIR_RISE = 0.166;
const STAIR_GOING = 0.3;
const ENTRY_T = 166;
const ENTRY_HALF = 2.2;
/** Bridge glazing: the north side leans out by this much at the ceiling. */
const SLOPE_OUT = 1.4;

const BRICK = 0x7e4234;
const PANEL = 0xb6bcc1;

type P2 = [number, number];
type V3 = [number, number, number];

export function createWestgateLandmark(ctx: LandmarkContext): LandmarkResult {
  const { building, groundY, foundation, materials, sampleGround } = ctx;
  const group = new THREE.Group();
  group.name = 'LandmarkWestgate';

  const osm = building.footprint.outer.map((p) => [p[0]!, p[1]!] as P2);
  const chunk = primaryChunkKeyForRing(building.footprint.outer);
  const facade = createFacadeMaterials();
  const smooth = facade.get('smooth');
  const brick = facade.get('brick');
  // Warm passage soffit and its light rows; LED strip under the coping.
  // Pale cream ceiling panels, washed warm by the downlights at night.
  // White ceiling panels (interior photos), warm only at night.
  const soffitMat = new THREE.MeshStandardMaterial({ color: 0xf1f0eb, roughness: 0.55, emissive: 0xcfc9bb });
  soffitMat.userData.nightGlow = { day: 0.32, night: 0.55 };
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6e4, roughness: 0.3, emissive: 0xffe6bf });
  lampMat.userData.nightGlow = { day: 0.12, night: 4.0 };
  const jointMat = new THREE.MeshStandardMaterial({ color: 0xb2b1ab, roughness: 0.9, emissive: 0x45443f });
  jointMat.userData.nightGlow = { day: 0.25, night: 0.5 };
  // Polished pale stone floor (photos); pier brick reads lit after dark.
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xd9dad6, roughness: 0.3, metalness: 0.05, emissive: 0x6f6f6b });
  floorMat.userData.nightGlow = { day: 0, night: 0.6 };
  const litFacade = createFacadeMaterials();
  const litBrick = litFacade.get('brick');
  litBrick.emissive.setHex(0x7a3d26);
  litBrick.userData.nightGlow = { day: 0, night: 0.45 };
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x1f3c8a, roughness: 0.5 });
  const ledMat = new THREE.MeshStandardMaterial({ color: 0xf4f6ff, roughness: 0.4, emissive: 0xe8eeff });
  ledMat.userData.nightGlow = { day: 0.4, night: 2.6 };
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.45, metalness: 0.6 });
  // Clear glazing you can see through (bridge, atrium front, balustrades).
  const clearGlass = new THREE.MeshStandardMaterial({
    color: 0x9db4bd,
    roughness: 0.05,
    metalness: 0.2,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mullionMat = new THREE.MeshStandardMaterial({ color: 0x9aa2a8, roughness: 0.4, metalness: 0.55 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xeeede8, roughness: 0.6 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 0.6 });
  const menuMat = new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.5, emissive: 0x6b5a3e });
  menuMat.userData.nightGlow = { day: 0.5, night: 1.2 };
  const ownMats = [soffitMat, lampMat, ledMat, steelMat, jointMat, doorMat, floorMat, clearGlass, mullionMat, whiteMat, woodMat, menuMat];

  const pieces: ChunkMergePiece[] = [];
  const push = (
    geometry: THREE.BufferGeometry | null,
    material: THREE.Material,
    castShadow = true,
  ) => {
    if (!geometry) return;
    pieces.push({ geometry, material, castShadow, receiveShadow: true, chunkKey: chunk });
  };

  const y0 = groundY;
  const bottomY = groundY - foundation;

  // Road frame: s = signed distance across the road (east side positive).
  const rdx = ROAD_B[0] - ROAD_A[0];
  const rdz = ROAD_B[1] - ROAD_A[1];
  const rLen = Math.hypot(rdx, rdz);
  const road: P2 = [rdx / rLen, rdz / rLen];
  const across: P2 = [-road[1], road[0]];
  const sOf = (p: P2) => (p[0] - ROAD_A[0]) * across[0] + (p[1] - ROAD_A[1]) * across[1];

  // Walkway frame: t along the walk (west to east), w across it.
  const wdx = WALK_E[0] - WALK_W[0];
  const wdz = WALK_E[1] - WALK_W[1];
  const wLen = Math.hypot(wdx, wdz);
  const dir: P2 = [wdx / wLen, wdz / wLen];
  const side: P2 = [-dir[1], dir[0]];
  const wOf = (p: P2) => (p[0] - WALK_W[0]) * side[0] + (p[1] - WALK_W[1]) * side[1];
  const tOf = (p: P2) => (p[0] - WALK_W[0]) * dir[0] + (p[1] - WALK_W[1]) * dir[1];
  const at = (t: number, w: number): P2 => [
    WALK_W[0] + dir[0] * t + side[0] * w,
    WALK_W[1] + dir[1] * t + side[1] * w,
  ];
  const strip = (t0: number, t1: number, w0: number, w1: number): P2[] => [
    at(t0, w0),
    at(t1, w0),
    at(t1, w1),
    at(t0, w1),
  ];

  // Where the walk enters/leaves the building and crosses the road band.
  const walkHits = lineHits(osm, wOf).map(tOf);
  const tIn = Math.min(...walkHits);
  const tOut = Math.max(...walkHits);
  const sAt = (t: number) => sOf(at(t, 0));
  const sRate = sAt(1) - sAt(0);
  const tRoad = -sAt(0) / sRate;
  const tRoadA = Math.min((-ROAD_HALF - sAt(0)) / sRate, (ROAD_HALF - sAt(0)) / sRate);
  const tRoadB = Math.max((-ROAD_HALF - sAt(0)) / sRate, (ROAD_HALF - sAt(0)) / sRate);
  const roadPt = at(tRoad, 0);
  const deckY = Math.min(
    y0 + BASE_TOP - CORR_CLEAR - 1.6,
    Math.max(y0 + 3.5, sampleGround(roadPt[0], roadPt[1]) + ROAD_CLEAR + SLAB),
  );
  const soffitY = deckY + CORR_CLEAR;

  const extraCollision: number[][][] = [];
  const extraCollisionLimits: Array<{ maxY?: number; minY?: number } | undefined> = [];
  const solid = (ring: P2[], limits?: { maxY?: number; minY?: number }) => {
    if (ring.length < 3) return;
    extraCollision.push(ring);
    extraCollisionLimits.push(limits);
  };

  // The passage's own walls are modelled below; drop the base's cut faces.
  const dropOnCut = (geo: THREE.BufferGeometry | null) =>
    keepTriangles(geo, (pts) => !pts.every(([x, z]) => Math.abs(Math.abs(wOf([x, z])) - CORR_HALF) < 0.06));

  // ---- Floors 1–2: the OSM outline, cut by Atherton and by the passage. ----
  const baseEast = clipHalfPlane(osm, (p) => sOf(p) - ROAD_HALF);
  const baseWest = clipHalfPlane(osm, (p) => -sOf(p) - ROAD_HALF);
  const baseWalls = (ring: P2[]) => {
    if (ring.length < 3) return;
    const poly: RingPolygon = { outer: ring, holes: [] };
    const common = { bottomY, baseY: y0, topY: y0 + BASE_TOP, levels: null, seed: 0.37 };
    // North-facing runs are a glass curtain (photos); the rest brick.
    push(
      dropOnCut(
        keepByNormal(
          buildFacadeWalls(poly, { ...common, archetype: CURTAIN_ARCH, wallColor: new THREE.Color(CURTAIN_FRAME) }),
          (_nx, nz) => nz < NORTH_NZ,
        ),
      ),
      smooth,
    );
    push(
      dropOnCut(
        keepByNormal(
          buildFacadeWalls(poly, {
            ...common,
            archetype: FACADE_ARCHETYPES.modern_glass,
            levels: 3,
            wallColor: new THREE.Color(BRICK),
          }),
          (_nx, nz) => nz >= NORTH_NZ,
        ),
      ),
      brick,
    );
  };
  let atriumRing: P2[] = [];
  for (const half of [baseEast, baseWest]) {
    if (half.length < 3) continue;
    const south = clipHalfPlane(half, (p) => wOf(p) - CORR_HALF);
    const right = clipHalfPlane(half, (p) => -wOf(p) - CORR_HALF);
    // The east atrium is cut out of the south block, full depth to the facade.
    const lefts =
      half === baseEast
        ? [
            clipHalfPlane(south, (p) => ATRIUM_T0 - tOf(p)),
            clipHalfPlane(south, (p) => tOf(p) - ATRIUM_T1),
          ]
        : [south];
    if (half === baseEast) {
      atriumRing = clipHalfPlane(clipHalfPlane(south, (p) => tOf(p) - ATRIUM_T0), (p) => ATRIUM_T1 - tOf(p));
    }
    const mid = clipHalfPlane(
      clipHalfPlane(half, (p) => wOf(p) + CORR_HALF),
      (p) => CORR_HALF - wOf(p),
    );
    for (const left of lefts) {
      baseWalls(left);
      solid(left);
    }
    baseWalls(right);
    solid(right);
    if (mid.length >= 3) {
      // Under the passage: solid to the deck; over it: the upper floor.
      push(brickWalls(mid, bottomY, y0, deckY - SLAB), brick);
      push(
        buildFacadeWalls(
          { outer: mid, holes: [] },
          {
            bottomY: soffitY,
            baseY: soffitY,
            topY: y0 + BASE_TOP,
            archetype: FACADE_ARCHETYPES.blank,
            levels: null,
            seed: 0.4,
            wallColor: new THREE.Color(PANEL),
          },
        ),
        smooth,
      );
      solid(mid, { maxY: deckY - 0.8 });
    }
  }

  // Brick piers at both kerbs, open where the walkway passes.
  const towerRings: P2[][] = [];
  const gapHalf = CORR_HALF / Math.max(0.2, Math.abs(road[0] * side[0] + road[1] * side[1])) + 0.3;
  for (const sgn of [1, -1]) {
    const hits = lineHits(osm, (p) => sgn * sOf(p) - ROAD_HALF);
    if (hits.length < 2) continue;
    let tMin = Infinity;
    let tMax = -Infinity;
    for (const h of hits) {
      const t = (h[0] - ROAD_A[0]) * road[0] + (h[1] - ROAD_A[1]) * road[1];
      tMin = Math.min(tMin, t);
      tMax = Math.max(tMax, t);
    }
    const sMid = sgn * (ROAD_HALF + 0.55);
    const base: P2 = [ROAD_A[0] + across[0] * sMid, ROAD_A[1] + across[1] * sMid];
    // Road-t where the walkway centreline meets this pier line.
    const tw = (sMid - sAt(0)) / sRate;
    const cp = at(tw, 0);
    const tc = (cp[0] - ROAD_A[0]) * road[0] + (cp[1] - ROAD_A[1]) * road[1];
    const runs: Array<[number, number]> = [
      [tMin + 1.2, Math.min(tMax - 1.2, tc - gapHalf)],
      [Math.max(tMin + 1.2, tc + gapHalf), tMax - 1.2],
    ];
    for (const [a, b] of runs) {
      if (b - a < 0.6) continue;
      const ring = parallelogram(base, road, across, a, b, 1.3);
      towerRings.push(ring);
      push(brickWalls(ring, bottomY, y0, y0 + BASE_TOP), brick);
    }
  }

  // ---- Floor 3: the cantilevered metal-and-glass ribbon. ----
  const ribbonCore = RIBBON_INDICES.map((i) => osm[i]!).filter(Boolean);
  const ribbon = offsetRing(ribbonCore, CANTILEVER);
  const ribbonPoly: RingPolygon = { outer: ribbon, holes: [] };
  const sillY = y0 + BASE_TOP + RIBBON_SILL;
  const headY = sillY + RIBBON_GLASS;
  const panel = (yA: number, yB: number) =>
    buildFacadeWalls(ribbonPoly, {
      bottomY: yA,
      baseY: yA - 2,
      topY: yB,
      archetype: FACADE_ARCHETYPES.blank,
      levels: null,
      seed: 0.61,
      wallColor: new THREE.Color(PANEL),
    });
  push(panel(y0 + BASE_TOP, sillY), smooth);
  push(panel(headY, y0 + RIBBON_TOP), smooth);
  // The glass band: one dark strip set 0.25 m back, with sill and head reveals.
  const glassRing = offsetRing(ribbonCore, CANTILEVER - 0.25);
  push(
    buildFacadeWalls(
      { outer: glassRing, holes: [] },
      {
        bottomY: sillY - 0.02,
        baseY: sillY - 2,
        topY: headY + 0.4,
        archetype: FACADE_ARCHETYPES.blank,
        levels: null,
        seed: 0.2,
        wallColor: new THREE.Color(RIBBON_GLASS_COLOR),
      },
    ),
    smooth,
  );
  push(ringBand(glassRing, ribbon, sillY, 'up'), materials.frame, false);
  push(ringBand(glassRing, ribbon, headY, 'down'), materials.roofs.slate, false);
  // Deep soffit under the cantilever (and over the road).
  push(buildFootprintLid(ribbonPoly, y0 + BASE_TOP, 'down'), materials.roofs.slate, false);
  // Roof deck, then a pale coping a hand's width proud of the panels.
  push(buildFootprintLid(ribbonPoly, y0 + RIBBON_TOP + PARAPET - 0.35, 'up'), materials.roofs.flat);
  const coping = offsetRing(ribbonCore, CANTILEVER + 0.12);
  push(plainWalls(coping, y0 + RIBBON_TOP, y0 + RIBBON_TOP + PARAPET, true), materials.frame);
  push(plainWalls(ribbon, y0 + RIBBON_TOP - 0.02, y0 + RIBBON_TOP + PARAPET, false), materials.frame, false);
  push(ringBand(ribbon, coping, y0 + RIBBON_TOP + PARAPET, 'up'), materials.frame, false);
  // Panel joint fin at the glass sill: a crisp shadow line along the ribbon.
  const fin = offsetRing(ribbonCore, CANTILEVER + 0.18);
  push(plainWalls(fin, sillY - 0.2, sillY, true), materials.frame);
  push(ringBand(ribbon, fin, sillY, 'up'), materials.frame, false);
  push(ringBand(ribbon, fin, sillY - 0.2, 'down'), materials.frame, false);

  // ---- The student passage: deck, lit soffit, glazed bridge over Atherton. ----
  const deckRing = strip(tIn - 0.4, tOut + 0.4, -CORR_HALF - 0.4, CORR_HALF + 0.4);
  const deckPoly: RingPolygon = { outer: deckRing, holes: [] };
  push(buildFootprintLid(deckPoly, deckY, 'up'), floorMat);
  push(buildFootprintLid(deckPoly, deckY - SLAB, 'down'), materials.trim, false);
  push(plainWalls(deckRing, deckY - SLAB, deckY, true), materials.trim);
  const soffitRing = strip(tIn - 0.2, tOut + 0.2, -CORR_HALF, CORR_HALF);
  push(buildFootprintLid({ outer: soffitRing, holes: [] }, soffitY, 'down'), soffitMat, false);
  buildPassageInterior();
  // Over the road: clear glass both sides (the north wall leaning out, with a
  // skylight strip where it meets the ceiling, as in Viñoly's bridge photo),
  // aluminium mullions and transoms, a metal roof, a dark recess to the ribbon.
  const tb0 = tRoadA - 0.6;
  const tb1 = tRoadB + 0.6;
  const glazing = new QuadMesher();
  const mullions = new QuadMesher();
  const V3at = (t: number, w: number, y: number): V3 => {
    const p = at(t, w);
    return [p[0], y, p[1]];
  };
  const bridgeH = soffitY - deckY;
  // wAt(sgn, f): the glass line at height fraction f (north side leans out).
  const wAt = (sgn: number, f: number) => (sgn < 0 ? -CORR_HALF - SLOPE_OUT * f : CORR_HALF);
  for (const sgn of [-1, 1]) {
    glazing.quad(
      V3at(tb0, wAt(sgn, 0), deckY),
      V3at(tb1, wAt(sgn, 0), deckY),
      V3at(tb1, wAt(sgn, 1), soffitY),
      V3at(tb0, wAt(sgn, 1), soffitY),
      [side[0] * sgn, 0, side[1] * sgn],
    );
    for (let t = tb0; t <= tb1 + 1e-6; t += (tb1 - tb0) / Math.round((tb1 - tb0) / 1.6)) {
      mullions.bar(V3at(t, wAt(sgn, 0), deckY), V3at(t, wAt(sgn, 1), soffitY), 0.045);
    }
    for (const f of [0, 0.08, 1 / 3, 2 / 3, 1]) {
      mullions.bar(V3at(tb0, wAt(sgn, f), deckY + bridgeH * f), V3at(tb1, wAt(sgn, f), deckY + bridgeH * f), f === 0.08 ? 0.03 : 0.05);
    }
  }
  // Skylight strip between the ceiling edge and the leaning glass.
  glazing.quad(
    V3at(tb0, -CORR_HALF, soffitY),
    V3at(tb1, -CORR_HALF, soffitY),
    V3at(tb1, -CORR_HALF - SLOPE_OUT, soffitY),
    V3at(tb0, -CORR_HALF - SLOPE_OUT, soffitY),
    [0, 1, 0],
  );
  for (let t = tb0; t <= tb1 + 1e-6; t += 3.2) {
    mullions.bar(V3at(t, -CORR_HALF, soffitY + 0.02), V3at(t, -CORR_HALF - SLOPE_OUT, soffitY + 0.02), 0.04);
  }
  push(glazing.geometry(), clearGlass, false);
  push(mullions.geometry(), mullionMat);
  // Roof over the bridge (and its skylight frame), fascia around it.
  const tube = strip(tb0, tb1, -CORR_HALF - SLOPE_OUT, CORR_HALF);
  const tubeRoof = strip(tb0, tb1, -CORR_HALF, CORR_HALF);
  push(buildFootprintLid({ outer: tubeRoof, holes: [] }, soffitY + 0.25, 'up'), materials.roofs.metal, false);
  push(plainWalls(tube, soffitY, soffitY + 0.25, true), materials.frame);
  const recess = strip(tb0, tb1, -CORR_HALF + 1.2, CORR_HALF - 1.2);
  push(plainWalls(recess, soffitY + 0.25, y0 + BASE_TOP + 0.05, true), materials.roofs.slate, false);
  for (const sgn of [1, -1]) {
    // Glass sides stop walkers on the bridge, not traffic beneath it.
    solid(strip(tRoadA - 0.6, tRoadB + 0.6, sgn * CORR_HALF, sgn * (CORR_HALF + 0.3)), {
      minY: deckY - 1.5,
    });
  }

  function buildPassageInterior(): void {
    const V = (t: number, w: number, y: number): V3 => {
      const p = at(t, w);
      return [p[0], y, p[1]];
    };
    const flat = (m: QuadMesher, t0: number, t1: number, w0: number, w1: number, y: number, up: boolean) =>
      m.quad(V(t0, w0, y), V(t1, w0, y), V(t1, w1, y), V(t0, w1, y), [0, up ? 1 : -1, 0]);
    // Ceiling: large panels with dark joints, square downlights in four rows.
    const lamps = new QuadMesher();
    const joints = new QuadMesher();
    const ly = soffitY - 0.03;
    for (let t = tIn + 2; t < tOut - 1; t += 4.2) {
      for (const [k, w] of [-4.5, -1.5, 1.5, 4.5].entries()) {
        const tt = t + (k % 2) * 2.1;
        if (tt > tOut - 1) continue;
        // Round downlights (photos): an octagon as three quads.
        const r = 0.24;
        const k2 = r * 0.4142;
        flat(lamps, tt - k2, tt + k2, w - r, w + r, ly, false);
        lamps.quad(V(tt - r, w - k2, ly), V(tt - k2, w - r, ly), V(tt - k2, w + r, ly), V(tt - r, w + k2, ly), [0, -1, 0]);
        lamps.quad(V(tt + k2, w - r, ly), V(tt + r, w - k2, ly), V(tt + r, w + k2, ly), V(tt + k2, w + r, ly), [0, -1, 0]);
      }
    }
    for (let t = tIn + 0.5; t < tOut; t += 4.2) flat(joints, t - 0.015, t + 0.015, -CORR_HALF, CORR_HALF, soffitY - 0.01, false);
    for (const w of [-3, 0, 3]) flat(joints, tIn, tOut, w - 0.015, w + 0.015, soffitY - 0.01, false);
    // Floor: concrete slabs with sawn joints and a metal expansion strip.
    const fy = deckY + 0.006;
    for (let t = tIn + 1; t < tOut; t += 3.6) flat(joints, t - 0.015, t + 0.015, -CORR_HALF, CORR_HALF, fy, true);
    for (const w of [-2, 2]) flat(joints, tIn, tOut, w - 0.015, w + 0.015, fy, true);
    const strips = new QuadMesher();
    for (let t = tIn + 9; t < tOut - 4; t += 36) flat(strips, t - 0.12, t + 0.12, -CORR_HALF, CORR_HALF, fy + 0.002, true);
    push(lamps.geometry(), lampMat, false);
    push(joints.geometry(), jointMat, false);
    push(strips.geometry(), materials.frame, false);

    // Walls: wherever the base stands beside the passage. One side is a
    // gridded floor-to-ceiling curtain behind big brick piers with picnic
    // tables; the other a glass wall with silver horizontal bands.
    const inBase = (p: P2) =>
      !(atriumRing.length >= 3 && pointInRing(p, atriumRing)) &&
      ((baseEast.length >= 3 && pointInRing(p, baseEast)) || (baseWest.length >= 3 && pointInRing(p, baseWest)));
    const runs = (sgn: number): Array<[number, number]> => {
      const out: Array<[number, number]> = [];
      let start: number | null = null;
      for (let t = tIn; t <= tOut + 1; t += 1) {
        const inside = t <= tOut && inBase(at(t, sgn * (CORR_HALF + 0.8)));
        if (inside && start === null) start = t;
        if (!inside && start !== null) {
          if (t - start > 2) out.push([start, t - 1]);
          start = null;
        }
      }
      return out;
    };
    const gridGlass: FacadeArchetype = {
      ...FACADE_ARCHETYPES.modern_glass,
      floorH: CORR_CLEAR / 3,
      groundH: CORR_CLEAR / 3,
      sill: 0.08,
      winH: CORR_CLEAR / 3 - 0.16,
      bay: 2.6,
      winW: 2.48,
    };
    const bandGlass: FacadeArchetype = { ...gridGlass, bay: 3.2, winW: 3.14 };
    const bands = new QuadMesher();
    const tables = new QuadMesher();
    const doors = new QuadMesher();
    for (const sgn of [-1, 1]) {
      const piers = sgn < 0;
      const face: V3 = [-side[0] * sgn, 0, -side[1] * sgn];
      for (const [t0, t1] of runs(sgn)) {
        const wg = sgn * (CORR_HALF + (piers ? 0.6 : 0));
        const ring: P2[] = [at(t0, wg), at(t1, wg), at(t1, wg + sgn * 0.3), at(t0, wg + sgn * 0.3)];
        push(
          keepByNormal(
            buildFacadeWalls(
              { outer: ring, holes: [] },
              {
                bottomY: deckY,
                baseY: deckY,
                topY: soffitY,
                archetype: piers ? gridGlass : bandGlass,
                levels: 3,
                seed: 0.21,
                wallColor: new THREE.Color(CURTAIN_FRAME),
              },
            ),
            (nx, nz) => nx * face[0] + nz * face[2] > 0.9,
          ),
          smooth,
        );
        if (piers) {
          // Low stone sill under the curtain, then piers every ~14 m.
          bands.quad(V(t0, wg - sgn * 0.02, deckY), V(t1, wg - sgn * 0.02, deckY), V(t1, wg - sgn * 0.02, deckY + 0.35), V(t0, wg - sgn * 0.02, deckY + 0.35), face);
          flat(bands, t0, t1, wg - sgn * 0.3, wg, deckY + 0.35, true);
          bands.quad(V(t0, wg - sgn * 0.3, deckY), V(t1, wg - sgn * 0.3, deckY), V(t1, wg - sgn * 0.3, deckY + 0.35), V(t0, wg - sgn * 0.3, deckY + 0.35), face);
          const span = t1 - t0;
          const count = Math.max(1, Math.round(span / 14));
          const step = span / count;
          for (let k = 0; k <= count; k++) {
            const tc = Math.min(t1 - 1.3, Math.max(t0 + 1.3, t0 + k * step));
            const pr = strip(tc - 1.3, tc + 1.3, sgn * (CORR_HALF - 1.2), sgn * (CORR_HALF + 0.9));
            push(brickWalls(pr, deckY - 0.1, deckY, soffitY), litBrick);
            solid(pr, { minY: deckY - 1.5 });
            if (k % 2 === 0) {
              // Blue service door on the passage face of the pier.
              const wd = sgn * (CORR_HALF - 1.22);
              doors.quad(V(tc - 0.5, wd, deckY), V(tc + 0.5, wd, deckY), V(tc + 0.5, wd, deckY + 2.3), V(tc - 0.5, wd, deckY + 2.3), face);
            }
            // Picnic tables along the glass up to the next pier.
            if (k < count) {
              for (let t = tc + 2.6; t < Math.min(t1, tc + step) - 2.2; t += 2.9) addTable(tables, V, t, sgn * (CORR_HALF - 1.5), deckY);
            }
          }
        } else {
          // Silver bands at the sill and between the glass tiers.
          for (const y of [deckY, deckY + CORR_CLEAR / 3 - 0.06, deckY + (2 * CORR_CLEAR) / 3 - 0.06]) {
            const h = y === deckY ? 0.45 : 0.16;
            const wb = wg - sgn * 0.12;
            bands.quad(V(t0, wb, y), V(t1, wb, y), V(t1, wb, y + h), V(t0, wb, y + h), face);
            flat(bands, t0, t1, wb, wg, y + h, true);
            flat(bands, t0, t1, wb, wg, y, false);
          }
        }
      }
    }
    push(bands.geometry(), materials.frame);
    push(tables.geometry(), steelMat);
    push(doors.geometry(), doorMat, false);
  }

  // ---- Open approach bridges down to grade at both ends. ----
  const walkDecks: WalkDeck[] = [];
  const deckAt = (t0: number, t1: number, ya: number, yb: number, half: number) => {
    const a = at(t0, 0);
    const b = at(t1, 0);
    walkDecks.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], halfWidth: half, ya, yb });
  };
  deckAt(tIn - 0.4, tOut + 0.4, deckY, deckY, CORR_HALF);
  const groundAtT = (t: number) => {
    const p = at(t, 0);
    return sampleGround(p[0], p[1]);
  };
  const deck = new QuadMesher();
  const rail = new QuadMesher();
  const led = new QuadMesher();
  const coping2 = new QuadMesher();
  for (const outward of [-1, 1]) {
    const tStart = outward < 0 ? tIn - 0.4 : tOut + 0.4;
    let len = 0;
    let minGround = Infinity;
    while (len < 90) {
      len += 0.5;
      const g = groundAtT(tStart + outward * len);
      minGround = Math.min(minGround, g);
      if (deckY - len * RAMP_GRADE <= g + 0.04) break;
    }
    const tEnd = tStart + outward * len;
    const yEnd = Math.max(groundAtT(tEnd), deckY - len * RAMP_GRADE);
    const ta = Math.min(tStart, tEnd);
    const tb = Math.max(tStart, tEnd);
    const hAt = (t: number) => deckY + ((yEnd - deckY) * Math.abs(t - tStart)) / len;
    deckAt(tStart, tEnd, deckY, yEnd, RAMP_HALF);
    const ha = hAt(ta);
    const hb = hAt(tb);
    const v = (t: number, w: number, y: number): V3 => {
      const p = at(t, w);
      return [p[0], y, p[1]];
    };
    // Walking surface.
    deck.quad(v(ta, -RAMP_HALF, ha), v(tb, -RAMP_HALF, hb), v(tb, RAMP_HALF, hb), v(ta, RAMP_HALF, ha), [0, 1, 0]);
    const bottom = minGround - 0.8;
    for (const sgn of [-1, 1]) {
      const wi = sgn * RAMP_HALF;
      const wo = sgn * (RAMP_HALF + WALL_T);
      const wallRing = [at(ta, wi), at(tb, wi), at(tb, wo), at(ta, wo)];
      // Brick embankment and parapet in one sloped wall.
      push(slopedBrick(wallRing, bottom, (x, z) => hAt(tOf([x, z])) + PARAPET_H), brick);
      solid(wallRing);
      // Stone coping, a little proud both sides.
      const ci = sgn * (RAMP_HALF - 0.05);
      const co = sgn * (RAMP_HALF + WALL_T + 0.05);
      const c0 = PARAPET_H;
      const c1 = PARAPET_H + 0.1;
      coping2.quad(v(ta, ci, ha + c1), v(tb, ci, hb + c1), v(tb, co, hb + c1), v(ta, co, ha + c1), [0, 1, 0]);
      for (const [w, n] of [
        [ci, -sgn],
        [co, sgn],
      ] as const) {
        coping2.quad(v(ta, w, ha + c0), v(tb, w, hb + c0), v(tb, w, hb + c1), v(ta, w, ha + c1), [
          side[0] * n,
          0,
          side[1] * n,
        ]);
      }
      // LED strip tucked under the coping on the walk side.
      const wl = sgn * (RAMP_HALF - 0.01);
      led.quad(v(ta, wl, ha + c0 - 0.07), v(tb, wl, hb + c0 - 0.07), v(tb, wl, hb + c0 - 0.01), v(ta, wl, ha + c0 - 0.01), [
        -side[0] * sgn,
        0,
        -side[1] * sgn,
      ]);
      // Dark steel handrail on posts above the coping.
      const wr = sgn * (RAMP_HALF + WALL_T * 0.5);
      rail.bar(v(ta, wr, ha + 1.36), v(tb, wr, hb + 1.36), 0.03);
      for (let t = ta + 0.3; t <= tb - 0.2; t += 2.4) {
        const h = hAt(t);
        rail.bar(v(t, wr, h + c1), v(t, wr, h + 1.36), 0.022);
      }
    }
  }
  push(deck.geometry(), materials.trim);
  push(coping2.geometry(), materials.trim);
  push(led.geometry(), ledMat, false);
  push(rail.geometry(), steelMat);

  // ---- East atrium: grand stair to the bridge level, café, glazed front. ----
  const paved: number[][][] = [];
  if (atriumRing.length >= 3) buildAtrium();

  function buildAtrium(): void {
    const ring = atriumRing;
    const V = (t: number, w: number, y: number): V3 => {
      const p = at(t, w);
      return [p[0], y, p[1]];
    };
    const flatQ = (m: QuadMesher, t0: number, t1: number, w0: number, w1: number, y: number, up: boolean) =>
      m.quad(V(t0, w0, y), V(t1, w0, y), V(t1, w1, y), V(t0, w1, y), [0, up ? 1 : -1, 0]);
    const box = (m: QuadMesher, t0: number, t1: number, w0: number, w1: number, ya: number, yb: number) => {
      const c = (t: number, w: number, y: number) => V(t, w, y);
      m.quad(c(t0, w0, yb), c(t1, w0, yb), c(t1, w1, yb), c(t0, w1, yb), [0, 1, 0]);
      m.quad(c(t0, w0, ya), c(t1, w0, ya), c(t1, w0, yb), c(t0, w0, yb), [-side[0], 0, -side[1]]);
      m.quad(c(t0, w1, ya), c(t1, w1, ya), c(t1, w1, yb), c(t0, w1, yb), [side[0], 0, side[1]]);
      m.quad(c(t0, w0, ya), c(t0, w1, ya), c(t0, w1, yb), c(t0, w0, yb), [-dir[0], 0, -dir[1]]);
      m.quad(c(t1, w0, ya), c(t1, w1, ya), c(t1, w1, yb), c(t1, w0, yb), [dir[0], 0, dir[1]]);
    };
    const rectRing = (t0: number, t1: number, w0: number, w1: number): P2[] => strip(t0, t1, w0, w1);

    // Level floor just above the highest ground inside (the site falls south).
    let floorY = -Infinity;
    for (let t = ATRIUM_T0; t <= ATRIUM_T1; t += 2) {
      for (let w = CORR_HALF; w <= 40; w += 2) {
        const p = at(t, w);
        if (pointInRing(p, ring)) floorY = Math.max(floorY, sampleGround(p[0], p[1]));
      }
    }
    floorY += 0.03;
    const ceilY = y0 + BASE_TOP - 0.02;
    push(buildFootprintLid({ outer: ring, holes: [] }, floorY, 'up'), floorMat);
    const c: P2 = [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
    walkDecks.push({ ax: c[0], az: c[1], bx: c[0] + 1, bz: c[1], halfWidth: 0, ya: floorY, yb: floorY, polygon: ring });
    paved.push(ring);

    // Outer (south) edge: the edges not on the two cuts or the passage line.
    const outer: Array<[P2, P2]> = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      const onCut = (x: P2, y: P2, f: (z: P2) => number, v: number) => Math.abs(f(x) - v) < 0.05 && Math.abs(f(y) - v) < 0.05;
      if (onCut(p, q, tOf, ATRIUM_T0) || onCut(p, q, tOf, ATRIUM_T1) || onCut(p, q, wOf, CORR_HALF)) continue;
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05) continue;
      outer.push([p, q]);
    }
    const max = (a: number, b: number) => (a > b ? a : b);

    // Fine joints in the stone floor; white ceiling with skylight strips.
    const joints = new QuadMesher();
    const lights = new QuadMesher();
    const ceiling = new QuadMesher();
    const maxW = Math.max(...ring.map(wOf));
    for (let t = ATRIUM_T0 + 1.5; t < ATRIUM_T1; t += 3) flatQ(joints, t - 0.012, t + 0.012, CORR_HALF, maxW, floorY + 0.004, true);
    for (let w = CORR_HALF + 3; w < maxW; w += 3) flatQ(joints, ATRIUM_T0, ATRIUM_T1, w - 0.012, w + 0.012, floorY + 0.004, true);
    push(buildFootprintLid({ outer: ring, holes: [] }, ceilY, 'down'), soffitMat, false);
    for (const w of [9.5, 15, 20.5]) flatQ(lights, ATRIUM_T0 + 2, ATRIUM_T1 - 2, w - 0.9, w + 0.9, ceilY - 0.03, false);
    push(lights.geometry(), lampMat, false);
    push(ceiling.geometry(), soffitMat, false);

    // Glazed south front with an open entrance in the middle.
    const front = new QuadMesher();
    const frame = new QuadMesher();
    const inward: P2 = [-side[0], -side[1]];
    const doorT0 = ENTRY_T - ENTRY_HALF;
    const doorT1 = ENTRY_T + ENTRY_HALF;
    const headY = floorY + 2.9;
    let doorMid: P2 | null = null;
    for (const [p, q] of outer) {
      const tp = tOf(p);
      const tq = tOf(q);
      const point = (t: number): P2 => {
        const f = (t - tp) / (tq - tp || 1);
        return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      };
      const vy = (pt: P2, y: number): V3 => [pt[0], y, pt[1]];
      const lo = Math.min(tp, tq);
      const hi = Math.max(tp, tq);
      const cuts = [lo, max(lo, Math.min(hi, doorT0)), max(lo, Math.min(hi, doorT1)), hi];
      for (let k = 0; k < 3; k++) {
        const a = cuts[k]!;
        const b = cuts[k + 1]!;
        if (b - a < 0.05) continue;
        const door = k === 1;
        const pa = point(a);
        const pb = point(b);
        front.quad(vy(pa, door ? headY : floorY - 0.4), vy(pb, door ? headY : floorY - 0.4), vy(pb, ceilY), vy(pa, ceilY), [side[0], 0, side[1]]);
        if (door) {
          doorMid = point((a + b) / 2);
          frame.bar(vy(pa, floorY), vy(pa, headY), 0.06);
          frame.bar(vy(pb, floorY), vy(pb, headY), 0.06);
          frame.bar(vy(pa, headY), vy(pb, headY), 0.08);
          // Canopy over the doors.
          const o = 1.6;
          const ca: P2 = [pa[0] - inward[0] * o, pa[1] - inward[1] * o];
          const cb: P2 = [pb[0] - inward[0] * o, pb[1] - inward[1] * o];
          frame.quad(vy(pa, headY + 0.5), vy(pb, headY + 0.5), vy(cb, headY + 0.5), vy(ca, headY + 0.5), [0, 1, 0]);
          frame.quad(vy(pa, headY + 0.42), vy(pb, headY + 0.42), vy(cb, headY + 0.42), vy(ca, headY + 0.42), [0, -1, 0]);
          continue;
        }
        const strips = Math.max(1, Math.round((b - a) / 1.6));
        for (let j = 0; j <= strips; j++) {
          const pt = point(a + ((b - a) * j) / strips);
          frame.bar(vy(pt, floorY - 0.4), vy(pt, ceilY), 0.05);
        }
        // Wall line for collision, a hand's width inside the glass.
        const w0: P2 = [pa[0] + inward[0] * 0.3, pa[1] + inward[1] * 0.3];
        const w1: P2 = [pb[0] + inward[0] * 0.3, pb[1] + inward[1] * 0.3];
        solid([pa, pb, w1, w0]);
      }
      for (const y of [floorY + 0.12, headY, floorY + 6.2, floorY + 9.4]) {
        if (y < ceilY - 0.3) frame.bar(vy(point(lo), y), vy(point(hi), y), y === headY ? 0.06 : 0.04);
      }
    }
    push(front.geometry(), clearGlass, false);
    push(frame.geometry(), mullionMat);

    // Entrance steps down to the ground outside the doors.
    if (doorMid) {
      const wEdge = wOf(doorMid);
      const out = at(ENTRY_T, wEdge + 3.5);
      const gOut = sampleGround(out[0], out[1]);
      const rise = floorY - gOut;
      if (rise > 0.12) {
        const n = Math.ceil(rise / 0.16);
        const going = 0.33;
        const steps = new QuadMesher();
        for (let i = 0; i < n; i++) {
          const top = floorY - (rise * i) / n;
          box(steps, ENTRY_T - ENTRY_HALF, ENTRY_T + ENTRY_HALF, wEdge + i * going, wEdge + (i + 1) * going, gOut - 0.4, top);
        }
        push(steps.geometry(), materials.trim);
        const s0 = at(ENTRY_T, wEdge + n * going);
        const s1 = at(ENTRY_T, wEdge - 0.05);
        walkDecks.push({ ax: s0[0], az: s0[1], bx: s1[0], bz: s1[1], halfWidth: ENTRY_HALF, ya: gOut, yb: floorY });
      }
    }

    // Grand stair from the hall floor up to the passage deck.
    const nSteps = Math.max(4, Math.round((deckY - floorY) / STAIR_RISE));
    const rise = (deckY - floorY) / nSteps;
    const wFoot = CORR_HALF + nSteps * STAIR_GOING;
    const treads = new QuadMesher();
    const white = new QuadMesher();
    const rails = new QuadMesher();
    for (let i = 0; i < nSteps; i++) {
      const wa = wFoot - (i + 1) * STAIR_GOING;
      const wb = wFoot - i * STAIR_GOING;
      const yTop = floorY + (i + 1) * rise;
      flatQ(treads, STAIR_T - STAIR_HALF, STAIR_T + STAIR_HALF, wa, wb, yTop, true);
      white.quad(V(STAIR_T - STAIR_HALF, wb, yTop - rise), V(STAIR_T + STAIR_HALF, wb, yTop - rise), V(STAIR_T + STAIR_HALF, wb, yTop), V(STAIR_T - STAIR_HALF, wb, yTop), [side[0], 0, side[1]]);
    }
    for (const sgn of [-1, 1]) {
      const tIn = STAIR_T + sgn * STAIR_HALF;
      const tOutB = STAIR_T + sgn * (STAIR_HALF + 0.16);
      const top = (w: number) => floorY + ((wFoot - w) / (wFoot - CORR_HALF)) * (deckY - floorY) + 1.0;
      for (const [tt, face] of [
        [tIn, -sgn],
        [tOutB, sgn],
      ] as const) {
        white.quad(V(tt, wFoot, floorY), V(tt, CORR_HALF, floorY), V(tt, CORR_HALF, top(CORR_HALF)), V(tt, wFoot, top(wFoot)), [dir[0] * face, 0, dir[1] * face]);
      }
      white.quad(V(tIn, wFoot, top(wFoot)), V(tIn, CORR_HALF, top(CORR_HALF)), V(tOutB, CORR_HALF, top(CORR_HALF)), V(tOutB, wFoot, top(wFoot)), [0, 1, 0]);
      white.quad(V(tIn, wFoot, floorY), V(tOutB, wFoot, floorY), V(tOutB, wFoot, top(wFoot)), V(tIn, wFoot, top(wFoot)), [side[0], 0, side[1]]);
      const tm = (tIn + tOutB) / 2;
      rails.bar(V(tm, wFoot + 0.1, top(wFoot) + 0.02), V(tm, CORR_HALF, top(CORR_HALF) + 0.02), 0.035);
      solid(rectRing(Math.min(tIn, tOutB), Math.max(tIn, tOutB), CORR_HALF, wFoot));
    }
    // Under the stair: closed white side down to the floor is the balustrade.
    const sa = at(STAIR_T, wFoot);
    const sb = at(STAIR_T, CORR_HALF - 0.05);
    walkDecks.push({ ax: sa[0], az: sa[1], bx: sb[0], bz: sb[1], halfWidth: STAIR_HALF, ya: floorY, yb: deckY });
    push(treads.geometry(), floorMat);
    push(white.geometry(), whiteMat);

    // Glass balustrade along the deck edge, open at the stair head.
    const balT: Array<[number, number]> = [
      [ATRIUM_T0, STAIR_T - STAIR_HALF - 0.16],
      [STAIR_T + STAIR_HALF + 0.16, ATRIUM_T1],
    ];
    const bal = new QuadMesher();
    const wb = CORR_HALF + 0.3;
    for (const [t0, t1] of balT) {
      bal.quad(V(t0, wb, deckY), V(t1, wb, deckY), V(t1, wb, deckY + 1.07), V(t0, wb, deckY + 1.07), [side[0], 0, side[1]]);
      rails.bar(V(t0, wb, deckY + 1.07), V(t1, wb, deckY + 1.07), 0.03);
      for (let t = t0; t <= t1 + 1e-6; t += (t1 - t0) / Math.max(1, Math.round((t1 - t0) / 1.5))) rails.bar(V(t, wb, deckY), V(t, wb, deckY + 1.07), 0.02);
      solid(rectRing(t0, t1, CORR_HALF + 0.15, CORR_HALF + 0.4), { minY: deckY - 1.5 });
    }
    push(bal.geometry(), clearGlass, false);
    push(rails.geometry(), steelMat);

    // Café at the stair foot: counter against the wall under the passage,
    // lit menu boards above it, bistro tables in the hall.
    const cafe = new QuadMesher();
    const counterTop = new QuadMesher();
    const menu = new QuadMesher();
    const chairs = new QuadMesher();
    const ct0 = 167.5;
    const ct1 = ATRIUM_T1 - 1.5;
    box(cafe, ct0, ct1, CORR_HALF + 1.4, CORR_HALF + 2.3, floorY, floorY + 1.0);
    box(counterTop, ct0 - 0.05, ct1 + 0.05, CORR_HALF + 1.35, CORR_HALF + 2.4, floorY + 1.0, floorY + 1.06);
    box(cafe, ct0, ct1, CORR_HALF + 0.02, CORR_HALF + 0.55, floorY, floorY + 0.95);
    box(counterTop, ct0, ct1, CORR_HALF + 0.02, CORR_HALF + 0.6, floorY + 0.95, floorY + 0.99);
    for (let t = ct0 + 0.3; t < ct1 - 1; t += 2.4) {
      menu.quad(V(t, CORR_HALF + 0.03, floorY + 1.55), V(t + 2.0, CORR_HALF + 0.03, floorY + 1.55), V(t + 2.0, CORR_HALF + 0.03, floorY + 2.25), V(t, CORR_HALF + 0.03, floorY + 2.25), [side[0], 0, side[1]]);
    }
    solid(rectRing(ct0, ct1, CORR_HALF, CORR_HALF + 2.4));
    for (const t of [170.5, 174.5]) {
      for (const w of [12, 15.5, 19, 22.5]) {
        const p = at(t, w);
        if (!pointInRing(p, ring)) continue;
        box(counterTop, t - 0.4, t + 0.4, w - 0.4, w + 0.4, floorY + 0.72, floorY + 0.76);
        box(chairs, t - 0.05, t + 0.05, w - 0.05, w + 0.05, floorY, floorY + 0.72);
        for (const sgn of [-1, 1]) {
          const tc = t + sgn * 0.75;
          box(chairs, tc - 0.22, tc + 0.22, w - 0.22, w + 0.22, floorY + 0.44, floorY + 0.48);
          box(chairs, tc + sgn * 0.2 - 0.03, tc + sgn * 0.2 + 0.03, w - 0.22, w + 0.22, floorY + 0.48, floorY + 0.9);
          for (const dw of [-0.18, 0.18]) box(chairs, tc - 0.02, tc + 0.02, w + dw - 0.02, w + dw + 0.02, floorY, floorY + 0.44);
        }
        solid(rectRing(t - 0.45, t + 0.45, w - 0.45, w + 0.45));
      }
    }
    push(cafe.geometry(), woodMat);
    push(counterTop.geometry(), whiteMat);
    push(menu.geometry(), menuMat, false);
    push(chairs.geometry(), woodMat);
    push(joints.geometry(), jointMat, false);
  }

  // ---- Brick box columns through and above the ribbon. ----
  const crossesWalk = (ring: P2[]) => {
    const ws = ring.map(wOf);
    const ts = ring.map(tOf);
    return (
      Math.min(...ws) < CORR_HALF + 0.2 &&
      Math.max(...ws) > -CORR_HALF - 0.2 &&
      Math.max(...ts) > tIn - 1 &&
      Math.min(...ts) < tOut + 1
    );
  };
  const addTower = (ring: P2[], top: number) => {
    // A column standing in the passage starts above it.
    const over = crossesWalk(ring);
    push(brickWalls(ring, over ? soffitY : bottomY, over ? soffitY : y0, y0 + top), brick);
    push(buildFootprintLid({ outer: ring, holes: [] }, y0 + top, 'up'), materials.roofs.flat);
    if (over) push(buildFootprintLid({ outer: ring, holes: [] }, soffitY, 'down'), soffitMat, false);
    else towerRings.push(ring);
  };
  for (const t of TOWER_GROUPS) {
    const ring = towerRing(osm, t.idx);
    if (ring) addTower(ring, t.top);
  }
  // Inferred (photos, no OSM notch): two box columns on the curved north face.
  for (const [i, top] of [
    [10, 25.4],
    [13, 25.0],
  ] as const) {
    const a = osm[i]!;
    const b = osm[(i + 1) % osm.length]!;
    addTower(faceTower(osm, a, b, 6.2, 4.6, CANTILEVER + 0.9), top);
  }
  for (const r of towerRings) solid(r);

  const merged = mergePiecesByChunkMaterial(pieces, 'LandmarkWestgate', { groupByShadow: true });
  for (const mesh of merged.meshes) group.add(mesh);

  group.userData.disposeExtras = () => {
    merged.dispose();
    facade.dispose();
    litFacade.dispose();
    for (const m of ownMats) m.dispose();
  };

  return {
    group,
    windowSpecs: [],
    triangleEstimate: merged.triangleEstimate,
    extraCollision,
    extraCollisionLimits,
    walkDecks,
    replaceOutlineCollision: true,
    paved,
  };
}

/** Flat-shaded quads and bars (position + normal only). */
class QuadMesher {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];

  /** Quad a-b-c-d, wound so its normal points along `want`. */
  quad(a: V3, b: V3, c: V3, d: V3, want: V3): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    let order = [a, b, c, a, c, d];
    if (nx * want[0] + ny * want[1] + nz * want[2] < 0) {
      order = [a, c, b, a, d, c];
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    for (const p of order) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
    }
  }

  /** Square bar of half-size `r` from p to q. */
  bar(p: V3, q: V3, r: number): void {
    const d = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize();
    const s = Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-d.z, 0, d.x).normalize();
    const u = new THREE.Vector3().crossVectors(s, d).normalize();
    const corner = (o: V3, a: number, b: number): V3 => [
      o[0] + (s.x * a + u.x * b) * r,
      o[1] + (s.y * a + u.y * b) * r,
      o[2] + (s.z * a + u.z * b) * r,
    ];
    const faces: Array<[number, number, number, number]> = [
      [1, -1, 1, 1],
      [-1, 1, -1, -1],
      [-1, 1, 1, 1],
      [1, -1, -1, -1],
    ];
    for (const [a0, a1, b0, b1] of faces) {
      const want: V3 = [
        s.x * (a0 + a1) + u.x * (b0 + b1),
        s.y * (a0 + a1) + u.y * (b0 + b1),
        s.z * (a0 + a1) + u.z * (b0 + b1),
      ];
      this.quad(corner(p, a0, b0), corner(q, a0, b0), corner(q, a1, b1), corner(p, a1, b1), want);
    }
  }

  geometry(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    return geo;
  }
}

/** Keep triangles whose three XZ corners pass `test`. */
function keepTriangles(
  geo: THREE.BufferGeometry | null,
  test: (pts: Array<[number, number]>) => boolean,
): THREE.BufferGeometry | null {
  if (!geo) return null;
  const pos = geo.getAttribute('position');
  const keep: number[] = [];
  for (let t = 0; t < pos.count; t += 3) {
    const pts: Array<[number, number]> = [0, 1, 2].map((k) => [pos.getX(t + k), pos.getZ(t + k)]);
    if (test(pts)) keep.push(t);
  }
  if (keep.length === pos.count / 3) return geo;
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) {
    const src = geo.getAttribute(name) as THREE.BufferAttribute;
    const size = src.itemSize;
    const arr = new Float32Array(keep.length * 3 * size);
    keep.forEach((t, k) => arr.set((src.array as Float32Array).subarray(t * size, (t + 3) * size), k * 3 * size));
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  geo.dispose();
  return keep.length ? out : null;
}

/** Metal mesh picnic table with attached bench seats, long side along t. */
function addTable(
  m: QuadMesher,
  V: (t: number, w: number, y: number) => V3,
  t: number,
  w: number,
  y: number,
): void {
  const box = (t0: number, t1: number, w0: number, w1: number, y0: number, y1: number) => {
    const c = [V(t0, w0, y0), V(t1, w0, y0), V(t1, w1, y0), V(t0, w1, y0)];
    const d = [V(t0, w0, y1), V(t1, w0, y1), V(t1, w1, y1), V(t0, w1, y1)];
    const mid = V((t0 + t1) / 2, (w0 + w1) / 2, (y0 + y1) / 2);
    const out = (p: V3[]): V3 => {
      const cx = (p[0]![0] + p[1]![0] + p[2]![0] + p[3]![0]) / 4 - mid[0];
      const cy = (p[0]![1] + p[1]![1] + p[2]![1] + p[3]![1]) / 4 - mid[1];
      const cz = (p[0]![2] + p[1]![2] + p[2]![2] + p[3]![2]) / 4 - mid[2];
      return [cx, cy, cz];
    };
    const faces: V3[][] = [
      [d[0]!, d[1]!, d[2]!, d[3]!],
      [c[0]!, c[1]!, c[2]!, c[3]!],
      [c[0]!, c[1]!, d[1]!, d[0]!],
      [c[3]!, c[2]!, d[2]!, d[3]!],
      [c[0]!, c[3]!, d[3]!, d[0]!],
      [c[1]!, c[2]!, d[2]!, d[1]!],
    ];
    for (const f of faces) m.quad(f[0]!, f[1]!, f[2]!, f[3]!, out(f));
  };
  box(t - 0.8, t + 0.8, w - 0.4, w + 0.4, y + 0.72, y + 0.76);
  for (const s of [-1, 1]) {
    box(t - 0.75, t + 0.75, w + s * 0.75, w + s * 0.95, y + 0.44, y + 0.48);
    box(t - 0.05, t + 0.05, w + s * 0.75, w + s * 0.85, y, y + 0.44);
  }
  box(t - 0.06, t + 0.06, w - 0.06, w + 0.06, y, y + 0.72);
  box(t - 0.06, t + 0.06, w - 0.85, w + 0.85, y + 0.02, y + 0.08);
}

/** Brick walls around `ring` whose top follows `topAt(x, z)` (ramps). */
function slopedBrick(
  ring: P2[],
  bottomY: number,
  topAt: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  const geo = brickWalls(ring, bottomY, bottomY, bottomY + 40);
  if (!geo) return null;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > bottomY + 1) pos.setY(i, topAt(pos.getX(i), pos.getZ(i)));
  }
  return geo;
}

// ---------------------------------------------------------------------------
// Geometry helpers (local to this landmark).

function outwardSign(ring: readonly P2[]): number {
  return ringSignedAreaXZ(ring as unknown as number[][]) >= 0 ? 1 : -1;
}

/** Miter offset of a simple ring (positive = outward), miter clamped. */
function offsetRing(ring: readonly P2[], dist: number): P2[] {
  const n = ring.length;
  const sign = outwardSign(ring);
  const normals = ring.map((a, i) => {
    const b = ring[(i + 1) % n]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    return [(sign * dz) / len, (sign * -dx) / len] as P2;
  });
  return ring.map((p, i) => {
    const n0 = normals[(i + n - 1) % n]!;
    const n1 = normals[i]!;
    let mx = n0[0] + n1[0];
    let mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-4) return [p[0] + n1[0] * dist, p[1] + n1[1] * dist] as P2;
    mx /= ml;
    mz /= ml;
    const cos = mx * n1[0] + mz * n1[1];
    const k = Math.min(2.5, 1 / Math.max(0.4, cos));
    return [p[0] + mx * dist * k, p[1] + mz * dist * k] as P2;
  });
}

/** Sutherland–Hodgman: keep the part of a ring where f(p) >= 0. */
function clipHalfPlane(ring: readonly P2[], f: (p: P2) => number): P2[] {
  const out: P2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) out.push(a);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Points where a ring crosses the zero line of f. */
function lineHits(ring: readonly P2[], f: (p: P2) => number): P2[] {
  const hits: P2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return hits;
}

/** Ring with sides along `u` (t0..t1 from c) and `v` (±halfV). */
function parallelogram(c: P2, u: P2, v: P2, t0: number, t1: number, halfV: number): P2[] {
  const at = (t: number, w: number): P2 => [c[0] + u[0] * t + v[0] * w, c[1] + u[1] * t + v[1] * w];
  return [at(t0, -halfV), at(t1, -halfV), at(t1, halfV), at(t0, halfV)];
}

function pointInRing(p: P2, ring: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

/** Grid-aligned box around an OSM notch, pushed 4 m into the building. */
function towerRing(osm: readonly P2[], idx: number[]): P2[] | null {
  const pts = idx.map((i) => osm[i]).filter((p): p is P2 => Boolean(p));
  if (pts.length < 2) return null;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of pts) {
    const u = p[0] * GRID_U[0] + p[1] * GRID_U[1];
    const v = p[0] * GRID_V[0] + p[1] * GRID_V[1];
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const cu = (u0 + u1) * 0.5;
  const cv = (v0 + v1) * 0.5;
  const toXZ = (u: number, v: number): P2 => [
    GRID_U[0] * u + GRID_V[0] * v,
    GRID_U[1] * u + GRID_V[1] * v,
  ];
  // Grow toward the interior so the column pierces the ribbon.
  const probes: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const [du, dv] of probes) {
    const hu = (u1 - u0) * 0.5 + 5;
    const hv = (v1 - v0) * 0.5 + 5;
    const inP = toXZ(cu + du * hu, cv + dv * hv);
    const outP = toXZ(cu - du * hu, cv - dv * hv);
    if (pointInRing(inP, osm) && !pointInRing(outP, osm)) {
      if (du > 0) u1 += 4;
      if (du < 0) u0 -= 4;
      if (dv > 0) v1 += 4;
      if (dv < 0) v0 -= 4;
      break;
    }
  }
  // Keep the brick proud of the ribbon on the outside faces.
  u0 -= 0.3;
  u1 += 0.3;
  v0 -= 0.3;
  v1 += 0.3;
  return [toXZ(u0, v0), toXZ(u1, v0), toXZ(u1, v1), toXZ(u0, v1)];
}

/** A box column centred on an OSM edge, standing `proud` outside it. */
function faceTower(osm: readonly P2[], a: P2, b: P2, width: number, depth: number, proud: number): P2[] {
  const sign = outwardSign(osm);
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1;
  const t: P2 = [dx / len, dz / len];
  const n: P2 = [sign * t[1], -sign * t[0]];
  const m: P2 = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  const at = (s: number, w: number): P2 => [m[0] + t[0] * s + n[0] * w, m[1] + t[1] * s + n[1] * w];
  const h = width * 0.5;
  return [at(-h, proud - depth), at(h, proud - depth), at(h, proud), at(-h, proud)];
}

function brickWalls(ring: P2[], bottomY: number, baseY: number, topY: number): THREE.BufferGeometry | null {
  return buildFacadeWalls(
    { outer: ring, holes: [] },
    {
      bottomY,
      baseY,
      topY,
      archetype: FACADE_ARCHETYPES.blank,
      levels: null,
      seed: 0.5,
      wallColor: new THREE.Color(BRICK),
    },
  );
}

/** Plain vertical quads around a ring (position + normal only). */
function plainWalls(ring: readonly P2[], y0: number, y1: number, outward: boolean): THREE.BufferGeometry {
  const n = ring.length;
  const sign = outwardSign(ring) * (outward ? 1 : -1);
  const pos: number[] = [];
  const nor: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const nx = (sign * dz) / len;
    const nz = (sign * -dx) / len;
    const quad: Array<[number, number, number]> = [
      [a[0], y0, a[1]],
      [b[0], y0, b[1]],
      [b[0], y1, b[1]],
      [a[0], y1, a[1]],
    ];
    // (a0,b0,a1) faces (-dz, dx); flip when that is not the wanted side.
    const flip = nx * -dz + nz * dx < 0;
    const order = flip ? [0, 3, 1, 1, 3, 2] : [0, 1, 3, 1, 2, 3];
    for (const k of order) {
      const c = quad[k]!;
      pos.push(c[0], c[1], c[2]);
      nor.push(nx, 0, nz);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

/** Horizontal strip between two rings with matching vertex order. */
function ringBand(inner: readonly P2[], outer: readonly P2[], y: number, facing: 'up' | 'down'): THREE.BufferGeometry {
  const n = Math.min(inner.length, outer.length);
  const pos: number[] = [];
  const nor: number[] = [];
  const ny = facing === 'up' ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const quad = [inner[i]!, inner[j]!, outer[j]!, outer[i]!];
    for (const tri of [
      [0, 1, 2],
      [0, 2, 3],
    ]) {
      const p0 = quad[tri[0]!]!;
      const p1 = quad[tri[1]!]!;
      const p2 = quad[tri[2]!]!;
      // Cross product y of (p1-p0)x(p2-p0) in XZ decides winding.
      const cy = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
      const ordered = cy * ny >= 0 ? [p0, p1, p2] : [p0, p2, p1];
      for (const p of ordered) {
        pos.push(p[0], y, p[1]);
        nor.push(0, ny, 0);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

/** Keep only the wall triangles whose outward normal (x, z) passes `test`. */
function keepByNormal(
  geo: THREE.BufferGeometry | null,
  test: (nx: number, nz: number) => boolean,
): THREE.BufferGeometry | null {
  if (!geo) return null;
  const nor = geo.getAttribute('normal');
  const keep: number[] = [];
  for (let t = 0; t < nor.count; t += 3) if (test(nor.getX(t), nor.getZ(t))) keep.push(t);
  if (keep.length === 0) {
    geo.dispose();
    return null;
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) {
    const src = geo.getAttribute(name) as THREE.BufferAttribute;
    const size = src.itemSize;
    const arr = new Float32Array(keep.length * 3 * size);
    keep.forEach((t, k) => {
      arr.set((src.array as Float32Array).subarray(t * size, (t + 3) * size), k * 3 * size);
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  geo.dispose();
  return out;
}
