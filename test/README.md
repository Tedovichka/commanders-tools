# The test suite of Commanders Online

The one standard way to test a kit, for every session. It replaces the harnesses each session had (the QA of the
matches of client-trace, det32.sh of each stand, retaliation-test, the coord-*.mjs release checks): their cases are
here, with one entry point, one result format and short waits. Everything runs on the Linux build host; the editing machine only edits and syncs.

```
test/sync.sh [--sources [kit]]       # editing machine: install on the build host (--sources: the trees of the kit's commits, for unit)
~/commanders-host/test/suite.sh <tier> --kit <kit .tar.xz | vN | newest> [--cases a,b] [--jobs N] [--mods] [--native]
```

Each run writes `~/commanders-host/test-runs/<UTC time>-<kit>-<tier>/`:

- a folder per case: its logs, `result.json` (status, seconds, findings, notes), and screenshots only if it failed;
- `stands/`: the ephemeral stands of the run, with their lobby log, database and matches (server.cfg and its log);
- `run.json` (kit, commits, cases, load and the game node at the start), `summary.json`, and `summary.md`, a table of
  case | pass/fail | seconds | finding.

The exit is 0 only when every case passed. **A finding is a failure**: nothing is "known flaky"; a case that finds
something wrong in the harness is fixed, one that finds something wrong in the product is reported with its evidence.

## The tiers

| Tier | What | Wall time on v130 | Before the suite |
|---|---|---|---|
| `unit` | NetAuthority and the engine's rules (Google Test), Lobby.Tests with the web lobby's unit tests, the engine page's unit tests, at the kit's commits, at once | 11–13 s | 14 s + 23 s, one by one |
| `server` | det4 CRC twice at once against its baseline; retaliation off and on at once | 31 s | det32 16–45 s + retaliation 2.7 min |
| `smoke` | bot-surrender, renderer-change, two-reload, at once on one stand (settings-live by name) | 50 s | ~3.5 min one by one (47+30+59+29 s) |
| `full` | every case of qa.mjs (26) and the release checks below (8), on `--jobs` stands at once | 399 s (6.7 min), 34 cases, 3 jobs | 34.6 min for 22 cases (batch-26) |
| `bench` | bench-gfx webgl-high and webgpu-high of the old recording and of the melee (v2), one bench-server, against the kept baselines | ~17 min | — |

`bench` measures, so it never runs beside the others: each of its runs takes `bench/server/.lock` on the measuring cores.

**`./pick.py <kit> [--native] [--mods] [--run]` picks the cases** (no test runs again when nothing in
its part changed).
- For each case it finds the newest run where that case passed, and runs it only when the git diff from that kit's
  commits to the new kit's touches the case's parts (`PARTS` and `CASES` in pick.py). It prints what it skips and why.
- A changed path that no part names runs unit and det4, and is listed, so that the map can be completed.
- `--run` runs the picked cases tier by tier once the live site has no match.
- Use it instead of choosing `--cases` by hand. The list below is what its map encodes.

**Run what the change touches, not everything.** A kit is checked against the one before it that passed:
pick.py reads the diff of its commits and runs only the cases of what changed, unit tests included:
- the server's logic, the network code or the engine's file system: `server` (det4, retaliation; with `--native` det32-wine
  for the Windows engine), plus `smoke`;
- the engine's client (the puppet, the page, the renderer): `smoke` and the cases of that part (rider-select, by name, when its
  selection changes, settings-restart for settings (the other settings-* by name, their logic in `unit`), renderer-* for the renderer, keep for the kept game);
- the lobby's matches, rooms, votes and timers: the match cases of qa.mjs that cover them (wait-*, out-*, spectator,
  node-away, lobby-restart*);
