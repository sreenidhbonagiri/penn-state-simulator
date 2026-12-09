# Link preview image (`public/og-image.jpg`)

This is the 1200×630 image that link previews show (Open Graph and Twitter/X cards). It is a real in-game render of Old Main and the mall at golden hour in autumn. On top, a left-side navy wash carries the title-screen typography and the PSU favicon tile.

## Regenerate

1. Run `npm run dev` and open the page with a 1200×630 viewport (the canvas renders at 2400×1260 on a retina screen).
2. Wait for the campus to load. In the console, set High quality, enter play and turn off the students:
   ```js
   const D = __pennStateDebug, G = __pennStateGame;
   D.setGraphicsQuality('high'); G.startPlaying(); D.npcs.setEnabled(false);
   ```
3. Pick the time and camera:
   ```js
   D.setLiveTime(); D.setClockOverride('2026-10-10T17:50:00-04:00'); // sun about 8° up
   const g = D.sampleGround(0, 4);
   D.setCameraView({ x: 55, y: g + 36, z: 120, lookX: -30, lookY: g + 28, lookZ: 14 });
   ```
4. Hide `#ui-root` and `#vignette`. Then grab the canvas and draw the overlay on a 2400×1260 2D canvas (scale 2):
   - a navy wash, `rgba(8,18,38,0.86)` at the left edge fading to 0 by 62% of the width, plus a light wash along the bottom;
   - the title-screen font stack (`"Avenir Next", "Avenir", …`), in colour `#f4f6fa`;
   - the eyebrow "UNIVERSITY PARK, PENNSYLVANIA" at 19 px, weight 600, letter-spaced 4.5 px, at (72, 190);
   - the title "Penn State" / "Simulator" at 88 px, weight 600, at (68, 290) and (68, 384);
   - the tagline "Walk or ride across campus in real time." at 27 px, weight 500, at (72, 446);
   - `/favicon.svg` at 44 px at (72, 520), followed by "Free · plays in your browser · unofficial fan project" at 18 px.
5. Save the result as PNG, downscale it to 1200×630, and save it as JPEG quality 86 at `public/og-image.jpg`.

## Absolute URLs

Most link-preview crawlers need absolute URLs, so `index.html` writes the share tags as `__SITE_URL__/…`, and `vite.config.ts` fills that in at build time:

- **On Vercel:** nothing to set up. Vercel provides `VERCEL_PROJECT_PRODUCTION_URL` (here `penn-state-simulator.vercel.app`) on every build, and the tags become `https://penn-state-simulator.vercel.app/og-image.jpg`. Preview deployments point at the production image too.
- **Custom domain or another host:** set `SITE_URL=https://your-domain` in the build environment. It takes priority over Vercel's variable.
- **Local builds:** with neither set, the URLs stay relative (`/og-image.jpg`).
