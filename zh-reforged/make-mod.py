#!/usr/bin/env python3
"""The mod folder of Zero Hour Reforged on the Commanders Online engine (README.md):

    python3 -I make-mod.py <out folder> <clone of CnCGeneralsZH-Reforged>

It writes into the out folder (replaced if it exists):

    mod.ini               as it is here
    ZHReforgedData.big    the INI files of the fork that make its balance, fixes and talents, with what our engine does not
                          have taken out (below); its effects; the strings they name; the pictures of the talents and of
                          the smoke and the fire
    CREDITS.txt, LICENSE.txt  whose work it is, and its license; both are in the archive too

The fork is a whole engine of its own. What it changes in the rules of the game is in the *Reforged.ini files of its data
folder, each read after the game's file of the same name; our engine reads them the same way (the keys Patch and Add of
mod.ini). Left out: its modes (Apocalypse, Direct Strike, King of the Hill, Small Map), menus and HUD, skins, videos, the
announcer, what its renderer adds to the effects (the edges of the fire, the bent air, the soft smoke), the parts that show
bought powers on buildings and the models that break apart (both draw models the repository does not hold).
"""
import os
import re
import shutil
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = "ZHReforgedData.big"
CRLF = "\r\n"
OUT_INI = "Data\\INI\\ZHReforged\\"

# The parts of a file to leave out: from the line that starts with the first text up to the line that starts with the second
# (None: the end of the file).
CUT = {
    "BalanceReforged.ini": [("; Building powers (docs/plans/BUILDING-POWERS.md", "; ---- GLA late-game economy balance")],
    "FixesReforged.ini": [
        ("; The GLA Command Center breaks apart", "; The Stealth General's Saboteur walked up to"),
        ("; ==== Lane War ====", "; ---- USA Humvee destroyed (RUBBLE) model fix"),
    ],
    "ScienceReforged.ini": [("; Building powers (docs/plans/BUILDING-POWERS.md", None)],
    "CommandSetReforged.ini": [
        ("; Force Attack: the bar button", "; Orders that borrowed another order's cursor"),
        ("; Orders that borrowed another order's cursor", "; ==== China Command Centers after Mines"),
        ("; Small Map's derrick", None),
    ],
}
# Whole blocks to leave out: (file, pattern of the block's first line).
CUT_BLOCKS = [
    ("UpgradeReforged.ini", r"Upgrade Upgrade_PowerProp_"),
    ("WeaponReforged.ini", r"Weapon LaneWar"),
    ("ParticleSystemReforged.ini", r"ParticleSystem ZB"),
    # Rings and clouds of bent air under a name that our engine reads as a texture: they would be dark squares.
    ("ParticleSystemReforged.ini", r"ParticleSystem Reforged(HeatRing|BarrelHeat)"),
]
# Lines our engine has no field for, or that name what is left out.
CUT_LINES = [
    r"\s+GrantsUpgrade\s*=\s*Upgrade_PowerProp_",
    r"\s+ReplaceTexture\s*=",
    r"\s+(FireLook|SoftSmoke|ExplosionDebrisTrail|MuzzleFlash|ClassicLook|HeatHaze)\s*=",
]
# Blocks inside a block that our engine has not.
CUT_INNER = [r"\s+ScreenDistortion\s*$"]
# Blocks inside a block that name what is left out, by a line of theirs.
CUT_INNER_WITH = [(r"\s+ParticleSystem\s*$", r"\s+Name\s*=\s*ReforgedHeatRing")]
# Modules that draw what the repository does not hold.
CUT_MODULES = [r"W3DFractureDraw\s", r"SubObjectsUpgrade\s+ModuleTag_PowerProp_"]

FILES = [
    "ScienceReforged.ini", "RankReforged.ini", "PlayerTemplateReforged.ini", "WeaponReforged.ini", "ObjectCreationListReforged.ini",
    "SpecialPowerReforged.ini", "BalanceReforged.ini", "FixesReforged.ini", "TalentsReforged.ini", "UpgradeReforged.ini",
    "CommandSetReforged.ini", "FXListReforged.ini", "ParticleSystemReforged.ini",
]
TALENT_ART = ["ReforgedHudAmericaTalents", "ReforgedHudChinaTalents", "ReforgedHudGlaTalents"]


