# Local geometry samples — `w37861543` near `(14, 55)`

No CDP this pass. Test: `Old Main lawn sidewalk ribbon (diff.png) > samples pavement vs terrain vs grass across the strip near (14,55)`.

## Method
- Bake path `w37861543` with current pipeline (`PATH_COVERAGE_EXPAND`, `PATH_SURFACE_LIFT`, approach refine).
- Compare against terrain sampler + generated `GrassAreas` mesh.
- Sample a 0.5 m grid over `x∈[12,20]`, `z∈[48,62]`, plus every path-triangle **centroid** and **edge midpoint** in that box (between vertices).

## Results (this pass)
| Metric | Value |
|---|---|
| Pavement present (path face hits) | many (`pavementPresentSamples` ≫ 20) |
| Terrain Y above path face | **0** |
| Grass Y above path face | **0** |
| Missing pavement near camera box `x∈[13,18] z∈[52,58]` | yes — lawn / ribbon edges (e.g. `(13,52)`, `(13.5,52)`, `(14,55)` has no path hit) |

Near `(14, 55)` the samples show **no pavement triangle** — that camera spot sits on lawn between the west ribbon (`w37861544`) and east ribbon (`w37861543`). Where pavement *is* present on the east ribbon, neither terrain nor grass faces outrank the path in Y.

## Conclusion
Baked geometry **does not reproduce** a green strip as terrain-through-pavement or grass-over-pavement on `w37861543` face samples. Rendering code left unchanged in this pass (prior stalled-run refine/expand remains in the working tree). Visual check left to the existing localhost tab.
