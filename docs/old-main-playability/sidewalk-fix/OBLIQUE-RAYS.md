# Oblique raycast — final terrain chunks vs merged Paths

Player `(14, 55)`, yaw `0`, pitch `0.1`, third-person distance `10` (same framing as `setGameplayView`).
Targets: `TerrainChunks/*` + merged `Paths` from `generateSurfaces` / `createTerrainMesh`.

## Result
| Metric | Value |
|---|---|
| Rays | 251 (east-ribbon aims + right-half NDC) |
| Path first | 150 |
| Terrain first | 96 (lawn / non-pavement aims — expected) |
| **Terrain occludes path** (terrain hit, then path further along same ray) | **0** |

Lawn between `w37861544` and `w37861543` preserved (no requirement for pavement at `(14,55)`).

## Conclusion
Current baked + generated meshes do **not** reproduce terrain occluding an existing pavement face under oblique player-height rays. Rendering left unchanged this pass (path width / lift unchanged).
