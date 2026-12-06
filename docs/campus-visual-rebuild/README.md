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

## Stylized pass (`stylized/`)

Direction: a soft, stylized look in the spirit of cmu-simulator.vercel.app
(saturated lawns, blade grass, full rounded trees, lamps and benches, a cloudy
sky and distant hills). Nothing was copied from that site: its character is
built in its own code with no published licence, so the student here is an
original design built from primitives.

- **Student** (`src/game/character/StylizedStudent.ts`), now the default avatar:
  chunky build with a big round head, a navy Penn State hoodie (folded hood,
  drawstrings, kangaroo pocket, "PENN STATE" chest print), backpack, dark jeans
  and white sneakers. `?avatar=student` loads the rigged CC0 student, and
  `?avatar=classic` the old procedural rig.
- **Planted feet** (`CharacterAnimator`, rigs with `gait` metadata): foot
  targets come from distance travelled. A stance foot moves back exactly as far
  as the body moves forward, and legs are solved with two-bone IK. Measured
  stance slip is 0 for both walk and sprint (`tests/stylizedStudent.test.ts`).
  Sprint has a flight phase. Landing crouches through the IK, so the soles no
  longer dip below the ground.
- **Blade grass** (`GrassField.ts`): wind-swayed tufts within about 26 m of
  the view. They come from a 4 m-cell ring buffer and skip pavement and
  buildings. They fade out at the edge, so nothing pops in. The lawn colour
  is fresher (`0x5f9a3c`).
- **Trees**: shorter trunks with fuller crowns. About one broadleaf in five is
  turning orange, gold or red (early autumn).
- **Street furniture** (`StreetFurniture.ts`): lamp posts every ~28 m on the
  lawn edge of footways, plus benches facing the walk, some with bins.
  The pieces are instanced per chunk and have no collision.
- **Depth**:
  - Procedural cumulus in the sky texture.
  - Distant land (`horizon.ts`) continues the campus terrain past the map
    edge into farm fields, then Mount Nittany, Tussey Ridge and Bald Eagle
    Ridge. These are stylized, not survey data. They are drawn as background
    on a 1.5 km shell with true parallax.
  - Gentler fog (300–2600 m) and a 1.7 km camera range.
  - Neutral tone mapping, in place of ACES, for cleaner colour.

Frame times (2560×1440, High, `benchmark(90)`, avg / p95 ms):

| View | Avg | p95 |
| --- | --- | --- |
| Old Main | 13.8 | 15.0 |
| HUB | 12.0 | 13.0 |
| Creamery | 10.5 | 11.1 |
| Stadium | 9.8 | 10.4 |
| Street | 14.9 | 17.2 |

These are within the session-to-session drift of the previous checkpoint.

## Buildings and façades (`facades/`)

Every ordinary building is now drawn by one shared façade shader, following the skill's buildings phase:

- **Windows on every storey.** Window rows come from per-vertex attributes (storey height, bay spacing, window
  size, wall run position) instead of instanced boxes, which were capped at six floors. Tall East Halls and
  West Campus blocks now have windows all the way up. Tagged `building:levels` sets the storey count.
- **Penn State archetypes** (`architecture/PennStateFacades.ts`): Georgian red brick with limestone lintels, sills,
  base course and frieze; limestone halls; mid-century brick with floor slabs; concrete ribbon windows; glass
  curtain wall with a storefront ground floor; residential; utility; greenhouse. Chosen from OSM name, material
  and type, with building parts following their outline. Colours come from `DESIGN.md`'s palette, with a small
  stable tone shift per building.
- **Depth:** recessed glass (head and jamb shadow), sill shadow, sash rails and divided lights up close, and a real
  projecting cornice on stone and brick buildings. Glass reflects the sky; blinds and the odd lit room vary per
  window. Past ~220 m the pattern blends to its average, so distant façades don't shimmer.
- **Batching:** wall colour is a vertex colour, so all ordinary buildings of one pattern (brick, limestone,
  concrete, smooth) share one material and merge into one draw call per chunk. Landmarks keep their own builders
  and instanced windows.

Frame time (2560×1440, High, same session, previous commit vs this one, ms avg):

| View | Before | After |
| --- | --- | --- |
| Old Main | 19.3 | 17.5 |
| HUB | 17.9 | 16.5 |
| Creamery | 14.8 | 15.2–18.9 (noisy) |
| Street | 17.1 | 17.3 |
| East Halls | 16.3 | 15.5 |

The machine measured slower this session than in earlier passes; the change itself is about neutral, with fewer
draw calls and triangles.

Not yet researched from photos: the archetype assignment for unnamed buildings is a weighted guess (mostly red
brick). The HUB and Creamery landmarks still have large blank walls; they belong to the landmark phase.

## Landmarks (`landmarks/`)

The six landmarks from `DESIGN.md` are hand-built, one file each under `src/world/campus/landmarks/`, each
researched from real ground-level photos (mostly Wikimedia Commons; the sources are listed in each agent's notes
below). New landmarks plug in through `LandmarkRegistry.ts`; a landmark can replace its outline's collision
(Westgate does, so the player can walk along Atherton Street under its bridge).

| Landmark | What reads now | Triangles / draws |
| --- | --- | --- |
| Old Main | 8 Ionic columns, flat entablature and attic (no pediment), slate mansard with dormers, arched ground-floor windows, staged tower with open belfry, dome and spire | ~9.3k / 13 |
| HUB-Robeson | brick storeys with a light top storey, glass stair cylinder, curved glass Alumni Hall drum, Pollock Road porch; windows on every storey | ~3k / 8 |
| Beaver Stadium | 2001–2024 bowl: lower ring, upper decks N/E/S, West press box, East suites, video boards, ramps and trusses | ~17.3k / 2 |
| Westgate | brick base, overhanging silver ribbon with dark glass, brick towers, bridge over Atherton (walk-under) | ~1.2k / 9 |
| Pattee and Paterno | Pattee's limestone loggia, attic and Mall steps; Paterno block and the East Entrance | ~8.9k / 9 |
| Eisenhower Auditorium | faceted brick masses, fins with slot windows, canopy with lettering, terrace and steps | ~2k / 5 |

Final pass with everything loaded (2560×1440, High, ms avg / p95): Old Main 18.4 / 20.6, HUB 16.9 / 19.8,
Creamery 17.6 / 20.1, Stadium 14.4 / 16.2, Street 18.1 / 21.3, Westgate 17.0 / 18.7, East Halls 16.2 / 17.6,
Pattee 15.4 / 16.9, Eisenhower 15.7 / 16.8. No console errors. World build 3.4 s.

