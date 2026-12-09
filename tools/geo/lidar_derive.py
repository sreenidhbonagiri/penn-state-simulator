"""Derive building and tree heights from the binned campus LiDAR (offline).

    python -I tools/geo/lidar_derive.py ACC.npz [REPORT.json]

ACC.npz comes from lidar_grid.py (1 m grids over the terrain bounds). Writes
public/data/lidar-heights.json, which is Penn State OPP-derived like
gis-surfaces.json and carries the same use constraints:

- `buildings`: id -> height (m) above the footprint base the simulator uses
  (lowest terrain at the outline vertices and centroid). The roof is the
  median of building-class returns inside the outline (the main roof of a
  flat building, mid-slope of a pitched one, whose roof the simulator adds
  above the wall top), shrunk by
  0.6 m so wall-edge spill does not count. Outlines with less than 30 %
  return coverage are left out.
- `trees`: OSM tree id -> [height, crown radius] from the canopy height
  model (vegetation returns above ground) within 3 m of the mapped point.
- `treetops`: [x, z, height, crown radius] for every other tree crown: local
  maxima of the smoothed canopy height model with a window that grows with
  height (a variable-window treetop finder), at least 4 m tall.
- `coverage`: local bounds where the survey has returns, so the runtime can
  drop procedural woods filler there.

Standalone (numpy and shapely only) and run with -I, as the grids derive from
downloaded files.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "public" / "data"
CELL = 1.0
ROOF_PERCENTILE = 50
EDGE_SHRINK = 0.6
MIN_COVERAGE = 0.3
MIN_TREE = 4.0
OSM_TREE_RADIUS = 3.0
# OPP classes a trunk cannot stand in (a crown may overhang them).
HARD = {"parking", "parking_concrete", "road", "road_concrete", "asphalt", "concrete", "pavers", "brick",
        "steps", "rubber", "water", "curb", "court_green", "court_blue", "court_asphalt", "track_red",
        "track_black", "synthetic_turf", "paint_yellow", "paint_white"}
TRUNK_SHIFT = 3.0

USE_CONSTRAINTS = (
    "Derived from the Penn State Office of Physical Plant 2022 campus LiDAR (PASDA dataset 5045), "
    "provided as is for planning purposes only. Penn State asks to be notified annually of "
    "customizing work. Not cleared for redistribution: confirm with OPP before publishing a build that includes this file."
)


class Terrain:
    def __init__(self) -> None:
        meta = json.loads((DATA / "terrain.json").read_text())
        self.w, self.h = meta["width"], meta["height"]
        self.sp = meta["spacingMeters"]
        self.ox, self.oz = meta["originLocal"]["x"], meta["originLocal"]["z"]
        cm = np.fromfile(DATA / "terrain.bin", "<i2").reshape(self.h, self.w).astype(np.int32)
        if meta.get("predictor") == "gradient":
            # Gradient-predictor residuals (tools/geo/terrain_codec.py): undo by cumulative sums.
            cm = np.cumsum(np.cumsum(cm, axis=0), axis=1)
        self.hts = cm.astype(np.float64) / 100.0

    def sample(self, x: np.ndarray, z: np.ndarray) -> np.ndarray:
        """Same triangulated interpolation as TerrainSampler.sample."""
        fx = (np.asarray(x, float) - self.ox) / self.sp
        fz = (np.asarray(z, float) - self.oz) / self.sp
        ix, iz = np.floor(fx).astype(int), np.floor(fz).astype(int)
        tx, tz = fx - ix, fz - iz
        x0 = np.clip(ix, 0, self.w - 1)
        z0 = np.clip(iz, 0, self.h - 1)
        x1 = np.minimum(x0 + 1, self.w - 1)
        z1 = np.minimum(z0 + 1, self.h - 1)
        h00, h10 = self.hts[z0, x0], self.hts[z0, x1]
        h01, h11 = self.hts[z1, x0], self.hts[z1, x1]
        lower = tx + tz <= 1
        a = h00 * (1 - tx - tz) + h10 * tx + h01 * tz
        b = h11 * (tx + tz - 1) + h01 * (1 - tx) + h10 * (1 - tz)
        return np.where(lower, a, b)


def max_filter(a: np.ndarray, r: int) -> np.ndarray:
    """Square max filter of radius r (separable, edges padded with -inf)."""
    out = a
    for axis in (0, 1):
        pad = [(0, 0), (0, 0)]
        pad[axis] = (r, r)
        p = np.pad(out, pad, constant_values=-np.inf)
        n = out.shape[axis]
        acc = np.full(out.shape, -np.inf, a.dtype)
        for k in range(2 * r + 1):
            sl = [slice(None), slice(None)]
            sl[axis] = slice(k, k + n)
            np.maximum(acc, p[tuple(sl)], out=acc)
        out = acc
    return out


def mean3(a: np.ndarray) -> np.ndarray:
    p = np.pad(a, 1, mode="edge")
    s = sum(p[i:i + a.shape[0], j:j + a.shape[1]] for i in range(3) for j in range(3))
    return s / 9.0


def crown_radius(chm: np.ndarray, r: int, c: int, top: float) -> float:
    """Mean distance along 8 rays to where the canopy falls below 55 % of the top."""
    hh, ww = chm.shape
    dists = []
    for dr, dc in ((0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
        step = np.hypot(dr, dc)
        d = 0.0
        for k in range(1, 11):
            rr, cc = r + dr * k, c + dc * k
            if not (0 <= rr < hh and 0 <= cc < ww):
                break
            v = chm[rr, cc]
            if v < 0.55 * top or v > top + 0.5:
                break
            d = k * step
        dists.append(d + 0.5)
    return float(np.clip(np.mean(dists), 1.5, 0.45 * top + 1.0))


def load_buildings() -> list[dict]:
    out = []
    out += json.loads((DATA / "world.json").read_text())["buildings"]
    gis = DATA / "gis-surfaces.json"
    if gis.exists():
        out += json.loads(gis.read_text()).get("buildings", [])
    return out


def main(argv: list[str]) -> int:
    with np.load(argv[1]) as z:
        gsum, gcnt = z["gsum"], z["gcnt"]
        bmax, vmax, umax = z["bmax"], z["vmax"], z["umax"]
    terrain = json.loads((DATA / "terrain.json").read_text())
    minx, minz = terrain["boundsLocal"]["minX"], terrain["boundsLocal"]["minZ"]
    hh, ww = gsum.shape
    T = Terrain()
    xs = minx + np.arange(ww) + 0.5
    zs = minz + np.arange(hh) + 0.5

    covered = (gcnt > 0) | np.isfinite(bmax) | np.isfinite(vmax) | np.isfinite(umax)
    rows = np.nonzero(covered.any(axis=1))[0]
    cols = np.nonzero(covered.any(axis=0))[0]
    coverage = {
        "minX": float(minx + cols.min()), "maxX": float(minx + cols.max() + 1),
        "minZ": float(minz + rows.min()), "maxZ": float(minz + rows.max() + 1),
        "fraction": round(float(covered.mean()), 4),
    }

    # Ground: LiDAR mean where it has returns, otherwise the terrain grid.
    ground = np.where(gcnt > 0, gsum / np.maximum(gcnt, 1), np.nan)
    missing = ~np.isfinite(ground)
    if missing.any():
        rr, cc = np.nonzero(missing)
        ground[rr, cc] = T.sample(xs[cc], zs[rr])

    # ---- buildings ----
    heights: dict[str, float] = {}
    report = []
    for b in load_buildings():
        o = b["footprint"]["outer"]
        if len(o) < 3:
            continue
        poly = Polygon(o, b["footprint"].get("holes") or [])
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty or poly.area < 4:
            continue
        inner = poly.buffer(-EDGE_SHRINK)
        if inner.is_empty or inner.area < 2:
            inner = poly
        x0, z0, x1, z1 = inner.bounds
        c0, c1 = int(np.floor(x0 - minx)), int(np.ceil(x1 - minx))
        r0, r1 = int(np.floor(z0 - minz)), int(np.ceil(z1 - minz))
        if c1 <= 0 or r1 <= 0 or c0 >= ww or r0 >= hh:
            continue
        c0, r0 = max(c0, 0), max(r0, 0)
        c1, r1 = min(c1, ww), min(r1, hh)
        X, Z = np.meshgrid(xs[c0:c1], zs[r0:r1])
        inside = shapely.contains_xy(inner, X, Z)
        n = int(inside.sum())
        if n < 3:
            continue
        if not covered[r0:r1, c0:c1][inside].all():
            continue  # outline runs off the survey
        vals = bmax[r0:r1, c0:c1][inside]
        vals = vals[np.isfinite(vals)]
        cov = vals.size / n
        oa = np.asarray(o, float)
        cx, cz = oa[:, 0].mean(), oa[:, 1].mean()
        base = float(min(T.sample(oa[:, 0], oa[:, 1]).min(), T.sample(np.array([cx]), np.array([cz]))[0]))
        if cov < MIN_COVERAGE:
            report.append({"id": b["id"], "name": b.get("name"), "skip": "coverage", "cov": round(cov, 2)})
            continue
        top = float(np.percentile(vals, ROOF_PERCENTILE))
        h = top - base
        if h < 2.0:
            report.append({"id": b["id"], "name": b.get("name"), "skip": "low", "h": round(h, 1)})
            continue
        heights[b["id"]] = round(h, 1)
        report.append({
            "id": b["id"], "name": b.get("name"), "type": b.get("building"), "src": b.get("heightSource"),
            "old": b.get("height"), "lidar": round(h, 1), "max": round(float(vals.max()) - base, 1), "cov": round(cov, 2),
        })

    # ---- canopy height model ----
    chm = np.where(np.isfinite(vmax), vmax - ground, 0.0)
    chm = np.where(np.isfinite(bmax), 0.0, chm)  # roofs are not crowns
    chm = np.clip(chm, 0.0, 45.0)
    smooth = mean3(chm)
    tops = np.zeros_like(smooth, bool)
    for r, lo, hi in ((2, MIN_TREE, 10.0), (3, 10.0, 18.0), (4, 18.0, 99.0)):
        band = (smooth >= lo) & (smooth < hi)
        tops |= band & (smooth >= max_filter(smooth, r))
    rr, cc = np.nonzero(tops)
    raw_top = max_filter(chm, 1)

    # OSM trees: height and crown from the nearest crown within 3 m.
    world = json.loads((DATA / "world.json").read_text())
    trees: dict[str, list[float]] = {}
    osm_xy = []
    for t in world["trees"]:
        c, r = int(np.floor(t["x"] - minx)), int(np.floor(t["z"] - minz))
        if not (0 <= r < hh and 0 <= c < ww) or not covered[r, c]:
            continue
        osm_xy.append((t["x"], t["z"]))
        k = int(np.ceil(OSM_TREE_RADIUS))
        win = chm[max(r - k, 0):r + k + 1, max(c - k, 0):c + k + 1]
        if win.size == 0 or win.max() < 3.0:
            continue
        wr, wc = np.unravel_index(int(np.argmax(win)), win.shape)
        pr, pc = max(r - k, 0) + wr, max(c - k, 0) + wc
        top = float(win.max())
        trees[t["id"]] = [round(top, 1), round(crown_radius(smooth, pr, pc, top), 1)]

    # Every other crown. Neighbouring cells of one flat crown can tie as
    # maxima, so keep the tallest first and drop any candidate within half
    # its crown radius (at least 2.5 m) of a crown already kept.
    osm_set = set(osm_xy)
    cands = []
    for r, c in zip(rr, cc):
        top = float(raw_top[r, c])
        if top >= MIN_TREE:
            cands.append((top, int(r), int(c)))
    cands.sort(reverse=True)
    kept: dict[tuple[int, int], list[tuple[float, float]]] = {}
    for x, z in osm_xy:
        kept.setdefault((int(x // 8), int(z // 8)), []).append((x, z))
    # Pavement and roofs: a crown centred over them has its trunk beside
    # them (street trees overhang walks and kerbs).
    hard = []
    gis = DATA / "gis-surfaces.json"
    if gis.exists():
        for p in json.loads(gis.read_text())["polygons"]:
            if p["c"] in HARD and len(p["o"]) >= 3:
                poly = Polygon(p["o"], p.get("h") or [])
                hard.append(poly if poly.is_valid else poly.buffer(0))
    for b in load_buildings():
        if len(b["footprint"]["outer"]) >= 3:
            poly = Polygon(b["footprint"]["outer"])
            hard.append(poly if poly.is_valid else poly.buffer(0))
    blocked = shapely.union_all(hard)
    shapely.prepare(blocked)
    rings = [(d * np.cos(a), d * np.sin(a)) for d in (0.75, 1.5, 2.25, TRUNK_SHIFT)
             for a in np.linspace(0, 2 * np.pi, 16, endpoint=False)]
    moved = dropped = 0
    treetops = []
    for top, r, c in cands:
        x, z = float(xs[c]), float(zs[r])
        if shapely.contains_xy(blocked, x, z):
            ok = [(x + dx, z + dz) for dx, dz in rings]
            free = ~shapely.contains_xy(blocked, np.array([q[0] for q in ok]), np.array([q[1] for q in ok]))
            if not free.any():
                dropped += 1
                continue
            x, z = ok[int(np.argmax(free))]  # rings run nearest first
            moved += 1
        rad = crown_radius(smooth, r, c, top)
        gap = max(2.5, 0.5 * rad)
        near = False
        gx, gz = int(x // 8), int(z // 8)
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for px, pz in kept.get((gx + dx, gz + dz), ()):
                    if np.hypot(px - x, pz - z) < max(gap, OSM_TREE_RADIUS + 0.5 if (px, pz) in osm_set else 0):
                        near = True
        if near:
            continue
        kept.setdefault((gx, gz), []).append((x, z))
        treetops.append([round(x, 1), round(z, 1), round(top, 1), round(rad, 1)])
    print(f"trunks moved off pavement/roofs: {moved}, dropped: {dropped}")

    out = {
        "version": 1,
        "source": "Penn State OPP campus LiDAR 2022 (PASDA dataset 5045), Woolpert, flown April 2022",
        "useConstraints": USE_CONSTRAINTS,
        "method": {"cell": CELL, "roofPercentile": ROOF_PERCENTILE, "edgeShrink": EDGE_SHRINK,
                   "minCoverage": MIN_COVERAGE, "minTree": MIN_TREE},
        "coverage": coverage,
        "buildings": heights,
        "trees": trees,
        "treetops": treetops,
    }
    (DATA / "lidar-heights.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    if len(argv) > 2:
        Path(argv[2]).write_text(json.dumps(report, indent=0))
    print(json.dumps({"coverage": coverage, "buildings": len(heights), "skipped": sum("skip" in r for r in report),
                      "osmTrees": len(trees), "treetops": len(treetops)}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
