# Where Generals on the Zero Hour engine differs from retail Generals

The data is Generals' own; the code is Zero Hour's. Where the two codes differ for the same data, the mod makes the game
do what Generals did: by its data first (`generals-edits.ini`, `generals-death-sounds.ini` and the files that
`make-mod.py` makes), and where only code can, by the rules of Generals that its `mod.ini` turns on (`Rules = Generals`,
`Core/GameEngine/Include/Common/GameRules.h` of the engine: off in every other game, and a mark in the data checksum).
From the code of both games (`Generals/` and `GeneralsMD/` of the engine repo, and the `RTS_GENERALS` branches of
`Core/`).

## As retail Generals

| Area | Retail Generals | Here |
|---|---|---|
| Death sounds | `SoundDie` of each object as it dies, `SoundDieFire` when it burned, `SoundDieToxin` when poisoned (else `SoundDie`), in `Object::onDie` | Death modules of Zero Hour that play them (`FXListDie` for those deaths), made from the player's files: 287 objects, 405 sounds. `SoundCrush` was read by Generals but never played: none |
| Superweapon launched | One message for every player | Zero Hour's own and ally messages say it too (`Data\INI\Eva\GeneralsSuperweaponLaunched.ini`, made from the player's Eva.ini); the enemy's is Generals' (`generals-edits.ini`) |
| Superweapon detected | Only to enemies (`Player::onStructureConstructionComplete`) | The same: Zero Hour's enemy message is Generals'; its own and ally ones have no words, as Generals said none |
| Snipers and buildings | `SNIPER` damage hits a structure under construction as its armor says | The same, by the rules (`ActiveBody::estimateDamage`); Zero Hour's code gives it none |
| Jets taking off | Lift grows with the speed, full at `TakeoffSpeedForMaxLift` of the top speed | The same, by the rules (`JetAIUpdate`, which reads the field again); Zero Hour's code grows it along the runway |
| Lasers | The Paladin's point defense laser starts at the bone `Laser` of its turret (`ParentFireBoneName` of the beam) | The same bone, named on the weapon as Zero Hour has it (`LaserBoneName = LASER`, `generals-edits.ini`); the Missile Defender's laser already starts at its bone (`SpecialObjectAttachToBone`) |
| Craters | A blast crater's footprint is removed with it | No object of Generals is a `BLAST_CRATER` (a kind of Zero Hour), so Zero Hour's rule that keeps them never applies: nothing to change |
| The Pathfinder's damage | `FLESHY_SNIPER` | `MICROWAVE`, a type of Zero Hour that Generals does not use, with the same armor values: the same numbers, another name |
| Drones | `DRONE` implied `NO_SELECT` in Generals' code | `NO_SELECT` written into the drones' kinds (`generals-edits.ini`) |
| Airfields | `AIRFIELD` | `FS_AIRFIELD`, Zero Hour's name of it |
| Art and sounds | Generals' own textures, models and sounds | The same: `mod.ini` puts Generals' Textures, W3D, Audio, Speech and Patch archives over Zero Hour's (`Over`), whose 524 textures, 96 models and some sounds of the same names are other versions, and hides the UI atlases of Zero Hour's language archives, laid out otherwise (`HideInArchive`): the cameos, portraits and icons are Generals' again. Zero Hour's windows and string table stay |
| General's promotions | Generals' window of promotions (a dark box with a gold border, the rank in its text); the bar of the general's powers on the right while there is a Command Center | The same: Generals' window (`Over` of Window/GeneralsExpPoints.wnd), and the rules show the bar and the rank (`ControlBar`, GameRules.h); Zero Hour's code shows the bar only for powers with ShortcutPower, which Generals' have not |
| Particle turns | `AngleX`, `AngleY`, `AngularRateX`, `AngularRateY` read, drawn by none | Taken out (`generals-edits.ini`): no change on screen |

## Still otherwise

| Area | Retail Generals | Here |
|---|---|---|
| Start money | `InitialCreditsMin`, `InitialCreditsMax` of `Multiplayer.ini` | Not fields of Zero Hour: the lobby's start money applies (as wanted) |
| Pathfinding | Generals 1.08's pathfinder (`RTS_GENERALS && RETAIL_COMPATIBLE_PATHFINDING` in `Core/.../AIPathfind.cpp`, `PathfindZoneManager.cpp`, `PathfindLayer.cpp`) | Zero Hour's: zones updated for the cells that change rather than all again, a path expanded around friendly units at its start, impassable goals refused, no path through a unit busy with an ability (Zero Hour 1.01's fix of the Black Lotus), the bounds of objects in the air in the map. Units path somewhat differently in crowds and around buildings; see below |
| Map names | `displayName` of `Maps\MapCache.ini` | Zero Hour's cache has a label instead: the lobby names Generals' maps by their folders |
| Folder of the user data | `UserDataLeafName` of `GameData.ini` | Zero Hour's folder |

## Generals' pathfinder: what it would take

The code is there, compiled only for Generals: 38 `#if RTS_GENERALS` branches, about 500 lines, in the pathfinder's three
files (AIPathfind.cpp 26 branches and 330 lines, PathfindZoneManager.cpp 7 and 130, PathfindLayer.cpp 5 and 50). Turning
them into run-time branches of the rules:

- Work: each `#if` becomes an `if (GameRules::generals())` with both bodies compiled in the Zero Hour build; some branches
  differ in what they keep (the zone manager's frame of recalculation, the cells marked), so both states must exist.
  About two days, with the det4 of Zero Hour and two runs each of Generals' G1/G2 to check.
- Risk: the hottest code of the server. Zero Hour, the Community Patch and the mods take the else-branches, so their CRCs
  stay, but a slip there changes every game. The server's own changes of the pathfinder (pathSearch=fast, the cell
  verdicts, the deterministic counts) were made on Zero Hour's branches only and would need checking against Generals'.
- Cost while playing: Generals' zones are calculated again whole after each change of the map (a building placed or
  gone), Zero Hour's only around it; in big battles that is more time a frame on the server.
- Gain: paths as retail Generals found them, in crowds and around buildings. The units, their speeds and their weapons are
  Generals' already.

Not done: worth it only if players miss Generals' pathing; the rest of the game is Generals'.
