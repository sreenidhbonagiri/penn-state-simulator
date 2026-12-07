"""Bake located street props from the cached OSM extract (offline).

Writes public/data/osm-props.json: bollards (barrier=bollard/block) and bike
parking (amenity=bicycle_parking, node or way centroid) in local metres. The
file is ODbL like world.json. Procedural lamps/benches/bins are not here: they
are placed along paths at runtime because no campus inventory exists.
"""

from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from .config import CACHE_DIR, PUBLIC_DATA_DIR, load_config
from .project import LocalProjector


def classify(tags: dict[str, str]) -> str | None:
    if tags.get("barrier") in ("bollard", "block"):
        return "bollard"
    if tags.get("amenity") == "bicycle_parking":
        return "rack"
    return None


def bake_props(region_id: str) -> dict[str, Any]:
    cfg = load_config()
    proj = LocalProjector.create(cfg.epsg, cfg.origin_lon, cfg.origin_lat)
    osm = Path(CACHE_DIR) / f"{region_id}.osm.xml"
    terrain = json.loads((PUBLIC_DATA_DIR / "terrain.json").read_text())
    b = terrain["boundsLocal"]
    nodes: dict[str, tuple[float, float]] = {}
    points: list[dict[str, Any]] = []
    for _, el in ET.iterparse(osm, events=("end",)):
        if el.tag == "node":
            lon, lat = float(el.get("lon")), float(el.get("lat"))
            nodes[el.get("id")] = (lon, lat)
            tags = {t.get("k"): t.get("v") for t in el.findall("tag")}
            kind = classify(tags)
            if kind:
                x, z = proj.lonlat_to_local(lon, lat)
                points.append({"k": kind, "x": round(x, 2), "z": round(z, 2), "osm": f"n{el.get('id')}"})
            el.clear()
        elif el.tag == "way":
            tags = {t.get("k"): t.get("v") for t in el.findall("tag")}
            kind = classify(tags)
            if kind:
                refs = [nodes[n.get("ref")] for n in el.findall("nd") if n.get("ref") in nodes]
                if refs:
                    lon = sum(r[0] for r in refs) / len(refs)
                    lat = sum(r[1] for r in refs) / len(refs)
                    x, z = proj.lonlat_to_local(lon, lat)
                    points.append({"k": kind, "x": round(x, 2), "z": round(z, 2), "osm": f"w{el.get('id')}"})
            el.clear()
    points = [p for p in points if b["minX"] <= p["x"] <= b["maxX"] and b["minZ"] <= p["z"] <= b["maxZ"]]
    out = {
        "version": 1,
        "region": region_id,
        "attribution": "© OpenStreetMap contributors, ODbL",
        "points": points,
    }
    (PUBLIC_DATA_DIR / "osm-props.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    return {"points": len(points), "bollards": sum(p["k"] == "bollard" for p in points), "racks": sum(p["k"] == "rack" for p in points)}
