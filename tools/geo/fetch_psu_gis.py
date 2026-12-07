"""Fetch Penn State OPP planimetric GIS layers (PASDA ArcGIS MapServer) into the offline cache.

Network is used only by this command; baking reads the cache. Each layer is
queried as GeoJSON in pages of up to 2000 features, clipped to the region's
bounding box by an envelope filter, and requested in EPSG:4326 (the service is
NAD83, wkid 4269; the server applies its default datum transformation).

Output: data/cache/psu_gis/<region>/<layer_key>.geojson plus meta.json with the
fetch time, service URL, layer names (which carry their edit date, e.g. 202605)
and feature counts.
"""

from __future__ import annotations

import json
import ssl
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import certifi

SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())

SERVICE = "https://imagery.pasda.psu.edu/ArcGIS/rest/services/pasda/PSU_Campus/MapServer"

# layer id -> cache key. Stone Valley, LiDAR tile indexes and the schedulable
# locations layer are not used.
LAYERS: dict[int, str] = {
    0: "boundary",
    1: "buildings",
    2: "parking",
    3: "parking_stripes",
    4: "planting_beds",
    5: "roads",
    7: "sidewalks",
    8: "crosswalk_lines",
    9: "crosswalks",
    10: "misc_paved",
    11: "recreation_lines",
    12: "recreation",
    13: "roof_lines",
    14: "walls",
    17: "lidar_index_2019",
    18: "improvements",
    24: "wooded",
    25: "turf",
}

PAGE = 2000
USER_AGENT = "penn-state-simulator-geo-pipeline/1.0"


def _get(url: str, params: dict[str, str]) -> dict:
    q = urllib.parse.urlencode(params)
    req = urllib.request.Request(f"{url}?{q}", headers={"User-Agent": USER_AGENT})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=90, context=SSL_CONTEXT) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception:  # noqa: BLE001 - retry transient network errors
            if attempt == 3:
                raise
            time.sleep(2 + attempt * 3)
    raise RuntimeError("unreachable")


def fetch_layer(layer: int, bbox: dict[str, float]) -> tuple[list[dict], str]:
    info = _get(f"{SERVICE}/{layer}", {"f": "json"})
    envelope = f"{bbox['west']},{bbox['south']},{bbox['east']},{bbox['north']}"
    feats: list[dict] = []
    offset = 0
    while True:
        page = _get(
            f"{SERVICE}/{layer}/query",
            {
                "where": "1=1",
                "geometry": envelope,
                "geometryType": "esriGeometryEnvelope",
                "inSR": "4326",
                "spatialRel": "esriSpatialRelIntersects",
                "outFields": "*",
                "outSR": "4326",
                "returnGeometry": "true",
                "orderByFields": "OBJECTID",
                "resultOffset": str(offset),
                "resultRecordCount": str(PAGE),
                "f": "geojson",
            },
        )
        got = page.get("features") or []
        feats.extend(got)
        exceeded = page.get("exceededTransferLimit") or (page.get("properties") or {}).get("exceededTransferLimit")
        if not got or (len(got) < PAGE and not exceeded):
            break
        offset += len(got)
    # Deduplicate by OBJECTID (pages can overlap if the service reorders).
    seen: set = set()
    unique = []
    for f in feats:
        oid = (f.get("properties") or {}).get("OBJECTID", f.get("id"))
        if oid in seen:
            continue
        seen.add(oid)
        unique.append(f)
    return unique, info.get("name", str(layer))


def fetch_all(region_id: str, bbox: dict[str, float], out_root: Path) -> dict:
    out = out_root / "psu_gis" / region_id
    out.mkdir(parents=True, exist_ok=True)
    meta = {
        "service": SERVICE,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "region": region_id,
        "bbox": bbox,
        "outSR": 4326,
        "layers": {},
    }
    for layer, key in LAYERS.items():
        feats, name = fetch_layer(layer, bbox)
        (out / f"{key}.geojson").write_text(
            json.dumps({"type": "FeatureCollection", "features": feats}), encoding="utf-8"
        )
        meta["layers"][key] = {"id": layer, "name": name, "count": len(feats)}
        print(f"  {layer:>2} {key:<18} {len(feats):>6}  ({name})")
    (out / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta
