from __future__ import annotations

from dataclasses import dataclass

from pyproj import Transformer


@dataclass(frozen=True)
class LocalProjector:
    """Project WGS84 lon/lat to local meters: +X east, -Z north, +Y up."""

    epsg: int
    origin_lon: float
    origin_lat: float
    origin_easting: float
    origin_northing: float
    _to_utm: Transformer
    _to_wgs: Transformer

    @classmethod
    def create(cls, epsg: int, origin_lon: float, origin_lat: float) -> "LocalProjector":
        to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{epsg}", always_xy=True)
        to_wgs = Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True)
        easting, northing = to_utm.transform(origin_lon, origin_lat)
        return cls(
            epsg=epsg,
            origin_lon=origin_lon,
            origin_lat=origin_lat,
            origin_easting=float(easting),
            origin_northing=float(northing),
            _to_utm=to_utm,
            _to_wgs=to_wgs,
        )

    def lonlat_to_local(self, lon: float, lat: float) -> tuple[float, float]:
        easting, northing = self._to_utm.transform(lon, lat)
        x = float(easting) - self.origin_easting
        # Local -Z is north, so z = -(northing - origin_northing)
        z = -(float(northing) - self.origin_northing)
        return x, z

    def local_to_lonlat(self, x: float, z: float) -> tuple[float, float]:
        easting = self.origin_easting + x
        northing = self.origin_northing - z
        lon, lat = self._to_wgs.transform(easting, northing)
        return float(lon), float(lat)


def round_meters(value: float, digits: int = 2) -> float:
    return round(float(value), digits)
