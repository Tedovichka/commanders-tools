#!/usr/bin/env python3
"""The report of a move-cross.sh run: how the transports and the infantry got through each other.

  move-cross-report.py <run dir> [transport template] [infantry template]

From moves.txt (moveTrace= of the server: every unit every 15 frames, with what its AI does) and server.cfg.log:
- for each group, from its move order on: the units, how far from their goal they are at each watch of the log;
- standing: a unit with an order (not idle) that moved less than 1 unit since the sample before, and why the AI says:
  waiting for a path (and of those, held back by a request made too soon), blocked, stuck, or none of these;
- the longest stretch any unit stood, and how many stood more than 3 s in one stretch;
- shuffling: the ground a unit covered against the ground it gained towards its goal.
"""
import collections
import math
import os
import re
import sys

run = sys.argv[1]
transport = sys.argv[2] if len(sys.argv) > 2 else 'ChinaVehicleTroopCrawler'
infantry = sys.argv[3] if len(sys.argv) > 3 else 'ChinaInfantryRedguard'
log = open(os.path.join(run, 'server.cfg.log'), errors='replace').read()
FPS = 30
m = re.search(r'the game logic steps (\d+) frames a second', log)
if m:
    FPS = int(m.group(1))
# The goals and the frame of the moves, from the watch lines: "... stand A to B from X Y ..."
goals = {}
for t, name, x, y in re.findall(r'watch at (\d+) s: \d+ of \d+ (\S+) of slot \d+ stand [\d.]+ to [\d.]+ from (-?[\d.]+) (-?[\d.]+)', log):
    goals.setdefault(name, (float(x), float(y)))
order = re.search(r'\[\s*([\d.]+)\] test of moves: slot \d+ orders \d+ \S+ to move', log)

samples = collections.defaultdict(list)   # id -> [(frame, x, y, moving, waiting, held, blocked, stuck, idle)]
names = {}
with open(os.path.join(run, 'moves.txt')) as f:
    next(f)
    for line in f:
        p = line.split()
        if len(p) < 15 or p[2] not in (transport, infantry) or p[6] == '1':
            continue
        uid = int(p[1])
        names[uid] = p[2]
        samples[uid].append((int(p[0]), float(p[4]), float(p[5]), int(p[7]), int(p[8]), int(p[9]), int(p[10]), int(p[11]), int(p[12])))

# The frame of the move order: the first watch line's frame in the trace is close enough; take the earliest frame
# where the infantry are out and the move is given (the log's watch at MOVE s).
first_watch = re.search(r'watch at (\d+) s:', log)
move_frame = int(first_watch.group(1)) * FPS if first_watch else 0

print(f'run {os.path.basename(run)}; logic {FPS} frames a second; moves from frame {move_frame}')
for line in re.findall(r'test of moves: (?:slot \d+ orders.*|\d+ s after the order to evacuate.*)', log):
    print('  ' + line)
for name in (transport, infantry):
    ids = [u for u in samples if names[u] == name]
    goal = goals.get(name)
    if not ids or goal is None:
        print(f'{name}: no samples or no goal')
        continue
    stood = collections.Counter()
    stand_reasons = collections.Counter()
    longest = {}
    covered = {}
    gained = {}
    step = None
    for u in ids:
        s = [r for r in samples[u] if r[0] >= move_frame]
        if len(s) < 2:
            continue
        step = s[1][0] - s[0][0]
        run_len = 0
        best = 0
        path = 0.0
        for a, b in zip(s, s[1:]):
            d = math.hypot(b[1] - a[1], b[2] - a[2])
            path += d
            if b[8] == 0 and d < 1.0:   # has an order, did not move
                stood[u] += 1
                run_len += 1
                best = max(best, run_len)
                reason = 'held back' if b[5] > 0 else 'waiting for a path' if b[4] else 'stuck' if b[7] else 'blocked' if b[6] > 0 else 'none given'
                stand_reasons[reason] += 1
            else:
                run_len = 0
        longest[u] = best
        covered[u] = path
        d0 = math.hypot(s[0][1] - goal[0], s[0][2] - goal[1])
        d1 = math.hypot(s[-1][1] - goal[0], s[-1][2] - goal[1])
        gained[u] = d0 - d1
    seconds = (step or 15) / FPS
    total_stand = sum(stood.values()) * seconds
    worst = sorted(longest.items(), key=lambda kv: -kv[1])[:5]
    over3 = sum(1 for v in longest.values() if v * seconds > 3.0)
    ratios = [covered[u] / gained[u] for u in covered if gained[u] > 50]
    print(f'{name}: {len(ids)} units, goal {goal[0]:.0f} {goal[1]:.0f}')
    print(f'  stood with an order: {total_stand:.0f} unit-seconds in all, {total_stand / len(ids):.1f} s a unit on average; '
          f'{over3} units stood more than 3 s at a stretch; the longest stretches {", ".join(f"{v * seconds:.1f} s" for _, v in worst)}')
    print('  why, by the AI: ' + ', '.join(f'{k} {v * seconds:.0f} s' for k, v in stand_reasons.most_common()))
    if ratios:
        ratios.sort()
        print(f'  ground covered for the ground gained: median {ratios[len(ratios) // 2]:.2f}, worst {ratios[-1]:.2f} '
              f'({sum(1 for r in ratios if r > 1.5)} units over 1.5)')
print('watches:')
for t, n, total, name, a, b, avg, gone, moving, waiting, held, blocked, stuck, idle in re.findall(
        r'watch at (\d+) s: (\d+) of (\d+) (\S+) of slot \d+ stand ([\d.]+) to ([\d.]+) from \S+ \S+, ([\d.]+) on average, (\d+) gone; '
        r'(\d+) moving, (\d+) waiting for a path \((\d+) held back\), (\d+) blocked, (\d+) stuck, (\d+) idle', log):
    print(f'  {t:>3} s {name[:26]:26} {n:>3}/{total:<3} {float(avg):6.0f} avg to goal ({a}-{b}); moving {moving}, waiting {waiting} '
          f'(held {held}), blocked {blocked}, stuck {stuck}, idle {idle}')
for line in re.findall(r'.*stand in each other.*', log)[-3:]:
    print('  ' + re.sub(r'^\[\s*[\d.]+\]\s*', '', line))
