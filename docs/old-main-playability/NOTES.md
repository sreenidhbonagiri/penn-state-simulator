# Old Main playability

Branch: `old-main-playability` from `main` @ `83d9360`.
Reproduction: `~/Downloads/export-1796272482926.mp4` (local frames `repro-*.jpg`).

## Issues (from video)

1. **Overlap with Old Main** — walk into / through walls beside the stairs and along the shell.
2. **Grass through sidewalks** — green strips across pavement on slopes near Old Main lawn.
3. **Interrupted walking** — with a move key held, gait briefly stops (fall→land flicker on slopes).

## Fixes

### Collision
`BuildingGenerator` now adds Old Main outline `w35026793` to collision (in addition to parts + steps `w387468599`). Gaps between `building:parts` no longer open a path through the visible landmark hull. Stair plinth collision unchanged.

### Sidewalk cover
Cause: green terrain (`materials.ground`) + grass land-cover chords z-fighting through draped pavement on slopes — not a sidewalk hole.
`SurfaceGenerator`: densify grass `1.0`; paths **`0.12`** / roads `0.10` (smallest clear lift — player grounds on terrain, so 0.28 sank feet ~27 cm into pavement); path `polygonOffset` (−2/−4) vs grass (+1/+2); paths `renderOrder` above land cover; **bury** only land-cover verts on/near pavement down to terrain (no whole-triangle exterior trench).
`TerrainGenerator`: terrain `polygonOffset` (+2/+2), `renderOrder` −1 so heightfield chords lose to pavement.

### Interrupted walking
`Player.update`: while previously grounded (and not jumping), stick to terrain within `maxStepUp` up **or** down. The old branch treated “slightly above a lower ground sample” as airborne, which triggered fall→land and interrupted walk cycles on gentle downhill.

## Captures

- Before (from repro video): `before-stairs-overlap.jpg`, `before-sidewalk-grass.jpg`, `before-path-beside-old-main.jpg`
- After (earlier): `after-stairs.png`, `after-sidewalk.png`, `after-sidewalk-topdown.png` (debug top-down), `after-path-beside-old-main.png`
- Player-height validation (`setGameplayView`, normal third-person pitch):
  - `validate-sidewalk-player-height.png`
  - `validate-stair-foot.png`
  - `validate-east-wall.png`
  - `validate-player-height-clip.mp4` (scripted walk sequence; not live keyboard)

## Checks

Focused tests in `tests/oldMainPlayability.test.ts`. Full suite **87** pass; typecheck + build green.

### Player-height validation (scripted via `__pennStateDebug` — not live WASD)
- **Sidewalk:** path lift reduced **0.28 → 0.12** after measuring ~27 cm foot sink and −0.2 m grass trenches from whole-triangle bury. At 0.12: foot/path delta ≈ **11 cm**; grass edge lifts ≈ 0 (no trench); dense grid over lawn paths: **0** grass/garden/terrain faces above path Y.
- **Collision:** east approach stops ~x 37; wall slide moves along ±Z; stair plinth stops; exterior lawn path still walkable. Outline + steps present.
- **Movement:** downhill walk 180× `walk` only; sprint 180× `sprint` only; jump → fall → land; 4 m drop → fall → land.
- **Clip:** `validate-player-height-clip.mp4` is **scripted** (`setGameplayView` + `player.update` frames), not a live keyboard recording.

## Remaining (not fixed in this commit)
- **Foot immersion:** player grounds on terrain while pavement sits ~0.12 m above, so feet can sit slightly into the visual sidewalk (~11 cm at sampled lawn paths). Left intentional — raising lift further worsens the mismatch; changing player grounding was out of scope.
- **Map-data gaps:** some path edges still show green where OSM footway polygons do not form a continuous ribbon (coverage gaps, not coplanar z-fight).
- **Live controls:** downhill continuity under real WASD/pointer-lock was not re-checked in the validation pass (scripted only).
