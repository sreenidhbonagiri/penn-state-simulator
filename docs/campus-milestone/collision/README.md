# Library steps and stonework (checkpoint K)

All views are at 1:00 PM preview, from the follow camera. Each pair is the
same walk with the same camera, before and after the change.

## What was wrong

The Pattee and Paterno landmarks are hand-built meshes, and none of their
stonework had collision or walk decks. The only collision there was the
buildings' own outlines.

- **Front steps:** you walked through them at ground level, buried to the
  head on the upper flight (`before_stairs_side.jpg`).
- **Cheek blocks:** you walked straight into the 1.1 m stone blocks beside the
  upper flight (`before_cheek.jpg`, where the player is inside the block).
- **Terrace walls and Paterno's entrance piers:** the same, no collision.

## The rules now (`src/world/campus/bodyCollision.ts`)

Collision for these two landmarks is built from their rendered triangles, so it
follows the stonework exactly.

- **Treads:** a flat, upward face you can reach from the ground, a deck or
  another tread with a rise of 0.3 m or less becomes a walk deck.
  - So every step and the landing can be stood on.
  - A table top (0.75 m) or a cheek block top is not reachable that way, so it
    stays an obstacle.
  - A tread counts wherever it stands clear of the ground. Pattee's landing
    has terrain rising through its west half, which had left half of it
    without a deck.
- **Solids:** a piece of stone with bottom B and top T blocks feet between
  B − 1.7 m and T − 0.35 m. It is too tall to step over and low enough to
  hit.
  - Risers between treads, and the treads themselves, never block, because the
    decks carry the height.
  - Solids are marked in 1/3 m cells. Each cell sits inside the stone rather
    than poking out past it, so a body stops within about 0.25 m of the
    face, even where the steps run at 43° to the grid.
- Anything already inside, or within a body radius of, a building outline
  keeps its own collision.
- The pass covers only `LandmarkPattee` and `LandmarkPaterno`
  (`BODY_COLLISION_LANDMARKS` in `CampusWorld.ts`). It adds 46 treads and 424
  colliders, and about 0.1 s to world load.

## Checked in the running game

| Walk | Result |
|---|---|
| Up the front steps from the walk, down the middle and through both gaps between the columns | Climbs the lower flight, the landing and the upper flight to the top step (13.56 m). It stops at Pattee's front wall, the building outline, as before |
| Down from the top step | Back on the walk at the bottom |
| Along the edge beside a cheek block | Climbs until it meets the corner column at the top. That is correct: the column base stands on the top step |
| Across the upper flight, both ways | Stops at each cheek block about 0.25 m from its face (`after_cheek.jpg`) |
| Along both ends of the landing | Reaches the cheek block at the far end of the landing |
| Into the terrace walls in front of both wings | Stops at the wall (feet 0.35 m from it) |
| Into Paterno's entrance piers and door bays | Stops at the piers. The door bays and end blocks stop at Paterno's existing outline, which this change did not touch |

## Tests

- **`tests/bodyCollision.test.ts`** uses a synthetic 14 m flight at 43° to
  the grid:
  - it can be climbed and descended, including near a cheek block;
  - a body stops at a cheek block;
  - a table stays solid and its top is not a tread;
  - a 0.12 m kerb can be stepped onto.
- **`tests/campusGeometry.test.ts`** ("Pattee front steps") walks the real
  steps in the built campus: up three lines, down again, across into both
  cheek blocks, and along the landing.
- If cells are allowed to stick out past the stone, both tests fail.
