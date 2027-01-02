# Builds and tests on a Linux build host

All builds of Commanders Online run on a Linux build host, not on the machine you edit on. The editing machine keeps
the worktrees and git. The scripts of this folder, run on the editing machine, do the following:

- copy a clean checkout of a commit to the build host, with `git archive`;
- install the scripts of `remote/` into `~/commanders-host/build-infra/bin` there, with this README;
- start them over ssh.

## What you need

- A Linux x64 build host with distrobox and Podman (or Docker), rsync, xz, and enough disk for kits (each kit with
  every mod is several GB; keep kits, unpacked kits and test runs on one disk, as stands hard-link them).
- SSH access to it with a key. On the editing machine, `~/.config/commanders/local.env` (outside git) sets:

  ```sh
  BUILDHOST_HOST=user@host                  # the build host (required)
  BUILDHOST_KEY=~/.ssh/commanders_buildhost   # its SSH key (this is the default)
  VPS_HOST=address                        # the VPS of the live site, for deploy.sh
  ```

- On the build host, `~/commanders-host/zh`: a link to a Zero Hour folder (for example in the Steam library).

Each script takes `[worktree] [commit]`, both optional: the commit is HEAD by default, and `WORKTREE` takes the
uncommitted state. Builds are pinned to the cores in `CPUS_BUILD` (default in `remote/env.sh`) and niced, so that a
game node or measurement on the same host keeps its own cores. `BUILD_JOBS` sets the jobs. Set other cores when a
measuring run uses the default ones.

In the table, `<work>` is the work folder on the editing machine that holds the worktrees, and `<build>` is the build
folder on the build host where the scripts keep their checkouts (see `DEST` in each script).

