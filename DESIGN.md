# Penn State Simulator: design

Answers from Step 0 of the campus-simulator skill (`.cursor/skills/campus-simulator/SKILL.md`).
Every later phase is checked against this file.

## 1. Campus and bounds

Penn State University Park: the whole main campus, west, north, south and east, but not downtown State
College. Farm fields, golf courses and outlying research land are left out for now. The aim is that
the campus is recognisable.

- OpenStreetMap campus area: relation 14073946 "Penn State University",
  40.7798–40.8253° N, 77.8918–77.8294° W (about 5 × 5.3 km). This is the outer limit.
- **Bounds (confirmed from the data, phase 2):**
  - South 40.7915, North 40.8150, West −77.8760, East −77.8455, about 2.6 × 2.6 km.
  - Inside that rectangle, everything is clipped to the OSM university area (`campusRelationId`
    in `tools/geo/regions.json`). This drops downtown along College Avenue, the town
    neighbourhoods across Park Avenue and Atherton Street, and the farms north of the stadium.
  - Result: 704 university buildings, 948 roads, 5,533 paths, 372 land-cover areas and 680
    mapped trees.
  - The terrain covers the full rectangle at 2 m (USGS 3DEP 1 m), keeping the old vertical zero
    so existing landmarks sit exactly where they did.
  - Off-campus land inside the rectangle is plain terrain for now.

## 2. Landmarks (most important first)

1. HUB (HUB-Robeson Center)
2. Old Main
3. Beaver Stadium
4. Westgate
5. Pattee and Paterno Library
6. Eisenhower Auditorium

These get the landmark workflow: photo research, a hand-built model under a triangle budget, and
ground-level comparison. Everything else is procedural.

## 3. Look and feel

In the user's words:

> "The look and feel should be like the stanford simulator with similar vibes calm, aesthetic, and video
> game type but with good quality and extremely photorealistic."

> "Honestly for the look and feel just I want it to look and feel just like the stanford simulator, this is
> the main bit where I want you to draw heavy inspiration from the simulator."

### Reading

**Techniques taken from Stanford Simulator** (what the skill says to take):
- Real 1:1 massing from OSM and elevation data, simplified into clean shapes.
- One designed sun with two-tone lighting. Shade keeps the surface's hue: red brick stays red, grass
  stays green.
- A painted sky dome and a keyframed time-of-day table.
- Fog that fades to the sky's horizon colour, so depth reads all round.
- A painted ground with clumped, wind-blown grass tufts.
- Layered tree crowns that cluster in groves.
- Gentle post-processing: a soft tone curve, a weak glow and a light vignette.
- A calm pace, with no clutter on screen.

**Penn State's own identity** (what the skill requires to be different):
- The palette comes from Penn State's real materials, not Stanford's sandstone and red tile.
- The sky and atmosphere are those of Nittany Valley, with Mount Nittany and the ridges on the
  horizon.
- The character design is our own.
- The UI uses its own font, colours and panel style.

**"Extremely photorealistic"** is read as fidelity, not photo textures:
- Accurate massing and rooflines.
- Colours measured from real photos.
- Modelled depth on the landmarks: porticos, columns, arcades, recesses and eaves.
- Correct sun direction for the campus latitude.
- Real aerial perspective.

Everything stays in the clean, stylised game look the user asked for. There are no photo textures
and no PBR. This is how the skill gets quality ("real first, then stylise").

**Mood:** calm, unhurried, a little nostalgic. A clear sky with a few fair-weather clouds. The default
hour is late afternoon, about 4–5 pm, with long, warm sun and cool blue-green shade. The full day and
night cycle is available.

### Palette (first pass; refine from photos in the look phase)

| Material | Base | Top / trim | Darker base course | Used for |
| --- | --- | --- | --- | --- |
| Limestone | `#cdbf9f` | `#e0d6bc` | `#a99c80` | Old Main, Pattee, many academic halls |
| Georgian red brick | `#9a4b37` | trim `#ece4d6` | `#7a3a2a` | residence halls, older academic buildings |
| Modern concrete / glass | `#b9b4aa` | glass `#4b5560` | `#96918a` | Westgate, Eisenhower, newer buildings |
| Slate roof | `#4c535b` | | | pitched roofs |
| Lawn | `#6e9c48` | light `#8db35a` | shade ×(0.42, 0.50, 0.60) | lawns, malls |
| Paving | `#c9c2b4` | brick walks `#9a6a52` | | paths, plazas |
| Foliage | `#4f7f3a` … `#76a046` | autumn accents `#d0702a`, `#d9a12e` | | trees |
| Penn State accent | Nittany navy `#001e44` | white `#ffffff` | | the character's hoodie, banners |

## 4. What the player does

- Walk and run around campus, fast enough to cross the whole campus.
- Press **B** to spawn a bike and ride it. The bike is faster and has its own camera distance.

## 5. Something only Penn State has

Skipped for now: no signature mechanic.

## 6. Devices

Desktop only, no phone support.

## 7. Hosting

Vercel, later. The build is a static deploy.
