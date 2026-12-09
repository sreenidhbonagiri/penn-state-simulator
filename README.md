# Penn State Simulator

Browser-based recreation of Penn State University Park.

- **Phase 1:** temporary Three.js movement/camera/collision sandbox (`?env=sandbox`)
- **Phase 2:** offline OpenStreetMap geographic bake (`public/data/world.json`)
- **Phase 3:** procedural 3D Old Main campus from the baked dataset
- **Phase 4:** USGS 3DEP terrain elevation + vegetation refinement (`public/data/terrain.{json,bin}`)
- **Phase 5A:** procedural architectural styling + Old Main / secondary landmarks ([docs/VISUAL_STYLE.md](./docs/VISUAL_STYLE.md), [docs/phase5/](./docs/phase5/))
- **Campus milestone:** Millennium Science Complex, Westgate interior, ECoRE and a campus façade pass, with before/after captures ([docs/campus-milestone/](./docs/campus-milestone/README.md))
- **Campus spatial realism (checkpoints A–B):** Penn State OPP planimetric ground (roads, lots, walks by material, curbs, courts, tracks, markings, beds), with a scale audit and performance numbers ([docs/campus-milestone/SPATIAL.md](./docs/campus-milestone/SPATIAL.md))

See [RESEARCH.md](./RESEARCH.md), [docs/LOCAL_DEV.md](./docs/LOCAL_DEV.md), and [docs/GEO_PIPELINE.md](./docs/GEO_PIPELINE.md).

## Quick start

```bash
npm install
npm run dev
```

Open the app, click **Play**, and explore near Old Main. A clean clone already ships the committed `hub-creamery-pilot` dataset under `public/data/` — no geo fetch or rebake is required to run. Use `?env=sandbox` for the Phase 1 test yard, `?view=top` / press **T** for a temporary top-down debug camera, or `?style=basic` to compare Phase-4 plain extrusions against detailed architecture.

## Sound and icon credits

- **Campus ambience** (birdsong and breeze): original, synthesised in the browser with Web Audio at run time by `src/audio/` — no recordings, samples or third-party audio. Volume and mute are under **Settings → Sound** and are remembered. Details and listening samples: [docs/campus-milestone/ambience/](./docs/campus-milestone/ambience/README.md).
- **Favicon** (navy "PSU" block letters): original pixel artwork drawn by `tools/favicon/make_favicon.py` (no fonts or logos). Not an official Penn State mark; this is an unofficial fan project.
- **Link preview image** (`public/og-image.jpg`): an in-game render of Old Main at golden hour with the title, made from the simulator itself ([tools/og/README.md](./tools/og/README.md)). On Vercel the share URLs use the production domain automatically; elsewhere build with `SITE_URL=https://…`.

## Geographic pipeline

The committed app dataset in `public/data/` is **`hub-creamery-pilot`** (Old Main → HUB → Berkey Creamery). The pipeline’s `defaultRegionId` remains **`old-main-block`** for comparison: a bake without `--region` targets that smaller box and **overwrites** `public/data/`.

Default rebuild (comparison / Old Main only — overwrites the active Creamery dataset):

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r tools/requirements.txt
python -m tools.geo all --method map-api
# Terrain only (after first DEM clip is cached):
python -m tools.geo terrain-bake --offline
```

To rebuild the committed Creamery world and terrain from pilot inputs (offline, with vertical continuity), see [docs/GEO_PIPELINE.md](./docs/GEO_PIPELINE.md#hub-creamery-pilot-rebuild). Newly fetched OSM/DEM inputs may produce different bytes from the original bake.

Open `data/derived/<region>.preview.html` for a north-up map of the bake.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite development server |
| `npm run typecheck` | Strict TypeScript check |
| `npm test` | Vitest unit tests |
| `npm run build` | Typecheck + production build |
| `npm run geo:all` | Fetch OSM + DEM (if needed) + bake + preview (**default region: `old-main-block`**) |
| `npm run geo:bake` | Bake OSM world from cache only |
| `npm run geo:terrain-fetch` | Clip USGS 3DEP 1 m DEM via COG range requests |
| `npm run geo:terrain-bake` | Bake `terrain.bin` / `terrain.json` from DEM cache |
| `npm run test:geo` | Python geo + terrain unit tests |
