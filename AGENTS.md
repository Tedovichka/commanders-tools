# Commanders Online: handbook for AI agents

This is how the project works and the rules it runs by. Read all of it before you change, build, test or deploy anything.
"The maintainer" is whoever runs the deployment and gives the commands.
Machine addresses, keys and accounts are not in this file. A deployment keeps them in local config
(`~/.config/commanders/local.env`) and, if it has one, `AGENTS-PRIVATE.md` in the work folder next to the repositories,
outside git: read it, never commit or send it.

## 1. The product

Commanders Online (https://play.commanders-online.net) is online *Command & Conquer: Generals Zero Hour* with an
authoritative server.
- The server runs the whole match. Clients send commands and get back only what their own units see.
- Map hacks show nothing. Commands a fair client could not send are dropped. There are no desyncs, and a player can
  reconnect into a running game.
- Players bring their own copy of the game. The project never ships the game's own data.
- Clients:
  - **Browser:** the engine in WebAssembly, in a worker, on an OffscreenCanvas with WebGL 2 or WebGPU.
  - **Native app:** a shell (Windows: WebView2; Linux: WebKitGTK) that shows the lobby site and runs the Windows engine
    locally (on Linux under Proton). It must do everything the browser does (see "Rules").
- Games offered:
  - **Community Patch** (TheSuperHackers' GeneralsGamePatch), the default. Only its rooms are rated.
  - **Zero Hour 1.04**.
  - **13 content mods** (Contra and others). A mod is distributed only with its authors' clearance. Never add one without
    the maintainer's decision.
- Other features:
  - **WATCH:** spectating a running match.
  - **BENCHMARK:** a server-run melee of about 4000 units that the client watches and measures. The player picks the
    game or mod.
  - **Custom maps**, ratings, chat and reports.

## 2. Repositories

There are three private repositories. Work happens in git worktrees, one per task or session.

| Repository | Main branch | What is in it |
|---|---|---|
| `commanders-engine` (fork of TheSuperHackers' GeneralsGameCode) | `commanders/main` | Game server (Linux, `linux-server/`, `Core/Libraries/Source/NetAuthority/`), browser engine (`web/`), native shell (`native/`), Windows engine (`GeneralsMD/`, `Core/`). One branch builds every target. |
| `commanders-lobby` | `release/next` | Lobby service (ASP.NET Core + SignalR, `src/Lobby.Server`), contracts (`src/Lobby.Contracts`), the web lobby (React + TypeScript, `web/`), the node service, mod tooling (`tools/mods/`), the game catalog (`src/Lobby.Server/games.json`). |
| `commanders-tools` (this one) | `main` | Kits, builds and deploys on the Linux build host (`buildhost/`), the test suite (`test/`), benchmarks, lab tools. |

- Docs in the engine: `docs/authoritative-server/DESIGN.md` (architecture, fog of war, snapshots, command validation),
  `docs/web-port/`, `docs/linux-server/`, `docs/native-client/DESIGN.md`.
- The suite: `test/README.md`. The build host scripts: `buildhost/README.md`.

## 3. Machines

| Machine | Role |
|---|---|
| **Editing machine** | Edits code, runs git, starts everything remotely over SSH. Never builds or tests. |
| **Linux build host** | All builds, kits, tests and staging. Linux x64 with distrobox and Podman (or Docker), a GPU for the browser and native cases, and a large data disk. It may also host a game node. |
| **VPS** | Runs the live lobby (user service `commanders-lobby`) and the Cloudflare tunnel (`commanders-tunnel`) of the site. Its data is in `~/commanders-server/data` (`lobby.db`, reports, matches). |
| **Game node** | Runs the live game servers (`commanders-node` service, files in `/srv/commanders-node`). It has CPUs of its own and connects to the lobby over the network. |

- Addresses and keys come from local, untracked config: `~/.config/commanders/local.env` on the editing machine sets
  `BUILDHOST_HOST` (`user@host` of the build host), optionally `BUILDHOST_KEY` (its SSH key), and `VPS_HOST` (the VPS).
  Never put them in a repository, a commit, a log or a chat.
- **Staging:** a stand on the build host with its own lobby, site and game node (`buildhost/remote/staging-vm`), reachable
  through a Cloudflare tunnel (`staging.commanders-online.net`). Deploy to it with `STAGING=1 buildhost/deploy.sh <kit>`.
  Never print a key or put it on a command line.
- **Disks on the build host:**
  - Big data (kits, unpacked kits, test runs) belongs on a large data disk, linked from the home folder, so the home
    disk does not fill up.
  - `remote/prune-kits.sh` keeps the newest 6 kits plus the live ones.
- **The player's game folder** (Steam) is mounted read-only for tests. Never write or link anything into it.

## 4. How work is organized

- **One coordinator, several worker sessions.**
  - The coordinator hands out tasks, collects the results, builds, tests, deploys, and reports to the maintainer.
  - Workers each own an area (netcode, native app, mods, browser port and performance, benchmark...). They work in their
    own worktree and branch.
- **Workers do not run tests.** No suite, no kits, no stands, no GPU runs. They may compile what they touched
  (`build-all` of those targets), and only when no live match runs. Exception: the task itself is a measurement or
  benchmark run.
- **Every commit ends with a `Cases:` trailer** naming the suite cases it can break (`Cases: native, native-linux`), or
  `Cases: none`. The test picker uses it instead of guessing from file paths. It reads the line wherever it stands in
  the message (git's own trailers are only the last paragraph, which a blank line before `Co-Authored-By` ends).
- **The coordinator alone tests**, before a release:
  1. Collect every pending commit into one release branch: cherry-pick onto `commanders/main` (and onto `release/next` for
     the lobby).
  2. Build **one** kit.
  3. Run `test/pick.py <kit> [--native] [--mods] --run`.
  4. Fix or send back what fails.
  5. Deploy on the maintainer's command.
- **Landing:**
  - Fast-forward only: `git push . HEAD:refs/heads/<branch>` after a rebase.
  - Never merge, never force-push, never rewrite history. A history rewrite is the maintainer's decision only.
  - After landing, push with `push-github.sh`.
- **Language:**
  - Code, comments, commits and repository docs are in English.
  - Talk to the maintainer in the language they write in.
- **Commit identity:** the project's commit identity, with the AI co-author trailer of the tool in use.

## 5. Building

- **Kits** are built on the build host from the editing machine:

  ```sh
  GAME_COMMIT=<engine commit> GAME_BRANCH=<branch> GAME_TREE=<engine worktree> \
  LOBBY_TREE=<lobby worktree> LOBBY_COMMIT=<commit> LOBBY_BRANCH=<branch> \
  MODS="contra eod cwc blastout continue lofs tpotw tdredux raredux revolution shockwave-chaos ww2 kw2" \
  RELEASE="Beta" buildhost/make-kits.sh
  ```

  - `build-all` builds five targets incrementally from one checkout: `server`, `web`, `windows`, `shell`, `shell-linux`.
    A change must compile on **all five**. Two kits failed on the web or Windows target after a session checked only some
    of them.
  - The kit is `~/commanders-kits/commanders-online-server-beta-vNNN-<commit>.tar.xz`. Its `VERSION.txt` names
    the game commit, the lobby commit, the patch and every mod's version. Deploys rely on it.
  - Packing:
    - mods are hard-linked from `inputs/`;
    - their indexes are cached per mod version;
    - xz runs at level 0.

    Never re-copy, re-hash or re-compress unchanged mods.
  - The page's files are copied by name (`index.html`, `main.js`, `engine-worker.js`, `commanders.js`, `.wasm`). A new
    page module will not be in the kit unless you add it there or fold it into `main.js`.
- **Determinism baselines:** `det4` (4 players) and `det32-wine` (32 players, the Windows engine under Wine). Their CRCs
  must not change unless the logic changes on purpose.
- **Data checksums:** Zero Hour 1.04 is `FEAAE3F3`, Community Patch is `B649B667`. Each mod has its own.

## 6. Testing

- One entry point on the build host: `test/suite.sh <unit|server|smoke|full|bench> --kit vNNN [--cases a,b] [--mods] [--native]`.
  Sync the suite from the editing machine with `test/sync.sh` (`--sources vNNN` for the unit tier's source trees).
- **Pick, don't guess.** `test/pick.py <kit> [--native] [--mods] [--run]` runs a case only when its part of the code
  changed since a pass on the same code.
  - Parts are mapped in `PARTS`/`CASES`, and overridden by commits' `Cases:` trailers.
  - Mods: Contra and ww2 stand for "the way files load". Other mods run by name only, when their own archives change.
  - Never re-run a case on unchanged code.
- **Parallel, with two exceptions.** Tiers and cases run at the same time, and other programs on the host do
  not stop them. But:
  1. **Never two GPU workloads at once.** Native app cases, gamescope runs, GPU benchmarks and GPU probes take
     `native-client/.suite-native.lock`, one at a time, always. Two headless gamescopes at once put the NVIDIA driver into
     Xid 51/154; the GPU then needs a reboot. After any GPU work, check `journalctl -k | grep Xid`.
  2. **Live matches come first.** Before heavy work (kit builds, staging unpacks, GPU or bench runs), check
     `https://play.commanders-online.net/api/status`. If `games > 0` and the live node shares the host, it is serving players: wait.
     A kit build plus a bench run once stalled a live 24-player match until the lobby abandoned it.
- **Stand details:**
  - Stands take port blocks of 20 from 10100–31980. Chromium refuses port 10080 as unsafe.
  - Stands hard-link the unpacked kit, so kits, unpacked kits and test runs must be on the same disk.
  - Playwright's `setInputFiles` does not pass symlinked files: a test game folder for the browser must be one symlink to
    the whole folder, or real files.
- **Facts, not guesses.** Read logs (lobby journal on the VPS, node journal and `node-games/<id>/server.cfg.log` on the
  node, the suite's `result.json`) and code before you claim a cause. Say "not verified" when it is not.
- The suite's own rules are in `test/README.md` ("The rules"): only your own processes, no `pkill -f` on text other command
  lines hold, no stand left running, findings mean failure.

## 7. Deploying

- **Only on the maintainer's explicit command**, for each deploy. Never restart the VPS lobby, the node, or the site
  otherwise.
- Use `buildhost/deploy.sh <kit> [site|node|both]`. `PLAN=1` shows what would go.
  - It compares the kit's `VERSION.txt` with the place's and sends only the parts whose line differs: the game server
    plus the engine page and apps; the lobby plus its pages; the patch; a changed mod; custom maps.
  - It sends them as one tar from the unpacked kit. Nothing is hashed, and the plan takes seconds.
  - Never ship a whole kit (several GB of unchanged mods over an uplink that the live node may share).
- **Site (VPS):**
  - files go in while the lobby runs (`tar -U`);
  - the database is copied, then the lobby restarts in a few seconds. A lobby restart keeps running matches.
- **Node:**
  - it is stopped for its files, which ends its matches, so it waits for zero live games (`FORCE=1` overrides);
  - the node serves no site files;
  - a change only to the lobby service usually needs no node restart.
- Nothing but the tar may go to the sending side's stdout. A stray `ls` once corrupted the stream.
- **After deploy:**
  1. Check the site answers (`/api/ping` 204).
  2. Check the node reconnected with the new build (the lobby journal: `Node … connected … build <commit>`).
  3. Land the release branches fast-forward and push.

## 8. Hard rules

- Deploys, server restarts and reboots happen only on the maintainer's command.
- Never write into the player's game folder.
- Never put secrets (keys, the staging key, passwords, tokens) on command lines, in commits, logs or chat. Never type the
  maintainer's passwords.
- No bot-check evasion: no spoofed user agents, no solving challenges. Files a site refuses to automated clients go to a
  list for the maintainer to fetch by hand.
- Never two GPU workloads at once on the build host (section 6).
- No heavy work on the build host while live matches run on it (section 6).
- No explanatory text in the UI: show only what the player acts on.
- The native app must do everything the browser does. Check both before a release.
- Only rooms of the Community Patch are rated.
- The client must ignore foreign files in the player's game folder: plain rooms load only the game's own archives and the
  loose files the game reads. Mods load only through `-mod`. Windows browsers refuse to write `.ini`, so a mod's
  `mod.ini` is kept as `mod.ini.mod`.
- Mods are distributed only with the mod authors' clearance and the maintainer's decision.
- Do only what was asked. "Put the benchmark live" means the benchmark's files, not a full kit.
- Report briefly and often while working. Don't re-read old transcripts; act on what you know.

## 9. Lessons that became rules

| What happened | Rule now |
|---|---|
| Whole multi-GB kits deployed for a lobby change; uploads stalled live play | Deploy parts by `VERSION.txt` |
| Kits hashed for 6 minutes to find changes | Use `VERSION.txt` and git history; never hash kits |
| Two app cases in parallel crashed the GPU driver | One GPU workload at a time |
| Heavy builds/bench during a live 24-player match stalled it | Check `/api/status`, wait for 0 games |
| Unchanged areas tested again and again | `pick.py` + `Cases:` trailers |
| Sessions ran overlapping test runs, broke each other's runs | Only the coordinator tests, one combined build |
| A deploy script's relative path failed after `cd` and still marked the place as updated | Mark a place only after its `VERSION.txt` matches |
| A benchmark (zero people) ended at its first status by the "all people are out" rule | Check rules for the zero-player case |
| A new page module was not packed into the kit | The kit copies page files by name |
| Moving unpacked kits to another disk broke stands' hard links | Kits, unpacked kits and test runs share one disk |

## 10. Glossary

- **Kit:** one packed release (lobby, game server, engine page, native apps, patch, mods, maps) named `vNNN-<commit>`.
- **Node:** a machine that runs game servers for the lobby. The live one may share the build host, with CPUs of its own.
- **Stand:** a throwaway lobby and node that the suite starts for a case.
- **Staging:** a persistent test stand on the build host, reachable through its own Cloudflare tunnel.
- **Snapshot:** the server's per-frame view of the game for one client, fog of war applied.
- **`det4` / `det32-wine`:** determinism checks; the same game twice must give the same CRCs.
- **WATCH:** spectating a live match. **BENCHMARK:** a server-run melee measured by the client.
- **`Cases:` trailer:** the list in a commit message of the suite cases that the commit can break.