Still inferred or off: all heights not given by OSM are read from photos; the rear sides of most landmarks have
no photo; Paterno's massing is unconfirmed; the new West tower at Beaver Stadium (under construction) is not
modelled; Eisenhower's plaza is still grass; the HUB's ground floor is hidden by the terrain slope from the lawn.

## Sky and lighting

The time of day is a real sun position plus a hand-made colour table (`src/world/timeOfDay.ts`). The sun uses the
NOAA solar formula for the campus on Oct 15 (EDT). Sky, sun, hemisphere, IBL, fog and exposure colours come from
our own keys at 0, 6.2, 7.4 (sunrise), 9, 13, 16.5 (default), 17.8 (golden hour), 18.6 (sunset), 19.3 (dusk) and
21 h. Below the horizon a fixed moon takes over as the shadow light.

- **Sky** (`sky.ts`): a gradient that is warm toward the sun and darker opposite it, sun-tinted clouds, a sun glow
  only by day, and stars at night. The PMREM environment is rebuilt on each change (~90 ms, never per frame).
- **Shading** (`lightingUniforms.ts`): a two-tone terminator patched into three's physical and Lambert direct
  light. A lit face reads as one tone, and shade is the cool sky fill, so brick stays red and grass stays green.
- **Night**: shared `LIGHTING.uNight` uniforms light more façade windows, warm the glass emission and turn on the
  lamp glass. Self-lit meshes (the far horizon) read the same sun, ambient and haze uniforms.
- **Fog**: `FogExp2`, its colour taken from the horizon toward the sun. A light CSS vignette frames the view.

Controls: **N** cycles 9:00 · 13:00 · 16:30 · 17:48 · 18:36 · 19:18 · 22:00; `?time=19:30` in the URL sets the
start time; `__pennStateDebug.setTimeOfDay(h)` is available for checks.

| 16:30 | 17:48 | 18:36 | 19:18 | 22:00 |
|---|---|---|---|---|
| ![](sky/1630-afternoon.jpg) | ![](sky/1748-golden-hour.jpg) | ![](sky/1836-sunset.jpg) | ![](sky/1918-dusk.jpg) | ![](sky/2200-night.jpg) |

Afternoon detail: ![](sky/east-halls-afternoon.jpg) ![](sky/brick-shade-afternoon.jpg)

Frame times (2560×1440, High, `benchmark(90)`, avg / p95 ms): Old Main lawn 18.1 / 22.4, East Halls 15.5 / 18.5,
south-west halls 16.1 / 17.4, Old Main at 22:00 16.3 / 17.1. These match the landmark pass: changing the time
costs nothing per frame. No bloom, which was skipped for cost; the lamps and windows glow through emission only.

## Bike on B

Press **B** to get on a bike where you stand, and B again to get off. W pedals, S brakes (then walks the bike
back), A/D steer, Shift pedals harder. Cruise is 7.5 m/s (about 27 km/h), sprint 11 m/s; running is 6.8 m/s.

- **Handling** (`src/game/bike/bikePhysics.ts`): a pure step function. Pedalling eases toward top speed, coasting
  drags it down slowly, and hills slow the bike going up and speed it going down. The steer angle sets the turn
  rate (speed × tan(steer) / wheelbase). Steering tightens at walking pace and widens at speed. The lean is the
  angle that balances the turn. The cranks turn only while pedalling (freewheel) and the wheels roll with the
  distance travelled.
- **Bike** (`BikeModel.ts`): our own procedural city bike in Nittany navy, with a diamond frame, riser bar,
  fenders, rack, bell and lamp. It is merged per material into about 24 draw calls. Wheels, fork, bars and
  cranks move, and the pedals stay level.
- **Rider** (`riderPose.ts`, `twoBoneIK.ts`): the stylized student (and the rigged student) sits on the saddle
  using two-bone IK. Feet follow the pedals with knees forward, hands hold the grips with elbows out, the back
  leans toward the bars and the head looks ahead. The IK works in world space, so it is independent of each
  rig's bone axes.
- **World**: the bike pitches with the slope and leans about the ground contact line. A wider collision circle
  (0.5 m) slides along walls and scrubs speed on a head-on bump.
- **Camera**: pulls back to at least 7.2 m while riding and restores the walking distance on dismount. With
  the mouse idle for 0.8 s it swings in behind the bike, faster at speed.

| Seated | Leaning into a right turn | Pedalling |
|---|---|---|
| ![](bike/seated.jpg) | ![](bike/turning.jpg) | ![](bike/pedalling.jpg) |

Frame time (2560×1440, High, `benchmark(90)`, avg / p95 ms): walking 17.5 / 18.8, riding 17.2 / 18.0 at the same
spot. Not done: the bike is not left parked on dismount (it simply goes away), there is no bell sound, and a
centred collision circle lets the front wheel touch a wall before the bike stops.

## Title and UI

- **Boot** (`index.html`, `src/ui/BootScreen.ts`): the title, a progress bar and a status line are inline in the
  page, so they paint before any script runs. The bar steps through "Downloading the campus map and terrain",
  "Raising N buildings, paths and trees" and "Lighting the sky". After 12 s it adds a "still building" note. With
  no WebGL 2, or when a fetch fails, it says so and what to try, instead of showing a stuck bar.
- **Title** (`src/game/TitleFlyover.ts`): a live flyover drifts on a slow arc around Old Main, Pattee/Paterno,
  the HUB, Eisenhower, Westgate and Beaver Stadium, about 11 s each, with a short fade between shots and a
  caption naming each one. The menu is Play, Customize and Settings, with the fan-project disclaimer and the
  OSM/USGS credit.
- **Customize** (`src/game/character/appearance.ts`): the camera turns to face the student, who sways slowly so
  the sides show. There are swatches for skin, hair, hoodie, pants and shoes, plus "Surprise me". The look is
  saved to localStorage, and the chest print turns navy on light hoodies.
- **Settings**: everything is in one panel: time of day, graphics, mouse sensitivity, camera distance, a frame
  rate toggle and the full controls list. Opened from the title, the flyover keeps running behind it.
- **Brand rules** (`src/styles.css`): one font stack (Avenir Next, falling back to Segoe UI or the system
  font, with no font download) and one text colour, with hierarchy by opacity only. One glass panel style is
  shared by menus, chips, the compass and the map. Nittany navy and white are the only accents. Buttons are
  keyboard-focusable and each screen focuses its main button.

| Title (Old Main) | Title (Beaver Stadium) | Customize |
|---|---|---|
| ![](ui/title-old-main.jpg) | ![](ui/title-stadium.jpg) | ![](ui/customize.jpg) |

| Settings | Pause | In game |
|---|---|---|
| ![](ui/settings.jpg) | ![](ui/pause.jpg) | ![](ui/in-game.jpg) |

