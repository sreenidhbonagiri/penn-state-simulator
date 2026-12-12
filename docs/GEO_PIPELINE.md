# Geographic data pipeline (Phase 2)

Offline OpenStreetMap acquisition and bake for Penn State University Park. Phase 3+ loads `public/data/world.json` into `CampusWorld`. Phase 4 adds USGS 3DEP terrain as `public/data/terrain.json` + `terrain.bin`. The pipeline remains offline-only after the first OSM/DEM acquisition. The Phase 1 sandbox remains available via `?env=sandbox`.

**Active committed dataset:** `public/data/` currently holds a bake of region **`hub-creamery-pilot`**. A clean clone can run the app from those files immediately. Rebuilding requires local OSM and DEM inputs under `data/cache/` (gitignored); newly fetched inputs may produce different bytes from the original bake.

## Coordinate system

| Axis | Meaning |
| --- | --- |
| +X | East |
| +Y | Up |
| -Z | North |
| 1 unit | 1 meter |

Geographic origin (near Old Main): **lat 40.7965, lon -77.8628**.

Projection: **EPSG:32618** (WGS 84 / UTM zone 18N), stored as local offsets from that origin via `pyproj`.

## Regions

Configured in `tools/geo/regions.json`.

| Region id | Bounds (S / W / N / E) | Role |
| --- | --- | --- |
| `old-main-block` | 40.7945 / -77.8685 / **40.8015** / -77.8585 | Pipeline **default** (`defaultRegionId`). Kept for comparison. |
| `hub-creamery-pilot` | 40.7945 / -77.8685 / **40.8048** / -77.8585 | **Committed** `public/data/` dataset (north bump to Berkey Creamery). |
| `campus-core` | 40.788 / -77.875 / 40.815 / -77.845 | Larger future expansion box. |

**Important:** commands without `--region` use `defaultRegionId` → **`old-main-block`** and write into `public/data/`, which **overwrites** the active Creamery dataset. Pass `--region hub-creamery-pilot` (and the terrain flags below) when rebuilding the committed world.

## Setup

```bash
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r tools/requirements.txt
```

## Commands

```bash
# Download + cache OSM (network once), bake world.json, write preview
# WARNING: no --region → old-main-block → overwrites public/data/
python -m tools.geo all --method map-api

# Or step by step (still defaults to old-main-block)
python -m tools.geo fetch --method map-api
python -m tools.geo bake --offline
python -m tools.geo preview
```

npm wrappers (use the project venv’s Python if available):

```bash
npm run geo:all
npm run geo:fetch
npm run geo:bake
npm run geo:preview
```

### Cache and offline rebuild

- Raw OSM XML: `data/cache/<region>.osm.xml`
- Fetch metadata: `data/cache/<region>.meta.json`
- Pretty bake: `data/derived/<region>.world.json`
- App-facing compact bake: `public/data/world.json`
- Preview: `data/derived/<region>.preview.html` (+ `.svg`)

`bake --offline` rebuilds entirely from the cache with no network access.

Fetch tries Overpass first in `auto` mode, then falls back to the OSM map API. Prefer `--method map-api` when Overpass is rate-limiting.

## Height rules

1. Explicit OSM `height` / `building:height` (meters or feet)
2. Else `building:levels` × 3.4 m (configurable)
3. Else default by `building=*` type

Each building records `heightSource`: `explicit` | `levels` | `building_type`. Estimated heights must not be presented as surveyed.

## Building parts

When `building:part` geometries fall inside a named outline, parts are extruded later and the parent outline is kept with `suppressExtrusion: true` so names/landmarks survive without a double solid.

Courtyard holes on multipolygons and polygons with inner rings are preserved as `footprint.holes`.

## Path widths (fallbacks)

| Tag | Default width |
| --- | ---: |
| footway / cycleway | 2.5 m |
| pedestrian | 4.0 m |
| service | 5.0 m |
| residential / unclassified | 7.0 m |
| primary | 12.0 m |

Explicit `width` / `est_width` tags override defaults. Centerlines are buffered and differenced against building footprints.

## Penn State OPP GIS (PASDA)

Ground surfaces come from Penn State Office of Physical Plant planimetric
layers on PASDA's `PSU_Campus` MapServer. They are fetched once into the
gitignored cache and baked offline. The browser never calls the service.

```bash
.venv/bin/python -m tools.geo gis-fetch --region main-campus   # network: ~37 MB GeoJSON into data/cache/psu_gis/
.venv/bin/python -m tools.geo gis-merge --region main-campus   # offline: writes public/data/gis-surfaces.json
```

