# Penn State Simulator — research

Research date: 1–2 December 2026. The project directory was empty. No application was scaffolded, and no dependencies were installed.

This document separates **verified** observations from **assumptions**. Stanford Simulator was inspected as a running public website: the page, its network requests, its settings UI, and the headers of its public data files. Its source was not copied, and its landmark coordinates are not reproduced here. Penn State counts come from live queries against public services on those dates. Counts will drift as OpenStreetMap and PASDA are edited.

## Recommendation in brief

Build a static browser app with **Vite, TypeScript, and Three.js**. Bake University Park offline from **OpenStreetMap** into one compact JSON world, extrude footprints in the browser, and walk it with a third-person follow camera. Host the result on **Cloudflare Pages** (unlimited free static bandwidth) or **GitHub Pages** if a Cloudflare account is not available.

Use OSM as the data that ships to users. It is explicitly redistributable under the Open Database License with attribution. Penn State’s PASDA layers are more precise for sidewalks, turf, and roads, and their published use text does not clearly allow putting those polygons on a public website. Keep PASDA as a local accuracy check until the Office of Physical Plant confirms web redistribution.

The smallest useful prototype is the Old Main block, about 780 by 1,050 meters, where OSM already has 138 building ways, 107 names, and a dense footway network. The same baker, tiled, is how that prototype grows to the rest of University Park.

---

## 1. How Stanford Simulator was inspected

