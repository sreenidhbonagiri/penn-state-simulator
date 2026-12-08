# Tree placement (checkpoint J)

All views are at 1:00 PM preview. Each pair is the same camera before and after
the change. Ground views are from player height, 17 m from the tree; top views
look down from 70–80 m.

## What was wrong

Trunks were only checked against building outlines, so no trunk stood inside
a building. Crowns were never checked against anything except the Westgate
passage. Every case found was a **trunk outside the building with its crown
growing into it**:

| View | Where | What the crown hit |
|---|---|---|
| `westgate_corner` | Residence block south of Westgate (-496, 356) | Trunk at the building corner, crown inside the wall |
| `westgate_lot` | Car park north-east of Westgate (-438, 202) | Crown against the grey block's wall |
| `ecore_doorway` | Brick hall south-east of ECoRE (-668, 421) | Crowns over the entrance and into the facade |
| `ecore_wall` | Brick block north of ECoRE (-689, 359), an ordinary block | A row of crowns pressed into the wall |
| `millennium_cantilever`, `millennium_edge` | Under the Millennium Science Complex cantilever (207, -588) and (217, -559) | Crowns pushed up through the soffit and green roof |
| `block_a`, `block_b` | Ordinary campus blocks at (-190, 14) and (-86, 138) | Crowns into walls and eaves |
| `top_*` | The same areas from above | Crowns cutting through roofs and the cantilever |

Trunks on pavement were a separate case. OSM-mapped trees were never checked
against roads. LiDAR crown points over any road or walk were dropped outright,
which also removed real street trees whose crowns overhang the walk.

## The rules now (`src/world/campus/treeSiting.ts`)

The rules apply to every tree source.

- **Trunks**
  - Never inside a building, on a road or in a car park.
  - A planted bed (OPP `bed`: tree pits, islands, verges) is always a valid
    trunk site, even inside a road outline.
  - On walks and plazas, OSM-mapped trees stay: they are tree pits and
    tree-lined walks someone placed from imagery.
  - A LiDAR crown point over a walk or road is the top of an overhanging
    crown, so its trunk is looked for on unpaved ground within 2.5 m. If none
    is found, the tree is dropped.
- **Crowns** are tested against the real rendered building triangles,
  covering walls, roofs, eaves, cantilevers and covered passages, at the
  crown's own height (`BuildingClearance.ts`).
  - The crown is an ellipsoid cut into four horizontal slabs, and each slab
    is tested at its own width.
  - A crown that clears a low roof may spread over it.
  - Surveyed trees (OSM, LiDAR) are trimmed back from a wall if they keep at
    least 60 % of their width, as campus trees are pruned. Otherwise they are
    shifted up to 1.5 m, within the survey's crown-centre uncertainty, or
    dropped.
- **Generated woodland filler** has no survey behind it. It is never moved or
  resized, only dropped.
- The Westgate passage clearance (`canopyClear`) and its checks are unchanged.

## Counts (whole map)

These come from `CampusVegetation.userData.siting` in the running game.

| | Trees |
|---|---|
| Kept as they were | 16,284 |
| Crown trimmed back from a wall | 536 |
| Moved | 650 |
| Removed | 780 |
| Drawn before | 17,751 |
| Drawn after | 17,470 |

**Moved (650):**
- 286 shifted ≤ 1.5 m off a wall (273 LiDAR, 13 OSM).
- 5 OSM trees shifted off a carriageway onto the verge.
- 359 LiDAR crowns over walks (195) and roads (164) got a trunk on the
  adjacent verge. These trees were not drawn before.

**Removed (780):**
- 632 crowns clipped a building and could not be trimmed or shifted clear
  (627 LiDAR, 5 OSM).
- 2 OSM trees stood in a carriageway with no verge within 2.5 m.
- 7 LiDAR crowns sat under the Westgate passage (`canopyClear`, as before).
- 139 LiDAR crown points sat over walks (57) or roads (82) with no unpaved
  ground near. Almost all of these were already dropped before.

Measured on the rendered crowns afterwards, 4 of 17,470 still touch a building,
each by under 2 % of its width. Before the change it was 1,348. The checks add
about 0.38 s to world load: 70 ms to index 485 k building triangles and
310 ms to site every tree.

## Tests

`tests/treeSiting.test.ts`:
- A trunk outside the footprint whose crown clips the wall is dropped. This is
  true both for filler and for a surveyed tree that cannot be trimmed or
  shifted clear.
- A mapped sidewalk tree in a tree pit whose crown clears the building stays.
- A crown trimmed back from a wall keeps 60–97 % of its width.
- A crown over a low roof it clears stays.
- A cantilever overhead drops a tall crown but keeps a small one beneath.
- No trunk stands in a road. A planted island inside a road stays, and a
  surveyed point at the road edge moves onto the verge.
- Clearance distances are read only within the asked height band.

`tests/lidarHeights.test.ts`: the crown over the 4 m path now keeps its tree,
with the trunk off the path.
