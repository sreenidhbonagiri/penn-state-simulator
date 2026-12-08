# Building heights

## Steidle walk structure (OSM way 450237028)

This is a 3 m square structure on the walk west of the Steidle Building,
where the walk turns toward Westgate. OSM tags it only `building=yes`, with no
height or levels, and LiDAR has no height for anything this small. It took the
10 m default for `building=yes`, so it rose over the walk as a three-storey
brick tower.

It is now drawn at 4.5 m, a single storey, through `BUILDING_OVERRIDES` in
`src/data/campusCorrections.ts`. Its footprint and collision are unchanged.

| View | Before | After |
|---|---|---|
| From the walk, looking south-west | `before_steidle_tower.jpg` | `after_steidle_tower.jpg` |
| From the lawn to the north | `before_steidle_tower_side.jpg` | `after_steidle_tower_side.jpg` |

The test is in `tests/architecturalDepth.test.ts`.
