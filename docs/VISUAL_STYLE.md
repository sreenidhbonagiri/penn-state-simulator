# Visual style direction (Phase 5A)

Research/update date: 1–2 December 2026.

This document separates **verified** reference observations from **assumptions** about the intended look of Penn State Simulator.

## 1. Stanford Simulator (primary reference)

### Verified (from RESEARCH.md live inspection + title-screen revisit)

- Stylized low-poly campus, not photorealistic.
- Flat wall colors with **repeating windows** that read as warm interior light at distance.
- Simple **hip / gable roofs** on many academic buildings; flat colors, not textured photo roofs.
- Arcade / colonnade openings on landmark quad buildings.
- Large flat ground color regions (asphalt, pale sidewalk, dark grass).
- Simple canopy-on-trunk trees; fog softens distance.
- Third-person follow camera with the character near frame center.
- OSM attribution on screen.
- Startup world is OSM footprints + style indices + a minority of hand-authored landmarks (verified architecture idea; packs not copied).

### Assumed (not proven line-by-line)

- Windows are repeated meshes or atlas patterns, not unique textures per building.
- Ordinary buildings are style recipes (wall/roof/window parameters), not unique models.
- Day/night and weather exist in the reference product but are **out of scope** for Phase 5A.

### What we will not copy

Proprietary style tables, landmark part coordinates, JavaScript, baked packs, or art assets from Stanford Simulator.

## 2. Phase 4 Penn State baseline (verified from `docs/phase4/`)

- Buildings are untextured extrusions / stacked `building:part` boxes.
- Old Main is recognizable mainly by **colonnade massing**, not by tower silhouette, stone material, or windows.
- No window rhythm, no pitched roofs, limited material variety.
- Terrain elevation is real but visually subtle on Old Main Lawn.
- Trees are simple spheres/cones; player is a capsule humanoid.

## 3. Penn State architecture cues (public knowledge / OSM)

Verified from OSM tags in `world.json`:

- Materials present: brick, stone, wood, glass, concrete, plaster.
- Roof shapes present: flat, gabled, hipped, skillion, and a few special cases.
- Old Main (`w35026793`) is a named university building with many parts and a tall tower element (~46 m in parts).
- Schwab Auditorium, Willard Building, and Hetzel Union Building are named landmarks in the bake.

Assumed from widely published campus knowledge (not from embedded photos):

- Old Main: limestone / light stone, central clock tower, classical portico facing the lawn (south).
- Many older academic buildings: brick or stone with regular punched windows.
- Newer academic buildings: larger glazing bands, flatter roofs, concrete/brick mixes.

## 4. Intended Phase 5A look

| Layer | Direction |
| --- | --- |
| Realism | Stylized readable campus, closer to Stanford Simulator than to photogrammetry |
| Walls | Cohesive stone/brick/concrete palette; muted, campus-like |
| Windows | Regular grids; dark glass by day (warm emissive optional later); instanced or atlas, not per-window meshes |
| Roofs | Flat default; gabled/hipped only when tags or verified overrides justify it |
| Landmarks | Old Main custom procedural override; lighter overrides for Schwab, Willard, HUB |
| Lighting | Soft daylight: directional sun + hemisphere; gentle fog; no post stack |
| Terrain | Keep USGS elevations; reduce foundation skirt visibility where cheap |

## 5. Non-goals for Phase 5A

- Character redesign, weather, day/night, multiplayer
- Full campus expansion
- Photoreal textures from unlicensed photographs
- Expensive reflections / SSR / heavy post-processing
