import { createStyledLandmarkBuilding } from './SecondaryLandmarks';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Pattee Library (r359265) and Paterno Library (w431940744), one cluster.
 * Placeholder massing until the landmarks are modelled from photos.
 */
export function createPatteeLandmark(ctx: LandmarkContext): LandmarkResult {
  const styled = createStyledLandmarkBuilding(
    ctx.building,
    ctx.style,
    ctx.groundY,
    ctx.foundation,
    ctx.materials,
    { skipEntranceHint: true },
  );
  styled.group.name = 'LandmarkPattee';
  return styled;
}

export function createPaternoLandmark(ctx: LandmarkContext): LandmarkResult {
  const styled = createStyledLandmarkBuilding(
    ctx.building,
    ctx.style,
    ctx.groundY,
    ctx.foundation,
    ctx.materials,
    { skipEntranceHint: true },
  );
  styled.group.name = 'LandmarkPaterno';
  return styled;
}