def die(what):
    sys.exit("make-mod.py: " + what)


def write_big(path, files):
    names = [n.replace("/", "\\").encode("latin-1") for n, _ in files]
    header_size = 16 + sum(8 + len(n) + 1 for n in names) + 8
    total = header_size + sum(len(d) for _, d in files)
    with open(path, "wb") as out:
        out.write(b"BIGF" + struct.pack("<I", total) + struct.pack(">II", len(files), header_size))
        at = header_size
        for name, (_, data) in zip(names, files):
            out.write(struct.pack(">II", at, len(data)) + name + b"\0")
            at += len(data)
        out.write(b"L253\0\0\0\0")
        for _, data in files:
            out.write(data)


def code(line):
    return line.split(";")[0].rstrip()


def cut_parts(name, lines):
    for start, stop in CUT.get(name, []):
        first = [i for i, l in enumerate(lines) if l.startswith(start)]
        if len(first) != 1:
            die("%s: %d lines start with '%s'" % (name, len(first), start))
        last = len(lines)
        if stop is not None:
            ends = [i for i, l in enumerate(lines) if l.startswith(stop) and i > first[0]]
            if not ends:
                die("%s: no line starts with '%s'" % (name, stop))
            last = ends[0]
        del lines[first[0]:last]
    return lines


def top_blocks(name, lines):
    """The blocks of a file, each a list of its lines without comments and empty ones."""
    out, block = [], None
    for number, line in enumerate(lines, 1):
        text = code(line)
        if not text:
            continue
        if block is None:
            if text[0] in " \t":
                die("%s: '%s' (line %d after the cuts) is in no block" % (name, text, number))
            block = [text]
        else:
            block.append(text)
            if text.lower() == "end":
                out.append(block)
                block = None
    if block:
        die("%s: the block '%s' has no End" % (name, block[0]))
    return out


def indent(text):
    return len(text) - len(text.lstrip())


def inner_end(block, start):
    """The index of the End of the block inside that starts at the line."""
    for i in range(start + 1, len(block)):
        if indent(block[i]) == indent(block[start]) and block[i].strip().lower() == "end":
            return i
    die("'%s' in '%s' has no End" % (block[start].strip(), block[0]))


def clean(block):
    out, i = [block[0]], 1
    while i < len(block):
        line = block[i]
        if any(re.match(p, line) for p in CUT_INNER):
            i = inner_end(block, i) + 1
            continue
        named = next((q for p, q in CUT_INNER_WITH if re.match(p, line)), None)
        if named:
            # Nothing is inside these, and the indent of their End is not always theirs.
            end = next(j for j in range(i + 1, len(block)) if block[j].strip().lower() == "end")
            if any(re.match(named, l) for l in block[i + 1:end]):
                i = end + 1
                continue
        if re.match(r"\s+(AddModule|ReplaceModule)\b", line):
            end = inner_end(block, i)
            module = next((l for l in block[i + 1:end] if "=" in l), "")
            if any(re.search(p, module) for p in CUT_MODULES):
                if line.split()[0] == "ReplaceModule":
                    die("'%s' in '%s' replaces a module with one that is left out" % (line.strip(), block[0]))
                i = end + 1
                continue
        if not any(re.match(p, line) for p in CUT_LINES):
            out.append(line)
        i += 1
    return out


def block_name(block):
    parts = block[0].split()
    return parts[1] if len(parts) > 1 else ""


