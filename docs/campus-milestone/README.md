# Campus recognizability milestone

All screenshots are taken at player height from the normal gameplay camera.
Each pair is before (left) and after (right), with the same position and
view. Raw 2560×1440 captures are not committed (`raw/` is ignored).

| Checkpoint | Commit | Evidence |
|---|---|---|
| 1. Millennium Science Complex | `d2aec0c` | [millennium/](./millennium/): approach, under the cantilever, courtyard, Pollock Rd, Bigler Rd, corner |
| 2. Westgate interior | `e717440` | [westgate/](./westgate/): 8 pairs and [walkthrough.mp4](./westgate/walkthrough.mp4), which starts outside the south entrance, crosses the hall, climbs the stair and walks the bridge west |
| 3. ECoRE | `15c998f` | [ecore/](./ecore/): campus approach, plaza, east face, quad side |
| 4. Façade pass | `1e4a545` | [facades/](./facades/): central (c1, c2), east (e1, e2) and west (w1, w2) routes. The ordinary street comparison is **c1** (Pollock Road at Pond Lab) |
| E. Beaver Stadium, spring 2025 | `69d0b2a` | [stadium/](./stadium/): far, West lot, north-west approach, from the field, overhead. Reference date and Millennium checks: [SPATIAL.md §E](./SPATIAL.md) |
| E. Millennium wing ends | `91654c6` | [millennium/](./millennium/) end-pollock, end-pollock-south, end-dock: fins pulled back to the OPP wall line |
| F. Architectural depth and atmosphere | `d94bbe5` | [architecture/](./architecture/): Calder Way deck (street, roof), HUB deck, Jeffrey Field (ground, overhead), flat roofs, Grange roof equipment, contact shading. Reference-based vs procedural buildings: [SPATIAL.md §F](./SPATIAL.md) |
| G. Integration and performance | `8eb069c` | [integration/](./integration/): wall openings at East Halls and Johnston Commons (overhead and at the path). Route runs, stuck-point review and performance table: [SPATIAL.md §G](./SPATIAL.md) |
| H. Leftovers from G | `65ea391` | [performance/](./performance/): tree batching before/after (Pattee, East Halls, Old Main, overhead). Draw calls, LiDAR cost, open items and fullscreen: [SPATIAL.md §H](./SPATIAL.md) |
| I. Westgate enclosure | `fa92d8f` | [westgate/](./westgate/) `before_westgate1–5.png` (reported views) and the `after*` shots at 1:00 PM preview: the passage is walled end to end, the invented lower hall, café and stair are gone, and no tree crowns reach into the passage |
| J. Tree placement | `e0ab0a6` | [trees/](./trees/): Westgate, ECoRE, Millennium and two ordinary blocks at player height, plus three views from above. Crowns are checked against the real building geometry at their own height, and trunks against buildings, roads and walks. 536 trimmed, 650 moved, 780 removed (counts and rules in [trees/README.md](./trees/README.md)) |
| K. Library steps and stonework | `1093695` | [collision/](./collision/): Pattee's front steps are climbable, and its cheek blocks, terrace walls and Paterno's entrance piers block movement. Collision is built from the landmarks' own triangles (rules and walks in [collision/README.md](./collision/README.md)) |
| L. CATA stop at Pattee | `e8d8784` | [cata/](./cata/): the 10 m gray block over the Curtin Road curb is now the low, open canopy. It has a flat roof with a green-gray fascia, a light underside, 10 red brick columns and brick paving underneath, on OPP's 28.35 × 3.0 m outline. The columns block movement; the curb and the space under the roof are walkable ([cata/README.md](./cata/README.md)) |
| M. CATA stop at Fisher Plaza | `5b758ea` | [cata/](./cata/) `*_fisher_*.jpg`: the twin stop across Curtin Road was also drawn as a block (four storeys of brick). It is now the same open canopy on OPP's 28.5 × 2.9 m outline, with the same walks checked |
| N. HUB portico | `dbba340` | [hub-porch/](./hub-porch/): the grass under the Pollock Road entrance vault is brick again, and the porch is open up to the doors. The portico's piers and steel columns block movement ([hub-porch/README.md](./hub-porch/README.md)) |
| O. Westgate ramp lamp | `5fd6923` | [westgate-lamp/](./westgate-lamp/): the path lamp that came up through the ramp is gone. Lamps, benches and bins now stay out from under ramps and bridges unless a deck clears them by 5 m ([westgate-lamp/README.md](./westgate-lamp/README.md)) |
| P. ECoRE corner trees | `4beae1f` | [ecore-trees/](./ecore-trees/): the line of five old LiDAR trees blocking the walk at ECoRE's east glass corner is gone. They are listed in `REMOVED_TREES` ([ecore-trees/README.md](./ecore-trees/README.md)) |
| Q. NPC students | `6046914` | [npcs/](./npcs/): students walk the campus routes (Old Main, the HUB, Pattee–Paterno, the Westgate ramp and deck) on the walks, using the player's model and animations with individual looks. Some walk in pairs, and a few wait by entrances and at the CATA stops. The crowd is busier on major paths and spawns out of view ([npcs/README.md](./npcs/README.md)) |
| R. Women in the crowd | `a6b6630` | [npcs/](./npcs/) `woman_*.jpg`, `pair_mixed.jpg`: about half the students are women, on `student-mh-f.glb`. That is the same outfit, rig and clips on a female MakeHuman body with a ponytail, built by `build_makehuman.py --female`. Walking speed follows height, and pairs share the slower pace, so feet stay planted ([npcs/README.md](./npcs/README.md)) |
| S. Pollock Road corridor | `4571c23` | [corridor/](./corridor/): Pollock Road's sidewalks, from Westgate past the HUB to the east end, are the busiest walk. A separate corridor budget (High 56, Medium 36, Low 18) keeps two-way traffic: through walkers, students joining and leaving at side paths, and pairs. Spawns are staggered and out of view. Students give way where their paths cross. Includes before/after shots, three clips, and counts and frame times ([corridor/README.md](./corridor/README.md)) |
| T. Solid students | `9569b8c` | Students are solid: the player walks or rides up to them and slides round, never through (`blockByCircles` in `src/game/movement.ts`), and students never step into the player. In-game: walking into a student stops at contact (0.63 m); 20 s walking against sidewalk traffic had no overlap (closest 1.03 m). Tests cover walking, sprinting, the bike and a busy crossing |
| U. Favicon and ambience | `f1c2fb1` | [ambience/](./ambience/): an original navy "PSU" pixel favicon (SVG, ICO 16/32/48, touch icon); `/favicon.ico` now returns 200. Soft synthesised birdsong and breeze (no recordings) that follows the sun: lively by day, tapering at dusk, silent at night. Starts on Play; **Settings → Sound** has volume and mute, which are remembered. One audio context, suspended when paused or at the title. Includes listening samples and spectrograms ([ambience/README.md](./ambience/README.md)) |
| V. Link preview image | `430b0af` | `public/og-image.jpg`: a 1200×630 render of Old Main and the mall at autumn golden hour, with the title-screen typography and the PSU tile, plus Open Graph and Twitter `summary_large_image` tags. `SITE_URL` at build time makes the URLs absolute ([tools/og/README.md](../../tools/og/README.md)) |
| W. Bryce Jordan Center exterior | `1575029` | [bjc/](./bjc/): the generic windowed drum is replaced by a hand-built arena. It has a broad, shallow silver roof inside a faceted metal rim that leans outward, rooftop housings from the OSM parts, and pale piers over blue-green glazing and dark ribbed panels. Below are stepped red-brick volumes and four entrances with rounded concrete canopies over recessed glass doors. The main entrance faces University Drive across a wide plaza with a sign tower. You can walk the plaza and under the canopies; the walls, glass and columns block you. Includes matched before/after views of both screenshots at 9:00 AM ([bjc/README.md](./bjc/README.md)) |
| X. Phones and faster loading | (pending) | [mobile/](./mobile/): touch play (floating left stick, right-side drag look, Jump/Run/Bike/View/Map/Pause buttons, map pinch and pan that never move the player), phone layouts in portrait and landscape inside safe areas, and a faster load (world build −24% with identical geometry, parallel data, lossless terrain re-encode, 8.80 → 7.39 MB). Hosted title time 10.4 s → 5.4 s. Phone checks are emulated ([mobile/README.md](./mobile/README.md)) |

