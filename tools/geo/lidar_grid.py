"""Bin a Penn State OPP 2022 campus LiDAR tile into 1 m height grids (offline).

Standalone on purpose (numpy and pyproj only): it reads downloaded LAS files,
which are untrusted input, so it is run as `python -I tools/geo/lidar_grid.py`
with no project imports and nothing taken from the tile's directory.

    python -I tools/geo/lidar_grid.py ACC.npz TILE.las [TILE.las ...]

Each tile is LAS 1.4, point format 6, NAD83(2011) / Pennsylvania North (US
feet, EPSG 6563) with NAVD88 heights in US feet. Points are projected to the
simulator's local metres (UTM 18N about the config origin, +X east, -Z north;
heights in metres above the terrain reference elevation) and binned into one
grid per class over the terrain bounds:

- ground (class 2): sum and count, for a mean;
- building (6), vegetation (3-5) and unclassified (1): highest return.

Noise (7, 18) and withheld points are skipped. ACC.npz is created on the
first run and updated after every tile, so the run can resume.
"""

from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

import numpy as np
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[2]
US_FOOT = 1200 / 3937
CELL = 1.0

POINT6 = np.dtype(
    [
        ("x", "<i4"), ("y", "<i4"), ("z", "<i4"), ("intensity", "<u2"),
        ("returns", "u1"), ("flags", "u1"), ("cls", "u1"), ("user", "u1"),
        ("angle", "<i2"), ("source", "<u2"), ("gps", "<f8"),
    ]
)


def grid_spec() -> dict:
    terrain = json.loads((ROOT / "public/data/terrain.json").read_text())
    regions = json.loads((ROOT / "tools/geo/regions.json").read_text())
    b = terrain["boundsLocal"]
    return {
        "minX": b["minX"], "minZ": b["minZ"],
        "w": int(np.ceil((b["maxX"] - b["minX"]) / CELL)),
        "h": int(np.ceil((b["maxZ"] - b["minZ"]) / CELL)),
        "ref": float(terrain["referenceElevationMeters"]),
        "origin": (float(regions["origin"]["lon"]), float(regions["origin"]["lat"])),
        "epsg": int(regions["projection"]["epsg"]),
    }


def read_las(path: Path) -> tuple[np.ndarray, tuple, tuple]:
    with open(path, "rb") as f:
        h = f.read(375)
        if h[:4] != b"LASF" or (h[24], h[25]) != (1, 4) or h[104] != 6:
            raise ValueError(f"{path.name}: expected LAS 1.4 point format 6")
        off, = struct.unpack("<I", h[96:100])
        reclen, = struct.unpack("<H", h[105:107])
        n, = struct.unpack("<Q", h[247:255])
        scale = struct.unpack("<3d", h[131:155])
        offset = struct.unpack("<3d", h[155:179])
        if reclen != POINT6.itemsize:
            dt = np.dtype({"names": list(POINT6.names), "formats": [POINT6.fields[k][0] for k in POINT6.names],
                           "offsets": [POINT6.fields[k][1] for k in POINT6.names], "itemsize": reclen})
        else:
            dt = POINT6
        f.seek(off)
        pts = np.fromfile(f, dtype=dt, count=n)
    return pts, scale, offset


def empty(spec: dict) -> dict[str, np.ndarray]:
    shape = (spec["h"], spec["w"])
    return {
        "gsum": np.zeros(shape, np.float64),
        "gcnt": np.zeros(shape, np.uint16),
        "bmax": np.full(shape, -np.inf, np.float32),
        "vmax": np.full(shape, -np.inf, np.float32),
        "umax": np.full(shape, -np.inf, np.float32),
    }


def add_tile(acc: dict[str, np.ndarray], spec: dict, path: Path) -> dict:
    pts, scale, offset = read_las(path)
    keep = ((pts["flags"] & 0x04) == 0) & (pts["cls"] != 7) & (pts["cls"] != 18)
    pts = pts[keep]
    e_ft = pts["x"] * scale[0] + offset[0]
    n_ft = pts["y"] * scale[1] + offset[1]
    y = (pts["z"] * scale[2] + offset[2]) * US_FOOT - spec["ref"]
    # State Plane metres -> NAD83(2011) lon/lat -> UTM. The datum is not
    # shifted, matching how the OPP layers (NAD83) were projected.
    lon, lat = Transformer.from_crs("EPSG:6563", "EPSG:6318", always_xy=True).transform(e_ft, n_ft)
    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{spec['epsg']}", always_xy=True)
    ux, uy = to_utm.transform(lon, lat)
    ox, oy = to_utm.transform(*spec["origin"])
    x = ux - ox
    z = -(uy - oy)
    col = np.floor((x - spec["minX"]) / CELL).astype(np.int64)
    row = np.floor((z - spec["minZ"]) / CELL).astype(np.int64)
    inside = (col >= 0) & (col < spec["w"]) & (row >= 0) & (row < spec["h"])
    cls = pts["cls"][inside]
    idx = row[inside] * spec["w"] + col[inside]
    y = y[inside].astype(np.float32)
    g = cls == 2
    acc["gsum"].ravel()[:] += np.bincount(idx[g], weights=y[g], minlength=acc["gsum"].size)
    cnt = acc["gcnt"].ravel().astype(np.int64) + np.bincount(idx[g], minlength=acc["gcnt"].size)
    acc["gcnt"].ravel()[:] = np.minimum(cnt, 65535)
    for key, mask in (("bmax", cls == 6), ("vmax", (cls >= 3) & (cls <= 5)), ("umax", cls == 1)):
        np.maximum.at(acc[key].ravel(), idx[mask], y[mask])
    classes = np.bincount(cls, minlength=19)
    return {"points": int(len(pts)), "inside": int(inside.sum()),
            "classes": {int(c): int(k) for c, k in enumerate(classes) if k}}


def main(argv: list[str]) -> int:
    acc_path = Path(argv[1])
    spec = grid_spec()
    if acc_path.exists():
        with np.load(acc_path) as z:
            acc = {k: z[k].copy() for k in ("gsum", "gcnt", "bmax", "vmax", "umax")}
            done = list(z["done"]) if "done" in z else []
    else:
        acc, done = empty(spec), []
    for p in map(Path, argv[2:]):
        if p.name in done:
            print(p.name, "already binned")
            continue
        info = add_tile(acc, spec, p)
        done.append(p.name)
        tmp = acc_path.with_suffix(".tmp.npz")
        np.savez(tmp, **acc, done=np.array(done))
        tmp.replace(acc_path)
        print(p.name, json.dumps(info))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
