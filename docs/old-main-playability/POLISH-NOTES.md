# Old Main playability polish (post-d950b5d)

Branch: `old-main-playability`. Baked `world.json` / terrain unchanged. Cost $0. Campus expansion / fast travel left for later.

Visual refs: campus-simulator skill look guidance (restrained lawn variation, fog to horizon, clean silhouettes); two user screenshots for face + approach.

## 1. Character face
**Cause:** Facial features were authored on local −Z with the backpack.

**Fix:** Eyes / brows / nose / mouth on local **+Z** (chest pocket + toe tip). Backpack stays −Z. Root yaw π unchanged. Painted dark `BoxGeometry` eyes (no `EyeWhite` spheres). Hairline pushed onto crown/back so forehead stays clear.

**Regression (unit):** `tests/characterFace.test.ts` — face +Z, pack −Z; after rig transforms nose world-z north of pack at yaw 0.

**Captures (debug camera, scripted):** `face-fix/01-front.png`, `02-rear.png`, `03-three-quarter.png` (+ copies `face-front.png` / `face-rear.png` / `face-three-quarter.png`). Turn-in-motion checked via scripted yaw sweep + player camera (`after-clip/01-turn-face.png`).

## 2. Old Main approach scene
**Lawn:** Shared albedo `0x5c8748`. Local vertex tint on approach bbox for OSM grass/garden **and** terrain chunks (`oldMainApproachPolish.ts`). Outside bbox stays base green.

**Paths:** `PATH_SURFACE_LIFT = 0.05`; `PATH_COVERAGE_EXPAND = 0.85`; land-cover bury under pavement. Feet sample ≈ path lift above bare terrain.

**Atmosphere:** Approach fog `near 70 / far 320`, warmer key + cooler hemi (`applyOldMainApproachAtmosphere`).

**Stairs:** Full-height solid slabs; doors flush; steps collision grow `0.85` m.

**Captures:** `after-clip/02-sidewalk-walk.png`, `03-stairs-approach.png`, `04-approach-portico.png`, `05-feet-sidewalk.png`; stairs flanks `polish-stairs-*.png`.

## 3. Matched before / after clip
| | Path |
|---|---|
| Before | `before-player-camera-clip.mp4` (from `before-clip/*.jpg` bug stills) |
| After | `after-player-camera-clip.mp4` (turn → sidewalk → stairs → portico) |

Beats in after clip: face turn, sidewalk walk, stairs approach — all **scripted** via `__pennStateDebug.setGameplayView` / `player.update`.

## Frame times (matched high quality, DPR 2, scripted)
| Segment | avg ms | p95 ms |
|---|---|---|
| turn-face | 8.33 | 9.0 |
| sidewalk-walk | 8.33 | 9.0 |
| stairs-approach | 8.33 | 9.2 |

Source: `FRAME-TIMES.json`. Live WASD not re-timed this pass.

## Checks
- **92** tests pass (`characterFace`, `oldMainPlayability`, full suite)
- typecheck + build green
- Uncommitted — leave on branch for visual review

### Scripted vs live
| Check | Method |
|---|---|
| Face orientation / pack behind | Unit + CDP world-position probe |
| Front / rear / ¾ / turn | Scripted debug camera + gameplay yaw |
| Sidewalk / stairs / clip / frame times | Scripted `__pennStateDebug` / `player.update` |
| Live mouse/WASD | Not re-checked this pass |