## Gameplay checks (bounded browser runs)

- **Millennium:** both footways under the cantilever are open. The enclosed ground-floor walls, fins and pavilions block movement. The camera stays under the soffit.
- **Westgate (checkpoint I):**
  - Both directions walk from the ground at one end to the ground at the other. The route goes up the ramp, through the passage at deck level (8.93 m) and over the bridge, with no stuck events.
  - Pushing into either side at 14 points along the passage stops at the wall (|w| = 5.6 m) or at a brick pier, and never drops off the deck.
  - The old stair head at t 158 is now solid wall.
  - Both lanes of N. Atherton St under the bridge are clear at street level.
  - None of the 50 tree crowns near Westgate reaches the passage band or the ribbon.
  - Beside the west ramp (walk t −15.7 to −3.4) the north block's wall is drawn again: it had been dropped as if the passage wall replaced it, leaving a 12 m see-through gap under the ribbon ([before_west_ramp_gap.webp](./westgate/before_west_ramp_gap.webp), [after_west_ramp_north_wall.jpg](./westgate/after_west_ramp_north_wall.jpg)).
- **Trees (checkpoint J):** the Westgate, central and Pollock Road routes were walked with no stuck events caused by trees. The one stall, at (26, −203) on the central route, has no trunk within 5 m.
- **Library steps (checkpoint K):** Pattee's front steps climb from the walk to the top step and back down, down the middle and between the columns. Walks across the upper flight stop at both cheek blocks, the landing reaches the cheek blocks at either end, and walks into the terrace walls and Paterno's entrance piers stop at the stone.
- **ECoRE:** the walk from Westgate reaches the plaza. The façade and the entrance front block movement. The footway across the plaza is open.
- **Oswald Tower site:** you can walk across it between Burrowes and Pond Lab.
- **Checkpoint G routes:** central campus, Pollock Road, East Halls, Westgate (including the interior) and the athletic district to Beaver Stadium, on foot and by bike. Details in [SPATIAL.md §G](./SPATIAL.md).