- **Service:** `https://imagery.pasda.psu.edu/ArcGIS/rest/services/pasda/PSU_Campus/MapServer`. It is MapServer 11.4, NAD83 (wkid 4269), with a maximum of 2,000 records per page. Layer names carry their edit date (202605, or 202507 for stripes and recreation).
- **Fetching:**
  - Pages use `resultOffset` with `orderByFields=OBJECTID` and are deduplicated by OBJECTID.
  - Geometry comes back with `outSR=4326`, then is projected to local metres with the same UTM 18N transform as OSM.
  - Multipart polygons and holes are kept.
- **Layers used:** boundary, buildings, parking, parking stripes, planting beds, roads, sidewalks, crosswalk lines and polygons, misc paved, recreation polygons and lines, walls, wooded and turf. Roof detail lines and the LiDAR tile indexes are cached but not used yet.
- **Classes** (`CLASS_ORDER` in `merge_psu_gis.py`, from low to high precedence):
  - land cover (wood, bed, sports grass, dirt, sand)
  - gravel and sports surfaces (turf, tracks, courts)
  - parking and roads
  - walks by material (concrete, asphalt, pavers, brick, steps)
  - water, curbs, paint
- **Rendering** (`GisSurfaces.ts`): each class sits on its own lift band plus a per-class rank, so overlaps never z-fight.
  - Polygons are conformed to the terrain cell by cell (`createConformedPolygonGeometry`), so the ground never pokes through.
  - Curbs are raised 0.14 m and have side faces.
  - Paint lines are 0.10–0.15 m quads draped on the surface below.
- **Replacing OSM ribbons:** an OSM road or path is not drawn when at least 50% of its ribbon lies on PSU pavement (`suppress`).
- **Building footprints:** OSM footprints stay primary (IoU 0.88 against the official footprints). Official buildings with no OSM overlap (less than 20%) are added as `psu:` buildings in `gis-surfaces.json`. They get type-based heights because OPP has no height field.
- **Licensing:**
  - The OPP metadata provides the data as is. It allows the user to translate and add value to the files for use on its own hardware, and requires annual notice to the University of customizing work.
  - Public redistribution is **not** clearly granted (see RESEARCH.md §2.2).
  - For that reason every PSU-derived feature lives only in `public/data/gis-surfaces.json`, and `world.json` stays a pure ODbL OSM bake. Deleting that one file restores the OSM-only ground. Confirm with OPP before publishing a build that includes it.
- **Located props:**
  - Blue-light emergency phones come from OPP "Improvements" points and go into `gis-surfaces.json` (`points`).
  - OSM bollards and bike parking are baked by `.venv/bin/python -m tools.geo props --region main-campus` into `public/data/osm-props.json` (ODbL).
  - Site walls are drawn from the `walls` outlines, with heights taken from the terrain (see `src/world/campus/SiteWalls.ts`).
- **Recreation and parking** (`tools/geo/facilities.py`, written to `gis-surfaces.json` as `facilities`):
  - Equipment (nets, goals, hoops, uprights) is placed at regulation positions on the OPP court and field lines (layer `L-SITE-SPRT-STRP`, by `SPORT`). Soccer goals sit on the open side of each goal-area or penalty-area box, whether OPP drew it as one polyline or as separate lines.
  - Fences run round the OPP tennis surfaces and the outdoor pool deck, with gate gaps where walks meet them. Stands come from the Jeffrey Field bleacher lines (`L-SITE-SPRT-BLCH`).
  - The outdoor pool basin becomes a `pool` surface (level water, lanes and coping drawn by `RecreationFacilities.ts`).
  - Lots missing from the OPP parking layer are rebuilt from painted stall stripes that lie on no paved polygon (`"s": "stripes"`).
  - Every placement was checked against the 2025 PASDA imagery (desktop only, never shipped). Rule placements the imagery shows absent are listed in `NOT_PRESENT` and `ROOFTOP_STALLS`.
  - `?facilities=0` leaves all of this out for side-by-side checks.
### Campus LiDAR (PASDA dataset 5045)

Building and tree heights come from the Penn State OPP 2022 campus LiDAR (Woolpert, flown April 2022).

- **Source:** `https://www.pasda.psu.edu/download/psu_opp/2022Orthophotos/LIDAR/las/`, 278 tiles of 2,500 ft. The 16 tiles over the terrain bounds are about 7.1 GB.
  - Tile names are YMax/100 followed by XMin/100, in feet.
  - Campus tiles: rows 2300, 2325, 2350 and 2375; columns 19325, 19350, 19375 and 19400.
