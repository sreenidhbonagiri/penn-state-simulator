from __future__ import annotations

import argparse
import json
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import certifi

from .config import CACHE_DIR, BBox, ensure_dirs, load_config
from .osm_parse import OsmData, merge_osm_data, parse_osm_xml

USER_AGENT = "penn-state-simulator-geo/0.2 (offline campus bake; educational)"
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
MAP_API = "https://api.openstreetmap.org/api/0.6/map"
SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())


def _overpass_query(bbox: BBox, campus_relation_id: int | None = None) -> str:
    bb = bbox.as_overpass()
    campus = f"  relation({campus_relation_id});\n" if campus_relation_id else ""
    return f"""
[out:xml][timeout:180];
(
  way["building"]({bb});
  way["building:part"]({bb});
  relation["building"]({bb});
  relation["type"="multipolygon"]["building"]({bb});
  way["highway"]({bb});
  way["footway"]({bb});
  way["sidewalk"]({bb});
  node["natural"="tree"]({bb});
  way["natural"="wood"]({bb});
  way["landuse"="forest"]({bb});
  way["landuse"="grass"]({bb});
  way["landuse"="flowerbed"]({bb});
  way["leisure"="garden"]({bb});
  way["leisure"="park"]({bb});
  way["leisure"="pitch"]({bb});
  way["natural"="water"]({bb});
  // Named points of interest (e.g. the Berkey Creamery shop node) for landmarks.
  node["name"]["shop"]({bb});
  node["name"]["amenity"]({bb});
  node["name"]["tourism"]({bb});
{campus});
(._;>;);
out meta;
""".strip()


def _http_get(url: str, *, timeout: float = 120.0, data: bytes | None = None) -> bytes:
    req = urllib.request.Request(
        url,
        data=data,
        headers={"User-Agent": USER_AGENT},
        method="POST" if data is not None else "GET",
    )
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CONTEXT) as resp:
        return resp.read()


def fetch_overpass(bbox: BBox, *, retries: int = 3, campus_relation_id: int | None = None) -> bytes:
    query = _overpass_query(bbox, campus_relation_id)
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_error: Exception | None = None
    for endpoint in OVERPASS_ENDPOINTS:
        for attempt in range(1, retries + 1):
            try:
                payload = _http_get(endpoint, data=body, timeout=180.0)
                head = payload[:4000]
                # Some mirrors answer 200 with an HTML error page; never cache that.
                if b"<osm" not in head or b"runtime error" in head or b"<html" in head:
                    raise RuntimeError(f"not OSM data ({len(payload)} bytes)")
                return payload
            except Exception as exc:  # noqa: BLE001 - network resilience
                last_error = exc
                sleep_s = min(30, attempt * 4)
                print(
                    f"[fetch] Overpass failed ({endpoint}, attempt {attempt}/{retries}): {exc}",
                    file=sys.stderr,
                )
                time.sleep(sleep_s)
    raise RuntimeError(f"Overpass fetch failed: {last_error}")


def _tile_bboxes(bbox: BBox, cols: int = 2, rows: int = 2) -> list[BBox]:
    tiles: list[BBox] = []
    dlon = (bbox.east - bbox.west) / cols
    dlat = (bbox.north - bbox.south) / rows
    for i in range(cols):
        for j in range(rows):
            tiles.append(
                BBox(
                    south=bbox.south + j * dlat,
                    west=bbox.west + i * dlon,
                    north=bbox.south + (j + 1) * dlat,
                    east=bbox.west + (i + 1) * dlon,
                )
            )
    return tiles


def fetch_map_api_tiled(bbox: BBox) -> OsmData:
    # Old Main block fits in one map-api call; keep tiling for larger regions.
    span = max(bbox.east - bbox.west, bbox.north - bbox.south)
    cols = 1 if span < 0.02 else 2
    rows = 1 if span < 0.02 else 2
    parts: list[OsmData] = []
    for index, tile in enumerate(_tile_bboxes(bbox, cols, rows), start=1):
        url = f"{MAP_API}?bbox={tile.as_map_api()}"
        print(f"[fetch] map-api tile {index}: {url}")
        for attempt in range(1, 4):
            try:
                xml_bytes = _http_get(url, timeout=120.0)
                parts.append(parse_osm_xml(xml_bytes, from_file=False))
                break
            except Exception as exc:  # noqa: BLE001
                if attempt == 3:
                    raise
                print(f"[fetch] map-api retry {attempt}: {exc}", file=sys.stderr)
                time.sleep(attempt * 3)
        time.sleep(1.0)
    return merge_osm_data(parts)


