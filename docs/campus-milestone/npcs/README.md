# NPC students (checkpoint Q)

Students now walk the campus. They reuse the player's MakeHuman (CC0) model, rig and walk/idle animations, so they look like the player's character.

All views are 1280×720 at the High preset, from the follow camera.

| Image | What it shows |
| --- | --- |
| `before_oldmain_mall.jpg` / `after_oldmain_mall.jpg` | The Old Main mall, the busiest area. The same camera without and with students |
| `before_hub_street.jpg` / `after_hub_street.jpg` | Pollock Road at the HUB, the same camera |
| `group_pass_1.jpg`, `group_pass_2.jpg` | A pair walking side by side passes the player on the mall |
| `ramp_approach.jpg`, `ramp_climb.jpg` | Students climb the Westgate ramp and cross the walk deck |
| `cata_waiting.jpg` | Students waiting under the Pattee CATA canopy, beside the boarding edge |
| `quiet_east.jpg` | A quiet area east of campus: only a few students |
| `variety_closeup.jpg` | Close-up of individual looks: clothing colours, prints and backpacks |

## Design

- **Code:**
  - `src/game/npc/walkGraph.ts` builds the walk network.
  - `crowdSim.ts` is the pure simulation and is unit-tested.
  - `NpcCrowd.ts` handles avatars and drawing.
  - `npcLooks.ts` sets looks and speeds.
  - `campusSpots.ts` lists the waiting spots.
- **Walk network:**
  - Built from the world's paths, with blocked segments removed.
  - Dead ends within 3 m are joined, and nearby walks within 4 m are linked when the link stays on the walk and is clear.
  - Only the main connected network is kept.
  - Each route is fitted to the paved surface (`World.onWalkway`, from the GIS walks): nodes on grass are snapped onto the walk, and every edge records how much room it has on each side.
- **Routes:**
  - Destinations are varied, and most routes cross past the player.
  - Each student has their own walking speed and departure time.
  - Students keep right, and pairs walk side by side where the walk is wide enough, otherwise one behind the other.
  - Ramps and decks are followed at their own height, so the Westgate deck is crossed on its surface, not walked off.
- **Waiting:**
  - Spots near Old Main, the HUB and Pattee–Paterno entrances, and at both CATA shelters.
  - Each spot has fixed slots set to one side of doors, walks and the boarding edge, and one student takes each slot.
  - Westgate has no waiting spot: its only open ground is the ramp's line.
- **Crowd size:**
  - Based on the player's surroundings: busier on major paths, quieter elsewhere.
  - Capped per preset: Low 14, Medium 26, High 36.
  - Spawning and despawning happen only out of view (away from the camera frustum, or beyond 1.6× the despawn range).
- **Steering:**
  - Students look ahead and avoid each other.
  - In a queue they stop rather than shuffle below 0.6 m/s.
  - Steps that would leave the walk sideways are removed unless the walk is crowded.
  - Stuck students (less than 0.6 m of progress in 2.5 s) re-plan or turn back.
- **Feet:** walk playback speed is the actual distance moved divided by body scale. It stays inside the rig's clamp (0.6–1.7× stance speed), so feet stay planted. Slower students idle instead of sliding.
- **Cost:**
  - The avatar pool is built on the title screen.
  - Animation updates every 1, 2 or 3 frames by distance.
  - Shadows are drawn only within 35 m; face details within 20 m, clothing trim within 45 m.
- **Controls:**
  - `?npcs=0` turns the crowd off.
  - `__pennStateDebug.npcs.{stats(), setEnabled(on)}` reports on the crowd and switches it at runtime.

## Checks

- **Feet:** walk playback stayed at about 1.3× stance speed, inside the clamp. No sliding was seen in close-ups.
- **On the walk:** 0–2.8% of samples were off the paved surface, all brief steps aside while passing in a crowd.
- **Westgate deck:** students crossed at exactly the deck height, peaking 4.2 m above the ground below, with no falls.
- **Stuck:** about 5 stuck events per 30 s across the crowd, at most 2 per student, and all recovered.
- **Spawning:** spawns and despawns were tracked against the camera frustum. None happened in view, and none are allowed by the unit tests.
- **Tests:** 18 crowd tests in `tests/npcCrowd.test.ts` cover graph joining, routes over the deck, spawn and despawn out of view, no bunching or stuck students, head-on passing, waiting slots and pairs. The full suite passes (289 tests), and `npm run build` succeeds.

## Frame times (High preset, 1280×720)

| Place | Students alive / visible | Mean frame, NPCs off | Mean frame, NPCs on | Notes |
| --- | --- | --- | --- | --- |
| Old Main mall (busy) | 33 / 15 | 10.6 ms | 12.3 ms | p95 about 16 ms both ways. Adds about 270 draw calls and 0.7 M triangles. Crowd CPU 1.2–1.5 ms |
| HUB street | — / 5 | 10.1 ms | 10.1 ms | |
| Quiet east | 5 / 4 | 13.9 ms | 13.5 ms | Within noise |

## Limitations

- **Men only.** Women need the MakeHuman CC0 female body. That means downloading the MakeHuman system assets (about 281 MB) and MPFB (about 46 MB) again, which hasn't been approved. The crowd already takes a `bodies` list, so adding `'f'` is the only change needed once the body is built.
- **Same face and hair.** Every student has the same face and hair; only clothing colours, prints, backpacks, build and height vary.
- **Brief steps onto the lawn.** When several students pass each other on a narrow walk, one may step onto the lawn for a moment.
