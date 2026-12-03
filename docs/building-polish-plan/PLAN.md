# Building polish plan (proposal only — no building edits yet)

Budget: $0. Preserve footprints, collision footprints, and material/chunk batching.
Character work stays on `character-visual-polish` and is unrelated to this plan’s execution.

## Method (from campus-simulator skill)

For each landmark: find real ground-level photos → place the player at a matching viewpoint → snapshot → list the three biggest differences → fix only those → re-snapshot → **GPU-synced frame-time before/after** on the same view/preset (≤ ~0.5 ms regression per change; landmark ≤ ~20k tris / 3 draw calls). Paint detail that does not read at 20–60 m.

Baseline spawn-view bench recorded while proposing (current build, no building edits):
- ~**10.43 ms**/frame, **472** draw calls, **~1.54 M** triangles (GPU-synced via `readPixels`, spawn lawn facing Old Main).

## Phase A — Old Main entrance, steps, façade (first)

**In-repo builder:** `src/world/campus/landmarks/OldMain.ts` (OSM way `w35026793`).

**Photo refs viewed for this plan (Wikimedia Commons, free):**
- [Penn state old main summer.jpg](https://commons.wikimedia.org/wiki/File:Penn_state_old_main_summer.jpg) — saved locally as `old-main-ref-summer.jpg`
- Category: [Old Main (Pennsylvania State University)](https://commons.wikimedia.org/wiki/Category:Old_Main_(Pennsylvania_State_University))

**Match viewpoint:** player on Old Main lawn looking north (spawn yaw 0), distance ~5–40 m so portico fills like the summer photo.

**Most visible differences vs the summer photo (fix first):**
1. **Steps / plinth** — real: wide stone stair flights with side walls and a clear approach; in-game: short box treads on a flat dark podium that read as a slab.
2. **Portico depth & façade** — real: recessed arched doors behind eight Ionic columns, “OLD MAIN” on the frieze, limestone vs darker wing masonry; in-game: shallow white columns + triangular pediment, flat tan wall, no arches/inscription, wings lack stone contrast.
3. **Tower / clocks / roof** — real: multi-stage white tower, clock faces, cupola dome, dormers on slate roof; in-game: simplified shaft/clocks/dome; dormers and wing roof complexity missing at mid distance.

**How to fix without rebaking the campus pack:** edit only `OldMain.ts` meshes (stairs, door recess, column capitals, frieze strip, wing colour break). Keep outline footprint and collision replacement logic in `BuildingGenerator.ts` unchanged. Re-measure spawn + portico close-up frame time after each pass.

## Phase B — Same review loop for other landmarks

| Place | Code path | Free photo sources | Likely top-3 fixes (confirm with matched snapshots) |
|---|---|---|---|
| HUB | `SecondaryLandmarks` + HUB style in `StyleRegistry` | Commons: *Hetzel Union Building, Penn State, west entrance view.jpg*, *HUB Robeson Center, west side entrance.jpg* | Entrance canopy/glass, massing breaks, ground-floor transparency |
| Creamery | Food Science / Berkey style or landmark file | Commons Creamery category (Curtin Rd façade shots) | Signage band, entrance glass, brick vs glass contrast |
| Beaver Stadium | stadium courtyard/lid path already special-cased | Commons Beaver Stadium category (exterior parking-lot views) | Bowl silhouette, gate towers, seating banding at distance |
| Ordinary buildings | shared façade shader + ~250 m chunks | Street-level Commons / Mapillary viewed in browser | Archetype table only (window spacing, base course, eave) — **no per-building meshes** |

**Preserves:** OSM footprints, collision index, chunked batched ordinary buildings, shared `ArchitectureMaterials`. Landmarks stay merged (1–3 draws). No Overpass re-pull / world.json rebake unless a footprint is wrong.

## Phase C — Verification checklist

1. Before screenshot + bench (same camera, High/dpr).
2. Photo beside in-game shot; write three diffs.
3. Small exact edits; after screenshot + bench; Δms ≤ 0.5 or justify.
4. Motion pass at morning/noon; console clean; `getContext().getError() === 0`.
5. Stop. Do not start Phase B until Old Main entrance/steps/façade clear the review loop.

## Phase B — HUB (done on `hub-building-polish` @ `04ae641`)

SW route faced a blank wall; modeled the Commons west-entrance glass bay/canopy on the SW edge.
Stairs/doors are visual only; OSM footprint/collision/map label unchanged. Details batched (6 draws).

## Phase B — Creamery (done on `creamery-building-polish` @ `245da51`)

South approach `(68.7, −763.6)` faces the SE Curtin diagonal of Erickson (`w65372430` / Berkey Creamery label).
Modeled glass storefront, canopy + blue edge, checkered sign band, stone base, brick piers on that edge.
Collision/map label/baked data unchanged; entrance details batched (8 draws).

## Phase B — Beaver Stadium (done on `beaver-stadium-polish` @ `8363d38`)

Curtin arrival `(615, −1500)`: raised open concrete bowl (~32 m), Curtin steel bays / deck bands / X-braces,
stone base, scoreboard; dropped office window rows on the stadium shell. Footprint `r1637058`, field hole,
south-rim collision, map label, and terrain unchanged.

## Phase B — Ordinary buildings (on `ordinary-building-polish`)

Route examples McAllister + Osmond (`historic_brick`); off-route Sparks same style.
Shared `STYLE_CATALOG` buff masonry + taller/wider-spaced windows + stronger cornice; fixed non-indexed
extrude merge so wall materials actually paint façades. Cap-shadow A/B: no repeatable FT win → keep casting.
Docs under `docs/building-polish-plan/ordinary/`. Landmarks / footprints / collision / baked data unchanged.
