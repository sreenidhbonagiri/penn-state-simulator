# Pollock Road sidewalks: the busiest walk (checkpoint S)

The brick sidewalks on both sides of Pollock Road are now the busiest pedestrian route in the simulator. The route runs from Westgate's north-east corner past Davey Lab, McAllister, Old Main's north side and the HUB, then on to the road's east end. Students walk it in both directions. Some cover the whole length, and others join or leave at the side paths that meet it.

All views are 1280×720 at the High preset, 11:00, with the follow camera at the same position and yaw before and after.

| File | What it shows |
| --- | --- |
| `before_corridor_westgate.jpg` / `after_corridor_westgate.jpg` | Pollock Road near Westgate (about 60 m along the route) |
| `before_corridor_between.jpg` / `after_corridor_between.jpg` | Between Westgate and the HUB, by McAllister (330 m) |
| `before_corridor_beyond_hub.jpg` / `after_corridor_beyond_hub.jpg` | Past the HUB, towards the east end (800 m) |
| `clip_westgate.mp4`, `clip_westgate_to_hub.mp4`, `clip_beyond_hub.mp4` | About 14 s each: the player walks for 7 s, then stands still for 7 s. Students pass in both directions |

The clips were recorded before the last change, which also raised the number of general students near the road (see Design). So the clips show slightly fewer students than the final build.

## The route

`POLLOCK_CORRIDOR` in `src/game/npc/campusSpots.ts` traces the road's centreline through 15 points taken from the OSM "Pollock Road" ways, chained through its one-way pairs. The route is 1143 m long. The sidewalks are the walk nodes 3.6–11 m to either side of that line, excluding deck nodes. In the game this gives:

- 333 sidewalk nodes, 90 of them junctions where a side path leaves the sidewalk.

`src/game/npc/corridor.ts` projects a point onto the line. It returns the distance along the route, the signed offset to the side, and whether the point lies beyond either end.

## Design

- **A separate corridor budget.** Corridor walkers are counted apart from the general crowd. A new limit sets how many there are around the player (High 56, Medium 36, Low 18). That number is spread over a 300 m window and scaled by how much of the window lies on the route. So the density per metre stays the same right up to the road's ends, and it fades out between 25 and 100 m to the side.
- **Spawning out of sight.** New walkers start on the sidewalk 24–300 m ahead of or behind the player, outside the camera's view (which is drawn out to 240 m) and at least 3 m from anyone else. They are added to whichever half of the window is emptier. Most head towards the player, so a student standing still sees a steady stream from both sides. Departures are staggered at 0.25–0.75 s, a few at a time.
- **The mix of walkers:**
  - About 64% walk through, covering up to the whole window.
  - 18% join from a side path at a junction.
  - 18% leave at a junction 30–250 m on.
  - 12% walk in pairs at the slower one's pace.
  - About half are women, as in the rest of the crowd.
- **Staying on the sidewalk.** A route is accepted only if it stays within 15 m of the line, apart from its first and last 40 m.
- **Removing walkers.** A walker is removed only once it is more than 320 m along the route and out of view, or 390 m in any case. A walker who reaches a side exit while out of view leaves quietly.
- **The busiest walk.** The campus busyness map is now at its maximum on Pollock's sidewalks and falls off over 45 m to either side. So the general crowd is also at its densest there, and students choosing destinations favour the road.
- **Giving way at crossings.** Two students whose paths cross at a junction no longer walk through each other. The one with the other coming from its right slows, then waits. A new test covers this; before the fix, the two came 0.27 m apart.

## Results (High preset, 1280×720)

**The busiest route.** This measure is students on the walks within 30 m of the player, averaged over 8–12 s:

| Spot | Students |
| --- | --- |
| Old Main mall (the busiest spot before) | 13.9 |
| Pollock 60 m (Westgate) | 5.7 (measured 6 s after a teleport, while the crowd was still filling in) |
| Pollock 200 m | 24.9 |
| Pollock 330 m (McAllister) | 19.8 |
| Pollock 560 m (HUB) | 19.8 |
| Pollock 800 m (past the HUB) | 26.9 |

The Westgate stop counted 39–44 corridor students within 70 m once settled. That is the highest of any stop.

**Standing still for a minute** at 330 m (68 s, sampled every 30 frames):

- 26–36 students within 70 m along the route, throughout the minute;
- 108 different students seen; none appeared in view;
- 100 pairs of students passed each other going opposite ways; 9 passed the player;
- 1% of samples were off a walk (mostly at a tree beside the sidewalk past the HUB, where a student steps onto the lawn edge); stalled 0.1%; 2 students were unstuck by re-planning.

**Traffic past the HUB.** At the 600–620 m line, east of the HUB, an earlier 38 s watch counted 12 students crossing (7 east, 5 west).

**Counts and frame times.** These were measured back to back at the same settings and position.

Earlier pass (corridor walkers only, before the busyness change), with the machine under heavy load:

| Spot | Corridor students within 70 m | Visible students | Frame mean |
| --- | --- | --- | --- |
| Westgate | 3.0 → 16.9 | 2.8 → 24.2 | 21.2 → 34.9 ms |
| Between | 5.9 → 24.6 | 3.8 → 33.5 | 34.3 → 41.3 ms |
| Beyond the HUB | 2.0 → 16.8 | 2.8 → 23 | 18.4 → 41.2 ms |

Final build at 330 m, with corridor walkers off and then on (load average 16):

| | Alive | Corridor students within 70 m | Visible | Frame mean / p95 |
| --- | --- | --- | --- | --- |
| Corridor 0 | 36 | 22.5 | 15.8 | 29.4 / 41.6 ms |
| Corridor 56 | 92 | 30.9 | 44.4 | 41.9 / 50.6 ms |

Under light load, an earlier sweep at 330 m gave 14.2 ms with no corridor walkers and 17.4 ms at 55. The same spot measured 18.9 ms mean (p95 25.3) with the final build, before the load rose.

## Limitations

- **Frame cost on High.** Each student is 16 meshes. With about 90 alive, frames cost roughly 3 ms more under light load and more under heavy load. Medium (36) and Low (18) cut the corridor budget.
- **Noisy timings.** Frame times on this machine were noisy: the load average was 8–16 from other apps throughout.
- **The lawn edge.** Past the HUB, a student sometimes steps onto the lawn edge for a moment to get round a tree beside the sidewalk.
- **Pre-filled scenes.** Right after a teleport, the scene starts filled, including in view. After that, no one spawns in view.
