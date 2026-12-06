"""Regression checks for the pavement-fill rule in audit_routes."""

from __future__ import annotations

import unittest

from tools.geo.audit_routes import audit


def square(x0: float, z0: float, x1: float, z1: float) -> list[list[float]]:
    return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]


def walk(id_: str, ring: list[list[float]]) -> dict:
    return {"id": id_, "highway": "footway", "polygon": {"outer": ring, "holes": []}, "centerline": []}


def ring_of_walks(x0: float, z0: float, x1: float, z1: float, w: float, prefix: str) -> list[dict]:
    """Four 'w'-wide walks framing the rectangle (x0,z0)-(x1,z1) with no gaps."""
    return [
        walk(f"{prefix}s", square(x0 - w, z1, x1 + w, z1 + w)),
        walk(f"{prefix}n", square(x0 - w, z0 - w, x1 + w, z0)),
        walk(f"{prefix}w", square(x0 - w, z0, x0, z1)),
        walk(f"{prefix}e", square(x1, z0, x1 + w, z1)),
    ]


def world(paths: list[dict], areas: list[dict] | None = None, trees: list[dict] | None = None) -> dict:
    return {"paths": paths, "roads": [], "areas": areas or [], "buildings": [], "trees": trees or []}


def pockets(report: dict, x: float, z: float) -> list[dict]:
    return [s for s in report["slivers"] if abs(s["x"] - x) < 3 and abs(s["z"] - z) < 3]


class FillRuleTest(unittest.TestCase):
    def test_small_gap_where_walks_meet_is_filled(self) -> None:
        # A 1.5 x 1.5 m lawn pocket boxed in where four walks meet.
        report = audit(world(ring_of_walks(0, 0, 1.5, 1.5, 2, "a")))
        found = pockets(report, 0.75, 0.75)
        self.assertEqual(len(found), 1)
        self.assertTrue(found[0]["fill"])
        self.assertIn(found[0]["neighbour"], {"as", "an", "aw", "ae"})

    def test_mapped_planting_bed_stays_grass(self) -> None:
        bed = {"id": "bed", "kind": "garden", "polygon": {"outer": square(0, 0, 1.5, 1.5), "holes": []}}
        report = audit(world(ring_of_walks(0, 0, 1.5, 1.5, 2, "a"), areas=[bed]))
        self.assertEqual(pockets(report, 0.75, 0.75), [])

    def test_tree_pit_stays_grass(self) -> None:
        report = audit(world(ring_of_walks(0, 0, 1.5, 1.5, 2, "a"), trees=[{"x": 0.75, "z": 0.75}]))
        self.assertEqual(pockets(report, 0.75, 0.75), [])

    def test_lawn_inside_walks_is_not_paved(self) -> None:
        # A 6 x 6 m lawn (36 m2, compact) is a real lawn, not a gap.
        report = audit(world(ring_of_walks(0, 0, 6, 6, 2, "a")))
        self.assertFalse(any(s["fill"] for s in pockets(report, 3, 3)))


if __name__ == "__main__":
    unittest.main()
