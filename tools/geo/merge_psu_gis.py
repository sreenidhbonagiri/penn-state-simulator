"""Merge cached Penn State OPP GIS layers into the baked world (offline).

Reads data/cache/psu_gis/<region>/ (see fetch_psu_gis.py) and the baked
public/data/world.json, then writes:

* public/data/gis-surfaces.json — classified ground polygons (roads, parking,
  walks by material, steps, curbs, courts, tracks, synthetic turf, markings,
  planting beds, woods), thin painted lines (parking stripes, field lines,
  crosswalk edges), site walls, and the OSM road/path ids whose drawn ribbon
  the official pavement replaces.
* buildings (in the same file): official building polygons with no OSM
  counterpart (id "psu:<BLDG_NUM or OBJECTID>"), marked heightSource
  "building_type" with a type-based height; the loader appends them. OSM
  buildings stay the primary source (names, heights, parts, landmarks); their
  outlines match the official ones closely (IoU 0.88 over campus).

world.json is read, never written: everything derived from PSU OPP data lives
in gis-surfaces.json, so the ODbL OSM bake stays separate and the PSU layer
can be dropped by deleting one file (its redistribution terms differ; see
docs/GEO_PIPELINE.md).

Precedence (low to high) is encoded by class order in CLASS_ORDER; the
renderer lifts and biases each class in that order.
"""

from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon, box, mapping, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

from . import facilities as fac
from .config import CACHE_DIR, PUBLIC_DATA_DIR, load_config
from .project import LocalProjector
from .wall_passages import open_passages

# Low to high: later classes draw over earlier ones where polygons overlap.
CLASS_ORDER = [
    "wood",
    "bed",
    "sports_grass",
    "dirt",
    "sand",
    "gravel",
    "synthetic_turf",
    "track_red",
    "track_black",
    "court_green",
    "court_blue",
    "court_asphalt",
    "parking",
    "parking_concrete",
    "road",
    "road_concrete",
    "asphalt",
    "concrete",
    "pavers",
    "brick",
    "steps",
    "rubber",
    "water",
    "pool",
    "curb",
    "paint_yellow",
    "paint_white",
]

# Landmarks whose OSM outline is not solid at ground level (plazas and streets
# pass under them): pavement under them is kept.
OPEN_UNDER = {"w431220608", "r5760727"}

SIMPLIFY = 0.08
MIN_AREA = 0.15


USE_CONSTRAINTS = (
    "Penn State OPP planimetric data via PASDA, provided as is. Per the OPP metadata the user may "
    "translate and add value to the files for use on its own hardware and must notify the University "
    "annually of customizing or value-adding work. Public redistribution is not clearly granted: "
    "confirm with OPP before publishing a build that includes this file."
)


def _walk_class(p: dict[str, Any]) -> str | None:
    layer = (p.get("LAYER") or "").strip()
    mat = (p.get("MATERIAL") or "").strip().lower()
    if layer == "L-SITE-WALK-DECK":
        return None  # raised decks are modelled by landmarks
    if layer == "L-SITE-WALK-STEPS":
        return "steps"
    if mat == "brick paver":
        return "brick"
    if mat in ("concrete paver", "paver", "asphalt paver", "bluestone", "flagstone", "granite") or layer == "L-SITE-WALK-PAVER":
        return "pavers"
    if mat == "asphalt" or layer == "L-SITE-WALK-BITUM":
        return "asphalt"
    if mat == "gravel" or layer == "L-SITE-WALK-UNPV":
        return "gravel"
    if mat == "rubber":
        return "rubber"
    return "concrete"


# Keep the surveyed finish without changing the walk's lift or routing class.
PAVER_FINISHES = {
    "bluestone": "bluestone", "flagstone": "flagstone", "granite": "granite",
    "concrete": "concrete", "concrete paver": "concrete",
    "samped concrete": "concrete", "stamped concrete": "concrete",
    "asphalt paver": "asphalt", "gravel": "gravel",
}


def _road_class(p: dict[str, Any]) -> str:
    layer = p.get("LAYER") or ""
    if layer.endswith("UNPV"):
        return "gravel"
    if layer.endswith("PAVER"):
        return "pavers"
    if layer.endswith("CONC"):
        return "road_concrete"
    return "road"


