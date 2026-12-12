"""Rooftop equipment and penthouses from the OPP roof-detail lines (offline).

Penn State OPP's layer 13 ("Roof detail lines", data/cache/psu_gis/<region>/
roof_lines.geojson) draws what stands on each roof: mechanical units, curbs,
hatches, skylights, penthouses and roof-level changes, as linework. Closing
that linework into faces (shapely polygonize) gives a footprint per item.
This keeps the faces that sit inside one building and away from its outline
(the outline edge faces are parapet and coping linework), and gives each a
height by size, because the layer has outlines and no heights:

    < 4 m2     0.9 m   (hatches, fans, small curbs)
    4-30 m2    1.6 m   (rooftop units)
    30-200 m2  2.8 m   (large air handlers, stair and elevator overruns)
    > 200 m2   4.0 m   (mechanical penthouses)

A face larger than 35 % of its building (15 % for faces over 30 m2), or one
holding three or more smaller faces, or a face over 8 m2 that fills less
than 75 % of its bounding rectangle (hip planes, wedges), is a roof section,
not equipment, and is dropped; any other face inside another face stands on it. The heights are a
documented approximation; the footprints are Penn State's.

Writes public/data/roof-details.json: {"buildings": {id: [[h, base, ring], ...]}}
with `base` the height of the item it stands on (0 on the roof) and rings in
local metres. Same use terms as gis-surfaces.json (PSU OPP via PASDA).
"""

from __future__ import annotations

import json
from typing import Any, Iterable

from shapely.geometry import LineString, MultiLineString, Polygon, shape
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

from .config import CACHE_DIR, PUBLIC_DATA_DIR, load_config
from .project import LocalProjector
from .pitched_roofs import pitched_roofs

EDGE_CLEAR = 0.6  # metres a face must keep from its building outline
MAX_SHARE = 0.35  # of the host roof
SECTION_SHARE = 0.15  # mid-size and large faces above this are roof sections
MIN_AREA = 0.8


def height_for_area(area: float) -> float:
    if area < 4:
        return 0.9
    if area < 30:
        return 1.6
    if area < 200:
        return 2.8
    return 4.0


def equipment_from_lines(lines: Iterable[LineString], hosts: dict[str, Polygon]) -> dict[str, list[list[Any]]]:
    """Faces closed by the roof linework, grouped by the building they sit on."""
    merged = unary_union(list(lines))
    faces = [f for f in polygonize(merged) if f.area >= MIN_AREA]
    ids = list(hosts)
    polys = [hosts[i] for i in ids]
    tree = STRtree(polys)
    out: dict[str, list[tuple[float, Polygon]]] = {}
    for f in faces:
        c = f.representative_point()
        host = None
        for k in tree.query(c):
            if polys[k].contains(c):
                host = ids[k]
                break
        if host is None:
            continue
        hp = hosts[host]
        if f.area > MAX_SHARE * hp.area:
            continue
        if not hp.buffer(-EDGE_CLEAR).contains(f):
            continue
        out.setdefault(host, []).append((f.area, f))
    result: dict[str, list[list[Any]]] = {}
    for host, items in out.items():
        host_area = hosts[host].area
        items.sort(key=lambda t: -t[0])
        shells = [Polygon(f.exterior) for _, f in items]
        # A face holding several smaller faces is a roof area (a section or a
        # lower roof with skylights and hatches on it), not an object: drop
        # it and leave what it holds on the roof. So is a mid-size or large
        # face over 15 % of the roof.
        roof_area = set()
        for i, (area, f) in enumerate(items):
            held = sum(1 for j in range(i + 1, len(items)) if shells[i].contains(items[j][1].representative_point()))
            # Hip planes and sloped sections draw as triangles and wedges;
            # plant is boxy, so a mid-size face must fill its bounding box.
            shell = shells[i]
            boxy = shell.area / max(shell.minimum_rotated_rectangle.area, 1e-9) >= 0.75
            if held >= 3 or (area >= 30 and area > SECTION_SHARE * host_area) or (shell.area >= 8 and not boxy):
                roof_area.add(i)
        placed: list[tuple[Polygon, float, float]] = []  # shell, base, height
        rows = []
        for i, (area, f) in enumerate(items):
            if i in roof_area:
                continue
            base = 0.0
            pt = f.representative_point()
            for g, gb, gh in placed:
                # polygonize cuts a hole where the smaller item sits: test the shell.
                if g.contains(pt):
                    base = max(base, gb + gh)
            h = height_for_area(area)
            # Something sitting on a penthouse is a small unit, not a second storey.
            if base > 0:
                h = min(h, 1.6)
            placed.append((shells[i], base, h))
            ring = [[round(x, 2), round(z, 2)] for x, z in f.exterior.coords[:-1]]
            rows.append([h, round(base, 2), ring])
        if rows:
            result[host] = rows
    return result


def bake(region_id: str) -> dict[str, Any]:
    cfg = load_config()
    proj = LocalProjector.create(cfg.epsg, cfg.origin_lon, cfg.origin_lat)
    src = CACHE_DIR / "psu_gis" / region_id / "roof_lines.geojson"
    world = json.loads((PUBLIC_DATA_DIR / "world.json").read_text())
    gis = json.loads((PUBLIC_DATA_DIR / "gis-surfaces.json").read_text())

    def conv(c):
        if isinstance(c[0], (int, float)):
            return list(proj.lonlat_to_local(c[0], c[1]))
        return [conv(v) for v in c]

    lines: list[LineString] = []
    for f in json.loads(src.read_text())["features"]:
        g = f.get("geometry")
        if not g:
            continue
        geom = shape({"type": g["type"], "coordinates": conv(g["coordinates"])})
        if isinstance(geom, LineString):
            lines.append(geom)
        elif isinstance(geom, MultiLineString):
            lines.extend(geom.geoms)
        elif isinstance(geom, Polygon):
            lines.append(geom.exterior)
    hosts: dict[str, Polygon] = {}
    for b in world["buildings"] + gis.get("buildings", []):
        if b.get("suppressExtrusion"):
            continue
        p = Polygon(b["footprint"]["outer"], b["footprint"].get("holes") or [])
        hosts[b["id"]] = p if p.is_valid else p.buffer(0)
    result = equipment_from_lines(lines, hosts)
    out = {
        "source": "Penn State OPP roof detail lines (PSU_Campus MapServer layer 13) via PASDA; heights by footprint size",
        "buildings": result,
        "pitches": pitched_roofs(world["buildings"] + gis.get("buildings", [])),
    }
    path = PUBLIC_DATA_DIR / "roof-details.json"
    path.write_text(json.dumps(out, separators=(",", ":")))
    n = sum(len(v) for v in result.values())
    return {"buildings": len(result), "items": n, "bytes": path.stat().st_size}
