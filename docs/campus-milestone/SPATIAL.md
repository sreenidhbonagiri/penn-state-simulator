# Campus spatial realism: checkpoints A–B (GIS integration and ground surfaces)

## A. Official GIS audit

**Source.** Penn State OPP planimetric layers on PASDA's `PSU_Campus` MapServer.
- MapServer 11.4, NAD83 (wkid 4269), at most 2,000 records per page, GeoJSON output.
- Layer names carry the edit date: 202605, and 202507 for parking stripes and recreation.
- 18 layers are fetched for the main-campus box (37 MB of GeoJSON in the gitignored cache).
- Pipeline details are in [../GEO_PIPELINE.md](../GEO_PIPELINE.md#penn-state-opp-gis-pasda).

**Licensing.**
- The OPP metadata provides the data as is. It permits translating and adding value for use on the user's own hardware, and asks for annual notice of customizing work. It does not clearly grant public redistribution.
- Every OPP-derived feature therefore lives only in `public/data/gis-surfaces.json`. `world.json` stays the ODbL OSM bake, and deleting that one file restores the OSM ground.
- **Confirm with OPP before publishing a build that includes it.**

**Other sources.**
- **2025 aerial imagery service:** `exportTilesAllowed` is false. It is used only as a desktop reference and is never shipped.
- **Campus LiDAR 2022** (dataset 5045):
  - PA State Plane, US feet, LAS 1.2, 0.5 m nominal pulse spacing.
  - Marked "planning purposes only", with the same annual-notification clause.
  - **Not downloaded:** it needs your go-ahead (see open items).

**Comparison with OSM** (main-campus box):

| | PSU OPP | OSM bake |
|---|---|---|
| Buildings | 584 (737,290 m²) | 533 (719,935 m²) |
| Footprint IoU | 0.879 | |
| Roads (polygons) | 577k m² | centre lines × assumed widths |
| Parking | 256k m², 12,838 stripes (1,014 ADA) | sparse |
| Sidewalks by material | 371k m² | centre lines only |
| Beds / woods / turf | 314k / ~700k / 3.71M m² | sparse |

- OPP confirms that Oswald Tower is gone.
- 23 official buildings that OSM lacks were added (`psu:` ids). They include:
  - the Indoor Practice Structure (9,469 m²)
  - the East Classroom Building
  - the Jeffrey Field Soccer Complex
  - the Field Hockey Stadium
  - the outdoor pool facility
- Their heights come from building type, because OPP has no height field. LiDAR would replace these guesses.

## B. Scale audit

- **Projection:** UTM 18N, 1 unit = 1 m. Scale error at −77.86° is about +0.03%.
- **Footprints:** OSM and OPP outlines agree (IoU 0.88), so buildings are not shrunk or stretched.

**Road widths.** Curb-to-curb width measured on the OPP road polygons (median) against the widths the OSM bake assumed:

| OSM class | OPP median | Baked |
|---|---|---|
| primary | 15.3 m | 12 m |
| secondary | 11.9 m | 10 m |
| tertiary | 11.3 m | 9 m |
| service | 7.4 m | 5 m |
| residential | 4.4 m | 7 m |

The baked roads were mostly *narrower* than reality, so roads that feel too wide are not a width error. The open, empty feel came from missing ground layers: beds, parking, curbs, courts, real walk networks and, still to come, trees and furniture. With the OPP polygons, roads now draw at their surveyed width.

**Player and camera:**
- The student is 1.72 m tall.
- The bike is 1.84 m long and 1.06 m tall.
- The walking camera sits 5.7 m behind and 1.86 m above the player, with a 63° vertical FOV. Riding, it sits 7.4 m behind.
- 63° vertical is about 96° horizontal at 16:9, which makes open spaces look larger. This is left unchanged pending your call: 55° would read closer to eye level.

## B. Ground surfaces

Before (left, previous commit) and after (right), same position, view and lighting:

| View | What changed |
|---|---|
| [stadlot](./ground/stadlot.jpg) | East Park Ave at Beaver Stadium: surveyed road edge, planting bed, curb line |
| [courts_e](./ground/courts_e.jpg) | Tennis courts by East Halls (blue courts, green surround, lines), which were lawn before |
| [courts_s](./ground/courts_s.jpg) | Courts near McCoy and Sarni |
| [track](./ground/track.jpg) | Track and field markings |
| [brick](./ground/brick.jpg) | Pollock Road at the HUB: brick pavers, as in OPP and the OSM `surface=paving_stones` tag, instead of asphalt |
| [c1](./ground/c1.jpg), [c2](./ground/c2.jpg), [e1](./ground/e1.jpg), [e2](./ground/e2.jpg), [w1](./ground/w1.jpg) | Street views: surveyed road, walk and bed outlines |

**Precedence and z-fighting.**
- Each class has a lift band: land 2 cm, sport 3 cm, loose 4 cm, walks 5 cm, roads 6 cm, paint 7.5 cm.
- Each class also gets a 0.4 mm rank step inside its band.
- Curbs are raised 0.14 m above the road, with side faces.

**Terrain following.** Every polygon is clipped per terrain cell (`createConformedPolygonGeometry`), so each face lies on one terrain triangle and the terrain cannot rise through it.
- This replaced clipping an earcut triangulation, whose slivers fragmented: 5.87M → 2.60M triangles for the same polygons, with exact area.
- Tests cover area, upward faces and on-plane height.

**OSM ribbons.** 733 roads and 5,230 paths that OPP pavement covers are no longer drawn.

## Gameplay checks

The same scripted routes were walked and ridden (sprinting on the bike) on the previous commit and on this build:
- Beaver Stadium approach
- Pollock Road brick
- East Halls courts
- Pollock Road at Pond Lab (c1)

Results:
- End points and stop points are identical between the two builds. The stops are existing buildings and fences on the straight-line routes, not new colliders.
- The player sits 5–7 cm higher on paving, following the lift, and never below the ground.
- The largest per-step height change is 0.79 m on the bike (Pollock Road ramp), the same as before.
- The bike stays mounted.

## Performance

Median of 25 synchronous renders, 2048×1536, High preset, in the in-app browser:

| View | Before: ms / draw calls / triangles | After: ms / draw calls / triangles |
|---|---|---|
| stadium lot | 6.2 / 235 / 0.82M | 7.0 / 411 / 1.36M |
| Pollock Rd brick | 9.9 / 552 / 2.00M | 11.4 / 733 / 2.56M |
| c1 | 8.5 / 516 / 2.14M | 8.7 / 615 / 1.91M |
| e1 | 5.9 / 312 / 1.26M | 7.6 / 485 / 1.51M |
| geometry memory | 351 MB | 401 MB |
| world build | 5.6 s | 5.5–7.0 s |

- The first integration cost 750 MB of geometry, an 11 s build and 16 ms frames. That was reduced by:
  - the per-cell draper
  - distance ranges per class (lines 220 m, curbs 260 m, beds 450 m, walks 650 m, roads 1,500 m)
  - one mesh per shared material
- Draw calls are still up by 100–180. Frame times vary by about ±2 ms between runs.

## Open items

- **LiDAR (dataset 5045):** building heights and tree canopy. This needs a download (multi-GB LAS tiles), so I will ask before fetching.
- **Concrete joints:** GIS walks have no centre line, so sawn joints are off on them. The material and tone are unchanged.
- **Steps:** OPP steps polygons are drawn flat (concrete). Risers are not modelled yet.
- **Retaining walls:** the 1,016 OPP site walls are baked but not yet extruded or given colliders (checkpoint C).
