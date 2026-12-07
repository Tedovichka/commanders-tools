# Battle test of the game server

## bench-server: the benchmark of the server, the logic and the network

Every session takes its numbers about the server's speed, the logic or the traffic from this, the same run every
time (see `TESTING.md` in the work folder):

```
battle-test/bench-server.sh [run] [commit]                      # build that commit's server and clients, run, report
battle-test/bench-server.sh compare <A> <B>                     # two runs side by side, by commit or run name
SERVER_KEYS="movement=modern" battle-test/bench-server.sh run <commit>   # with more keys of server.cfg
battle-test/bench-server.sh list                                # all rows of results.csv
```

- **The commit.** It comes from `SRC`, the worktree `GeneralsGameCode-battle` of the work folder by default. It needs the hooks of
  this test, which are on `test/battle`, or merged into the branch:
  - scenario parts per slot;
  - `frameTimes=`;
  - `fake-clients --frames-per-second`.
- **First two rows.** These are hook branches:
  - `bench/e77b1866-hooks` (a1ba15b0): protocol 15, 30 Hz;
  - `bench/0e1d4051-hooks` (cbf23dba): protocol 13, 60 Hz, the live server of v90-v102.
- **Fixed inputs** (`bench.sh`):
  - Twilight Flame, seed 1386894552, 8 test clients in human slots, USA, China and GLA in turn;
  - 500 units each, 900 from the start towards the middle, and a base of four structures at each start;
  - every army attack-moves to the middle 5 s of game after the scenario, then every 30 s of game;
    - the server gives these orders (`SERVER_ORDERS=1`, the scenario's `attackMove`) on exact logic frames, and the
      test clients only play and take the snapshots of their views;
    - client orders reached the server a frame sooner or later from run to run, and the battles parted after 30 s;
  - the server is deterministic: equal CRCs of the world tell that two runs fought the same battle;
  - 190 s of game, and the report's window is the fight, 10 to 190 s: the armies meet about 10 s in, and half of
    the 6300 objects are gone by 60 s;
  - the server and the clients on cores of their own (`CPUS_SERVER`, `CPUS_CLIENTS`), UDP 8640;
  - 30 Hz, unless `LOGIC_FPS` sets another rate.
- **An option of the server** on the same commit: `SERVER_KEYS="movement=modern;..."` adds those lines to server.cfg.
  - The keys go into the run's name (`runs/<date>-<commit>-movement-modern/`), its `bench.meta`, the report's
    "more keys" line and the `server_keys` column of `results.csv`.
  - `compare 96a39577 96a39577-movement-modern` puts the two runs side by side: a name without its date is matched
    whole first, so the commit alone is its run without keys.
  - Keys the benchmark sets itself (port, slots, `deterministic`, `frameTimes`, `workerThreads`, the rate and the
    other lines of `battle.sh`) are refused. A key the server does not know stops it at the start.
- **The report** (`bench-report.py`), the same every time:
  - the commit, protocol, rate and cores;
  - the load of the machine and of a game node on it before and after;
  - the real-time factor;
  - logic ms a frame, average, p50, p99 and worst, from each frame (`frames.txt`);
  - all the work a frame, and its parts: logic, entities, views, events, snapshots;
  - server CPU as % of one core;
  - snapshot KB a second of game per client, average and largest;
  - snapshot bytes, and what each client received;
  - slow frames;
  - the curve of the objects;
  - the CRCs.
- **Results** on the build host in `~/commanders-host/bench/server`:
  - `results.csv`, one row a run;
  - `runs/<date>-<commit>/`, the run with `bench-report.txt`;
  - `bin/<commit>/`, the builds.
- **One run at a time:** `bench.sh` takes a lock.
- **Free cores:** it refuses to start while its cores are more than 10% busy for 3 s. It names what runs there.
  `FORCE=1` runs anyway; the report's "machine before" line then shows it.

A repeatable mass battle for the Commanders Online server, the netcode and the client. 4 or 8 players get
hundreds of mixed units each at their starts on Twilight Flame. A test client per slot sends them all to
attack-move to the middle of the map. The armies meet and fight, and the report says what that cost the
server and the network.

```
battle-test/run.sh 8 500 120      # players, units per player, seconds of battle
```

It runs on the Linux build host, never on the editing machine. `run.sh` copies the tool to `~/commanders-host/battle/tool/`
there and starts `battle.sh` there with the same arguments. Then it fetches the run into `runs/` here.
`BUILD=1 ./run.sh ...` first builds `commanders-server` and `fake-clients` of `SRC` there, by default the
worktree `GeneralsGameCode-battle` of the work folder, branch `test/battle`. The build goes in
`~/src/commanders-battle`. `battle.sh` refuses to run while a Steam game runs on the machine, unless
`FORCE=1`.

## What happens

1. `gen-armies.py` writes the scenario. The file has one part per slot (`slot <n>`), placed from the start
   of the player (`origin start`). Each part has a base at the start: a command center, barracks, war
   factory, and power plant or supply stash. A network game is lost with the last building that counts for
   victory, and a computer player of a general destroys the command center of the scenario when it loads
   its build list (`AISkirmishPlayer::adjustBuildList`); the other three hold. Then 500 units stand in rows in front of the start, towards the middle.
   Factions go USA, China, GLA in turn, and `MIXED=1` gives every player all three:
   - USA: Crusader, Paladin, Humvee, Ranger, Missile Defender, Tomahawk, Avenger, Chinook;
   - China: Battlemaster, Overlord, Gattling, Red Guard, Tank Hunter, Inferno, Nuke Cannon, Helix;
   - GLA: Scorpion, Marauder, Technical, Rebel, Tunnel Defender, Rocket Buggy, Quad Cannon, Toxin Truck.
   Jets are left out, the Comanche of Zero Hour too: they need an airfield.
2. The native Linux server starts pinned to `CPUS_SERVER`, away from any game node on the same host. It loads Twilight Flame with
   the Community Patch, and the scenario puts the armies down 1 s into the game.
3. `fake-clients --attack 5 --every 30` runs one client per slot, pinned to `CPUS_CLIENTS`. Each client
   finds its army: the new objects of one player in its view. 5 s later it selects the army in commands of
   at most 32 arguments, as a player's selection, and orders an attack-move to the middle of all armies.
   It orders again every 30 s.
4. After the seconds of battle the clients leave, the server ends the game, and `report.py` reads:
   - the server log, `server.cfg.log`, which has a summary every 10 s;
   - the clients, `clients.txt`.

## The report

- Logic frames a second: 60 is real time. Below 60, the server cannot keep up and the game runs slow.
- Server ms per frame, average and worst, and its parts: logic, entities, views, events, snapshots.
- Slow frames: frames over 16.7 ms. The first ones in the log name where their time went.
- Snapshot KB/s per client, from the per-slot summary `snapshots: N, average X bytes`.
- KB/s each test client received: everything, snapshots, events and headers.
- Objects alive over time.

The browser client part (FPS on WebGL2 and WebGPU) is not here yet. The browser engine is protocol 13 and
joins only through a lobby tunnel. It waits until these test hooks are in a protocol-13 Linux server and a
lobby stand runs on the build host.

## The logic rate

From protocol 15 (feature/linux-server e77b1866) the server steps its logic at a rate it is given, 30
frames a second by default; `LOGIC_FPS=60` asks for another (`logicFramesPerSecond=` of server.cfg). The
scenario counts its seconds in that rate, and report.py and compare.py take it from the server log
(`the game logic steps N frames a second`). The summaries of the server come every 10 s of game.
Across rates, compare `core %` and `KB/s per client` of compare.py, not ms a frame.

## Headless Chromium on the build host

The distrobox `commanders-web` (debian:13, `--nvidia`) is shared with the browser-port session. It has
node 20 and Playwright 1.56.1 in `~/commanders-host/web/pw`. `browser/gpu-probe.mjs` checks the GPU.
WebGL2 and WebGPU run on the test GPU with these launch options:

```js
chromium.launch({ channel: 'chromium', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist',
  '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface'] })
```

- Without these options both fall back to SwiftShader.
- For WebGL2 use `--use-gl=angle --use-angle=gl-egl --ignore-gpu-blocklist` instead, Chromium's Linux
  default. Then it runs on the GPU's OpenGL ES 3.2. ANGLE over Vulkan is much slower for this engine:
  33-63 ms of GPU a frame against 3.5-8.5 ms at a 4K-class resolution, measured by the browser-port session. WebGPU
  still needs the Vulkan options above.
- Headless screenshots show a WebGPU canvas blank. The engine (6a1f4604 and later) has
  `commanders.snapshot()`, a PNG Blob of the frame; `snap()` in
  `~/commanders-host/web/engine-work/page-gpu-2.mjs` saves it.
- WebGPU needs a secure context: https or http://localhost.
- With the NVIDIA driver, the host's Vulkan ICD may name a library path of the host's distribution. The box has its own copy, with the bare
  library name, in `/etc/vulkan/icd.d/nvidia_debian.json`. Recreate it after a new box.

## Baseline (server b74ae2f0 = feature/linux-server 4abe9a9b + test hooks, on the test machine)

| Run | Logic frames/s | Logic ms avg/worst | Snapshot avg/max bytes | Snapshots KB/s per client avg/max |
|---|---|---|---|---|
| 8x500, 180 s | 23.4 (40% of real time) | 35.8 / 107 | 9254 / 26826 | 203 / 383 |
| 4x500, 180 s | 59.4 | 8.6 / 45 | 3308 / 10719 | 192 / 447 |
| 4x500, again | 60.0 | 8.6 / 48 | 3393 / 11461 | 199 / 464 |

Protocol 11 against 13 (63792d94, test/battle merged with feature/linux-server ff1c66dc), 8x500, run back
to back:
- traffic per client is 3.8-4.9x lower: 110-205 KB/s against 410-770 KB/s, counted at 60 frames a second;
- the snapshot work of the server grows over the game, from 6.2 to 13.7 ms a frame, while protocol 11
  stays at 2.8-4.7 ms;
- `compare.py <run> <run> [...]` prints such runs side by side at the same logic frames.

To compare builds:
- `./run.sh build` builds the current source and keeps it as `bin/server-<commit>` and `bin/clients-<commit>`
  on the build host;
- `SERVER=~/commanders-host/battle/bin/server-<commit> CLIENTS=.../clients-<commit> TAG=<name> ./run.sh 8 500 180`
  runs one of them.

Run the builds back to back: the load of the rest of the machine changes the result by up to 20%. Two runs
of the same build in the same conditions differ by 1-3%. The battle is not deterministic. Compare
summaries at the same logic frame, not averages over seconds: a faster server reaches the later, lighter
part of the battle.

## The scenario file

`scenario=<file>` in server.cfg, see `applyScenario` in `AuthoritativeServer.cpp`. These lines are new
for this test:

| Line | Meaning |
|---|---|
| `slot <n>` | The lines after it are for the player of slot n. Lines before any `slot` are for `scenarioSlot`. |
| `origin start` | Object x is towards the middle of the starts, y to the left, z above the ground. The angle is from that direction. Ground units on a cliff, in water or in another object go to the nearest free place. |
| `attackMove <s> [<every s>]` | The server orders the units of that player to attack-move to the middle of the starts. Use it for players without a client that orders, like computer players of a lobby game or a browser player. |

## Variables

| Variable | Meaning |
|---|---|
| `SERVER`, `CLIENTS` | Binaries on the build host. Default: the build in `~/src/commanders-battle`. |
| `CPUS_SERVER`, `CPUS_CLIENTS` | Cores. The defaults in `battle.sh` keep away from a game node on the same host. |
| `ATTACK`, `EVERY` | Seconds before the first order, and between orders. |
| `MIXED`, `STARTS` | All factions for everyone; start positions. Default: all 8, or 0,2,4,6 for 4 players. |
| `PORT`, `WORKERS`, `EXTRA` | UDP port (the test has 8600-8699); `workerThreads=`; more lines for server.cfg, separated by `;`. |
| `PATCH` | The Community Patch folder. `PATCH=` runs without it. |
| `BOTS` | The last n slots are computer players (hard), not test clients. The server orders their armies, by the scenario's `attackMove` after `ATTACK_BOTS` (default "15 20": 15 s, then every 20 s). |
| `RING`, `DENSE`, `INNER` | The armies packed in a ring around the middle of the starts of the map `RING` (e.g. `Destruction Station`, with `MAP="maps/destruction station" MAP_SIZE=208786`), in contact from the first second: `gen-armies.py --ring`. Each army fills the sector on the side of its start, its rows arcs from `INNER` (150) outwards, `DENSE` (1) times the usual spacing; it keeps off cliffs, the map's edge and its structures (read by `tools/benchmark/map-survey.py` from MapsZH.big). The recording of bench-gfx-p15-v2 (`tools/benchmark/record-melee.sh`). |
| `FACTIONS` | Player templates per slot, e.g. `3,10,9,11,8,11,7,4` (2 USA, 3 China, 4 GLA, 5-13 generals). Default: USA, China, GLA in turn. |
| `SEED`, `LOGIC_FPS` | The game seed; the logic frames a second (`logicFramesPerSecond=`). |

The scene of the lobby stands, `scenario-8x500-attack.txt` in `~/commanders-host/staging` and
`scenes`, is `gen-armies.py 8 500 --forward 900 --attack 15 --every 20 --attack-slots 1,2,3,4,5,6,7`. Slot 0
is the human. `BOTS=7 FACTIONS=3,10,9,11,8,11,7,4 ./run.sh 8 500 200` checks it with bots. In the baseline run
nobody was defeated in 200 s, and objects fell from 6300 to 1037 over the fight.
