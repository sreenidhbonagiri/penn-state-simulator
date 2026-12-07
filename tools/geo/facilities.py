"""Outdoor recreation and parking details from the Penn State OPP layers.

Everything here comes from OPP geometry already cached for gis-surfaces.json,
so it lives in that file and shares its use constraints:

* equipment: where nets, goals and hoops stand. Each court or field is a
  connected group of OPP recreation lines with one SPORT; its oriented
  rectangle places the equipment at regulation positions:
  - tennis: net across the middle (posts 12.8 m apart);
  - basketball: a hoop 1.2 m in from each baseline, facing the court;
  - football: uprights on each end line (fields inside Beaver Stadium are
    the stadium landmark's);
  - lacrosse: goals 13.7 m (15 yd) in from each end line, facing the centre;
  - field hockey: goals on each back line;
  - soccer and intramural: a goal on the open side of each goal-area box
    (18.3 x 5.5 m) or, where that box is missing, penalty box (40.3 x 16.5 m);
  - sand volleyball: a net across sand recreation polygons of court size.
* fences: tennis complexes (OPP court surfaces) and the outdoor pool deck,
  with a gate gap wherever a walk meets the fence.
* stands: Jeffrey Field's grandstands from the OPP bleacher lines
  (L-SITE-SPRT-BLCH), stepped up away from the pitch.
* lots: paved parking the OPP parking layer misses. Painted stall stripes
  exist only on pavement, so clusters of stall stripes on no paved polygon
  become parking surface (stripes buffered to cover stalls and aisles).

Every placement was checked against the 2025 PASDA campus imagery; items the
rules place where the imagery shows nothing are listed in NOT_PRESENT. No
light-pole inventory exists, so no lot lights are placed.
"""

from __future__ import annotations

import math
from typing import Any, Callable, Iterable

import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point, Polygon
from shapely.ops import substring, unary_union

STALL_MAX = 13.0  # a single or double stall stripe; longer lines are not stalls


def _rect(geom) -> tuple[np.ndarray, np.ndarray, np.ndarray, float, float]:
    """Oriented rectangle: centre, long axis u, short axis v, length, width."""
    r = geom.minimum_rotated_rectangle
    if not isinstance(r, Polygon):
        # Collinear input: a thin rectangle around the segment.
        r = r.buffer(0.01, cap_style="flat") if r.length > 0 else Point(r.coords[0]).buffer(0.01, 1)
        r = r.minimum_rotated_rectangle
    pts = np.asarray(r.exterior.coords)[:4]
    e0 = pts[1] - pts[0]
    e1 = pts[2] - pts[1]
    l0, l1 = np.hypot(*e0), np.hypot(*e1)
    if l0 >= l1:
        u, L, W, v = e0 / max(l0, 1e-9), l0, l1, e1 / max(l1, 1e-9)
    else:
        u, L, W, v = e1 / max(l1, 1e-9), l1, l0, e0 / max(l0, 1e-9)
    c = pts.mean(axis=0)
    return c, u, v, float(L), float(W)


def _yaw(face: np.ndarray) -> float:
    """Yaw whose local +Z, (sin, cos), points along `face`."""
    return round(math.atan2(float(face[0]), float(face[1])), 4)


def _item(kind: str, p: np.ndarray, face: np.ndarray, **extra: Any) -> dict[str, Any]:
    return {"k": kind, "x": round(float(p[0]), 2), "z": round(float(p[1]), 2), "yaw": _yaw(face), **extra}


def _lines(geom) -> Iterable[LineString]:
    if isinstance(geom, LineString):
        yield geom
    elif isinstance(geom, MultiLineString):
        yield from geom.geoms
    else:
        for g in getattr(geom, "geoms", []):
            yield from _lines(g)


def _components(lines: list[LineString], gap: float) -> list[list[LineString]]:
    if not lines:
        return []
    blobs = unary_union([l.buffer(gap) for l in lines])
    blobs = list(getattr(blobs, "geoms", [blobs]))
    groups: list[list[LineString]] = [[] for _ in blobs]
    tree = shapely.STRtree(blobs)
    for l in lines:
        hits = tree.query(l.representative_point(), predicate="intersects")
        if len(hits):
            groups[int(hits[0])].append(l)
    return [g for g in groups if g]


def _segments(lines: list[LineString]) -> list[tuple[np.ndarray, np.ndarray]]:
    out = []
    for ln in lines:
        pts = np.asarray(ln.coords)
        out += [(pts[i], pts[i + 1]) for i in range(len(pts) - 1) if np.hypot(*(pts[i + 1] - pts[i])) >= 1.0]
    return out


