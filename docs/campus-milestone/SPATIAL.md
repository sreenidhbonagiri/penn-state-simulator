# Campus spatial realism: checkpoints A–H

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
  - PA State Plane, US feet, LAS 1.4, about 18 points per m².
  - Marked "planning purposes only", with the same annual-notification clause.
  - Downloaded with your go-ahead and used for heights (see "LiDAR heights" below).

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

- **Concrete joints:** GIS walks have no centre line, so sawn joints are off on them. The material and tone are unchanged.
- **Steps:** OPP steps polygons are drawn flat (concrete). Risers are not modelled yet.

## C. Furniture, walls and woods (with colliders)

Before (checkpoint B) and after, same view: [hubwalls](./props/hubwalls.jpg), [phone](./props/phone.jpg), [walls2](./props/walls2.jpg), [woods](./props/woods.jpg), [woods2](./props/woods2.jpg), [brick](./props/brick.jpg).

| Feature | Placement | Collider |
|---|---|---|
| Site and retaining walls (987 of 1,016) | OPP wall outlines (walls under buildings skipped) | Outline polygon up to the wall top |
| Blue-light emergency phones (56) | OPP "Improvements" points, turned to the nearest path | 0.36 × 0.34 m box, 2.7 m |
| Bollards (12), bike racks (2) | OSM nodes and ways (`osm-props.json`, ODbL) | r 0.12 m post; 2.8 × 0.8 m rack |
| Lamps (1,346), benches (419), bins (225) | Procedural along paths, as before; no campus inventory exists | r 0.2 m post; 1.76 × 0.56 m bench; r 0.3 m bin |
| Trees: OSM (1,251) plus filler in OPP woods (about 3,950 new) | OSM nodes; OPP woods OSM lacks (371k m²) at 1 per 90 m², deterministic | Trunk r 0.2 × girth, up to the trunk top |

**Wall heights.** OPP walls have outlines only, so heights come from the ground around each vertex:
- top = max(high side + 0.15 m, ground + 0.45 m), capped at 2.6 m above the low side;
- bottom = low side − 0.1 m.

Retaining walls therefore show their full drop, and freestanding walls stand at seat height. This is an approximation until LiDAR is available.

**How props collide.** Props join the player's broad-phase index only. The follow camera and the ground and grass masks still test building solids. Each collider stops at its prop's top (`maxY`), so the Westgate deck and raised plazas pass over them.

**Collision tests** (`tests/propCollisions.test.ts`):
- At 11 m/s sprint, a bike never tunnels through a lamp post or a thin wall at frame rates from 4 to 120 fps. The movement is sub-stepped at half the body radius.
- A walker squeezed between a trunk and a bench walks back out.
- Collider orientation matches the drawn props.
- Wall faces wind outward.
- Woods filler is deterministic and keeps out of buildings.

**Scripted routes**, walking and on the bike, compared with checkpoint B:
- **Unchanged:** Westgate east-to-west on foot (all six waypoints, deck height 6.3 m), Millennium under the cantilever into the courtyard, and East Halls courts.
- **New stops**, both correct obstacles:
  - Pollock Road at the HUB: a 0.4 m OPP planter wall.
  - c1 by bike: a lamp post on the lawn the straight route crosses.
- **Data check:** only 4 walls lie mostly on paving (plaza planters). No walk is cut.

**Performance** (same method as above):

| View | B: ms / draw calls / triangles | C: ms / draw calls / triangles |
|---|---|---|
| stadium lot | 6.4 / 411 / 1.32M | 7.3 / 421 / 1.60M |
| Pollock Rd brick | 7.9 / 733 / 2.60M | 10.6 / 764 / 2.53M |
| c1 | 7.1 / 615 / 2.21M | 9.3 / 648 / 2.24M |
| e1 | 6.0 / 485 / 1.69M | 7.9 / 515 / 1.84M |

- Geometry memory stays at 403 MB.
- World build is 7.2 → 7.7 s.
- Colliders: 8,249 props on top of the buildings.

## LiDAR heights (buildings and trees)

