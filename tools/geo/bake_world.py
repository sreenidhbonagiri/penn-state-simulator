from __future__ import annotations

import argparse
import json
import math
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union

from .config import DERIVED_DIR, PUBLIC_DATA_DIR, ensure_dirs, load_config
from .fetch_osm import cache_paths, fetch_region, load_cache
from .geometry_util import (
    buffer_linestring,
    clip_to_bbox_polygon,
    ensure_polygon,
    polygon_from_lonlat_rings,
    polygon_to_rings,
    project_polygon,
)
from .height import estimate_height
from .osm_parse import (
    OsmData,
    is_building_outline,
    is_building_part,
    is_building_relation,
    parse_osm_xml,
    selected_tags,
    way_coords,
)
from .project import LocalProjector, round_meters

WORLD_SCHEMA_VERSION = 1

ROAD_HIGHWAYS = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "service",
    "living_street",
    "primary_link",
    "secondary_link",
    "tertiary_link",
    "motorway_link",
    "trunk_link",
}

PEDESTRIAN_HIGHWAYS = {
    "footway",
    "path",
    "steps",
    "pedestrian",
    "cycleway",
}


def _project_lonlat_list(coords, projector: LocalProjector) -> list[tuple[float, float]]:
    return [projector.lonlat_to_local(lon, lat) for lon, lat in coords]


def _relation_effective_tags(rel, data: OsmData) -> dict[str, str]:
    """Merge relation tags with outer-member tags for display/height fields.

    Some stadium multipolygons (e.g. Beaver Stadium r1637058) keep `name` and
    address tags on the outer way while the relation only has `building=*`.
    """
    tags = dict(rel.tags)
    inherit_keys = (
        "name",
        "official_name",
        "short_name",
        "height",
        "building:levels",
        "building:min_level",
        "min_height",
        "leisure",
        "sport",
        "wikidata",
        "wikipedia",
    )
    for member in rel.members:
        if member.type != "way" or member.role in {"inner", "hole"}:
            continue
        way = data.ways.get(member.ref)
        if way is None:
            continue
        for key in inherit_keys:
            if key not in tags and key in way.tags:
                tags[key] = way.tags[key]
    return tags


def _assemble_relation_polygon(rel, data: OsmData) -> Polygon | MultiPolygon | None:
    outers: list[list[tuple[float, float]]] = []
    inners: list[list[tuple[float, float]]] = []
    for member in rel.members:
        if member.type != "way":
            continue
        way = data.ways.get(member.ref)
        if way is None:
            continue
        coords = way_coords(way, data.nodes)
        if len(coords) < 3:
            continue
        if member.role in {"inner", "hole"}:
            inners.append(coords)
        else:
            # Treat empty/outer/part as outer candidates for building multipolygons.
            outers.append(coords)

    polys: list[Polygon] = []
    if not outers:
        return None
    # Pair all inners with each outer via unary_union of outers minus inners.
    outer_polys = []
    for ring in outers:
        p = polygon_from_lonlat_rings(ring)
        if p is not None:
            if isinstance(p, MultiPolygon):
                outer_polys.extend(list(p.geoms))
            else:
                outer_polys.append(p)
    if not outer_polys:
        return None
    outer_union = unary_union(outer_polys)
    hole_polys = []
    for ring in inners:
        p = polygon_from_lonlat_rings(ring)
        if p is not None:
            hole_polys.append(p)
    if hole_polys:
        geom = outer_union.difference(unary_union(hole_polys))
    else:
        geom = outer_union
    return ensure_polygon(geom)


def campus_area_polygon(rel, data: OsmData):
    """Area relation (lon/lat) whose outer boundary is split over many open ways."""
    outer_lines = []
    inner_lines = []
    for member in rel.members:
        if member.type != "way" or member.ref not in data.ways:
            continue
        coords = way_coords(data.ways[member.ref], data.nodes)
        if len(coords) < 2:
            continue
        (inner_lines if member.role == "inner" else outer_lines).append(LineString(coords))
    if not outer_lines:
        return None
    outer = unary_union(list(polygonize(linemerge(outer_lines))))
    if inner_lines:
        holes = list(polygonize(linemerge(inner_lines)))
        if holes:
            outer = outer.difference(unary_union(holes))
    return None if outer.is_empty else outer


