from __future__ import annotations

import json
import unittest

from shapely.geometry import Polygon, box

from tools.geo.config import PUBLIC_DATA_DIR, load_config
from tools.geo.fetch_osm import cache_paths
from tools.geo.geometry_util import (
    clip_to_bbox_polygon,
    polygon_from_lonlat_rings,
    polygon_to_rings,
    project_polygon,
)
from tools.geo.project import LocalProjector


WORLD = PUBLIC_DATA_DIR / "world.json"


class ProjectionTests(unittest.TestCase):
    def test_origin_projects_to_zero(self) -> None:
        projector = LocalProjector.create(32618, -77.8628, 40.7965)
        x, z = projector.lonlat_to_local(-77.8628, 40.7965)
        self.assertAlmostEqual(x, 0.0, places=3)
        self.assertAlmostEqual(z, 0.0, places=3)

    def test_east_is_positive_x_and_north_is_negative_z(self) -> None:
        projector = LocalProjector.create(32618, -77.8628, 40.7965)
        east_x, east_z = projector.lonlat_to_local(-77.8618, 40.7965)
        north_x, north_z = projector.lonlat_to_local(-77.8628, 40.7975)
        self.assertGreater(east_x, 50.0)
        self.assertAlmostEqual(east_z, 0.0, delta=5.0)
        self.assertLess(north_z, -50.0)
        self.assertAlmostEqual(north_x, 0.0, delta=5.0)

    def test_round_trip_lonlat(self) -> None:
        projector = LocalProjector.create(32618, -77.8628, 40.7965)
        lon, lat = projector.local_to_lonlat(25.0, -40.0)
        x, z = projector.lonlat_to_local(lon, lat)
        self.assertAlmostEqual(x, 25.0, places=2)
        self.assertAlmostEqual(z, -40.0, places=2)


class PolygonProcessingTests(unittest.TestCase):
    def test_preserves_courtyard_holes(self) -> None:
        outer = [(0.0, 0.0), (0.0, 40.0), (40.0, 40.0), (40.0, 0.0)]
        hole = [(10.0, 10.0), (10.0, 20.0), (20.0, 20.0), (20.0, 10.0)]
        poly = polygon_from_lonlat_rings(outer, [hole])
        self.assertIsNotNone(poly)
        assert poly is not None
        self.assertEqual(len(list(poly.interiors)), 1)
        rings = polygon_to_rings(poly)
        self.assertEqual(len(rings["holes"]), 1)
        self.assertGreaterEqual(len(rings["holes"][0]), 3)

    def test_multipolygon_keeps_components_via_union_difference(self) -> None:
        a = Polygon([(0, 0), (0, 10), (10, 10), (10, 0)])
        b = Polygon([(20, 0), (20, 10), (30, 10), (30, 0)])
        multi = a.union(b)
        self.assertEqual(multi.geom_type, "MultiPolygon")
        self.assertEqual(len(list(multi.geoms)), 2)

    def test_region_clipping_cuts_overflow(self) -> None:
        poly = Polygon([(-10, -10), (-10, 10), (50, 10), (50, -10)])
        clipped = clip_to_bbox_polygon(poly, box(0, 0, 20, 20))
        self.assertIsNotNone(clipped)
        assert clipped is not None
        minx, miny, maxx, maxy = clipped.bounds
        self.assertGreaterEqual(minx, -1e-6)
        self.assertGreaterEqual(miny, -1e-6)
        self.assertLessEqual(maxx, 20 + 1e-6)
        self.assertLessEqual(maxy, 20 + 1e-6)

    def test_project_polygon_orientation(self) -> None:
        projector = LocalProjector.create(32618, -77.8628, 40.7965)
        # Small square just east of origin in lon/lat.
        lon0, lat0 = -77.8628, 40.7965
        outer = [
            (lon0, lat0),
            (lon0 + 0.0003, lat0),
            (lon0 + 0.0003, lat0 + 0.0002),
            (lon0, lat0 + 0.0002),
        ]
        poly = polygon_from_lonlat_rings(outer)
        self.assertIsNotNone(poly)
        assert poly is not None
        local = project_polygon(poly, projector.lonlat_to_local)
        self.assertIsNotNone(local)
        assert local is not None
        minx, minz, maxx, maxz = local.bounds
        self.assertGreater(maxx, minx)
        # Northward lat increase should move toward negative Z in local space.
        self.assertLess(minz, 0.0)


class WorldBakeContractTests(unittest.TestCase):
    @unittest.skipUnless(WORLD.exists(), "world.json missing")
    def test_suppressed_outlines_have_parts(self) -> None:
        world = json.loads(WORLD.read_text())
        by_id = {b["id"]: b for b in world["buildings"]}
        suppressed = [b for b in world["buildings"] if b.get("suppressExtrusion")]
        self.assertGreaterEqual(len(suppressed), 1)
        for building in suppressed:
            self.assertTrue(building.get("hasParts"))
            parts = [
                b
                for b in world["buildings"]
                if b.get("parentId") == building["id"] and b.get("isPart")
            ]
            self.assertGreater(len(parts), 0, msg=building["id"])
            # Parts themselves must not be suppressed.
            self.assertTrue(all(not p.get("suppressExtrusion") for p in parts))
            self.assertIn(building["id"], by_id)

    @unittest.skipUnless(WORLD.exists(), "public/data/world.json missing")
    def test_cached_input_is_stable_for_offline_rebuild(self) -> None:
        # Active world contract always runs when public/data/world.json is present.
        world = json.loads(WORLD.read_text(encoding="utf-8"))
        self.assertEqual(world["version"], 1)
        region_id = world["region"]["id"]
        config = load_config()
        self.assertIn(
            region_id,
            config.regions,
            msg=f"world.json region '{region_id}' is not in tools/geo/regions.json",
        )
        # Resolve via helper so unknown IDs fail the same way as the bake CLI.
        config.region(region_id)
        self.assertGreater(world["stats"]["buildings"], 100)
        # Determinism proxy: landmark positions are finite and Old Main near origin.
        old_main = next(l for l in world["landmarks"] if l["name"] == "Old Main")
        self.assertLess(abs(old_main["x"]), 20)
        self.assertLess(abs(old_main["z"]), 20)

        # Cache-dependent check: matching OSM XML for the active region (gitignored).
        xml_path, _meta_path = cache_paths(region_id)
        if not xml_path.exists():
            self.skipTest(
                f"OSM cache missing for active region '{region_id}' at {xml_path}; "
                "skipping offline-rebuild cache size check (clean clone has no data/cache)"
            )
        self.assertGreater(
            xml_path.stat().st_size,
            100_000,
            msg=f"cached OSM for '{region_id}' looks too small for a full region bake",
        )


if __name__ == "__main__":
    unittest.main()