Not done: the look applies to the stylized student only (the opt-in rigged student keeps its own clothes), there
is no place-name banner yet, and the boot bar shows stages rather than download bytes.

## Performance

I profiled at the spawn view (2560×1440, High) by hiding one system at a time. The frame was GPU-bound by
geometry, not pixels: going from DPR 2 to 1 saved 4.6 ms, while terrain cost ~5 ms and ground surfaces ~5 ms.
Each terrain chunk was a fixed 32k-triangle grid, and roads (1.06 M triangles) and paths (1.45 M) were single
meshes 2.7 km across, so nothing behind the camera was culled.

- **Surfaces** (`src/world/chunk/splitByGrid.ts`): every campus-wide surface mesh is split into 256 m cells by
  triangle centroid, so each cell frustum-culls. Each class then has a draw range, scaled by preset: narrow paths
  850 m, pavers 650 m, crosswalks 550 m, roads 1.5 km. Past ~800 m a path is a pixel or two wide.
- **Terrain LOD** (`TerrainGenerator.ts`): each chunk carries 1/2- and 1/4-resolution copies, used beyond 260 m
  and 640 m with 24 m of hysteresis, and re-picked after every 8 m of travel. Coarse vertices sit exactly on the
  full-resolution samples, and a skirt hides the seam against finer neighbours. Near terrain stays at 2 m, so
  draped paths still match it up close.
- **MSAA** off on 1.5×+ screens, where small pixels make 4× MSAA mostly fill and resolve cost (2–3 ms here).
  `?msaa=1` turns it back on.
- **Presets** cap scene pixels as well as DPR: Low ~1.0 M, Medium ~2.3 M, High ~3.7 M. The title flyover draws
  detail around the landmark being shown.
- **Auto** (`src/game/AutoQuality.ts`, now the default): it steers the render scale (0.6–1) from one-second
  frame-time windows to hold 60 fps. It steps the preset down only when resolution alone cannot, steps back up
  after 4 calm seconds, waits 25 s before retrying a level that was too slow, and remembers its level.

Frame times, fixed High, 2560×1440, `benchmark(90)` avg / p95 ms:

| View | Before | After |
|---|---|---|
| Spawn (Old Main lawn) | 17.8 / 18.2 | 11.7 / 12.9 |
| Old Main | 18.1 / 22.4 | 11.4 / 12.6 |
| East Halls | 15.5 / 18.5 | 8.8 / 9.8 |
| South-west halls | 16.1 / 17.4 | 10.5 / 12.1 |
| Beaver Stadium | — | 8.7 / 10.7 |

Spawn triangles went from 6.3 M to 2.9 M. The shadow pass measured only 0.3 ms, so it was left as it is. Still
over budget: ~770 draw calls (buildings are 365 merged meshes) against a 100–150 target, and spawn sits ~1.7 ms
above the 10 ms goal on this machine. Auto covers the rest on slower GPUs.

## Building scale, Westgate passage, Beaver Stadium

- **Storey heights** (`src/data/buildingHeights.ts`, applied in `loadWorldData`): the data pipeline baked a flat
  3.4 m per level and a 14 m guess for untagged university buildings, so the campus stood 20–30% short next to the
  player. Academic buildings now use 4.1 m floor to floor plus a taller ground floor, residence halls 3.3 m, and
  untagged university buildings default to 17.5 m. Explicit `height` tags are kept.
- **Westgate** (`landmarks/Westgate.ts`): the building is now about 25 m to the tower tops (it was about 19 m). The raised
  student walkway is walkable end to end:
  - a covered passage about 12 m wide runs through the building, modelled on night photos of the real arcade:
    - a pale panel ceiling with four rows of square downlights;
    - a concrete floor with sawn joints and metal expansion strips;
    - on one side, big brick piers (some with blue service doors) in front of a gridded floor-to-ceiling curtain
      wall, with mesh picnic tables along it;
    - on the other side, a glass wall with silver horizontal bands;
    - the downlights light the floor, piers and ceiling warmly after dark, and by day they are off and the ceiling
      reads pale in shade;
  - a glazed bridge crosses North Atherton Street under the ribbon;
  - both ends leave as open bridges with brick parapets, stone coping, a dark steel rail and an LED strip, then ramp
    down to grade at 7%.