def _parking_class(p: dict[str, Any]) -> str:
    layer = p.get("LAYER") or ""
    if layer.endswith("UNPV"):
        return "gravel"
    if layer.endswith("PAVER"):
        return "pavers"
    if layer.endswith("CONC"):
        return "parking_concrete"
    return "parking"


MISC = {
    "curb": "curb",
    "gravel": "gravel",
    "gravel bed": "gravel",
    "concrete tennis - blue": "court_blue",
    "concrete tennis - green": "court_green",
    "bituminous basketball": "court_asphalt",
    "bituminous": "asphalt",
    "water feature": "water",
}

REC = {
    "white markings": "paint_white",
    "yellow markings": "paint_yellow",
    "sand": "sand",
    "track - red": "track_red",
    "track - black": "track_black",
    "turf": "synthetic_turf",
    "grass": "sports_grass",
    "dirt": "dirt",
    "concrete": "concrete",
}


def _polys(g) -> Iterable[Polygon]:
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    if isinstance(g, MultiPolygon):
        return list(g.geoms)
    return [x for x in getattr(g, "geoms", []) if isinstance(x, Polygon)]


def _ring(coords) -> list[list[float]]:
    pts = [[round(x, 2), round(z, 2)] for x, z in list(coords)[:-1]]
    return pts


def _building_height(name: str) -> float:
    n = name.lower()
    if any(k in n for k in ("pool", "shed", "shelter", "kiosk", "booth", "storage", "tank", "hut", "restroom")):
        return 4.0
    if "indoor practice" in n:
        return 22.0
    if "stadium" in n or "field" in n:
        return 8.0
    return 10.0


