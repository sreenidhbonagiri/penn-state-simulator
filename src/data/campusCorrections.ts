import type { WorldData } from './WorldData';

/**
 * Buildings still in the OpenStreetMap extract that no longer stand.
 *
 * Oswald Tower (w35837140): torn down from May 2025 as part of the Susan
 * Welch Liberal Arts Building project; its footprint between Pond Lab and the
 * Burrowes Building becomes a lawn with benches and walkways
 * (StateCollege.com, "Demolition ongoing at 2 Penn State buildings", 2025-05-20).
 */
export const DEMOLISHED_BUILDINGS: Readonly<Record<string, string>> = {
  w35837140: 'Oswald Tower, demolished 2025; site is a lawn',
};

/** Drop demolished outlines and their parts in place. Returns how many went. */
export function removeDemolished(data: WorldData): number {
  const before = data.buildings.length;
  data.buildings = data.buildings.filter(
    (b) => !(b.id in DEMOLISHED_BUILDINGS) && !(b.parentId && b.parentId in DEMOLISHED_BUILDINGS),
  );
  return before - data.buildings.length;
}