def _open_boxes(
    lines: list[LineString], front_len: tuple[float, float], side_len: tuple[float, float]
) -> list[tuple[np.ndarray, np.ndarray]]:
    """Three-sided boxes in a set of straight segments: a front whose ends each
    meet a square side of equal length, both sides on the same side of the
    front. Returns (open-side midpoint, inward direction) per box."""
    segs = _segments(lines)
    ends = np.array([p for a, b in segs for p in (a, b)]) if segs else np.zeros((0, 2))
    out = []
    for a, b in segs:
        f = b - a
        n = float(np.hypot(*f))
        if not front_len[0] <= n <= front_len[1]:
            continue
        fu = f / n
        tips = []
        for corner in (a, b):
            near = np.nonzero(np.hypot(*(ends - corner).T) < 0.6)[0]
            best = None
            for k in near:
                sa, sb = segs[k // 2]
                tip = sb if k % 2 == 0 else sa
                d = tip - corner
                m = float(np.hypot(*d))
                if side_len[0] <= m <= side_len[1] and abs(float(np.dot(d, fu))) / m < 0.08:
                    best = tip
                    break
            tips.append(best)
        if tips[0] is None or tips[1] is None:
            continue
        d0, d1 = tips[0] - a, tips[1] - b
        if float(np.dot(d0, d1)) <= 0:
            continue
        mouth = (tips[0] + tips[1]) / 2
        inward = (a + b) / 2 - mouth
        out.append((mouth, inward / max(float(np.hypot(*inward)), 1e-9)))
    return out


def sports_equipment(
    sport_lines: dict[str, list[LineString]],
    sand_polys: list[Polygon],
    stadium: Polygon | None,
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    rect_sports = ("TENNIS", "BASKETBALL", "FOOTBALL", "LACROSSE", "FIELD HOCKEY")  # fixed order: stable output
    for sport in rect_sports:
        for comp in _components(sport_lines.get(sport, []), 1.2):
            c, u, v, L, W = _rect(MultiLineString(comp))
            if stadium is not None and stadium.contains(Point(c)):
                continue
            if sport == "TENNIS" and 21 <= L <= 26 and 7 <= W <= 12:
                out.append(_item("tennis_net", c, u, w=12.8))
            elif sport == "BASKETBALL" and 20 <= L <= 30 and 11 <= W <= 17:
                for s in (-1, 1):
                    out.append(_item("hoop", c + u * s * (L / 2 - 1.2), -u * s))
            elif sport == "FOOTBALL" and 95 <= L <= 125:
                for s in (-1, 1):
                    out.append(_item("uprights", c + u * s * (L / 2), -u * s))
            elif sport == "LACROSSE" and 90 <= L <= 125:
                for s in (-1, 1):
                    out.append(_item("lacrosse_goal", c + u * s * (L / 2 - 13.72), -u * s))
            elif sport == "FIELD HOCKEY" and 80 <= L <= 100:
                for s in (-1, 1):
                    out.append(_item("hockey_goal", c + u * s * (L / 2), -u * s))
    # Soccer and intramural: each goal area (18.3 x 5.5 m) and penalty area
    # (40.3 x 16.5 m) is three straight sides, drawn as one polyline or as
    # separate lines; the open side lies on the goal line.
    field_lines = sport_lines.get("SOCCER", []) + sport_lines.get("INTRAMURAL", [])
    goals = [(m, i, 0) for m, i in _open_boxes(field_lines, (17.3, 19.3), (4.9, 6.1))]
    goals += [(m, i, 1) for m, i in _open_boxes(field_lines, (38.5, 42.0), (15.3, 17.5))]
    goals.sort(key=lambda g: g[2])  # goal areas first; penalty areas fill gaps
    placed: list[np.ndarray] = []
    for mouth, inward, _ in goals:
        if any(np.hypot(*(mouth - q)) < 6.0 for q in placed):
            continue
        placed.append(mouth)
        out.append(_item("soccer_goal", mouth, inward))
    # Sand volleyball: court-sized sand (an 8 x 16 m court with run-off).
    for p in sand_polys:
        c, u, v, L, W = _rect(p)
        if 18 <= L <= 30 and 10 <= W <= 18 and p.area > 0.8 * L * W:
            out.append(_item("volley_net", c, u, w=9.5))
    return out


# Equipment the line rules would place but the 2025 PASDA campus imagery shows
# absent (checked by overlay): the south-east end lines of the two Lasch grass
# practice fields, which abut the turf field, and the turf field's north-east end;
# the field east of Jeffrey Field that OPP still maps, now a construction site.
NOT_PRESENT: list[tuple[str, float, float]] = [
    ("soccer_goal", 348.2, -1540.5),
    ("soccer_goal", 286.0, -1449.3),
    ("uprights", 813.1, -973.2),
    ("uprights", 780.1, -931.6),
    ("uprights", 848.2, -963.6),
]


def drop_not_present(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        e for e in items
        if not any(e["k"] == k and math.hypot(e["x"] - x, e["z"] - z) < 3.0 for k, x, z in NOT_PRESENT)
    ]


def fence_lines(
    enclosures: list[Polygon],
    walks: Any,
    height: float,
    gate: float = 1.6,
) -> list[dict[str, Any]]:
    """Fence along each enclosure's outer ring, with gaps where walks meet it."""
    out: list[dict[str, Any]] = []
    for poly in enclosures:
        ring = LineString(poly.exterior.coords).simplify(0.3)
        length = ring.length
        if length < 8:
            continue
        # Gate centres: where a walk touches the ring.
        gates: list[float] = []
        if walks is not None and not walks.is_empty:
            touch = ring.intersection(walks.buffer(1.2))
            for part in _lines(touch):
                if part.length < 0.5:
                    continue
                gates.append(ring.project(part.interpolate(0.5, normalized=True)))
        gates.sort()
        cuts: list[tuple[float, float]] = [(max(0.0, g - gate / 2), min(length, g + gate / 2)) for g in gates]
        # Walk the ring, emitting runs between gates.
        pos = 0.0
        runs: list[tuple[float, float]] = []
        for a, b in cuts:
            if a > pos:
                runs.append((pos, a))
            pos = max(pos, b)
        if pos < length:
            runs.append((pos, length))
        for a, b in runs:
            if b - a < 0.8:
                continue
            seg = substring(ring, a, b)
            pts = [[round(x, 2), round(z, 2)] for x, z in seg.coords]
            if len(pts) >= 2:
                out.append({"p": pts, "h": height})
    return out


def stands_from_lines(bleacher_lines: list[LineString], pitch_centres: list[np.ndarray]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not bleacher_lines:
        return out
    blobs = unary_union([l.buffer(0.8) for l in bleacher_lines]).buffer(0.6).buffer(-0.6)
    for poly in getattr(blobs, "geoms", [blobs]):
        if poly.area < 40:
            continue
        c, u, v, L, W = _rect(poly)
        if W < 3:
            continue
        # Rake rises away from the nearest pitch.
        near = min(pitch_centres, key=lambda p: np.hypot(*(p - c))) if pitch_centres else c + v
        front = v if np.dot(near - c, v) > 0 else -v
        rect = [c + u * a * L / 2 + v * b * W / 2 for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        out.append({
            "o": [[round(float(p[0]), 2), round(float(p[1]), 2)] for p in rect],
            "f": [round(float(front[0]), 4), round(float(front[1]), 4)],
            "h": round(min(9.0, max(1.5, W * 0.45)), 2),
        })
    return out


# Stall stripes the imagery shows on a roof, not the ground: the top deck of a
# parking structure missing from both building layers (south-west of the
# Elliott Building, downtown). The runtime adds that deck
# (campusCorrections.ts ADDED_BUILDINGS) and paints these stalls on its roof.
ROOFTOP_STALLS: list[tuple[float, float]] = [(-85.0, 512.0)]


def lots_from_stripes(stalls: list[LineString], blocked_near: Callable[[Any], Any]) -> list[Polygon]:
    """Paved lot surface covering stall stripes, their stalls and aisles.

    `blocked_near(geom)` returns what already covers the ground there
    (surfaces and buildings), which the new lot leaves alone.
    """
    if len(stalls) < 6:
        return []
    cover = unary_union([s.buffer(4.0, cap_style="flat") for s in stalls]).buffer(5.5, join_style="mitre").buffer(-6.5, join_style="mitre")
    polys = []
    for p in getattr(cover, "geoms", [cover]):
        b = blocked_near(p)
        q = p.difference(b) if b is not None else p
        polys += [x for x in getattr(q, "geoms", [q]) if isinstance(x, Polygon) and x.area >= 60]
    # Keep clusters that really hold stalls (at least 6).
    tree = shapely.STRtree(polys)
    count = np.zeros(len(polys), int)
    for s in stalls:
        for i in tree.query(s.centroid, predicate="intersects"):
            count[int(i)] += 1
    return [
        p for p, n in zip(polys, count)
        if n >= 6 and not any(p.contains(Point(x, z)) for x, z in ROOFTOP_STALLS)
    ]
