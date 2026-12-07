# Commanders Online: tools

Kits, builds and tests of Commanders Online. AI agents: read [AGENTS.md](AGENTS.md) first, the project's rules and how it works. The engine is in `commanders-engine`, the lobby and the site in
`commanders-lobby`. Builds and tests run on a Linux build host; the machine you edit on runs git and starts them over SSH.

| Path | What it is |
|---|---|
| `buildhost/` | Builds, kits and stands on the Linux build host, started from the editing machine; see its README. |
| `test/` | The test suite of a kit: one entry point, `suite.sh`, for every tier; see its README. |
| `battle-test/` | The battle test of the game server: hundreds of units per player; see its README. |
| `softlock/` | Scripted players of the lobby that show how matches end, or fail to end; see its README. |
| `retaliation-test/` | The test of retaliation (units fire back when attacked) on the game server. |
| `benchmark/` | The graphics benchmark of the engine page in the browser, and its comparisons. |
| `snaplab/` | Lab tools that weigh the snapshots of the game server and their encodings. |
| `probe/` | A client without the game, which joins a game server and checks the hash of its view. |
| `make-kits.sh`, `make-test-kit.sh`, `test-kit-version.txt` | Kits from one build of the game, and the counter of their versions. |
| `build-linux-server.sh` | The Linux game server, built on the build host. |
| `fetch-reports.sh` | Brings the reports that players sent from the lobby to the local machine. |
| `minidump-stack.py`, `profile-report.py` | The stack of a minidump of the game, and the profile of the game server's main thread. |
| `push-github.sh` | Pushes the engine, the lobby and these tools to their GitHub repositories. |
| `retired/` | Scripts no longer in use. |

The scripts that reach the build host over SSH read their settings from `~/.config/commanders/local.env` on the
editing machine, outside git:

```sh
BUILDHOST_HOST=user@host            # the Linux build host (required)
BUILDHOST_KEY=~/.ssh/commanders_buildhost   # its SSH key (this is the default)
VPS_HOST=address                  # the VPS of the live lobby, for deploys and reports
```

On the build host the scripts find Zero Hour through `~/commanders-host/zh`, a link to the game's folder (for
example in the Steam library).
