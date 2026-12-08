# Campus HUD: minimap, Eastern clock, area titles

The UI uses the CMU simulator as a visual reference only. No code or assets were copied from it.

## Minimap
- Round minimap at top left (`src/ui/MiniMap.ts`), heading-up, with N riding the rim.
- Shows about 95 m around the player.
- Redraws at about 30 Hz and costs about 0.1 ms per redraw (median).
- The current place name appears below it.

## Flat map renderer
- `src/ui/map/MapRenderer.ts` draws a flat cartographic map from the baked data: OPP surfaces, OSM roads and paths that OPP does not cover, and building footprints.
- It is shared by the minimap and the full map (M).
- The palette is original (`mapStyle.ts`).
- Polygons are bucketed into 128 m tiles and cached as Path2D.

## Full map (M)
- North-up, with +/−, recentre, scroll-to-zoom about the cursor, and drag to pan.
- Shows navy POI dots, building short names and italic area names.
- Opens around the player. The minimap hides while the full map is open.

## Clock
- `src/ui/CampusClock.ts` shows real Eastern time (America/New_York), labelled EST or EDT, centred at the top.

## Area titles
- `src/game/AreaTracker.ts` and `src/data/campusAreas.ts` define 18 zones: padded footprints, named lawns, and circles round the residence commons.
- Walking in shows a "Now entering" title under the clock. It fades after 3.8 s.
- An 8 m exit margin stops flicker at zone edges.
- A zone is not re-announced within 45 s.
- The spawn zone is not announced.

## Screenshots
- Before: `before_oldmain_hud.jpg` and `before_full_map.jpg`, from the same spot with the previous build.
- After: `after_oldmain_title.jpg`, `after_full_map.jpg`, `after_hub_minimap.jpg` and `after_westgate_minimap.jpg`.
- The HUB, Westgate and Old Main titles were triggered by walking in with held W, not by teleporting into the zone.
