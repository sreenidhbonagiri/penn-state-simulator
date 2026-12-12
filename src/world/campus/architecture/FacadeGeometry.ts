import { isEntranceBay } from './Entrances';
import * as THREE from 'three';
import type { RingPolygon } from '../../../data/WorldData';
import { applyFacadeDetail, type FacadeKind } from '../../facadeDetail';
import { ringPolygonToShape } from '../ringGeometry';
import { ringSignedAreaXZ } from './FacadeGenerator';
import {
  FACADE_ARCHETYPES,
  type FacadeArchetype,
  type FacadeArchetypeId,
} from './PennStateFacades';

/**
 * Wall geometry for the shared façade shader.
 *
 * Each wall quad carries what the shader needs to draw windows, floor lines,
 * base course and frieze with no per-building textures:
 *   color  wall colour (linear)
 *   aFcA   floorH, bay, winW, winH          (metres)
 *   aFcB   baseY, topY, u, runLen            (world y, metres along the wall run)
 *   aFcC   groundH, sill, seed, archetype index
 * Trim, frame and flags per archetype are uniforms (see facadeDetail).
 * `u` runs continuously along runs of nearly straight edges, so curved and
 * finely segmented walls keep one window rhythm.
 */

export const ARCHETYPE_ORDER: FacadeArchetypeId[] = Object.keys(
  FACADE_ARCHETYPES,
) as FacadeArchetypeId[];

export interface WallRunEdge {
  /** Edge start index in the ring. */
  index: number;
  /** Arc length at the edge start, measured along its run. */
  u0: number;
  len: number;
  runLen: number;
}

/** Group consecutive edges that turn by under ~28 degrees into runs. */
export function wallRuns(ring: readonly number[][]): WallRunEdge[] {
  const n = ring.length;
  if (n < 2) return [];
  const segs = ring.map((a, i) => {
    const b = ring[(i + 1) % n]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    return { len: Math.hypot(dx, dz), ang: Math.atan2(dz, dx) };
  });
  const turn = (i: number) => {
    const d = segs[(i + 1) % n]!.ang - segs[i]!.ang;
    return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
  };
  let start = 0;
  for (let i = 0; i < n; i++) {
    if (turn((i + n - 1) % n) >= 0.49) {
      start = i;
      break;
    }
  }
  const out: WallRunEdge[] = [];
  let run: WallRunEdge[] = [];
  let acc = 0;
  const flush = () => {
    for (const e of run) e.runLen = acc;
    out.push(...run);
    run = [];
    acc = 0;
  };
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    const seg = segs[i]!;
    if (seg.len > 1e-6) {
      run.push({ index: i, u0: acc, len: seg.len, runLen: 0 });
      acc += seg.len;
    }
    if (turn(i) >= 0.49 || k === n - 1) flush();
  }
  return out;
}

export interface FacadeWallOptions {
  /** World y of the wall bottom (below grade on slopes). */
  bottomY: number;
  /** World y where floor 0 starts (ground level, or minHeight for upper parts). */
  baseY: number;
  /** World y of the wall top. */
  topY: number;
  archetype: FacadeArchetype;
  /** Storeys from OSM building:levels; overrides the archetype floor height. */
  levels?: number | null;
  /** 0..1 per building. */
  seed: number;
  /** Linear wall colour (after per-building tone variation). */
  wallColor: THREE.Color;
  /**
   * Floor 0 starts at the ground (draws the water table). Default: true when
   * the wall has a foundation below `baseY`.
   */
  onGround?: boolean;
}

/** Per-building wall colour: the archetype colour with a small stable tone shift. */
export function wallColorFor(archetype: FacadeArchetype, seed: number): THREE.Color {
  const c = new THREE.Color(archetype.wall);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const s1 = (seed * 7.31) % 1;
  const s2 = (seed * 13.7) % 1;
  c.setHSL(
    (hsl.h + (s1 - 0.5) * 0.025 + 1) % 1,
    THREE.MathUtils.clamp(hsl.s * (0.88 + s2 * 0.24), 0, 1),
    THREE.MathUtils.clamp(hsl.l * (0.9 + s1 * 0.18), 0, 1),
  );
  return c;
}