Primary site: [https://stanfordsimulator.com/](https://stanfordsimulator.com/)

What was actually opened or downloaded:

- The running site, including the title screen, the in-world view at The Oval, and the settings panel.
- The HTML, the WebGL canvas, resource timing, and the Content-Security-Policy.
- `manifest.json` and the headers of the gzip data packs it names.
- Public JSON structure of `world.json.gz` (field names, counts, and one building record). One building id was checked against OpenStreetMap.
- Pack headers only. Mesh coordinates, style coordinates, and source code were not copied into this repository.

A minified JavaScript bundle is not a public specification. Findings below that come from file headers and the live UI are verified. Findings about code paths that were not executed are marked as assumptions.

### 1.1 Verified runtime architecture

| Observation | Evidence |
| --- | --- |
| Browser WebGL 2 scene | Main canvas reported `WebGL 2.0 (OpenGL ES 3.0 Chromium)`. Canvas size at inspection was 3840×2160, so it is rendering above CSS pixels. |
| Three.js is the renderer | A module chunk exports Three.js symbols (`REVISION`, `WebGLRenderer`, `InstancedMesh`, `MeshStandardMaterial`, `DirectionalLight`, and others). App chunks import that module. There is no `window.THREE` namespace. The numeric Three.js revision inside the minified bundle was not recovered. |
| No Babylon, Cesium, Mapbox, or deck.gl | Those names are absent from the loaded scripts, and the network log shows no requests to their CDNs. |
| HTML UI over the canvas | Play, settings, chat, and keybinding controls are DOM buttons. The font request is Inter from Google Fonts. |
| Static world, versioned and cached | `globalThis.__dataV = "c4fe8831bd"`. Packs are requested as `/data/pack/...?v=c4fe8831bd` with `cache-control: public, max-age=31536000, immutable`. |
| Hosted behind Cloudflare | Response header `server: cloudflare`. A Cloudflare analytics beacon is also loaded. |
| Small enough to preload | See pack sizes below. The whole startup set is a few megabytes. |
| A small backend exists | The page calls `/api/me` and `/api/mp/status`. Campus chat asks the user to sign in. The title screen showed a live “on campus now” count, and other players were visible in the world. |
| Weather is a third-party fetch | One request to `api.open-meteo.com` for latitude `37.4275`, longitude `-122.1697` (Stanford), with current weather and Fahrenheit temperature. CSP `connect-src` allows only `'self'` and that host. |
| OSM attribution is on screen | “© OpenStreetMap contributors” is rendered on the page. |

Startup packs, from [manifest.json](https://stanfordsimulator.com/data/pack/manifest.json?v=c4fe8831bd):

| File | Compressed | Uncompressed | Role, from the file itself |
| --- | ---: | ---: | --- |
| `world.json.gz` | 221,159 | 948,916 | Vector world: origin, buildings, roads, ground areas, a coarse height index |
| `dtm.tpk.gz` | 1,347,098 | 2,266,336 | Digital terrain model |
| `dtm_outer.tpk.gz` | 180,542 | 237,848 | Outer terrain. Interior format was not decoded. |
| `trees.tpk.gz` | 118,462 | 229,576 | 32,748 tree instances |
| `roofs.tpk.gz` | 199,395 | 580,440 | Prebuilt roof meshes for about 1,074 blocks |
| `boot.tpk.gz` | 322,170 | 1,529,912 | 63,729-record triangle index (`src`, `tri`, `len`, `ref`, `dist`) |
| `furniture.json` | 19,766 transferred | — | Loaded. Schema was not fully decoded. |

Compressed startup payload is about **2.4 MB**, plus about **700 KB** of JavaScript. That is the practical proof that a campus-scale stylized world does not need a 3D tileserver or a paid asset CDN.

Module names preloaded by the page: `stanford`, `stadium`, `landmarks-quad`, `landmarks-campus`, `areas`, `minimap`, `ui`, `chat`, `tag`, `net`, `hop`. Those names match features that are visible in the UI (stadium is a separate chunk, chat and tag are online features, fountain-hop is a speedrun). They are an architecture sketch, not a license to reuse the code.

No `.gltf`, `.glb`, `.obj`, or image texture was in the initial resource list. The world is JSON plus a custom binary pack (`TPK1` magic bytes), not a set of downloaded glTF buildings. The Three.js chunk contains glTF-related strings because the library includes that code; the app’s own packs are not glTF files.

### 1.2 Verified world schema

`world.json` version field is `1`. Top-level keys: `v`, `data`, `lidar`, `roofIdx`, `styles`.

`data.origin` is `[37.4274, -122.1702]`, the geographic anchor. The terrain header repeats the same origin and names the projection used by their build (`LAT0, LON0 = 37.42740, -122.17020`).

`data` keys: `origin`, `ground`, `height`, `buildings`, `roads`, `lanes`, `paved`, `lots`, `areas`, `trees`, `palms`.

Buildings, counted in this file:

- **1,124** building records.
- **354** have a name.
- Heights in the file range from **3.1 m to 87 m**. 87 m is about 285 feet, which matches the title screen line “Hoover Tower · 285 feet, 1941.”
- Each record has `id`, `k` (style index), `h` (height in meters), `n` (name), and `r` (rings). The first id is `w26249523`.

That id is OpenStreetMap way [26249523, Mirrielees](https://www.openstreetmap.org/way/26249523). Building ids in the file are OSM way ids with a `w` prefix. This is the verified link between the simulator and OpenStreetMap. The footprints are OSM. Heights in the running world are not “whatever OSM had”: they are stored as a resolved number per building.

`areas` counts: grass 174, wood 52, water 4, pitch 127, stadium 9, garden 45. Those category names match common OSM tags (`landuse=grass`, `natural=wood`, `leisure=pitch`, and so on). It is verified that the world is split into those layers. It is an assumption, not a line-by-line proof, that every polygon was taken from the tag of the same name.

Roads: 3,792 records. Lanes: 598. Paved areas: 11. Lots: 157. A road record is a short numeric array (the first one starts with a small integer class code followed by coordinates). The exact class legend was not decoded.

`styles.list` has **417** entries. A style can carry wall and roof colors, window rhythm (width, height, spacing, arched or rectangular), cornice, and roof shape. Some entries are landmarks with named parts, floor counts, and eave/ridge heights. Landmark part coordinates are original authored content and are intentionally omitted here. The architectural fact is enough: ordinary buildings are styled procedurally, and a few landmarks are hand-specified on top of the map.

`lidar` has **1,110** entries, keyed by the same OSM way ids. The Mirrielees record is:

- `src`: `"class6"`
- `ground`, `h_eave`, `h_max`, `h_median` in meters
- `roof`: `"complex"`
- `n_pts`: 2255
- `cover`: 0.7
- `pitch_deg` and `ridge_deg`: null for this building

So roof statistics are derived from lidar points classified as buildings (ASPRS class 6), joined back to OSM way ids. `roofIdx` has 1,061 entries. The Mirrielees value is `[0, 63, "hip", 4.6]`: a roof-shape name plus numbers. `roofs.tpk` then stores quantized roof meshes (about 1,074 blocks, centimeter vertex quantization, octahedral normals, stated max position error 0.005 m).

Terrain header, quoted in substance from the file’s own `meta`:

- Grid origin `x0 = -1400`, `z0 = -1600`, spacing **2.0 m**, size **1501 × 1501** (about 3.0 km by 3.0 km).
- Values are absolute orthometric meters, **NAVD88 / GEOID18**.
- Source named in the file: **USGS 3DEP, CA Santa Clara County 2020, ground returns (class 2)**.
- Stored as quantized centimeters (`enc: "cm-med-i8"`, `q: 0.01`, `max_err_m: 0.005`), not as a raw float GeoTIFF. Range in the header: 8.99 m to 116.28 m. `measured_frac`: 0.758.
- Scene heights are absolute elevation minus `origin_ground` (27.38 m at the Main Quad courtyard in this build).

Trees pack: **32,748** instances. `x` and `z` are int16 meters (the header says `int + 0.5 m`), with height and crown in decimeters. `world.json` also has smaller `trees` and `palms` arrays. The dense vegetation is the binary pack, not one mesh per tree in a modeling tool.

`boot.tpk` is a triangle index of 63,729 records. The field names fit a collision or spatial query structure. That use is an assumption. What is verified is that they ship a precomputed triangle index beside the visuals, rather than building physics from scratch at runtime.

### 1.3 Verified look, camera, and controls

Observed in the running world at The Oval, early evening Stanford local time (HUD read 6:12 PM, “Clear · 54°F”):

- Stylized and low-poly. Flat wall colors, simple hip roofs, repeating windows with warm interior light, arcade openings on the quad buildings.
- Ground is large flat color regions: asphalt, pale sidewalk, dark grass, with clumps of stylized grass along edges. Trees are simple canopies on trunks. Lamps and benches are repeated props.
- Sky is a dusk gradient, purple to pink, with a few flat cloud shapes and stars. Distance is softened by fog. The HUD clock and the Open-Meteo request make a day/night cycle likely. The cycle was not switched during inspection, so the lighting system is **inferred from the HUD and the sky, not proven by toggling it**.
- Default camera is third-person, behind and slightly above the character, looking forward. The character stays near the center of the frame.
- A circular minimap sits at the top left and is labeled with the place name (“The Oval / Central Campus”).
- Other students are simple animated characters with name labels. Bikes are separate objects. Interaction prompts float at the bottom (“E Ride”, “T Challenge … to tag”).

Controls, read from the in-game settings panel (keys are rebindable; these are the defaults shown):

| Action | Default |
| --- | --- |
| Forward, back, left, right | W A S D |
| Sprint | Left Shift |
| Jump / climb | Space |
| Get on / off bike | E |
| Call bike | B |
| Next camera view | F |
| Swap shoulder | Q |
| First person | V |
| Open map | M |
| Minimap north-up | Y |
| Show FPS | `` ` `` |
| Chat bubble, leave a note, campus chat, challenge to tag | `/`, N, Enter, T |

Pointer lock is used: the code listens for `pointerlockchange`, and the map UI exits pointer lock when it opens. Mouse-look is the camera’s horizontal control while walking. That matches what a third-person walker needs. Scroll-wheel behavior was not exercised.

Online features that are real and **out of scope** for a zero-backend Penn State build: accounts, campus chat, presence (“on campus now”), tag, notes, and the fountain-hop leaderboard. Those are why `/api/me` exists. A walking simulator does not need them.

### 1.4 What Stanford appears to generate, and what it hand-authors

Verified pipeline, stated without copying it:

1. Take OSM building footprints and names, keyed by way id.
2. Take a USGS 3DEP ground-class point set or DEM and bake a 2 m terrain grid in local meters.
3. Take building-class lidar (class 6) and reduce it per footprint to eave height, max height, median height, roof class, and a quantized roof mesh.
4. Scatter tens of thousands of trees as instances.
5. Assign each building a style index. Most styles are a material recipe (colors, window spacing, roof shape). A minority of landmarks replace the box with hand-authored parts.
6. Ship the result as gzip JSON plus quantized binary arrays. The browser does not parse OSM or GeoTIFF.

Assumption: roads and grass polygons are OSM `highway` and `landuse` features buffered or used as areas. The layer names and OSM attribution support that. The road record layout was not fully decoded, so the exact buffering rules are unknown.

Assumption: windows, lamps, and the player character are procedural or a small set of repeated meshes, because no per-building texture atlas showed up in the network log. `furniture.json` may hold benches and lamps. That file was not fully parsed.

### 1.5 What not to take from Stanford

- Do not copy their JavaScript, style table, landmark part lists, or baked packs. Those are their work. The ideas that are free to reuse are ordinary: OSM footprints, a public-domain DEM, extruded meshes, instancing, and a third-person camera.
- Do not depend on a backend just because they have chat and presence.
- Do not aim at photogrammetry. The look that matches the reference is flat color, a few materials, fog, and warm windows.

---

## 2. Penn State geographic data

University Park’s walkable core is small enough to bake. The developed campus is roughly inside longitude **-77.875 to -77.845** and latitude **40.788 to 40.815** (about 2.5 km east-west and 3.0 km north-south). That box also includes streets of State College, so a campus product should eventually clip to university property. The prototype box below is already inside campus.

Geographic anchor used for samples: **Old Main**, PASDA building number `0001000`.

- Footprint in WGS84, from PASDA: longitude **-77.86325 to -77.86240**, latitude **40.79614 to 40.79679**.
- OSM way [35026793](https://www.openstreetmap.org/way/35026793): `building=university`, `name=Old Main`, `building:levels=6`, `wikidata=Q7084431`. No `height` tag and no `roof:shape` tag on that way at the time of the query.

### 2.1 OpenStreetMap

License: [Open Database License (ODbL)](https://www.openstreetmap.org/copyright), OpenStreetMap Foundation. The project’s own summary, fetched from that page: you may copy, distribute, transmit, and adapt the data if you credit OpenStreetMap and its contributors, and if you distribute an adapted database you do so under the same license. On a map or in a 3D view, show “© OpenStreetMap contributors” and state that the data is under the ODbL.

OSM’s produced-work rules are more permissive for a rendered picture than for the database itself. The safe project practice is: keep the baked GeoJSON or world JSON under ODbL, put `LICENSE` and attribution next to it, and show attribution in the HUD. That costs nothing.

Queries used the OSM map API (`https://api.openstreetmap.org/api/0.6/map`) on 2 December 2026, because the public Overpass endpoint returned HTTP 406 and then connection errors during this session. The campus box was split into four tiles so each request stayed under the map API’s size limit, then features were counted by unique id.

**Old Main block** (south 40.7945, west -77.8685, north 40.8015, east -77.8585):

| Feature | Count |
| --- | ---: |
| Ways of any kind | 2,669 |
| Building ways | 138 |
| Building relations | 7 |
| Named buildings | 107 |
| `height` tag | 4 |
| `building:levels` | 97 |
| Either height or levels | 99 |
| `roof:shape` | 41 |
| `building:part` ways | 125 |
| `natural=tree` nodes | 284 |
| `landuse=grass` | 101 |
| `highway=footway` | 1,524 |
| `highway=steps` | 348 |
| `highway=service` | 88 |
| `highway=cycleway` | 52 |
| `highway=pedestrian` | 16 |

Building values in that block, most common first: `university` 66, `yes` 40, `dormitory` 11, `roof` 6, `house` 5. In the same tight sample, Schwab Auditorium (way 431238086) has `height=12`, and Willard Building (way 431324439) has `building:levels=6`.

Only 4 of 1,524 footways are tagged `indoor`. The footway layer is a real outdoor path network, not interior corridors. It is centerlines, not sidewalk polygons.

**Wider campus-and-town box** (south 40.788, west -77.875, north 40.815, east -77.845):

| Feature | Count |
| --- | ---: |
| Building ways | 2,595 |
| Named | 631 |
| `height` | 6 |
| `building:levels` | 991 |
| Either height or levels | 993 |
| `roof:shape` | 347 |
| Tree nodes | 2,199 |
| `highway=footway` | 6,405 |
| `highway=service` | 1,108 |
| `landuse=grass` | 204 |
| `leisure=pitch` | 100 |
| `natural=wood` | 16 |

Most of the 2,595 buildings are town fabric: `house` 1,228, `yes` 424, `apartments` 190, `garage` 137, then `university` 278 and `dormitory` 60. A University Park product that uses this box unchanged will draw downtown State College. Clip with a campus boundary, or start from the Old Main block and grow by known campus rectangles.

Height coverage is the main OSM gap. Explicit `height` is almost unused (6 ways in the wide box). `building:levels` covers about **38%** of buildings in the wide box and about **70%** in the Old Main block. `roof:shape` is present on about 30% of Old Main-block buildings and about 13% of the wide box. `building:part` is common on campus (125 parts in the small block) and is the right way to get courtyards and wings without drawing them by hand.

OSM does not, in this extract, provide sidewalk materials, curb lines, or a surveyed tree inventory.

### 2.2 PASDA and Penn State OPP

Portal: [Pennsylvania Spatial Data Access](https://www.pasda.psu.edu/). Campus feature service, NAD83 (EPSG:4269), layers dated 202507 or 202605:

[https://mapservices.pasda.psu.edu/server/rest/services/pasda/PSU_Campus/MapServer](https://mapservices.pasda.psu.edu/server/rest/services/pasda/PSU_Campus/MapServer)

Counts from `returnCountOnly` on 2 December 2026:

| Id | Layer | Features |
| ---: | --- | ---: |
| 0 | University Park boundary | 36 |
| 1 | Buildings | 1,287 |
| 2 | Parking | 559 |
| 4 | Planting beds | 3,362 |
| 5 | Roads | 765 |
| 7 | Sidewalks | 3,066 |
| 8 | Crosswalk lines | 491 |
| 9 | Crosswalk polygons | 922 |
| 10 | Miscellaneous paved | 1,706 |
| 11 | Recreation lines | 5,528 |
| 12 | Recreation polygons | 585 |
| 13 | Roof detail lines | 13,344 |
| 14 | Walls | 1,041 |
| 18 | Improvements other than buildings | 144 |
| 24 | Wooded areas | 620 |
| 25 | Turf | 3,942 |

Formats: the service returns JSON, GeoJSON, and PBF. `MaxRecordCount` is 1,000, so a full extract needs paged queries. File downloads of the same layers are zip archives under [https://www.pasda.psu.edu/download/psu_opp/data/](https://www.pasda.psu.edu/download/psu_opp/data/), including `PSU_OPP_Buildings202605.zip` (about 462 KB). Metadata still describes distribution as an Esri feature class; the REST service is the practical free export.

Building attributes that exist: `BLDG_NUM`, `BLDG_NAME`, `BLDG_NAME_`, area, length. There is **no height, levels, or floor field**. The abstract says roof outlines are drawn as if they were on the ground, originally from 1998 planimetric mapping, with CAD converted to polygons in 2004. They are roof plans projected down, which is what a simple extrusion wants, and they are slightly larger than the walls wherever eaves overhang.

The buildings layer reports `HasZ: true`. Old Main’s ring, requested with `returnZ=true`, has a constant Z of about **-0.000038 m** on every vertex. For Old Main, Z is a placeholder, not an elevation and not a height. It was not sampled for all 1,287 buildings. The metadata sentence about roof outlines “on the ground” fits that result.

Sidewalk `MATERIAL` values returned by a distinct-values query: Brick Paver, Bluestone, Rubber, “Samped Concrete” (spelled that way in the service), Wood, Concrete Paver, Concrete, Stone, Asphalt, Flagstone, Granite, Paver, Gravel, Asphalt Paver, Unknown, White Cedar, Concrete Pad, Bituminous, plus a blank and an internal code. Road `CLASS` values seen: blank, `Primary`, and `Ramp 1`. Roads and sidewalks are polygons, which is the piece OSM lacks.

Metadata for the July 2025 buildings extract: [PSU_OPP_Buildings202507.xml](https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=PSU_OPP_Buildings202507.xml).

- Originator: Penn State Office of Physical Plant.
- Access constraints: none.
- Horizontal system: NAD83, Lambert conformal conic (Pennsylvania State Plane style parameters; false easting 1,968,500). The feature service can reproject to WGS84, which is what the Old Main query used.
- Use constraints, as published: the user indemnifies the Commonwealth and the University; the data is “as is,” with warranties disclaimed; the user “is granted permission to translate and add value to the FILES for the use of the FILES on its computer hardware,” and must notify the University annually of customizing or value-adding work.

That sentence does **not** read as a public-website license. It also does not say “public domain,” and this particular record does not include the “classified as Public” line that appears on some other Penn State campus extracts (the Erie buildings metadata mentions PSU Policy AD71). Redistributing PASDA polygons inside a public static site is an open legal question. See risks.

OPP’s own campus-maps page says PASDA carries OPP aerial photos, lidar, and basemap data, and that a separate trees map has surveyed trees with common name, scientific name, DBH, canopy radius, and sample photos: [OPP campus maps](https://d7opp.prod.fbweb.psu.edu/campus-maps). A public feature service for that tree inventory was not located in this pass. Treat individual surveyed trees as “known to exist inside OPP, not yet confirmed as a redistributable download.”

### 2.3 Elevation, lidar, imagery, vegetation

**USGS 3DEP.** The 1-meter DEM collection is public domain. Catalog record: [USGS 1-meter DEM collection](https://data.usgs.gov/datacatalog/data/USGS:77ae0551-c61e-4979-aedd-d797abdcde0e), license `http://www.usa.gov/publicdomain/label/1.0/`. The catalog page states that 3DEP products are public domain. Download is free, with no account, from The National Map. Product notes from USGS: bare-earth elevations in meters, NAVD88, and for the conterminous 1-meter tiles a UTM NAD83 horizontal system. This is the same family of data Stanford’s terrain header cites for Santa Clara County.

A point identify for Old Main against `elevation.nationalmap.gov` returned `NoData` in this session, so a verified ground elevation for Old Main is **not** in hand. Do not invent one. The PoC can be flat. The first sloped terrain pass should clip a real tile and record its vertical datum in the bake metadata, the way a careful pipeline always should.

**Pennsylvania 2019 QL2 lidar.** PASDA hosts county bare-earth mosaics at [LiDAR2019 By County DEM mosaic](https://www.pasda.psu.edu/download/usgs/LiDAR2019/By_County/Bare_Earth_DEM/Mosaic/). `Centre_BE_DEM_mosaic.zip` is about **22 GB**. That file is the wrong download for a prototype. It is bare earth (a DEM), useful for terrain after it is clipped to campus, and it is not a building-height raster. The statewide acquisition notes are on [PA GeoData lidar and imagery](https://pa-geo-data-pennmap.hub.arcgis.com/pages/lidar-and-imagery-build) and the [Pennsylvania lidar timeline](https://www.arcgisserver.oa.pa.gov/EWG/timeline/lidar/index.html).

**Campus lidar.** The same timeline lists a “2022 PSU Campus” collection, vendor Keystone Aerial Surveys, flown 18 March 2025, LAS with up to 5 returns, classes for ground, low/medium/high vegetation, and noise. The class table on that page does **not** list buildings (class 6). PASDA also has a dataset titled “Penn State University Park Campus LiDAR - las 2019” ([dataset 5041](https://www.pasda.psu.edu/uci/DataSummary.aspx?dataset=5041)) whose abstract text says “2017,” and the campus map service has lidar **tile index** layers for 2015, 2017, and 2019. Those indexes are footprints of tiles, not the points. Whether any University Park LAS product includes class 6 was not verified by opening a file. Stanford’s `src: "class6"` approach is the right idea and is **not yet confirmed available** for this campus.

**Imagery.** NAIP 2022 is on PASDA ([NAIP 2022 directory](https://pasda.psu.edu/download/naip/NAIP2022/)). NAIP is a USDA public-domain aerial. Use it as a desktop reference while checking that a footprint landed on the right building. Draping it on the ground would fight the stylized look and would be a large texture.

**Canopy.** NLCD tree-canopy cover for Pennsylvania is on PASDA as a percent raster. It is far coarser than a campus path. OSM tree nodes (284 in the Old Main block, 2,199 in the wide box) are the right first vegetation layer. PASDA’s 620 wooded-area polygons are the right place to add instanced filler trees, if redistribution is cleared. A lidar vegetation class (3, 4, or 5), if the campus LAS is obtainable and licensable, is how Stanford reached tens of thousands of trees. That is a later bake, not the prototype.

### 2.4 Practical conversion path

Do this offline, in Python, once per data refresh. The browser only loads the bake.

1. Choose an origin near Old Main, for example latitude 40.7965, longitude -77.8628.
2. Download OSM for a bbox (map API for the prototype, Overpass or a Geofabrik extract when the area grows).
3. Project to local meters. For a 1 km block, a one-line equirectangular projection is accurate enough for walking:
   - `x = (lon - lon0) * cos(lat0) * 111_320`
   - `z = (lat - lat0) * 110_540`
   Record the origin in the file. Switch to `pyproj` when the bake covers the whole campus, so State Plane and UTM sources land in the same frame.
4. Buildings: use `building:part` where parts exist, and do not also extrude the parent outline. Support relation outer rings and inner rings (courtyards). There are already 7 building relations in the Old Main block.
5. Height, in this order: OSM `height` in meters; else `building:levels` times 3.4 m; else a default by `building` value (`university` about 14 m, `dormitory` about 12 m, `house` about 7 m, `shed`/`garage`/`roof` about 3.5 m). Store a flag for measured versus estimated. Add a roof rise when `roof:shape` is `gabled`, `hipped`, or `pyramidal`.
6. Ground: take `landuse=grass`, `leisure=pitch`, `natural=water`, and `natural=wood` as polygons. Buffer `highway=footway`, `pedestrian`, `cycleway`, and `service` into ribbons (about 2.5 m, 4 m, 2.5 m, and 5 m) with Shapely, then subtract building footprints so paths do not paint floors inside buildings. Roads that are `primary` or `residential` get a wider buffer.
7. Trees: one instance per `natural=tree`. If the node has no height, pick a height from a small random range so they are not identical.
8. Write one gzip JSON file: origin, buildings, ground polygons, tree instances. Integer centimeters for coordinates. The Old Main block will be well under a megabyte.
9. In Three.js, merge extruded meshes by material (limestone, brick, concrete, glass base, roof). Draw trees with `InstancedMesh`.

PASDA enters the same baker later, as an optional input, only after the license question is settled. The swap is: sidewalk and road polygons replace buffered centerlines; turf replaces sparse grass; building names from `BLDG_NAME` fill OSM gaps; wooded polygons receive extra tree instances. Heights still will not come from PASDA.

Lidar heights, when a class-6 or a DSM-minus-DEM source is confirmed, replace step 5 for footprints the raster actually covers. Until then, levels-based heights are honest if the UI does not present them as survey measurements.

---

## 3. Technical architecture

### 3.1 Engines

Versions checked on npm during this research: Three.js **0.187.0** (MIT, copyright 2010–2026 three.js authors), React Three Fiber **9.8.2** (MIT), Babylon.js **9.38.1** (Apache-2.0).

| Approach | Fit for this project | Cost and license | Tradeoff |
| --- | --- | --- | --- |
| **Three.js + Vite + TypeScript** | The closest match to a single canvas, an HTML HUD, instancing, and extruded footprints. | Free. MIT. | Collision, pointer-lock controls, and a follow camera are a few hundred lines we write ourselves. That is smaller than adopting an engine for them. |
| React Three Fiber | Same renderer, if the team wants React for the HUD. | Free. MIT. Adds React. | The frame loop does not benefit from React. A walking camera and merged city meshes fight the component model unless almost all of the world lives in one non-React system anyway. |
| Babylon.js | A stronger built-in character controller, collisions, and asset loaders. | Free. Apache-2.0. | Heavier, and the usual OSM-extrusion examples live in Three.js. Reasonable if the team already knows it. Not required to hit the visual target. |
| PlayCanvas | Game-oriented, engine is open source. | Engine is free. Their hosted editor and cloud assets are a separate product and easy to trip into. | Avoid the hosted editor so the zero-cost rule stays intact. |
| CesiumJS | Real-world scale, terrain streaming. | The library is free. Cesium ion imagery and some terrain services are paid. | Wrong art direction. A globe engine is a poor way to draw a stylized quad at eye level. |
| MapLibre GL | Excellent 2D campus map, fill-extrude buildings. | Free. | No character, no follow camera, no stylized props. Useful later as the “M” overview map, not as the world. |
| A-Frame | Fast to a demo. | Free. | An entity component layer on Three.js that we would outgrow as soon as merging and baking matter. |

**Choice:** Vite + TypeScript + Three.js, with the HUD in plain HTML and CSS. That is the structure visible on the reference site (DOM UI, one WebGL canvas, preloaded static data) and it keeps the stack small. React Three Fiber stays available if a later UI is much more stateful than a settings panel. Do not start there.

Rendering practices that keep a whole campus cheap, and that match the reference look:

- One material per surface type, shared. MeshStandard or even Lambert is enough. The reference is not a PBR showcase.
- Merge static buildings into a handful of geometries. Do not create one `Mesh` per window. Paint windows as a repeating pattern in the material, or as a texture generated in a canvas at startup.
- `InstancedMesh` for trees, lamps, and benches.
- Fog, a gradient sky, and a single directional light plus a hemisphere light. Cast shadows only for the player and nearby props, or skip realtime shadows in the prototype.
- Frustum culling comes free with merged meshes split into tiles. Add tiles when the bake grows past the Old Main block, not before.
- No physics library in the prototype. Reject a move if the new XZ point lies inside a building footprint. That is enough to feel like walking around Old Main.

### 3.2 Procedural geometry versus Blender

Use procedural geometry for everything that is a map feature.

| Asset | How to make it | Why |
| --- | --- | --- |
| Buildings | Extrude OSM rings. Hip and gable roofs from `roof:shape` when present, flat roofs otherwise. | 1,287 PASDA footprints, or 138 in the prototype. Hand modeling does not scale and goes stale when the map is fixed. |
| Terrain | Height grid from a clipped DEM, displaced plane. Flat plane until the DEM clip exists. | Stanford’s own terrain file is a baked grid, not a sculpt. |
| Roads, paths, lawns, water | Polygons from the map, slight Y offset so they z-fight less. | The accuracy is in the polygons. |
| Trees, lamps, benches, the player | A few simple meshes in code, or one CC0 pack. | Ten meshes, instanced. [Kenney](https://kenney.nl/assets) and [Quaternius](https://quaternius.com/) publish CC0 (public-domain) game assets. Read each pack’s license file anyway. |
| Old Main, Pattee, the HUB, Beaver Stadium, the Nittany Lion shrine | Optional later. A style record (colors, window rhythm, roof) first. A custom mesh only if the extruded footprint still reads as the wrong building in a screenshot. | Stanford hand-authors landmarks and generates the rest. Copy that split, not their models. |

Blender is free and is the right tool the day a single landmark needs a custom mesh. It is the wrong tool for the campus. A Blender campus cannot be regenerated when OSM or PASDA updates, and it will not stay geographically aligned.

Minimize hand modeling by:

- Letting `building:part` and `roof:shape` do the work OSM already did.
- Using five materials keyed by `building=*` (university stone, dorm brick, service concrete, house, glass pavilion) plus a short override table for named landmarks.
- Generating the window texture in code from spacing numbers, so a “style” is a JSON row, not a model.
- Adding a landmark mesh only after the extruded version has been looked at in the prototype and rejected.

### 3.3 Asset pipeline

Keep the pipeline as a folder of Python scripts that read public data and write `public/world.json`. No database, no server, no account.

```
OSM XML or GeoJSON
        │
        ▼
  project to local meters
        │
        ├─ buildings → height rules → rings + style id
        ├─ landuse / leisure → ground polygons
        ├─ highway centerlines → buffered ribbons, minus footprints
        └─ tree nodes → instances
        │
        ▼
  world.json.gz   (centimeter integers, ODbL notice, origin, bbox)
        │
        ▼
  Three.js loader → merged meshes, instanced trees, follow camera
```

Suggested files when implementation starts (not created now):

- `tools/fetch_osm.py` — download a bbox and cache the raw XML, so rebuilds are repeatable.
- `tools/bake_world.py` — project, classify, buffer, write JSON.
- `web/` — Vite app that only knows the baked schema.

Dependencies worth allowing, all free, and only when implementation starts: Vite, TypeScript, Three.js, and for the baker Python packages `shapely` and `pyproj`. `rasterio` joins them when a DEM is clipped. Avoid GDAL-heavy workflows until the DEM step. The prototype baker can buffer with Shapely and otherwise use the standard library.

Regeneration is the scalability property. A new OSM download plus `bake_world.py` is how the campus updates. Authors do not push vertex edits.

### 3.4 Hosting

The site is static files: `index.html`, JS, CSS, and `world.json.gz`. No login, no database, no function required.

| Host | What is free | Limit that matters here | Note |
| --- | --- | --- | --- |
| **Cloudflare Pages** | Static requests are unlimited on the free plan. | 20,000 files per site, 25 MiB per file, 500 builds per month. | Best fit. A campus bake is a few files of a few megabytes. Docs: [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [static asset pricing](https://developers.cloudflare.com/pages/functions/pricing/). |
| **GitHub Pages** | Free for a public project site. | Published site ≤ 1 GB. Soft bandwidth about 100 GB per month. | Simplest if the code already lives in a public GitHub repo. Docs: [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Not for a commercial SaaS; a student campus simulator is within the intended use. |

**Choice:** Cloudflare Pages when someone can click through a free Cloudflare account. GitHub Pages otherwise. Both are $0. Do not add a server to serve tiles. Do not use Vercel or Netlify serverless features; they are unnecessary, and their free tiers are the ones that surprise people with limits. A custom domain can wait.

Self-host Inter (SIL Open Font License) or another OFL font inside the site so a Google Fonts request is not required at runtime. Open-Meteo is free for non-commercial use without a key and is optional. The prototype does not need weather.

---

## 4. Proof of concept

### 4.1 The prototype

**One walkable block: Old Main, Schwab Auditorium, and Willard, plus the paths and lawns OSM already has there.**

Bounds: south **40.7945**, west **-77.8685**, north **40.8015**, east **-77.8585**.

Spawn the camera on the lawn in front of Old Main, looking at the building. The success test is geographic, not artistic:

- Old Main, Schwab, and Willard stand in the right places relative to each other, checked against the OSM map and a NAIP or satellite screenshot.
- Old Main is labeled, and it is taller than Schwab (OSM gives Willard and Old Main 6 levels, and Schwab an explicit height of 12 m).
- WASD moves the character. Shift speeds it up. The mouse looks around. The camera stays behind the character. Buildings block walking through them.
- Footway ribbons connect the buildings, so the player walks a path rather than a featureless plane.
- Grass polygons and a few hundred instanced trees read as a quad rather than a parking lot.
- The HUD credits OpenStreetMap. Estimated heights are not described as measurements.
- It loads as static files. Refreshing the page does not call a backend.

Out of the prototype, on purpose: lidar roofs, DEM slope, PASDA sidewalks, bikes, multiplayer, chat, day/night, interior floors, and custom landmark meshes.

If this block feels wrong, the cause will be one of: the projection origin, forgotten inner rings, double-drawing `building:part` and the parent footprint, or footway ribbons that were not clipped out of buildings. Those are baker bugs. They are cheap to fix before any art production.

### 4.2 How it grows to University Park

The prototype’s loader should already accept “a list of buildings and a list of ground polygons,” with no special case for Old Main. Growth is then a larger bake, not a new engine.

1. **More map, same file.** Expand the bbox to the academic core (Pattee, the HUB, East Halls, Pollock, Beaver Stadium). Drop buildings tagged `house`, `garage`, `apartments`, and `shed` unless they fall inside the campus boundary, so State College houses stay out. Re-bake.
2. **Ground quality.** If OPP confirms PASDA redistribution, replace buffered footways with the sidewalk polygons and their material colors, turf with the turf layer, and roads with the road polygons. If they do not, keep buffered OSM and spend time on width and intersection cleanup.
3. **Terrain.** Clip a 3DEP DEM to the bake bounds. Resample to 2 m or 5 m. Store int16 centimeters. Drape polygons on the grid by sampling corner heights. This is the step that makes the walk from College Avenue up to the Mall feel like the real slope.
4. **Tiles.** Split the bake into roughly 250 m squares. Load the square the player is in and the eight around it. Unload the rest. Stanford’s single ~3 km terrain grid shows a campus can also be one mesh; tiles are for when the frame time says so, and for keeping each file small. Beaver Stadium and the arboretum can be tiles that load as the player approaches.
5. **Heights worth trusting.** Prefer a DSM-minus-DEM or class-6 sample per footprint when a free, redistributable lidar product is confirmed. Until then, keep the levels estimate and a per-building override JSON for the dozen buildings people will notice (Old Main tower, Pattee, the library stacks, Beaver Stadium, the Bryce Jordan Center).
6. **Landmarks as data, not as a new art pipeline.** A JSON style override (wall color, roof color, window spacing, roof shape) fixes most “that does not look like the HUB” reactions. Commission a mesh only for a building that is still wrong after that.
7. **Trees.** OSM points first. Wooded-area polygons get a deterministic scatter (seeded, so it does not change every bake) if that layer can be shipped. Lidar vegetation points replace the scatter if a campus LAS is usable.
8. **Camera and movement, in the order players feel them.** Third person, then shoulder swap, then first person. Those are the three modes labeled in the reference settings. Jump and a run speed are enough movement. Bikes and other modes wait until walking is solid.
9. **Map overlay.** An “M” view can be a top-down camera of the same meshes, or a MapLibre map of the same GeoJSON. Either stays static and free.

The ceiling of this design is “all of University Park, regenerated from source,” not “every room.” Interiors, true CAD roofs, and surveyed individual trees are optional layers with the same instancing and tiling rules. They are not a different architecture.

A rough size check: Stanford represents about 1,100 buildings, a 3 km terrain grid, 32,000 trees, and roof meshes in about 2.4 MB compressed. University Park’s 1,287 buildings and a similar terrain grid land in the same order of magnitude. Hosting limits above are not the constraint. License and height quality are.

---

## 5. Tradeoffs

| Decision | Upside | Cost |
| --- | --- | --- |
| OSM as the shipped database | ODbL is clear. Names, levels, parts, and footways are already good around Old Main. Anyone can rebuild. | Sidewalks are centerlines. Heights are sparse. A loose bbox includes the town. |
| Hold PASDA out of the public bake | Avoids publishing data whose use text talks about “your computer hardware” and an annual notice. | The first version’s paths and lawns are less accurate than OPP’s polygons, and building names depend on OSM (107 named of 138 in the prototype block, which is already strong). |
| Extrude, don’t model | The campus can be regenerated. One person can maintain it. | Roofs are simple. Old Main will read as a massing model until a style override or a later mesh. |
| Flat ground in the prototype | Removes DEM tooling from the critical path. The Mall is gentle enough that a walking test is still valid. | The slope from College Avenue to central campus is missing, so it is not yet a fair test of terrain streaming. |
| Three.js instead of Babylon or Cesium | Matches the reference architecture, stays small, no paid terrain service. | We write the character controller. |
| No backend | Meets the cost and scope rules. Static hosting is enough. | No shared presence, chat, or saved account. Local storage can remember a character color later. |
| Quantized JSON instead of a custom binary pack on day one | Easier to debug. Gzip already makes it small. | A binary pack like a terrain grid of int16s is worth adding at the DEM step, for the grid only. |

---

## 6. Unresolved questions

1. **PASDA redistribution.** Does OPP allow a public website to ship geometries derived from the University Park buildings, sidewalks, roads, turf, and wooded-area layers, with attribution? The published use text does not answer this. Ask John Richendrfer (contact listed on the buildings metadata) or Data Commons before those files are committed. The annual-notice sentence also needs a plain reading from them if the project customizes the data.
2. **Surveyed trees.** The OPP trees map (species, DBH, canopy radius) was not found as a bulk download with a license. It would replace random canopy sizes.
3. **Class 6 or a campus DSM.** Which University Park LAS product, if any, classifies buildings, and what is its license? The 2019 county mosaic is bare earth and about 22 GB. The 2025 campus flight’s published class list includes vegetation and omits buildings. Confirm before anyone writes a lidar baker.
4. **Ground elevation.** A 3DEP point query at Old Main returned no data in this session. The first DEM clip should record the actual NAVD88 value at the origin.
5. **Campus boundary for clipping OSM.** PASDA boundary layer has 36 polygons and the same license question. An alternative is a hand-drawn bbox list that the team maintains, which is legally easy and a bit tedious.
6. **Overpass reliability.** This session’s Overpass calls failed (HTTP 406, then connection failures). The OSM map API worked for small tiles. The baker should try Overpass and fall back to tiled map-API downloads, and should cache the raw extract.
7. **Stanford day/night.** The HUD showed local time and live weather under a dusk sky. The settings panel was not used to change time of day, so a user-facing time slider was not verified. Their Open-Meteo request is verified.
8. **`boot.tpk` and `furniture.json`.** Headers and sizes are verified. The exact runtime use (collision versus search, benches versus something else) was not confirmed by watching those systems in isolation.
9. **Three.js revision on the reference site.** The library is Three.js. The revision number in the minified build was not extracted.
10. **Building Z campus-wide.** Only Old Main was sampled. Its Z is ~0. A second sample (for example Beaver Stadium or a parking deck) would confirm Z is unused everywhere.
11. **Indoor and covered paths.** Almost none of the Old Main-block footways are tagged indoor. A later, larger extract should be checked again so the baker does not pave building interiors where indoor mapping is dense (Pattee is the likely place).

---

## 7. Implementation risks

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| Shipping PASDA without a clear license | The use text is narrower than “open data.” | OSM only in the public repo until OPP answers. |
| ODbL share-alike | The baked world is a derived database. | Ship it under ODbL, with attribution in the HUD and a `LICENSE` file. |
| Copying the reference | Their packs and landmark styles are not open. | Use OSM, 3DEP, and CC0 props. Write the baker and the renderer. |
| Double geometry from `building` plus `building:part` | 125 parts already exist in the small block. Extruding both makes solid blobs. | Render parts instead of the parent when parts exist. |
| Courtyard holes | 7 building relations in the prototype block. | Bake inner rings as holes in the Three.js shape. |
| Height fiction | A 6-level default times 3.4 m is not Old Main’s surveyed height. | Store `heightSource: "levels" \| "tag" \| "default"`. Don’t present estimates as measurements. |
| Town buildings in a campus box | 1,228 houses in the wide OSM box. | Clip to campus, or filter `building` values. |
| Footway ribbons through buildings | Centerlines end at doors and sometimes cross footprints. | Difference the ribbons with footprints. |
| Z-fighting | Paths, grass, and roads share a plane. | Offset by a centimeter per layer, or use `polygonOffset`. |
| Too many draw calls | One mesh per building and per window will stall a laptop once the campus is in. | Merge by material. Instance trees. Tile only when a frame budget says so. |
| DEM download size | The county mosaic is ~22 GB. | Clip a tile from The National Map, or gdalwarp a window. Never commit the county file. |
| Lidar that cannot see roofs | A bare-earth DEM cannot produce building height. | Keep the levels fallback until a DSM or class-6 source is verified. |
| Scope creep into a backend | Chat and presence are how a static project becomes a paid or fragile one. | Local-only. No accounts. |
| Stale map | OSM and PASDA change. | Cache the raw extract, bake from the cache, and write the retrieval date into `world.json`. |

---

## 8. Sources

Stanford, observed 1–2 December 2026:

- [https://stanfordsimulator.com/](https://stanfordsimulator.com/)
- [https://stanfordsimulator.com/data/pack/manifest.json?v=c4fe8831bd](https://stanfordsimulator.com/data/pack/manifest.json?v=c4fe8831bd)
- [https://stanfordsimulator.com/data/pack/world.json.gz?v=c4fe8831bd](https://stanfordsimulator.com/data/pack/world.json.gz?v=c4fe8831bd)
- Terrain, trees, roofs, and boot packs under the same `/data/pack/` path and version.
- OpenStreetMap way used as a cross-check: [https://www.openstreetmap.org/way/26249523](https://www.openstreetmap.org/way/26249523)

OpenStreetMap:

- [Copyright and ODbL summary](https://www.openstreetmap.org/copyright)
- [building key](https://wiki.openstreetmap.org/wiki/Key:building)
- Map API extracts for the Old Main block and the four-tile campus box, 2 December 2026.
- Old Main: [way 35026793](https://www.openstreetmap.org/way/35026793)

Penn State and Pennsylvania:

- [PSU_Campus MapServer](https://mapservices.pasda.psu.edu/server/rest/services/pasda/PSU_Campus/MapServer)
- [Buildings layer](https://mapservices.pasda.psu.edu/server/rest/services/pasda/PSU_Campus/MapServer/1)
- [Sidewalks layer](https://mapservices.pasda.psu.edu/server/rest/services/pasda/PSU_Campus/MapServer/7)
- [Roads layer](https://mapservices.pasda.psu.edu/server/rest/services/pasda/PSU_Campus/MapServer/5)
- [Buildings metadata, 202507](https://www.pasda.psu.edu/uci/FullMetadataDisplay.aspx?file=PSU_OPP_Buildings202507.xml)
- [Data summary, buildings](https://www.pasda.psu.edu/uci/DataSummary.aspx?dataset=5001)
- [OPP download directory](https://www.pasda.psu.edu/download/psu_opp/data/)
- [OPP campus maps, including the trees description](https://d7opp.prod.fbweb.psu.edu/campus-maps)
- [2019 county bare-earth DEM mosaics](https://www.pasda.psu.edu/download/usgs/LiDAR2019/By_County/Bare_Earth_DEM/Mosaic/)
- [Campus lidar dataset 5041](https://www.pasda.psu.edu/uci/DataSummary.aspx?dataset=5041)
- [PA GeoData lidar and imagery](https://pa-geo-data-pennmap.hub.arcgis.com/pages/lidar-and-imagery-build)
- [Pennsylvania lidar timeline](https://www.arcgisserver.oa.pa.gov/EWG/timeline/lidar/index.html)
- [NAIP 2022 on PASDA](https://pasda.psu.edu/download/naip/NAIP2022/)

Elevation and engines:

- [USGS 3DEP 1-meter DEM catalog record](https://data.usgs.gov/datacatalog/data/USGS:77ae0551-c61e-4979-aedd-d797abdcde0e) (public domain)
- [USGS elevation download FAQ](https://www.usgs.gov/faqs/what-types-elevation-datasets-are-available-what-formats-do-they-come-and-where-can-i-download)
- [Three.js license](https://raw.githubusercontent.com/mrdoob/three.js/dev/LICENSE)
- [Babylon.js license](https://raw.githubusercontent.com/BabylonJS/Babylon.js/master/license.md)
- npm latest, this research date: `three@0.187.0`, `@react-three/fiber@9.8.2`, `babylonjs@9.38.1`

Hosting:

- [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- [Cloudflare Pages static asset pricing](https://developers.cloudflare.com/pages/functions/pricing/)
- [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

CC0 prop sources, for when a character or lamp is needed: [Kenney](https://kenney.nl/assets), [Quaternius](https://quaternius.com/). Confirm the license file inside the specific pack.
