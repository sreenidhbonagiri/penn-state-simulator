# CATA stop outside Pattee Library (checkpoint L)

All views are at 1:00 PM preview, from the follow camera. Each pair uses the
same camera, before and after the change.

- `*_curb.jpg` looks east down the curb, at the angle of the reference photos.
- `*_across.jpg` looks at the stop from across Curtin Road.

## What was wrong

The tall gray block at the curb was OSM way 1106942135. OSM tags it only
`amenity=shelter` + `building=yes`, with no height, so the building generator
gave it the 10 m `building=yes` default. That made a solid three-storey box
over the boarding area, with walls and collision on its outline.

## What it is now (`src/world/campus/landmarks/PatteeBusShelter.ts`)

The stop is a landmark now, registered under `w1106942135` in
`LandmarkRegistry.ts`, and the generic box is gone.

- **Footprint:** Penn State OPP building 0909030, "Bus Shelter Pattee
  Library (Curtin Road)". It is 28.35 m long and 3.0 m deep, and runs
  parallel to the bus-bay curb.
  - Its street edge is about 0.6 m back from the curb.
  - It stands free, about 5 m in front of the library's planting beds and
    wall.
  - The library's façade and entrance steps are untouched.
- **Roof:** a broad, flat, level roof with a green-gray fascia and a light
  underside. There is 2.9 m of clear height over the highest point of the
  boarding area, about level with the top of a bus windscreen.
- **Columns:** two rows of five red brick columns, 0.55 m square, with
  stone caps.
- **Paving:** when the OPP ground was baked, a hole was cut around every OSM
  outline. The hole under this one is filled again (`PAVED_UNDER` and
  `fillPavingUnder` in `campusCorrections.ts`), so the brick boarding area
  runs under the canopy.

## Collision

The outline's collision is replaced.

- The 10 columns block movement.
- The roof is an overhead collider from its underside up. It caps the camera
  but never stops a walker.

## Checked in the running game

| Walk | Result |
|---|---|
| Under the roof between the column rows, east and then west | Clear end to end, past both ends of the canopy |
| Along the curb outside the street-side columns | Clear end to end |
| Into a street-side column from the curb | Stops 0.35 m from its face |
| Into a library-side column from under the roof | Stops 0.35 m from its face |

## Tests

- **`tests/campusGeometry.test.ts`** ("CATA stop outside Pattee") builds the
  real campus and checks four things:
  - the canopy's clear height;
  - that the old outline collider is gone and the 11 canopy colliders are in
    place;
  - the walks above.
- **`tests/architecturalDepth.test.ts`** checks that `fillPavingUnder` fills
  only this outline's hole.

## Not changed

- A second stop of the same kind, w1106942136 at about (−403, −112) further
  west on Curtin Road, still has the 10 m default.
- About 30 other small untagged outlines also still have the 10 m or 14 m
  defaults.