- **Walk decks and collision that depends on height** (`src/world/walkDecks.ts`, `Collision.ts`):
  - landmarks can declare raised decks, and the player stands on a deck when its feet are within 1 m of it;
  - footprints take `minHeight` (solid only below a height, e.g. the base under the passage) and `minY` (solid only
    above, e.g. the bridge's glass sides, so traffic below is unaffected).
- **Beaver Stadium**: the lower bowl's flat grey back wall is replaced by the open steel frame seen in photos:
  - white columns and X bracing;
  - raker beams under the exposed sloping underside of the seats;
  - a tan concourse course at grade;
  - alternating shades on the seating sections.
- Frame times at 2560×1440 on High: spawn 9.4 ms, Westgate 5.2 ms, stadium 5.8 ms. 150 tests pass.

## Ground and ordinary buildings (`ground/`)

These are shared changes for the whole campus. The views were tuned at Old Main → HUB and on a street near Westgate,
then checked at the HUB, Westgate, Creamery and Beaver Stadium. The path and road layout is unchanged: real planted
islands and separate footways stay as mapped.

- **Lawns** (`GrassField.ts`, `materials.ts`, `surfaceDetail.ts`):
  - **Normal fix:** the blade tufts were double-sided, so three.js flipped the normal on every back face. Half of each
    tuft lit as if facing the ground, which made the repeating near-black strokes. Both faces now take the lawn's
    up normal.
  - **Clumping:** tufts grow from a low-frequency density field, so they form clumps with lawn showing between them.
    There are 72 per 4 m cell instead of 96.
  - **Palette:** the lawn green is softer and warmer (0x649445, was a saturated lime), with gentler macro patches.
- **Pavement** (`SurfaceGenerator.ts`, `surfaceDetail.ts`):
  - every path vertex carries the direction of its centreline (`aSdDir`);
  - the concrete shader cuts control joints across the walk every 1.5 m, fading out by 70 m;
  - concrete and asphalt detail tiles are now 1.6–1.8 m instead of about 3 m, so grain and aggregate read at
    player height;
  - pavement still conforms to the terrain, and the foot gap measured 0.000 while walking and riding.
- **Ordinary buildings** (`facadeDetail.ts`, the shared façade shader):
  - **Water table:** every building that stands on the ground gets a stone or concrete plinth about 0.6 m high, with
    a light projecting cap and a shadow under it, and the wall darkens toward the ground.
  - **Raised parts:** walls that stand on a roof or deck get no plinth. They are flagged through the existing seed
    attribute, and the HUB's upper layers are flagged too.
  - **Window reveals:** up close, the frame sits about 0.11 m back in the opening. The head and one jamb are in shade
    and the sill catches light, so windows read as recessed rather than painted on.
  - **Brick scale:** courses were already at real size (0.2 × 0.075 m) and are unchanged.
  - **Cost:** no new draw calls or materials.

| View | Before | After |
|---|---|---|
| Old Main → HUB | ![](ground/before-1-oldmain-hub.jpg) | ![](ground/after-1-oldmain-hub.jpg) |
| HUB | ![](ground/before-2-hub.jpg) | ![](ground/after-2-hub.jpg) |
| Street near Westgate | ![](ground/before-3-street.jpg) | ![](ground/after-3-street.jpg) |
| Westgate | ![](ground/before-4-westgate.jpg) | ![](ground/after-4-westgate.jpg) |
| Creamery | ![](ground/before-5-creamery.jpg) | ![](ground/after-5-creamery.jpg) |
| Beaver Stadium | ![](ground/before-6-stadium.jpg) | ![](ground/after-6-stadium.jpg) |

**Frame times**, High, 2560×1440, average ms (see `ground/frame-times-*.json`):

| View | Before | After |
|---|---|---|
| Old Main → HUB | 10.2 | 9.8 |
| HUB | 12.4 | 10.6 |
| Street near Westgate | 5.7 | 4.7 |
| Westgate | 6.6 | 6.8 |
| Creamery | 6.9 | 6.2 |
| Beaver Stadium | 6.4 | 5.5 |

The tufts now draw about 100k fewer triangles.

## Routes, avatar and trees (`routes/`)

Before = `1b9d2a8`, after = this pass. Same viewpoints, 14:00, High preset.

| View | Before | After |
|---|---|---|
| Old Main, west footway | ![](routes/before-1-oldmain-west.jpg) | ![](routes/after-1-oldmain-west.jpg) |
| Old Main forecourt | ![](routes/before-2-oldmain-forecourt.jpg) | ![](routes/after-2-oldmain-forecourt.jpg) |
| Old Main lawn | ![](routes/before-3-oldmain-lawn.jpg) | ![](routes/after-3-oldmain-lawn.jpg) |
| Brick walk toward HUB | ![](routes/before-4-pattee-walk.jpg) | ![](routes/after-4-pattee-walk.jpg) |
| HUB lawn | ![](routes/before-5-hub.jpg) | ![](routes/after-5-hub.jpg) |
| Creamery | ![](routes/before-6-creamery.jpg) | ![](routes/after-6-creamery.jpg) |
| Westgate | ![](routes/before-7-westgate.jpg) | ![](routes/after-7-westgate.jpg) |
| Beaver Stadium | ![](routes/before-8-stadium.jpg) | ![](routes/after-8-stadium.jpg) |

- **Old Main route:** the forecourt, central flight and terrace are walk decks with raised-only collision. Step flights sit where OSM steps meet the forecourt edge. A new flight and landing connect the west footway, which used to dead-end at the terrace wall.
- **Collision:** building `min_height` is relative, so it no longer switches off walls for bodies above y = 0 (a regression from `7d8ab0e`). Height-limited solids use an absolute `maxY`.
- **Avatar:** the rigged CC0 student is the default and follows the Customize colours.
- **Trees:** vase elms and columnar crowns join the round, broad and conifer shapes.
- **Ground:** brick pavers are drawn at real size (0.2 × 0.1 m) in clay red. Gardens over 250 m² render as lawn.
- **Creamery:** the upper floors over the storefront keep their windows.
- **Shadows:** `PCFShadowMap` (three r0.187 removed `PCFSoftShadowMap`).

Frame times are in `routes/frame-times.json`.

## Campus route audit

`.venv/bin/python -m tools.geo.audit_routes [--json out.json] [--write-fills]`
checks the baked map for walkability problems. Results before → after this pass:

| Check | Before | After | Notes |
|---|---|---|---|
| Grass pockets enclosed by pavement | 662 | 662 found, 263 paved | Small (≤ 6 m²) or thin (< 0.7 m) pockets where walks, crosswalks and roads meet are paved by `public/data/pavement-fills.json`, in the neighbouring walk's material (or as road). Larger pockets, garden beds, tree pits and mapped areas stay lawn. |
| Paths ending at a low wall | 95 | 33 | 60 ended at `building=roof` shelters drawn as solid 3.5 m blocks. Roofs and carports are now canopies on posts that you can walk under. The 33 left are Old Main's forecourt, terrace and wings, which are reached by the walk decks and stairs (covered by `oldMainPlayability.test.ts`). |
| Tiny closed footway loops | 1 | 1 | w431253574 at (−75.1, 184.2) is a small loop mapped in OSM next to the roof canopy at (−69.7, 192.1). It was left as mapped. |
| Dangling path ends | 289 | 289 | OSM desire lines that stop on lawn. Left as mapped. |

The fills are derived data: rerun with `--write-fills` after re-baking `world.json`.
The loader skips any fill whose neighbouring path or road no longer exists.

Vitest now uses half the cores (`maxWorkers: '50%'`). Several files build the whole
campus synchronously. With one worker per core on a busy machine they ran 3–8×
slower, hit the 60 s test timeout and the worker's `onTaskUpdate` RPC timeout.

## Route verification (`verify/`)

**Pavement fills compared with aerial imagery.** I checked 19 of the 263 fills against Esri World Imagery and found no false positives:
- 15 picked to cover each kind of place: crosswalks, building edges, the Old Main east steps, the Arboretum children's garden, long strips along roads, and compact pockets near planting;
- 4 chosen at random.

Every long road-side strip I checked was a sidewalk running to the kerb, not a grass verge. The one fill beside a planted island in a residential court is 4 m from the island, on asphalt. The rule was not changed.
`tools/geo/test_audit_routes.py` adds regression checks:
- a gap where walks meet is filled;
- a mapped bed stays grass;
- a tree pit stays grass;
- a real lawn is never paved.

`architecture.test.ts` checks that a `building=roof` shelter lets you walk underneath while its posts block.

**Old Main south-west approach, on foot and by bike.** The footway from the lawn at (−23.5, 44.3) climbs two short OpenStreetMap step flights, then runs straight into the stair flight beside the west pavilion. The flight climbs to the terrace arm (2.95 m) and continues along the wing to the main terrace in front of the portico. The aerial imagery shows the same layout: a concrete walk curving to the terrace's south-west corner, with steps beside the wing. A scripted check reported a false drop off the terrace: the debug teleport `setGameplayView` puts the player at ground level. Scripted walks must turn with `setFraming({yaw})`.

**Routes between landmarks.** I took the shortest footway routes from the path network and walked each one on foot, waypoint by waypoint, with no blocked legs and a foot gap of 0:
- Old Main → HUB (360 m);
- HUB → Creamery (910 m);
- Old Main → Westgate (710 m);
- Creamery → Beaver Stadium (1.1 km).

I also rode 84 straight sections of these routes by bike with no stalls.

| | |
|---|---|
| ![](verify/1-oldmain-sw-approach.jpg) Old Main SW walk leading to the flight | ![](verify/2-oldmain-sw-flight.jpg) Flight up to the terrace arm |
| ![](verify/3-canopy-walk-under.jpg) Roof shelter: walk under, posts block | ![](verify/4-paved-crossing-corner.jpg) Brick crossing corner, formerly a grass wedge |
| ![](verify/5-route-to-stadium.jpg) Route to Beaver Stadium | |

## Campus-wide realism (`realism/`)

Matched before/after views (`before-NN-*.jpg` at `7bc62a2`, `after-NN-*.jpg` at
`c1bc2ca`): Old Main, the HUB lawn front, Pattee from the Mall, Westgate over
N. Atherton, the Creamery, Pollock Road and an east-campus street, the walks
toward the Creamery and the stadium, and a front and side close-up of the
student. Gameplay camera, High preset, 1280×720 at DPR 2 (2560×1440), 14:00.

**Ordinary campus**
- *Entrances* (`architecture/Entrances.ts`): wherever a footway, path, steps
  or service way ends within 1.6 m of a wall, the wall gets a door in the
  building's idiom — panelled double doors, glazed transom, limestone
  pilasters and cornice on Georgian, limestone and mid-century brick halls;
  glass doors, sidelights and a flat metal canopy on modern ones — with
  steps down to grade when the threshold sits above it. Max three per
  building, 2 m off corners, 8 m apart; more than 150 across campus.
- *Planted beds*: mapped gardens are bark mulch with seeded shrubs and
  flowering perennials kept 0.45 m inside the bed edge and off any paving
  that crosses it (one instanced draw).
- *Creamery* (Food Science Building storefront, from psu.edu / Penn Stater
  photos): limestone base, aluminium curtain-wall storefront with two door
  pairs, "BERKEY CREAMERY" sign band over a navy check strip, blue-green
  standing-seam canopy on posts clear of the sign, patio tables under navy
  umbrellas.
- The HUB, Pattee/Paterno and Westgate modules already follow their photo
  references (HUB: stair cylinder, Alumni Hall drum, Pollock portico; Pattee:
  six limestone piers over wide steps; Westgate: brick towers carrying the
  silver-banded bridge over N. Atherton); they were checked from the street
  and left unchanged.

**Student** (Quaternius UBC body + UAL1 clips, both CC0)
- The library's only idle is a guard-ready stance (feet wide and staggered,
  hips twisted, fists up). `character/relaxedStance.ts` lays a relaxed stand
  over it, weighted by the idle's blend weight so cross-fades stay smooth:
  hips and shoulders squared, ankles 0.1 m either side of centre with a
  4 cm stagger and toes slightly out (two-bone IK; feet keep the clip's
  flat orientation), arms hanging with soft elbows, fists opened 65% toward
  the rest pose, gaze lifted toward level. The breathing in the spine stays.
