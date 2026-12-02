# Geographic data pipeline (Phase 2)

Offline OpenStreetMap acquisition and bake for Penn State University Park. Phase 3+ loads `public/data/world.json` into `CampusWorld`. Phase 4 adds USGS 3DEP terrain as `public/data/terrain.json` + `terrain.bin`. The pipeline remains offline-only after the first OSM/DEM acquisition. The Phase 1 sandbox remains available via `?env=sandbox`.

## Coordinate system

| Axis | Meaning |
| --- | --- |
| +X | East |
| +Y | Up |
| -Z | North |
| 1 unit | 1 meter |

Geographic origin (near Old Main): **lat 40.7965, lon -77.8628**.

Projection: **EPSG:32618** (WGS 84 / UTM zone 18N), stored as local offsets from that origin via `pyproj`.

## Default region

`old-main-block` from `tools/geo/regions.json`:

- South 40.7945, West -77.8685, North 40.8015, East -77.8585

A larger `campus-core` region is defined for later expansion without rewriting the pipeline.

## Setup

```bash
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r tools/requirements.txt
```

## Commands

```bash
# Download + cache OSM (network once), bake world.json, write preview
python -m tools.geo all --method map-api

# Or step by step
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

## PASDA

Not used. Redistribution for OPP campus layers is not cleared; see RESEARCH.md.

## TypeScript

- Types: `src/data/WorldData.ts`
- Loader/validation: `src/data/loadWorldData.ts` (`validateWorldData`, `loadWorldData`)

Consumed at runtime by `CampusWorld` / `TerrainSampler`.


## Terrain (Phase 4)

Source: **USGS 3DEP 1-meter DEM**, project `PA_Northcentral_2019_B19` (public domain).

```bash
python -m tools.geo terrain-fetch          # COG window download (not full county tiles)
python -m tools.geo terrain-bake --offline # 2 m Int16-cm local grid
```

Outputs:

- Cache mosaic: `data/cache/terrain/<region>/<region>.3dep.1m.32618.tif`
- App assets: `public/data/terrain.json`, `public/data/terrain.bin`
- Derived meta: `data/derived/<region>.terrain.json`

Local Y is absolute NAVD88 elevation minus the documented reference elevation at the geographic origin (~355.02 m). Encoding is little-endian Int16 centimeters.
