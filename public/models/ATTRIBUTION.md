# Student avatar assets

| File | Source | Author | License |
| --- | --- | --- | --- |
| `student.glb` (body, eyes, brows) | Universal Base Characters [Standard], `Superhero_Male_FullBody` | Quaternius | CC0 1.0 |
| `student-hair.glb` | Universal Base Characters [Standard], `Hair_SimpleParted` (rigged to head bone) | Quaternius | CC0 1.0 |
| `student-anims.glb`, `student-anims.json` | Universal Animation Library [Standard], `UAL1_Standard` (7 locomotion clips kept) | Quaternius | CC0 1.0 |

Both packs were downloaded from quaternius.itch.io; each ships `License_Standard.txt`
stating CC0 1.0 Universal (public domain dedication). No attribution is required;
this note is kept for provenance.

The files were repacked by `tools/avatar/pack_avatar.py` (textures resized and
embedded, unused clips removed, native clip speeds measured from the root-motion
export). Clothing, hair tint and the softened build are applied at runtime in
`src/game/character/SkinnedStudent.ts`.
