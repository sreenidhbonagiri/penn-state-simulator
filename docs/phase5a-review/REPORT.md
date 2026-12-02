# Phase 5A.1 Report — Visual Quality Audit & Corrections

Date: 1–2 December 2026  
Additional financial cost: **$0**

## 1. Was `docs/phase5/09-old-main-basic-comparison.png` basic or detailed?

**Basic mode** (`?style=basic`).

Evidence:
- OSM multi-part Old Main massing (octagonal/cupola tower, dense colonnade from `building:part` extrusions).
- No custom clock faces, pyramidal slate cap, or procedural landmark tower.
- `windowCount = 0` in that session; debug flag `detailedBuildings: false`.

Matching Phase 5A.1 shots with the **same camera**:
- `01-old-main-detailed.png` — custom tower, clocks, portico, stairs
- `02-old-main-basic.png` — OSM parts only

Detailed mode remains the **default** (no query param).

## 2. Root cause of the blue ground regions

**Terrain mesh triangles were wound clockwise when viewed from +Y**, so WebGL backface culling discarded the entire continuous DEM mesh. Grass/path overlays floated above a void; clear-color / sky showed through gaps between OSM landcover polygons.

Fix: reverse cell winding in `TerrainGenerator.ts` so front faces point upward (regression test added).

Pixel audit (grass/path→sky seams in lower frame):

| Shot | Seams |
| --- | ---: |
| Phase 5 `04-academic-path.png` | 726 |
| Phase 5 `09-old-main-basic-comparison.png` | 324 |
| All `docs/phase5a-review/*.png` | **0** |

Also applied `polygonOffset` on draped surfaces to reduce edge z-fighting against the now-visible terrain.

## 3. Geometry visibility issues discovered

| Issue | Cause | Fix |
| --- | --- | --- |
| Instanced windows often invisible | `InstancedMesh` default bounding sphere near origin → frustum culled | Explicit campus-wide `boundingSphere` |
| Windows buried / flat vs walls | 8–18 cm offset + `PlaneGeometry` depth fight | 28 cm offset + thin `BoxGeometry` panes |
| Old Main clock faces missing | Circles placed *inside* tower half-extent | Offset outside tower + rim/hands |
| Dark muddy limestone | ACES + low albedo | Brighter stone/brick palette, higher hemi/sun, exposure 1.22 |
| Extrude wall/roof swap | ExtrudeGeometry lids=0, sides=1 | Already remapped in Phase 5A (`[wall,roof]` → lids/sides) |

## 4. Old Main refinements

- Taller/narrower tower, collar, belfry, slate pyramid
- Clock faces outside volume with rim + hands
- South portico: stairs, podium, column bases/capitals, pediment
- Roof parapet band; denser tower window rows
- Collision still OSM parts; geographic footprint unchanged

## 5. Lighting and material changes

- Sky `0x9fc5e8`, fog softer/farther
- Hemisphere 0.92, sun 1.55, shadow `normalBias`/`radius` tuned
- Brighter grass, paths, limestone, brick; higher-contrast glass emissive
- No bloom / post stack

## 6. Vegetation changes

- Layered multi-sphere / multi-cone canopy prototypes (still instanced)
- Light branch stub on trunk geo
- Instanced bounding spheres updated for frustum safety
- Deterministic placement preserved

## 7. Before-and-after performance (Old Main lawn free-look)

| Metric | Basic (`?style=basic`) | Detailed (default) |
| --- | ---: | ---: |
| Draw calls (sample) | ~574 | ~288–499 |
| Triangles (sample) | ~647k | ~860–874k |
| Geometries (sample) | ~192 | ~285–334 |
| Window instances | 0 | ~18,447 (1 InstancedMesh) |
| Observed FPS | ~106–120 | ~89–120 (≥60) |

Triangle rise is mainly thicker window boxes + layered canopies; still ≥60 FPS.

## 8. Automated test results

```
npm test          → 47 passed (8 files)
npm run test:geo  → 17 passed
npm run typecheck → ok
npm run build     → ok
```

New/extended coverage:
- Terrain upward winding
- Window instance bounding sphere
- Old Main clocks outside tower + stairs/pediment present

## 9. Remaining visual limitations

- Ordinary facades still approximate; not photograph-matched elevations
- Many roofs remain flat (safe fallback)
- Top-down grazing path edges can still shimmer slightly (z-fight/fog), but sky-void seams are gone
- Character still Phase 1–4 capsule (5B)
- Region still Old Main block only
- Secondary landmarks are styled extrusions, not full custom models

## 10. Screenshot locations

All under `docs/phase5a-review/` (3840×2160 captures):

1. `01-old-main-detailed.png`
2. `02-old-main-basic.png` — matching camera to (1)
3. `03-old-main-facade-closeup.png`
4. `04-clock-tower.png`
5. `05-campus-walking-view.png` — third-person gameplay camera
6. `06-ordinary-building-facades.png`
7. `07-terrain-validation.png` — top-down validation
8. `08-wide-campus-view.png`

---

Phase 5A.1 stops here for technical-lead visual review. Do not proceed to Phase 5B / expansion / weather / multiplayer / deployment.
