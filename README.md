# Penn State Simulator

Browser-based recreation of Penn State University Park.

- **Phase 1:** temporary Three.js movement/camera/collision sandbox (`?env=sandbox`)
- **Phase 2:** offline OpenStreetMap geographic bake (`public/data/world.json`)
- **Phase 3:** procedural 3D Old Main campus from the baked dataset
- **Phase 4:** USGS 3DEP terrain elevation + vegetation refinement (`public/data/terrain.{json,bin}`)
- **Phase 5A:** procedural architectural styling + Old Main / secondary landmarks ([docs/VISUAL_STYLE.md](./docs/VISUAL_STYLE.md), [docs/phase5/](./docs/phase5/))

See [RESEARCH.md](./RESEARCH.md), [docs/LOCAL_DEV.md](./docs/LOCAL_DEV.md), and [docs/GEO_PIPELINE.md](./docs/GEO_PIPELINE.md).

## Quick start

```bash
npm install
npm run dev
```

Open the app, click **Play**, and explore near Old Main. Use `?env=sandbox` for the Phase 1 test yard, `?view=top` / press **T** for a temporary top-down debug camera, or `?style=basic` to compare Phase-4 plain extrusions against detailed architecture.

## Geographic pipeline

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r tools/requirements.txt
python -m tools.geo all --method map-api
# Terrain only (after first DEM clip is cached):
python -m tools.geo terrain-bake --offline
```

Open `data/derived/old-main-block.preview.html` for a north-up map of the bake.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite development server |
| `npm run typecheck` | Strict TypeScript check |
| `npm test` | Vitest unit tests |
| `npm run build` | Typecheck + production build |
| `npm run geo:all` | Fetch OSM + DEM (if needed) + bake + preview |
| `npm run geo:bake` | Bake OSM world from cache only |
| `npm run geo:terrain-fetch` | Clip USGS 3DEP 1 m DEM via COG range requests |
| `npm run geo:terrain-bake` | Bake `terrain.bin` / `terrain.json` from DEM cache |
| `npm run test:geo` | Python geo + terrain unit tests |