- `slimLimbs` pulls vertices toward their bone axis in the bind pose
  (upper arms 0.8, forearms 0.86, thighs/calves 0.9, neck 0.86) — joints,
  bone lengths and animation unchanged. `loosenClothes` stands the painted
  jeans (straight cut, wider toward the hem) and tee (fuller over the waist)
  off the skin. Brows now take the hair colour (they rendered white).
- Checks (per-frame, ball of each foot vs the ground): walk 0.5–4 cm,
  sprint −0.3 to 28 cm (airborne strides), walk→idle and sprint→idle
  transitions 1–5 cm settling to 1.5 cm. The bike pose is unchanged (hands
  on grips, feet on pedals) and the stance is restored after dismounting.

**Walks** (player update with forward / sprint input, 1/15 s steps; ball of
foot vs ground while walking, then 0.6 s stopped):

| Section | Distance | Foot (cm) | Stop |
|---|---|---|---|
| Old Main lawn, walk 6 s | 9.6 m | 0.5–4.3 | idle, 1.4 |
| Toward the Creamery, walk 8 s | 12.8 m | 1.0–3.7 | idle, 1.5 |
| Toward the Creamery, sprint 4 s | 27.2 m | (airborne strides) | idle, 1.6 |
| Toward the stadium, walk 8 s | 12.8 m | 0.8–3.6 | idle, 1.4 |
| HUB lawn, walk 6 s | 9.6 m | −5.0–5.6 (toe over a walk's sloped edge) | idle, 0.9 |
| Pollock Road, sprint 6 s | 40.8 m | (airborne strides) | idle, 1.0 |

Live keyboard walking was not possible this pass: the browser pane ran as a
background page (about 4 frames a second), and the debug stepper overrides
held keys. Typecheck, 161 vitest tests, 22 geo tests and the build pass with
the game idle.

**Frame times** (`frame-times.json`, avg / p95 ms, draw calls):

| View | Before | After | Calls |
|---|---|---|---|
| Old Main | 11.21 / 12.8 | 11.53 / 14.5 | 606 → 706 |
| HUB | 12.57 / 15.2 | 13.56 / 17.1 | 605 → 727 |
| Pattee | 10.02 / 11.9 | 10.20 / 11.8 | 452 → 521 |
| Westgate | 8.92 / 10.0 | 10.45 / 13.8 | 432 → 486 |
| Creamery | 10.21 / 12.6 | 9.30 / 10.7 | 438 → 506 |
| Pollock Rd | 8.62 / 9.7 | 8.72 / 9.8 | 400 → 441 |
| East street | 10.18 / 11.6 | 11.04 / 11.8 | 552 → 661 |
| To Creamery | 9.76 / 10.8 | 10.61 / 11.9 | 513 → 610 |
| To stadium | 6.78 / 8.8 | 6.50 / 7.6 | 200 → 207 |

The extra calls are the entrances' door and frame materials (merged per
chunk, so about two to four per visible chunk); folding them into one
vertex-coloured material would recover most of them.

**Remaining gaps**
- The free UBC pack only has "superhero" bodies; the slimming and loose fit
  soften it, but the head and torso sculpt still read athletic, and the
  clothes are painted (no separate garment meshes, no sleeves or hems in
  silhouette). A natural-build CC0 body with modelled clothes on the same
  rig would be the real fix.
