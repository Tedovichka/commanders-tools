#!/usr/bin/env python3
"""The archives of the mod Zero Hour Remastered: what its client mounts beside the game.

Usage: make-mod.py <tree of the client> <folder of the Community Patch's archives> <output folder>

Its own order (ArchiveFileSystem::mountDataPacks), the first wins: the INI of the Community Patch, the data pack of Generals
Online (GenOnline/data: menus, fonts, cursors, controls, twelve colours), the game. The pack here has no file that the INI
of the Community Patch has too, so the order of the archives says nothing.
"""
import os
import struct
import subprocess
import sys
import tempfile


def table(path):
    """The files of an archive as {path in lower case: (path, offset, size)}."""
    out = {}
    with open(path, "rb") as f:
        head = f.read(16)
        assert head[:4] in (b"BIGF", b"BIG4"), path
        count, start = struct.unpack(">II", head[8:16])
        data = f.read(start - 16)
    at = 0
    for _ in range(count):
        offset, size = struct.unpack(">II", data[at:at + 8])
        end = data.index(b"\0", at + 8)
        name = data[at + 8:end].decode("latin1")
        out[name.lower().replace("/", "\\")] = (name, offset, size)
        at = end + 1
    return out


def pack(files, out):
    names = [name.encode("latin1") + b"\0" for name, _ in files]
    header = 16 + sum(8 + len(n) for n in names)
    index, offset = b"", header
    for (_, full), name in zip(files, names):
        size = os.path.getsize(full)
        index += struct.pack(">II", offset, size) + name
        offset += size
    with open(out, "wb") as f:
        f.write(b"BIGF" + struct.pack("<I", offset) + struct.pack(">II", len(files), header) + index)
        for _, full in files:
            with open(full, "rb") as g:
                f.write(g.read())


def main():
    tree, patch, out = sys.argv[1:4]
    os.makedirs(out, exist_ok=True)
    ini = "600_900_SuperPatch_CoreINI.big"
    patched = table(os.path.join(patch, ini))
    found = {}
    for root in (os.path.join(tree, "GenOnline/data/core"), os.path.join(tree, "GenOnline/data/zerohour")):
        for folder, _, names in os.walk(root):
            for name in names:
                full = os.path.join(folder, name)
                rel = os.path.relpath(full, root).replace("/", "\\")
                found[rel.lower()] = (rel, full)
    both = sorted(k for k in found if k in patched)
    print("%d files of the pack, %d of them the Community Patch's own: %s" % (len(found), len(both), ", ".join(both)))
    files = [found[k] for k in sorted(found) if k not in patched]
    # The pictures of the grass, which its releases have in a folder beside the game.
    files += [("Art\\Textures\\" + name, os.path.join(tree, "tools/grass/out", name)) for name in ("ZHR_GrassAtlas.dds", "ZHR_GrassAtlas_N.dds")]
    # What the engine paints in code with threads, which a page has not: painted here once (web/tool/bake.cpp).
    with tempfile.TemporaryDirectory() as work:
        tool = os.path.join(work, "bake")
        subprocess.run(["c++", "-O2", "-std=c++20", "-I", os.path.join(tree, "GeneralsMD/Code/GameEngineDevice/Include"),
                        os.path.join(tree, "web/tool/bake.cpp"), "-lz", "-o", tool], check=True)
        baked = os.path.join(work, "baked")
        os.mkdir(baked)
        subprocess.run([tool, baked], check=True)
        files += [("Art\\Baked\\" + name, os.path.join(baked, name)) for name in sorted(os.listdir(baked))]
        pack(files, os.path.join(out, "zh-remastered-data.big"))


main()