- **Format:** LAS 1.4, point format 6. Coordinates are NAD83(2011) / Pennsylvania North (US feet, EPSG 6563), with NAVD88 heights in US feet.
  - Classes: 1 unclassified, 2 ground, 3–5 vegetation, 6 building, 7 and 18 noise.
  - Density is about 18 points per m².
- **Binning** (`tools/geo/lidar_grid.py`, numpy and pyproj only):
  - Each tile is projected to local metres. There is no datum shift, which matches the OPP layers.
  - Points are binned into 1 m grids over the terrain bounds: mean ground, and the highest building, vegetation and unclassified returns.
  - The script is run with `python -I` because tiles are downloaded files. Each tile is deleted after binning, so only one is on disk at a time.
- **Checks:**
  - LiDAR ground sits 5 cm (median) above the USGS 3DEP terrain.
  - Building returns match the footprints at IoU 0.81, and the best shift is 0.5 m, under one cell.
- **Deriving** (`tools/geo/lidar_derive.py`) writes `public/data/lidar-heights.json`:
  - **Buildings:** the median building return inside the outline (shrunk by 0.6 m), above the base the simulator uses. Coverage must be at least 30 %.
  - **Mapped OSM trees:** the highest canopy within 3 m, plus a crown radius.
  - **Every other crown:** local maxima of the smoothed canopy height model, at least 4 m tall. The search window grows with height (5, 7 and 9 m).
    - Tallest crowns are kept first. A crown within half its radius (at least 2.5 m) of one already kept is dropped, which removes flat-crown ties.
    - A crown centred over pavement, courts or a roof keeps its trunk at the nearest free point within 3 m. If there is none, it is dropped: street trees overhang walks and kerbs.

```bash
# per tile (network, then offline), deleting each LAS afterwards
curl -sS --fail -C - -o TILES/<name>.las https://www.pasda.psu.edu/download/psu_opp/2022Orthophotos/LIDAR/las/<name>.las
.venv/bin/python -I tools/geo/lidar_grid.py SCRATCH/acc.npz TILES/<name>.las </dev/null && rm TILES/<name>.las
.venv/bin/python -I tools/geo/lidar_derive.py SCRATCH/acc.npz SCRATCH/report.json </dev/null
```

- **Runtime** (`src/data/lidarHeights.ts`, applied at the start of `createCampusWorld`):
  - Measured roofs replace the storey and type estimates.
  - Hand-built landmarks and their parts keep their modelled heights, as do `building=roof` canopies.
  - Mapped trees take their measured height and crown.
  - Every other crown becomes a tree, except on roofs and paving. Inside the survey bounds these replace the procedural woods filler.
  - Measured trees are sized so the crown top meets the surveyed height and the crown spans the measured width (0.75–1.35× the species shape). Crowns start at least 3 m up (30 % of the height for small trees), clear of a walker and the follow camera.
  - Beyond the full vegetation range (160 m), crowns switch to an 80-triangle stand-in that shares the instance data.
  - `?lidar=0` loads the estimated heights, for side-by-side checks.
- **Licensing:** the data is marked "planning purposes only", carries the same annual-notification clause as the OPP layers, and has no clear redistribution grant. The derived file therefore stays separate, like `gis-surfaces.json`: deleting it restores the estimated heights.

## TypeScript

- Types: `src/data/WorldData.ts`
- Loader/validation: `src/data/loadWorldData.ts` (`validateWorldData`, `loadWorldData`)

Consumed at runtime by `CampusWorld` / `TerrainSampler`.


## Terrain (Phase 4)

Source: **USGS 3DEP 1-meter DEM**, project `PA_Northcentral_2019_B19` (public domain).

```bash
# Defaults to old-main-block (overwrites public/data/ terrain)
python -m tools.geo terrain-fetch
python -m tools.geo terrain-bake --offline
```

Outputs:

- Cache mosaic: `data/cache/terrain/<region>/<region>.3dep.1m.32618.tif`
- App assets: `public/data/terrain.json`, `public/data/terrain.bin`
- Derived meta: `data/derived/<region>.terrain.json`

Local Y is absolute NAVD88 elevation minus the documented reference elevation at the geographic origin. Encoding is little-endian Int16 centimeters.

`terrain-bake` supports:

- `--reference <meters>` — lock `referenceElevationMeters` (preserve vertical zero)
- `--continuity-from <path/to/terrain.json>` — copy overlapping Int16-cm cells from a prior bake (expects sibling `terrain.bin` next to that JSON)

Note: `python -m tools.geo all` does **not** forward `--reference` or `--continuity-from`; use explicit `bake` + `terrain-bake` for continuity-preserving rebuilds.

## hub-creamery-pilot rebuild

Use this recipe to reproduce the committed Creamery world and terrain from pilot inputs. A clean clone can **run** without these steps; rebuild only when you need to regenerate `public/data/`.

