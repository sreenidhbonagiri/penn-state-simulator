"""Lossless packing of the Int16-centimetre terrain grid in terrain.bin.

The grid is stored as the 2-D difference of the heights with zero padding,
``r = v - left - up + upleft`` (the "gradient" predictor). Terrain is smooth,
so the residuals are small and terrain.bin compresses to about half the size
over the wire. Decoding is a cumulative sum along each axis and restores the
exact centimetre values. The browser decodes it in
src/world/terrain/TerrainData.ts; meta "predictor" says which form a file is.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np

GRADIENT = "gradient"


def encode_gradient(cm: np.ndarray) -> np.ndarray:
    """Residuals of the gradient predictor for a (rows, cols) Int16 cm grid."""
    v = cm.astype(np.int32)
    padded = np.zeros((v.shape[0] + 1, v.shape[1] + 1), dtype=np.int32)
    padded[1:, 1:] = v
    residual = padded[1:, 1:] - padded[1:, :-1] - padded[:-1, 1:] + padded[:-1, :-1]
    if int(residual.min()) < -32768 or int(residual.max()) > 32767:
        raise RuntimeError("Terrain residual exceeds Int16; store without a predictor.")
    return residual.astype(np.int16)


def decode_gradient(residual: np.ndarray) -> np.ndarray:
    """Inverse of encode_gradient (exact)."""
    v = np.cumsum(np.cumsum(residual.astype(np.int32), axis=0), axis=1)
    return v.astype(np.int16)


def read_terrain_cm(meta: dict[str, Any], bin_path: Path) -> np.ndarray:
    """The (height, width) Int16 cm grid of a terrain.bin, whichever form it is stored in."""
    raw = np.fromfile(bin_path, dtype="<i2").reshape(int(meta["height"]), int(meta["width"]))
    predictor = meta.get("predictor")
    if predictor in (None, "none"):
        return raw
    if predictor == GRADIENT:
        return decode_gradient(raw)
    raise ValueError(f"Unknown terrain predictor {predictor!r}")
