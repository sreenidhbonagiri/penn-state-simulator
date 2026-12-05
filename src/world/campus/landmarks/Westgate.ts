import { createStyledLandmarkBuilding } from './SecondaryLandmarks';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Westgate Building (w431220608).
 * Placeholder massing until the landmark is modelled from photos.
 */
export function createWestgateLandmark(ctx: LandmarkContext): LandmarkResult {
  const styled = createStyledLandmarkBuilding(
    ctx.building,
    ctx.style,
    ctx.groundY,
    ctx.foundation,
    ctx.materials,
    { skipEntranceHint: true },
  );
  styled.group.name = 'LandmarkWestgate';
  return styled;
}
