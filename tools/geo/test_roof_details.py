import unittest

from shapely.geometry import LineString, box

from tools.geo.roof_details import equipment_from_lines, height_for_area


def square(x0, z0, x1, z1):
    return LineString([(x0, z0), (x1, z0), (x1, z1), (x0, z1), (x0, z0)])


class RoofDetailsTest(unittest.TestCase):
    def test_units_inside_roof_kept_outline_and_sections_dropped(self):
        roof = box(0, 0, 60, 40)
        lines = [
            roof.exterior,  # the outline itself: no item
            square(5, 5, 8, 7),  # 6 m2 rooftop unit
            square(20, 10, 35, 25),  # 225 m2 penthouse
            square(25, 15, 26, 16),  # 1 m2 fan on the penthouse
            square(0.2, 0.2, 1.0, 39.8),  # edge linework along the parapet
            square(2, 2, 58, 38),  # roof section, 84 % of the roof
        ]
        out = equipment_from_lines(lines, {"b1": roof})
        rows = sorted(out["b1"], key=lambda r: (r[1], -r[0]))
        hs = [(r[0], r[1]) for r in rows]
        self.assertIn((1.6, 0.0), hs)
        self.assertIn((4.0, 0.0), hs)
        self.assertIn((0.9, 4.0), hs)  # stands on the penthouse
        self.assertEqual(len(rows), 3)

    def test_face_holding_several_items_is_a_roof_area(self):
        roof = box(0, 0, 100, 60)
        lines = [square(10, 10, 30, 20)] + [square(12 + 4 * k, 12, 14 + 4 * k, 14) for k in range(4)]
        rows = equipment_from_lines(lines, {"b": roof})["b"]
        self.assertEqual(len(rows), 4)
        self.assertTrue(all(r[1] == 0.0 for r in rows))

    def test_triangular_hip_plane_is_not_equipment(self):
        roof = box(0, 0, 100, 60)
        tri = LineString([(10, 10), (30, 10), (10, 25), (10, 10)])
        self.assertNotIn("b", equipment_from_lines([tri], {"b": roof}))

    def test_height_bands(self):
        self.assertEqual([height_for_area(a) for a in (2, 10, 100, 500)], [0.9, 1.6, 2.8, 4.0])


class PitchedRoofTest(unittest.TestCase):
    def test_hip_keeps_diagonal_courtyard_clear(self):
        from shapely.affinity import rotate
        from shapely.geometry import Polygon
        from shapely.ops import unary_union
        from tools.geo.pitched_roofs import hip_surface
        outline = rotate(box(0, 0, 48, 35).difference(box(10, 10, 30, 24)), 37)
        _, _, coords, indices = hip_surface(outline, 3.5, "slate")
        faces = []
        for i in range(0, len(indices), 3):
            face = Polygon([(coords[j * 3], coords[j * 3 + 2]) for j in indices[i:i + 3]])
            self.assertFalse(face.exterior.is_ccw)
            faces.append(face)
        self.assertLess(outline.symmetric_difference(unary_union(faces)).area, 1.0)


if __name__ == "__main__":
    unittest.main()