/** Storey layout for a wall: ground floor height and typical floor height. */
export function floorLayout(
  archetype: FacadeArchetype,
  wallHeight: number,
  levels?: number | null,
): { floorH: number; groundH: number } {
  if (archetype.floorH <= 0 || wallHeight < 2.6) return { floorH: 0, groundH: 0 };
  // A single tall laboratory light can span multiple interior levels.
  // Divide the available elevation by visible rows without the storey clamp.
  if (archetype.windowRows) {
    const ratio = archetype.groundH / archetype.floorH;
    const floorH = (wallHeight - 0.6) / (archetype.windowRows - 1 + ratio);
    return { floorH, groundH: floorH * ratio };
  }
  if (levels && levels >= 1) {
    // Fit the tagged storeys into the wall, keeping a parapet of ~0.6 m.
    const usable = Math.max(2.6, wallHeight - 0.6);
    const ratio = archetype.groundH / archetype.floorH;
    const floorH = THREE.MathUtils.clamp(usable / (levels - 1 + ratio), 2.6, 6.5);
    return { floorH, groundH: floorH * ratio };
  }
  return { floorH: archetype.floorH, groundH: archetype.groundH };
}

/** Wall quads for every ring of a footprint (courtyard walls face the courtyard). */
export function buildFacadeWalls(
  footprint: RingPolygon,
  options: FacadeWallOptions,
): THREE.BufferGeometry | null {
  const { bottomY, baseY, topY, archetype, seed, wallColor } = options;
  if (topY - bottomY < 0.05 || footprint.outer.length < 3) return null;
  const layout = floorLayout(archetype, topY - baseY, options.levels);
  const archIndex = ARCHETYPE_ORDER.indexOf(archetype.id);
  // Walls with no foundation below floor 0 stand on a roof or deck, not the
  // ground: flag them (seed + 2) so the shader draws no water table there.
  const onGround = options.onGround ?? bottomY < baseY - 0.01;
  const seedOut = onGround ? seed % 1 : (seed % 1) + 2;

  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const fcA: number[] = [];
  const fcB: number[] = [];
  const fcC: number[] = [];

  const rings: Array<{ ring: number[][]; outward: number }> = [];
  const outerSign = ringSignedAreaXZ(footprint.outer) >= 0 ? 1 : -1;
  rings.push({ ring: footprint.outer, outward: outerSign });
  for (const hole of footprint.holes) {
    if (hole.length < 3) continue;
    // A hole's walls face into the hole: the opposite of its own outward.
    rings.push({ ring: hole, outward: ringSignedAreaXZ(hole) >= 0 ? -1 : 1 });
  }

  for (const { ring, outward } of rings) {
    const n = ring.length;
    for (const e of wallRuns(ring)) {
      const a = ring[e.index]!;
      const b = ring[(e.index + 1) % n]!;
      const dx = (b[0]! - a[0]!) / e.len;
      const dz = (b[1]! - a[1]!) / e.len;
      const nx = outward * dz;
      const nz = -outward * dx;
      // Triangle (a0, b0, a1) faces (-dz, dx); flip when that is inward.
      const flip = nx * -dz + nz * dx < 0;
      const entrance = isEntranceBay(archetype.id, (a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2);
      // Split a long wall into brick / stair glazing / brick in the same
      // buffer. Window pitch and blinds restart at each reveal. No extra
      // plane over the masonry, no additional material or draw.
      const stair = archetype.stairWidth ?? 0;
      const fullGlass = ring === footprint.outer && e.len > 2.5 && archetype.glassEdges?.includes(e.index);
      // Only Schwab's portico carries the three tall arches. Side walls
      // have smaller openings and the corner returns stay solid.
      const side = archetype.id === 'auditorium' && e.index !== 7 && e.index !== 19;
      const wall = side ? FACADE_ARCHETYPES.limestone_hall : archetype;
      const split = stair > 0 && e.len >= Math.max(28, stair * 4) && e.runLen === e.len && ring === footprint.outer;
      const left = (e.len - stair) * 0.5;
      const right = left + stair;
      const draw = (start: number, end: number, glazed: boolean) => {
        const arch = glazed ? FACADE_ARCHETYPES.modern_glass : wall;
        const ai = arch === archetype ? archIndex : ARCHETYPE_ORDER.indexOf(arch.id);
        const length = split ? end - start : e.runLen;
        const u = split ? 0 : e.u0;
        const width = glazed ? (length - 1.2) / Math.max(1, Math.round((length - 1.2) / 1.45)) : arch.bay;
        for (const k of flip ? [0, 3, 1, 1, 3, 2] : [0, 1, 3, 1, 2, 3]) {
          const t = k === 0 || k === 3 ? start : end;
          pos.push(a[0]! + t * dx, k < 2 ? bottomY : topY, a[1]! + t * dz);
          nor.push(nx, 0, nz);
          if (glazed) col.push(0.11, 0.15, 0.16);
          else col.push(wallColor.r, wallColor.g, wallColor.b);
          fcA.push(side ? 4.6 : layout.floorH, width, glazed ? width - 0.07 : arch.winW, glazed ? layout.floorH - 0.65 : arch.winH);
          fcB.push(baseY, topY, u + t - start, length);
          // A negative sill reserves the ground row for the entrance.
          fcC.push(side ? 5.5 : layout.groundH, entrance ? -arch.sill : arch.sill, seedOut, ai);
        }
      };
      if (split) {
        draw(0, left, false);
        draw(left, right, true);
        draw(right, e.len, false);
      } else {
        draw(0, e.len, !!fullGlass);
      }
    }
  }
  if (pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aFcA', new THREE.Float32BufferAttribute(fcA, 4));
  geo.setAttribute('aFcB', new THREE.Float32BufferAttribute(fcB, 4));
  geo.setAttribute('aFcC', new THREE.Float32BufferAttribute(fcC, 4));
  return geo;
}

/**
 * One shared wall material per detail pattern (brick, limestone, concrete,
 * smooth). Colour comes from the vertex colour, so every ordinary building of
 * a pattern merges into one draw call per chunk.
 */
export function createFacadeMaterials(): {
  get: (kind: FacadeKind) => THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const table = {
    trim: ARCHETYPE_ORDER.map((id) => new THREE.Color(FACADE_ARCHETYPES[id].trim)),
    frame: ARCHETYPE_ORDER.map((id) => new THREE.Color(FACADE_ARCHETYPES[id].frame)),
    flags: ARCHETYPE_ORDER.map((id) => FACADE_ARCHETYPES[id].flags),
  };
  const mats = new Map<FacadeKind, THREE.MeshStandardMaterial>();
  return {
    get(kind) {
      let mat = mats.get(kind);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: kind === 'smooth' ? 0.78 : 0.9,
          metalness: 0.02,
          envMapIntensity: 1.1,
        });
        mat.name = `Facade_${kind}`;
        applyFacadeDetail(mat, kind, table);
        mats.set(kind, mat);
      }
      return mat;
    },
    dispose() {
      for (const mat of mats.values()) mat.dispose();
      mats.clear();
    },
  };
}

/** Horizontal cap over a footprint (roof deck, or the underside of a raised part). */
export function buildFootprintLid(
  footprint: RingPolygon,
  y: number,
  facing: 'up' | 'down' = 'up',
): THREE.BufferGeometry | null {
  const shape = ringPolygonToShape(footprint);
  if (!shape) return null;
  const geo = new THREE.ShapeGeometry(shape);
  // Shape space is (x, -z); this maps it back onto the footprint, facing up.
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  geo.deleteAttribute('uv');
  if (facing === 'down') {
    // Reverse the winding and the normals so the underside faces the ground.
    const index = geo.index;
    if (index) {
      const arr = index.array as Uint16Array | Uint32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const t = arr[i + 1]!;
        arr[i + 1] = arr[i + 2]!;
        arr[i + 2] = t;
      }
      index.needsUpdate = true;
    }
    const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, -1, 0);
  }
  return geo;
}
