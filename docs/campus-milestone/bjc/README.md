# Bryce Jordan Center exterior (checkpoint W)

The arena was a generic seven-storey windowed drum: OSM tags the outline `building:levels=5` and its nine `building:part`s were extruded as ordinary walls with windows. It is now a hand-built landmark (`src/world/campus/landmarks/BryceJordanCenter.ts`, registered for OSM way `w432216054`), which replaces the outline and all nine parts.

All views are at the 9:00 AM preview, High preset. The before and after images in each pair use the same player position, yaw and camera.

| File | What it shows |
| --- | --- |
| `before_southwest.jpg` / `after_southwest.jpg` | From the grass south-west of the arena, Beaver Stadium on the left (matches the first screenshot) |
| `before_parking.jpg` / `after_parking.jpg` | From the parking lot west of the arena, behind the row of trees (matches the second screenshot) |
| `after_entrance_closeup.jpg`, `after_entrance_angle.jpg` | The main (south) entrance from the plaza |
| `after_roof_overhead.jpg` | The roof from above, looking north-east |

## Where the shape comes from

- **Plan:** all from OSM.
  - The outline is the brick base. It has four shallow rounded lobes (on the S, E, N and W faces), which are the entrances, plus a service annex to the south-east.
  - Part `w388603609` (123 × 127 m) is the arena drum. It is smoothed and resampled to 44 facets for the rim.
  - The two 24 m square parts near the centre, and the skillion parts on their flanks, are the rooftop housings.
- **Orientation:** the main entrance is the south lobe. The straight walk from University Drive (OSM footway `w429983196`) ends there, and in the photos the plaza faces the road with the parking to its right.
- **Heights:** OSM gives 17 m for the outline and 20–22 m for the parts. The front photo, scaled against a ~4.5 m canopy, gives:
  - brick base 8 m, with the blocks flanking each entrance at 12–13 m;
  - glazing to 12.4 m;
  - metal rim from 19 to 24.5 m;
  - a roof rising 3.6 m more, with housings about 3 m above that.

  Heights are measured from the entrance level. That level is about 2 m above the outline median, because the site falls to the annex.

## What was built

- **Roof:** a broad, shallow dome in light silver, with faint radial seams.
- **Rim:** a faceted metal fascia that leans out about 2.7 m as it rises, with seam strips at every facet and mid-facet.
- **Housings:** grey boxes from the OSM parts, with a dark louvre band.
- **Drum:** pale square piers at every facet joint. Between them, a band of blue-green glazing that tilts out at its head, then dark ribbed panels up to the rim soffit.
- **Brick base:** red brick on the outline, with a light coping and a soldier course at canopy height. Each entrance has stepped brick blocks either side and a brick head over the doors. The blocks are fitted inside the base outline, so none of them overhang.
- **Entrances:** at each lobe there is:
  - a flat concrete canopy with rounded corners (8.5 m deep at the main entrance, 7.5 m at the others);
  - two round columns near its front;
  - recessed glass doors with dark mullions, 2 m behind the lobe chord.
- **Main plaza:** wide concrete paving that follows the terrain, with a gentle ramp up to the canopy floor and a brick sign tower at the road corner. No trees stand on it.

## Fitting it to the campus

- **Collision:** the solid footprint is the outline with each lobe replaced by its door recess. You can walk the plaza, under every canopy, and up to the glass, and the columns and sign tower block you.
  - Player check in the game: walking straight in, the player stops 0.35 m from the glass. Walking into a column, the player stops and slides around it. The full walk from University Drive to the doors runs without snagging.
  - NPCs use the same collision index and walk decks. Students were seen walking the plaza.
- **Terrain:** the elevation data dips about 2 m along the old door lines, under a 3 m plateau. So each canopy floor is a level walk deck at the highest ground under it, with a concrete curb wherever its edge stands above the grass. The main plaza ramps up to that deck, so there is no step and no floating slab.
- **Trees:** the rim, the canopies and the plaza are canopy-clear zones, so no tree crown reaches into the roof or onto the entrance.
- **No duplicate geometry:** the registry removes the outline and all nine parts from ordinary generation.

## Tests

`tests/bryceJordanCenter.test.ts` checks:

- the registration and the orientation of the lobes, with the main entrance facing University Drive;
- that the drum sits inside the base;
- the open and solid ground at every entrance;
- that the columns are solid and the glass stops movement;
- the walk decks, the tree-clear zones, the triangle budget and the heights.
