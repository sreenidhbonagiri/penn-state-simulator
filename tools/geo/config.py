from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
REGIONS_PATH = Path(__file__).with_name("regions.json")
CACHE_DIR = ROOT / "data" / "cache"
DERIVED_DIR = ROOT / "data" / "derived"
PUBLIC_DATA_DIR = ROOT / "public" / "data"


@dataclass(frozen=True)
class BBox:
    south: float
    west: float
    north: float
    east: float

    def as_overpass(self) -> str:
        return f"{self.south},{self.west},{self.north},{self.east}"

    def as_map_api(self) -> str:
        # left,bottom,right,top
        return f"{self.west},{self.south},{self.east},{self.north}"


@dataclass(frozen=True)
class RegionConfig:
    id: str
    label: str
    bbox: BBox
    spawn_lat: float
    spawn_lon: float
    spawn_yaw_degrees: float
    # Optional OSM relation (e.g. the university area) the bake clips to.
    campus_relation_id: int | None = None


@dataclass(frozen=True)
class GeoConfig:
    raw: dict[str, Any]
    default_region_id: str
    origin_lat: float
    origin_lon: float
    origin_name: str
    epsg: int
    meters_per_level: float
    defaults_by_building_type: dict[str, float]
    fallback_default_meters: float
    path_widths: dict[str, float]
    simplify_building: float
    simplify_path: float
    simplify_area: float
    landmark_names: list[str]
    regions: dict[str, RegionConfig]

    def region(self, region_id: str | None = None) -> RegionConfig:
        rid = region_id or self.default_region_id
        if rid not in self.regions:
            known = ", ".join(sorted(self.regions))
            raise KeyError(f"Unknown region '{rid}'. Known: {known}")
        return self.regions[rid]


def load_config(path: Path | None = None) -> GeoConfig:
    data = json.loads((path or REGIONS_PATH).read_text(encoding="utf-8"))
    regions: dict[str, RegionConfig] = {}
    for rid, r in data["regions"].items():
        spawn = r.get("spawn", {})
        regions[rid] = RegionConfig(
            id=rid,
            label=r["label"],
            bbox=BBox(
                south=float(r["south"]),
                west=float(r["west"]),
                north=float(r["north"]),
                east=float(r["east"]),
            ),
            spawn_lat=float(spawn.get("lat", data["origin"]["lat"])),
            spawn_lon=float(spawn.get("lon", data["origin"]["lon"])),
            spawn_yaw_degrees=float(spawn.get("yawDegrees", 0.0)),
            campus_relation_id=int(r["campusRelationId"]) if r.get("campusRelationId") else None,
        )
    height = data["height"]
    simplify = data["simplify"]
    return GeoConfig(
        raw=data,
        default_region_id=data["defaultRegionId"],
        origin_lat=float(data["origin"]["lat"]),
        origin_lon=float(data["origin"]["lon"]),
        origin_name=str(data["origin"]["name"]),
        epsg=int(data["projection"]["epsg"]),
        meters_per_level=float(height["metersPerLevel"]),
        defaults_by_building_type={
            str(k): float(v) for k, v in height["defaultsByBuildingType"].items()
        },
        fallback_default_meters=float(height["fallbackDefaultMeters"]),
        path_widths={str(k): float(v) for k, v in data["pathWidthsMeters"].items()},
        simplify_building=float(simplify["buildingToleranceMeters"]),
        simplify_path=float(simplify["pathToleranceMeters"]),
        simplify_area=float(simplify["areaToleranceMeters"]),
        landmark_names=[str(n) for n in data.get("landmarks", [])],
        regions=regions,
    )


def ensure_dirs() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    DERIVED_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
