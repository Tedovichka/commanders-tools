#!/usr/bin/env python3
"""The mod folder of C&C Generals on the Zero Hour engine (README.md):

    make-mod.py <out folder> <Zero Hour folder>

It writes into the out folder (replaced if it exists):

    mod.ini                       as it is here
    generals-edits.ini            as it is here: the edits of Generals' INI files that the engine applies as it reads them
    generals-death-sounds.ini     edits made from the player's files (below)
    GeneralsOnZH.big              the INI files of ini/ (our own), and the two files made from the player's files (below)

Generals played the death sound of an object (its SoundDie, SoundDieFire when it burned, SoundDieToxin when poisoned,
SoundDie when the other is none) in Object::onDie; Zero Hour's engine has no such fields and plays the sounds of death
effects. So each object of Generals with a death sound gets death modules of Zero Hour that play it (FXListDie, each for
the deaths Generals played it at) through generals-death-sounds.ini, and the effects they play, one a sound, go into
Data\\INI\\FXList\\GeneralsDeathSounds.ini. A sound that no INI defines (NoSound) is none, as Generals' isValidAudioEvent
had it.

Generals said "superweapon launched" to every player; Zero Hour has a message each for one's own, an ally's and an
enemy's. generals-edits.ini names Generals' message the enemy's; Data\\INI\\Eva\\GeneralsSuperweaponLaunched.ini gives the
own and the ally ones the same words.

These two are made from the Generals files of the Zero Hour folder (ZH_Generals of Steam, or a Generals folder beside
it), the player's own: run on the build host's folder, which is the players' (the data checksum compares them).
"""
import os
import re
import shutil
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = "GeneralsOnZH.big"
DEATH_SOUND_EDITS = "generals-death-sounds.ini"
FX_FILE = "Data\\INI\\FXList\\GeneralsDeathSounds.ini"
EVA_FILE = "Data\\INI\\Eva\\GeneralsSuperweaponLaunched.ini"
CRLF = "\r\n"
# The modules of the Zero Hour engine with a die interface (their getInterfaceMask, through their bases, has
# MODULEINTERFACE_DIE: GeneralsMD/Code/GameEngine/Include/GameLogic/Module). The first such module of an object takes
# away the ones it copied from DefaultThingTemplate (ModuleInfo::clearCopiedFromDefaultEntries), whose DestroyDie makes a
# dead object go: an object that has none of its own keeps that DestroyDie, so with a death sound it gets one of ours.
DIE_MODULES = {m.lower() for m in """
    BattleBusSlowDeathBehavior BridgeBehavior BridgeTowerBehavior BunkerBusterBehavior CaveContain CreateCrateDie
    CreateObjectDie CrushDie DamDie DestroyDie EjectPilotDie FXListDie FireWeaponWhenDeadBehavior FlightDeckBehavior
    GarrisonContain GenerateMinefieldBehavior HealContain HelicopterSlowDeathBehavior HelixContain InstantDeathBehavior
    InternetHackContain JetSlowDeathBehavior KeepObjectDie MinefieldBehavior MobNexusContain NeutronBlastBehavior
    NeutronMissileSlowDeathBehavior NeutronMissileUpdate OpenContain OverlordContain POWTruckBehavior ParachuteContain
    ParkingPlaceBehavior PrisonBehavior ProductionUpdate PropagandaCenterBehavior PropagandaTowerBehavior
    RailedTransportContain RebuildHoleBehavior RebuildHoleExposeDie RiderChangeContain SlowDeathBehavior SpawnBehavior
    SpecialPowerCompletionDie StructureCollapseUpdate StructureToppleUpdate TechBuildingBehavior TransportContain
    TunnelContain UpgradeDie""".split()}


def write_big(path, files):
    """files: (name in the archive, bytes), in the order given. BIGF as EA's archives have it, "L253" after the index."""
    names = [n.replace("/", "\\").encode("latin-1") for n, _ in files]
    header_size = 16 + sum(8 + len(n) + 1 for n in names) + 8
    total = header_size + sum(len(d) for _, d in files)
    with open(path, "wb") as out:
        out.write(b"BIGF" + struct.pack("<I", total) + struct.pack(">II", len(files), header_size))
        offset = header_size
        for n, (_, data) in zip(names, files):
            out.write(struct.pack(">II", offset, len(data)) + n + b"\0")
            offset += len(data)
        out.write(b"L253" + b"\0" * 4)
        for _, data in files:
            out.write(data)