def cache_paths(region_id: str) -> tuple[Path, Path]:
    ensure_dirs()
    xml_path = CACHE_DIR / f"{region_id}.osm.xml"
    meta_path = CACHE_DIR / f"{region_id}.meta.json"
    return xml_path, meta_path


def save_cache(region_id: str, xml_bytes: bytes, meta: dict) -> Path:
    xml_path, meta_path = cache_paths(region_id)
    xml_path.write_bytes(xml_bytes)
    meta_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return xml_path


def load_cache(region_id: str) -> tuple[Path, dict]:
    xml_path, meta_path = cache_paths(region_id)
    if not xml_path.exists():
        raise FileNotFoundError(
            f"No cached OSM extract for '{region_id}' at {xml_path}. Run fetch first."
        )
    meta = {}
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    return xml_path, meta


def fetch_region(region_id: str | None = None, *, force: bool = False, method: str = "auto") -> Path:
    config = load_config()
    region = config.region(region_id)
    xml_path, meta_path = cache_paths(region.id)
    if xml_path.exists() and not force:
        print(f"[fetch] Using cache {xml_path}")
        return xml_path

    retrieved_at = datetime.now(timezone.utc).isoformat()
    used_method = method
    xml_bytes: bytes | None = None

    if method in {"auto", "overpass"}:
        try:
            print(f"[fetch] Trying Overpass for region {region.id} ...")
            xml_bytes = fetch_overpass(region.bbox, campus_relation_id=region.campus_relation_id)
            used_method = "overpass"
        except Exception as exc:  # noqa: BLE001
            if method == "overpass":
                raise
            print(f"[fetch] Overpass unavailable ({exc}); falling back to map API")

    if xml_bytes is None:
        print(f"[fetch] Using OSM map API for region {region.id} ...")
        osm = fetch_map_api_tiled(region.bbox)
        # Serialize merged OSM back to XML for a stable cache artifact.
        xml_bytes = _osm_data_to_xml(osm)
        used_method = "map-api"

    meta = {
        "regionId": region.id,
        "bbox": {
            "south": region.bbox.south,
            "west": region.bbox.west,
            "north": region.bbox.north,
            "east": region.bbox.east,
        },
        "retrievedAt": retrieved_at,
        "method": used_method,
        "attribution": "© OpenStreetMap contributors",
        "license": "ODbL",
        "bytes": len(xml_bytes),
    }
    path = save_cache(region.id, xml_bytes, meta)
    print(f"[fetch] Wrote {path} ({len(xml_bytes)} bytes) via {used_method}")
    print(f"[fetch] Meta {meta_path}")
    return path


def _osm_data_to_xml(data: OsmData) -> bytes:
    import xml.etree.ElementTree as ET

    root = ET.Element("osm", {"version": "0.6", "generator": USER_AGENT})
    for node in data.nodes.values():
        el = ET.SubElement(
            root,
            "node",
            {
                "id": str(node.id),
                "lon": str(node.lon),
                "lat": str(node.lat),
                "version": "1",
            },
        )
        for k, v in node.tags.items():
            ET.SubElement(el, "tag", {"k": k, "v": v})
    for way in data.ways.values():
        el = ET.SubElement(root, "way", {"id": str(way.id), "version": "1"})
        for nid in way.node_ids:
            ET.SubElement(el, "nd", {"ref": str(nid)})
        for k, v in way.tags.items():
            ET.SubElement(el, "tag", {"k": k, "v": v})
    for rel in data.relations.values():
        el = ET.SubElement(root, "relation", {"id": str(rel.id), "version": "1"})
        for member in rel.members:
            ET.SubElement(
                el,
                "member",
                {"type": member.type, "ref": str(member.ref), "role": member.role},
            )
        for k, v in rel.tags.items():
            ET.SubElement(el, "tag", {"k": k, "v": v})
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Download and cache OSM data for a region.")
    parser.add_argument("--region", default=None, help="Region id from regions.json")
    parser.add_argument("--force", action="store_true", help="Re-download even if cache exists")
    parser.add_argument(
        "--method",
        choices=["auto", "overpass", "map-api"],
        default="auto",
        help="Acquisition method",
    )
    args = parser.parse_args(argv)
    fetch_region(args.region, force=args.force, method=args.method)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
