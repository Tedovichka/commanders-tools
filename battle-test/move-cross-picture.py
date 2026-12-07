#!/usr/bin/env python3
"""A picture of move-cross.sh runs over the map: the heightmap of map-survey.py (cliffs red), the way of every unit from
its move order on, where it ended, and the goals. One panel a run, one under the other.

  move-cross-picture.py <heightmap.png> <border> <out.svg> <run dir>[:<title>]... [--box x0,y0,x1,y1] [--margin 150]
                        [--scale 4] [--legend <text>]

The heightmap is map-survey.py --heights of the map of the runs (rows of RGB with filter 0, as it writes them); the
border is the one it prints. Transports orange, infantry cyan; a cross for each goal, a square for the command center.
Without --box the picture takes in every way, goal and start of the runs, with --margin world units around them.
"""
import argparse
import base64
import collections
import html
import os
import re
import struct
import textwrap
import zlib

parser = argparse.ArgumentParser()
parser.add_argument('heights')
parser.add_argument('border', type=int)
parser.add_argument('out')
parser.add_argument('runs', nargs='+')
parser.add_argument('--box', help='x0,y0,x1,y1 of the world; by default around the ways, the goals and the starts')
parser.add_argument('--margin', type=float, default=150)
parser.add_argument('--scale', type=int, default=4)
parser.add_argument('--transport', default='ChinaVehicleTroopCrawler')
parser.add_argument('--infantry', default='ChinaInfantryRedguard')
parser.add_argument('--legend', default='orange: transports, their ways and where they ended; cyan: infantry; crosses: the goals; '
                    'white square: the command center at the start; red: cliffs')
args = parser.parse_args()

# The heightmap: width, height and the rows as map-survey.py writes them.
data = open(args.heights, 'rb').read()
pos = 8
idat = b''
width = height = 0
while pos < len(data):
    length = struct.unpack('>I', data[pos:pos + 4])[0]
    kind = data[pos + 4:pos + 8]
    body = data[pos + 8:pos + 8 + length]
    if kind == b'IHDR':
        width, height = struct.unpack('>II', body[:8])
    elif kind == b'IDAT':
        idat += body
    pos += 12 + length
raw = zlib.decompress(idat)
stride = 1 + width * 3


def cell(x, y):
    """The column and the row of the picture of a world position."""
    return x / 10.0 + args.border, height - 1 - (y / 10.0 + args.border)


panels = []
for spec in args.runs:
    run, _, title = spec.partition(':')
    log = open(os.path.join(run, 'server.cfg.log'), errors='replace').read()
    goals = {}
    for name, gx, gy in re.findall(r'watch at \d+ s: \d+ of \d+ (\S+) of slot \d+ stand [\d.]+ to [\d.]+ from (-?[\d.]+) (-?[\d.]+)', log):
        goals.setdefault(name, (float(gx), float(gy)))
    first = re.search(r'watch at (\d+) s:', log)
    move_frame = int(first.group(1)) * 30 if first else 0
    ways = collections.defaultdict(list)
    kinds = {}
    with open(os.path.join(run, 'moves.txt')) as f:
        next(f)
        for line in f:
            p = line.split()
            if len(p) < 15 or p[2] not in (args.transport, args.infantry) or p[6] == '1' or int(p[0]) < move_frame:
                continue
            ways[int(p[1])].append((float(p[4]), float(p[5])))
            kinds[int(p[1])] = p[2]
    start = re.search(r'stand from its start at (-?\d+) (-?\d+)', log)
    panels.append((title or os.path.basename(run), goals, ways, kinds, start and (float(start.group(1)), float(start.group(2)))))

if args.box:
    x0, y0, x1, y1 = (float(v) for v in args.box.split(','))
else:
    points = []
    for _, goals, ways, _, start in panels:
        points += [p for way in ways.values() for p in way] + list(goals.values()) + ([start] if start else [])
    x0 = min(p[0] for p in points) - args.margin
    y0 = min(p[1] for p in points) - args.margin
    x1 = max(p[0] for p in points) + args.margin
    y1 = max(p[1] for p in points) + args.margin

