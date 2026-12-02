"""Acquire USGS 3DEP 1 m DEM windows for a region (COG range requests)."""

from __future__ import annotations

import json
import ssl
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import certifi
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.merge import merge
from rasterio.transform import from_bounds
from rasterio.warp import calculate_default_transform, reproject, transform_bounds

from .config import CACHE_DIR, load_config


# Official USGS 3DEP 1 m tiles covering the Old Main block (PA_Northcentral_2019_B19).
# Discovered via TNM Access API; public domain.
DEFAULT_TILE_URLS = [
    "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/PA_Northcentral_2019_B19/TIFF/USGS_1M_18_x25y453_PA_Northcentral_2019_B19.tif",
    "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/PA_Northcentral_2019_B19/TIFF/USGS_1M_18_x25y452_PA_Northcentral_2019_B19.tif",
    "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/PA_Northcentral_2019_B19/TIFF/USGS_1M_17_x76y453_PA_Northcentral_2019_B19.tif",
]

SOURCE_NODATA = -999999.0


def terrain_cache_dir(region_id: str) -> Path:
    path = CACHE_DIR / "terrain" / region_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def source_mosaic_path(region_id: str) -> Path:
    return terrain_cache_dir(region_id) / f"{region_id}.3dep.1m.32618.tif"


def source_meta_path(region_id: str) -> Path:
    return terrain_cache_dir(region_id) / f"{region_id}.3dep.meta.json"


def _ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context(cafile=certifi.where())


def search_tnm_1m_dem(west: float, south: float, east: float, north: float) -> list[dict[str, Any]]:
    params = (
        "datasets=Digital%20Elevation%20Model%20(DEM)%201%20meter"
        f"&bbox={west}%2C{south}%2C{east}%2C{north}"
        "&bboxType=extent&max=25&prodFormats=GeoTIFF"
    )
    url = f"https://tnmaccess.nationalmap.gov/api/v1/products?{params}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "penn-state-simulator/0.1 (educational terrain bake)"},
    )
    with urllib.request.urlopen(req, timeout=180, context=_ssl_context()) as response:
        payload = json.loads(response.read().decode("utf-8"))
    return list(payload.get("items") or [])


