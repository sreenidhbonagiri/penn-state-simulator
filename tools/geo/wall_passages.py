"""Openings in OPP site walls where a mapped way passes through (offline).

The OPP walls layer draws each wall as a closed outline, and where a
footway, steps or a service drive goes through a wall the outline often
runs straight across the opening (drafting linework, not a survey of the
gap). In the simulator every wall is a collider, so a sidewalk that crosses
one dead-ends at an invisible-to-the-map barrier. A way mapped through a
wall is evidence of a passage, so this cuts the wall back by the way's
width plus clearance on each side.

Only linear ways count: an area (a plaza outline, `area=yes`, a closed
ring) traces its edge, not a route through the wall. Runs on
gis-surfaces.json in place and is idempotent (a wall already cut no longer
meets the way).
"""

from __future__ import annotations

import json
from typing import Any

from shapely.geometry import LineString, Polygon
from shapely.ops import substring
from shapely.strtree import STRtree

from .config import PUBLIC_DATA_DIR

CLEARANCE = 0.5  # metres beyond the way's half width on each side
MIN_GAP = 2.0  # narrowest opening cut, metres
MIN_PIECE = 0.1  # wall pieces smaller than this (m2) are dropped
MAX_CROSSING = 3.0  # longest stretch of a way inside a wall that is a crossing
EXTEND = 1.0  # metres the opening runs past the crossing along the way


def _linear(way: dict[str, Any]) -> bool:
    c = way.get("centerline") or []
    if len(c) < 2:
        return False
    if (way.get("tags") or {}).get("area") == "yes":
        return False
    return not (len(c) > 3 and c[0][0] == c[-1][0] and c[0][1] == c[-1][1])


def _pieces(g) -> list[LineString]:
    if isinstance(g, LineString):
        return [g] if g.length > 0 else []
    return [p for p in getattr(g, "geoms", []) if isinstance(p, LineString) and p.length > 0]


def _open_once(walls: list[dict[str, Any]], ways: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """Walls with openings cut where linear ways cross them, and the number cut.

    A crossing is a stretch of centreline inside the wall no longer than
    MAX_CROSSING: longer overlaps are a way drawn along (or on top of) the
    wall, not through it, and are left alone. The opening is a flat-ended
    strip of the way's width round that stretch, extended past both faces.
    """
    lines = [(LineString(w["centerline"]), w) for w in ways if _linear(w)]
    tree = STRtree([ln for ln, _ in lines])
    out: list[dict[str, Any]] = []
    cut = 0
    for wall in walls:
        o = wall["o"]
        if len(o) < 3:
            out.append(wall)
            continue
        poly = Polygon(o).buffer(0)
        holes = []
        for k in tree.query(poly):
            ln, w = lines[k]
            if not ln.intersects(poly):
                continue
            half = max(MIN_GAP, float(w.get("width") or 0) + 2 * CLEARANCE) / 2
            for seg in _pieces(ln.intersection(poly)):
                if seg.length > MAX_CROSSING or seg.length < 0.05:
                    continue
                # Extend the stretch along the way past both wall faces.
                d0 = ln.project(seg.interpolate(0))
                d1 = ln.project(seg.interpolate(seg.length))
                lo, hi = min(d0, d1) - EXTEND, max(d0, d1) + EXTEND
                piece = substring(ln, max(0.0, lo), min(ln.length, hi))
                if piece.length > 0:
                    holes.append(piece.buffer(half, cap_style="flat"))
        if not holes:
            out.append(wall)
            continue
        cut += 1
        rest = poly
        for h in holes:
            rest = rest.difference(h)
        pieces = [rest] if isinstance(rest, Polygon) else list(getattr(rest, "geoms", []))
        for p in pieces:
            if isinstance(p, Polygon) and p.area >= MIN_PIECE:
                out.append({"o": [[round(x, 2), round(z, 2)] for x, z in p.exterior.coords[:-1]]})
    return out, cut


def open_passages(walls: list[dict[str, Any]], ways: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """Cut until nothing more is crossed (a slanted crossing can leave a sliver
    the first cut still meets), so a second run changes nothing."""
    total = 0
    for _ in range(4):
        walls, n = _open_once(walls, ways)
        total += n
        if n == 0:
            break
    return walls, total


def run() -> dict[str, Any]:
    world = json.loads((PUBLIC_DATA_DIR / "world.json").read_text())
    path = PUBLIC_DATA_DIR / "gis-surfaces.json"
    gis = json.loads(path.read_text())
    before = len(gis["walls"])
    gis["walls"], cut = open_passages(gis["walls"], world["roads"] + world["paths"])
    path.write_text(json.dumps(gis, separators=(",", ":")))
    return {"walls_before": before, "walls_after": len(gis["walls"]), "walls_cut": cut}
