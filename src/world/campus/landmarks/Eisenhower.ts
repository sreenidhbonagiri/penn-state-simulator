import { createStyledLandmarkBuilding } from './SecondaryLandmarks';
import type { LandmarkContext, LandmarkResult } from './LandmarkRegistry';

/**
 * Eisenhower Auditorium (w55880032; outline with 6 parts).
 * Placeholder massing until the landmark is modelled from photos.
 */
export function createEisenhowerLandmark(ctx: LandmarkContext): LandmarkResult {
  const styled = createStyledLandmarkBuilding(
    ctx.building,
    ctx.style,
    ctx.groundY,
    ctx.foundation,
    ctx.materials,
    { skipEntranceHint: true },
  );
  styled.group.name = 'LandmarkEisenhower';
  return styled;
}