def clip_to_campus(
    world_parts: dict[str, list[dict[str, Any]]],
    mask_build: Any,
    mask_ways: Any,
) -> dict[str, int]:
    """Keep only what lies on campus: buildings and trees inside the mask, roads,
    paths and areas cut to it. Returns how many features each list dropped."""
    from shapely.geometry import shape  # noqa: F401  (kept for clarity)

    dropped: dict[str, int] = {}

    def rings_poly(rings: dict[str, Any]) -> Polygon | None:
        try:
            p = Polygon(rings["outer"], rings.get("holes") or [])
        except Exception:  # noqa: BLE001
            return None
        return p if p.is_valid else p.buffer(0)

    kept = []
    for b in world_parts["buildings"]:
        p = rings_poly(b["footprint"])
        if p is not None and mask_build.contains(p.representative_point()):
            kept.append(b)
    dropped["buildings"] = len(world_parts["buildings"]) - len(kept)
    world_parts["buildings"][:] = kept

    for key in ("roads", "paths"):
        kept = []
        for r in world_parts[key]:
            line = LineString(r["centerline"]) if len(r["centerline"]) >= 2 else None
            if line is None or not line.intersects(mask_ways):
                continue
            poly = rings_poly(r["polygon"])
            if poly is None:
                continue
            if not mask_ways.contains(poly):
                parts = _iter_polygonal_parts(ensure_polygon(poly.intersection(mask_ways)))
                if not parts:
                    continue
                poly = max(parts, key=lambda g: g.area)
                cut = line.intersection(mask_ways)
                pieces = [g for g in getattr(cut, "geoms", [cut]) if isinstance(g, LineString) and g.length > 0.3]
                if not pieces:
                    continue
                line = max(pieces, key=lambda g: g.length)
                r["centerline"] = [[round_meters(x), round_meters(z)] for x, z in line.coords]
                r["polygon"] = polygon_to_rings(poly)
            kept.append(r)
        dropped[key] = len(world_parts[key]) - len(kept)
        world_parts[key][:] = kept

    kept = []
    for a in world_parts["areas"]:
        poly = rings_poly(a["polygon"])
        if poly is None:
            continue
        if mask_ways.contains(poly):
            kept.append(a)
            continue
        for i, part in enumerate(_iter_polygonal_parts(ensure_polygon(poly.intersection(mask_ways)))):
            if part.area < 12:
                continue
            kept.append({**a, "id": a["id"] + (f"~{i}" if i else ""), "polygon": polygon_to_rings(part)})
    dropped["areas"] = len(world_parts["areas"]) - len(kept)
    world_parts["areas"][:] = kept

    for key in ("trees", "landmarks"):
        before = len(world_parts[key])
        world_parts[key][:] = [t for t in world_parts[key] if mask_build.contains(Point(t["x"], t["z"]))]
        dropped[key] = before - len(world_parts[key])
    return dropped


def _iter_polygonal_parts(geom) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return [g for g in geom.geoms if isinstance(g, Polygon) and not g.is_empty]
    return []


def _feature_id(prefix: str, osm_id: int) -> str:
    return f"{prefix}{osm_id}"


