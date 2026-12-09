import type { WalkDeck } from '../../walkDecks';
import type * as THREE from 'three';
import type { WorldBuilding, WorldData } from '../../../data/WorldData';
import type { ArchitectureMaterials } from '../architecture/MaterialPalette';
import type { BuildingStyle } from '../architecture/BuildingStyle';
import type { FacadeWindowSpec } from '../architecture/FacadeGenerator';
import { createWestgateLandmark } from './Westgate';
import { createPatteeLandmark, createPaternoLandmark } from './PatteePaterno';
import { createEisenhowerLandmark } from './Eisenhower';
import { createMillenniumLandmark } from './MillenniumScience';
import { createECoRELandmark } from './ECoRE';
import { createBryceJordanLandmark } from './BryceJordanCenter';
import { createFisherBusShelter, createPatteeBusShelter } from './PatteeBusShelter';

/**
 * Hand-built landmarks keyed by OSM id. Each builder owns its own file.
 *
 * BuildingGenerator calls the builder once, adds the returned group, removes
 * the outline and all its building:parts from ordinary generation, and keeps
 * the outline's footprint as collision (plus any `extraCollision` rings).
 */
export interface LandmarkContext {
  /** The OSM outline (for an outline with parts, the parent). */
  building: WorldBuilding;
  /** building:part children of the outline, in data order. */
  parts: WorldBuilding[];
  style: BuildingStyle;
  /** Median ground along the outline (level pad). */
  groundY: number;
  /** Extra wall below groundY so slopes never show a gap. */
  foundation: number;
  materials: ArchitectureMaterials;
  sampleGround: (x: number, z: number) => number;
  data: WorldData;
}

export interface LandmarkResult {
  group: THREE.Group;
  /** Instanced window boxes (optional; the builder may model its own glass). */
  windowSpecs: FacadeWindowSpec[];
  triangleEstimate: number;
  /** Extra OSM ids this landmark replaces (neighbouring outlines it absorbs). */
  replacedIds?: string[];
  /** Extra solid rings in local XZ (e.g. a plinth or steps outside the outline). */
  extraCollision?: number[][][];
  /**
   * When true, the outline itself is not solid: only `extraCollision` is
   * (e.g. Westgate, whose outline spans a street the player walks under).
   */
  replaceOutlineCollision?: boolean;
  /** Height limits for `extraCollision` rings, by index (absolute Y). */
  extraCollisionLimits?: Array<{ maxY?: number; minY?: number; overhead?: boolean } | undefined>;
  /** Paved or planted ground rings in world XZ (keeps grass tufts off). */
  paved?: number[][][];
  /** Overhead structure (cantilevers, covered walks) in world XZ: no tree crown may reach into it. */
  canopyClear?: number[][][];
  /** Raised walking surfaces in world XZ / absolute Y. */
  walkDecks?: WalkDeck[];
}

export type LandmarkBuilder = (ctx: LandmarkContext) => LandmarkResult;

export const LANDMARK_BUILDERS: Record<string, { name: string; build: LandmarkBuilder }> = {
  w431220608: { name: 'Westgate Building', build: createWestgateLandmark },
  r359265: { name: 'Pattee Library', build: createPatteeLandmark },
  w431940744: { name: 'Paterno Library', build: createPaternoLandmark },
  w55880032: { name: 'Eisenhower Auditorium', build: createEisenhowerLandmark },
  r5760727: { name: 'Millennium Science Complex', build: createMillenniumLandmark },
  w1204345414: { name: 'Engineering Collaborative Research and Education Building', build: createECoRELandmark },
  w432216054: { name: 'Bryce Jordan Center', build: createBryceJordanLandmark },
  w1106942135: { name: 'CATA stop, Pattee Library (Curtin Road)', build: createPatteeBusShelter },
  w1106942136: { name: 'CATA stop, Fisher Plaza (Curtin Road)', build: createFisherBusShelter },
};
