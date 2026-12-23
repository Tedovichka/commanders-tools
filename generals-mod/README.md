# C&C Generals on the Zero Hour engine

The original *Command & Conquer: Generals* (1.08), played on the engine of Commanders Online, which is the engine of Zero
Hour: Generals' data runs as a mod of it. Nothing of the game is shipped. The player's own files are the data; the mod is
this folder, our own text:

| File | What |
|---|---|
| `mod.ini` | How the engine runs the mod (keys of `CommandLine.cpp`, `applyModConfig`) |
| `generals-edits.ini` | Edits of Generals' INI files, applied by the engine as it reads them (format: `Core/GameEngine/Include/Common/INIEdits.h` of the engine) |
| `ini/` | INI files of our own that the Zero Hour engine needs and Generals has not (`Weather.ini`), packed into `GeneralsOnZH.big` |
| `make-mod.py` | Writes the mod folder: `make-mod.py <out> <Zero Hour folder>` gives `<out>/mod.ini`, `generals-edits.ini`, `generals-death-sounds.ini`, `GeneralsOnZH.big` |
| `DIFFERENCES.md` | Where the game is as retail Generals, and where not |

`make-mod.py` makes the death sounds of Generals (death modules and their effects) and the messages of a launched
superweapon for one's own and an ally's from the Generals files of the Zero Hour folder it is given (on the build host:
the same files as the players').

The engine needs `mods/generals-data` of commanders-engine (mod.ini `Edits`, `Loose` and `Rules`, the check `-checkINI`).

## How it works

- The engine of Zero Hour loads Generals' archives as its base in every game: `ZH_Generals/*.big` of a Steam install, or
  the folder of Generals that the registry names (`BIGFileSystem::init`). Zero Hour's archives are loaded first and win
  each path they have.
- `mod.ini` hides Zero Hour's INI archive (`INIZH.big`), its maps (`MapsZH.big`) and its loose AI scripts (`Data/Scripts`).
  Generals' own `INI.big`, `maps.big` and the AI scripts in the folder of Generals (`Loose = Data/Scripts from
  <Generals>/Data/Scripts`) are then the game's.
- `generals-edits.ini` changes what Zero Hour's engine reads otherwise than Generals' did, line by line; each edit says why.
  With `-checkINI` the engine reports each file it edited and each edit that changed nothing.
- `Rules = Generals` turns on the rules of retail Generals where only code can do what Generals did (GameRules.h of the
  engine): snipers and buildings under construction, jets taking off. Off in every other game.
- The data checksum covers the edited text and the rules: server and players read the same edits of the same files.

## Checking the data

`-checkINI` on the server (or any build) with `-mod <out>`: every INI error goes to the console as `INI check: <KIND>
<file>:<line> [<block>]: <what>`, the load goes on, and the process ends after the engine's start, with 0 when nothing
would stop the game.

## Where the game differs from retail Generals

What the code of Zero Hour does otherwise than the code of Generals, with the same data, is listed in
`DIFFERENCES.md` as it is found.
