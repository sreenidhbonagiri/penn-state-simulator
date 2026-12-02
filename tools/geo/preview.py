from __future__ import annotations

import argparse
import html
import json
from pathlib import Path

from .config import DERIVED_DIR, PUBLIC_DATA_DIR, ensure_dirs, load_config


def _bounds(world: dict) -> tuple[float, float, float, float]:
    xs: list[float] = []
    zs: list[float] = []

    def add_poly(poly: dict) -> None:
        for x, z in poly.get("outer", []):
            xs.append(float(x))
            zs.append(float(z))
        for hole in poly.get("holes", []):
            for x, z in hole:
                xs.append(float(x))
                zs.append(float(z))

    for b in world.get("buildings", []):
        add_poly(b["footprint"])
    for r in world.get("roads", []):
        add_poly(r["polygon"])
    for p in world.get("paths", []):
        add_poly(p["polygon"])
    for a in world.get("areas", []):
        add_poly(a["polygon"])
    for t in world.get("trees", []):
        xs.append(float(t["x"]))
        zs.append(float(t["z"]))
    spawn = world["spawn"]
    xs.append(float(spawn["x"]))
    zs.append(float(spawn["z"]))
    if not xs:
        return -10, -10, 10, 10
    pad = 20.0
    return min(xs) - pad, min(zs) - pad, max(xs) + pad, max(zs) + pad


def _poly_path(poly: dict, sx, sz, scale, min_x, min_z) -> str:
    def pt(x: float, z: float) -> str:
        # SVG y grows down; local -Z is north, so flip z for a north-up map.
        px = (x - min_x) * scale
        py = (z - min_z) * scale
        return f"{px:.2f},{py:.2f}"

    outer = poly.get("outer", [])
    if len(outer) < 3:
        return ""
    parts = [f"M {pt(outer[0][0], outer[0][1])}"]
    for x, z in outer[1:]:
        parts.append(f"L {pt(x, z)}")
    parts.append("Z")
    for hole in poly.get("holes", []):
        if len(hole) < 3:
            continue
        parts.append(f"M {pt(hole[0][0], hole[0][1])}")
        for x, z in hole[1:]:
            parts.append(f"L {pt(x, z)}")
        parts.append("Z")
    return " ".join(parts)