def read_big(path):
    """name (as in the archive) -> bytes, of a BIGF archive."""
    files = {}
    with open(path, "rb") as f:
        head = f.read(16)
        if head[:4] not in (b"BIGF", b"BIG4"):
            sys.exit(f"{path} is no BIG archive")
        count = struct.unpack(">I", head[8:12])[0]
        index = []
        for _ in range(count):
            offset, size = struct.unpack(">II", f.read(8))
            name = b""
            while (c := f.read(1)) not in (b"\0", b""):
                name += c
            index.append((name.decode("latin-1"), offset, size))
        for name, offset, size in index:
            f.seek(offset)
            files[name] = f.read(size)
    return files


def generals_folder(zero_hour):
    """The folder of Generals' archives, as the engine finds it: ZH_Generals of Steam, else a Generals folder beside."""
    for folder in (os.path.join(zero_hour, "ZH_Generals"),
                   os.path.join(os.path.dirname(os.path.abspath(zero_hour)), "Command and Conquer Generals")):
        if os.path.isfile(os.path.join(folder, "INI.big")):
            return folder
    sys.exit(f"no archives of Generals (INI.big) in {zero_hour}/ZH_Generals or beside it")


def ini_files(generals):
    """Generals' INI files, path key (lower case, backslashes) -> (path as in the archive, text)."""
    out = {}
    for name, data in read_big(os.path.join(generals, "INI.big")).items():
        k = name.replace("/", "\\").lower()
        if k.startswith("data\\ini\\") and k.endswith(".ini"):
            out[k] = (name.replace("/", "\\"), data.decode("latin-1"))
    return out


def code_of(line):
    return line.split(";", 1)[0].rstrip("\r\n")


def audio_events(files):
    """The names of the audio events that the INI files define (as TheAudio knows them), lower case."""
    names = set()
    for k, (_, text) in files.items():
        for line in text.splitlines():
            m = re.match(r"(AudioEvent|DialogEvent|MusicTrack)\s+(\S+)", code_of(line))
            if m:
                names.add(m.group(2).lower())
    return names


def death_sounds(files, events):
    """(file, object, {SoundDie, SoundDieFire, SoundDieToxin: name}, whether it has a die module of its own) of each
    object of Generals with a death sound that an INI defines, in the order of the files and of the objects in them."""
    found = []
    for k in sorted(f for f in files if f.startswith("data\\ini\\object\\")):
        path, text = files[k]
        current, sounds, dies = None, {}, False
        for line in text.splitlines() + ["ObjectReskin END_OF_FILE"]:
            code = code_of(line)
            # A block of the top level: an object, or a reskin (which copies its object's modules, death sounds and all).
            header = re.match(r"(Object|ObjectReskin)\s+(\S+)", code)
            if header:
                if current and sounds:
                    found.append((path, current, sounds, dies))
                current, sounds, dies = (header.group(2) if header.group(1) == "Object" else None), {}, False
                continue
            module = re.match(r"\s*Behavior\s*=\s*(\w+)", code)
            if module and module.group(1).lower() in DIE_MODULES:
                dies = True
            m = re.match(r"\s*(SoundDie|SoundDieFire|SoundDieToxin)\s*=\s*(\S+)", code)
            if m and current and m.group(1) not in sounds and m.group(2).lower() in events:
                sounds[m.group(1)] = m.group(2)
    return found


