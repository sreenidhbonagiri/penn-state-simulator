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
- **Campus LiDAR** (PASDA dataset 5045, 2022): not downloaded. It is in PA State Plane, US feet, and is marked "planning purposes only". Its use constraints also ask for annual notification. It is the candidate source for building and canopy heights.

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
