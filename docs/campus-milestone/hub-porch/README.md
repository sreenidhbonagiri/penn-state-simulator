# HUB Pollock Road portico (checkpoint N)

All views are at 9:00 AM preview, from the follow camera. Each pair uses the
same camera, before and after the change.

- `*_hub_porch.jpg` is the reported view, at an angle from the plaza.
- `*_hub_porch_front.jpg` looks straight at the entrance.

## What was wrong

A patch of bright grass sat under the barrel vault, between the brick piers
and the glass doors.

- OSM's outline of the HUB (w431712457) runs round the open porch out to the
  front piers.
- When the Penn State OPP ground layers were baked, the paving was cut round
  that outline, so the brick plaza had a notch the shape of the porch.
- The HUB landmark draws the glass entrance wall set back behind the piers.
  That left the notch uncovered, and the bare terrain showed as grass.
- The porch was also solid: collision followed the full outline, so you
  could not walk up to the doors.

## What changed

All of the data changes are in `openHubPorch` in `src/data/campusCorrections.ts`.

- **Outline:** the three porch corners are trimmed off the HUB's outline, so
  it runs along the glazed entrance wall.
- **Paving:** the notch gets a brick patch, `HUB_PORCH_PAVING`. It is traced
  from the notch's own edge in the plaza's brick polygon and closed along the
  entrance wall, so it meets the plaza exactly with no overlap.
- **Collision:** the portico now has 8 colliders of its own, from
  `landmarks/Hub.ts` through `BuildingGenerator`:
  - the four front piers with their stone bases;
  - the two rear piers against the entrance wall;
  - the two slender steel columns.

## Checked in the running game

These walks used the game's own movement code on the live collision index.

| Walk | Result |
|---|---|
| Through either gap beside the steel columns, and between them | Reaches the glass entrance wall |
| Into a front pier | Stops at its stone base |
| Into the 0.8 m slot between paired piers | Stays shut, because it is narrower than a body |
| Across the porch under the vault | Clear |
| Into the HUB wall beside the porch | Still blocked |

## Tests

- **`tests/campusGeometry.test.ts`** ("HUB Pollock Road portico") runs the
  walks above in the built campus.
- **`tests/architecturalDepth.test.ts`** checks two things:
  - the outline trim, with the patch added only once;
  - that the patch still meets the baked brick polygon exactly. If the
    paving is ever re-baked, this test fails instead of the grass quietly
    coming back.