def death_sound_parts(found):
    """The edits that give each object its death modules, and the FX lists they play."""
    edits = ["; Made by make-mod.py from the player's Generals files: the death sounds of Generals as death modules of Zero",
             "; Hour (FXListDie), each for the deaths Generals played it at (Object::onDie of Generals). Edits of",
             "; Core/GameEngine/Include/Common/INIEdits.h of the engine.", ""]
    effects = set()
    for path, name, sounds, dies in found:
        modules = []
        generic, fire, toxin = sounds.get("SoundDie"), sounds.get("SoundDieFire"), sounds.get("SoundDieToxin")
        if generic:
            but = (" -BURNED" if fire else "") + (" -POISONED -POISONED_BETA" if toxin else "")
            modules.append(("ModuleTag_GeneralsDeathSound", generic, "ALL" + but))
        if fire:
            modules.append(("ModuleTag_GeneralsDeathSoundFire", fire, "NONE +BURNED"))
        if toxin:
            modules.append(("ModuleTag_GeneralsDeathSoundToxin", toxin, "NONE +POISONED +POISONED_BETA"))
        if not modules:
            continue
        edits.append(f"[{path} | Object {name}]")
        if not dies:
            # Its DestroyDie of DefaultThingTemplate, which ours would take away.
            edits += ["insert Behavior = DestroyDie ModuleTag_GeneralsDestroyDie", "insert End"]
        for tag, sound, deaths in modules:
            effects.add(sound)
            edits += [f"insert Behavior = FXListDie {tag}", f"insert   DeathFX = FX_GeneralsDeath_{sound}",
                      f"insert   DeathTypes = {deaths}", "insert End"]
        edits.append("")
    fx = ["; Made by make-mod.py from the player's Generals files: one effect a death sound of Generals, which the death",
          "; modules of generals-death-sounds.ini play.", ""]
    for sound in sorted(effects, key=str.lower):
        fx += [f"FXList FX_GeneralsDeath_{sound}", "  Sound", f"    Name = {sound}", "  End", "End", ""]
    return edits, fx


def eva_launched(files):
    """Generals' messages of a launched superweapon, as Zero Hour's own and ally ones."""
    text = files.get("data\\ini\\eva.ini", ("", ""))[1]
    out = ["; Made by make-mod.py from the player's Generals files: Generals said these to every player; Zero Hour has a",
           "; message each for one's own, an ally's and an enemy's superweapon (the enemy's: generals-edits.ini).", ""]
    block, name, count = [], None, 0
    for line in text.splitlines():
        code = code_of(line)
        m = re.match(r"EvaEvent\s+SuperweaponLaunched_(\S+)", code)
        if m:
            name, block = m.group(1), []
            continue
        if name is None:
            continue
        if code.strip().lower() == "end" and not line.startswith(" "):
            for who in ("Own", "Ally"):
                out += [f"EvaEvent SuperweaponLaunched_{who}_{name}"] + block + ["End", ""]
                count += 1
            name = None
            continue
        block.append(line.rstrip("\r\n"))
    return out, count


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    out = os.path.abspath(sys.argv[1])
    files = ini_files(generals_folder(sys.argv[2]))
    events = audio_events(files)
    found = death_sounds(files, events)
    edits, fx = death_sound_parts(found)
    eva, launched = eva_launched(files)
    if not found or not launched:
        sys.exit(f"{len(found)} objects with death sounds and {launched} messages of launches: not Generals' files?")

    if os.path.exists(out):
        shutil.rmtree(out)
    os.makedirs(out)
    for name in ("mod.ini", "generals-edits.ini"):
        shutil.copyfile(os.path.join(HERE, name), os.path.join(out, name))
    with open(os.path.join(out, DEATH_SOUND_EDITS), "w", encoding="latin-1", newline="") as f:
        f.write(CRLF.join(edits) + CRLF)

    archive = [(FX_FILE, (CRLF.join(fx) + CRLF).encode("latin-1")), (EVA_FILE, (CRLF.join(eva) + CRLF).encode("latin-1"))]
    root = os.path.join(HERE, "ini")
    for folder, _, names in os.walk(root):
        for name in names:
            if name.startswith("."):
                continue
            path = os.path.join(folder, name)
            with open(path, "rb") as f:
                archive.append((os.path.relpath(path, root).replace("/", "\\"), f.read()))
    archive.sort(key=lambda f: f[0].lower())
    write_big(os.path.join(out, ARCHIVE), archive)
    for name, data in archive:
        print(f"{ARCHIVE}: {name} ({len(data)} bytes)")
    print(f"{DEATH_SOUND_EDITS}: {len(found)} objects ({sum(1 for f in found if not f[3])} with the DestroyDie of the "
          f"default), {sum(len(f[2]) for f in found)} death sounds; "
          f"{launched} messages of launches")
    print(f"{out}: mod.ini, generals-edits.ini, {DEATH_SOUND_EDITS}, {ARCHIVE} ({len(archive)} files)")


if __name__ == "__main__":
    main()