| Script | What it does on the build host |
|---|---|
| `build-web-engine.sh [tree] [commit]` | The browser engine by the tree's own `web/build.sh`. The page lands in `<build>/web/<tree>/build/web/page`. |
| `build-server.sh [tree] [commit] [targets]` | The Linux game server (`commanders-server`) with its symbols split off, into `<build>/game/<tree>/build/linux-server-x86_64/kit`. |
| `test-netauthority.sh [tree] [commit] [gtest args]` | The NetAuthority unit tests, natively with Google Test, of any tree and commit: `remote/netauthority-tests/CMakeLists.txt` builds the library and its tests on their own. |
| `build-lobby.sh [tree] [commit]` | Lobby.Server for linux-x64, self-contained in one file, into `<build>/lobby/<tree>/publish/linux-x64`. |
| `test-lobby.sh [tree] [commit] [filter]` | The tests of `tests/Lobby.Tests`. |
| `build-web-lobby.sh [tree] [commit]` | The web lobby: `npm ci && npm run build`, with `ENGINE_PATH` and `RELEASE`. It builds into `<tree>/deploy/site/app` there. |
| `make-kits.sh` | The server kit, built and packed there with the layout and names of the top-level `make-kits.sh`. It lands in `~/commanders-kits`. |
| `fetch-kit.sh [kit]` | Copies a kit and its `.debug` into `<work>/test-kits` on the editing machine. It is a file copy, no build. |
| `update-staging.sh [kit]` | Puts a kit on the old staging lobby `~/commanders-host/staging` (TCP 8880, UDP 8887-8899), retired for the staging stand below. |
| `remote/prune-kits.sh` | Run after each kit and each deploy: keeps the newest 6 kits, the live ones (`KEEP.site`, `KEEP.node`, the stand's `KEEP.staging-*`) and the newest 2 unpacked, the newest 6 builds of build-all and 10 runs of the native client, and the large files of the suite's runs for two weeks; the rest goes. `~/commanders-kits` and the suite's `test-kits` may be links to a larger data disk. |
| `deploy.sh <kit> [site\|node\|both]` | Deploys a kit to the live site (the VPS) and its game node with only the parts whose commit or version in VERSION.txt differs from the place's (`remote/deploy-parts.py`: the game's commit, the lobby's, the patch, each mod; nothing hashed), from the kit as the suite unpacked it. A restart waits for no live match; `PLAN=1` shows what would go. Run it only on an explicit release decision. |
| `STAGING=1 deploy.sh <kit> [site\|node\|both]` | The same to the staging stand, staging.commanders-online.net, open as the live site is: its lobby with the site and its game node in one virtual machine on the build host, as the VPS and the node are (`remote/staging-vm`: `create.sh` makes the machine, `full-kit.sh` the first kit with every mod, `setup-vm.sh` the services in it). Free to run, as a test is. |
| `sync-inputs.sh` | Copies the Community Patch and the custom maps to `~/commanders-kits/inputs` there. Run it when either changes. |

Default trees (on the editing machine):
- game server: `<work>/GeneralsGameCode-linux`, feature/linux-server;
- web engine: `<work>/GeneralsGameCode-web`;
- lobby: `<work>/Lobby`.

## Kits

```
RELEASE="Beta" buildhost/make-kits.sh
SERVER_TREE=<work>/GeneralsGameCode-release WEB_COMMIT=<commit> FETCH=1 buildhost/make-kits.sh
```

One commit of `commanders/main` for the game server, the engine page and the native client's engine:

```
GAME_COMMIT=<commit> RELEASE="Beta" buildhost/make-kits.sh     # GAME_TREE=<work>/GeneralsGameCode-unify, LOBBY_TREE=<work>/Lobby-unify
```

The tree's `tools/build-all/build-all.sh <commit> server web windows shell shell-linux` builds them into `<build>/all/<commit>`
there (incremental, in the checkout `<build>/all/tree`), and `remote/make-kit.sh --built` packs them: the server, `site/engine/<commit>/` and
`site/engine/<commit>/windows/` (`CommandersEngine.exe` and its `files.json`, which the native shell downloads) and
`site/download/CommandersOnline.exe` and `site/download/commanders-online`, the shells for Windows and Linux;
`test/CommandersOnline-test.exe`, the suite's build of the Windows shell (`--screenshot`, `--test-script`), which the site
does not serve. The symbols of the Windows shell and engine go next to the kit, as the server's: `<kit>.shell.debug`,
`<kit>.engine.debug`. `SERVER_*` and `WEB_*` are then not used. Without `GAME_COMMIT`, as before:

Each tree builds at its own commit:
- `SERVER_TREE` / `SERVER_COMMIT`;
- `WEB_TREE` / `WEB_COMMIT`;
- `LOBBY_TREE` / `LOBBY_COMMIT`.

The kit is named `commanders-online-server-[<release>-]v<N>-<server commit>.tar.xz`. N counts in
`~/commanders-kits/version.txt` there, and only a kit that was made takes its number. The `.debug` with the symbols of
its game server lies next to it.

`VERSION.txt` in the kit names:
- the commits of the game server, the lobby and the engine page;
- the patch;
- the machine that packed it.

The engine page goes to `site/engine/<web commit>`, and the web lobby is built with that `ENGINE_PATH`.
`WEB_BUILD=0` takes the page that the web tree there has already built.

Trials:
- `KITS=/home/<user>/commanders-kits-test` makes a kit in a folder with its own counter, which shares
  `inputs/`;
- `STAGING_DIR=<folder> STAGING_PORT=<port>` puts a kit on a stand other than the coordinator's.
  Its pings go on port+7 and its games on port+1 to port+19.

Typical times on the test machine:

| Step | Time |
|---|---|
| NetAuthority tests | 14 s |
| Lobby tests | 23 s |
| Lobby.Server publish | 47 s |
| web lobby | 8 s |
| engine, full build | about 2.5 min |
| server, full build | about 3 min; a commit already built: no work |
| whole kit with a full engine build | 6.5 min, most of it the xz of the archive |

## What the build host holds

- `commanders-build`: distrobox debian:13 of the C++ builds, with the game's deps in `~/src/deps`, shared and
  read only. It builds the server and the unit tests.
- `commanders-webbuild`: distrobox debian:13 with python3, cmake 3.31, ninja, git and libicu. It runs
  Emscripten, .NET and Node.
- `commanders-web`: distrobox for headless Chromium (Playwright), see `battle-test/README.md`.
- The toolchain folder (`TOOLCHAIN` in `remote/env.sh`):
  - `emsdk` at d7b4130 with Emscripten 6.0.13;
  - `dotnet` SDK 10.0.403;
  - `node` 26.13.0;
  - `googletest`, the TheSuperHackers fork at 063de7e9 (1.18.0), as `cmake/googletest.cmake` pins it;
  - `deps-web`: the deps of `~/src/deps` plus `stb-src` for the web port.

  `web/build.sh` of the web port runs unchanged:
  - from 27cc5de5 on, it takes `EMSDK` and the cmake and ninja of the PATH;
  - for older commits, the macOS paths it takes for python, cmake and ninja (`python312/bin`,
    `cmake-4.4.5-macos-universal/...`, `ninja/`) are links to the tools of the box.
  - The emsdk cache holds the ports that emcc fetched on the first build (zlib, emdawnwebgpu), shared by
    every build.
- `~/commanders-kits`: the kits, `version.txt`, and `inputs/` with the Community Patch, the custom maps and
  `benchmark/` (the recordings of the browser benchmark, `<name>-p<protocol>.bin`, which go gzipped into site/benchmark).
- `<build>/{game,web,lobby}/<tree>`: the checkouts the scripts build in. The builds stay
  incremental:
  - the sync rewrites only the files whose content changed, with the time of the sync;
  - it leaves the outputs of the builds alone: `build*/`, `publish/`, `deploy/site/app/`, `node_modules/`,
    `bin/`, `obj/`. `git archive` leaves `.gitignore` out, so these are named in `common.sh`.

The `rsync` of macOS (openrsync) silently drops folders whose names have spaces. The scripts copy with
`tar` over ssh instead.