- No relaxed idle exists in the free animation library; the stance layer
  stands in for one.
- Brick façades shimmer (moiré) at grazing angles on long walls (the HUB
  north wall), even with 8× anisotropy.
- Entrances come from footway ends only; buildings whose doors no mapped
  walk reaches have none, and roof equipment / parapet detail on ordinary
  buildings is unchanged.

## Play check, brick shimmer, entrance batching, motion (`motion/`)

**Play check in a foreground pane** (1280×720, DPR 2). Real input: clicks
(Play), and key taps for M (map open/close, which re-enables input after a
debug teleport), B (mount / dismount). Pointer lock is refused in the pane,
so mouse look was not exercised, and the tool cannot hold a key, so held
W / Shift were dispatched as keydown/keyup events to the game's own
listener while it ran in real time (scripted input).

| Section | Walk | Sprint | Worst frame | Foot vs ground |
|---|---|---|---|---|
| Old Main lawn | 4.8 m / 3 s | 7.5 m (stopped at the terrace wall; steps are the way up) | 21.9 ms | 0.3–4.3 cm |
| HUB lawn (+ ride 17.5 m, dismount, walk) | 4.8 m | 16.9 m | 24.2 ms | −2.4–5.6 cm |
| Pollock Road | 4.8 m | 20.4 m | 15.3 ms | −5.9 (sprint on slope)–4.1 cm |
| East-campus street | 4.8 m | 20.5 m | 18.8 ms | −2.2–7.4 cm |
| Toward the Creamery | 4.8 m | 27.2 m | 17.8 ms | −3.2–3.8 cm |
| Toward the stadium | 4.8 m | 27.2 m | 12.2 ms | −3.3–3.9 cm |

No frame over 50 ms in any section. Notes: a sprint cuts straight to idle
(0.18 s cross-fade, no slow-down step); sprinting downhill dips a toe up to
~6 cm into the slope for a frame or two.

**Brick shimmer.** Reproduced on the HUB north wall and on the brick hall
beside the Creamery walk, at native resolution: mortar drawn as blocky
full-contrast 2×2-pixel steps with white specular sparkle, crawling in
motion. Cause: the façade bump is built from `dFdx`/`dFdy` of the height
texture, which is constant over each 2×2 pixel quad; it only faded with
distance (8–40 m), so grazing walls and big façades at mid range kept it
while their courses were already sub-pixel. Fix (shared `facadeDetail.ts`,
every façade kind): fade the bump by texels per pixel along the more
compressed axis (1.5 → 4), and reduce the mip bias that hid it from 0.75 to
0.25. Up close the courses and relief are unchanged; at mid range the wall
reads as even brick.

**Entrance batching.** Census of one frame at the HUB: entrance door
material 32 and frame material 20 of 576 main-pass draws, plus stone and
canopy pieces in chunks without other trim or metal. Doors, frames,
surrounds, steps and canopies now share one material with per-vertex
colour, roughness and metalness (glass stays on the shared glass): one
draw per chunk, parts look as before.

Foreground frame times (`realism/frame-times-foreground.json`;
benchmark(60) avg / p95 ms, draw calls; two after-runs show the ±1–2 ms
run-to-run spread on this machine):

| View | Before (1ff63bd) | After, run 1 | After, run 2 | Calls |
|---|---|---|---|---|
| HUB | 12.48 / 14.3 | 13.95 / 18.2 | 11.79 / 13.5 | 727 → 693 |
| Old Main | 12.54 / 14.6 | 12.53 / 16.4 | 11.46 / 13.4 | 706 → 680 |
| Westgate | 9.27 / 10.5 | 10.15 / 11.5 | 9.33 / 10.6 | 486 → 478 |
| East street | 10.88 / 12.0 | 11.64 / 13.4 | 12.92 / 15.1 | 661 → 638 |
| To Creamery | 10.51 / 11.4 | 11.66 / 13.1 | 11.21 / 12.7 | 610 → 591 |

**Student asset.** No free candidate fits: the free tier of Quaternius
Universal Base Characters (CC0) is the two "superhero" bodies already in
use; its Regular and Teen bodies are in the paid Source tier ($19.99),
outside the $0 rule. No free, clothed, CC0 character on the same rig was
found. The current student stays.

**Clips** (`motion/`, 1280×720 H.264):
- `01-oldmain-walk.mp4` — walk up the lawn to Old Main and stop.
- `02-pollock-street-walk-sprint.mp4` — walk then sprint along Pollock Road.
- `03-route-to-creamery-bike.mp4` — mount and ride the walk toward the Creamery.
- `04-student-walk-stop-side.mp4` — near rear view of the student walking
  and stopping into the relaxed stance (captured frame by frame from the
  game step at 30 fps while the pane was in the background; the game step
  returned the camera to its gameplay position).

## Controls and character movement (after 80eff54)

**Mouse look and pointer lock: not verified through real input.** Both
browsers available here refuse pointer lock: the built-in pane raises
`pointerlockerror`, and Claude in Chrome was not connected. Click-to-capture,
looking around, Escape to release, click to recapture, and release on the
map and pause menu were checked by reading `Game.ts` only:
- clicking the canvas requests the lock unless the map or top-down view is
  open;
- pausing disables input, which releases the lock, and resuming requests it
  again;
- opening the map releases the lock, and closing it requests it again;
- while the mouse is locked the browser takes Escape itself.

Real input that was used: clicking Play, M taps to open and close the map,
and B taps for the bike. One Escape press had no effect because the page was
in the background at the time, so the game loop was paused. Re-check mouse
look in a normal foreground Chrome or Firefox.

**Sprint stop.** Releasing the keys used to stop the student dead in the
same frame, with a 0.18 s fade to idle. Now:
- Speed coasts down exponentially (`coastVelocity`, `movement.ts`), with a
  time constant of 0.18 s from sprint and 0.08 s from walk.
- A sprint stops in 0.93 m and steps Sprint > Jog > Walk > Idle. A walk
  stops in about 0.11 m.
- The fade from a stride clip into idle is 0.32 s (`SETTLE_FADE`).
- Any new input takes over on the next frame. Coasting never pushes through
  walls: after a collision it carries only the motion that actually happened.

**Feet on slopes** (`character/footGrounding.ts`). The clips plant the feet
on a flat plane. On Pollock Road, sprinting downhill pushed the trailing toe
5.9 cm into the ground. After the clip pose, each ball and ankle is now
checked against the real ground under it. A foot that is too low is lifted
with two-bone IK, keeping the foot's orientation. Feet are only ever lifted,
by at most 15 cm.

In-game probe, lowest foot clearance per phase (walk, stop, sprint, stop,
turning walk):

