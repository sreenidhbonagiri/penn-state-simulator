# Phones and faster loading (checkpoint X)

The simulator can now be played by touch on phones and tablets, and it loads faster on every device. Graphics presets, NPC density, shadows, lighting and render resolution are unchanged. The world geometry is byte-identical before and after (hash `88343cc673b2a92d` over every mesh's buffers).

## What a touch player gets

Touch mode turns on when the device has a coarse pointer or the first touch arrives. `?touch=1` forces it on and `?touch=0` forces it off.

| Control | Behaviour |
| --- | --- |
| Left 45% of the screen | An analog stick centred where the thumb lands. It has a 12% dead zone, follows the thumb past its rim, and a half push walks at half speed. |
| Right 55% of the screen | Drag to look. Speed follows the Look sensitivity setting. |
| Jump, Run, Bike, View | Bottom-right, within thumb reach. They respond on touch-down, so they work while the other thumb is steering. Run is a toggle, and Bike lights while riding. |
| Map, Pause | Top-right, under the safe area. |
| Map | One finger pans and two fingers pinch-zoom about the midpoint. Map gestures never move the player or turn the camera, and the controls hide while the map is open. |

Held input is dropped when a touch is cancelled, the window blurs, the phone rotates, or the page is hidden. Run stays on. Going to the background also pauses the game. Safari's bars sliding in and out do not count as a rotation.

Audio starts on Play. It resumes from iOS's `interrupted` state and retries on the next tap if the browser refused.

Every layout (title, Customize, Settings, HUD, minimap, clock, area banner and map) has portrait and short-landscape versions. Each keeps clear of notches and the home indicator, using `viewport-fit=cover` with `env(safe-area-inset-*)`.

Desktop keyboard, mouse and pointer lock are unchanged.

## Walkthrough (hosted preview, emulated 390×844 phone)

| | |
| --- | --- |
| ![title](1_title.jpg) | ![play](2_play.jpg) |
| 1. Title, Play within thumb reach | 2. After Play, with the one-time hint |
| ![walk](3_walk_and_look.jpg) | ![bike](4_bike.jpg) |
| 3. Left thumb pushing the stick while the right thumb drags: 3.7 m walked and 0.48 rad turned in 2.5 s | 4. Bike tapped (lit) and ridden 9.7 m in 3 s with the stick |
| ![map](5_map.jpg) | ![customize](6_customize.jpg) |
| 5. Full-screen map after a pinch zoom; the player moved 0 m and the camera turned 0 rad | 6. Customize in portrait: the student is framed above the panel |

The sequence continued: Close map → controls back → Pause → Resume → playing.

## Load

### What changed

- **World build: about 24% less CPU, same output.**
  - Point-in-polygon rejects points outside a ring's cached bounding box first, and long rings (48+ vertices) only test edges in the point's Z band.
  - Terrain normals no longer allocate.
  - Polygon fans sample each corner's normal once.
  - The grid split uses numeric keys.
- **Parallel data.** The six world data files are requested together; before, each waited for the one before it.
- **`terrain.bin`** stores gradient-predictor residuals of the same Int16 centimetre grid. The encoding is lossless: the round trip is exact and covered by tests in TypeScript and Python. Over the wire it drops from 2.65 MB to 1.23 MB.
- **Caching.** Hashed `/assets/*` are cached for a year as `immutable`; before, they were `max-age=0`.

### Downloads (brotli, bytes on the wire, first visit)

| | production `main` | preview |
| --- | ---: | ---: |
| JS + CSS + HTML | 368,718 | 374,873 |
| World data (`/data`) | 5,049,470 | 3,635,519 |
| Student models and animations | 3,381,468 | 3,381,468 |
| **Total** | **8.80 MB** | **7.39 MB (−16%)** |

### Cold load, hosted (desktop Chrome in the Claude app's browser pane, empty cache, one run each)

| Milestone (ms after navigation) | production | preview | preview, emulated phone |
| --- | ---: | ---: | ---: |
| Last world data file received | 1,561 | 661 | — |
| Data ready | — | 700 | 413 |
| World built | — | 4,771 | 4,488 |
| **Title shown (Play is tappable)** | **10,414** | **5,369** | **5,040** |
| Student and crowd ready | — | 5,737 | 5,318 |

Production `main` has no milestone marks, so its title time is when the boot screen finished. Its world build reported 5.7 s.

### Cold load, local build (same machine, `main` built with the same marks added)

| ms | `main` | branch |
| --- | ---: | ---: |
| World built | 6,216 | 4,924 |
| Title shown | 6,823 | 5,777 |
| Play → first controllable frame | 916 | 809 |

## Frame times

Settings for these runs:
- 2048×1536 canvas (pixel ratio 2), High preset, 1:00 PM, local production builds.
- Each frame was timed through a GPU sync (`readPixels`), because the browser pane was in the background and its frame rate was throttled.
- Each viewpoint: 3 s settle, then 6 s measured. The walk is 20 s of sprinting from Westgate toward the HUB along Pollock Road.

| ms per frame | `main` median / p95 / p99 / max (frames > 33 ms) | branch median / p95 / p99 / max (frames > 33 ms) |
| --- | --- | --- |
| Old Main | 16.2 / 42.9 / 128.8 / 152.7 (24) | 16.1 / 21.5 / 25.5 / 28.9 (0) |
| Pollock Rd by Westgate–HUB | 23.3 / 29.3 / 33.9 / 38.4 (5) | 21.2 / 27.0 / 31.7 / 33.6 (2) |
| Sidewalk walk, 20 s | 18.5 / 27.9 / 38.1 / 112.9 (31) | 18.0 / 23.6 / 27.9 / 83.2 (3) |

Both builds draw the same scene: 1,038 draw calls and 63 students on the busy sidewalk.

Medians are within noise, as expected, since the render path is unchanged. The fewer slow frames on the branch come from cheaper point-in-polygon and terrain sampling during play (NPC placement, collision), but this is one run per build, so treat the tails as indicative.

Walking into new areas brought no new stalls; the slowest frame during the walk fell from 113 ms to 83 ms.

In a steady frame the crowd costs under 1 ms and rendering about 16 ms of the 17 ms tick.

## What was emulated

**No real phone was available.** Every phone check ran in Chromium's mobile emulation (Android Chrome UA, touch points, 375×812 and 390×844 portrait, plus landscape) with synthetic touch pointer events. This covered both thumbs at once, cancel, rotation, background, map pinch, bike, pause and resume, and audio resume.

iOS Safari behaviour (bars sliding, `interrupted` audio, safe areas on a real notch) is handled in code but **not verified on a device**. The desktop pass (keyboard walk and sprint, mouse look, B, M, Esc, no touch UI, the "Mouse sensitivity" label) was run in desktop Chromium.

## Reference

The brief named the Stanford Simulator as the model for how touch controls should feel. I could not find it on the web, so the controls follow the common mobile 3D convention: floating left stick, right-side drag look, and action buttons under the right thumb.
