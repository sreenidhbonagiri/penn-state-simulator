import unittest

from shapely.geometry import box

from tools.geo.bake_world import clip_to_campus


def rect(x0, z0, x1, z1):
    return {"outer": [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]], "holes": []}


class ClipToCampusTest(unittest.TestCase):
    def test_keeps_campus_drops_town_and_cuts_edge_streets(self):
        campus = box(0, 0, 100, 100)
        parts = {
            "buildings": [
                {"id": "on", "footprint": rect(10, 10, 30, 30)},
                {"id": "town", "footprint": rect(150, 10, 170, 30)},
            ],
            "roads": [
                {"id": "edge", "centerline": [[50, 50], [200, 50]], "polygon": rect(50, 46, 200, 54)},
                {"id": "far", "centerline": [[300, 0], [400, 0]], "polygon": rect(300, -4, 400, 4)},
            ],
            "paths": [],
            "areas": [{"id": "lawn", "polygon": rect(80, 80, 160, 160)}],
            "trees": [{"x": 5, "z": 5}, {"x": 500, "z": 5}],
            "landmarks": [{"x": 20, "z": 20, "name": "Old Main"}],
        }
        dropped = clip_to_campus(parts, mask_build=campus, mask_ways=campus)
        self.assertEqual([b["id"] for b in parts["buildings"]], ["on"])
        self.assertEqual([r["id"] for r in parts["roads"]], ["edge"])
        self.assertLessEqual(max(p[0] for p in parts["roads"][0]["centerline"]), 100.001)
        self.assertLessEqual(max(p[0] for p in parts["areas"][0]["polygon"]["outer"]), 100.001)
        self.assertEqual(len(parts["trees"]), 1)
        self.assertEqual(dropped["buildings"], 1)
        self.assertEqual(dropped["landmarks"], 0)


if __name__ == "__main__":
    unittest.main()
