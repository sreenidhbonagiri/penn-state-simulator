# Geographic data attribution

`world.json` is derived from OpenStreetMap data.

- © OpenStreetMap contributors
- License: [Open Database License (ODbL)](https://www.openstreetmap.org/copyright)
- Building heights may be estimated from OSM tags (`height`, `building:levels`, or building type defaults) and are **not** surveyed measurements.

`osm-props.json` (bollards and bike parking) is derived from the same OSM data under the same terms.

If you redistribute this derived database, do so under ODbL and keep this attribution.

## Penn State OPP planimetric data

`gis-surfaces.json` is derived from Penn State Office of Physical Plant GIS layers. They were obtained through PASDA (Pennsylvania Spatial Data Access) from the `PSU_Campus` MapServer, using layers dated 2025-07 and 2026-05.

- It covers roads, parking, walks, curbs, courts, tracks, markings, planting beds, woods and some building outlines.
- The data is provided as is. Penn State OPP's use constraints allow translating and adding value for use on the user's own hardware, and ask for annual notice of customizing work.
- Public redistribution is not clearly granted, so confirm it with OPP before publishing a build that includes this file.
- `world.json` contains no OPP-derived features.
- `roof-details.json` (rooftop equipment footprints) is derived from the same service's roof detail lines (layer 13) and carries the same terms. Its heights are assigned by footprint size, not measured. Deleting it leaves flat roofs bare.

## Penn State OPP campus LiDAR

Its recreation details (`facilities`: nets, goals, hoops, fences, stands), the outdoor pool and the lots rebuilt from stall stripes come from the same OPP layers. The 2025 PASDA campus imagery was viewed only to check their positions. It is not included in the app and is not fetched by it.

`lidar-heights.json` holds measured building roof heights, tree heights and crown positions. They are derived from the Penn State Office of Physical Plant 2022 campus LiDAR (PASDA dataset 5045, flown by Woolpert in April 2022).

- The data is provided as is, for planning purposes only.
- Penn State asks to be notified annually of customizing work.
- Public redistribution is not clearly granted, so confirm it with OPP before publishing a build that includes this file. Deleting it restores the estimated heights.
