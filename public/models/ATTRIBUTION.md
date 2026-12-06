# Student avatar assets

| File | Source | Author | License |
| --- | --- | --- | --- |
| `student-mh.glb` (default student: body, tee and jeans, sneakers, hair, brows, lashes, eyes, game rig) | MakeHuman hm08 base mesh, macro targets and `game_engine` rig/weights (MPFB 2.0.18 extension data); MakeHuman system assets pack: `young_caucasian_male` skin, `male_casualsuit04`, `shoes05`, `short02`, `eyebrow001`, `eyelashes01`, `low-poly` eyes with `brown` material | MakeHuman Community (Data Collection AB, Joel Palmius, Jonas Hauquier) | CC0 1.0 |
| `student.glb` (body, eyes, brows; `?avatar=classic`) | Universal Base Characters [Standard], `Superhero_Male_FullBody` | Quaternius | CC0 1.0 |
| `student-hair.glb` (`?avatar=classic`) | Universal Base Characters [Standard], `Hair_SimpleParted` (rigged to head bone) | Quaternius | CC0 1.0 |
| `student-anims.glb`, `student-anims.json` | Universal Animation Library [Standard], `UAL1_Standard` (7 locomotion clips kept) | Quaternius | CC0 1.0 |

MakeHuman: the MPFB extension (`add-on-mpfb-v2.0.18.zip`, extensions.blender.org,
SHA-256 c075b3e9…2a2dad) and `makehuman_system_assets_cc0.zip`
(files.makehumancommunity.org) were downloaded on 2026-12-06. Every asset used is
marked CC0 in its file header or the pack's manifest ("explicitly released as CC0
in september 2020"). Only data files were read; no MakeHuman or Blender code was
run. `student-mh.glb` is built by `tools/avatar/build_makehuman.py`, which fits
the clothes to the body, aligns the rig to the clip rig, covers the MakeHuman
logo on the tee with plain fabric, and turns the tee, jeans, hair and brows
greyscale so the Customize colours can tint them.

Quaternius packs were downloaded from quaternius.itch.io; each ships
`License_Standard.txt` stating CC0 1.0 Universal. No attribution is required;
this note is kept for provenance. Those files were repacked by
`tools/avatar/pack_avatar.py`.
