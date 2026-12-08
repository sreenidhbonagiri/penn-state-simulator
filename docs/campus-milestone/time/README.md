# Real State College time of day

## One clock
`src/world/campusTime.ts` `CampusTime` is the single time source. The HUD clock (`CampusClock`) and the lighting (`Game.applyCampusTime`) both read `now()`.

- **Live mode (default):** the real instant, read in `America/New_York`. `campusLocalTime` reads the zone through `Intl`, so EST and EDT switch automatically.
- **Preview mode (N):** holds a local hour on today's campus date.
  - N cycles 9:00 → 13:00 → 16:30 → 17:48 → 18:36 → 19:18 → 22:00, then back to live time. L returns to live time at once. Settings has a "Live · State College time" option.
  - The clock gets an amber edge and reads "Preview · N next · L live time", so a preview never passes for the real time.
  - `?time=19:30` still starts the game in preview mode.

## Lighting from the real sun
- **Sun direction and shadows:** computed by the NOAA solar formula for State College on the real date and UTC offset.
- **Sky, light colour, fog, exposure and lamp/window glow:** taken from the existing hand-tuned October palette. The palette hour used is the October hour with the same sun height on the same side of noon (`paletteHourFor`). So 5:30 PM in December is dusk, and 8:00 PM in July is still golden light.
- **Phases:** day (sun ≥ 6°), golden (≥ −0.83°, sunset), twilight (≥ −10°), night.

## Updates
- **Forced update (load, resume from pause, tab visible again, preview change):** applied at once. The sky rebuild takes about 60 ms, once.
- **While playing:**
  - The sun, light colour, fog and lamp glow are re-applied every 4 s, which costs about 0 ms.
  - Once the sun has moved 0.4° (about 2 min) and at least 30 s have passed, the sky is rebuilt 12 rows per frame (1.3 ms per frame, about 0.7 s in total), then swapped in (1.8 ms).
- **Speed-ups:**
  - Cloud cover is cached, because it depends only on direction.
  - One PMREM generator is kept per renderer. Before this, every sky change recompiled its shaders, which cost about 65 ms.

## Checks
- `tests/campusTime.test.ts` (16 tests) checks that the HUD text and the lighting agree at fixed instants:
  - October morning, June midday, October dusk and October night.
  - Winter 5:30 PM and 8:25 PM (night).
  - Summer 8:00 PM and 8:25 PM (sun still up or golden).
  - Approximate sunset times.
  - Fall-back 1:30 AM twice (EDT then EST), the sun's continuity across the change, and spring-forward 1:59 EST → 3:00 EDT.
- Screenshots from the same spot by Old Main:
  - `oldmain_live_night_2033EST.jpg`: live, 8:33 PM EST on 7 Dec, sun −42.6°.
  - `oldmain_day_1200EST.jpg`: the clock pinned to noon EST the same day, sun 26.7°.
