from __future__ import annotations

import argparse
import sys

from .bake_terrain import bake_terrain
from .bake_world import bake_region
from .config import DERIVED_DIR, PUBLIC_DATA_DIR, load_config
from .fetch_osm import fetch_region
from .fetch_psu_gis import fetch_all as fetch_psu_gis
from .merge_psu_gis import merge as merge_psu_gis
from .bake_props import bake_props
from .roof_details import bake as bake_roof_details
from .wall_passages import run as run_wall_passages
from .config import CACHE_DIR
from .fetch_terrain import fetch_terrain
from .preview import render_preview


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m tools.geo",
        description="Penn State Simulator geographic pipeline",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_fetch = sub.add_parser("fetch", help="Download and cache OSM data")
    p_fetch.add_argument("--region", default=None)
    p_fetch.add_argument("--force", action="store_true")
    p_fetch.add_argument("--method", choices=["auto", "overpass", "map-api"], default="auto")

    p_bake = sub.add_parser("bake", help="Bake cached OSM into world.json")
    p_bake.add_argument("--region", default=None)
    p_bake.add_argument("--offline", action="store_true")

    p_preview = sub.add_parser("preview", help="Render top-down HTML/SVG preview")
    p_preview.add_argument("--region", default=None)

    p_tfetch = sub.add_parser("terrain-fetch", help="Download/cache USGS 3DEP DEM clip")
    p_tfetch.add_argument("--region", default=None)
    p_tfetch.add_argument("--force", action="store_true")

    p_tbake = sub.add_parser("terrain-bake", help="Bake terrain.bin/json from DEM cache")
    p_tbake.add_argument("--region", default=None)
    p_tbake.add_argument("--offline", action="store_true")
    p_tbake.add_argument("--spacing", type=float, default=2.0)
    p_tbake.add_argument(
        "--reference",
        type=float,
        default=None,
        help="Force referenceElevationMeters (preserve prior vertical zero)",
    )
    p_tbake.add_argument(
        "--continuity-from",
        default=None,
        help="Prior terrain.json whose overlapping cells are copied for continuity",
    )

    p_gis = sub.add_parser("gis-fetch", help="Download/cache Penn State OPP GIS layers (PASDA)")
    p_gis.add_argument("--region", default=None)

    p_gmerge = sub.add_parser("gis-merge", help="Classify cached PSU GIS into public/data/gis-surfaces.json")
    p_gmerge.add_argument("--region", default=None)

    p_props = sub.add_parser("props", help="Bake OSM bollards and bike parking into public/data/osm-props.json")
    p_props.add_argument("--region", default=None)
    p_roof = sub.add_parser("roof-details", help="Bake OPP rooftop equipment into public/data/roof-details.json")
    p_roof.add_argument("--region", default=None)
    sub.add_parser("wall-passages", help="Cut openings in OPP site walls where mapped ways pass through (gis-surfaces.json, in place)")

    p_all = sub.add_parser("all", help="fetch + bake + preview (+ terrain if available)")
    p_all.add_argument("--region", default=None)
    p_all.add_argument("--force", action="store_true")
    p_all.add_argument("--method", choices=["auto", "overpass", "map-api"], default="auto")
    p_all.add_argument("--offline", action="store_true", help="Skip network; bake from cache only")
    p_all.add_argument("--skip-terrain", action="store_true")

    args = parser.parse_args(argv)
    config = load_config()
    region_id = getattr(args, "region", None) or config.default_region_id

    if args.command == "fetch":
        fetch_region(region_id, force=args.force, method=args.method)
        return 0
    if args.command == "bake":
        bake_region(region_id, offline=args.offline)
        return 0
    if args.command == "preview":
        world = PUBLIC_DATA_DIR / "world.json"
        out = DERIVED_DIR / f"{region_id}.preview.html"
        render_preview(world, out)
        return 0
    if args.command == "gis-fetch":
        b = config.region(region_id).bbox
        fetch_psu_gis(region_id, {"south": b.south, "west": b.west, "north": b.north, "east": b.east}, CACHE_DIR)
        return 0
    if args.command == "props":
        print(bake_props(region_id))
        return 0
    if args.command == "wall-passages":
        print(run_wall_passages())
        return 0
    if args.command == "roof-details":
        print(bake_roof_details(region_id))
        return 0
    if args.command == "gis-merge":
        r = merge_psu_gis(region_id)
        print({k: v for k, v in r.items() if k != "buildingsAdded"})
        for b in r["buildingsAdded"]:
            print("  +", b)
        return 0
    if args.command == "terrain-fetch":
        fetch_terrain(region_id, force=args.force)
        return 0
    if args.command == "terrain-bake":
        bake_terrain(
            region_id,
            offline=args.offline,
            spacing_m=args.spacing,
            reference_elevation_meters=args.reference,
            continuity_from=args.continuity_from,
        )
        return 0
    if args.command == "all":
        if not args.offline:
            fetch_region(region_id, force=args.force, method=args.method)
            if not args.skip_terrain:
                fetch_terrain(region_id, force=args.force)
        bake_region(region_id, offline=True)
        if not args.skip_terrain:
            bake_terrain(region_id, offline=True)
        render_preview(PUBLIC_DATA_DIR / "world.json", DERIVED_DIR / f"{region_id}.preview.html")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
