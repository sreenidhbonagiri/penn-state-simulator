# Favicon and campus ambience (checkpoint U)

## Favicon

The icon is navy block letters "PSU" with a Pugh Blue rule, on Nittany Navy (#041E42). It is drawn on a 16-pixel grid so it stays sharp at browser-tab size: one pixel per stroke at 16 px, two on a retina tab.

- **Artwork:** original pixel art from `tools/favicon/make_favicon.py`. No fonts or logos were used. It is not an official Penn State mark.
- **Files in `public/`:**
  - `favicon.svg`, preferred by modern browsers;
  - `favicon.ico`, at 16, 32 and 48 px, which also serves the `/favicon.ico` requests that browsers make on their own;
  - `apple-touch-icon.png` (180 px);
  - `icon-512.png`.
- **Wiring:** `index.html` links the SVG, the ICO and the touch icon, and sets `theme-color`.
- **Regenerate with** `python3 -I tools/favicon/make_favicon.py public` (needs Pillow).

`favicon_sizes.png` shows the icon at 512 px, at 16/32/48 px (also enlarged 4×), and as the touch icon.

**Checked on the production build** (`npm run build`, then `vite preview`): `/favicon.ico`, `/favicon.svg` and `/apple-touch-icon.png` all return 200 with the right content types and decode as images. The previous `/favicon.ico` 404 is gone. One gap: the built-in browser used for testing doesn't show its tab strip, so the icon wasn't seen in a tab here.

## Campus ambience

A soft breeze with leaf rustle under occasional birdsong. All of it is generated in the browser while you play: original sound with no recordings or downloads. Because nothing is a fixed loop, the same chirp never comes round every few seconds.

**The breeze**
- Looping pink noise (11 s, with the loop seam crossfaded) through a low-pass filter. The filter and level drift to a new breeze strength every 2.5–8 s.
- A quiet high band for leaf rustle swells with the gusts.
- The breeze is a little calmer at night.

**The birds**
- Five or so birds are within earshot at once. Each has a place in the stereo field, a distance (farther birds are quieter and duller), its own pitch and its own tempo.
- Every so often one leaves and a new one arrives, so the cast keeps changing.
- There are five kinds of song: two- or three-note falling whistles, caroling warbles, fast trills, sharp chips, and repeated down-slurs. Every song is newly varied.
- Songs are spaced with quick replies, ordinary gaps and quiet spells of 7–16 s or more. The same bird never sings three times running, and no two songs overlap.
- A short generated open-air reflection gives the birds some space.

**Following the light.** Bird activity comes from the game's sun elevation: full by day, tapering through golden hour and dusk (fewer, sparser songs), and silent once it is dark. Birds come back when the sun rises. The live campus clock and the time-preview settings both drive it.

**Controls**
- **Start:** audio begins on the first click on **Play**, since browsers allow sound only after a click.
- **Settings:** **Settings → Sound** has an **Ambience volume** slider (default 50%) and **Mute ambience**. Both are saved with the other settings and remembered across reloads.
- **When it plays:** ambience is heard while you play, and in Settings opened during play so you can hear volume changes. It fades out and the audio is suspended when you pause, go back to the title or customise, or when the tab is hidden.
- **No stacking:** there is one audio context and one graph for the whole session, so pausing, resuming and replaying can never stack a second track.

## Listening samples

These were rendered offline from the same code, at full volume, with 30 s of each:

| File | Sun | What you hear | Peak / RMS |
| --- | --- | --- | --- |
| `sample_day.m4a` | 35° (day) | Breeze, birds every few seconds with lulls | −15 / −33 dBFS |
| `sample_dusk.m4a` | −4° (dusk) | Breeze, a few scattered songs | −18 / −36 dBFS |
| `sample_night.m4a` | −20° (night) | Breeze only | −23 / −39 dBFS |

Golden hour (3°) measured −16 / −33 dBFS. Bird activity, counted as 50 ms windows with song: 163 by day, 129 at golden hour, 46 at dusk and 0 at night, out of 799. `spectrogram_day.png` and `spectrogram_dusk.png` show the 40 s renders: warbles, whistles with overtones, slurs and chips above the breeze, which sits below 1 kHz.

## Verification on the built preview

These checks ran in the built preview, using the game's debug stats:

- **Before Play:** no audio context exists.
- **After Play:** one context is running, with one breeze source. At night (live clock, sun −18°) bird activity is 0; on switching to 11:00 it is 1.
- **Pause, resume, title, Play again:** the output level drops to 0 and the context is suspended, then it runs again at the same level. Throughout there was still one context and one breeze source.
- **Volume and mute:** setting the slider to 30% and ticking Mute took the level to 0. Both were saved; after a reload the form showed 30% and muted, with no audio until Play. Playing while muted stayed silent, and unmuting raised the level to 0.117 (0.3^1.6 × 0.8) without rebuilding.

**Limitation:** the built-in browser used for testing has no audio output, so its audio clock doesn't advance. The live run therefore checked state and levels, not sound. The sound itself was checked with the offline renders above, which use the same graph, and with unit tests (`tests/ambience.test.ts`). Those tests cover the activity curve, variety, spacing, the night and morning cycle, saved settings, and the lifecycle with a stand-in audio context.