| Route | Before | After | Largest lift |
|---|---|---|---|
| Pollock Road, uphill and downhill | −5.9 cm | 1.2–1.4 cm | 5.1 cm |
| Flat stadium route | — | ≥ 1.2 cm | — |

**Clip:** `motion/05-sprint-stop-side.mp4`. A fixed side camera on the
Pollock slope shows a sprint, the coast through a walking stride, and the
settle into the relaxed stance (30 fps, captured frame by frame from the
game step).

**Student model ($0): replaced with a MakeHuman build.**
Candidates considered:
- **Quaternius Ultimate Modular Men/Women, KayKit and Kenney** (CC0): stylized
  or blocky, so not tried.
- **MakeHuman** (CC0): realistic everyday proportions and modelled clothes,
  with a game rig. Tested and adopted.

The macOS MakeHuman app is an unsigned volunteer build that only exports
through its window, so it was not downloaded or run. Two CC0 data packs were
downloaded instead, with the user's approval:
- the MPFB 2.0.18 extension, checked against its published SHA-256, for the
  base mesh, body-shape targets and `game_engine` rig;
- the MakeHuman system assets pack, for skin, outfit, shoes, hair, brows,
  lashes and eyes.

`tools/avatar/build_makehuman.py` reads only those data files. It:
- applies the young-adult male body shape;
- fits the tee and jeans (`male_casualsuit04`), white sneakers (`shoes05`),
  short hair, brows, lashes and eyes to the body;
- hides the skin under the clothes;
- binds the 53-bone rig;
- writes `public/models/student-mh.glb` (1.76 m, about 27k triangles, 2.0 MB).

The rig's bone names match the clip library. Each bone's rest frame is the
clip rig's rest frame turned onto the MakeHuman bone. A clip rotation
therefore poses the new body exactly as it poses the clip rig, and the
existing clips, speed matching, relaxed stance, slope grounding and bike pose
all work unchanged. The clip's pelvis motion is carried over relative to each
rig's rest pelvis and scaled by leg length.

The tee's MakeHuman logo is covered with plain fabric from the back panel.
The tee, jeans, hair and brows are greyscale, with stored gains, so Customize
still sets the top, jeans, shoes, skin and hair colours.

Tested on its own first (`?avatar=mh`), then made the default.
`?avatar=classic` still loads the earlier Quaternius student.

In-game checks on the new body:
- Foot probe on Pollock Road (both directions) and the stadium route, through
  walk, stop, sprint, stop and turning walk: lowest foot clearance 1.2 cm,
  largest slope lift 2.5 cm.
- Stops are unchanged: 0.93 m from a sprint, 0.11 m from a walk.
- Jump and bike riding pose checked in stills.

Shared stance fix, which also improves the classic student: the library's
guard idle crouches the hips about 4 cm.
- The stance layer now lifts the hips to just short of straight legs, with
  the feet kept where the clip put them. Idle knee angle went from 145° to
  160°.
- The hands now hang by the arm's actual length, for an elbow of about
  142–148°.

Clip `motion/06-sprint-stop-side-makehuman.mp4`: the same fixed side view as
clip 05, with the new student.

Checks, with the browser idle: typecheck passes; vitest 170/170; geography
tests 22/22; production build passes.

## Natural sprint and jump; Penn State hoodie and backpack (after ead1aa3)

**Why the sprint and jump looked creature-like.** The clips were measured on
the same rig (`__clipStats`) before any change:

| Clip | Torso lean | Arm swing | Knees | Pelvis |
|---|---|---|---|---|
| Walk (reference) | 23° | small | — | — |
| Sprint | 53° | 78° arc, elbows 86° | fold to 50° | — |
| Jump take-off | — | arms flung wide | 43° | drops 35 cm (wind-up after the key press) |
| Jump airborne | — | wide | 68–81° (knees to the chest) | — |
| Jump landing | 70° | — | 61° | 45 cm squat |

The old physics also launched the jump at 4.8 m/s, for a 1.2 m apex.

**Fix (same rig, same clips, tuned on load: `src/game/character/clipTuning.ts`).**

Sprint:
- The torso, head and shoulders move most of the way toward the walk's
  posture. The pelvis tilts back, with the thighs counter-rotated so the
  stride is unchanged.
- The arm swing is about 70% of the clip's, with the elbows opened slightly.
  The stride is 82% and the pelvis bob 60%.
- Result: lean 34°, arm arc about 54°, elbows 100–111°, knees from 61°.

Jump:
- Play starts at the bottom of the crouch, so the student pushes off on the
  key press.
- Every pose keeps 35–45% of its departure from standing. The arms and thighs
  are held closer still at take-off, so there are no wide arms or splayed
  knees.
- The landing is cut to 0.75 s: a short knee give, then recovery.

Feet and physics:
- The landing and sprint pelvis heights follow the original foot-contact
  profile (`holdFootProfile`), so the feet still plant.
- The stride sync is re-measured on the tuned clips.
- Sprint speed is now 6.0 m/s (was 6.8). Jump speed is 3.0 m/s (was 4.8),
  a 0.46 m hop (raised to 0.60 m in the next pass).

Measured in game:
- The planted foot slides at 0.04 m/s while walking. It slides at 0.15 m/s
  while sprinting at 6 m/s, which is 2.5%.
- On a 4% concrete grade (downhill and uphill) and on flat Pollock Road:
  walk → sprint, sprint → stop, sprint jump → run on and walk jump → walk
  keep the lowest foot 1.2–2 cm above the ground.
- The uphill run-on lifts the feet 4.5 cm, which looks like a light step. The
  sprint stops in 0.8 m.

A unit test for `meanRotation` found a bug: the average started from
`Vector4()`, which is (0, 0, 0, 1). That biased every average posture toward
the rest pose. It is now fixed, and `tests/clipTuning.test.ts` covers the
tuning helpers.

**Hoodie and backpack (built in `tools/avatar/build_makehuman.py`).** The
head, hair, body, rig, jeans and sneakers are unchanged.

Hoodie body:
- The fitted long-sleeve top of MakeHuman's CC0 `male_casualsuit02`, fitted to
  the same body and pushed out 4 mm so it reads as fleece. Its own jeans are
  dropped.
- Its striped, logo-printed texture is replaced by a seamless plain-knit swatch
  cut from the same texture.

Generated on the top's surface, each part copying the skin weights under it:
- Ribbed cuffs and waistband, built from the garment's own wrist and hem edges.
- The hood, down: a roll round the collar plus a padded flap on the upper
  back, with a darker rim and centre seam.
- A kangaroo pocket with slanted openings, and white drawstrings.
- A chest patch where the game draws "PENN STATE" (the same canvas lettering
  as the stylized student).

