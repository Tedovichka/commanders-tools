# Zero Hour Reforged on Commanders Online

[CnCGeneralsZH-Reforged](https://github.com/olcayseygan/CnCGeneralsZH-Reforged) (GPL-3.0) is a whole engine of its own, made
from the source code that Electronic Arts released. Here a player sees its engine, and the match runs on our server:

- **The client is the fork's engine**: its window, picture, sound, interface, menus of a match and score screen, with our
  network client in it (`GeneralsMD/Code/Commanders`, the option `ZH_COMMANDERS` of its build). It runs in the browser
  (WebGPU) and natively on Linux, which is for work on it.
- **The server is ours, one for every game.** It has the rules of the fork as a mod: the folder that `make-mod.py` writes. Nothing
  of the server is of this mod alone: what it asks for (below) is off unless the data name it.

The two load the same rules in another order, so they number things differently. The server writes its numbers with their names
(`namesFile` of its config), and the client translates by the names (`names.txt` beside its page, `serverNames` natively).

| File | What |
|---|---|
| `make-mod.py` | Writes the mod folder of the server: `python3 -I make-mod.py <out> <clone of the fork>` gives `mod.ini`, `ZHReforgedData.big`, `CREDITS.txt`, `LICENSE.txt` |
| `mod.ini` | Which file of the mod is read after which of the game (the keys `Patch`, `Add` and `Strings` of `CommandLine.cpp`, `applyModConfig`) |
| `check.sh` | On the build host, with a server built from a worktree: the check of the data (`-checkINI`), or a game of two computer players |
| `dev.sh` | The server and our own client of a worktree built and tried with the mod, without a kit |
| `client/build.sh` | Builds the client on the build host: `native` or `web`; `zh_overlay` is the target of its data |
| `client/match.sh` | On the build host: a match of the native client against a computer player on our server, with a script of `drive.py` and pictures |
| `client/watch.sh` | The same as a spectator of a recorded game of computer players, from any second or its end |
| `client/input.sh` | Makes the input of the kits from the web build: the engine page, the archive of the browsers, the source of the client |
| `client/web-bench/fight.sh` | The frame rates of the browser's client in a fight of 440 objects (no frame limit, nothing else on the GPU); `match.sh` there is any other match of it, with the scripts beside it |
| `CREDITS.txt` | Whose work it is, and what was changed; it goes with the mod |

Made of the fork's commit 959203c066 (version 6.0.1, December 2026).

## What is not in it

- The modes: Apocalypse, Art of Defense, Direct Strike, King of the Hill, Lane War, Small Map; the missions and the main menu (the
  lobby of the site takes their place), the online play of the fork.
- The HD art (`ReforgedTextures.big` and its like, 1.6 GB): it is not in the repository, only in the fork's launcher. Without it
  the client draws the game's own models and textures, as the fork does without it.
- A queue of orders other than moves, a vote to kick, chat words to computer allies, the restart of a match against the computer.
- What a unit decides by itself: the server's own way of attacking, finding a path and queueing orders stays, so a group on an
  attack move stands otherwise, moves do not go through a player's own tunnels, a turret lets go of its target after a move order, a
  transport that was sent to a soldier waits for him, a unit ordered for a squad stays at the rally point.
- The path of an enemy unit under the pointer of a listening outpost: the server tells nobody what the enemy ordered.
- The fork's own computer player. Ours plays; it fires the new powers as soon as they are ready (`AIFiresWhenReady`).

## The engine's part

The data ask for a few things that Zero Hour's engine has not; commanders-engine has them, off unless the data name them: the talents
(`Science.h`), `GrantsUpgrade` of a science, `UpgradeRadiusCursorRadius` and `AIFiresWhenReady` of a special power,
`UpgradeOCL` with several sciences, `BallisticRange`, `TurretYawLimit`, `AimFromMuzzle`, `StabilizedTurretPitch`, `BarrelArtPitch`,
`StraightWhenClear`, `BlastFrontSpeed`, `IdleHackerUpdate`. The numbers of the score screen (its graphs, moments and build orders)
come from the server as the record of the match (`MatchRecord.h`), for every game.

The rules that the fork has in its code are `Rule =` lines of `mod.ini` (`GameRules.h` says what each does). The server and the
client share the messages about them: a new kind of event or a longer queue needs both. `UnitMotion` is how units drive and fly:
faster on roads, through turns without stopping, soldiers and aircraft that ease into starts, turns and stops.
`ShotFlight` is how shells and missiles fly: to a point of their own on the victim, in smooth curves, down to the ground when the target is
gone. `BodiesKeepMomentum` and `CapturesShow` are how vehicles and aircraft die and how a building changes hands. With `ShowsMore` the server
tells of each blast and flame, which trees and grass answer, and of each ability of a unit, which its label shows.
`MobFormation` keeps an Angry Mob together on its way, and `HazardCleaners` sends an idle ambulance to poison close by and back.
`BattleRules` has the smaller ones: the clips of point defense lasers, soldiers that stay in a horde until they leave its wider circle,
batteries that help only with what they can hit. `SupplyLines`: a whole load per visit, crates that fall on their place.

## The lab

`client/lab` finds what is otherwise in a match of our server than in the fork's engine alone. A tour is a script that plays the
page with its mouse and keys (`tour-*.mjs`); the sensors of the client (`Commanders/Include/GameClient/Lab.h`, on with `-lab`) say what
is shown: texts, windows, buttons, models that go back or jump, progress that goes back, sounds, particle systems, faults. The same tour
runs in both, and `compare.py` prints the differences without a reason in `known.json`.

    lab.sh push                                     the page of the last build and the scripts
    lab.sh sweep all "tech:120 powers:100" "2 3 4"  tours of armies one after the other, the report in out/all.txt
    lab.sh run server battle 3 4 60 only=bunker     one run; pictures, log and results in out/battle-3-server

| Tour | What it plays |
|---|---|
| `tech` | builds every building of an army, then makes every unit and upgrade |
| `orders`, `extra` | every order of the bar and the keys; the orders that Zero Hour has not |
| `powers` | the general's window, and every special power on the enemy |
| `battle` | men in the bunker of an Overlord, a fight of two small armies |
| `motion` | what drives, walks and flies, for jerks |
| `drive`, `fly`, `speed` | the ways of units and aircraft, a jet from its hangar to a place and home: speed, turns, lean, nose |
| `shots` | the flight of shells and missiles: speed, height, turns, sway, where they land |
| `deaths`, `looks` | how vehicles and aircraft die and what stays of them; ropes, guns at windows, pieces, the EMP, fades |
| `economy`, `plans` | queues, builders, supplies, rally points, crates, mending |
| `habits`, `disguise` | what units do without an order: lasers against missiles, an ambulance beside poison, hordes, a mob on its way, the loads of trucks; a Bomb Truck that poses as another vehicle |
| `sight`, `fog`, `slope`, `fire`, `guard`, `air` | what hides the ground, orders in the fog, ranges on slopes |
| `menus`, `pause` | the windows of a match and the score screen; the menu that holds a match against the computer, its save, its way out |
| `ally` | money to an ally through the players' window, the three signals, the request for money (`ALLY=2 MAP=defcon6 ./lab.sh run server ally 2 4 90`) |

A fight has chance in it: with `AGAIN=1` a pair that differs is played once more, and only what differs in both counts. The case
`zhr-tour` of the suite plays the tours so with the page and the server of the kit.

While somebody plays on that machine all runs share four cores, two at a time at 20 pictures a second.

## A new version

1. The clone at the new commit, `make-mod.py` again. It stops when a mark it cuts at is gone.
2. `check.sh <mod folder> <checkout of the engine>`: every ERROR, UNKNOWN-BLOCK, UNKNOWN-FIELD and MISSING is a thing to leave out or to
   write into the engine. The line START has the data checksum.
3. The lobby's `tools/mods/zh-reforged/make-zh-reforged.py` makes the input of the game servers under a new version name.
4. The new commit merged into the client's branch, `client/build.sh native` and `client/match.sh` for a look, `client/build.sh web`.
5. `client/input.sh <version>`: the input of the browsers.
6. A kit with `MODS="generals zh-reforged"`, and the case `zh-reforged` of the suite.
