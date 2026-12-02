from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Mapping


_HEIGHT_RE = re.compile(
    r"""^\s*
    (?P<sign>[-+]?)
    (?P<number>\d+(?:\.\d+)?)
    \s*
    (?P<unit>m|meter|meters|metre|metres|ft|feet|foot|')?
    \s*$
    """,
    re.IGNORECASE | re.VERBOSE,
)


@dataclass(frozen=True)
class HeightEstimate:
    height_m: float
    min_height_m: float
    source: str  # explicit | levels | building_type
    levels: float | None
    raw_height: str | None
    raw_levels: str | None
    raw_min_height: str | None


def parse_length_meters(value: str | None) -> float | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    match = _HEIGHT_RE.match(text)
    if not match:
        return None
    number = float(match.group("number"))
    if match.group("sign") == "-":
        number = -number
    unit = (match.group("unit") or "m").lower()
    if unit in {"ft", "feet", "foot", "'"}:
        return number * 0.3048
    return number


def parse_levels(value: str | None) -> float | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        levels = float(text)
    except ValueError:
        return None
    if levels <= 0:
        return None
    return levels


def estimate_height(
    tags: Mapping[str, Any],
    *,
    meters_per_level: float,
    defaults_by_building_type: Mapping[str, float],
    fallback_default_meters: float,
) -> HeightEstimate:
    raw_height = tags.get("height") or tags.get("building:height")
    raw_levels = tags.get("building:levels") or tags.get("levels")
    raw_min_height = tags.get("min_height") or tags.get("building:min_height")
    raw_min_level = tags.get("building:min_level")

    explicit = parse_length_meters(str(raw_height) if raw_height is not None else None)
    levels = parse_levels(str(raw_levels) if raw_levels is not None else None)
    min_height = parse_length_meters(
        str(raw_min_height) if raw_min_height is not None else None
    )
    if min_height is None:
        min_level = parse_levels(str(raw_min_level) if raw_min_level is not None else None)
        if min_level is not None:
            min_height = min_level * meters_per_level
        else:
            min_height = 0.0

    if explicit is not None and explicit > 0:
        return HeightEstimate(
            height_m=explicit,
            min_height_m=max(0.0, min_height),
            source="explicit",
            levels=levels,
            raw_height=str(raw_height) if raw_height is not None else None,
            raw_levels=str(raw_levels) if raw_levels is not None else None,
            raw_min_height=str(raw_min_height) if raw_min_height is not None else None,
        )

    if levels is not None:
        return HeightEstimate(
            height_m=levels * meters_per_level,
            min_height_m=max(0.0, min_height),
            source="levels",
            levels=levels,
            raw_height=str(raw_height) if raw_height is not None else None,
            raw_levels=str(raw_levels) if raw_levels is not None else None,
            raw_min_height=str(raw_min_height) if raw_min_height is not None else None,
        )

    building_type = str(tags.get("building") or tags.get("building:part") or "yes")
    default = float(
        defaults_by_building_type.get(building_type, fallback_default_meters)
    )
    return HeightEstimate(
        height_m=default,
        min_height_m=max(0.0, min_height),
        source="building_type",
        levels=levels,
        raw_height=str(raw_height) if raw_height is not None else None,
        raw_levels=str(raw_levels) if raw_levels is not None else None,
        raw_min_height=str(raw_min_height) if raw_min_height is not None else None,
    )
