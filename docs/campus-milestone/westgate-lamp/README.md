# Lamp through the Westgate ramp (checkpoint O)

Both views are at 9:00 AM preview, from the follow camera. They look up the
ramp toward the Westgate passage from 13 m down it, with the same camera
before and after.

## What was wrong

The street-furniture generator spaces lamp posts along ground-level
footpaths. It already skips paths tagged as bridges, but one ordinary
footpath runs under the low end of the ramp. The generator set a lamp there,
on the ground 0.7 m below the ramp deck, so its post came up through the
middle of the ramp (`before_westgate_lamp.jpg`).

Lamps, benches and bins were only kept out of building outlines. Nothing
checked them against the walk decks: ramps, bridges and the Westgate
passage.

## What changed (`src/world/CampusWorld.ts`)

The walk-deck index is now built before street furniture is placed.

- A lamp, bench, bin or mapped prop is not placed where a deck passes less
  than 5 m above the ground. That is enough for a lamp to fit underneath.
- The rule covers both the generated furniture and the mapped OSM and OPP
  props.
- Furniture well under a bridge stays. The lamp on the road under the
  Westgate bridge has 5.1 m of clearance.

This removed exactly that one lamp. Of the 1,342 lamps, 1,341 remain, and no
lamp, bench or bin stands under a deck any more.

## Tests

**`tests/campusGeometry.test.ts`** ("street furniture and walk decks")
builds the campus with the mapped props and checks three things:

- no prop stands under a deck within 5 m of the ground;
- the ramp lamp is gone;
- the lamp under the Westgate bridge stays.

With the rule turned off, the test fails on exactly that lamp.
