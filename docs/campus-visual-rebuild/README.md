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
