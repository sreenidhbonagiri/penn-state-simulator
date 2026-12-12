"""Bake pitched roof surfaces over the mapped outlines, including courtyards.

The inset defines a capped hip, with a second contour for narrow wings. Both
are clipped to the original footprint. Pitch and roof finish are visual
estimates, not measured ridge heights. No triangulation during gameplay.
"""

from __future__ import annotations

import re

from shapely import constrained_delaunay_triangles, get_parts
from shapely.geometry import Point, Polygon

TRADITIONAL = {
    "Hamilton Hall", "Irvin Hall", "Jordan Hall", "Watts Hall", "McKee Hall", "Thompson Hall",
    "Waring Commons", "Simmons Hall", "McElwain Hall", "Frances Atherton Hall", "Nittany Lion Inn",
}
EASTVIEW = {"Curry Hall", "Harris Hall", "Hoyt Hall", "Miller Hall", "Nelson Hall",
            "Panofsky Hall", "Brill Hall", "Young Hall"}


def roof_profile(b):
    name = b.get("name") or ""
    if name in TRADITIONAL:
        return "dormers", 4.3 if name == "Nittany Lion Inn" else 3.6
    if name in EASTVIEW:
        return "slate", 4.1
    if name == "Chambers Building":
        return "copper", 1.8
    if b.get("building") == "apartments":
        return "shingle", 2.15
    if re.search(r"Cottage|House$|Residence$|Former Fraternity", name):
        return "slate", 2.5
    if re.search(r"Barn|Stall|Milking|Heifer|Swine|Pole Building|Feed Center", name) or b["id"] == "w966530507":
        return "metal", 2.35
    if name in {"Holuba Hall", "Multi-Sport Indoor Facility", "Indoor Practice Structure"}:
        return "metal", 3.7
    if b.get("building") == "greenhouse" or re.search("Experimental Greenhouse|Greenhouse [AB] ", name):
        return "glass", 1.55
    return None


def hip_surface(poly: Polygon, rise: float, finish: str):
    if poly.area < 12 or poly.geom_type != "Polygon":
        return None
    run = rise * (0.58 if finish == "copper" else 1.85)
    # Stop short of the medial axis, even on very thin wings.
    while run > 0.7 and poly.buffer(-run, join_style="mitre").is_empty:
        run *= 0.8
    if run <= 0.7:
        return None
    points, indices, lookup = [], [], {}
    outer = poly
    for distance in (run * 0.52, run, None):
        inner = poly.buffer(-distance, join_style="mitre").intersection(outer) if distance else Polygon()
        strip = outer.difference(inner)
        for tri in get_parts(constrained_delaunay_triangles(strip)):
            # Clockwise in the XZ plane is upward in Three.js.
            vertices = list(tri.exterior.coords)[:3]
            if tri.exterior.is_ccw:
                vertices.reverse()
            face = []
            for x, z in vertices:
                key = (round(x, 2), round(z, 2))
                if key not in lookup:
                    lookup[key] = len(lookup)
                    height = min(1, poly.boundary.distance(Point(x, z)) / run) * rise
                    points.extend((key[0], round(height, 2), key[1]))
                face.append(lookup[key])
            if len(set(face)) == 3:
                indices.extend(face)
        outer = inner
    return [finish, rise, points, indices]


def pitched_roofs(buildings):
    result = {}
    forums = {b["id"] for b in buildings if b.get("name") == "Forum Building"}
    for b in buildings:
        if b.get("suppressExtrusion") or b.get("minHeight", 0) > 0 or b.get("building") == "roof":
            continue
        profile = ("copper", 1.45) if b.get("parentId") in forums else roof_profile(b)
        if profile:
            f = b["footprint"]
            poly = Polygon(f["outer"], f.get("holes", [])).buffer(0)
            baked = hip_surface(poly, profile[1], profile[0])
            if baked:
                result[b["id"]] = baked
    return result