def fetch_terrain(
    region_id: str | None = None,
    *,
    force: bool = False,
    buffer_degrees: float = 0.0008,
) -> Path:
    """
    Clip USGS 3DEP 1 m DEM tiles into a local EPSG:32618 GeoTIFF cache.

    Uses HTTPS range requests against Cloud-Optimized GeoTIFFs — does not download
    full ~300 MB county tiles.
    """
    config = load_config()
    region = config.region(region_id)
    out = source_mosaic_path(region.id)
    meta_out = source_meta_path(region.id)
    if out.exists() and meta_out.exists() and not force:
        print(f"[terrain] using cached mosaic {out}")
        return out

    bbox = region.bbox
    west = bbox.west - buffer_degrees
    south = bbox.south - buffer_degrees
    east = bbox.east + buffer_degrees
    north = bbox.north + buffer_degrees

    print("[terrain] searching TNM Access for 1 m DEM products…")
    try:
        items = search_tnm_1m_dem(west, south, east, north)
        tile_urls = [
            str(item["downloadURL"])
            for item in items
            if item.get("downloadURL") and str(item.get("format", "")).lower() == "geotiff"
        ]
        if not tile_urls:
            tile_urls = list(DEFAULT_TILE_URLS)
            print("[terrain] TNM search empty; falling back to known PA_Northcentral_2019_B19 tiles")
        else:
            print(f"[terrain] TNM returned {len(tile_urls)} GeoTIFF product(s)")
    except Exception as exc:  # noqa: BLE001
        print(f"[terrain] TNM search failed ({exc}); using known tile URLs")
        tile_urls = list(DEFAULT_TILE_URLS)

    cache = terrain_cache_dir(region.id)
    clip_paths: list[Path] = []
    tile_notes: list[dict[str, Any]] = []

    for url in tile_urls:
        vsi = f"/vsicurl/{url}"
        name = url.rsplit("/", 1)[-1]
        print(f"[terrain] windowing {name}")
        with rasterio.open(vsi) as src:
            left, bottom, right, top = transform_bounds(
                "EPSG:4326",
                src.crs,
                west,
                south,
                east,
                north,
                densify_pts=21,
            )
            pad = 40.0
            left, bottom, right, top = left - pad, bottom - pad, right + pad, top + pad
            window = rasterio.windows.from_bounds(left, bottom, right, top, transform=src.transform)
            window = window.intersection(rasterio.windows.Window(0, 0, src.width, src.height))
            if window.width <= 1 or window.height <= 1:
                print(f"[terrain] skip (no overlap): {name}")
                continue
            data = src.read(1, window=window)
            transform = src.window_transform(window)
            clip_path = cache / f"clip-{src.crs.to_epsg()}-{name}"
            profile = src.profile.copy()
            profile.update(
                height=int(data.shape[0]),
                width=int(data.shape[1]),
                transform=transform,
                compress="deflate",
            )
            with rasterio.open(clip_path, "w", **profile) as dst:
                dst.write(data, 1)
            clip_paths.append(clip_path)
            tile_notes.append(
                {
                    "url": url,
                    "name": name,
                    "nativeCrs": str(src.crs),
                    "nativeResolutionMeters": list(src.res),
                    "nodata": src.nodata,
                    "windowWidth": int(window.width),
                    "windowHeight": int(window.height),
                }
            )

    if not clip_paths:
        raise RuntimeError(
            "USGS 3DEP terrain acquisition failed: no overlapping 1 m tiles for this region. "
            "Keeping flat-ground behavior until a DEM clip is available."
        )

    target_crs = f"EPSG:{config.epsg}"
    warped_paths: list[Path] = []
    for clip_path in clip_paths:
        with rasterio.open(clip_path) as src:
            dst_transform, dst_width, dst_height = calculate_default_transform(
                src.crs,
                target_crs,
                src.width,
                src.height,
                *src.bounds,
                resolution=1.0,
            )
            destination = np.full((dst_height, dst_width), SOURCE_NODATA, dtype=np.float32)
            reproject(
                source=rasterio.band(src, 1),
                destination=destination,
                src_transform=src.transform,
                src_crs=src.crs,
                dst_transform=dst_transform,
                dst_crs=target_crs,
                src_nodata=src.nodata if src.nodata is not None else SOURCE_NODATA,
                dst_nodata=SOURCE_NODATA,
                resampling=Resampling.bilinear,
            )
            warped = Path(str(clip_path) + f".{config.epsg}.tif")
            profile = src.profile.copy()
            profile.update(
                crs=target_crs,
                transform=dst_transform,
                width=dst_width,
                height=dst_height,
                nodata=SOURCE_NODATA,
                dtype="float32",
                compress="deflate",
            )
            with rasterio.open(warped, "w", **profile) as dst:
                dst.write(destination, 1)
            warped_paths.append(warped)

    sources = [rasterio.open(path) for path in warped_paths]
    try:
        mosaic, mosaic_transform = merge(sources, nodata=SOURCE_NODATA)
    finally:
        for src in sources:
            src.close()

    profile = {
        "driver": "GTiff",
        "height": mosaic.shape[1],
        "width": mosaic.shape[2],
        "count": 1,
        "dtype": "float32",
        "crs": target_crs,
        "transform": mosaic_transform,
        "nodata": SOURCE_NODATA,
        "compress": "deflate",
    }
    with rasterio.open(out, "w", **profile) as dst:
        dst.write(mosaic[0], 1)

    meta = {
        "regionId": region.id,
        "acquiredAt": datetime.now(timezone.utc).isoformat(),
        "bboxWgs84": {"west": west, "south": south, "east": east, "north": north},
        "targetCrs": target_crs,
        "nativeResolutionMeters": 1.0,
        "verticalDatum": "NAVD88 (as published with USGS 3DEP 1 m DEM / PA_Northcentral_2019_B19)",
        "units": "meters",
        "nodata": SOURCE_NODATA,
        "license": "US Government work / USGS public domain",
        "licenseUrl": "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits",
        "catalog": "https://data.usgs.gov/datacatalog/data/USGS:77ae0551-c61e-4979-aedd-d797abdcde0e",
        "program": "USGS 3DEP",
        "project": "PA_Northcentral_2019_B19",
        "tiles": tile_notes,
        "mosaicPath": str(out.relative_to(CACHE_DIR)),
        "serviceNote": (
            "Source tiles were clipped via COG range requests. "
            "Do not redistribute fabricated elevation if acquisition fails."
        ),
    }
    meta_out.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(f"[terrain] wrote mosaic {out} ({out.stat().st_size / 1e6:.2f} MB)")
    return out