c0, r1 = cell(x0, y0)
c1, r0 = cell(x1, y1)
# Inside the heightmap.
c0, c1 = max(0, int(c0)), min(width, int(c1) + 1)
r0, r1 = max(0, int(r0)), min(height, int(r1) + 1)
cw, ch = c1 - c0, r1 - r0
crop = bytearray()
for r in range(r0, r1):
    row = raw[r * stride + 1 + c0 * 3: r * stride + 1 + c1 * 3]
    # Darker, so that the ways stand out.
    crop += b'\0' + bytes(v * 3 // 5 for v in row)


def chunk(kind, payload):
    return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload) & 0xffffffff)


png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', cw, ch, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(bytes(crop), 9))
       + chunk(b'IEND', b''))
background = base64.b64encode(png).decode()
S = args.scale


def px(x, y):
    c, r = cell(x, y)
    return (c - c0) * S, (r - r0) * S


W, H = cw * S, ch * S
# Group B drawn thin and faint when it is infantry (many of them), as thick as group A when it is vehicles.
infantry_b = 'Infantry' in args.infantry
GAP = 16
TOP = 34
PANEL = TOP + H + GAP
legend = textwrap.wrap(args.legend, max(40, W // 7))
total = len(panels) * PANEL + 18 * len(legend) + 8
# A rectangle for the background: renderers like librsvg leave the background of the svg element itself transparent.
out = [f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{W}" height="{total}" '
       f'font-family="sans-serif">', f'<rect width="{W}" height="{total}" fill="#111"/>']
for n, (title, goals, ways, kinds, start) in enumerate(panels):
    oy = n * PANEL
    out.append(f'<text x="6" y="{oy + 22}" fill="#eee" font-size="17">{html.escape(title)}</text>')
    out.append(f'<g transform="translate(0,{oy + TOP})">')
    out.append(f'<image width="{W}" height="{H}" image-rendering="pixelated" xlink:href="data:image/png;base64,{background}"/>')
    for uid, way in ways.items():
        colour = '#ff9f1a' if kinds[uid] == args.transport else '#3fd0ff'
        thick = kinds[uid] == args.transport or not infantry_b
        points = ' '.join('%.1f,%.1f' % px(x, y) for x, y in way)
        out.append(f'<polyline points="{points}" fill="none" stroke="{colour}" stroke-width="{2 if thick else 1}" stroke-opacity="{0.9 if thick else 0.35}"/>')
    for uid, way in ways.items():
        x, y = px(*way[-1])
        colour = '#ff9f1a' if kinds[uid] == args.transport else '#3fd0ff'
        r = 4 if kinds[uid] == args.transport or not infantry_b else 2.2
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" fill="{colour}" stroke="#000" stroke-width="0.6"/>')
    for name, (gx, gy) in goals.items():
        x, y = px(gx, gy)
        colour = '#ff9f1a' if name == args.transport else '#3fd0ff'
        out.append(f'<path d="M{x - 9},{y - 9}L{x + 9},{y + 9}M{x - 9},{y + 9}L{x + 9},{y - 9}" stroke="{colour}" stroke-width="3"/>')
        out.append(f'<circle cx="{x}" cy="{y}" r="12" fill="none" stroke="#fff" stroke-width="1.5"/>')
    if start:
        x, y = px(*start)
        out.append(f'<rect x="{x - 8}" y="{y - 8}" width="16" height="16" fill="#e8e8e8" stroke="#000"/>')
    out.append('</g>')
for i, line in enumerate(legend):
    out.append(f'<text x="6" y="{len(panels) * PANEL + 14 + i * 18}" fill="#bbb" font-size="13">{html.escape(line)}</text>')
out.append('</svg>')
open(args.out, 'w').write('\n'.join(out))
print(f'{args.out}: {W}x{total}, world box {x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f}')
