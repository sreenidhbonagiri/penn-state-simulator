# Phase 5B — Player experience report

**Captured:** 2026-12-02T05:12–05:16Z (UTC)  
**Server:** single Vite `127.0.0.1:5173`  
**Hashes:** see `SOURCE.txt`  
**Financial cost:** **$0**

Stopped for technical-lead review. No campus expansion / weather / multiplayer / deployment.

---

## Implementation summary

Phase 5B adds a stylized student character with hierarchical locomotion animation, refined third-person camera (wheel zoom + optional first-person), interactive campus map (`M`), updated title/settings HUD with `localStorage`, a farther lawn spawn facing Old Main, Old Main portico alignment to the OSM south facade edge, and light window-sill instancing.

---

## Remaining Old Main fixes

| Issue | Action | Status |
|-------|--------|--------|
| Portico rotated vs facade | Portico/tower group aligned to scored south-outward OSM edge (`findSouthFrontEdge`) | **Improved** — follows footprint edge; aerial may still read imperfect vs irregular H-plan |
| Clock bottom clipped | Smaller dial, higher centering, tighter stage/dome seating | **Improved**; close-up may still show slight ledge interaction depending on angle |
| Pediment gap | Pediment seated on entablature top (`entTopY`) | **Improved** |
| Windows past edges | South windows in local facade space with width clamp; outline windows filtered by portico plane | **Improved** |

Geographic placement of the landmark body (OSM extrusion) is unchanged.

---

## Character architecture

- Procedural hierarchical rig in `src/game/character/CharacterModel.ts`
- Navy hoodie, dark pants, white sneakers, hair, hands/feet
- Visual separate from collision capsule radius / locomotion in `Player`
- Configurable height via `PlayerMovementConfig.height` (default 1.72 m)
- Faces local −Z so yaw `0` matches north / camera-forward

---

## Animation system

- `CharacterAnimator` + `resolveState` (idle / walk / sprint / jump / fall / land)
- Opposing limb swing, knee bend, idle bob, land crouch
- Stride phase scaled by actual horizontal speed (reduces skate)
- Frame-rate independent; no external animation framework; no per-frame object alloc beyond locals

---

## Camera changes

- Default distance ~7.2 m, elevated pitch, higher terrain clearance
- Mouse-wheel zoom (`minDistance`–`maxDistance`)
- `V` toggles first-person (hides body via `setFirstPersonVisible`)
- Existing footprint obstruction pull-in retained
- Settings drive sensitivity + distance

---

## Map

- Canvas 2D overlay from baked `world.json` (buildings, roads, paths, landmark labels, player arrow)
- North-up projection (`projectWorldToMapCanvas`)
- Zoom (scroll) + pan (drag); `M` toggles; movement input disabled while open
- No teleportation

---

## Interface

- Title: Penn State Simulator / University Park / unofficial disclaimer / Play · Controls · Settings
- HUD chips: map/pause/camera hints + compass
- Settings: sensitivity, camera distance, graphics quality, FPS toggle → `localStorage`
- FPS hidden by default
- OSM + USGS attribution retained

---

## Performance (capture machine)

| Metric | Approx. |
|--------|---------|
| FPS | Typically ≥60 during exploration (HUD FPS off by default; prior baseline 60–77) |
| Draw calls | ~600 |
| Triangles | ~1.05M (was ~0.82–0.90M; character + sills) |
| Geometries | ~334 |
| Bundle | `dist` JS ~658 kB / ~171 kB gzip |

No new post-processing. Graphics quality setting can disable shadows / lower pixel ratio.

---

## Testing

| Suite | Result |
|-------|--------|
| `npm test` | **55/55** pass (includes new `tests/phase5b-player.test.ts`) |
| `npm run test:geo` | **17/17** pass |
| `npm run typecheck` | pass |
| `npm run build` | pass |

New coverage: animation state transitions, speed-tied phase, camera distance/mode, lawn spawn, map projection orientation, settings payload shape, character rig.

Manual: play, walk/sprint/jump, orbit/zoom, map open/close, settings, pause — exercised via live Vite + browser automation.

---

## Screenshots (`docs/phase5-player-experience/`)

| File | Content |
|------|---------|
| `01-main-menu.png` | Title + disclaimer + live campus bg |
| `02-default-spawn-old-main.png` | Lawn spawn, full Old Main facade direction |
| `03-character-front-view.png` | Character close framing |
| `04-character-rear-view.png` | Rear / third-person toward Old Main |
| `05-third-person-exploration.png` | Exploration framing |
| `06-campus-map-overlay.png` | Map with landmarks + player arrow |
| `07-settings-menu.png` | Settings panel |
| `08-old-main-aerial.png` | Aerial Old Main after portico alignment |
| `09-clock-face-closeup.png` | Clock dials / dome |

**Video:** not recorded (local automation limited to stills this session).

---

## Known limitations

- Old Main remains simplified; portico vs irregular OSM H-plan can still look slightly off from some aerial angles.
- Clock dials readable but not photoreal; extreme close angles may still kiss stage edges.
- Trees remain stylized low-poly clusters.
- Map is schematic (not MapLibre tiles) by design.
- No gameplay video in this package.

---

## Cost

**Additional financial cost: $0** (no paid assets, APIs, backends, or credits).
