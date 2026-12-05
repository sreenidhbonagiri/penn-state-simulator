# Mesh toggles at setGameplayView({ x:14, z:55, yaw:0, pitch:0.1 })

| Mode | Green strip? | Notes |
|---|---|---|
| All layers | YES | East ribbon (`w37861543`), player-height |
| Land cover OFF (Grass/Garden/Wood/Pitch) | YES | Strip still present → not OSM grass overlay |
| Paths ONLY (terrain+landcover OFF) | NO | Continuous beige pavement → path mesh covers XZ |
| Terrain ONLY (paths OFF) | solid green lawn | Strip location is terrain color |

## Cause
Base **terrain** draws the green strip through the pavement. Path verts are `terrain.sample + 0.05`, but long draped triangles sit below the rendered terrain faces on the lawn slope (planar face vs terrain triangulation). Not a pavement polygon gap; not land-cover chords.

## Fix direction
Make draped pavement follow rendered terrain triangles (subdivide + re-sample Y). No global lift / expand / centroid bury.
