# Local development

## Requirements

- Node.js 20 or newer
- npm 10 or newer
- Python 3.10+ (Phase 2 geographic pipeline only)

## Install (app)

```bash
cd penn-state-simulator
npm install
```

## Run the Phase 1 test environment

```bash
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173/`).

Click **Play**, then click the canvas once to capture the mouse.

### Controls

| Input | Action |
| --- | --- |
| W A S D | Move |
| Shift | Sprint |
| Space | Jump |
| Mouse | Look |
| Esc | Pause / release pointer |
| R | Reset to spawn |
| T | Toggle top-down debug camera |

Default load is the Old Main campus (Phases 3–5A). Use `?env=sandbox` for the Phase 1 yard, `?view=top` to start top-down, and `?style=basic` to compare Phase-4 plain extrusions against detailed architecture.

## Phase 2 geographic pipeline

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r tools/requirements.txt
python -m tools.geo all --method map-api
```

Details: [GEO_PIPELINE.md](./GEO_PIPELINE.md).

## Quality commands

```bash
npm run typecheck
npm test
npm run test:geo
npm run build
npm run preview
```

`npm run build` typechecks and writes a production bundle to `dist/`.
