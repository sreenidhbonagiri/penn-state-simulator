from __future__ import annotations

import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from typing import Any, Iterable


@dataclass
class OsmNode:
    id: int
    lon: float
    lat: float
    tags: dict[str, str] = field(default_factory=dict)


@dataclass
class OsmWay:
    id: int
    node_ids: list[int]
    tags: dict[str, str] = field(default_factory=dict)


@dataclass
class OsmRelationMember:
    type: str
    ref: int
    role: str


@dataclass
class OsmRelation:
    id: int
    members: list[OsmRelationMember]
    tags: dict[str, str] = field(default_factory=dict)


@dataclass
class OsmData:
    nodes: dict[int, OsmNode]
    ways: dict[int, OsmWay]
    relations: dict[int, OsmRelation]
    bounds: dict[str, float] | None = None


def _tags(element: ET.Element) -> dict[str, str]:
    return {
        t.attrib["k"]: t.attrib["v"]
        for t in element.findall("tag")
        if "k" in t.attrib and "v" in t.attrib
    }


def parse_osm_xml(path_or_text: str | bytes, *, from_file: bool = True) -> OsmData:
    if from_file:
        root = ET.parse(path_or_text).getroot()  # type: ignore[arg-type]
    else:
        root = ET.fromstring(path_or_text)

    nodes: dict[int, OsmNode] = {}
    ways: dict[int, OsmWay] = {}
    relations: dict[int, OsmRelation] = {}
    bounds = None
    bounds_el = root.find("bounds")
    if bounds_el is not None:
        bounds = {k: float(v) for k, v in bounds_el.attrib.items()}

    for el in root.findall("node"):
        nid = int(el.attrib["id"])
        nodes[nid] = OsmNode(
            id=nid,
            lon=float(el.attrib["lon"]),
            lat=float(el.attrib["lat"]),
            tags=_tags(el),
        )

    for el in root.findall("way"):
        wid = int(el.attrib["id"])
        node_ids = [int(nd.attrib["ref"]) for nd in el.findall("nd") if "ref" in nd.attrib]
        ways[wid] = OsmWay(id=wid, node_ids=node_ids, tags=_tags(el))

    for el in root.findall("relation"):
        rid = int(el.attrib["id"])
        members = [
            OsmRelationMember(
                type=m.attrib.get("type", ""),
                ref=int(m.attrib["ref"]),
                role=m.attrib.get("role", ""),
            )
            for m in el.findall("member")
            if "ref" in m.attrib
        ]
        relations[rid] = OsmRelation(id=rid, members=members, tags=_tags(el))

    return OsmData(nodes=nodes, ways=ways, relations=relations, bounds=bounds)


def merge_osm_data(parts: Iterable[OsmData]) -> OsmData:
    nodes: dict[int, OsmNode] = {}
    ways: dict[int, OsmWay] = {}
    relations: dict[int, OsmRelation] = {}
    for part in parts:
        nodes.update(part.nodes)
        ways.update(part.ways)
        relations.update(part.relations)
    return OsmData(nodes=nodes, ways=ways, relations=relations)


def way_coords(way: OsmWay, nodes: dict[int, OsmNode]) -> list[tuple[float, float]]:
    coords: list[tuple[float, float]] = []
    for nid in way.node_ids:
        node = nodes.get(nid)
        if node is None:
            continue
        coords.append((node.lon, node.lat))
    return coords


def is_building_outline(tags: dict[str, str]) -> bool:
    if "building:part" in tags:
        return False
    return "building" in tags


def is_building_part(tags: dict[str, str]) -> bool:
    return "building:part" in tags


def is_building_relation(tags: dict[str, str]) -> bool:
    return tags.get("type") == "multipolygon" and (
        "building" in tags or tags.get("building:part") is not None
    )


def selected_tags(tags: dict[str, str]) -> dict[str, str]:
    keys = {
        "name",
        "building",
        "building:part",
        "building:levels",
        "building:min_level",
        "building:material",
        "building:colour",
        "height",
        "min_height",
        "roof:shape",
        "roof:material",
        "roof:colour",
        "roof:levels",
        "highway",
        "footway",
        "sidewalk",
        "width",
        "est_width",
        "surface",
        "landuse",
        "natural",
        "leisure",
        "amenity",
        "layer",
        "level",
        "indoor",
        "covered",
        "access",
        "wikidata",
    }
    return {k: tags[k] for k in keys if k in tags}