def bake_region(region_id: str | None = None, *, offline: bool = False) -> Path:
    config = load_config()
    region = config.region(region_id)
    ensure_dirs()

    if offline:
        xml_path, meta = load_cache(region.id)
    else:
        xml_path = fetch_region(region.id, force=False)
        _, meta = load_cache(region.id)

    data = parse_osm_xml(xml_path)
    projector = LocalProjector.create(config.epsg, config.origin_lon, config.origin_lat)

    # Local metric bbox polygon for clipping.
    corners = [
        projector.lonlat_to_local(region.bbox.west, region.bbox.south),
        projector.lonlat_to_local(region.bbox.east, region.bbox.south),
        projector.lonlat_to_local(region.bbox.east, region.bbox.north),
        projector.lonlat_to_local(region.bbox.west, region.bbox.north),
    ]
    xs = [c[0] for c in corners]
    zs = [c[1] for c in corners]
    bbox_poly = box(min(xs), min(zs), max(xs), max(zs))

    def project_poly_wgs(poly: Polygon | MultiPolygon):
        if isinstance(poly, MultiPolygon):
            parts = []
            for g in poly.geoms:
                p = project_polygon(g, projector.lonlat_to_local)
                if p is not None:
                    parts.append(p)
            if not parts:
                return None
            return ensure_polygon(unary_union(parts))
        return project_polygon(poly, projector.lonlat_to_local)

    # --- Buildings & parts ---
    building_outlines: list[dict[str, Any]] = []
    building_parts: list[dict[str, Any]] = []

    # Ways
    for way in data.ways.values():
        tags = way.tags
        coords = way_coords(way, data.nodes)
        if len(coords) < 4 and coords and coords[0] != coords[-1]:
            # closed ring needs >= 4 positions including close, or >=3 unique
            pass
        poly = polygon_from_lonlat_rings(coords)
        if poly is None:
            continue
        local = project_poly_wgs(poly)
        local = clip_to_bbox_polygon(local, bbox_poly)
        local_polys = _iter_polygonal_parts(local)
        if not local_polys:
            continue
        for index, part_poly in enumerate(local_polys):
            simplified = part_poly.simplify(config.simplify_building, preserve_topology=True)
            simplified = ensure_polygon(simplified)
            if simplified is None:
                continue
            for sp in _iter_polygonal_parts(simplified):
                height = estimate_height(
                    tags,
                    meters_per_level=config.meters_per_level,
                    defaults_by_building_type=config.defaults_by_building_type,
                    fallback_default_meters=config.fallback_default_meters,
                )
                record = {
                    "id": _feature_id("w", way.id) + (f"#{index}" if index else ""),
                    "osmType": "way",
                    "osmId": way.id,
                    "name": tags.get("name"),
                    "building": tags.get("building") or tags.get("building:part"),
                    "height": round_meters(height.height_m),
                    "minHeight": round_meters(height.min_height_m),
                    "heightSource": height.source,
                    "levels": height.levels,
                    "rawHeight": height.raw_height,
                    "rawLevels": height.raw_levels,
                    "tags": selected_tags(tags),
                    "isPart": is_building_part(tags),
                    "parentId": None,
                    "footprint": polygon_to_rings(sp),
                    "_geom": sp,
                }
                if is_building_part(tags):
                    building_parts.append(record)
                elif is_building_outline(tags):
                    building_outlines.append(record)

    # Building multipolygon relations
    for rel in data.relations.values():
        tags = _relation_effective_tags(rel, data)
        if not (is_building_relation(tags) or ("building" in tags and tags.get("type") == "multipolygon")):
            continue
        geom = _assemble_relation_polygon(rel, data)
        if geom is None:
            continue
        local = project_poly_wgs(geom)
        local = clip_to_bbox_polygon(local, bbox_poly)
        for index, part_poly in enumerate(_iter_polygonal_parts(local)):
            simplified = part_poly.simplify(config.simplify_building, preserve_topology=True)
            simplified = ensure_polygon(simplified)
            if simplified is None:
                continue
            for sp in _iter_polygonal_parts(simplified):
                height = estimate_height(
                    tags,
                    meters_per_level=config.meters_per_level,
                    defaults_by_building_type=config.defaults_by_building_type,
                    fallback_default_meters=config.fallback_default_meters,
                )
                record = {
                    "id": _feature_id("r", rel.id) + (f"#{index}" if index else ""),
                    "osmType": "relation",
                    "osmId": rel.id,
                    "name": tags.get("name"),
                    "building": tags.get("building") or tags.get("building:part"),
                    "height": round_meters(height.height_m),
                    "minHeight": round_meters(height.min_height_m),
                    "heightSource": height.source,
                    "levels": height.levels,
                    "rawHeight": height.raw_height,
                    "rawLevels": height.raw_levels,
                    "tags": selected_tags(tags),
                    "isPart": bool(tags.get("building:part")),
                    "parentId": None,
                    "footprint": polygon_to_rings(sp),
                    "_geom": sp,
                }
                if record["isPart"]:
                    building_parts.append(record)
                else:
                    building_outlines.append(record)

    # Assign parts to parents and suppress overlapping full outlines.
    for part in building_parts:
        part_geom: Polygon = part["_geom"]
        best_parent = None
        best_overlap = 0.0
        for outline in building_outlines:
            outline_geom: Polygon = outline["_geom"]
            if not outline_geom.intersects(part_geom):
                continue
            inter = outline_geom.intersection(part_geom).area
            if inter > best_overlap:
                best_overlap = inter
                best_parent = outline["id"]
        if best_parent and best_overlap > 0:
            part["parentId"] = best_parent

    parents_with_parts = {p["parentId"] for p in building_parts if p.get("parentId")}
    buildings_out: list[dict[str, Any]] = []
    for part in building_parts:
        clean = {k: v for k, v in part.items() if k != "_geom"}
        clean["hasParts"] = False
        clean["suppressExtrusion"] = False
        buildings_out.append(clean)
    for outline in building_outlines:
        clean = {k: v for k, v in outline.items() if k != "_geom"}
        if outline["id"] in parents_with_parts:
            # Keep the named outline for landmarks/search, but do not extrude it
            # as a full-height solid on top of its parts.
            clean["hasParts"] = True
            clean["suppressExtrusion"] = True
        else:
            clean["hasParts"] = False
            clean["suppressExtrusion"] = False
        buildings_out.append(clean)

    # Path/road ribbons subtract extruded solids (parts + outlines without parts).
    emitted_geoms = []
    for b in building_parts:
        emitted_geoms.append(b["_geom"])
    for b in building_outlines:
        if b["id"] not in parents_with_parts:
            emitted_geoms.append(b["_geom"])
    buildings_union = unary_union(emitted_geoms) if emitted_geoms else None

    # --- Roads & pedestrian paths ---
    roads: list[dict[str, Any]] = []
    paths: list[dict[str, Any]] = []

    for way in data.ways.values():
        tags = way.tags
        highway = tags.get("highway")
        if not highway and tags.get("footway"):
            highway = "footway"
        if not highway:
            # Sidewalk tagged on a road as sidewalk=both is not a geometry by itself.
            continue
        coords = way_coords(way, data.nodes)
        if len(coords) < 2:
            continue
        # Skip indoor corridors.
        if tags.get("indoor") in {"yes", "room", "corridor"}:
            continue
        local_coords = _project_lonlat_list(coords, projector)
        if len(local_coords) < 2:
            continue
        try:
            line = LineString(local_coords)
        except Exception:  # noqa: BLE001
            continue
        line = line.intersection(bbox_poly)
        if line.is_empty:
            continue
        if line.geom_type == "MultiLineString":
            line_parts = list(line.geoms)
        elif line.geom_type == "LineString":
            line_parts = [line]
        else:
            continue

        width_tag = tags.get("width") or tags.get("est_width")
        width = None
        width_source = "default"
        if width_tag:
            from .height import parse_length_meters

            parsed = parse_length_meters(width_tag)
            if parsed and parsed > 0:
                width = parsed
                width_source = "tag"
        if width is None:
            width = config.path_widths.get(highway, config.path_widths["default"])
            width_source = "highway_default"

        kind = "road" if highway in ROAD_HIGHWAYS else "path"
        # Treat explicit sidewalk footways as pedestrian paths.
        if highway in PEDESTRIAN_HIGHWAYS or tags.get("footway") == "sidewalk":
            kind = "path"

        for index, part_line in enumerate(line_parts):
            part_line = part_line.simplify(config.simplify_path, preserve_topology=True)
            if part_line.is_empty or part_line.length < 0.3:
                continue
            ribbon = buffer_linestring(part_line, width)
            if ribbon is None:
                continue
            if buildings_union is not None:
                try:
                    ribbon = ribbon.difference(buildings_union)
                except Exception:  # noqa: BLE001
                    pass
            ribbon = ensure_polygon(ribbon)
            if ribbon is None:
                continue
            centerline = [
                [round_meters(x), round_meters(z)] for x, z in part_line.coords
            ]
            for pindex, poly in enumerate(_iter_polygonal_parts(ribbon)):
                record = {
                    "id": _feature_id("w", way.id)
                    + (f"#{index}" if index or pindex else "")
                    + (f".{pindex}" if pindex else ""),
                    "osmType": "way",
                    "osmId": way.id,
                    "kind": "sidewalk"
                    if tags.get("footway") == "sidewalk"
                    else ("road" if kind == "road" else highway),
                    "highway": highway,
                    "name": tags.get("name"),
                    "width": round_meters(width),
                    "widthSource": width_source,
                    "surface": tags.get("surface"),
                    "tags": selected_tags(tags),
                    "centerline": centerline,
                    "polygon": polygon_to_rings(poly),
                }
                if kind == "road":
                    roads.append(record)
                else:
                    paths.append(record)

    # --- Areas ---
    areas: list[dict[str, Any]] = []
    area_specs = [
        ("landuse", "grass", "grass"),
        ("landuse", "flowerbed", "grass"),
        ("leisure", "garden", "garden"),
        ("leisure", "park", "grass"),
        ("leisure", "pitch", "pitch"),
        ("natural", "wood", "wood"),
        ("landuse", "forest", "wood"),
        ("natural", "water", "water"),
    ]
    for way in data.ways.values():
        tags = way.tags
        kind = None
        for key, value, mapped in area_specs:
            if tags.get(key) == value:
                kind = mapped
                break
        if kind is None:
            continue
        coords = way_coords(way, data.nodes)
        poly = polygon_from_lonlat_rings(coords)
        if poly is None:
            continue
        local = project_poly_wgs(poly)
        local = clip_to_bbox_polygon(local, bbox_poly)
        for index, part_poly in enumerate(_iter_polygonal_parts(local)):
            simplified = part_poly.simplify(config.simplify_area, preserve_topology=True)
            simplified = ensure_polygon(simplified)
            if simplified is None:
                continue
            for pindex, sp in enumerate(_iter_polygonal_parts(simplified)):
                areas.append(
                    {
                        "id": _feature_id("w", way.id)
                        + (f"#{index}" if index or pindex else "")
                        + (f".{pindex}" if pindex else ""),
                        "osmType": "way",
                        "osmId": way.id,
                        "kind": kind,
                        "name": tags.get("name"),
                        "tags": selected_tags(tags),
                        "polygon": polygon_to_rings(sp),
                    }
                )

    # --- Trees ---
    trees: list[dict[str, Any]] = []
    for node in data.nodes.values():
        if node.tags.get("natural") != "tree":
            continue
        x, z = projector.lonlat_to_local(node.lon, node.lat)
        if not bbox_poly.contains(Point(x, z)):
            continue
        from .height import parse_length_meters

        raw_h = node.tags.get("height")
        parsed = parse_length_meters(raw_h) if raw_h else None
        if parsed and parsed > 0:
            height = parsed
            height_source = "explicit"
        else:
            # Deterministic pseudo-random canopy height from OSM id.
            height = 8.0 + ((abs(node.id) * 37) % 70) / 10.0  # 8.0–14.9
            height_source = "default"
        trees.append(
            {
                "id": _feature_id("n", node.id),
                "osmType": "node",
                "osmId": node.id,
                "x": round_meters(x),
                "z": round_meters(z),
                "height": round_meters(height),
                "heightSource": height_source,
                "tags": selected_tags(node.tags),
            }
        )

    # --- Landmarks & spawn ---
    landmarks: list[dict[str, Any]] = []
    landmark_names_lower = {n.lower() for n in config.landmark_names}

    def maybe_landmark(name: str | None, geom: Polygon | None, fid: str) -> None:
        if not name:
            return
        if name.lower() not in landmark_names_lower and not any(
            key in name.lower() for key in ("old main", "schwab", "willard", "hub")
        ):
            return
        if geom is None or geom.is_empty:
            return
        c = geom.representative_point()
        landmarks.append(
            {
                "id": fid,
                "name": name,
                "x": round_meters(c.x),
                "z": round_meters(c.y),
            }
        )

    for b in building_parts + building_outlines:
        maybe_landmark(b.get("name"), b.get("_geom"), b["id"])

    # Named amenity / shop POIs (e.g. Berkey Creamery) that are OSM nodes, not buildings.
    for node in data.nodes.values():
        name = node.tags.get("name")
        if not name or name.lower() not in landmark_names_lower:
            continue
        if not (
            node.tags.get("amenity")
            or node.tags.get("shop")
            or node.tags.get("tourism")
            or node.tags.get("office")
        ):
            continue
        x, z = projector.lonlat_to_local(node.lon, node.lat)
        if not bbox_poly.contains(Point(x, z)):
            continue
        landmarks.append(
            {
                "id": _feature_id("n", node.id),
                "name": name,
                "x": round_meters(x),
                "z": round_meters(z),
            }
        )

    # Deduplicate landmarks by name keeping first.
    # Prefer earlier entries (buildings) unless a POI name is unique.
    seen_landmark_names: set[str] = set()
    unique_landmarks = []
    for lm in landmarks:
        key = lm["name"].lower()
        if key in seen_landmark_names:
            continue
        seen_landmark_names.add(key)
        unique_landmarks.append(lm)

    # --- Clip to the campus itself (no downtown, no town neighbourhoods) ---
    if region.campus_relation_id is not None:
        rel = data.relations.get(region.campus_relation_id)
        area_wgs = campus_area_polygon(rel, data) if rel is not None else None
        if area_wgs is None:
            raise RuntimeError(
                f"campus relation {region.campus_relation_id} missing from the OSM cache; refetch"
            )
        area_local = project_poly_wgs(area_wgs).intersection(bbox_poly)
        # Buildings by centroid with a small margin; streets on the edge stay whole.
        dropped = clip_to_campus(
            {
                "buildings": buildings_out,
                "roads": roads,
                "paths": paths,
                "areas": areas,
                "trees": trees,
                "landmarks": unique_landmarks,
            },
            mask_build=area_local.buffer(12),
            mask_ways=area_local.buffer(40),
        )
        print(f"[bake] Clipped to campus relation {region.campus_relation_id}: dropped {dropped}")

    spawn_x, spawn_z = projector.lonlat_to_local(region.spawn_lon, region.spawn_lat)
    # Face north => toward -Z; yaw 0 in our player faces +Z, so north is pi.
    spawn_yaw = math.radians(region.spawn_yaw_degrees)
    # Convert "facing north" convention: yawDegrees 0 means look north (-Z).
    # Player yaw uses atan2(x,z) with forward -Z at camera yaw 0 corresponding to player yaw pi.
    if region.spawn_yaw_degrees == 0:
        spawn_yaw = math.pi

    world = {
        "version": WORLD_SCHEMA_VERSION,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "region": {
            "id": region.id,
            "label": region.label,
            "bbox": {
                "south": region.bbox.south,
                "west": region.bbox.west,
                "north": region.bbox.north,
                "east": region.bbox.east,
            },
        },
        "origin": {
            "name": config.origin_name,
            "lat": config.origin_lat,
            "lon": config.origin_lon,
        },
        "projection": {
            "epsg": config.epsg,
            "name": config.raw["projection"]["name"],
            "originEasting": round_meters(projector.origin_easting, 3),
            "originNorthing": round_meters(projector.origin_northing, 3),
        },
        "coordinateConvention": {
            "unit": "meter",
            "x": "east",
            "y": "up",
            "negZ": "north",
            "description": "One unit = one meter. +X east, +Y up, -Z north.",
        },
        "attribution": {
            "text": "© OpenStreetMap contributors",
            "license": "ODbL",
            "url": "https://www.openstreetmap.org/copyright",
            "notice": "Building heights may be estimated from OSM tags (levels or building type) and are not surveyed measurements.",
        },
        "source": {
            "provider": "openstreetmap",
            "method": meta.get("method"),
            "retrievedAt": meta.get("retrievedAt"),
            "cacheFile": str(xml_path.relative_to(Path(__file__).resolve().parents[2])),
        },
        "spawn": {
            "x": round_meters(spawn_x),
            "y": 0,
            "z": round_meters(spawn_z),
            "yaw": round_meters(spawn_yaw, 4),
            "lat": region.spawn_lat,
            "lon": region.spawn_lon,
        },
        "stats": {
            "buildings": len(buildings_out),
            "buildingParts": sum(1 for b in buildings_out if b.get("isPart")),
            "suppressedOutlines": sum(1 for b in buildings_out if b.get("suppressExtrusion")),
            "roads": len(roads),
            "paths": len(paths),
            "areas": len(areas),
            "trees": len(trees),
            "landmarks": len(unique_landmarks),
            "heightSources": {
                "explicit": sum(1 for b in buildings_out if b["heightSource"] == "explicit"),
                "levels": sum(1 for b in buildings_out if b["heightSource"] == "levels"),
                "building_type": sum(
                    1 for b in buildings_out if b["heightSource"] == "building_type"
                ),
            },
        },
        "buildings": buildings_out,
        "roads": roads,
        "paths": paths,
        "areas": areas,
        "trees": trees,
        "landmarks": unique_landmarks,
    }

    out_path = PUBLIC_DATA_DIR / "world.json"
    derived_path = DERIVED_DIR / f"{region.id}.world.json"
    # Pretty copy for inspection; compact copy for the app/public folder.
    pretty = json.dumps(world, indent=2) + "\n"
    compact = json.dumps(world, separators=(",", ":")) + "\n"
    out_path.write_text(compact, encoding="utf-8")
    derived_path.write_text(pretty, encoding="utf-8")
    text = compact

    import gzip

    compressed = gzip.compress(text.encode("utf-8"), compresslevel=9)
    gzip_report = DERIVED_DIR / f"{region.id}.world.json.gz.size.txt"
    gzip_report.write_text(
        f"uncompressed_bytes={len(text.encode('utf-8'))}\n"
        f"gzip_bytes={len(compressed)}\n"
        f"gzip_kib={len(compressed)/1024:.2f}\n",
        encoding="utf-8",
    )
    # Do not write a .gz next to the public JSON (avoid double-compression confusion).
    print(
        f"[bake] Wrote {out_path} ({len(text.encode('utf-8'))} bytes; "
        f"gzip would be {len(compressed)} bytes / {len(compressed)/1024:.1f} KiB)"
    )
    print(f"[bake] Stats: {json.dumps(world['stats'])}")
    return out_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Bake OSM cache into world.json")
    parser.add_argument("--region", default=None)
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Use cached OSM only; fail if cache is missing",
    )
    args = parser.parse_args(argv)
    try:
        bake_region(args.region, offline=args.offline)
    except FileNotFoundError as exc:
        print(f"[bake] {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
