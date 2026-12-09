"""Bake a local-meter Int16 centimeter height grid from the cached 3DEP mosaic."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject

from .config import DERIVED_DIR, PUBLIC_DATA_DIR, ensure_dirs, load_config
from .fetch_terrain import SOURCE_NODATA, fetch_terrain, source_meta_path, source_mosaic_path
from .project import LocalProjector
from .terrain_codec import GRADIENT, encode_gradient, read_terrain_cm

TERRAIN_SCHEMA_VERSION = 1
DEFAULT_SPACING_M = 2.0
QUANTIZATION_M = 0.01


def _apply_continuity_seed(
    cm: np.ndarray,
    *,
    min_x: float,
    min_z: float,
    spacing_m: float,
    seed_meta_path: Path,
) -> int:
    """Copy overlapping Int16-cm cells from a prior bake so shared ground matches exactly."""
    seed_meta = json.loads(seed_meta_path.read_text(encoding="utf-8"))
    seed_bin = seed_meta_path.with_name(seed_meta["files"]["heights"])
    if not seed_bin.exists():
        # Prefer sibling terrain.bin next to terrain.json (public-style layout).
        seed_bin = seed_meta_path.with_name("terrain.bin")
    seed = read_terrain_cm(seed_meta, seed_bin)
    seed_spacing = float(seed_meta["spacingMeters"])
    if abs(seed_spacing - spacing_m) > 1e-9:
        raise ValueError(
            f"Continuity seed spacing {seed_spacing} != bake spacing {spacing_m}"
        )
    seed_ox = float(seed_meta["originLocal"]["x"])
    seed_oz = float(seed_meta["originLocal"]["z"])
    copied = 0
    height, width = cm.shape
    for row in range(height):
        z = min_z + row * spacing_m
        seed_row = int(round((z - seed_oz) / seed_spacing))
        if seed_row < 0 or seed_row >= seed.shape[0]:
            continue
        for col in range(width):
            x = min_x + col * spacing_m
            seed_col = int(round((x - seed_ox) / seed_spacing))
            if seed_col < 0 or seed_col >= seed.shape[1]:
                continue
            # Require exact snapped alignment on the shared 2 m lattice.
            if abs((seed_ox + seed_col * seed_spacing) - x) > 1e-6:
                continue
            if abs((seed_oz + seed_row * seed_spacing) - z) > 1e-6:
                continue
            cm[row, col] = seed[seed_row, seed_col]
            copied += 1
    return copied


def bake_terrain(
    region_id: str | None = None,
    *,
    offline: bool = False,
    spacing_m: float = DEFAULT_SPACING_M,
    pad_meters: float = 40.0,
    reference_elevation_meters: float | None = None,
    continuity_from: str | Path | None = None,
) -> dict[str, Any]:
    config = load_config()
    region = config.region(region_id)
    ensure_dirs()

    mosaic = source_mosaic_path(region.id)
    if not mosaic.exists():
        if offline:
            raise FileNotFoundError(
                f"Missing terrain cache {mosaic}. Run `python -m tools.geo terrain-fetch` first."
            )
        fetch_terrain(region.id)

    source_meta = json.loads(source_meta_path(region.id).read_text(encoding="utf-8"))
    projector = LocalProjector.create(config.epsg, config.origin_lon, config.origin_lat)

    bbox = region.bbox
    corners = [
        (bbox.west, bbox.south),
        (bbox.east, bbox.south),
        (bbox.west, bbox.north),
        (bbox.east, bbox.north),
    ]
    local_corners = [projector.lonlat_to_local(lon, lat) for lon, lat in corners]
    min_x = min(x for x, _ in local_corners) - pad_meters
    max_x = max(x for x, _ in local_corners) + pad_meters
    min_z = min(z for _, z in local_corners) - pad_meters
    max_z = max(z for _, z in local_corners) + pad_meters

    # Snap to spacing so regeneration is stable.
    min_x = np.floor(min_x / spacing_m) * spacing_m
    min_z = np.floor(min_z / spacing_m) * spacing_m
    max_x = np.ceil(max_x / spacing_m) * spacing_m
    max_z = np.ceil(max_z / spacing_m) * spacing_m

    width = int(round((max_x - min_x) / spacing_m)) + 1
    height = int(round((max_z - min_z) / spacing_m)) + 1

    # Destination grid in UTM: row 0 = north (min local z), col 0 = west (min local x).
    # northing decreases as local z increases.
    west_easting = projector.origin_easting + min_x
    north_northing = projector.origin_northing - min_z
    # from_origin expects top-left; top is north => max northing = origin_northing - min_z
    # But as rows increase we go south, so pixel height is +spacing in local z = -spacing in northing.
    dst_transform = from_origin(west_easting, north_northing, spacing_m, spacing_m)

    absolute = np.full((height, width), np.nan, dtype=np.float32)
    with rasterio.open(mosaic) as src:
        reproject(
            source=rasterio.band(src, 1),
            destination=absolute,
            src_transform=src.transform,
            src_crs=src.crs,
            dst_transform=dst_transform,
            dst_crs=src.crs,
            src_nodata=src.nodata if src.nodata is not None else SOURCE_NODATA,
            dst_nodata=np.nan,
            resampling=Resampling.bilinear,
        )
        origin_sample = list(
            src.sample([(projector.origin_easting, projector.origin_northing)])
        )[0][0]

    valid = np.isfinite(absolute)
    if not np.any(valid):
        raise RuntimeError("Terrain bake produced no valid elevation samples.")

    if reference_elevation_meters is not None:
        # Preserve a prior region's vertical zero (e.g. old-main-block continuity).
        reference = float(reference_elevation_meters)
    elif not np.isfinite(origin_sample) or origin_sample == SOURCE_NODATA:
        # Fall back to bilinear sample from absolute grid at (0,0) local.
        ox = int(round((0.0 - min_x) / spacing_m))
        oz = int(round((0.0 - min_z) / spacing_m))
        ox = min(max(ox, 0), width - 1)
        oz = min(max(oz, 0), height - 1)
        reference = float(absolute[oz, ox])
        if not np.isfinite(reference):
            reference = float(np.nanmean(absolute))
    else:
        reference = float(origin_sample)

    filled = absolute.copy()
    if not valid.all():
        filled[~valid] = reference

    local = filled - reference
    cm = np.rint(local / QUANTIZATION_M).astype(np.int16)
    if int(cm.min()) <= -32768 or int(cm.max()) >= 32767:
        raise RuntimeError("Elevation range exceeds Int16 centimeter encoding.")

    continuity_copied = 0
    if continuity_from is not None:
        continuity_copied = _apply_continuity_seed(
            cm,
            min_x=float(min_x),
            min_z=float(min_z),
            spacing_m=spacing_m,
            seed_meta_path=Path(continuity_from),
        )
        # Keep absolute float debug grid consistent with seeded cm values.
        filled = reference + cm.astype(np.float32) * QUANTIZATION_M
        local = filled - reference

    meta: dict[str, Any] = {
        "version": TERRAIN_SCHEMA_VERSION,
        "schema": "terrain-grid-v1",
        "regionId": region.id,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "encoding": "int16_cm",
        # terrain.bin holds gradient-predictor residuals (see terrain_codec.py).
        "predictor": GRADIENT,
        "quantizationMeters": QUANTIZATION_M,
        "maxQuantErrorMeters": QUANTIZATION_M / 2.0,
        "spacingMeters": spacing_m,
        "width": width,
        "height": height,
        "originLocal": {"x": float(min_x), "z": float(min_z)},
        "boundsLocal": {
            "minX": float(min_x),
            "maxX": float(max_x),
            "minZ": float(min_z),
            "maxZ": float(max_z),
        },
        "rowAxis": "+Z south (row index increases with +Z)",
        "colAxis": "+X east (column index increases with +X)",
        "referenceElevationMeters": reference,
        "referencePoint": {
            "lat": config.origin_lat,
            "lon": config.origin_lon,
            "name": config.origin_name,
        },
        "continuity": (
            {
                "from": str(continuity_from),
                "copiedCells": continuity_copied,
            }
            if continuity_from is not None
            else None
        ),
        "absoluteElevationRangeMeters": {
            "min": float(np.nanmin(absolute)),
            "max": float(np.nanmax(absolute)),
        },
        "localElevationRangeMeters": {
            "min": float(local.min()),
            "max": float(local.max()),
        },
        "validFraction": float(valid.mean()),
        "nodataPolicy": "filled_with_reference_elevation",
        "projection": {
            "epsg": config.epsg,
            "name": "WGS 84 / UTM zone 18N",
            "originEasting": projector.origin_easting,
            "originNorthing": projector.origin_northing,
        },
        "verticalDatum": source_meta.get(
            "verticalDatum",
            "NAVD88 (USGS 3DEP 1 m DEM)",
        ),
        "units": "meters",
        "source": {
            "program": source_meta.get("program", "USGS 3DEP"),
            "project": source_meta.get("project"),
            "license": source_meta.get("license"),
            "licenseUrl": source_meta.get("licenseUrl"),
            "catalog": source_meta.get("catalog"),
            "acquiredAt": source_meta.get("acquiredAt"),
            "nativeResolutionMeters": source_meta.get("nativeResolutionMeters", 1.0),
            "resampledToMeters": spacing_m,
            "resampling": "bilinear",
            "tiles": [t.get("name") for t in source_meta.get("tiles", [])],
            "cacheMosaic": source_meta.get("mosaicPath"),
        },
        "files": {
            "heights": "terrain.bin",
            "byteOrder": "little-endian",
            "dtype": "int16",
            "layout": "row-major (z, x)",
            "predictor": "residual r = v - left - up + upleft (zero padding)",
        },
        "attribution": {
            "text": "Elevation: USGS 3DEP",
            "url": "https://www.usgs.gov/3d-elevation-program",
        },
    }

    public_bin = PUBLIC_DATA_DIR / "terrain.bin"
    public_meta = PUBLIC_DATA_DIR / "terrain.json"
    derived_meta = DERIVED_DIR / f"{region.id}.terrain.json"
    public_bin.write_bytes(encode_gradient(cm).astype("<i2").tobytes(order="C"))
    public_meta.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    derived_meta.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    # Also cache absolute float grid for debugging / deterministic tests.
    abs_path = DERIVED_DIR / f"{region.id}.terrain.absolute.f32.bin"
    abs_path.write_bytes(filled.astype("<f4").tobytes(order="C"))

    cont = (
        f", continuityCells={continuity_copied}"
        if continuity_from is not None
        else ""
    )
    print(
        f"[terrain] baked {width}x{height} @ {spacing_m} m → {public_bin} "
        f"({public_bin.stat().st_size} bytes), local Y [{meta['localElevationRangeMeters']['min']:.2f}, "
        f"{meta['localElevationRangeMeters']['max']:.2f}] m, ref={reference:.3f} m{cont}"
    )
    return meta