def merge(region_id: str) -> dict[str, Any]:
    cfg = load_config()
    proj = LocalProjector.create(cfg.epsg, cfg.origin_lon, cfg.origin_lat)
    src = CACHE_DIR / "psu_gis" / region_id
    meta = json.loads((src / "meta.json").read_text())
    world_path = PUBLIC_DATA_DIR / "world.json"
    world = json.loads(world_path.read_text())
    terrain = json.loads((PUBLIC_DATA_DIR / "terrain.json").read_text())
    tb = terrain.get("boundsLocal") or {}
    clip = box(tb.get("minX", -1e9), tb.get("minZ", -1e9), tb.get("maxX", 1e9), tb.get("maxZ", 1e9))

    def to_local(geom: dict[str, Any]):
        def conv(c):
            if isinstance(c[0], (int, float)):
                x, z = proj.lonlat_to_local(c[0], c[1])
                return [x, z]
            return [conv(v) for v in c]

        g = shape({"type": geom["type"], "coordinates": conv(geom["coordinates"])})
        if not g.is_valid:
            g = g.buffer(0)
        return g

    def layer(key: str):
        path = src / f"{key}.geojson"
        if not path.exists():
            return []
        out = []
        for f in json.loads(path.read_text())["features"]:
            if not f.get("geometry"):
                continue
            out.append((to_local(f["geometry"]), f.get("properties") or {}))
        return out

    # Building solids the ground stays out of (except landmarks open beneath).
    solids = []
    for b in world["buildings"]:
        if b.get("isPart") or b["id"] in OPEN_UNDER or (b.get("minHeight") or 0) > 0:
            continue
        ring = b["footprint"]["outer"]
        if len(ring) >= 3:
            p = Polygon(ring, b["footprint"].get("holes") or [])
            solids.append(p if p.is_valid else p.buffer(0))
    solid_tree = STRtree(solids)

    polygons: list[dict[str, Any]] = []
    counts: Counter = Counter()

    def add(g, cls: str | None, src: str | None = None, finish: str | None = None) -> None:
        if cls is None:
            return
        g = g.intersection(clip)
        if g.is_empty:
            return
        near = [solids[i] for i in solid_tree.query(g)]
        if near and cls not in ("paint_white", "paint_yellow"):
            g = g.difference(unary_union(near))
        g = g.simplify(SIMPLIFY, preserve_topology=True)
        for p in _polys(g):
            if p.area < MIN_AREA:
                continue
            e = {"c": cls, "o": _ring(p.exterior.coords), "h": [_ring(r.coords) for r in p.interiors if Polygon(r).area > 0.2]}
            if src:
                e["s"] = src
            if finish:
                e["m"] = finish
            polygons.append(e)
            counts[cls] += 1

    for g, p in layer("roads"):
        add(g, _road_class(p))
    for g, p in layer("parking"):
        add(g, _parking_class(p))
    for g, p in layer("sidewalks"):
        cls = _walk_class(p)
        finish = PAVER_FINISHES.get((p.get("MATERIAL") or "").strip().lower()) if cls == "pavers" else None
        add(g, cls, finish=finish)
    for g, p in layer("misc_paved"):
        cat = (p.get("CATEGORY") or "").strip().lower()
        if (p.get("LAYER") or "") == "TURF":
            continue
        add(g, MISC.get(cat, "concrete"))
    for g, p in layer("recreation"):
        cat = (p.get("CATEGORY") or "").strip().lower()
        add(g, REC.get(cat))
    for g, p in layer("crosswalks"):
        add(g, "paint_white")
    for g, p in layer("planting_beds"):
        if (p.get("LAYER") or "") == "TURF":
            continue
        add(g, "bed")
    for g, p in layer("wooded"):
        add(g, "wood")

    order = {c: i for i, c in enumerate(CLASS_ORDER)}
    polygons.sort(key=lambda e: order[e["c"]])

    # Painted lines: parking bays, field lines, crosswalk edges.
    lines: list[dict[str, Any]] = []

    def add_line(g, cls: str, width: float) -> None:
        g = g.intersection(clip)
        for part in getattr(g, "geoms", [g]):
            if not isinstance(part, LineString) or part.length < 0.3:
                continue
            part = part.simplify(0.03)
            lines.append({"c": cls, "w": width, "p": [[round(x, 2), round(z, 2)] for x, z in part.coords]})
            counts[f"line:{cls}"] += 1

    for g, p in layer("parking_stripes"):
        add_line(g, "stripe_blue" if (p.get("CATEGORY") or "").strip() == "ADA" else "stripe_white", 0.1)
    for g, p in layer("recreation_lines"):
        if (p.get("LAYER") or "") == "L-SITE-SPRT-STRP":
            add_line(g, "field_line", 0.1)
    for g, p in layer("crosswalk_lines"):
        add_line(g, "stripe_white", 0.15)

    walls = []
    for g, p in layer("walls"):
        if (p.get("LAYER") or "") == "TURF":
            continue
        g = g.intersection(clip).simplify(0.05, preserve_topology=True)
        for poly in _polys(g):
            if poly.area < 0.1:
                continue
            walls.append({"o": _ring(poly.exterior.coords)})
    # Ways mapped through a wall pass through an opening the outline omits.
    walls, counts["wallsOpened"] = open_passages(walls, world["roads"] + world["paths"])
    counts["walls"] = len(walls)

    # OSM ribbons the official pavement replaces (mostly covered by it).
    paved = unary_union([shape({"type": "Polygon", "coordinates": [e["o"] + [e["o"][0]]]}).buffer(0) for e in polygons if e["c"] not in ("wood", "bed", "sports_grass", "paint_white", "paint_yellow", "curb")])
    paved_tree_geoms = list(_polys(paved))
    ptree = STRtree(paved_tree_geoms)

    def covered(poly_json) -> float:
        if not poly_json or len(poly_json.get("outer", [])) < 3:
            return 0.0
        g = Polygon(poly_json["outer"]).buffer(0)
        if g.area <= 0:
            return 0.0
        hit = sum(g.intersection(paved_tree_geoms[i]).area for i in ptree.query(g))
        return hit / g.area

    suppress_roads = [r["id"] for r in world["roads"] if covered(r.get("polygon")) >= 0.5]
    suppress_paths = [p["id"] for p in world["paths"] if covered(p.get("polygon")) >= 0.5]

    # Buildings in the official layer with no OSM counterpart.
    boundary = unary_union([g for g, _ in layer("boundary")])
    osm_polys = [s for s in solids]
    osm_all = []
    for b in world["buildings"]:
        if b.get("isPart"):
            continue
        ring = b["footprint"]["outer"]
        if len(ring) >= 3:
            p = Polygon(ring).buffer(0)
            osm_all.append(p)
    otree = STRtree(osm_all)
    world["buildings"] = [b for b in world["buildings"] if not str(b["id"]).startswith("psu:")]
    psu_buildings: list[dict[str, Any]] = []
    pools: list = []
    template = next(b for b in world["buildings"] if not b.get("isPart"))
    added = []
    for g, p in layer("buildings"):
        name = (p.get("BLDG_NAME") or "").strip() or None
        if name in ("<Null>", "Null"):
            name = None
        if g.area < 40 or not clip.contains(g.centroid) or not boundary.contains(g.centroid):
            continue
        if name and "water tower" in name.lower():
            continue  # a tank on legs, not a box
        if name and "outdoor swimming pool" in name.lower():
            pools.append(g)  # the basin: the deck polygon has exactly this hole
            continue
        ov = sum(g.intersection(osm_all[i]).area for i in otree.query(g))
        if ov >= 0.2 * g.area:
            continue
        for poly in _polys(g.simplify(0.15, preserve_topology=True)):
            if poly.area < 40:
                continue
            num = (p.get("BLDG_NUM") or "").strip()
            if not num or num == "<Null>":
                num = f"oid{p.get('OBJECTID')}"
            h = _building_height(name or "")
            entry = {k: None for k in template}
            entry.update(
                {
                    "id": f"psu:{num}" + ("" if len(_polys(g)) == 1 else f":{len(added)}"),
                    "osmType": "psu_opp",
                    "osmId": 0,
                    "name": name,
                    "building": "university",
                    "height": h,
                    "minHeight": 0.0,
                    "heightSource": "building_type",
                    "levels": None,
                    "rawHeight": None,
                    "rawLevels": None,
                    "tags": {"building": "university", "source": "PSU OPP Buildings 202605", **({"name": name} if name else {})},
                    "isPart": False,
                    "parentId": None,
                    "footprint": {"outer": _ring(poly.exterior.coords), "holes": [_ring(r.coords) for r in poly.interiors]},
                    "hasParts": False,
                    "suppressExtrusion": False,
                }
            )
            psu_buildings.append(entry)
            added.append((entry["id"], name, round(poly.area)))
    src_note = "Penn State Office of Physical Plant GIS via PASDA (PSU_Campus MapServer, layers dated 2025-07 / 2026-05)"

    # Located props: blue-light emergency phones from "Improvements Other
    # Than Buildings" (the only street-furniture inventory the service has).
    points: list[dict[str, Any]] = []
    for g, p in layer("improvements"):
        name = (p.get("BLDG_NAME") or "").strip()
        if not name.lower().startswith("e phone") or g.geom_type != "Point":
            continue
        if not clip.contains(g):
            continue
        points.append({"k": "phone", "x": round(g.x, 2), "z": round(g.y, 2), "name": name})

    # Recreation equipment, fences, stands and lots missing from the parking
    # layer (tools/geo/facilities.py). Pools and rebuilt lots join the surfaces.
    for g in pools:
        add(g, "pool")
    sport_lines: dict[str, list] = {}
    bleachers: list = []
    for g, p in layer("recreation_lines"):
        lay = p.get("LAYER") or ""
        for part in fac._lines(g.intersection(clip)):
            if lay == "L-SITE-SPRT-STRP":
                sport_lines.setdefault((p.get("SPORT") or "").strip(), []).append(part)
            elif lay == "L-SITE-SPRT-BLCH":
                bleachers.append(part)
    sand = [poly for g, p in layer("recreation") if (p.get("CATEGORY") or "").strip().lower() == "sand" for poly in _polys(g)]
    stadium = next((Polygon(b["footprint"]["outer"]).buffer(0) for b in world["buildings"] if b["id"] == "r1637058"), None)
    equipment = fac.sports_equipment(sport_lines, sand, stadium)
    equipment = fac.drop_not_present(equipment)

    hard_classes = {"parking", "parking_concrete", "road", "road_concrete", "asphalt", "concrete", "pavers", "brick", "steps", "gravel", "court_asphalt", "court_blue", "court_green", "curb", "pool"}

    def polys_of(classes: set[str]) -> list:
        out = []
        for e in polygons:
            if e["c"] in classes:
                q = Polygon(e["o"], e.get("h") or [])
                out.append(q if q.is_valid else q.buffer(0))
        return out

    def union_of(classes: set[str]):
        geoms = polys_of(classes)
        return unary_union(geoms) if geoms else None

    hard_list = polys_of(hard_classes)
    hard_tree = STRtree(hard_list)
    stripes = [part for g, p in layer("parking_stripes") for part in fac._lines(g.intersection(clip))]
    stalls = []
    for st in stripes:
        if st.length > fac.STALL_MAX or st.length < 1.5:
            continue
        c = st.centroid
        if any(hard_list[i].distance(c) < 0.3 for i in hard_tree.query(c.buffer(0.3))):
            continue
        stalls.append(st)
    block_list = polys_of(set(CLASS_ORDER) - {"wood", "paint_white", "paint_yellow"}) + list(solids)
    block_tree = STRtree(block_list)

    def local_block(g):
        hits = [block_list[i] for i in block_tree.query(g)]
        return unary_union(hits) if hits else None

    lots = fac.lots_from_stripes(stalls, local_block)
    for lot in lots:
        add(lot, "parking", "stripes")
    counts["rebuiltLots"] = len(lots)
    counts["rebuiltLotArea"] = round(sum(l.area for l in lots))
    polygons.sort(key=lambda e: order[e["c"]])

    walks = union_of({"concrete", "asphalt", "pavers", "brick", "steps"})
    courts = union_of({"court_blue", "court_green"})
    nets = [Point(e["x"], e["z"]) for e in equipment if e["k"] == "tennis_net"]
    enclosures = []
    if courts is not None:
        for blob in _polys(courts.buffer(0.4).buffer(-0.1)):
            if any(blob.contains(n) for n in nets):
                enclosures.append(Polygon(blob.exterior.coords))
    fences = fac.fence_lines(enclosures, walks, 3.0)
    pool_union = unary_union(pools) if pools else None
    decks = []
    if pool_union is not None:
        for e in polygons:
            if e["c"] == "concrete" and e.get("h"):
                q = Polygon(e["o"])
                if q.contains(pool_union.representative_point()):
                    decks.append(q)
    fences += fac.fence_lines(decks, walks.difference(unary_union(decks)) if walks is not None and decks else walks, 2.4)
    soccer_centres = []
    for comp in fac._components(sport_lines.get("SOCCER", []), 1.2):
        c, u, v, L, W = fac._rect(MultiLineString(comp))
        if L >= 90:
            soccer_centres.append(c)
    pitches = union_of({"synthetic_turf", "sports_grass", "track_red", "track_black"})
    stands = [
        st for st in fac.stands_from_lines(bleachers, soccer_centres)
        if pitches is None or Polygon(st["o"]).intersection(pitches).area < 0.25 * Polygon(st["o"]).area
    ]
    # No light-pole inventory exists, so none are placed (real positions only).
    facilities = {"equipment": equipment, "fences": fences, "stands": stands}
    for key, val in facilities.items():
        counts[f"facilities:{key}"] = len(val)

    out = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": src_note,
        "service": meta["service"],
        "fetchedAt": meta["fetchedAt"],
        "layers": meta["layers"],
        "classOrder": CLASS_ORDER,
        "polygons": polygons,
        "lines": lines,
        "walls": walls,
        "suppress": {"roads": suppress_roads, "paths": suppress_paths},
        "buildings": psu_buildings,
        "points": points,
        "facilities": facilities,
        "useConstraints": USE_CONSTRAINTS,
    }
    (PUBLIC_DATA_DIR / "gis-surfaces.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    return {
        "polygons": len(polygons),
        "lines": len(lines),
        "walls": len(walls),
        "suppressRoads": len(suppress_roads),
        "suppressPaths": len(suppress_paths),
        "buildingsAdded": added,
        "points": len(points),
        "counts": dict(counts),
    }
