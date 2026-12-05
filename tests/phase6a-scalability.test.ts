import { describe, expect, it } from 'vitest';
import {
  chunkBounds,
  chunkKey,
  chunksOverlappingBounds,
  DETAIL_BY_QUALITY,
  detailTierForDistance,
  primaryChunkForRing,
  worldToChunk,
  DEFAULT_CHUNK_SIZE_METERS,
} from '../src/world/chunk/ChunkGrid';
import {
  CollisionSpatialIndex,
  moveCircleWithIndexedCollisions,
  resolveCircleAgainstIndex,
} from '../src/world/CollisionSpatialIndex';
import {
  moveCircleWithCollisions,
  rectangleFootprint,
  resolveCircleAgainstFootprints,
  type PolygonFootprint,
} from '../src/world/Collision';
import { DEFAULT_CAMERA_CONFIG } from '../src/game/ThirdPersonCamera';
import { DEFAULT_SETTINGS, type GameSettings } from '../src/ui/Settings';
import { projectWorldToMapCanvas } from '../src/ui/CampusMap';

describe('chunk coordinate calculation', () => {
  it('floors world positions into 256 m chunks including negatives', () => {
    expect(worldToChunk(0, 0)).toEqual({ cx: 0, cz: 0 });
    expect(worldToChunk(255.9, 10)).toEqual({ cx: 0, cz: 0 });
    expect(worldToChunk(256, -0.1)).toEqual({ cx: 1, cz: -1 });
    expect(worldToChunk(-1, -257)).toEqual({ cx: -1, cz: -2 });
    expect(chunkKey({ cx: 1, cz: -2 })).toBe('1,-2');
  });

  it('returns inclusive chunk bounds', () => {
    expect(chunkBounds({ cx: 0, cz: 0 })).toEqual({
      minX: 0,
      maxX: 256,
      minZ: 0,
      maxZ: 256,
    });
  });
});

describe('feature assignment across chunk boundaries', () => {
  it('assigns multi-chunk features to every overlapped cell and a stable primary', () => {
    const ring = [
      [240, 240],
      [280, 240],
      [280, 280],
      [240, 280],
    ];
    const primary = primaryChunkForRing(ring);
    expect(primary).toEqual({ cx: 1, cz: 1 });
    const overlapped = chunksOverlappingBounds({
      minX: 240,
      maxX: 280,
      minZ: 240,
      maxZ: 280,
    });
    expect(overlapped.length).toBe(4);
    expect(overlapped).toEqual(
      expect.arrayContaining([
        { cx: 0, cz: 0 },
        { cx: 1, cz: 0 },
        { cx: 0, cz: 1 },
        { cx: 1, cz: 1 },
      ]),
    );
  });
});

describe('spatial collision indexing', () => {
  const footprints: PolygonFootprint[] = [
    rectangleFootprint('a', 0, 0, 4, 4),
    rectangleFootprint('b', 100, 0, 4, 4),
    rectangleFootprint('span', 30, 0, 80, 4),
  ];

  it('indexes buildings that span multiple cells', () => {
    const index = new CollisionSpatialIndex(footprints, { cellSize: 32 });
    expect(index.cellCount()).toBeGreaterThan(2);
    const nearOrigin = index.query({ x: 0, z: 0 }, 2);
    expect(nearOrigin.map((f) => f.id).sort()).toEqual(['a', 'span'].sort());
    const far = index.query({ x: 100, z: 0 }, 2);
    expect(far.some((f) => f.id === 'b')).toBe(true);
    expect(far.some((f) => f.id === 'a')).toBe(false);
  });

  it('matches brute-force resolve and move results', () => {
    const index = new CollisionSpatialIndex(footprints, { cellSize: 32 });
    const body = { position: { x: 2.1, z: 0 }, radius: 0.5 };
    const brute = resolveCircleAgainstFootprints(body, footprints);
    const indexed = resolveCircleAgainstIndex(body, index);
    expect(indexed.collided).toBe(brute.collided);
    expect(indexed.position.x).toBeCloseTo(brute.position.x, 5);
    expect(indexed.position.z).toBeCloseTo(brute.position.z, 5);

    const moveBrute = moveCircleWithCollisions(
      { position: { x: -3, z: 0 }, radius: 0.4 },
      { x: 6, z: 0 },
      footprints,
    );
    const moveIndexed = moveCircleWithIndexedCollisions(
      { position: { x: -3, z: 0 }, radius: 0.4 },
      { x: 6, z: 0 },
      index,
    );
    expect(moveIndexed.collided).toBe(moveBrute.collided);
    expect(moveIndexed.position.x).toBeCloseTo(moveBrute.position.x, 5);
    expect(moveIndexed.position.z).toBeCloseTo(moveBrute.position.z, 5);
  });
});

describe('visibility and detail-distance calculations', () => {
  it('classifies full / reduced / hidden tiers', () => {
    expect(detailTierForDistance(10, 80, 160)).toBe('full');
    expect(detailTierForDistance(100, 80, 160)).toBe('reduced');
    expect(detailTierForDistance(200, 80, 160)).toBe('hidden');
  });

  it('defines stricter distances for low graphics quality', () => {
    expect(DETAIL_BY_QUALITY.low.architectureFull).toBeLessThan(
      DETAIL_BY_QUALITY.high.architectureFull,
    );
    expect(DETAIL_BY_QUALITY.medium.vegetationReduced).toBeLessThan(
      DETAIL_BY_QUALITY.high.vegetationReduced,
    );
  });
});

describe('graphics quality settings', () => {
  it('persists low/medium/high as valid settings values', () => {
    const qualities: GameSettings['graphicsQuality'][] = ['auto', 'low', 'medium', 'high'];
    for (const graphicsQuality of qualities) {
      const payload: GameSettings = { ...DEFAULT_SETTINGS, graphicsQuality };
      expect(JSON.parse(JSON.stringify(payload)).graphicsQuality).toBe(graphicsQuality);
    }
    expect(DEFAULT_SETTINGS.graphicsQuality).toBe('auto');
  });
});

describe('default camera framing', () => {
  it('uses a closer over-shoulder default so the avatar and path read clearly', () => {
    expect(DEFAULT_CAMERA_CONFIG.lookAtHeight).toBeGreaterThan(1.2);
    expect(DEFAULT_CAMERA_CONFIG.lookAtHeight).toBeLessThan(2.2);
    expect(DEFAULT_CAMERA_CONFIG.distance).toBeGreaterThanOrEqual(5);
    expect(DEFAULT_CAMERA_CONFIG.distance).toBeLessThanOrEqual(8);
    expect(DEFAULT_CAMERA_CONFIG.height).toBeLessThan(1.4);
  });
});

describe('campus map projection still works after viewport growth', () => {
  it('projects north toward the top of a larger canvas', () => {
    const input = {
      bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
      canvasWidth: 960,
      canvasHeight: 700,
      zoom: 1,
      panX: 0,
      panZ: 0,
    };
    const origin = projectWorldToMapCanvas(0, 0, input);
    const north = projectWorldToMapCanvas(0, -40, input);
    expect(north.y).toBeLessThan(origin.y);
  });
});

describe('chunk size constant', () => {
  it('defaults to 256 meters for Phase 6A', () => {
    expect(DEFAULT_CHUNK_SIZE_METERS).toBe(256);
  });
});
