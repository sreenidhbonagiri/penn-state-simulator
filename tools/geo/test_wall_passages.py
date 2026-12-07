import unittest

from shapely.geometry import LineString, Polygon

from tools.geo.wall_passages import open_passages


def way(coords, width=2.5, **tags):
    return {"centerline": coords, "width": width, "tags": tags}


WALL = {"o": [[0, 0], [20, 0], [20, 0.4], [0, 0.4]]}  # 20 m long, 0.4 m thick


class WallPassagesTest(unittest.TestCase):
    def test_footway_through_a_wall_gets_an_opening(self):
        walls, cut = open_passages([WALL], [way([[10, -5], [10, 5]])])
        self.assertEqual(cut, 1)
        self.assertEqual(len(walls), 2)
        path = LineString([[10, -5], [10, 5]])
        for w in walls:
            p = Polygon(w["o"])
            self.assertFalse(p.intersects(path))
            # Opening is the way's width plus clearance: 3.5 m, 1.75 m each side.
            self.assertGreaterEqual(p.distance(path), 1.7)
        self.assertAlmostEqual(sum(Polygon(w["o"]).area for w in walls), 0.4 * (20 - 3.5), places=1)

    def test_ways_along_a_wall_and_area_outlines_leave_it_whole(self):
        along = way([[-2, 0.2], [22, 0.2]])  # drawn on top of the wall
        beside = way([[-2, 1.5], [22, 1.5]])  # sidewalk next to it
        plaza = way([[5, -5], [15, -5], [15, 5], [5, 5], [5, -5]])  # closed area outline
        tagged = way([[12, -5], [12, 5]], area="yes")
        walls, cut = open_passages([WALL], [along, beside, plaza, tagged])
        self.assertEqual(cut, 0)
        self.assertEqual(walls, [WALL])

    def test_second_pass_changes_nothing(self):
        ways = [way([[3, -5], [6, 5]], width=1.5), way([[15, -5], [15, 5]])]
        once, _ = open_passages([WALL], ways)
        twice, cut = open_passages(once, ways)
        self.assertEqual(cut, 0)
        self.assertEqual(twice, once)


class BakedDataTest(unittest.TestCase):
    def test_shipped_walls_leave_every_mapped_way_open(self):
        """public/data/gis-surfaces.json has had its passages cut (re-cutting changes nothing)."""
        import json
        from pathlib import Path

        root = Path(__file__).resolve().parents[2] / "public" / "data"
        if not (root / "gis-surfaces.json").exists():
            self.skipTest("no baked data")
        world = json.loads((root / "world.json").read_text())
        walls = json.loads((root / "gis-surfaces.json").read_text())["walls"]
        _, cut = open_passages(walls, world["roads"] + world["paths"])
        self.assertEqual(cut, 0)


if __name__ == "__main__":
    unittest.main()
