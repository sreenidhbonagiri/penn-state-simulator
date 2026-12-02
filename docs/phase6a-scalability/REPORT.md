# Phase 6A — Scalable World Architecture & Visual Corrections

**Status:** Ready for technical-lead review (stop — no campus expansion bake, weather, multiplayer, or public deploy)  
**Additional financial cost:** **$0**  
**Date:** 2026-12-02

## 1. Implementation summary

Phase 6A establishes performance headroom for full-campus expansion while correcting TL-noted visual defects from Phase 5B.

Delivered:

- Reliable before/after benchmarks at fixed cameras (1920×1080, DPR 2, High quality)
- Default camera re-composition (higher look-at, negative pitch, wider FOV) + dedicated title-screen camera
- Old Main dome stack: solid plug + drum + sealed hemisphere/cap (clock faces/portico preserved)
- Campus map UX: larger viewport, Close control, path/road/building contrast, label deconfliction, no pointer-lock hint while open
- 256 m geographic chunk system (`ChunkGrid`) with terrain chunk meshes, chunk-local window/sill/tree instances
- Uniform collision spatial index (32 m cells) with indexed≡brute-force tests
- Graphics Low/Medium/High wired to DPR, shadows, shadow map size/extent, and detail distances
- Expansion research documented (no download/bake); PASDA still excluded
- 67 TypeScript + 17 Python tests passing; typecheck + production build clean

## 2. Initial performance measurements

**Conditions:** single Vite on `:5173`, High graphics, 1920×1080, devicePixelRatio 2, renderer pixelRatio 2.  
**Assets:** `world.json` 1.16 MB · `terrain.bin` 424 KB · `terrain.json` 2.3 KB  
**Static scene (pre-change spawn peek):** ~1,052,516 triangles · 600 draw calls · 334 geometries · 3 textures · terrain 421,736 tris (single mesh) · 25,004 windows · 340 trees · 196 buildings · 256 collision footprints

| Scenario | Avg FPS | Median ms | p95 ms | Draw calls | Triangles |
| --- | ---: | ---: | ---: | ---: | ---: |
| Default Old Main spawn | 46.91 | 21.1 | 28.2 | 600 | 1,052,516 |
| Building-heavy | 44.66 | 22.0 | 31.3 | 501 | 1,047,966 |
| Tree-heavy | 40.67 | 24.8 | 32.3 | 314 | 1,036,547 |
| Wide campus overview | 44.52 | 22.6 | 29.0 | 724 | 1,059,300 |
| First-person | 39.93 | 25.0 | 33.1 | 613 | 1,052,936 |
| Campus map open | 28.53 | 33.6 | 47.3 | 655 | 1,054,290 |

Raw JSON: `docs/phase6a-scalability/baseline-benchmarks.json`.

## 3. Identified bottlenecks

1. **Full-resolution terrain as one mesh** (~422k tris) — almost never frustum-culled usefully.
2. **Campus-wide window `InstancedMesh`** (~25k instances, huge bounding sphere) — always drawn.
3. **High fragment cost** at DPR 2 × 1920×1080 under High quality (intentional; not lowered for vanity FPS).
4. **Brute-force collision** over 256 footprints per movement substep (acceptable now; risky for expansion).
5. **Draw-call count** from many unmerged building meshes (~600 at spawn).

## 4. Targeted visual corrections

| Issue | Change | Result |
| --- | --- | --- |
| Default camera fills frame with grass / crops tower | `lookAtHeight` 5.5, pitch −0.2, distance 11, FOV 72 | Facade + clock faces in frame; character lower-middle; orbit/zoom/FP preserved |
| Title uses gameplay ground camera | Dedicated `titleCamera` establishing shot of Old Main + lawn | Menu showcases campus |
| Dome–tower sky gap | Limestone plug box + drum + equator cap + hemisphere | Continuous stack; clocks/portico unchanged |
| Map UX | 960×700 canvas, Close button, stronger road/path/building colors, label deconfliction, hide pointer hint while open | Usable overlay without pointer-lock noise |

## 5. Chunking architecture

