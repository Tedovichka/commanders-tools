#!/usr/bin/env python3
"""The string table that a match of a mod runs on, for the suite's mod-<id> case (coord/games-mod.mjs):
  mod-strings.py <the kit's game/mods/<id>> <Zero Hour folder> > strings.json
The engine reads Data\\Generals.str when an archive holds one, else Data\\English\\Generals.csf (GameTextManager), the
mod's archives over the game's. The mod's are merged so that none shares a path (Lobby tools/mods/bigtool.py); of the
game folder's, the first in name order wins.
Out: {"file", "archive", "count", "labels": every label in lower case (the engine finds them ignoring case),
"probe": the middle and the last label of the file as written, which the engine holds once it has read it all}."""
import glob
import json
import os
import re
import struct
import sys

STR = 'data\\generals.str'
CSF = 'data\\english\\generals.csf'


def entries(path):
    """{lower-case name: (offset, size)} of a BIG archive."""
    with open(path, 'rb') as f:
        head = f.read(16)
        if head[:4] not in (b'BIGF', b'BIG4'):
            return {}
        count = struct.unpack('>I', head[8:12])[0]
        found = {}
        for _ in range(count):
            offset, size = struct.unpack('>II', f.read(8))
            name = b''
            while (c := f.read(1)) not in (b'\0', b''):
                name += c
            found.setdefault(name.decode('latin-1').lower().replace('/', '\\'), (offset, size))
        return found


def read(path, at):
    with open(path, 'rb') as f:
        f.seek(at[0])
        return f.read(at[1])


WS = b' \t\n\v\f\r'


def str_labels(data):
    """Labels of a .str in file order, as GameTextManager::parseStringFile keeps them (Lobby tools/mods/labels.py
    str_table): a label is any line but a blank or // one; its string starts at a line that starts with a quote and runs
    to the next quote no backslash escapes, over lines; only a line that is END ends the block (a block commented out
    with ; runs on into the next one, whose label is lost)."""
    pos, size = 0, len(data)

    def line():
        nonlocal pos
        if pos >= size:
            return None
        end = data.find(b'\n', pos)
        end = size if end < 0 else end
        out, pos = data[pos:end], end + 1
        return out

    labels = []
    while (label := line()) is not None:
        label = label.strip(WS)
        if not label or label.startswith(b'//'):
            continue
        labels.append(label.decode('latin-1'))
        while (body := line()) is not None:
            body = body.strip(WS)
            if body.startswith(b'"'):
                rest = body[1:] + b'\n'
                slash, closed = False, False
                for src, start in ((rest, 0), (data, pos)):
                    i = start
                    while i < len(src):
                        ch = src[i]
                        i += 1
                        if ch == 10:
                            slash = False
                        elif ch == 92:
                            slash = not slash
                        elif ch == 34 and not slash:
                            closed = True
                            break
                        else:
                            slash = False
                    if closed:
                        break
                if not closed:
                    return labels
                if src is data:
                    end = data.find(b'\n', i)
                    pos = size if end < 0 else end + 1
            elif body.lower() == b'end':
                break
    return labels


def csf_labels(data):
    if data[:4] != b' FSC':
        raise ValueError('not a CSF')
    count = struct.unpack('<I', data[8:12])[0]
    pos = 24
    labels = []
    for _ in range(count):
        if data[pos:pos + 4] != b' LBL':
            raise ValueError(f'bad label at {pos}')
        strings, length = struct.unpack('<II', data[pos + 4:pos + 12])
        labels.append(data[pos + 12:pos + 12 + length].decode('latin-1'))
        pos += 12 + length
        for _ in range(strings):
            kind = data[pos:pos + 4]
            n = struct.unpack('<I', data[pos + 4:pos + 8])[0]
            pos += 8 + 2 * n
            if kind == b'WRTS':
                pos += 4 + struct.unpack('<I', data[pos:pos + 4])[0]
    return labels


def main(mod, zh):
    mod_archives = sorted(glob.glob(os.path.join(mod, '**', '*.big'), recursive=True), key=str.lower, reverse=True)
    game_archives = sorted(glob.glob(os.path.join(zh, '*.big')), key=lambda p: os.path.basename(p).lower())
    tables = [(path, entries(path)) for path in mod_archives + game_archives]
    for name, parse in ((STR, str_labels), (CSF, csf_labels)):
        for path, files in tables:
            if name in files:
                labels = parse(read(path, files[name]))
                probe = [labels[len(labels) // 2], labels[-1]] if labels else []
                json.dump({'file': name, 'archive': os.path.basename(path), 'count': len(labels),
                           'labels': sorted({l.lower() for l in labels}), 'probe': probe}, sys.stdout)
                return 0
    sys.exit(f'no {STR} nor {CSF} in the archives of {mod} and {zh}')


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:3]))
