# Generals in the lobby: what it needs

The engine side is on commanders-engine `mods/generals-data`; the mod's files are `generals-mod/` of this repository.
Done on commanders-lobby `generals/game` (from `release/next` 6878c3a), not landed: the entry of games.json (testOnly),
`tools/mods/generals/make-generals.py` (the input of the kits: our mod folder with mod.json and maps-generals.json),
and `make-mod-index.py` listing the files of edits that mod.ini names. Still to do: the kit (`MODS="... generals"`),
the pictures of the maps in the lobby (below), an icon (`web/src/assets/games/generals.png`, ours: none of EA's art),
a look at a client, and the decision to offer it (testOnly off).

## The game's entry (`src/Lobby.Server/games.json`)

One block like a mod's (`contra`), with:

| Field | Value |
|---|---|
| `id` | `generals` (also the folders `mods/generals` and the map ids `generals-<slug>`) |
| `status` | `download`: the mod's files are ours and small (mod.ini, generals-edits.ini, GeneralsOnZH.big, under 2 KB), the rest is the player's |
| `serverMod` | `mods/generals` |
| `index` | `/mods/generals/index.json` |
| `hide` | `["INIZH.big", "MapsZH.big", "Data/Scripts"]` (what mod.ini hides; `Games.cs` reads it from the manifest) |
| `dataChecksum` | what the server reports with the mod ("The data of the game have the checksum ...", run E of the check) |
| `armies` | `{template 2, "USA"}`, `{template 3, "China"}`, `{template 4, "GLA"}`: Generals' PlayerTemplate.ini is FactionCivilian, FactionObserver, FactionAmerica, FactionChina, FactionGLA |
| `maps` | the ids of `maps-generals.json` (below) |
| `needs` | the Zero Hour folder with Generals in it, as every game of the site needs already (ZH_Generals on Steam) |
| `ladder` | no (only Community Patch rooms are rated) |

## The mod's files on the site and the kit

- `make-mod.py <out> <Zero Hour folder>` writes the version folder: `mod.ini`, `generals-edits.ini`,
  `generals-death-sounds.ini`, `GeneralsOnZH.big`. It needs no download, only the Generals files of the build host's Zero
  Hour folder, so `build-mod.sh` (which starts from downloads) is not the way: `make-generals.py` of the lobby takes it.
- `tools/mods/make-mod-index.py`: its `FILES` (files of ours beside the archives, now only `mod.ini`) must also take
  `generals-edits.ini`, so that the browser and the native shell download it with mod.ini. The engine reads it from the mod
  folder by the name mod.ini gives (`Edits = generals-edits.ini`). `web/src/modFiles.ts` keeps such files as `<name>.mod`;
  the engine gets them under their own names, as mod.ini.
- The game servers: `game/mods/generals/` of the kit, as for any mod (`-mod`).

## Maps

- The maps are Generals' own, in the player's `ZH_Generals/maps.big` (Zero Hour's `MapsZH.big` is hidden). 23
  multiplayer maps (`Maps\MapCache.ini` of maps.big, `isMultiplayer = yes`), 2 to 8 players.
- Several have the names of Zero Hour's maps but other files (Tournament Desert: 143,638 bytes in Generals, 144,534 in
  Zero Hour): their entries need ids of their own (`generals-tournament-desert`) and Generals' sizes, which the game's
  map check compares.
- `maps-generals.json` in the form of `maps.json` (`id`, `name`, `path`, `size`, `maxPlayers`, `field`):
  `tools/mods/mod-manifest.py` does this for a mod's archives; for Generals it needs maps.big of the build host as the
  archive, and the names from the map folders, since Generals' cache has `displayName` (a quoted-printable name) where
  Zero Hour's has `nameLookupTag`.
- Previews: the `.tga` of each map is in maps.big, the player's; the site does not host them. `web/src/mapArt.ts` reads
  the pictures of Zero Hour's maps from MapsZH.big of the player's folder and those of a mod with `"preview": true`
  from its archives; make-generals.py writes `"preview": false` (our archive has none). To show them, mapArt would read
  Generals' maps.big of the player's folder (its MapCache.ini and the .tga of each map) for this game.

## The browser and the native app

- The page already reads the folder of Generals: `findGame` (`web/page/main.js` of the engine) mounts the shallowest
  folder with `INI.big` and `W3D.big` (ZH_Generals on Steam, or a Generals folder beside Zero Hour) at `/game/generals`,
  its archives and its loose `Data/Scripts/*.scb`; the registry of the page answers Generals' install path with it. So
  `Loose = Data/Scripts from <Generals>/Data/Scripts` finds Generals' AI scripts in the browser as on the server. Nothing
  new to read from the player's folder.
- The native shell finds the same folder (`generalsOf` of `native/shell/src/GameFiles.cpp`) and the engine searches it
  itself.
- What the clients still need to show (not checked): Zero Hour's windows (WindowZH.big, kept) over Generals' INI of the
  interface (control bar schemes, mapped images, which come from Generals' INI.big now). To try in a match on a client;
  the data checksum does not depend on windows or art, so a client may hide more (as WW2 hides every ZH archive) without
  leaving the server's data.
