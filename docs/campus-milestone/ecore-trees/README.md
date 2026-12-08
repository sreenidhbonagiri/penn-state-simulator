# Trees at the ECoRE east corner (checkpoint P)

All views are at 9:00 AM preview, from the follow camera.

- `before_ecore_trees.jpg` and `after_ecore_trees.jpg` use the same camera,
  from the lawn east of the trees.
- `after_ecore_trees_path.jpg` looks south down the walled walk from
  Research West toward ECoRE, the view in the report.

## What was wrong

Five trees stood in a tight diagonal line, 3–6 m apart, just off the east
glass corner of the Engineering Collaborative Research and Education
Building (ECoRE).

- They came from the LiDAR tree-top survey, which predates ECoRE.
- They had very thick trunks and crowns 17–23 m tall that reached down over
  the walk.
- They stood right where the walk between the two brick walls comes out
  toward the building.

The report asked for four trees. From that walk the line shows five trunks,
and taking four left the fifth standing alone in the same spot, so all five
are removed.

## What changed (`src/data/campusCorrections.ts`)

- `REMOVED_TREES` lists the five tree tops by position.
- `removeListedTrees` drops the LiDAR tree tops, and any OSM tree, within
  0.5 m of a listed position. It runs from `applyBuildingCorrections` when
  the world loads.
- Their trunk colliders go with them.
- Every other tree stays. The nearest one left is more than 10 m from the
  corner.

## Tests

**`tests/architecturalDepth.test.ts`** checks two things:

- each listed tree is a real tree top in `lidar-heights.json`;
- only those trees, and an OSM tree at the same spot, are removed.
