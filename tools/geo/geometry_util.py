from __future__ import annotations

from typing import Iterable, Sequence

from shapely.geometry import LineString, MultiPolygon, Polygon
from shapely.ops import unary_union
from shapely.validation import make_valid


def ensure_polygon(geom) -> Polygon | MultiPolygon | None:
    if geom is None or geom.is_empty:
        return None
    if not geom.is_valid:
        geom = make_valid(geom)
    if geom.is_empty:
        return None
    if isinstance(geom, (Polygon, MultiPolygon)):
        return geom
    # Collapse geometry collections to polygonal parts when possible.
    polys = [g for g in getattr(geom, "geoms", []) if isinstance(g, (Polygon, MultiPolygon))]
    if not polys:
        return None
    merged = unary_union(polys)
    if merged.is_empty:
        return None
    return merged


def polygon_from_lonlat_rings(
    outer: Sequence[tuple[float, float]],
    holes: Sequence[Sequence[tuple[float, float]]] | None = None,
) -> Polygon | None:
    if len(outer) < 3:
        return None
    hole_list = [list(h) for h in (holes or []) if len(h) >= 3]
    try:
        poly = Polygon(outer, hole_list)
    except Exception:  # noqa: BLE001
        return None
    return ensure_polygon(poly)  # type: ignore[return-value]


def project_polygon(poly: Polygon, project_xy) -> Polygon | None:
    def _ring(coords: Iterable[tuple[float, float]]) -> list[tuple[float, float]]:
        return [project_xy(lon, lat) for lon, lat in coords]

    outer = _ring(poly.exterior.coords)
    holes = [_ring(interior.coords) for interior in poly.interiors]
    try:
        out = Polygon(outer, holes)
    except Exception:  # noqa: BLE001
        return None
    valid = ensure_polygon(out)
    if isinstance(valid, MultiPolygon):
        # Keep largest part if repair split the polygon.
        return max(valid.geoms, key=lambda g: g.area)
    return valid


def polygon_to_rings(poly: Polygon) -> dict:
    def _coords(coords) -> list[list[float]]:
        # Drop closing duplicate if present.
        points = list(coords)
        if len(points) >= 2 and points[0] == points[-1]:
            points = points[:-1]
        return [[round(float(x), 2), round(float(z), 2)] for x, z in points]

    return {
        "outer": _coords(poly.exterior.coords),
        "holes": [_coords(r.coords) for r in poly.interiors],
    }


def clip_to_bbox_polygon(geom, bbox_poly: Polygon):
    if geom is None or geom.is_empty:
        return None
    try:
        clipped = geom.intersection(bbox_poly)
    except Exception:  # noqa: BLE001
        return None
    return ensure_polygon(clipped) if not isinstance(clipped, LineString) else clipped


def buffer_linestring(line: LineString, width_m: float):
    if line.is_empty or width_m <= 0:
        return None
    return ensure_polygon(line.buffer(width_m / 2.0, cap_style=2, join_style=2))
