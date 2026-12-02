# Phase 5A Report — Architectural Styling & Landmarks

Date: 1–2 December 2026  
Additional financial cost: **$0**

## 1. Reference analysis and visual direction

Documented in [`docs/VISUAL_STYLE.md`](../VISUAL_STYLE.md).

**Verified (Stanford Simulator):** stylized low-poly campus; repeating dark windows; hip/gable roofs; soft daylight + fog; OSM attribution; arcade/colonnade landmark massing. Proprietary assets were not copied.

**Verified (Phase 4 baseline):** plain extrusions / stacked `building:part` boxes; Old Main readable mainly as colonnade massing; no window rhythm; limited material variety.

**Intended direction:** stylized readable campus (closer to Stanford Simulator than photogrammetry); limestone/brick/concrete palette; instanced windows; pitched roofs only when justified; custom Old Main landmark.

## 2. Implementation summary

- Introduced an extensible architecture styling system under `src/world/campus/architecture/`.
- Wired styles, facades, roofs, and landmarks into `BuildingGenerator`.
- Custom procedural Old Main landmark (tower, clock faces, south portico/columns/pediment, limestone body) replaces OSM outline + parts for rendering.
- Secondary landmark overrides for Schwab Auditorium, Willard Building, and HUB-Robeson (Hetzel Union Building).
- Campus materials / lighting / tone mapping refined.
- Dev comparison mode: `?style=basic` restores Phase-4 plain extrusions.
- Collision footprints remain OSM-derived (256 footprints preserved).

## 3. Directory structure changes

```
docs/VISUAL_STYLE.md
docs/phase5/
  REPORT.md
  01-old-main-from-spawn.png
  02-old-main-facade.png
  03-old-main-side.png
  04-academic-path.png
  05-schwab-auditorium.png
  06-willard-building.png
  07-hub-robeson.png
  08-campus-overview.png
  09-old-main-basic-comparison.png
src/world/campus/architecture/
  BuildingStyle.ts
  StyleRegistry.ts
  FacadeGenerator.ts
  RoofGenerator.ts
  MaterialPalette.ts
src/world/campus/landmarks/
  OldMain.ts
  SecondaryLandmarks.ts
tests/architecture.test.ts
```

Updated: `BuildingGenerator.ts`, `CampusWorld.ts`, `World.ts`, `Game.ts`, `materials.ts`, `ringGeometry.ts`, `HUD.ts`, `README.md`.

## 4. Architectural styling system design

- **Catalog** (`STYLE_CATALOG`): `historic_stone`, `historic_brick`, `modern_brick`, `modern_glass`, `residential`, `utility`.
- **Inference** (`inferStyleId` / `resolveBuildingStyle`): OSM `building` / `building:material` / `roof:shape` / levels / height, then deterministic hash fallback.
- **Overrides** (`BUILDING_STYLE_OVERRIDES`): keyed by stable OSM ids (`w35026793`, Schwab, Willard, HUB, …).
- Styling data stays separate from baked `world.json` and collision geometry.

## 5. Window and roof generation approach

**Windows:** `collectWallWindows` places specs along longest exterior edges; campus-wide `THREE.InstancedMesh` (`CampusWindows`) — one draw call, shared glass material. Caps: max 4 edges on complex footprints, ≤14 columns/edge, ≤6 floors. Skips `building:part` walls to avoid interior false windows.

**Roofs:** `createRoofMesh` supports flat (default / ExtrudeGeometry lid), gabled, and hipped. Flat fallback for complex footprints, courtyards, non-rectangular / oversized areas. **Height contract:** pitched roofs rise *above* `wallTopY`; wall extrusion height is unchanged (OSM heights treated as wall-top / eave, not ridge).

**Extrude materials:** Three.js ExtrudeGeometry uses materialIndex 0 = lids, 1 = sides. `createExtrudedMesh` remaps caller `[wall, roof]` accordingly.

## 6. Old Main landmark

`createOldMainLandmark`:
- Limestone body from OSM outline footprint, terrain-aligned.
- Central clock tower + belfry + pyramidal cap + four clock faces.
- South portico: six columns, entablature, pediment, entrance recess.
- Tower + body window specs fed into shared instanced windows.
- Rendering skips outline + all Old Main parts (`landmark_replaced`); collision still uses ground-level OSM parts.

## 7. Secondary landmarks

- **Schwab:** suppressed outline rendered as historic brick + hipped intent; part skipped to avoid duplicates.
- **Willard / HUB:** style overrides + cornice + entrance hint + denser window floors; HUB accent brick color.

## 8. Before-and-after performance (comparable Old Main lawn views)

| Metric | Phase 4 / `?style=basic` | Phase 5A detailed |
| --- | ---: | ---: |
| Buildings rendered | 271 | 196 (parts collapsed into landmarks) |
| Collision footprints | 256 | 256 |
| Window instances | 0 | ~18,435 (1 InstancedMesh) |
| Geometries (renderer) | ~245 | ~297 |
| Draw calls (sample) | ~712 | ~554 |
| Triangles rendered (sample) | ~555k | ~598k |
| Observed FPS | ~106–120 | ~108–120 |

Target ≥60 FPS met on the development machine during exploration. Detailed mode often uses *fewer* draw calls because multi-part Old Main / Schwab piles become fewer landmark meshes.

## 9. Automated test results

```
npm test          → 44 passed (8 files); includes 9 new architecture tests
npm run test:geo  → 17 passed
npm run typecheck → ok
npm run build     → ok
```

Sandbox (`?env=sandbox`) unchanged and still available.

## 10. Screenshot locations

All under `docs/phase5/`:

1. `01-old-main-from-spawn.png`
2. `02-old-main-facade.png`
3. `03-old-main-side.png`
4. `04-academic-path.png`
5. `05-schwab-auditorium.png`
6. `06-willard-building.png`
7. `07-hub-robeson.png`
8. `08-campus-overview.png`
9. `09-old-main-basic-comparison.png` (`?style=basic`)

Gameplay recording was not captured (local tooling limited to still screenshots in this session).

## 11. Known visual inaccuracies

- Old Main body is a single outline extrusion; true multi-wing massing / colonnade depth is simplified vs. OSM parts / reality.
- Window grids are approximate; not every elevation matches photographs.
- Pitched roofs use AABB-aligned prisms; many real roofs remain flat by safe fallback.
- Pedestrian path / terrain gaps can still flash blue sky in places (pre-existing Phase 4 artifact; not fully eliminated).
- Foundation skirts remain on sloped footprints (mitigated, not removed).
- Secondary landmarks are styled extrusions, not full custom models.
- Tree silhouettes remain Phase 4 spheres/cones.

## 12. Remaining differences from Stanford Simulator

- No hand-authored style packs / arcade libraries beyond Old Main.
- No day/night cycle, weather, or interior emissive night windows as a system.
- Character remains the Phase 1–4 capsule humanoid (Phase 5B).
- Geographic region still Old Main block only (no full-campus expansion).
- Less per-building authored roof / facade variety than Stanford’s mature content pipeline.

## 13. Additional financial costs

**$0.** Vanilla Three.js / TypeScript / Vite / offline Python only. No paid assets, APIs, subscriptions, or AI credits.

---

Phase 5A stops here for technical-lead visual review. Do not proceed to Phase 5B (character redesign), campus expansion, weather, multiplayer, or public deployment until approved.