def render_preview(world_path: Path, out_path: Path) -> Path:
    world = json.loads(world_path.read_text(encoding="utf-8"))
    min_x, min_z, max_x, max_z = _bounds(world)
    width_m = max(max_x - min_x, 1.0)
    height_m = max(max_z - min_z, 1.0)
    target = 1000.0
    scale = target / max(width_m, height_m)
    svg_w = width_m * scale
    svg_h = height_m * scale

    def sx(x: float) -> float:
        return (x - min_x) * scale

    def sz(z: float) -> float:
        return (z - min_z) * scale

    layers: list[str] = []
    layers.append(
        f'<rect x="0" y="0" width="{svg_w:.1f}" height="{svg_h:.1f}" fill="#dce8d5"/>'
    )

    for area in world.get("areas", []):
        color = {
            "grass": "#8fbf72",
            "garden": "#7aaa5d",
            "wood": "#3f6b3a",
            "pitch": "#6f9e5b",
            "water": "#6fa8d6",
        }.get(area.get("kind"), "#a8c48e")
        d = _poly_path(area["polygon"], sx, sz, scale, min_x, min_z)
        if d:
            layers.append(
                f'<path d="{d}" fill="{color}" fill-opacity="0.85" stroke="none" fill-rule="evenodd"/>'
            )

    for road in world.get("roads", []):
        d = _poly_path(road["polygon"], sx, sz, scale, min_x, min_z)
        if d:
            layers.append(
                f'<path d="{d}" fill="#6d6a66" fill-opacity="0.95" stroke="none" fill-rule="evenodd"/>'
            )

    for path in world.get("paths", []):
        d = _poly_path(path["polygon"], sx, sz, scale, min_x, min_z)
        if d:
            layers.append(
                f'<path d="{d}" fill="#b7b2aa" fill-opacity="0.95" stroke="none" fill-rule="evenodd"/>'
            )

    for building in world.get("buildings", []):
        d = _poly_path(building["footprint"], sx, sz, scale, min_x, min_z)
        if not d:
            continue
        fill = "#c4b7a6" if not building.get("isPart") else "#b09f8c"
        layers.append(
            f'<path d="{d}" fill="{fill}" stroke="#5c5348" stroke-width="0.8" fill-rule="evenodd">'
            f'<title>{html.escape(str(building.get("name") or building["id"]))} '
            f'h={building.get("height")} ({building.get("heightSource")})</title></path>'
        )

    for tree in world.get("trees", []):
        layers.append(
            f'<circle cx="{sx(tree["x"]):.2f}" cy="{sz(tree["z"]):.2f}" r="2.2" fill="#2f6b34" fill-opacity="0.8"/>'
        )

    for lm in world.get("landmarks", []):
        layers.append(
            f'<g>'
            f'<circle cx="{sx(lm["x"]):.2f}" cy="{sz(lm["z"]):.2f}" r="4" fill="#001e44" stroke="#fff" stroke-width="1.5"/>'
            f'<text x="{sx(lm["x"]) + 6:.2f}" y="{sz(lm["z"]) - 6:.2f}" font-size="12" font-family="IBM Plex Sans, sans-serif" fill="#001e44">{html.escape(lm["name"])}</text>'
            f'</g>'
        )

    spawn = world["spawn"]
    layers.append(
        f'<g>'
        f'<circle cx="{sx(spawn["x"]):.2f}" cy="{sz(spawn["z"]):.2f}" r="5" fill="#c99700" stroke="#fff" stroke-width="2"/>'
        f'<text x="{sx(spawn["x"]) + 8:.2f}" y="{sz(spawn["z"]) + 4:.2f}" font-size="12" font-family="IBM Plex Sans, sans-serif" fill="#7a5a00">spawn</text>'
        f'</g>'
    )

    # North arrow
    layers.append(
        f'<g transform="translate({svg_w - 40:.1f},40)">'
        f'<polygon points="0,-18 8,10 -8,10" fill="#001e44"/>'
        f'<text x="0" y="24" text-anchor="middle" font-size="12" font-family="IBM Plex Sans, sans-serif" fill="#001e44">N</text>'
        f'</g>'
    )

    stats = world.get("stats", {})
    attribution = world.get("attribution", {})
    region = world.get("region", {})
    title = html.escape(str(region.get("label") or region.get("id") or "Campus"))

    svg = f'''<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{svg_w:.0f}" height="{svg_h:.0f}" viewBox="0 0 {svg_w:.2f} {svg_h:.2f}">
  <title>{title} — Penn State Simulator Phase 2 preview</title>
  {''.join(layers)}
</svg>
'''

    html_doc = f'''<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>{title} preview — Penn State Simulator</title>
  <style>
    body {{ margin: 0; font-family: "IBM Plex Sans", Helvetica, Arial, sans-serif; background: #f4f1ea; color: #1b1b1b; }}
    header {{ padding: 1rem 1.25rem; background: #001e44; color: #fff; }}
    main {{ padding: 1rem; }}
    .meta {{ display: grid; gap: 0.35rem; margin-bottom: 1rem; max-width: 70rem; }}
    .map {{ overflow: auto; border: 1px solid #cfc8bb; background: #fff; }}
    .legend {{ display: flex; flex-wrap: wrap; gap: 0.75rem; margin: 0.75rem 0 1rem; font-size: 0.9rem; }}
    .swatch {{ display: inline-block; width: 0.9rem; height: 0.9rem; margin-right: 0.35rem; vertical-align: -0.1rem; border: 1px solid #777; }}
    footer {{ padding: 0.75rem 1.25rem 1.5rem; color: #444; font-size: 0.85rem; }}
  </style>
</head>
<body>
  <header>
    <h1 style="margin:0;font-size:1.25rem;">{title}</h1>
    <p style="margin:0.35rem 0 0;opacity:0.85;">Phase 2 geographic preview (north up). Not the live 3D scene.</p>
  </header>
  <main>
    <div class="meta">
      <div><strong>Buildings:</strong> {stats.get("buildings", 0)}
        (explicit {stats.get("heightSources", {}).get("explicit", 0)},
        levels {stats.get("heightSources", {}).get("levels", 0)},
        type default {stats.get("heightSources", {}).get("building_type", 0)})</div>
      <div><strong>Roads / paths / areas / trees:</strong>
        {stats.get("roads", 0)} / {stats.get("paths", 0)} / {stats.get("areas", 0)} / {stats.get("trees", 0)}</div>
      <div><strong>Origin:</strong> {html.escape(str(world.get("origin", {}).get("name", "")))}
        ({world.get("origin", {}).get("lat")}, {world.get("origin", {}).get("lon")})
        · EPSG:{world.get("projection", {}).get("epsg")}</div>
    </div>
    <div class="legend">
      <span><i class="swatch" style="background:#c4b7a6"></i>Buildings</span>
      <span><i class="swatch" style="background:#6d6a66"></i>Roads</span>
      <span><i class="swatch" style="background:#b7b2aa"></i>Paths</span>
      <span><i class="swatch" style="background:#8fbf72"></i>Grass</span>
      <span><i class="swatch" style="background:#2f6b34"></i>Trees</span>
      <span><i class="swatch" style="background:#001e44"></i>Landmarks</span>
      <span><i class="swatch" style="background:#c99700"></i>Spawn</span>
    </div>
    <div class="map">{svg}</div>
  </main>
  <footer>
    {html.escape(str(attribution.get("text", "© OpenStreetMap contributors")))}
    · {html.escape(str(attribution.get("license", "ODbL")))}
    · {html.escape(str(attribution.get("notice", "")))}
  </footer>
</body>
</html>
'''

    ensure_dirs()
    out_path.write_text(html_doc, encoding="utf-8")
    svg_path = out_path.with_suffix(".svg")
    svg_path.write_text(svg, encoding="utf-8")
    print(f"[preview] Wrote {out_path}")
    print(f"[preview] Wrote {svg_path}")
    return out_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render a top-down preview of world.json")
    parser.add_argument(
        "--world",
        type=Path,
        default=PUBLIC_DATA_DIR / "world.json",
        help="Path to baked world.json",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Output HTML path",
    )
    args = parser.parse_args(argv)
    config = load_config()
    out = args.out or (DERIVED_DIR / f"{config.default_region_id}.preview.html")
    if not args.world.exists():
        raise SystemExit(f"Missing world file: {args.world}. Run bake first.")
    render_preview(args.world, out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
