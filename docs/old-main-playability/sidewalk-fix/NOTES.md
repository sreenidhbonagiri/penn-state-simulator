# Sidewalk ribbon fix (diff.png)

## Repro (player height)
- Position: ~`(14, sampleGround, 55)` on the Old Main lawn
- Heading: yaw `0` (north / −Z) toward Old Main; defect is the east ribbon underfoot/right
- Affected OSM path IDs: `w37861543` (east footway), `w37861544` (west footway)
- Before still: `before-diff.png` (= `docs/old-main-playability/diff.png`)

## Diagnosis
- Pavement geometry is present (not a missing polygon gap between the two ribbons — they are ~7–11 m apart with intentional lawn).
- Path verts already match `terrain.sample + PATH_SURFACE_LIFT` (0.05).
- Defect: land-cover grass triangles whose **centroid** sits on the expanded path but have corners off-path stayed high → green chords cutting the sidewalk at player height on the slope.

## Fix (no global path-lift increase)
- `buryLandCoverUnderPavement`: when centroid is on/near pavement, bury **all three** triangle corners to bare terrain; bury query margin 0.35 m.
- Path drape densify `1.5 → 1.0` m so ribbon faces track the terrain sampler more closely.
- `PATH_SURFACE_LIFT` remains **0.05**; `PATH_COVERAGE_EXPAND` remains **0.85**.

## Regression
- `tests/oldMainPlayability.test.ts` → `Old Main lawn sidewalk ribbon (diff.png)`
