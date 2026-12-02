from __future__ import annotations

import unittest

from tools.geo.height import estimate_height, parse_length_meters


class HeightTests(unittest.TestCase):
    def test_parse_meters_and_feet(self) -> None:
        self.assertAlmostEqual(parse_length_meters("12") or 0, 12.0)
        self.assertAlmostEqual(parse_length_meters("12 m") or 0, 12.0)
        self.assertAlmostEqual(parse_length_meters("10 ft") or 0, 3.048)
        self.assertAlmostEqual(parse_length_meters("10'") or 0, 3.048)

    def test_priority_explicit_over_levels(self) -> None:
        result = estimate_height(
            {"height": "18", "building:levels": "6", "building": "university"},
            meters_per_level=3.4,
            defaults_by_building_type={"university": 14.0},
            fallback_default_meters=10.0,
        )
        self.assertEqual(result.source, "explicit")
        self.assertAlmostEqual(result.height_m, 18.0)

    def test_levels_fallback(self) -> None:
        result = estimate_height(
            {"building:levels": "6", "building": "university"},
            meters_per_level=3.4,
            defaults_by_building_type={"university": 14.0},
            fallback_default_meters=10.0,
        )
        self.assertEqual(result.source, "levels")
        self.assertAlmostEqual(result.height_m, 20.4)

    def test_building_type_default(self) -> None:
        result = estimate_height(
            {"building": "shed"},
            meters_per_level=3.4,
            defaults_by_building_type={"shed": 3.5},
            fallback_default_meters=10.0,
        )
        self.assertEqual(result.source, "building_type")
        self.assertAlmostEqual(result.height_m, 3.5)

    def test_min_height(self) -> None:
        result = estimate_height(
            {"height": "12", "min_height": "3"},
            meters_per_level=3.4,
            defaults_by_building_type={},
            fallback_default_meters=10.0,
        )
        self.assertAlmostEqual(result.min_height_m, 3.0)


if __name__ == "__main__":
    unittest.main()
