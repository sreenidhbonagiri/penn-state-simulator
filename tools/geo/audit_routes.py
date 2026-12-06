"""Audit the baked campus map for walkability problems.

Reads public/data/world.json and reports:
  * slivers   - small pockets of lawn enclosed by pavement (holes in the union
                of path and road surfaces) that no mapped area, building or
                tree explains; small or thin ones are marked `fill` and
                --write-fills paves them (public/data/pavement-fills.json);
  * rings     - closed footways that enclose a tiny island;
  * wall_ends - path ends that stop against a low raised part (terrace,
                plinth, retaining wall) rather than a building entrance;
  * dangling  - path ends that touch nothing paved and no building.

Usage: .venv/bin/python -m tools.geo.audit_routes [--json out.json]
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]

SLIVER_MAX_AREA = 25.0  # m2: larger enclosed lawns are real lawns
SLIVER_THIN = 0.9  # m: area / perimeter below this is a thin strip
RING_MAX_AREA = 15.0
WALL_PART_MAX_HEIGHT = 4.5
PATH_COVERAGE_EXPAND = 0.1  # keep in step with SurfaceGenerator.ts
# Pockets paved over by pavement-fills.json: any under FILL_MAX_AREA, or thin
# strips (thickness under FILL_THIN) up to SLIVER_MAX_AREA. Hairline seams
# under FILL_MIN_AREA are already closed by the render-time growth.
FILL_MIN_AREA = 0.05
FILL_MAX_AREA = 6.0
FILL_THIN = 0.7


def poly(rec: dict) -> Polygon | None:
    p = rec.get("polygon") or rec.get("footprint")
    if not p or len(p.get("outer", [])) < 3:
        return None
    g = Polygon(p["outer"], p.get("holes") or [])
    if not g.is_valid:
        g = g.buffer(0)
    return g if not g.is_empty else None


def audit(world: dict) -> dict:
    paved_recs = [r for r in world["paths"] + world["roads"] if poly(r) is not None]
    paved = [poly(r) for r in paved_recs]
    # Paths are drawn grown by PATH_COVERAGE_EXPAND (SurfaceGenerator.ts).
    path_ids = {id(r) for r in world["paths"]}
    union = unary_union([
        g.buffer(PATH_COVERAGE_EXPAND, join_style=2) if id(r) in path_ids else g
        for r, g in zip(paved_recs, paved)
    ])
    areas = [(a, poly(a)) for a in world["areas"]]
    areas = [(a, g) for a, g in areas if g is not None]
    buildings = [(b, poly(b)) for b in world["buildings"]]
    buildings = [(b, g) for b, g in buildings if g is not None]
    b_tree = STRtree([g for _, g in buildings])
    a_tree = STRtree([g for _, g in areas])
    p_tree = STRtree(paved)
    trees = [Point(t["x"], t["z"]) for t in world["trees"]]
    t_tree = STRtree(trees) if trees else None

    # --- slivers: holes in the paved union ---
    slivers = []
    geoms = getattr(union, "geoms", [union])
    for g in geoms:
        for ring in g.interiors:
            hole = Polygon(ring)
            if hole.area > SLIVER_MAX_AREA and hole.area / max(hole.length, 1e-6) > SLIVER_THIN:
                continue
            explained = False
            for i in b_tree.query(hole):
                if buildings[i][1].intersection(hole).area > 0.3 * hole.area:
                    explained = True
                    break
            if not explained:
                for i in a_tree.query(hole):
                    a = areas[i][0]
                    if a["kind"] in ("garden", "wood", "water") and areas[i][1].intersection(hole).area > 0.3 * hole.area:
                        explained = True
                        break
            if not explained and t_tree is not None and len(t_tree.query(hole, predicate="contains")) > 0:
                explained = True  # a tree pit / planted island
            if explained:
                continue
            c = hole.representative_point()
            thickness = hole.area / max(hole.length, 1e-6) * 2
            # Neighbour that shares most of the pocket's edge (walks before roads).
            best, best_len = None, 0.0
            edge = hole.exterior.buffer(PATH_COVERAGE_EXPAND + 0.15)
            for i in p_tree.query(edge):
                shared = paved[i].intersection(edge).area * (1.5 if id(paved_recs[i]) in path_ids else 1.0)
                if shared > best_len:
                    best, best_len = paved_recs[i], shared
            slivers.append({
                "x": round(c.x, 1), "z": round(c.y, 1),
                "area": round(hole.area, 2),
                "thickness": round(thickness, 2),
                "neighbour": best["id"] if best else None,
                "fill": hole.area >= FILL_MIN_AREA and (
                    hole.area <= FILL_MAX_AREA or (hole.area <= SLIVER_MAX_AREA and thickness < FILL_THIN)
                ),
                "outer": [[round(x, 2), round(z, 2)] for x, z in hole.exterior.coords[:-1]],
            })

    # --- tiny closed footway rings ---
    rings = []
    for r in world["paths"]:
        cl = r.get("centerline") or []
        if len(cl) >= 4 and math.dist(cl[0], cl[-1]) < 0.01:
            inner = Polygon(cl)
            if inner.is_valid and inner.area < RING_MAX_AREA:
                c = inner.representative_point()
                rings.append({"id": r["id"], "x": round(c.x, 1), "z": round(c.y, 1), "area": round(inner.area, 1)})

    # --- path ends ---
    wall_ends = []
    dangling = []
    for idx, r in enumerate(paved_recs):
        if r not in world["paths"] or r["highway"] == "steps":
            continue
        cl = r.get("centerline") or []
        if len(cl) < 2:
            continue
        for end, prev in ((cl[0], cl[1]), (cl[-1], cl[-2])):
            pt = Point(end)
            # Touches another paved surface (other than itself)?
            touches = any(
                paved_recs[i] is not r and paved[i].distance(pt) < 0.6
                for i in p_tree.query(pt.buffer(0.6))
            )
            near_b = [(buildings[i][0], buildings[i][1].distance(pt)) for i in b_tree.query(pt.buffer(1.5))]
            near_b = [(b, d) for b, d in near_b if d < 1.5]
            if not touches and not near_b:
                dangling.append({"id": r["id"], "x": round(end[0], 1), "z": round(end[1], 1)})
                continue
            for b, d in near_b:
                low = b.get("height", 99) <= WALL_PART_MAX_HEIGHT and b.get("building") not in ("steps",)
                # building=roof / carport are drawn as canopies on posts
                # (BuildingGenerator.ts), so a path may run underneath.
                if low and (b.get("isPart") or b.get("building") in ("wall", "yes")):
                    # Is the path heading into it?
                    dx, dz = end[0] - prev[0], end[1] - prev[1]
                    ahead = Point(end[0] + dx / max(math.hypot(dx, dz), 1e-6) * 1.5,
                                  end[1] + dz / max(math.hypot(dx, dz), 1e-6) * 1.5)
                    bg = poly(b)
                    if bg is not None and bg.distance(ahead) < 0.3:
                        wall_ends.append({"id": r["id"], "x": round(end[0], 1), "z": round(end[1], 1),
                                          "against": b["id"], "height": b.get("height")})
                        break

    return {
        "summary": {
            "slivers": len(slivers),
            "fills": sum(1 for s in slivers if s["fill"]),
            "rings": len(rings),
            "wall_ends": len(wall_ends),
            "dangling": len(dangling),
        },
        "slivers": sorted(slivers, key=lambda s: s["area"]),
        "rings": rings,
        "wall_ends": wall_ends,
        "dangling": dangling,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path)
    ap.add_argument("--write-fills", action="store_true",
                    help="write public/data/pavement-fills.json for the pockets marked fill")
    args = ap.parse_args()
    world = json.loads((ROOT / "public/data/world.json").read_text())
    report = audit(world)
    print(json.dumps(report["summary"]))
    if args.write_fills:
        fills = [
            {"id": f"fill{i}", "neighbour": s["neighbour"], "outer": s["outer"]}
            for i, s in enumerate(x for x in report["slivers"] if x["fill"] and x["neighbour"])
        ]
        out = ROOT / "public/data/pavement-fills.json"
        out.write_text(json.dumps({
            "source": "tools/geo/audit_routes.py --write-fills (derived from world.json)",
            "fills": fills,
        }, separators=(",", ":")))
        print(f"wrote {len(fills)} fills to {out.relative_to(ROOT)}")
    if args.json:
        args.json.write_text(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
