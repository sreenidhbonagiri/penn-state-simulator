from __future__ import annotations

import json
import unittest
from pathlib import Path

import numpy as np

from tools.geo.terrain_codec import decode_gradient, encode_gradient, read_terrain_cm

ROOT = Path(__file__).resolve().parents[2]
META = ROOT / "public" / "data" / "terrain.json"
BIN = ROOT / "public" / "data" / "terrain.bin"
MOSAIC = ROOT / "data" / "cache" / "terrain" / "old-main-block" / "old-main-block.3dep.1m.32618.tif"


class TerrainBakeTests(unittest.TestCase):
    @unittest.skipUnless(META.exists() and BIN.exists(), "terrain assets missing")
    def test_grid_dimensions_and_encoding(self) -> None:
        meta = json.loads(META.read_text())
        self.assertEqual(meta["version"], 1)
        self.assertEqual(meta["encoding"], "int16_cm")
        self.assertEqual(meta["spacingMeters"], 2.0)
        expected = meta["width"] * meta["height"] * 2
        self.assertEqual(BIN.stat().st_size, expected)
        arr = read_terrain_cm(meta, BIN).ravel()
        self.assertEqual(arr.size, meta["width"] * meta["height"])
        local = arr.astype(np.float64) * meta["quantizationMeters"]
        self.assertAlmostEqual(float(local.min()), meta["localElevationRangeMeters"]["min"], places=2)
        self.assertAlmostEqual(float(local.max()), meta["localElevationRangeMeters"]["max"], places=2)

    def test_gradient_codec_round_trips_exactly(self) -> None:
        rng = np.random.default_rng(7)
        cm = (np.cumsum(rng.integers(-40, 41, size=(37, 53)), axis=1) - 900).astype(np.int16)
        np.testing.assert_array_equal(decode_gradient(encode_gradient(cm)), cm)

    @unittest.skipUnless(META.exists(), "terrain meta missing")
    def test_origin_reference_and_coverage(self) -> None:
        meta = json.loads(META.read_text())
        self.assertGreater(meta["referenceElevationMeters"], 300)
        self.assertLess(meta["referenceElevationMeters"], 400)
        self.assertGreaterEqual(meta["validFraction"], 0.99)
        self.assertIn("NAVD88", meta["verticalDatum"])
        self.assertEqual(meta["source"]["nativeResolutionMeters"], 1.0)

    @unittest.skipUnless(MOSAIC.exists(), "DEM mosaic cache missing")
    def test_cached_mosaic_exists_for_offline_rebuild(self) -> None:
        self.assertGreater(MOSAIC.stat().st_size, 100_000)


if __name__ == "__main__":
    unittest.main()