Source: Penn State OPP 2022 campus LiDAR (PASDA dataset 5045, flown by Woolpert in April 2022). Method: [GEO_PIPELINE.md](../GEO_PIPELINE.md#campus-lidar-pasda-dataset-5045).
- The 16 tiles (7.1 GB) were downloaded one at a time, binned into 1 m grids and deleted. They cover 98.9 % of the terrain.
- The derived file `public/data/lidar-heights.json` (550 KB) sits beside `gis-surfaces.json` and has the same licence caveat.

**Alignment.**
- LiDAR ground sits 5 cm (median) above the USGS terrain.
- Building returns match the footprints (IoU 0.81) with no measurable shift.

**Buildings.**
- 563 outlines measured, 482 applied. The rest are hand-built landmarks and their parts, canopies, and stacked part compositions.
- 74 outlines have under 30 % return coverage, mostly greenhouses and buildings built since 2022 (ECoRE, the East Classroom Building, the Indoor Practice Structure). They keep their estimates.
- Type guesses were the largest errors. "University" buildings defaulted to 17.5 m, but sheds, barns and warehouses measure 3–8 m. The ten-storey East Halls towers (Tener, Pinchot, Sproul, Brumbaugh) measure about 30 m, against 33–34 m from storey counts. Holuba Hall measures 18.6 m, up from one storey.

**Trees.**
- 612 mapped OSM trees take their measured height and crown.
- 17,612 more crowns are real tree positions: street trees, lawn trees and woods. Inside the survey they replace the procedural woods filler (about 4,500 trees).
- Duplicate crowns were suppressed. Trunks under crowns that overhang pavement were moved to the nearest unpaved point (1,146 trees), or dropped where none was within 3 m (547).
- About 17,800 trees render in total, against 5,200 before.

Before (`?lidar=0`) and after, same view:
- **Measured buildings:** [tener](./lidar/tener.jpg), [holuba](./lidar/holuba.jpg), [procure](./lidar/procure.jpg), [wartik](./lidar/wartik.jpg).
- **Street, lawn and wood trees:** [brick](./lidar/brick.jpg), [c1](./lidar/c1.jpg), [e1](./lidar/e1.jpg), [wood](./lidar/wood.jpg).
- **Stadium, a protected landmark (unchanged):** [stadlot](./lidar/stadlot.jpg).

**Gameplay.** The scripted walk and bike routes match the baseline at the stadium, on Pollock Road and at the East Halls courts. The c1 straight-line route across the lawn now stops at a measured tree trunk, a real obstacle.
- No ground sinking, and the step height is unchanged.
- Crowns start at least 3 m up, so the student and the follow camera stay clear under trees.

**Performance** (back to back in the in-app browser, `?lidar=0` against LiDAR):

| View | Estimates: ms / draw calls / triangles | LiDAR: ms / draw calls / triangles |
|---|---|---|
| stadium lot | 8.7 / 346 / 1.15M | 11.0 / 456 / 1.35M |
| Pollock Rd brick | 11.1 / 632 / 2.04M | 14.0 / 743 / 2.58M |
| c1 | 10.4 / 539 / 1.82M | 14.3 / 636 / 2.31M |
| e1 | 8.9 / 439 / 1.39M | 13.4 / 566 / 1.98M |

- Geometry: 406 → 419 MB. World build is unchanged (about 9 s).
- Prop colliders: 8,249 → 20,834.
- About 3,000 more trees fall inside the vegetation range, which accounts for the extra draw calls.
- The 80-triangle far crowns roughly halved the first cost (+50 % frame time without them).
- **Left for checkpoint G:** merging tree buckets per chunk, to cut about 100 draw calls.

**Not covered.**
- **Survey date:** the LiDAR predates April 2022. Buildings built since then keep their estimates. Trees removed since then may still stand, except where a building now stands.
- **Species:** no leaf-on or species data. Crown shapes and colours are assigned per tree, as before.

## D. Outdoor recreation and stadium parking

Everything comes from OPP layers already cached for `gis-surfaces.json`. Rules are in `tools/geo/facilities.py`, rendering in `src/world/campus/RecreationFacilities.ts`.

**Placement check.** Every item was overlaid on the 2025 PASDA campus imagery (`PSU_Campus_Imagery2025`). The imagery was used on the desktop only and is not shipped or fetched by the app. Where the rules placed something the imagery shows absent, it was removed (`NOT_PRESENT` and `ROOFTOP_STALLS` in `facilities.py`).

| Item | Count | Source | Check against the imagery |
|---|---|---|---|
| Tennis nets | 33 | Middle of each OPP tennis court (24 × 11 m) | On the real courts in all four complexes (East Halls, Pollock, beside the Field Hockey Stadium, beside the pool) |
| Basketball hoops | 4 | 1.2 m in from each baseline of the 2 OPP courts | At the ends of both paved courts |
| Soccer goals | 8 | Open side of each OPP goal area (18.3 × 5.5 m), or penalty area where the goal area is missing | Jeffrey Field (both ends), both full-size practice fields to its north, and the west-campus intramural turf. 2 removed: they sat on a field east of Jeffrey Field that OPP still maps, now a construction site |
| Field hockey goals | 2 | Back lines of the OPP field (91.6 m apart) | On the turf field's end lines |
| Lacrosse goals | 2 | 13.7 m in from each end line | On the painted creases at Panzer Stadium |
| Football uprights | 3 | End lines of the Lasch practice fields | Posts and shadows seen at the north-west ends of the grass fields and the turf field's south-west end. 3 removed: the south-east ends of the grass fields and the turf field's north-east end show none |
| Sand volleyball net | 1 | The one court-sized OPP sand polygon (about 22 × 14 m) | Sand court on a residence-hall quad. The round sand patch beside the basketball courts gets no net |
| Grandstands | 2 | OPP bleacher lines at Jeffrey Field | North and south stands. A third shape from lines at midfield was dropped (stands may not sit on a pitch) |
| Fences | 24 runs, 1,573 m | Outline of each OPP tennis surface group, 3 m. Pool deck, 2.4 m | Match the visible fence lines. Gates sit where OPP walks meet the fence |
| Outdoor pool | 1 | The OPP "Outdoor Swimming Pool Facility" outline is the basin (the deck polygon has exactly that hole) | 50 × 23 m basin with a lane grid both ways at 2.5 m, as the imagery shows. It is no longer drawn as a 4 m box |
| Rebuilt lots | 74, 116,000 m² | Painted stall stripes on no OPP paved polygon (see below) | All on real pavement with parked cars. One cluster was on a parking-deck roof and is excluded |

**Regulation sizes** (no surveyed dimensions exist for the equipment): ITF tennis net 1.07 m at the posts and 0.914 m at the centre; FIFA goal 7.32 × 2.44 m; FIH goal 3.66 × 2.14 m; lacrosse goal 1.83 m; NCAA uprights 5.64 m apart, crossbar 3.05 m; rim 3.05 m; volleyball net top 2.43 m.

**Stadium parking.** OPP's parking layer misses about 5,000 painted stalls, most of them in the paved lots south-east of Beaver Stadium. Those lots drew as grass with stripes on top.
- Stripes 1.5–13 m long that lie on no paved polygon are buffered to cover their stalls, closed across aisles up to about 11 m, and cut back from every existing surface and building.
- Clusters with at least 6 stalls become `parking` polygons tagged `"s": "stripes"`.
- The real grass lots north and east of the stadium have no painted stalls, so they stay grass.
- No light-pole inventory exists, so no lot lights were placed.

**Gameplay.**
- Nets, goals (the net box behind the goal line), hoop poles, upright posts, fences, stands and the pool basin are colliders. Walk tests stop 0.4 m short of a tennis net, at the goal line, at the pool fence and at the pool edge.
- The scripted routes match the `?facilities=0` baseline at the stadium, on Pollock Road and at c1.
- The East Halls "courts" route is a straight line through the tennis complex. It now stops at the complex fence, a real obstacle, instead of crossing the courts.

**Performance** (back to back in the in-app browser, `?facilities=0` against facilities):

| View | Without: ms / draw calls / triangles | With: ms / draw calls / triangles |
|---|---|---|
| stadium lot | 6.9 / 456 / 1.51M | 7.3 / 464 / 1.56M |
| Pollock Rd brick | 10.6 / 742 / 2.62M | 10.0 / 746 / 2.67M |
| East Halls tennis | 9.2 / 506 / 1.70M | 8.1 / 530 / 1.73M |
| Jeffrey Field | 8.4 / 522 / 1.66M | 10.2 / 539 / 1.72M |
| pool | 9.9 / 627 / 2.09M | 8.9 / 667 / 2.17M |

- Geometry: 419 → 431 MB. World build is about 0.4 s longer.

Before (`?facilities=0`) and after: [lots](./recreation/lots.jpg), [jeffrey](./recreation/jeffrey.jpg), [north fields](./recreation/north.jpg), [tennis](./recreation/tennis.jpg), [pool](./recreation/pool.jpg), [lasch](./recreation/lasch.jpg), [hoops](./recreation/hoops.jpg).

**Not covered.**
- At Jeffrey Field's west end the OPP goal-area lines sit about 5 m inside the painted ones, so that goal is about 5 m in from the visible goal line.
- A parking deck south of the Elliott Building (downtown) is missing from both building layers. Its roof stalls are not drawn.
- The Jeffrey Field Soccer Complex building (OPP only, under construction in the 2025 imagery) keeps a type-based height and renders taller than it looks. This is left for checkpoint F.
- The tennis complexes have only the gates where OPP walks meet their fences.


## E. Beaver Stadium (spring 2025) and the Millennium Science Complex

**Campus reference date: spring 2025.** This is leaf-off, after the press box was felled on 4 January 2025. It matches the PASDA 2025 campus imagery and the OPP 2025/26 GIS layers behind checkpoints A–D. The PASDA layer metadata carries no acquisition date (it still says "PSU Campus Imagery 2022"), so the date comes from what the imagery shows: the West press box is gone, the new tower's steel is up, and two cranes are on site.

Renovation sources:
- Penn State Athletics, "Beaver Stadium press box felling set for Jan. 4" (2024-12-31).
- Penn State Athletics, "Athletics unveils details on Beaver Stadium revitalization" (2025-02-13): the upper West stands come down in 2025, the lower bowl is replaced in 2026, and the work completes in 2027.

Nothing of the unbuilt 2027 design is modelled.

**Footprint check.** The OPP 2025/26 stadium outline and OSM r1637058 agree within 1 m: u −142…151 and v −126…116 in the field frame, where u runs toward the South end zone and v toward the West side. Collision stays on that outline.

**Stadium changes** (`BeaverStadium.ts`):
- Removed: the West sweep stand, the press box with its two light towers, and the West concourse slabs and stair towers.
- The West lower bowl stays, with its open steel frame and raker beams exposed.
- North, East and South are unchanged.

**Construction site.** Positions are field-frame (u, v), read off the imagery:
- **Site fence:** a 2.2 m screened fence from (−98.8, 84) round to (96.4, 83), open to the bowl. It is 6 runs of colliders.
- **Graded dirt and gravel:** laid 0.3 m above the old lot and drives, and over the strip up to the bowl.
- **Clearing:** `clearConstructionSites` drops everything the site replaced (`campusCorrections.ts`): trees, LiDAR crowns, props, painted lines, site walls and ground polygons centred inside the fence. The Police Command Post (OSM w435142183) stays.
- **Tower steel:** 9 m bays and 5.5 m levels over u −72…29, v 81…125. It has 3–4 levels, one fewer on the back row, with steel deck on about half the lower bays and white seating rakers.
- **Cranes:** two red lattice-boom crawler cranes. Crane 1 has its base at (−43.8, 128.3) and its boom over (−88.8, 116.5). Crane 2 has its base at (−9.7, 148.9) and its boom over (−6.6, 116.6). Both booms tip at 49 m, with pendants and a hook line.
- **Laydown yards:** three yards of stacked beams on dunnage.

Approximations:
- Level count and heights come from shadows and photos, not drawings.
- The crane tip height is estimated.
- The exact bay layout of the new tower is not public.

Before and after, same camera: [far (West, 70 m up)](./stadium/far.jpg), [West lot at the fence](./stadium/lot.jpg), [north-west approach](./stadium/nw.jpg), [from the field looking West](./stadium/bowl.jpg), [overhead](./stadium/site-top.jpg).

**Millennium Science Complex.** The projecting section was the brick fin frames at the two wing ends, not the corner cantilever:
- The OSM outline (r5760727) runs 7.9 m past the Penn State OPP 2025/26 footprint (building 0038001) at Pollock Rd (a 143.5 vs 135.6) and 6.3 m past it at the Bigler Rd loading dock (b 175.5 vs 169.2). The plan coordinates (a, b) run along the two outer walls from the outer corner.
- The fins were built across that extra strip, from the ground up to the second floor line. At Pollock Rd they covered the whole OPP brick sidewalk (a 135.2–141.8) and reached 1.7 m into the road. At the other end they stood in the dock drive (b 170.6–177.8).
- The fins are now 1.8 m brick piers straddling the OPP end walls (0.8 m in, 1.0 m out), still tied by a beam at the last floor line. The sidewalk and the drive beyond are open.
- `MS_WING_END` in `MillenniumScience.ts` holds the OPP end lines.

The rest of the model checked out and is unchanged:

| Check | Result |
|---|---|
| Plan vs 2025 imagery | The model's plan rings (wing outlines, enclosed ground floors, upper levels, the inner chamfer and the opening) were drawn over the imagery. Wing edges and the square opening fall within about 3 m. The dark bands inside the V are the wings' shadows. |
| Orientation | The apex is the outer west corner. The wings run south-east and north-east from it. The cantilever and its garden opening sit at that corner, as in the imagery. |
| Cantilever length | 51 m of open ground under each wing in the model. Rafael Viñoly Architects gives "47-meter (154-foot) cantilevers". The OSM ground-floor parts set the enclosure line, so the difference is within that data. |
| Datum and slope | The plaza under the cantilever is flat to −0.24…+0.63 m about the datum. The soffit is at least 4.2 m above the ground everywhere. |
| Infrastructure | Only footways run under the cantilever. |

Validation:
- Before and after: [Pollock Rd looking along the wing end](./millennium/end-pollock.jpg), [Pollock Rd from the north](./millennium/end-pollock-south.jpg), [Bigler Rd dock drive](./millennium/end-dock.jpg). The other [millennium/](./millennium/) views still hold.
- Walking and cycling along the Pollock sidewalk past the wing end now go straight through.
- The dock drive reaches the end wall.
- A walk from outside the west corner, under the cantilever, past the garden and into the courtyard finishes.

**Gameplay.**
- Walking and cycling from the West lot toward the steel both stop at the fence (v 175.7 and 175.9; the fence is at 175.9).
- A walk along the outside of the fence finishes.
- The stadium, East Halls courts and Pollock routes end where they did in checkpoint D: the stadium outline, the tennis fence and the planter wall.

**Performance.**
- The site merges into the stadium's existing vertex-coloured meshes, so draw calls do not change.
- Far West view: 2.1 ms, 206 calls, 1.08M triangles. West lot: 1.3 ms, 152 calls, 0.89M triangles. Both are in-app browser figures.
- World build: 5.4 s.

## F. Architectural depth and atmosphere

### What the shared generator already did, and what this checkpoint adds

The façade shader (`facadeDetail.ts`) already drew, on every ordinary building: recessed windows with lit reveals and jamb shadows, frames, meeting rails and divided lights, stone lintels and projecting sills (with their shadow), floor-slab bands, a plinth with a cap, a frieze, five brick tones, sky reflections on glass, and a darkened wall base. Entrances (door recesses, canopies, steps) come from `Entrances.ts` where footways reach a wall. Per-building variation comes from 11 archetypes plus window proportion and bay rhythm (`facadeVariantFor`).

Added:

| Feature | How | Where |
|---|---|---|
| **Flat-roof parapets** | The roof membrane sits 0.9 m below the wall top (0.6 m on utility buildings, 1.1 m on parking decks) inside a 0.28 m rim with an inner face and cap. Where the height is a LiDAR roof, the parapet rises above it. Outlines that would fold when inset, and courtyard outlines, keep a flush lid. `?parapets=0` turns this off. | `architecture/Parapet.ts` |
| **Rooftop equipment from OPP roof-detail lines** | `tools/geo/roof_details.py` closes PSU OPP layer 13 linework into faces. It keeps those inside one building and at least 0.6 m from its edge, sizes heights by area (0.9 / 1.6 / 2.8 / 4.0 m), and stacks items standing on others. It drops roof sections: faces over 35 % of the roof (15 % for faces over 30 m²), faces holding three or more smaller faces, and non-rectangular faces over 8 m² (hip planes). The bake keeps 2,012 items on 214 buildings, drawn on ordinary flat roofs only. `?roofgear=0` turns this off. | `public/data/roof-details.json`, `architecture/RoofEquipment.ts` |
| **Parking-deck archetype** | Open precast bays between spandrels: slab soffit, dark deck, car roofs over the spandrel, no glass and no reflection, lit soffits at night. The roof is a sealed-concrete deck with the OPP stall paint on it. Used for the HUB, East, Eisenhower, Nittany and West decks, and the Calder Way deck. These were previously the windowed `utility` box. | `PennStateFacades.ts` (`parking_deck`, `FLAG_OPEN`) |
| **Ground contact shading** | A 2 m band round every ground-standing building, darkest (30 %) at the wall, draped on the terrain over lawn and paving. It is the sky occlusion the sun's shadow map does not give on the shaded side. Range 350 m. `?contact=0` turns this off. | `campus/ContactShade.ts` |

Evaluated and left as they are:
- **Tree shading:** crowns already use clustered blobs with crown-outward normals.
- **Haze:** exponential-squared fog, about 18 % at 1 km.
- **Grass:** already varies in patches.
- **Lighting:** neutral tone mapping and the day/night system, untouched.
- **Bloom or post effects:** none added.
- **Camera FOV:** 63° vertical, chosen over 55° at checkpoint G (the value already in use; `tests/cameraFov.test.ts` holds it).

### Building corrections (spring 2025 reference date)

| Building | Before | Now | Source |
|---|---|---|---|
| Jeffrey Field Soccer Complex (OPP `psu:0806010`) | 17.5 m type default | 2 storeys, 9.0 m, concrete-and-glass archetype | OPP project page: two-storey soccer operations centre, ~24,000 sq ft |
| Indoor Practice Structure (OPP `psu:0806011`) | 22 m brick block | Removed, so its turf field shows | OPP: seasonal air dome, first up November 2025, taken down each spring |
| Calder Way parking deck (south-west of the Elliott Building) | Missing from OSM and OPP buildings. Its roof stalls were painted on the lawn | 41 × 23.5 m deck, four levels, roof slab 9.5 m, parapet 10.6 m, stalls on the roof | Outline from the OPP stall stripes, checked against the 2025 imagery to about 1 m. Height from relief displacement against the Elliott Building (19.0 m LiDAR). **The height is an estimate.** |

The Fraser Street Garage (OSM w66159141) lies downtown, outside the campus mask, with no modelled streets round it, so it stays out.

### Reference-based geometry vs procedural approximation

**Hand-built from references (dated photos, drawings, imagery):** Old Main, Schwab Auditorium, Willard Building, HUB-Robeson Center, Berkey Creamery, Beaver Stadium (spring 2025), Westgate Building, Pattee and Paterno Libraries, Eisenhower Auditorium, Millennium Science Complex, ECoRE.

**Measured but generic in style (every other building):**
- **Footprint:** OSM or Penn State OPP outline.
- **Height:** LiDAR (campus survey), mapped levels, or a reference correction (table above).
- **Roof equipment:** OPP footprints, with heights by size (flat roofs).
- **Façade:** a procedural archetype chosen from name, type and material tags, with per-building window rhythm and brick tone.
- **Details:** windows, sills, lintels, bands, plinths and parapets are drawn by rule, not taken from drawings of that building.

The façade pass's list of high-impact mismatches still applies (Pollock Halls, Hammond, Sackett, Davey, Deike, Pond, Whitmore, EDIB).

### Evidence

All pairs below are before (left) and after (right), with the same camera, view and lighting:
- [Calder Way deck from the street](./architecture/calder-deck.jpg)
- [Calder Way deck roof](./architecture/calder-deck-roof.jpg)
- [HUB deck](./architecture/hub-deck.jpg)
- [Jeffrey Field at ground level](./architecture/jeffrey.jpg) and [from overhead](./architecture/jeffrey-overhead.jpg)
- [Flat roofs](./architecture/flat-roofs.jpg)
- [Grange roof equipment](./architecture/grange-roof.jpg)
- [Contact shading at Grange](./architecture/contact-grange.jpg) and [at the deck](./architecture/contact-deck.jpg)

The roof and contact pairs compare the same build with the `?parapets=0&roofgear=0&contact=0` flags on and off.

**Gameplay.**
- Walking and sprinting into the Calder Way deck both stop at its wall: n = 23.85 m, which is the 23.5 m wall plus the body radius.
- The street past its corner stays open.
- No other collision changed. Equipment and parapets are on roofs, above collision.

**Performance.** In-app browser at 1236×1412, two runs per view, measured after the same settle time. Each cell is ms / draw calls / triangles, features off → on:

| View | Off | On |
|---|---|---|
| Old Main lawn | 4.6–6.1 / 825 / 2.79M | 4.5–5.0 / 869 / 2.90M |
| HUB | 3.8–4.0 / 681 / 2.58M | 3.9 / 722 / 2.68M |
| East Halls | 3.9–4.6 / 692 / 2.28M | 4.3–4.5 / 739 / 2.38M |
| Stadium | 2.5–3.3 / 325 / 1.23M | 2.7 / 333 / 1.24M |

- Parapets alone add 1–2 draw calls and about 19k triangles. Their inner faces share the trim material.
- The contact band adds one draw call per visible 256 m chunk and no shadow pass.
- Frame time stays within run-to-run noise. JS heap is 680–760 MB in both cases.

## G. Integration and performance validation

### Routes walked and ridden

Routes are shortest paths over the OSM road and path network. Crossings are noded with shapely. Plaza and area outlines are kept but cost three times as much, so a route uses them only where nothing else connects. Each route was driven through the real `Player` and camera (`__pennStateDebug.simulate`) in 0.25 s steps on foot and 0.1 s steps by bike. The bike steers with its own input toward each waypoint. A stop of under 1 m in 3 s counts as stuck: it is logged and the run skips to the next waypoint.

| Route | Length | Walk | Bike |
|---|---|---|---|
| Central: Old Main → Pattee → HUB → Old Main | 1.3 km | 1 stop (see below), plus the route's end on Old Main's terrace | the same, plus corner scrapes |
| Pollock Road, west → east | 1.1 km | clear | clear, 7.9 m/s |
| HUB → East Halls (Johnston Commons, Brumbaugh) | 1.2 km | clear (2 stops before the fix) | clear, 7.7 m/s |
| Old Main → Westgate south front | 0.75 km | clear | 2 corner scrapes (lamp post, Old Main terrace) |
| East Halls → Pegula → BJC → Beaver Stadium | 1.6 km | stops only at the 2025 construction fence | the same, plus 1 corner scrape |

Walking speed is 1.6 m/s throughout. Foot gap to the ground is 0 everywhere, and the largest step between samples is 0.38 m (kerbs and steps).

**Westgate interior** (frame of `Westgate.ts`, following the self-guided tour): outside the south front → hall floor (5.67 m) → Grand Staircase → walkway deck (8.93 m) → west along the passage and over the Atherton Street bridge to the far end. No stuck events.

**Old Main** front steps climb from the lawn to the 2.95 m terrace, and the portico wall stops the player.

### Problem found and fixed: OPP walls drawn across paths

The OPP walls layer draws each wall as a closed outline. Where a footway, steps or a drive passes through a wall, the outline often runs straight across the opening. Every wall is a collider, so those paths dead-ended at a wall. Two of the East Halls stops were this case: footways w261011462 and w430205710.

`tools/geo/wall_passages.py` (`./tools/geo.sh wall-passages`, and also called from `gis-merge`) cuts an opening where a linear way crosses a wall:
- The opening is the way's width plus 0.5 m each side, at least 2 m, with flat ends 1 m past both wall faces.
- Only stretches up to 3 m inside a wall count as crossings. A way drawn along or on top of a wall leaves it alone.
- Area outlines (closed rings, `area=yes`) are ignored.
- It repeats until nothing more is cut, so a second run changes nothing.

43 of the 1,016 walls were opened, giving 1,041 pieces.

- Pairs (before left, after right, same camera and lighting): [East Halls from above](./integration/wall1_top.jpg) and [at the path](./integration/wall1_walk.jpg); [Johnston Commons from above](./integration/wall2_top.jpg) and [at the path](./integration/wall2_walk.jpg). The before shots were taken at 1112×1270 and the after shots at 1236×1412 (the pane was resized). Aspect and camera are the same, and both are scaled to one size in the pair.
- A walker following the East Halls route through both openings was stopped before the fix and passes after it.

### Remaining stops, checked

| Where | Cause | Verdict |
|---|---|---|
| Old Coaly Way at Osmond Lab (25.7, −203) | The OSM lane centreline runs along the seam where OSM's Davey and Osmond outlines touch, for about 10 m. OPP's building layer puts the spot inside Davey Lab. (Corrected in §H: the "road" class found there is the map-wide base fill, not evidence of pavement.) | Left blocked, as OPP has it. Nothing shows a passage at ground level. |
| Beaver Stadium west footway (589, −1562) | The spring 2025 construction-site fence (`r1637058:site4`) | Correct at the reference date |
| HUB Plaza and Pattee terrace edges | The route followed a plaza area outline into a planter wall | Route artifact; the plaza is open |
| Old Main terrace sides | The route left the 4 m terrace part over its side wall | Route artifact; the steps work |
| Bike scrapes at lamp posts and wall ends | The waypoint steering cuts corners with the 0.5 m bike radius | A rider steering by hand avoids them |

21 of the 2,038 lamp, bench, bin and phone colliders stand within 0.5 m of a footway centreline: 14 lamps, 5 phones, 1 bench and 1 bin. Their positions are OPP survey points. The OSM centrelines and default 2.5 m widths are the rougher data, so the props were not moved.

### Performance

Measured on the target hardware (Apple M3, 16 GB) in the in-app browser, at 1236×1412 canvas, device pixel ratio 2, quality "auto", final build:
- **GPU ms** is 40 forced renders after a 2.5 s settle, timed with `gl.finish()`.
- **Live** is 3 s of real `requestAnimationFrame` frames, standing still. The display runs at 120 Hz, so 8.3 ms is the cap.

| View | GPU ms | Draw calls | Triangles | Live FPS | Live p95 / p99 ms |
|---|---|---|---|---|---|
| Old Main lawn | 4.4 | 886 | 2.96M | 92 | 16.7 / 24.6 |
| HUB | 3.7 | 741 | 2.71M | 99 | 16.8 / 17.3 |
| Pollock Road | 3.9 | 728 | 2.62M | 91 | 16.7 / 57.9 |
| East Halls | 4.5 | 634 | 2.10M | 103 | 16.6 / 16.7 |
| Westgate | 2.8 | 505 | 1.48M | 115 | 9.2 / 9.4 |
| Athletic district (BJC) | 2.9 | 464 | 1.62M | 116 | 9.0 / 9.3 |
| Beaver Stadium | 2.6 | 374 | 1.27M | 116 | 9.3 / 9.4 |

Real gameplay loop with movement keys held:
- Walking 16 m on Pollock Road: 101 FPS, worst frame 17.4 ms.
- Riding 135 m on Pollock Road: 95 FPS, worst frame 24.5 ms.
- Riding 284 m from East Halls toward Pegula: 120 FPS, worst frame 17.6 ms.

The first frame after a teleport takes 110–190 ms (detail ranges re-applied); walking and riding do not produce that spike.

Memory and build:
- JS heap: 697–711 MB, steady over the rides.
- Geometry: 400 MB, counted as unique vertex, index and instance buffers.
- World build: 5.9 s.
- GPU memory: 1,440–1,700 geometries and 40 textures.

What keeps it in budget, already in place:
- Per-256 m-chunk merging by material for buildings, façades, surfaces and props.
- Instanced trees, trunks, far canopies and street furniture.
- Distance ranges by role: architecture detail 160–420 m by preset, vegetation, and per-class surface ranges.
- A spatial-index collision grid with 1,062 building footprints and 20,973 prop colliders.

Change in this checkpoint: the Berkey Creamery entrance detail was always drawn. From Old Main, 800 m away, it took 14 draw calls for about 1k triangles. It now uses the reduced architecture range like façade detail.

Compared with checkpoint F, draw calls at Old Main went from 869 to 886. Most of that is load-to-load variation, plus about one call per wall chunk for the cut walls. Frame times are within noise.

**Not measured:** fullscreen. These numbers are at the pane's size (1.75 MP); fullscreen at 2× is about 2.3× the pixels. The `auto` quality preset scales resolution and detail when frame time rises.

## H. Leftovers from G: tree batching, LiDAR frame cost, open items, fullscreen

### Trees: one batch per chunk

Before, every 256 m chunk had one InstancedMesh per canopy kind (round, broad, cone, vase, column) for trunks, crowns and far crowns: 2,097 tree meshes. Each chunk now has three `THREE.BatchedMesh` objects, one each for trunks, crowns and far crowns. Each holds every kind in the chunk and is drawn with one multi-draw: 429 meshes for the same 17,758 trees.
- BatchedMesh also culls each tree against the view and the shadow camera, where an InstancedMesh culls only the chunk as a whole.
- The crown shader reads `batchingMatrix` under batching.
- Matrices, per-tree tints, colliders and near/far switching are unchanged.
- `?treebatch=0` restores the instanced path.

Same session, same canvas (1236×1412, DPR 2, auto quality), instanced → batched:

| View | Draw calls | Triangles | Render ms (median of 5 × 20, GPU-synced) |
|---|---|---|---|
| Old Main lawn | 886 → 744 | 2.96M → 2.55M | 4.38 → 4.30 |
| HUB | 741 → 589 | 2.71M → 2.30M | |
| Pollock Road | 728 → 586 | 2.62M → 2.30M | 5.15 → 3.54 |
| East Halls | 634 → 500 | 2.10M → 1.81M | 6.94 → 3.19 |
| Westgate | 505 → 371 | 1.48M → 1.21M | |
| Athletic district | 464 → 332 | 1.62M → 1.42M | |
| Beaver Stadium | 374 → 264 | 1.27M → 1.13M | |

- Riding Pollock Road in the real game loop (20–30 s): `renderer.render` averaged 4.40–4.89 ms instanced and 4.41 ms batched. Live FPS was 98–107 instanced and 90–97 batched. At 120 Hz a frame either makes 8.3 ms or drops to 16.7 ms, so live FPS from short rides varies by ±5 between runs. The render time says the two paths are even on this route.
- The per-tree culling costs about 0.4 ms of CPU per frame: 0.1 ms for the main view and 0.3 ms for shadows. That is included in the numbers above.
- GPU memory: about 400 more small textures (each batch keeps its matrices, indices and tints in data textures).
- Images are the same. Matched captures differ only where grass sways and clouds drift (0–5 % of pixels changed, under 0.25 % by more than a faint amount): [Pattee](./performance/trees-pattee.jpg), [East Halls](./performance/trees-easthalls.jpg), [Old Main](./performance/trees-oldmain.jpg), [overhead](./performance/trees-top.jpg).

### LiDAR frame cost

Checkpoint C measured LiDAR heights and trees as 2–4.5 ms slower and set winning that back aside for later. With batching, LiDAR off → on, same script and canvas:

| View | Render ms | Draw calls |
|---|---|---|
| Old Main lawn | 3.38 → 3.75 | 712 → 725 |
| Pollock Road | 2.96 → 3.56 | 539 → 561 |
| East Halls | 3.18 → 2.89 | 463 → 478 |

LiDAR (17,758 trees instead of 5,202, plus measured heights) now costs at most about 0.6 ms, within run-to-run noise, and 13–22 draw calls.

### Open items from G

- **Old Coaly Way at Osmond Lab.** Rechecked. OSM's Osmond outline overlaps the lane by a 32.7 m² wedge. OPP's own Osmond outline (96 % overlap with OSM's otherwise) stops short of it, but OPP's Davey outline covers the spot. The lane's OSM centreline runs on the seam where OSM's Davey and Osmond touch for about 10 m. Trimming Osmond would leave a 1.9–2.4 m alley, not the 5 m lane. G's note that OPP marks the spot as road was wrong: that polygon is the 2.2 km² base fill under the whole map. With OPP putting a building there and nothing showing a passage at ground level, the lane stays blocked.
- **Props near footway centrelines.** Of the props flagged in G that are not on roads:
  - 7 stand on lawn by OPP's walk polygons, beside the pavement; only the OSM centreline is off.
  - 2 stand at an OPP walk edge (0.1–0.4 m).
  - 2 stand 2–4 m inside a concrete plaza, as plaza lamps and blue-light phones do.
  
  Campus-wide, 222 of 2,038 props stand more than 1.2 m inside an OPP paved polygon, which is typical of plaza lighting. None were moved.

### Fullscreen

The pane was emulated at a 14-inch MacBook Pro screen (1512×982 CSS px, DPR 2). The "high" preset caps the scene at 3.7 million pixels, so fullscreen renders 2386×1550 (pixel ratio 1.58). A 16-inch screen hits the same cap.

| Preset | Static render ms (Old Main / Pollock / East Halls) | Draw calls | Pollock ride |
|---|---|---|---|
| auto | 5.2 / 5.0 / 5.1 | 909 / 699 / 563 | 79 FPS, render 5.0 ms (p95 8.1), worst frame 25 ms |
| high | 4.6 / 4.0 / 3.6 | 935 / 725 / 589 | 78 FPS, render 4.8 ms (p95 6.9), worst frame 33 ms |

The wider screen shows more, hence about 180 more draw calls than in the pane. Frames stay under 17.6 ms at p99 on the target M3 / 16 GB.
