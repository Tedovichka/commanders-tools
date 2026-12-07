#!/usr/bin/env python3
"""Packs the folder of a kit into a .tar.xz the way tools/make-kits.sh does: sorted, without owners.

  pack.py <folder> <archive>

The tar goes through xz with a thread on each core (-T0): the 1.41 GB of a mod took 9 minutes on one thread with
Python's lzma at 9e. Without an xz program it packs as before, with lzma on one thread.
"""
import lzma
import os
import shutil
import subprocess
import sys
import tarfile

server, server_out = sys.argv[1:3]


def plain(info):
    """Without the user and group of the machine that packs."""
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    return info


def add_all(archive):
    for folder, folders, names in os.walk(server):
        folders.sort()
        relative = os.path.relpath(folder, server)
        if relative != ".":
            archive.add(folder, relative, recursive=False, filter=plain)
        for name in sorted(names):
            path = os.path.join(folder, name)
            archive.add(path, os.path.normpath(os.path.join(relative, name)), filter=plain)


# KIT_XZ, the level of xz (9 by default): a kit of the test stands only, with every mod (some 10 GB), packs in minutes
# at 1 instead of the half hour at 9; a kit to deploy keeps 9.
level = os.environ.get("KIT_XZ", "0")
if level not in [str(n) for n in range(10)]:
    sys.exit(f"KIT_XZ={level}: a level of xz, 0 to 9")
xz = shutil.which("xz")
if xz:
    with open(server_out, "wb") as out:
        compressor = subprocess.Popen([xz, f"-{level}", "-T0", "-c"], stdin=subprocess.PIPE, stdout=out)
        with tarfile.open(fileobj=compressor.stdin, mode="w|", format=tarfile.PAX_FORMAT) as archive:
            add_all(archive)
        compressor.stdin.close()
        if compressor.wait() != 0:
            sys.exit(f"xz failed with {compressor.returncode}")
else:
    with tarfile.open(server_out, "w:xz", preset=int(level) | (lzma.PRESET_EXTREME if level == "9" else 0), format=tarfile.PAX_FORMAT) as archive:
        add_all(archive)
