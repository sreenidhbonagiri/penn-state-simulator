# Ordinary building polish (Old Main → HUB)

Budget: $0. Shared façade styles only. No landmark edits, no rebake.

## Buildings (photo-matched)

| Building | OSM | Style | Role |
|---|---|---|---|
| McAllister Building | `w37094461` | `historic_brick` | Route example |
| Osmond Laboratory | `w431740625` | `historic_brick` | Route example |
| Sparks Building | `w431940755` | `historic_brick` | Off-route same-style check |
| Davey Laboratory | `w431740622` | `modern_brick` | Photo ref only (not this style pass) |

Local Commons refs (gitignored `*-ref*`): `ordinary-ref-mcallister.jpg`, `ordinary-ref-osmond.jpg`, `ordinary-ref-davey.jpg`.

## Recurring walk-distance diffs (photo vs before in-game)

1. **Masonry color** — photos: warm buff/tan brick; in-game historic_brick: dark red-brown blocks that flatten at 20–40 m.
2. **Window spacing / proportion** — photos: taller ~2:1 panes with wide brick piers; in-game: shorter, denser grid.
3. **Base / roof edge** — photos: readable water-table band and cornice/parapet; in-game: wall meets grass with almost no base, thin top strip.

## Shared change (smallest)

`STYLE_CATALOG.historic_brick` + matching `MaterialPalette` wall base:

- wallColor `0xa47255` → `0xb8956e` (warm buff)
- windowHeight `1.5` → `1.75`, gapX `1.25` → `1.55`, sillHeight `1.0` → `1.35`
- corniceHeight `0.3` → `0.48`

**Required enabler:** `meshToMergePiecesFromGeometry` now splits non-indexed `ExtrudeGeometry` groups. Before this, Extrude sides all used `mat[0]` (roof), so wallColor never reached ordinary façades. Same-style walls still batch per chunk.

## Draw-call trace (+122 McAllister vs `8363d38`)

Cap/side split is **not** per-building. Merge still buckets `chunkKey|material.uuid` (e.g. historic_brick walls: 172 pieces → 37 meshes).

Extra draws = one wall mesh per **(chunk × distinct wall style)** that previously shared the roof material and vanished into roof batches. Wall `0xb8956e` / roof `0x5a5652` / trim `0xf0e4d0` cannot share a draw with `MeshStandardMaterial` (no new shader this pass).

## Cap-shadow A/B (same corrected wall/roof split)

Matched High McAllister + wide, 3 warm GPU-synced runs each:

| | McAllister med ms / calls | Wide med ms / calls |
|---|---|---|
| Caps off | 5.2 / 476 | 5.4 / 482 |
| Caps on | 5.4 / 490 | 5.1 / 496 |

No repeatable frame-time win (noise; wide faster with caps on). Ground path pair `ab-cap-shadow-off.png` / `ab-cap-shadow-on.png` is **0 pixel diff**. Elevated `ab-cap-shadow-on-elevated.png` shows roof/cap shadows across façades and path — **restore cap casting**.

Preserves: material batching (same styleId:color key), window culling, footprints, collision, baked data, four custom landmarks (Old Main / HUB / Creamery / Beaver Stadium).

## Captures

- before/after: `mcallister`, `osmond`, `wide`, `sparks` (off-route same style)
- A/B: `ab-cap-shadow-off.png`, `ab-cap-shadow-on.png`, `ab-cap-shadow-on-elevated.png`
- refs: `ordinary-ref-*.jpg` (local, gitignored)
- bench: `bench.json` (High, readPixels)
