"""Tests for the Penn State OPP GIS classification (offline; no network)."""

from __future__ import annotations

import unittest

from .merge_psu_gis import (
    CLASS_ORDER,
    MISC,
    _building_height,
    _parking_class,
    _road_class,
    _walk_class,
)


class WalkClassTest(unittest.TestCase):
    def test_materials(self) -> None:
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-CONC", "MATERIAL": "Concrete"}), "concrete")
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-PAVER", "MATERIAL": "Brick Paver"}), "brick")
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-PAVER", "MATERIAL": "Bluestone"}), "pavers")
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-BITUM", "MATERIAL": "Asphalt"}), "asphalt")
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-UNPV", "MATERIAL": "Gravel"}), "gravel")
        # Unknown material on a plain walk is concrete; steps win over material.
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-CONC", "MATERIAL": " "}), "concrete")
        self.assertEqual(_walk_class({"LAYER": "L-SITE-WALK-STEPS", "MATERIAL": "Concrete"}), "steps")
        # Raised decks belong to landmark models, not the ground.
        self.assertIsNone(_walk_class({"LAYER": "L-SITE-WALK-DECK", "MATERIAL": "Wood"}))

    def test_roads_and_parking(self) -> None:
        self.assertEqual(_road_class({"LAYER": "C-ROAD-MINOR-BITUM"}), "road")
        self.assertEqual(_road_class({"LAYER": "C-ROAD-MAJOR-CONC"}), "road_concrete")
        self.assertEqual(_road_class({"LAYER": "C-ROAD-MINOR-UNPV"}), "gravel")
        self.assertEqual(_road_class({"LAYER": "C-ROAD-MAJOR-PAVER"}), "pavers")
        self.assertEqual(_parking_class({"LAYER": "C-PKNG-BITUM"}), "parking")
        self.assertEqual(_parking_class({"LAYER": "C-PKNG-CONC"}), "parking_concrete")

    def test_misc_and_order(self) -> None:
        self.assertEqual(MISC["curb"], "curb")
        self.assertEqual(MISC["concrete tennis - blue"], "court_blue")
        # Every class the classifiers emit has a precedence slot.
        for cls in ("concrete", "brick", "pavers", "asphalt", "gravel", "steps", "road", "road_concrete",
                    "parking", "parking_concrete", "curb", "court_blue", "court_green", "court_asphalt"):
            self.assertIn(cls, CLASS_ORDER)
        # Paving outranks land cover; paint outranks paving.
        self.assertLess(CLASS_ORDER.index("bed"), CLASS_ORDER.index("concrete"))
        self.assertLess(CLASS_ORDER.index("road"), CLASS_ORDER.index("paint_white"))

    def test_building_heights_by_type(self) -> None:
        self.assertEqual(_building_height("Indoor Practice Structure"), 22)
        self.assertEqual(_building_height("Storage Shed"), 4)
        self.assertEqual(_building_height("East Classroom Building"), 10)


if __name__ == "__main__":
    unittest.main()