Backpack:
- The pack's front panel follows the curve of the back. Its weights come from
  the spine under it, so it bends with the back instead of sliding off a
  single bone.
- The shoulder straps follow the body over the shoulders, down the chest
  (outside the lettering) and under the arms to the pack. Arm weights are
  removed from the straps, so they stay on the torso.

Customize:
- The hoodie swatch tints the fleece, with the ribbing a shade deeper.
- The lettering turns navy on light hoodies.
- The jeans, shoes, skin and hair swatches work as before.

**Checks.**
- Arm clearance: in sprint, jump and cycling stills, the arms swing clear of the
  pack, and the straps and hood stay on the body.
- Bike: mounting, riding and dismounting all work. The rider's hands reach the
  bars in front of the pack.

**Media.**
- `motion/07-sprint-jump-before-after.mp4`: the same side and gameplay-camera
  framing on the same route, playing the same script before and after. The
  script is walk, sprint, sprint jump, run on, stop, standing jump, settle.
- `motion/07-outfit-front.jpg` and `motion/07-outfit-rear.jpg`: the outfit from
  the front, and from the standard gameplay camera behind.

Checks, with the browser idle: typecheck passes; vitest 178/178; geography
tests 22/22; production build passes.

## Upright idle and a 0.60 m jump (after 234f0a7)

**Idle posture.** Measured standing still, the guard idle carried the torso
22° forward from hips to neck. The shoulders were 10 cm ahead of the hips and
the head pitched another 18° forward. The stance layer
(`relaxedStance.ts`) now:
- tilts spine_01..03 back about the body's side axis until the shoulders are
  over the hips, with most of the correction in the upper back so the belly
  doesn't push forward;
- straightens neck_01 so the head sits level (head levelling 0.7 → 0.85).

The hips, the knees (a slight bend, 161°) and the planted feet are unchanged,
and the arms still hang relaxed. Result:

| Standing still | Before | After |
|---|---|---|
| Shoulders ahead of hips | 10 cm | 0.8 cm |
| Neck-to-head pitch | 18° | about −1° (level) |

The stance layer is blended by the idle clip's weight, so the walk lean (23°)
and run lean (34°) are unchanged. The bike rider pose doesn't use it.
Standing up again after dismounting gives the same upright stance. The pack
and straps follow the back into the new stance (front, side and rear views
checked).

**Jump.**
- Take-off speed is now 3.52 m/s. With 60 Hz steps that rises 0.60 m
  (measured 0.603 m in game, standing and running). `tests/jumpHeight.test.ts`
  checks it.
- Airtime is 0.70 s from a standstill and 0.67 s while running.
- The take-off pose hands over to the airborne pose at 0.30 s, just before the
  apex at 0.36 s. The landing knee bend starts on touchdown (knee 130° → 109°),
  then settles back to the idle or the run.
- Feet stay grounded through every transition on the 4% grade and on flat
  pavement.

**Media.**
- `motion/08-idle-side-before-after.jpg`: the same side camera, idle before
  and after.
- `motion/08-jump-060-gameplay.mp4`: the gameplay camera and a side view of a
  standing jump, then a running jump, landing and stop.

Checks, with the browser idle: typecheck passes; vitest 179/179; geography
tests 22/22; production build passes.

## A more natural idle (after 139091d)

Up close, the idle still read as a mannequin:
- **Hands:** the guard clip cocks the wrist forward about 40°. The palms faced
  forward and cupped upward, and every finger joint kept the same share of the
  clip's fist, which looks like a claw.
- **Frozen body:** perfectly square on both feet, the head fixed straight
  ahead, and only the clip's faint breathing.

Changes, all in the idle stance layer, so they fade out the moment he moves:
- **Hands** (`relaxedStance.ts`):
  - The wrist is straight.
  - The forearm rolls about its own axis (the hand stays put, and the sleeve
    hides the twist) until the thumb leads, so the palm faces the thigh.
  - The fingers curl most at the knuckles and least at the tips, the little
    finger a touch more than the index (`fingerKeep`). The thumb stays loose.
- **Idle life** (`idleLife.ts`, deterministic):
  - **Weight shift:** every 5–9 s (the first about 2 s after stopping) the hips
    ease 2–2.5 cm toward one foot, or back to the middle. The standing hip
    rises slightly, the other knee softens, and the shoulders tilt gently the
    other way.
  - **Breathing:** the upper chest rises once every 4.2 s.
  - **Glances:** every 3–7 s the head turns up to about 24° to look around,
    holds with a slight drift, and comes back. The neck takes about a third
    of the turn.

Checks:
- Over 20 s of shifting and glancing, the feet move less than 2 mm, and the
  balls of the feet stay about 2 cm above the ground.
- Walk, sprint, stop and jump transitions into and out of the idle are
  unchanged on the 4% grade and on flat pavement.
- The run lean stays 34°. Bike mounting, riding and dismounting all work.
- `tests/idleLife.test.ts` covers the timing, ranges, easing, reset and finger
  curl.

Media:
- `motion/09-idle-natural.mp4`: 12 s standing still, from a fixed
  three-quarter front camera.
- `motion/09-idle-front-before-after.jpg`: the same framing before and after.

Checks, with the browser idle: typecheck passes; vitest 184/184; geography
tests 22/22; production build passes.

## Idle chest no longer pushed forward (after b9108f6)

**Problem.** In side view the standing student's chest jutted forward. The
earlier straightening tilted the whole upper back back to put the shoulders
over the hips, with most of the tilt at the top. Measured segment by segment,
it left an arched, chest-out shape:
- The pelvis still tipped forward 9°.
- The middle back bent backward (spine_02→03 at −5°).
- The upper back leaned forward 12°.

**Fix** (`relaxedStance.ts`, idle blend only):
- The pelvis is levelled to 2°, so the bottom no longer sticks out. The legs
  are solved after, so the feet stay put.
- Each back segment is set to a relaxed forward lean: 3° low, 6° middle and
  14° upper (`SPINE_CURVE`), so the back is one gentle curve with no arch.
- The head stays level.

**Result.**
- The chest sits over the hips, with the shoulders 1 cm ahead of them.
- The knees keep their slight bend (160°), and the feet move under 2 mm while
  shifting and glancing.
- The pack and straps sit naturally in the new posture.
- The run lean (34°), the jump, the stop transitions and the bike are
  unchanged.

**Media.** `motion/10-idle-chest-before-after.jpg`: the same side camera. The
"before" frame is from 139091d, which had the same back shape as b9108f6.

Checks, with the browser idle: typecheck passes; vitest 184/184; geography
tests 22/22; production build passes.