- Module: `src/world/chunk/ChunkGrid.ts`
- Default chunk size: **256 × 256 m**, same origin/axes (+X east, −Z north, +Y up)
- Helpers: `worldToChunk`, `chunksOverlappingBounds`, `primaryChunkForRing`, detail distance tables
- Static features assigned by centroid (render ownership) or multi-cell overlap (collision index)
- Dev overlay: `createChunkDebugOverlays` / `setChunkDebug(true)` via `__pennStateDebug`
- No async streaming in 6A (profiling did not require it for the current region)

## 6. Terrain optimization

- `createTerrainMesh` now emits a `TerrainChunks` group (16 chunks for the current DEM)
- Adjacent chunks share identical boundary vertices from `TerrainSampler.heightAtIndex`
- Normals sampled from the full grid (seam-compatible)
- Sampler unchanged — grounding/collision elevation identical
- Full triangle count retained (~422k) but off-screen chunks cull; no cracks/blue gaps in validation
- Distant LOD meshing deferred (chunking alone produced meaningful triangle reductions in directed views)

## 7. Building and vegetation optimization

- Windows & sills: chunk-local `InstancedMesh` batches with correct per-batch bounding spheres (frustum cull works)
- Trees: bucketed by chunk + canopy variant; frustum-culled instances
- Old Main custom landmark untouched as a special case
- Detail roles (`architecture`, `architectureReduced`, `vegetation`) hide distant decorative batches per graphics quality
- Nearby detail preserved under High; Low pulls in detail distances earlier

## 8. Collision indexing

- `CollisionSpatialIndex` — uniform grid, default **32 m** cells
- Multi-cell registration for spanning footprints; courtyard holes / elevated parts behavior unchanged (elevated parts still omitted when `minHeight ≥ clearance` at bake)
- `moveCircleWithIndexedCollisions` / `resolveCircleAgainstIndex` used by `Player`
- Collision independent of render visibility
- Automated tests: indexed ≡ brute-force for resolve + move

## 9. Graphics quality settings

| Setting | Pixel ratio | Shadows | Shadow map | Detail distances |
| --- | --- | --- | --- | --- |
| Low | 1 | Off | — | Tightest |
| Medium | ≤1.5 | On | 1024 | Mid |
| High (default) | ≤2 | On | 2048 | Widest |

Persistence via existing `localStorage` settings. Default visual quality was **not** lowered to inflate benchmarks.

Measured at spawn after change: Low ~588k tris / PR 1 · Medium ~686k / PR 1.5 · High ~833k / PR 2.

## 10. Before-and-after benchmark table

Same cameras, High quality, 1920×1080, DPR 2. After world build ~154–162 ms.

| Scenario | FPS before → after | Median ms | p95 ms | Calls | Triangles |
| --- | --- | --- | --- | --- | --- |
| Default spawn | 46.9 → **46.9** | 21.1 → 21.4 | 28.2 → 28.2 | 600 → 751 | 1.05M → **800k (−24%)** |
| Building-heavy | 44.7 → **49.6** | 22.0 → 21.5 | 31.3 → 24.6 | 501 → 605 | 1.05M → **699k (−33%)** |
| Tree-heavy | 40.7 → **49.9** | 24.8 → 20.9 | 32.3 → 25.0 | 314 → 388 | 1.04M → **435k (−58%)** |
| Wide overview | 44.5 → **45.4** | 22.6 → 22.0 | 29.0 → 28.8 | 724 → 891 | 1.06M → **893k (−16%)** |
| First-person | 39.9 → **48.9** | 25.0 → 21.4 | 33.1 → 27.0 | 613 → 789 | 1.05M → **802k (−24%)** |
| Map open | 28.5 → **46.5** | 33.6 → 21.4 | 47.3 → 25.0 | 655 → 751 | 1.05M → **800k** |

**Improvements:** large triangle reductions from frustum-friendly chunks (especially tree-heavy / FP); better frame-time tails; map overlay no longer tanks FPS as hard.  
**Regressions:** draw calls often rise when many chunks are visible (more batches) — expected tradeoff; overview call count peaks ~891. Spawn FPS flat on this machine (GPU already near present limit at DPR 2) but GPU triangle work is down.

Raw JSON: `docs/phase6a-scalability/after-benchmarks.json`.

## 11. Automated test results

```
npm test          → 67 passed (was 55; +12 Phase 6A)
npm run test:geo  → 17 passed
npm run typecheck → clean
npm run build     → clean
```