- mods, the catalog or the MODS tab: `mod-<id>` of each mod of the kit and `watch-contra` (`--mods`);
- the native shell or its engine: `native` (`--native`, with `--mods` its Contra match);
- the folder check, maps or downloads: folder-copy, map-guard (download-gate by name, its logic in `unit`).
The whole `full` only for a change that runs through all of it (the protocol, the match's lifecycle), or when unsure.

Options:

- `--cases a,b` runs only those cases (any tier's names: `suite.sh full --kit v130 --cases spectator,wait-four`).
- `--jobs N` (by default all the cases) is how many stands, so how many cases, run at once; the smoke runs all its cases at once on one
  stand (`--jobs` limits it). Cases that kill or restart what a stand runs (server-dies, lobby-restart*, node-away)
  and the network cases each get a stand of their own besides.
- `--mods` adds, for each mod the kit carries (`game/mods/<id>/mod.json`), a match of it and its second visit from the
  kept copy (`mod-<id>`; `--cases contra` names `mod-contra`). In each match the engine must miss no label of the mod's
  own string table (`lib/mod-strings.py`: its `Data\Generals.str`, else its or the game's English `Generals.csf`) and
  hold the table's middle and last labels; the labels it misses go to `missing-<visit>.txt`. With a kit that carries
  Contra, also WATCH on a match of Contra from a browser that has to fetch it first (`watch-contra`). Stands offer the
  games of games.json marked `testOnly` (`Lobby__TestGames`).
- `--native` adds, in the server tier `det32-wine` (the Windows engine's world under Wine, below), and in `full` the native client's MVP (`native`: `native-client/tool/native-mvp.sh` of the native session against
  a stand: a match on a custom map under Proton in a headless gamescope, then the Gamma kept by a new start; the GPU and
  the bench lock). `NATIVE_SHELL` names the shell's exe (the newest of `native-client/runs` by default),
  `NATIVE_ENGINE` an engine exe (the site's by default). Off by default.
  It also adds `native-linux`: the kit's own Linux bundle (`site/download/commanders-online-linux-x86_64-v<N>-<commit>.tar.gz`, as `index.json` there names it), unpacked and run as a
  player has it, by `native-client/tool/native-mvp-linux.sh` (a match, the settings kept, the kit's server checks; with `--mods`
  a Contra room). Before this case the suite never ran the Linux app, and v139's crashed for players.
- `--force` runs although live matches run on the site (by default the suite refuses then when the live node shares the build host). Other programs on the host do not stop it: the suite runs beside them.
- `--keep` leaves the stands running for a look; `stand.sh down <folder>` ends them.

## The cases

### unit

| Case | Checks |
|---|---|
| `netauthority` | `build-infra/bin/test-netauthority.sh` on the kit's server commit: Google Test passes, with the rules of the engine that stand without it (`Tests/Google/Core/GameEngine/GameNetwork`: LobbySettingRules, a benchmark keeping its own detail level) |
| `lobby` | `build-infra/bin/lobby.sh test` on the kit's lobby commit: dotnet test passes; and the web lobby's unit tests (`web/tests/*.test.ts`, `node --test` of the toolchain's Node through `tests/harness.mjs`, with fakes of the engine and the lobby) where the commit has them: the match overlay, Esc and the menu across matches, the chat line (frontend), the account's settings per platform with their saves and delays, what the lobby keeps across visits, the gate's download |
| `engine-page` | the engine page's unit tests (`web/tests/page/*.test.mjs` of the kit's web commit, the worker with a fake engine): what goes to IndexedDB and when (a second after the lobby's settings, before another engine starts, every 15 s), the wasm counted as it downloads, with a fake fetch |

The trees are `game/test-server` and `lobby/test-lobby` in the build folder of the build host. `sync.sh --sources` fills them from the
worktrees of the editing machine; without that, a tree of the same commit that another session synced is copied (read only for it).
The build stays there, so the next run builds only what changed.

### server

| Case | Checks |
|---|---|
| `det4` | det32's game (Destruction Station 32, seed 1386894552, 6000 frames) with the test client and three AIs, two against two: two runs at once have the same CRC and views every 300 frames to frame 6000, and equal `test-baselines/det4/<commit>-<data checksum>.txt` (the first run of a commit writes it). 4 players hold the CRC check |
| `det4-save` | det4's game four times: a without saves; b saved at logic frame 3000 and autosaved every 30 s, the same CRCs and views as a; c loaded from b's save of frame 3000 and d from its last autosave, each with a's CRC right after the load and a's CRCs and views after it (all without motion tracks). The 30 updates after each load are traced in the load and in a game without saves: the first frame whose parts of the CRC differ, its objects, and the first event of the logic that differs (a random number with the file and line, a state entered, a look, a reveal of the shroud, a path), with the object that updated then. Notes the sizes of the saves and the times of the loads |
| `replay-keys` | det4's game with its autosaves kept beside the replay as keys, then a playback of it that seeks to frame 5150, back to 1000, to 3650 and to 5950: each seek ends, the first from a key, and every CRC that the playback steps over is the match's. Notes the keys and the time of each seek |
| `det32` | by name only (`--cases det32`): the deterministic game of 32 AIs (Destruction Station 32, seed 1386894552, 6000 frames): two runs at once have the same CRC and views every 300 frames to frame 6000, and equal `test-baselines/det32/<commit>-<data checksum>.txt`. The first run of a commit writes it; the notes name other commits with the same CRCs |
| `retaliation` | Rangers attacked by BattleMasters: 0 shots back with retaliation off, some with it on (30 s games, both at once; the test clients of `bench/server/bin/<commit>`) |
| `overlord` | two armies of Overlords with battle bunkers full of tank hunters, gattling cannons and propaganda towers fight on the server before a client without a display (`commanders-server -headless -authoritativeClient`), two battles of 60 s at once: the clients live, their worlds match the server's (no `SYNC` line), 10 units of the player or more died. No GPU. `ENGINE=` runs another program than the kit's, as one with AddressSanitizer (`engine-asan/build-server.sh`) |
| `old-save` | the saved games of the players outlive a release: `det4`'s game saved at logic frame 3000 and by the autosave of 5400 by the server of another commit (`OLD=`, a commit of build-all's builds or a binary: the live kit's) is loaded by the kit's server; the CRC of the world right after the load is that of the game that was saved, both loads play to frame 6000, and the notes say whether the CRCs after it are the same. No GPU |
| `det32-wine` | with `--native` (Wine): the kit's Windows engine (`site/engine/<web>/windows`, or build-all's build of its server commit; `WIN_AB_KIT_EXE` another) and a baseline engine (`WIN_AB_BASE`, an exe or a build-all commit; 3a284803 = commanders/main without the server branch) play det32's game at once to `WIN_AB_FRAMES` (9000) as headless servers under Proton's Wine, in the suite's own prefix `test-wine/pfx`: the same world CRCs every 300 frames (views too when both log them); the notes compare the Linux server's det32 baseline |

### The match cases (qa.mjs, one stand each at a time)

All through the lobby's UI in headless Chromium, as a player: new accounts, a room, the match, its end and the way
back to the lobby. Every case checks that the player can get back to the lobby and play again.

| Case | Checks |
|---|---|
| `bot-surrender` | surrender vs a bot, Results within 3 s, then a second match in the same tab |
| `surrender-to-lobby` | surrender vs a bot, MAIN MENU on the results page that waits before the ending came (held 5 s): no YOU ARE IN A MATCH, no notice, before or after the ending |
| `save-resume` | a match against a bot: Save game of the menu says "Game saved" and the server writes the save; after a surrender the Games page lists it, RESUME and START THE MATCH play on, and the server log has "loaded the saved game" at the logic frame of the save, with nothing it could not put back |
| `save-exit` | a match against a bot: Save and exit of the menu ends it at once (the one person is every player): the server log has "the match ends as saved", Results say SAVED, the Games page lists the save, and RESUME plays on from its logic frame |
| `save-vision` | a match against a bot (stand scenario): a Humvee explores the map past a barracks of the bot and comes back, Ctrl+1 on three soldiers; Save and exit, RESUME on a new page, then a reload of the page: each time the client has the explored cells, the barracks in the fog and the group (VISION of the trace), and the key 1 selects the soldiers |
| `save-vision-shroud` | the same after the scenario shrouds the map (`shroud`, as the script action MAP_SHROUD_ALL): what the units explored since stays explored, the rest in the shroud |
| `save-vision-off` | the same in a room with the fog of war off, on a map whose scripts switch its border: nothing is in the shroud or in the fog |
| `solo-away` | a match against a bot of over a minute whose tab closes: once the rejoin window is over the server log has "the match ends as saved", SAVES lists it and RESUME plays on; paused and left for another match, it ends as saved at once; both saves stay |
| `bot-lose` | a defeat at once (scenario: no money): Results within 5 s |
| `chat-line` | by name only (the lobby's `frontend.test.ts` holds the routing of the line in `unit`): Enter in a match opens the chat line, sends, closes; the line is in the match chat |
| `room-checks` | by name only (Lobby.Tests: BotTests.APlayerWhoseBrowserCannotPlayHoldsTheStartWithItsReason, TheProbeOfTheGameConnectionAnswersWhatItGets): a guest whose probe is blocked cannot be ready, the host sees "Cannot play"; it clears once let through |
| `two-surrender` | by name only (Lobby.Tests: MatchFlowTests.OfTwoOneSurrendersAndBothHaveTheirResultsAtOnce): of two, one surrenders: his Results within 3 s, the other's within 10 s |
| `two-close-tab` | by name only (Lobby.Tests: WaitOutcomeTests; the kick in MatchWaits (NetAuthority)): the guest closes his tab; the host sees him lost, kicks him, gets Results |
| `two-reload` | the guest reloads in a match, gets BACK TO THE GAME, plays on; the host is not left waiting |
| `two-pause` | by name only (`--cases two-pause`; `wait-ui` holds its UI): a pause asked and agreed (strips over the game), chat in the pause, resume by both |
| `host-leaves` | by name only (Lobby.Tests: MatchFlowTests.WhenTheHostLeavesBeforeTheStartTheGuestHostsAndPlays, LobbyFlowTests.RoomsCheckPasswordsColorsAndHosts): the host leaves the room before the start; the guest is not stuck and can play |
| `network-stall`, `network-drop` | the page's network stalled / dropped (net-proxy.mjs) for the server's timeout + 5 s: the page takes the player back into the match by itself (own stand with a rejoin window of 60 s: after a drop the page needs 5–10 s to rejoin, which 20 s counted from the cut do not leave) |
| `server-dies` | by name only (Lobby.Tests: ServerFailureTests, MatchFlowTests.AfterAServerDiedTheNextMatchStartsAtOnce): the match's server killed: NO RESULT, and a new match starts (own stand) |
| `renderer-change` | in a browser with WebGPU the game comes up on it, the default, and a match plays on it; WebGL 2 picked in the settings, a match |
| `rematch` | by name only (Lobby.Tests: MatchFlowTests.MatchesFollowOneAnotherAtOnce, PortTests): four matches in a row seconds apart, and one started by another player as one ends (failure H) |
| `lobby-restart` | by name only (Lobby.Tests: LobbyRestartTests.AMatchRunsOnThroughARestartOfTheLobby): the lobby restarted mid-match; what the player gets, then a new match (own stand) |
| `lobby-restart-ended` | by name only (Lobby.Tests: LobbyRestartTests.AfterARestartJustAfterAnEndANewMatchStartsAtOnce): the lobby restarted just after a match ended; a new match at once (own stand) |
| `node-away` | by name only (Lobby.Tests: GoneNodeTests (on a MovableClock)): the match on a game node that goes away (killed): a result, then a match on the lobby (own stand) |
| `spectator` | by name only (Lobby.Tests: MatchFlowTests.ASpectatorWatchesAgainAndGetsTheEndOnce, BroadcastTests; the stream in the browser: watch-stream): WATCH, STOP WATCHING, WATCH again, the end; the stream is the stand's spectator delay late |
| `guest-reloading` | by name only (Lobby.Tests: MatchFlowTests.AGuestWhosePageLoadsAgainAtTheStartHasHisTicket (the lobby's half)): the guest's page reloads as the host starts: he still gets into the match |
| `esc-loop` | by name only (`frontend.test.ts` in `unit`): 4 matches in one tab (`QA_ESC_MATCHES`), Esc opens the menu in each (failure N) |
| `settings-live` | by name only, a measurement (the dictionary to the game is `frontend.test.ts` in `unit`, retaliation's effect the server tier's `retaliation`): texture filtering, anisotropy, trees and props changed in a running match take effect (the engine's frame costs over 5 s windows); retaliation off/on reaches the server |
| `stale-end` | by name only (`frontend.test.ts` in `unit`): an end of the match before reaching the page as the next starts: Esc still opens the menu |
| `wait-early` | by name only (`wait-ui` holds its UI): a 1v1 whose guest is cut: the panel at once with the stand's rejoin window, two waits each add the vote wait, he comes back |
| `wait-kick` | by name only: the host kicks the cut guest: VICTORY within 5 s, "voted out by 1 of 1" |
| `wait-timeout` | by name only: nobody votes: the rejoin window runs out, "did not come back in time", VICTORY |
| `wait-four` | by name only: four players: a pause needs 3 of 4, resume all; a cut one, waits by 2 of 3 then 3 of 3, a kick by 2 of 3 |
| `wait-times` | by name only: the stand's timers: the agreed pause lasts pauseSeconds, the panel shows lostAfterSeconds after the cut with the rejoin window left and "Wait +voteWaitSeconds s", one wait adds voteWaitSeconds, the match ends rejoin window + vote after the panel |
| `wait-ui` | the waits as the players see them, under a minute: a pause asked (the asker's strip stays without the menu, the other's has AGREE), agreed, chat in it, ended by both resuming before its time; then the guest cut: the panel with the rejoin window and "Wait +N s", "Kick", a wait adds N, the kick (1 of 1) gives VICTORY within 5 s. The rules of the waits (times, majorities, the pause, the end of the time) are the unit tests of MatchWaits (NetAuthority, `unit`) and WaitOutcomeTests and GoneNodeTests (Lobby.Tests); the by-name wait cases above stay for a look in a real match |
| `watch-stream` | the stream as a spectator sees it, short: WATCH on a match with a bot; the engine shows it to him as a spectator ("YOU ARE A SPECTATOR"), its picture changes within 4 s after the spectators' delay, and the end of the match reaches him |
| `out-watch` | by name only (Lobby.Tests: BotTests.OneOutOfTheMatchWatchesItToItsEnd): two people and a bot: the host surrenders (DEFEAT, the match goes on), goes to the lobby and WATCHes his own match; when the guest's surrender ends it, the host sees THE MATCH IS OVER, not a result of his own |
| `out-no-second` | by name only (Lobby.Tests: BotTests.PeopleOutAgainstBotsGetTheirEndingAtOnceAndNoSecond): the same start; the host's page loads again in the lobby; when the guest's surrender ends the match, the host gets no results |
| `rider-select` | by name only (`--cases rider-select`), for a real mouse when the client's selection changes; the swap and getting off of riders hold in the NetAuthority test NetAuthorityContainerSync (`unit`): GLA with two Combat Cycles, a Rebel and Jarmen Kell (a stand scenario): each rider gets onto a bike, then each bike is selected by click, by box and by double-click, read from the engine's ClientTrace (`?args=-clientTrace…`) |
| `tpatch-buttons` | the buttons of the Tedovichka Patch (a room of that game with the fog of war off and unlimited money; a stand scenario: the GLA player with a command center, two Technicals, a Battle Bus, nine Rebels, two barracks, three apartments and six Tunnel Defenders): Garrison Evenly puts two into each apartment, both barracks build from one selection, the bot's command center is drawn unshrouded;: Board Evenly with all of them selected puts three Rebels into each vehicle (`PASSENGERS` of the ClientTrace), Lock Queue on the command center makes 6 or more workers in 30 s from one order (`WATCHN`); the engine's pictures of the bar with each button |
| `deploy-start` | a deploy around a match (own stand): the stand's site gets a new build of the lobby page as the host presses START and both pages look at it, then the lobby restarts with it in the match; no page loads again before the match ends, the game server sees both players, both pages have the new build after the match and show its results again. A stand starts a match within 0.3 s, so the look lands in the match: the start window itself is the lobby's frontend.test.ts |
| `unmanned-enter` | a vehicle whose crew Jarmen Kell sniped is taken by infantry (v149–v151 could not: the client never knew the vehicle was unmanned and selected it instead of ordering the Rebel in): Tournament Desert, a stand scenario with the GLA player's Jarmen Kell and a Rebel and the USA bot's Ambulance 200 from the player's start; the trace presses the snipe, the mouse clicks the Ambulance, selects the Rebel and clicks the empty Ambulance (MSG_ENTER), the Rebel gets in (no longer drawn) and the trace's select, which takes only the player's own objects, finds the Ambulance |
| `kick-ban` | the host's KICK and BAN beside the players of his room (three people, no match): the kicked guest is told, sees the room gone and comes in again; the banned one is refused, his lines are not on the host's page of the chat but on another one's, the window of the bans has him, also after a reload; with 50 bans (49 put in the stand's database, the lobby restarted) the window scrolls and its search finds, on a computer, a tablet and a phone either way; Unban brings his lines and his way in back. The row of a player holds the buttons on a computer, a phone upright and one held sideways, with the longest words of the languages |
| `formation` | a formation (Ctrl+F): until v368 the client never learned which units are in one, so their letter never showed; Tournament Desert, a stand scenario of the USA player with three Missile Defenders and two Humvees: all selected, a real Ctrl+F in the page, then each must be in a formation as the client knows it (`FORMED` of the client trace) and the Humvees must walk at the speed of the soldiers (`WATCH`); after a reload of the page the client must know the formation again; a second Ctrl+F ends it; the engine's pictures with and without the letters |
| `hijack` | a Hijacker who takes a car is hidden in it (v182 and before drew him on the car for every client, as the client runs no logic and the hide was only on the server's drawable): Tournament Desert, the stand scenario of unmanned-enter with the GLA player's Hijacker and the bot's Ambulance; the Hijacker selected and the Ambulance clicked as a player does, then he must not be drawn in a whole snapshot of the client trace, and the Ambulance must be the player's (the trace selects it among the player's own objects) |
| `contra-widow-jump` | Contra X (`--mods` or by name, a kit with Contra): the Cybernetic General's Widow jumps and stays selectable. The jump's OCL puts a rider of its mode into the Widow (RiderChangeContain); the old rider dies outside within a frame, so no view showed him out, and up to the fix the client destroyed him while he rode, which scuttled the Widow on the client alone: unselectable for the rest of the match (the Omega Cannon's shield the same). A stand scenario puts a Widow 60 from the player's start; the trace selects it, presses Command_AmericaVehicleWidowJump, and the probes of the picks (PICK, every 3 s) must still pick the Widow 5 s of the game after the jump |
| `contra-laser-fence` | Contra X (`--mods` or by name, a kit with Contra): a laser fence of the Laser General's promotions (SuperweaponLaserFenceSupport1, a SPECIAL_SNEAK_ATTACK without ReferenceObject) comes. Up to the fix the server refused every one: ActionManager found no building to test the placement with. A stand scenario gives the player rank 3, the science and a Lazr_AmericaCommandCenter at its start; the trace uses the power from the bar 200 from the command center, and Lazr_LaserFence must be on the client (WATCHN) |
| `zhr-save-resume`, `zhr-save-exit`, `zhr-solo-away`, `zhr-two-reload`, `zhr-two-surrender`, `zhr-two-pause`, `zhr-spectator`, `zhr-network-drop`, `zhr-resize-match` | Zero Hour Reforged (`--mods` or by name, a kit with it): the case of `qa.mjs` of that name in a room of the mod. The mod's engine has its own menu, pause, saves and score screen, whose windows the case finds through `window.commandersLab` and presses with the mouse |
| `looks` | what the logic does to drawables reaches the client (v184 and before: no logic on the client): Tournament Desert, the China player's Nuke Cannon and Hacker, the bot's highrise 240 away at a tenth of its health; the trace has the Hacker hack the internet, the cannon is sent at the highrise by a click as a player does; the highrise must shake and sink as it collapses (WATCH im= of the client trace, every frame), and the client must apply timings of animations of the server (ANIMATION applied=1): the Hacker's, and at least 10 frames of the cannon's deploy |
| `bench-local` | the BENCHMARK of the settings as the player runs it (Lobby bench/local): the recording of the game's data for the engine's protocol (`<name>-p<protocol>-v2` of the kit's `site/benchmark`), played in the browser with no game server. The choice of the game offers every game with a recording (`benchmark` of `/api/games`), and a game of the lobby without one is a finding; the strip over the game while it runs; a card "Community Patch, Destruction Station: bench-gfx-p<protocol>-v2: …" with the FPS and no times of a server, which goes to the lobby as a report (`/api/reports`, "by itself: benchmark."); then the engine is ready again and RUN enabled. `QA_BENCH_GAMES="<name>;<name>"` runs other games, `QA_BENCH_AGAIN=1` the last one twice in one page. The client's log of each run is `qa-bench-<cp\|game\|again>-client.cfg.log` |
| `bench-mod-<id>`, `bench-mods` | the same with the recording of that mod, in the engine that plays it; `bench-mods` stands for every mod of the kit. With `--mods` or by name |

`benchmark` (the BENCHMARK of the settings) is in qa.mjs but only for measurements: it is not in `full`. From v160 to the
lobby of bench/local the button played a match of a game server (`bench-match` checked it); since then it plays the
recording again, on the player's client only, which `bench-local` checks.

### The release checks (coord-*.mjs) in `full`

Kept where the cases above do not cover them; left out as duplicates: coord-chat-test (`chat-line`), coord-room-checks
(`room-checks`), coord-staging-match (`bot-surrender`, `renderer-change`). Not in the suite: coord-site-update (needs a
second kit), coord-lobby-sizes (pictures only), coord-benchmark-strip (a whole benchmark: bench), coord-gate-probe (a probe).

| Case | Checks |
|---|---|
| `folder-copy` | the folder check with a copy of the game (`fakezh`): the game comes up |
| `keep` | the game kept in the browser: kept, the next visit starts without the folder, a match of the kept game, the smooth start, the removal |
| `renderer-switch` | a first visit draws with WebGPU; another renderer out of a match and in one: back in the same match with it |
| `renderer-default` | WebGPU by default, WebGL 2 where it does not start (`coord-renderer-default.mjs`, four browsers one after another; `PARTS` names some): without WebGPU that draws (Chromium without its flags) the game comes up on WebGL 2 in its first start, the lobby keeps that and asks for WebGL 2 on the next visit, a match plays; with it a first visit and a player from before (WebGL 2 kept as the default of then) draw with WebGPU, WebGL 2 picked in the settings is the next visit's and WebGPU picked again comes back, a match plays; an engine that stops while it starts on WebGPU starts again on WebGL 2 by itself and the lobby keeps it for good, WebGPU picked again is tried again; a start on WebGPU that never ended in the tab comes up on WebGL 2 |
| `map-guard` | a custom map the engine lost before the start is given again and reported; the map loads |
| `settings-account` | by name only (the lobby's `account-settings.test.ts` in `unit`): an account's settings in a new browser (the music, the camera, the detail level); a new player starts at camera 300% and Medium in the browser (Very High is the native client's, apart: the lobby's web unit test) |
| `settings-ui` | by name only (`account-settings.test.ts`, `client-settings.test.ts` in `unit`): the settings page across visits |
| `settings-keep` | by name only (the engine page's `worker-save.test.mjs` in `unit`): the game's settings outlive a visit closed 2 s and 20 s after the change |
| `settings-audit` | by name only (`worker-save.test.mjs`, LobbySettingRules in `unit`; the restart is `settings-restart`): the kit's engine page alone in the recorded battle (bench-gfx), as the frame of the lobby: settings given 0.1 s before another engine starts are the new engine's; in the match at Custom each setting the lobby sends reads back as sent, and the filters, anisotropy, trees, 3D shadows (draws +20%), gamma and the waiting camera height show; a benchmark at Low stays at Low when the lobby gives High |
| `download-gate` | by name only (the lobby's `download.test.ts`, the engine page's `worker-wasm.test.mjs` in `unit`): the gate while the game downloads on a slow line (4 MB/s, `GATE_RATE`), then from the cache |
| `settings-restart` | the first part of settings-audit alone (`PARTS=restart`), ~20 s: the settings given 0.1 s before another engine starts (a benchmark) are the new engine's at its hello, with the workers' saves around the restart and the Options.ini before and after; the one thing of the settings only a browser shows |

### bench

| Case | Checks |
|---|---|
| `gfx-webgl-high`, `gfx-webgpu-high` | bench-gfx (`bench/runner/run-gfx.sh`) of the kit's engine page, 1920×1080, the detail and renderer in the URL, the kit's patch: fps and 1% low within 10% of `test-baselines/bench/gfx-<setup>.json` |
| `melee-webgl-high`, `melee-webgpu-high` | the same with `bench-gfx-p15-v2`, the melee that BENCHMARK plays from Lobby bench/gfx-v2 on (8 armies in contact on Destruction Station, 118 s; `tools/benchmark/record-melee.sh`): the kit's `site/benchmark` copy, else `bench/bench-gfx-p15-v2.bin`; its own baselines `melee-<setup>.json`. The old recording stays as the `gfx-*` rows |
| `bench-server` | one bench-server (`battle/tool/bench.sh`) of the kit's server commit: logic average and p99 and the real-time factor within 10% of `test-baselines/bench/bench-server.json` |

Two more cases of the tier measure an A/B, not a kit against its baseline, and run only by name (`--cases`; the kit is
not used, `--kit newest` will do). Their findings are runs that failed; the numbers are notes and `ab-*.json`:

| Case | Measures |
|---|---|
| `ab-server` | bench-server of each commit of `BENCH_SERVERS="<commit>[:<protocol>] …"` in turn (each built in `bench/server/bin/<commit>`, the first the base): snapshots KB/s a client and bytes, received KB/s, logic ms, CPU; the CRCs at the end must be equal (`AB_CRC_MAY_DIFFER=1` for a commit that changes the logic) |
| `ab-gfx` | bench-gfx (`GFX_SETUP`, webgl-high) of the page `bench/pages/$GFX_PAGE` on each recording of `GFX_RECORDINGS="<file.bin> …"` in turn, `GFX_ROUNDS` (2) rounds: fps, 1% low, CPU and GPU ms of each, for what the recordings differ in (debris or shells the client makes itself) |

One more runs only by name and measures the kit's native engine, not against a baseline: its findings are runs that
failed, the numbers notes and `native-gfx.json`:

| Case | Measures |
|---|---|
| `native-gfx` | the kit's native engine (`site/engine/<web>/windows/CommandersEngine.exe`, `NATIVE_ENGINE` for another) on each recording of `RECORDINGS` (default `bench/bench-gfx-p15.bin bench/bench-gfx-p15-v2.bin`) at `NATIVE_DETAIL` (High), by `native/buildhost/test/bench-native.sh` of the kit's own tree (`game/test-server` of the build folder, which `sync.sh --sources` puts there; without it the native session's copy, `native-client/tool/bench-native.sh`): Proton in a headless gamescope at 1920×1080, on the measuring cores, its own turn at the bench lock; fps, 1% and 0.1% low, CPU and p99 ms. The tree's script takes `libwebgpu_dawn.dll` of the engine's folder with the exe: an engine of a kit that has it draws through its own device on WebGPU, as a player's does under Proton, and one without it through `d3d8.dll` of DXVK (`BENCH_DXVK=0` for Wine's wined3d); the engine's log in `<recording>.out` says which (`Direct3D 8 from …`). A GPU-heavy run: never beside another (`--native` of `full` included). The kit must carry the Windows engine (v131 on) |

```
BENCH_SERVERS="96a39577:15 30b87cc2:16 60fc5390:16" suite.sh bench --kit newest --cases ab-server
suite.sh bench --kit v131 --cases native-gfx
GFX_PAGE=e6464d1c GFX_RECORDINGS="$HOME/commanders-host/snap/rec/rec-all.bin $HOME/commanders-host/snap/rec/rec-shells.bin" suite.sh bench --kit newest --cases ab-gfx
```

A baseline is replaced only on purpose: `BASELINE=1 suite.sh bench …` (seeded from bench/gfx/39cde3a2 and
the bench-server run 20261103-221709-60ab2583 of v130's server).

## The stands

`stand.sh up <name> <port base | auto> <kit>` / `stand.sh down <name | folder>` (also `list`, `node-up`):

- the kit hard-linked from `~/commanders-host/test-kits/<kit>` (unpacked once, its files read only);
- the lobby on TCP `<base>`, pings on `+7`, games on UDP `+8..+15`, a node's `+16..+19`, the QA's network proxy on TCP `+1`;
  blocks from 10100 to 31980 by 20 (1095 of them; Chromium refuses port 10080 as unsafe), each taken only when nothing listens in it (8860, 8880, 8900, 8930, 8950, 8970, 8990, 9020,
  9060 belong to other stands), held in `~/commanders-host/test-ports`;
- MAX_GAMES 6 (2 for a case's own stand);
- its data in `~/commanders-host/ts/<base>` while it runs (linked as `data/`, moved into the stand at the end):
  the lobby puts the socket of its host of game servers in `data/matches`, and a path of 108 bytes or more sends it to
  `/tmp`, where the host's sandbox cannot read the matches and no game starts (a bug of the lobby, reported);
- the short timers of a test stand, in `stand.json`, which the cases read: rejoin window 20 s, wait for players 20 s,
  spectator delay 5 s, and for kits whose lobby has them (conn/players 777888c) vote wait 10, pause 10, pause request 5,
  lost after 3, timeout 6; and auth limits a run of sign-ups does not reach. `STAND_ENV="Lobby__Key=value …"` adds more.
- the games 4 times as fast as the real time (`TIME_SCALE`, `stand.json` `timeScale`; `TIME_SCALE=1` for real time), when the
  kit's game server knows `timeScale` (commanders/main fd3ad97e) and its lobby `Lobby:GameServer:TimeScale` (release/next
  43d9eb2, only with TestGames): the same frames sooner, det4 the same at any scale. The connections' silences and the wait
  for the players stay real seconds; the rejoin window, votes, pauses and spectator delay are seconds of the game. The
  cases that hold real seconds against the game's run on a stand of their own in real time (`REAL_TIME` of `lib/suite.py`:
  wait-ui, network-stall, network-drop and the by-name wait cases).

What a case expects of a timer comes from the server.cfg of its match (`serverCfg`/`timer` in qa.mjs), never a
number in the case: a kit that ignores a key gets the server's own value and the case expects that.

## The rules

- **Functional runs on the slots, measurements under the lock.** Builds, matches, browsers and CRC games run on the
  functional cores at nice 10 (`CPUS`, `NICE` in `lib/common.sh`), never on the measuring cores; a game node on the same
  host keeps its own cores. Measurements (bench-gfx, bench-server, the native client) run on the measuring
  cores and only under `~/commanders-host/bench/server/.lock`.
- **Nothing is written or linked into the Steam folder.** The stands and the server cases get `zh/`, a fresh folder of
  links to the game with a Maps folder of their own (custom maps go there), made with `ln -T` inside the new folder only;
  every lobby, node and server of the suite runs with the Steam folder mounted read only (`guard`, bubblewrap). The
  summary names anything that wrote there during a run (another stand), which cannot be the suite.
- **Findings mean failure.** A case passes only with exit 0 and no finding.
- **Count before you read.** In Playwright, `count()` before `innerText()`/`isDisabled()` (a bare call waits 30 s); times
  come from the page's clock, never from how long a Playwright call took.
- **Only your own processes.** Never `pgrep -f`/`pkill -f` a text other command lines may hold (a stand's processes are
  found by the paths of their programs, `pids_under`), never wait while holding a lock, no `pkill -f` over ssh.
- **Screenshots only on a failure** (`QA_SHOTS=all` for every one).
- **No stand left running.** The suite ends its stands, also when stopped (SIGINT/SIGTERM).

## Adding a case

- A match case: a function in `cases` of `qa/qa.mjs` (newPlayer, createRoom, startAndShow, surrender, watchEnd,
  backToLobby, finish; `finding()` for what is wrong; `timer(p, 'rejoinWindowSeconds')` for a timer; `IDLE` for a wait
  where the match only needs to run), then its name and seconds in `QA` of `lib/suite.py` (and in `OWN_STAND` if it kills
  or restarts what the stand runs). A case that needs something around it (a proxy, a node) gets it in `qa/run-case.sh`.
- A browser check of another kind: a script that prints `FAIL <what>` and exits 1 on a failure, a branch in
  `coord/run-coord.sh`, its name in `COORD`.
- Anything else: a script that writes `result.json` with `lib/result.py` (`--finding`, `--note`, `--skip`), its command in
  `Run.command` of `lib/suite.py`, its name in a tier of `TIERS`.
- Then `sync.sh`, and run the case alone: `suite.sh full --kit vN --cases <name>`.