## Where the details came from

### From references

**Millennium Science Complex** (PSU News, Thornton Tomasetti, Rafael Viñoly, the AE thesis, and Dwell and Architect photos):
- The L plan with two wings.
- The roughly 150 ft cantilever over the plaza.
- The square opening above the gravel garden.
- Stepped green roofs.
- Precast brick panels with dark brick bands and ribbon glass with shades.

**Westgate** (Wikipedia, Viñoly, and public interior photos):
- The passage crosses N. Atherton Street as a glazed bridge.
- One side of the bridge has raked glazing with a skylight slot; the other side is a vertical curtain wall.
- White panel ceiling with downlights and a light polished floor.
- (Removed in checkpoint I: the interior photos of a stair hall and café were placed at walk t 150–178 without a plan source. That lower hall, its stair, café and entrance front are gone, and the south block is whole there.)

**ECoRE** (Payette, Dezeen, Architectural Record, and the College of Engineering master plan):
- Identity and position: north of Earth and Engineering Sciences, with EDIB to the west of center and Leonhard to the south.
- Five storeys above grade.
- A glazed campus-facing head with dense copper-anodised fins and copper panels.
- Folded, sloping rooflines.
- The Vertical Commons atrium as the main entrance onto a plaza.
- Iron-spot brick wings with punched windows.

**Oswald Tower** was demolished in 2025 and its site became a lawn (StateCollege.com, 2025-05-20). It is removed from the world.

### Approximations

**Millennium:** storey and soffit heights, chamfer geometry, fin spacing and colours.

**Westgate interior:** the Penn State IST self-guided tour PDF could not be read (HTTP 403, and a third-party mirror was blocked), so these are photo-based estimates:
- Glazing module sizes.
- The pier rhythm along the passage.

The covered passage runs as far as the outline stands over any part of the walk (walk t −0.6 to 215, including the east lobe over the ramp head).
- Where the ground-floor outline steps back from one side (north at t 175–215, south at t 0–25), the passage is closed with the same glazing, and the floor above spans it. These walls are closed simply rather than inventing what lies behind them.
- Brick returns narrow each end to the ramp width.

Only the passage is interior. Classrooms, the Chaiken Center and upper floors are not modelled.

**ECoRE:**
- Floor heights (5.4 m ground, 4.25 m above).
- The roof crease placed through the atrium corner.
- Fin spacing (0.85 m), twist and depth.
- The head/wing split at x = −668.
- Paired window rhythm, canopy shape and plaza extent.

**Façade pass:**
- The new `midcentury_plain` and `buff_brick` archetypes.
- Per-building window proportion and bay rhythm (`facadeVariantFor`).
- The five brick tones (`ordinaryWallTone`).
- The grey slab-edge trim.

These give generic variety, not per-building matches. Only the Hintz Family Alumni Center (the stone former University House) received a specific material.

## Buildings reviewed on the routes

- **Central (c1, c2):** Oswald Tower (removed), Pond Laboratory, Chandlee, Whitmore, Davey, Osmond, Sparks, Thompson Hall, Pattee (landmark), Jordan, Hamilton, Watts.
- **East (e1, e2):** McElwain, Mifflin, Pollock Building, Simmons, Hartranft, Wolf, White Building, Frances Atherton, Chace, Beaver, Hibbs.
- **West (w1, w2):** Hintz Family Alumni Center (now stone), Hammond, Sackett, Hosler, Deike, Steidle, EE West, Willard (landmark).

## Remaining high-impact mismatches

1. **Pollock Halls** (Wolf, Ritner, Hiester, Shulze, Porter, Shunk, Beaver, Hartranft, Mifflin): still generic seven-storey banded brick. Phased renovations (2026–2030) add new façades and metal panels, but no façade drawings or photos were found.
2. **Hammond Building:** a long stone-fronted 1959 building on College Avenue with a pedestrian passage through its centre. Demolition is planned for 2028. It is still drawn as a concrete ribbon block with no passage.
3. **Sackett Building:** its 1957 south wing was demolished in 2025, with renovation and new wings due in fall 2027. The OSM outline still shows the old building.
4. **Davey Laboratory** (observatory dome), **Deike**, **Pond Lab** and **Whitmore:** generic archetypes. No public photo references were collected this pass.
5. **EDIB:** still generic brick next to the new ECoRE.
6. **Flat roofs:** now drawn with parapets and the OPP rooftop equipment (checkpoint F). Equipment heights are by size, not measured.
