#!/usr/bin/env python3
"""A table of move-cross.sh runs side by side: for each group, the unit-seconds it stood with an order, the longest
stretch, the units that stood more than 3 s, how many went around (blockedCount=detour: the trace's blockedHow 10), and
how far from its goal it ended; and the server's logic time per frame (frameTimes= of the run, frames.txt).

  move-cross-compare.py <run dir> [<group A template> <group B template>] ...

A run dir may be followed by its two templates; without them the Troop Crawlers and their Red Guards are taken.
"""
import collections
import math
import os
import re
import sys

args = sys.argv[1:]
runs = []
while args:
    run = args.pop(0)
    if len(args) >= 2 and not os.path.isdir(args[0]):
        runs.append((run, args.pop(0), args.pop(0)))
    else:
        runs.append((run, 'ChinaVehicleTroopCrawler', 'ChinaInfantryRedguard'))

print(f'{"run":28} {"group":24} {"stood u-s":>9} {"longest":>8} {">3 s":>5} {"detours":>8} {"end avg":>8} | logic ms avg  p99   max')
for run, a, b in runs:
    log = open(os.path.join(run, 'server.cfg.log'), errors='replace').read()
    first = re.search(r'watch at (\d+) s:', log)
    move_frame = int(first.group(1)) * 30 if first else 0
    ends = {name: float(avg) for name, avg in re.findall(
        r'\d+ s after the order, \d+ of \d+ (\S+) of slot \d+ stand [\d.]+ to [\d.]+ from the place of the move, ([\d.]+) on average', log)}
    rows = collections.defaultdict(list)
    for line in open(os.path.join(run, 'moves.txt')):
        p = line.split()
        if p[0] == 'frame' or len(p) < 15 or p[6] == '1' or p[2] not in (a, b):
            continue
        how = int(p[17]) if len(p) > 17 else 0
        rows[int(p[1])].append((int(p[0]), float(p[4]), float(p[5]), int(p[12]), p[2], how))
    ms = []
    frames = os.path.join(run, 'frames.txt')
    if os.path.exists(frames):
        for line in open(frames):
            if line.startswith('#'):
                continue
            q = line.replace(',', ' ').split()
            if len(q) >= 3:
                ms.append(float(q[2]))
    ms.sort()
    timing = (f'{sum(ms) / len(ms):6.2f} {ms[int(len(ms) * 0.99)]:5.2f} {ms[-1]:6.1f}' if ms else '   -')
    for name in (a, b):
        stood = longest_all = over3 = detours = 0
        step = 15
        for uid, s in rows.items():
            if s[0][4] != name:
                continue
            s = [r for r in s if r[0] >= move_frame]
            if len(s) > 1:
                step = s[1][0] - s[0][0]
            stretch = best = 0
            went_around = False
            for p, q in zip(s, s[1:]):
                went_around = went_around or q[5] == 10
                if q[3] == 0 and math.hypot(q[1] - p[1], q[2] - p[2]) < 1.0:
                    stood += 1
                    stretch += 1
                    best = max(best, stretch)
                else:
                    stretch = 0
            longest_all = max(longest_all, best)
            over3 += 1 if best * step / 30 > 3 else 0
            detours += 1 if went_around else 0
        sec = step / 30
        end = ends.get(name)
        print(f'{os.path.basename(run):28} {name[5:29]:24} {stood * sec:9.0f} {longest_all * sec:7.1f}s {over3:5d} {detours:8d} '
              f'{end if end is not None else float("nan"):8.0f} | {timing}')