def strings(path, labels):
    """The blocks of a .str file whose labels are named."""
    out, label, block = [], None, []
    with open(path, encoding="utf-8", errors="strict") as text:
        for line in text.read().replace("\r", "").split("\n"):
            if label is None:
                if re.match(r"[A-Za-z]\w*:\S+\s*$", line):
                    label, block = line.strip(), [line.strip()]
                continue
            block.append(line)
            if line.strip().upper() == "END":
                if label.lower() in labels:
                    out.append((label, block))
                label = None
    return out


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    out, fork = (os.path.abspath(p) for p in sys.argv[1:])
    data = os.path.join(fork, "GeneralsMD", "Code", "Data")
    if not os.path.isdir(data):
        die("the second folder is to be a clone of the fork")

    made = {}
    for name in FILES:
        with open(os.path.join(data, "INI", name), encoding="latin-1") as text:
            lines = text.read().replace("\r", "").split("\n")
        blocks = [b for b in top_blocks(name, cut_parts(name, lines))
                  if not any(name == f and re.match(p, b[0]) for f, p in CUT_BLOCKS)]
        # A block that only added what is left out has nothing to say. ObjectReskin says it all in its first line.
        blocks = [b for b in map(clean, blocks) if len(b) > 2 or b[0].startswith("ObjectReskin")]
        made[name] = blocks
        print("%-32s %5d blocks" % (name, len(blocks)))

    files = [(OUT_INI + name.replace("Reforged", ""), ("; Zero Hour Reforged, CREDITS.txt" + CRLF + CRLF
              + CRLF.join(CRLF.join(b) + CRLF for b in blocks)).encode("latin-1")) for name, blocks in made.items()]

    labels = {l.lower() for blocks in made.values() for b in blocks for line in b
              for l in re.findall(r"\b[A-Za-z]+:[A-Za-z_]\w*", line)}
    labels |= {block_name(b).replace("SCIENCE_", "SCIENCE:").lower() + "short" for b in made["ScienceReforged.ini"]}
    labels.add("gui:talents")
    # The title of the window of the sciences names the rank by itself (ControlBar.cpp).
    labels |= {f"science:rank{rank}" for rank in range(6, 11)}
    kept = strings(os.path.join(data, "Patch.str"), labels)
    print("%-32s %5d strings" % ("Patch.str", len(kept)))
    files.append(("Data\\ZHReforged.str", CRLF.join(CRLF.join(b) + CRLF for _, b in kept).encode("utf-8")))

    for sheet in TALENT_ART:
        with open(os.path.join(data, "INI", "MappedImages", "HandCreated", sheet + ".ini"), "rb") as f:
            files.append(("Data\\INI\\MappedImages\\HandCreated\\" + sheet + ".ini", f.read()))
        with open(os.path.join(data, "Art", "Textures", sheet + ".dds"), "rb") as f:
            files.append(("Art\\Textures\\" + sheet + ".dds", f.read()))

    # The pictures of the effects that the fork made; the others are the game's.
    asked = {m.group(1) for b in made["ParticleSystemReforged.ini"] for l in b for m in [re.match(r"\s+ParticleName\s*=\s*(\w+)\.", l)] if m}
    for texture in sorted(asked, key=str.lower):
        for end in (".dds", ".tga"):
            path = os.path.join(data, "Art", "Textures", texture + end)
            if os.path.exists(path):
                with open(path, "rb") as f:
                    files.append(("Art\\Textures\\" + texture + end, f.read()))
                print("%-32s %5.1f MB" % (texture + end, len(files[-1][1]) / 1e6))
                break

    # The license and the credits go wherever the data go.
    for name, path in (("CREDITS.txt", os.path.join(HERE, "CREDITS.txt")), ("LICENSE.txt", os.path.join(fork, "LICENSE.md"))):
        with open(path, "rb") as f:
            files.append(("Data\\ZHReforged\\" + name, f.read()))

    if os.path.exists(out):
        if not os.path.exists(os.path.join(out, "mod.ini")):
            die(out + " exists and is no mod folder")
        shutil.rmtree(out)
    os.makedirs(out)
    write_big(os.path.join(out, ARCHIVE), files)
    for name in ("mod.ini", "CREDITS.txt"):
        shutil.copy(os.path.join(HERE, name), out)
    shutil.copy(os.path.join(fork, "LICENSE.md"), os.path.join(out, "LICENSE.txt"))
    print("%s: %d files, %.1f MB" % (os.path.join(out, ARCHIVE), len(files), sum(len(d) for _, d in files) / 1e6))


main()
