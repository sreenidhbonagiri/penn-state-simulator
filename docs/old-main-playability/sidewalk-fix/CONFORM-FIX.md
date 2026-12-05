# Pavement conformed to the terrain grid (supersedes earlier notes here)

## Confirmed causes
1. **Pavement hidden under terrain (shared, campus-wide).** Draped paths/roads followed the
   terrain only at outline vertices; flat triangles across the 2 m terrain grid sank up to
   ~1.6 m below convex ground (e.g. cycleway `w261478913`, HUB plaza `w37094456`, HUB service
   road `w591024241`). The earlier Old Main-only "refine" patch measured only `w37861543`.
2. **Sidewalks dropped as `inside_building`.** The vertex-mean centroid of a bent ribbon falls
   inside the building it wraps (57 of 84 skips, e.g. `w405558551` at Osmond Lab).
3. **Feet 5 cm inside pavement.** Player grounded on bare terrain.

## Fixes
- `conformToTerrainGrid` (ringGeometry.ts): clip pavement along `fx = i`, `fz = j`,
  `fx + fz = k` (the diagonal TerrainSampler/TerrainGenerator really use — their comments said
  the other diagonal; corrected). Every face sits on one terrain triangle + lift; shared edges
  split identically (crack-free). Lift stays 0.05 (paths) / 0.06 (roads).
- `pathInsideSolid`: skip only if the centroid **and** most outline vertices are inside.
- `World.sampleGround` = terrain + drawn pavement lift (`pavementOffsetAt`).

## Not fixed (source data)
Thin green wedges where OSM outlines do not touch (HUB plaza vs `w405558631`, junction
cycleway wedges). No cracks were found inside any mapped polygon.

Regression: `tests/pavementTerrainConform.test.ts`.
