# Phase 5A visual re-validation (not Phase 5B)

**Captured:** 2026-12-02T04:15Z (UTC)  
**Source:** see `SOURCE.txt` (FacadeGenerator / OldMain content hashes)  
**Server:** single Vite on `127.0.0.1:5173` after killing prior dual listeners on 5173/5174  
**Mode:** detailed default (`detailedBuildings: true`); comparison via `?style=basic`  
**Runtime stats (detailed):** `windowCount ≈ 25050`, buildings 196, FPS typically **60–77** during capture  

Do **not** treat `docs/phase5a-review/` as current. Those PNGs are dated **2026-12-01 22:45** and show the pre-fix model (blank walls, black roof cues, sphere trees, inward windows).

---

## Task 1 — What was stale vs genuinely broken

### Stale / process
- Two Vite processes (5173 + 5174) and review shots taken before the CW facade-normal fix and Old Main rebuild.
- Phase 5A.1 report claimed “zero seams / windows fixed” while the TL’s screenshots still reflected older or cached visuals and/or still-broken facade normals.

### Genuinely broken (confirmed in live source)
1. **Facade windows faced inward** on all OSM footprints (rings are CW in local XZ). Instances existed (~18k) but sat on interior sides → blank exteriors. Fixed with signed-area `outwardSign` in `FacadeGenerator`.
2. **Old Main** proportions/detail were inadequate: black/slate pediment risk, weak clock contrast, 6-column cue, pyramid cap instead of dome/lantern; south windows floated past the colonnade because the OSM outline includes the porch.
3. **Terrain “blue gaps”** had two layers:
   - Prior **CW terrain winding** (already corrected earlier) caused sky-colored holes.
   - Remaining **path-edge sky slivers** from coplanar depth fighting; mitigated with higher surface lifts, milder `polygonOffset`, terrain `DoubleSide` + `renderOrder = -1`. Magenta debug paint (`07-terrain-debug-magenta.png`) shows continuous terrain under grass/path overlays (magenta = terrain mesh, not missing geo).

### Not a code bug
- Default spawn sits near/inside the OSM Old Main outline; looking with spawn yaw can view under the portico. Review shots use an explicit south-lawn / free camera.

---

## What was fixed

| Area | Change |
|------|--------|
| Facades | CW-aware outward normals; more walls covered (up to 8 long edges); cooler high-contrast glass |
| Old Main | 8 columns, limestone pediment (correct winding), dome/lantern, thicker clock hands/ticks, south facade wall behind colonnade, no porch-floating panes |
| Terrain | DoubleSide mesh, lift/offset tuning for path edges |
| Lighting | Softer sun, stronger hemi, slightly higher exposure |
| Vegetation | Clustered icosa canopies (still stylized low-poly) |
| Materials | Limestone/brick/grass tuning |

---

## Screenshot index (`docs/phase5b-validation/`)

| File | Intent | Inspected result |
|------|--------|------------------|
| `01-old-main-from-spawn.png` | Lawn view toward portico | 8 columns, facade windows between columns, limestone pediment (not black); FPS ~76 |
| `02-old-main-front-facade.png` | Ground-level front | Columns, stairs/podium, window rows, pediment visible |
| `03-old-main-tower-clock.png` | Tower close-up | White clock face, dark hands + tick marks, dome/lantern; FPS ~75 |
| `04-ordinary-academic-windows.png` | Ordinary academic facade | Clear multi-row dark windows on brown academic building; FPS ~72 |
| `05-campus-walking-view.png` | Third-person walk | Windows readable on nearby buildings; FPS ~77 |
| `06-wide-campus-overview.png` | Wide campus | Landmark + surrounds; thin path-edge artifacts may still show |
| `07-terrain-validation.png` | Terrain coverage | Continuous ground under campus; companion magenta debug proves mesh fill |
| `07-terrain-debug-magenta.png` | Debug | Terrain painted magenta — fills between path/grass overlays |
| `08-basic-versus-detailed.png` | `?style=basic` | `windowCount = 0`, no custom Old Main landmark; plain extrusions |
| `08a-detailed-reference.png` | Pair with 08 | Same framing family as detailed front elevation |

---

## Acceptance checklist (honest)

| Criterion | Status |
|-----------|--------|
| No unintended blue terrain gaps in supported region | **Mostly** — continuous terrain confirmed (magenta debug). Thin path-edge sky slivers may remain at some junctions; not concealed with a fake ground plane. |
| Visible windows on ordinary academic buildings | **Pass** — see `04`, `05` |
| Recognizable Old Main | **Improved pass** — 8-col portico, pediment, dome/lantern, south windows; still simplified vs photos |
| Visible clock faces and hands | **Pass** — see `03` |
| Natural roof/facade materials | **Improved** — limestone pediment (not black); slate roof caps remain dark by design |
| Improved vegetation / daylight | **Improved** — clustered foliage, softer daylight; still stylized low-poly |
| ≥60 FPS exploration | **Pass** on capture machine (60–77 typical) |
| Geography / movement / collisions | **Pass** — tests green; no Phase 5B expansion |
| Automated tests / typecheck / build | **Pass** — 48/48 vitest, geo tests OK, `tsc` + `vite build` OK |
| Zero extra cost | **Pass** |

---

## Still visually inaccurate (expected for TL review)

- Old Main is recognizable but not photoreal: simplified cornices, no true Klauder brick/stone texture maps, tower still blocky.
- Some facade segments remain sparse when OSM edges are short/complex.
- Trees remain low-poly clusters (intentional Stanford-sim aesthetic, not photogrammetry).
- Occasional 1-pixel path/terrain depth seams from overhead angles.
- Character capsule and UI chrome unchanged.

**Stop here for technical-lead visual review. Do not start Phase 5B.**
