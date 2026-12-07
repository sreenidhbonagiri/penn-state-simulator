import math
import unittest

from shapely.geometry import LineString, Polygon

from tools.geo import facilities as fac


def goal_area(x0: float, z0: float, inward: tuple[float, float], split: bool) -> list[LineString]:
    """An 18.32 x 5.5 m goal area on the goal line through (x0, z0)."""
    ix, iz = inward
    ax, az = -iz, ix  # along the goal line
    p = [
        (x0 - ax * 9.16, z0 - az * 9.16),
        (x0 - ax * 9.16 + ix * 5.5, z0 - az * 9.16 + iz * 5.5),
        (x0 + ax * 9.16 + ix * 5.5, z0 + az * 9.16 + iz * 5.5),
        (x0 + ax * 9.16, z0 + az * 9.16),
    ]
    if split:
        return [LineString(p[i:i + 2]) for i in range(3)]
    return [LineString(p)]


class OpenBoxGoals(unittest.TestCase):
    def test_goal_on_open_side_from_polyline_or_segments(self):
        for split in (False, True):
            lines = goal_area(100.0, -50.0, (1.0, 0.0), split)
            out = fac.sports_equipment({"SOCCER": lines}, [], None)
            goals = [e for e in out if e["k"] == "soccer_goal"]
            self.assertEqual(len(goals), 1, split)
            g = goals[0]
            self.assertAlmostEqual(g["x"], 100.0, places=1)
            self.assertAlmostEqual(g["z"], -50.0, places=1)
            # Facing (+Z local) points into the field, +X here.
            self.assertAlmostEqual(math.sin(g["yaw"]), 1.0, places=3)

    def test_penalty_box_only_where_goal_area_missing(self):
        lines = goal_area(0.0, 0.0, (0.0, 1.0), True)
        # A penalty area on the same goal line yields no second goal.
        pen = [
            LineString([(-20.16, 0), (-20.16, 16.5)]),
            LineString([(-20.16, 16.5), (20.16, 16.5)]),
            LineString([(20.16, 16.5), (20.16, 0)]),
        ]
        out = fac.sports_equipment({"SOCCER": lines + pen}, [], None)
        self.assertEqual(sum(e["k"] == "soccer_goal" for e in out), 1)
        out = fac.sports_equipment({"SOCCER": pen}, [], None)
        self.assertEqual(sum(e["k"] == "soccer_goal" for e in out), 1)

    def test_lone_line_or_one_sided_box_is_not_a_goal(self):
        lines = [LineString([(0, 0), (18.32, 0)]), LineString([(0, 0), (0, 5.5)]), LineString([(18.32, 0), (18.32, -5.5)])]
        out = fac.sports_equipment({"SOCCER": lines}, [], None)
        self.assertEqual(sum(e["k"] == "soccer_goal" for e in out), 0)


class CourtEquipment(unittest.TestCase):
    def test_tennis_net_across_the_middle_and_hoops_in_from_baselines(self):
        court = [LineString([(0, 0), (23.77, 0), (23.77, 10.97), (0, 10.97), (0, 0)])]
        out = fac.sports_equipment({"TENNIS": court}, [], None)
        net = [e for e in out if e["k"] == "tennis_net"]
        self.assertEqual(len(net), 1)
        self.assertAlmostEqual(net[0]["x"], 11.885, places=1)
        self.assertAlmostEqual(net[0]["z"], 5.485, places=1)
        self.assertAlmostEqual(abs(math.sin(net[0]["yaw"])), 1.0, places=3)  # court runs along X
        bb = [LineString([(0, 0), (28.65, 0), (28.65, 15.24), (0, 15.24), (0, 0)])]
        hoops = [e for e in fac.sports_equipment({"BASKETBALL": bb}, [], None) if e["k"] == "hoop"]
        self.assertEqual(sorted(round(h["x"], 1) for h in hoops), [1.2, 27.4])

    def test_not_present_items_are_dropped(self):
        items = [{"k": "uprights", "x": 813.0, "z": -973.0, "yaw": 0}, {"k": "uprights", "x": 727.0, "z": -1041.3, "yaw": 0}]
        kept = fac.drop_not_present(items)
        self.assertEqual([round(e["x"]) for e in kept], [727])


class RebuiltLots(unittest.TestCase):
    def stalls(self, z0: float, n: int, x0: float = 0.0) -> list[LineString]:
        return [LineString([(x0 + i * 2.7, z0), (x0 + i * 2.7, z0 + 5.5)]) for i in range(n)]

    def test_two_stall_rows_and_their_aisle_become_one_lot(self):
        # Rows 7 m apart (a two-way aisle): one paved lot covers both and the aisle.
        stalls = self.stalls(0.0, 10) + self.stalls(12.5, 10)
        lots = fac.lots_from_stripes(stalls, lambda g: None)
        self.assertEqual(len(lots), 1)
        self.assertTrue(lots[0].contains(Polygon([(10, 7), (14, 7), (14, 10), (10, 10)])))

    def test_existing_surfaces_and_rooftop_decks_are_left_alone(self):
        stalls = self.stalls(0.0, 10)
        taken = Polygon([(-5, -5), (12, -5), (12, 12), (-5, 12)])
        lots = fac.lots_from_stripes(stalls, lambda g: taken)
        self.assertTrue(all(l.intersection(taken).area < 1e-6 for l in lots))
        x, z = fac.ROOFTOP_STALLS[0]
        deck = self.stalls(z - 2.0, 10, x0=x - 12.0)
        self.assertEqual(fac.lots_from_stripes(deck, lambda g: None), [])


if __name__ == "__main__":
    unittest.main()