### 1. Extract baseline terrain (without switching branches)

The Creamery terrain bake locks the Old Main vertical zero and copies shared lattice samples from the pre-pilot `old-main-block` terrain at commit **`2544d4d`**. Extract both files into a **separate** directory so you do not overwrite active `public/data/`:

```bash
mkdir -p data/cache/backup-old-main-block-public
git show 2544d4d:public/data/terrain.json > data/cache/backup-old-main-block-public/terrain.json
git show 2544d4d:public/data/terrain.bin  > data/cache/backup-old-main-block-public/terrain.bin
```

`--continuity-from` points at the JSON; the baker loads the sibling `terrain.bin` automatically.

### 2. Offline Creamery bake (exact commands)

Requires cached OSM + DEM for the pilot region:

- `data/cache/hub-creamery-pilot.osm.xml`
- `data/cache/terrain/hub-creamery-pilot/` (3DEP mosaic)

If those inputs are missing, fetch once (network), then bake offline:

```bash
python -m tools.geo fetch --region hub-creamery-pilot --method map-api
python -m tools.geo terrain-fetch --region hub-creamery-pilot
```

Offline rebuild matching the committed continuity metadata:

```bash
python -m tools.geo bake --region hub-creamery-pilot --offline
python -m tools.geo terrain-bake --region hub-creamery-pilot --offline \
  --reference 355.01727294921875 \
  --continuity-from data/cache/backup-old-main-block-public/terrain.json
python -m tools.geo preview --region hub-creamery-pilot
```

| Flag | Why |
| --- | --- |
| `--region hub-creamery-pilot` | Avoid defaulting to `old-main-block` and wiping the active dataset with the smaller box |
| `--reference 355.01727294921875` | Lock the same vertical zero as the Old Main bake (live DEM origin sample can drift by centimeters) |
| `--continuity-from …/terrain.json` | Copy overlapping 2 m Int16-cm cells so shared ground matches the baseline terrain |

### 3. Reproducibility notes

- **Run without rebuild:** committed `public/data/{world.json,terrain.json,terrain.bin}` are enough.
- **Byte-identical rebuild:** needs the original OSM XML and DEM mosaic used for the pilot; caches are gitignored. A fresh Overpass/map-API or USGS fetch may yield **different bytes** even with the same region bounds and continuity flags.
- **`old-main-block` comparison:** leave `defaultRegionId` alone; bake that region intentionally when you want the smaller box (knowing it overwrites `public/data/` unless you copy outputs elsewhere first).

## Campus façades, pitched roofs and street signs

The detailed renderer keeps the existing campus snapshot. `CampusDesigns.ts` selects building finishes, window spacing and glazed wall sections by name, mapped ID or use. Related buildings share estimates. Window rows describe what is visible on the exterior, which can differ from the interior storey count. Hand-built landmarks and parking decks keep their own systems. Recheck the wall indices for Smeal, Pegula and Schwab after replacing any of those footprints.

The visual references include [University Park housing](https://liveon.psu.edu/university-park/housing-areas), [the East Halls renovation](https://www.mackeymitchell.com/projects/east-halls/), [Burrowes](https://www.psu.edu/news/campus-life/story/burrowes-building-back-business), [Sackett](https://www.psu.edu/news/administration/story/plan-advances-additions-renovation-sackett-building), [Stuckeman](https://arts.psu.edu/facilities/stuckeman-family-building/) and [the Palmer Museum](https://www.psu.edu/news/palmer-museum-art/story/palmer-museum-arts-new-building-pairs-art-and-nature). The photos are references only. The game generates its own materials and geometry.

The existing roof bake also runs `tools/geo/pitched_roofs.py`. It requires Shapely 2.1 or newer. To rebuild from the cached OPP roof lines and the two shipped footprint datasets, run the following from the repository root.

```sh
.venv/bin/python -c 'from tools.geo.roof_details import bake; print(bake("main-campus"))'
```

The optional `pitches` entries in `roof-details.json` store finish, rise in metres, XYZ vertices relative to the eave height and triangle indices. The bake triangulates inward offsets and retains holes. The roof pitch, dormer spacing and portal dimensions are estimates. The player still collides with the original walls. The `roofgear=0` comparison switch skips the file including pitched surfaces.

[The Curtin and Shortlidge intersection photo](https://www.psu.edu/news/university-police-and-public-safety/story/upps-reminds-community-required-911-addressing-mail) guides the street blades. The names and directions come from roads sharing a mapped node. Post positions are estimated on available verges and may differ from the physical signs. A single texture and mesh cover the whole network.