New coverage includes chunk math, multi-chunk feature assignment, terrain boundary continuity / sampler agreement, collision index vs brute-force, detail tiers, graphics settings shape, camera framing defaults, map projection on larger canvas.

## 12. Browser and manual testing

- Single Vite listener on `:5173` (PID previously confirmed); fresh `?v=phase6a-*` sessions used for capture
- Verified title composition, Play → spawn, third-person orbit defaults, map open/close, graphics Low/Med/High switches via `__pennStateDebug`
- Movement + collision path exercised through automated tests and in-browser teleport/exploration views
- Chunk debug overlay toggle exercised

## 13. Screenshot locations

All under `docs/phase6a-scalability/` (hashes in `SOURCE.txt`):

1. `01-main-menu.png` — dedicated Old Main lawn title composition  
2. `02-default-spawn-old-main.png` — spawn framing with facade + clocks  
3. `03-clock-tower-dome.png` — dome/plug close-up  
4. `04-third-person-exploration.png`  
5. `05-ordinary-building-facades.png`  
6. `06-wide-campus-overview.png`  
7. `07-campus-map.png` — larger map + Close  
8. `08-chunk-visualization.png` — aerial with chunk debug  
9. `09-graphics-low.png`  
10. `10-graphics-medium.png`  
11. `11-graphics-high.png`

## 14. Recommended full campus geographic bounds

Research only — **not downloaded or generated**.

| | South | West | North | East |
| --- | ---: | ---: | ---: | ---: |
| **Recommended `university-park-extended`** | 40.7890 | −77.8765 | 40.8152 | −77.8510 |
| Current `old-main-block` (baked) | 40.7945 | −77.8685 | 40.8015 | −77.8585 |
| Existing stub `campus-core` | 40.788 | −77.875 | 40.815 | −77.845 |

Covers: Old Main, HUB-Robeson, Pattee/Paterno, Nittany Lion Shrine, West/North/East/South/Pollock Halls, IST, Berkey Creamery, Bryce Jordan Center, Beaver Stadium, College Avenue / downtown fringe.

- Approx extent: **~2.2 km × 2.9 km (~6.3 km²)** vs current ~0.66 km² (**~9.5× area**)
- **Keep geographic origin** at lat 40.7965, lon −77.8628 (EPSG:32618 local offsets)
- **Keep vertical reference** from current USGS bake (`referenceElevationMeters` continuity)

See also `docs/phase6a-scalability/expansion-bounds.json`.

## 15. Expected expansion asset sizes and performance risks

| Asset | Current | Estimated extended |
| --- | ---: | ---: |
| OSM / `world.json` | 1.16 MB / 279 buildings | ~8–12 MB / ~1.5k–2k buildings |
| Terrain grid @ 2 m | 477×444 / 424 KB bin | ~1080×1460 / ~3.2 MB bin |
| Windows / trees / paths | 25k / 340 / 1.8k | multi×; paths especially dense |

**Risks:** overview draw calls and absolute triangle count will grow with area even with culling; map overlay must switch to LOD/declutter; collision index cell sizing may need retune; **chunk loading / streaming likely required** once the extended bake lands (6A architecture is the prerequisite). Shadow camera extents must follow the player.

**Acquisition strategy (future):** OSM via existing offline pipeline (`geo:fetch` / map-api fallback); USGS 3DEP mosaic via existing `geo:terrain-fetch` — both free. **PASDA remains excluded** until redistribution permissions are clarified.

## 16. Remaining limitations

- Draw calls can increase when many chunks are simultaneously visible (batch count vs cull tradeoff)
- Default spawn still shows substantial lawn by geographic design (player is on the south lawn); framing is improved but not a cinematic crop
- Building mesh merge-by-material within chunks not fully applied (windows/trees/terrain were higher ROI)
- Distant buildings can appear simplified when window/sill batches cull under detail distances
- Dome stack may still show a flat-shade seam under hard lighting (geometry is continuous; no sky hole intended)
- Full-campus data not yet acquired

## 17. Additional financial cost

**$0.** No paid APIs, assets, hosting, or AI credits. Stack remains Vite + TypeScript + Three.js + offline Python geo tools + OSM + USGS 3DEP.

---

**Stop for technical-lead review.** Do not proceed to full campus generation, character redesign, weather, day/night, multiplayer, or public deployment without approval.
