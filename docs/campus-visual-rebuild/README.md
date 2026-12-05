# Campus visual rebuild — before / after

Branch `campus-visual-rebuild`. Captures are player-height views at the same
positions, 1280×720 @ DPR 2, High quality (`before/` = commit 6ff189e, `after/`).

| View | Before avg / p95 (ms) | After avg / p95 (ms) | Draw calls before → after |
|---|---|---|---|
| Old Main | 9.86 / 11.3 | 11.30 / 12.1 | 538 → 442 |
| HUB approach | 9.60 / 12.0 | 10.86 / 14.4 | 420 → 376 |
| Creamery | 7.21 / 11.9 | 10.67 / 11.7 | 350 → 362 |
| Stadium south | 9.29 / 11.7 | 8.72 / 11.5 | 156 → 116 |
| Pollock Road | 9.88 / 12.7 | 10.91 / 11.7 | 534 → 450 |

World build 985 ms → 2066 ms (terrain-conformed pavement, joins, crosswalks).
Bundle JS 684 → 718 KB; data files unchanged; no downloaded art. Generated GPU
textures: ~6 MB detail sets + ~2 MB float sky + PMREM.

## What changed
- **Paths:** mapped widths (grow 0.85 → 0.1 m), round joins at shared nodes,
  concrete / asphalt / pavers / gravel by OSM `surface`, `surface=grass` left to
  lawn, painted crosswalks over roads. No true duplicates were found: the
  same-endpoint groups are building-clip fragments of one way.
- **Buildings:** shared wall-aligned procedural PBR (brick, ashlar, precast,
  curtain wall, roof membrane / shingle / slate / seam, trim); framed divided
  windows with blinds and sky reflections; windows fill up to 16 wall runs end
  to end and follow curved walls; Old Main wings regain their windows; HUB
  entrance is a mullioned curtain wall; stadium navy fascia.
- **Scene:** procedural sky as background + environment, one daylight and fog
  for the whole map, sun shadows follow the player (texel-snapped).
- **Vegetation:** soft-shaded multi-blob crowns, leaf-cluster shading, per-tree
  colour, one foliage material.
- **Camera:** walls pull the follow camera in (it used to sit inside buildings
  with your back to a wall); avatar hides at head distance.

## Avatar (`avatar/`)
One rigged, skinned student replaces the box-figure avatar; the old one stays
available with `?avatar=classic` (and loads if the models fail).
- **Assets:** Quaternius Universal Base Characters + Universal Animation
  Library, CC0 1.0 (`public/models/ATTRIBUTION.md`), repacked by
  `tools/avatar/pack_avatar.py`: body 1.97 MB, hair 0.57 MB, 7 clips 1.15 MB
  (3.7 MB total, loaded after the world). GLTFLoader is split into its own
  46 KB chunk; main JS 718 → 791 KB (skinning and animation code).
- **Look:** heather-grey tee, mid-wash jeans and sneakers painted on the
  skinned body (so they bend with it), dark brown parted hair bound to the
  same skeleton, chest narrowed so the free "Superhero" body reads as an
  ordinary student. The clothes are skin-tight because they are painted, not
  modelled; a clothed CC0 body would be the next upgrade.
- **Motion:** idle, walk, jog/sprint, jump start/air/land clips crossfade from
  the existing locomotion states. Playback rate follows ground speed,
  calibrated to how fast each clip's planted foot moves (measured from the
  clip at load), not the clip's average root speed: that left jog/sprint
  skating backward 16–17%; now 0–1% for walk, strafe, jog and sprint.
  Measured in game: feet point along the direction of travel (0–1° walking and
  sprinting, 9° mid-turn); the ball of the foot sits 1.4–1.7 cm above ground
  in idle/walk/sprint, same as the rest pose (it sank 4 cm before grounding).
- **Cost:** Old Main gameplay view, 2560×1440 High: 11.6–12.0 ms vs
  11.1–11.4 ms with the classic avatar; update cost unchanged (1.43 vs 1.40 ms).

## Overlapping outlines (`src/world/campus/coplanarWalls.ts`)
Where two OSM outlines overlap in plan and height and share a wall line with
both interiors on the same side, their walls were coplanar and z-fought. The
shorter building is now drawn inside its outline (0.1 m, stepped 0.2/0.3/0.4 m
when several outlines share one line); collision keeps the OSM outline.
34 buildings are affected, most with the shared wall buried inside a neighbour;
3 are visible from outside. Party walls (faces pointing apart) are untouched.
