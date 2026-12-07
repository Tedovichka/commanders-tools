#!/usr/bin/env python3
"""Who blocks whom in a move-cross.sh run: for every unit that stood with an order, why by its AI; for those blocked,
the unit that blocked them (the blocker columns of moveTrace=, engine f120ef66d on), what processCollision made of it,
the speed it let them have, what the blocker itself did, and the head of the chain of blocked units; and the most
frames in a row each unit was ever counted blocked (the game's ways out of a block need 30 and 60).

  move-cross-blockers.py <run dir> [template of group A: transports] [of group B: infantry]
"""
import collections
import math
import re
import sys

# The temporary states of the AI (AIStateType) that a unit with an order can be in; 999999 is none (INVALID_STATE_ID).
TEMP = {23: 'moving out of the way', 999999: 'none'}
HOW = ['none', 'other waits for a path', 'infantry busy', 'told infantry away', 'stuck (other not moving)',
       'deadlock, gives way', 'deadlock, has the way, waits', 'other turns, waits', 'just waits (other moving)', 'turns',
       'goes stuck to go around (detour)']
run = sys.argv[1]
CRAWL = sys.argv[2] if len(sys.argv) > 2 else 'ChinaVehicleTroopCrawler'
INF = sys.argv[3] if len(sys.argv) > 3 else 'ChinaInfantryRedguard'
log = open(f'{run}/server.cfg.log', errors='replace').read()
move_frame = int(re.search(r'watch at (\d+) s:', log).group(1)) * 30
rows = collections.defaultdict(dict)
names = {}
maxever = {}
for line in open(f'{run}/moves.txt'):
    p = line.split()
    if p[0] == 'frame' or len(p) < 22 or p[6] == '1':
        continue
    f, uid = int(p[0]), int(p[1])
    names[uid] = p[2]
    rows[f][uid] = dict(x=float(p[4]), y=float(p[5]), moving=int(p[7]), waiting=int(p[8]), held=int(p[9]), blocked=int(p[10]),
                        stuck=int(p[11]), idle=int(p[12]), state=int(p[13]), blocker=int(p[15]), btemplate=p[16], how=int(p[17]),
                        ago=int(p[18]), cap=float(p[19]), maxever=int(p[20]), temp=int(p[21]))
    maxever[uid] = int(p[20])
frames = sorted(rows)
step = frames[1] - frames[0]
sec = step / 30.0


def moved(a, b, uid):
    p, q = rows[a].get(uid), rows[b].get(uid)
    return math.hypot(q['x'] - p['x'], q['y'] - p['y']) if p and q else None


def kind(uid):
    n = names.get(uid, '?')
    # Short: the template without its side.
    return re.sub(r'^(China|America|GLA|Boss|AirF|Lazr|SupW|Chem|Demo|Slth|Infa|Nuke|Tank)_?', '', n)


def standing_reason(a, b, uid):
    r = rows[b][uid]
    d = moved(a, b, uid)
    if d is None or r['idle'] or d >= 1.0:
        return None
    return ('held' if r['held'] else 'waiting' if r['waiting'] else 'stuck' if r['stuck'] else
            'blocked' if r['blocked'] > 0 else TEMP.get(r['temp'], 'temporary state %d' % r['temp']))


for who in (INF, CRAWL):
    reasons = collections.Counter()
    by = collections.Counter()
    hows = collections.Counter()
    caps = collections.Counter()
    temps = collections.Counter()
    blocker_state = collections.Counter()
    heads = collections.Counter()
    for a, b in zip(frames, frames[1:]):
        if a < move_frame:
            continue
        for uid, r in rows[b].items():
            if names[uid] != who:
                continue
            reason = standing_reason(a, b, uid)
            if reason is None:
                continue
            reasons[reason] += 1
            if reason != 'blocked':
                continue
            fresh = r['blocker'] and 0 <= r['ago'] <= 1
            by[kind(r['blocker']) if fresh else 'no fresh blocker'] += 1
            hows[HOW[r['how']] if fresh else '-'] += 1
            caps['speed 0' if r['cap'] == 0 else 'no limit' if r['cap'] < 0 else 'slowed'] += 1
            temps[TEMP.get(r['temp'], str(r['temp']))] += 1
            if fresh and r['blocker'] in rows[b]:
                o = rows[b][r['blocker']]
                om = moved(a, b, r['blocker'])
                ob = o['blocked'] > 0 and 0 <= o['ago'] <= 1
                blocker_state[(kind(r['blocker']), 'moved' if om and om >= 1 else 'stood', 'itself blocked' if ob else 'free',
                               'idle' if o['idle'] else 'has order')] += 1
                # The head of the chain: follow who blocks whom while each is blocked right now.
                seen = {uid}
                cur = r['blocker']
                hops = 1
                while True:
                    c = rows[b].get(cur)
                    if c is None or cur in seen:
                        heads[('loop' if cur in seen else 'gone', min(hops, 4))] += 1
                        break
                    seen.add(cur)
                    if c['blocked'] > 0 and 0 <= c['ago'] <= 1 and c['blocker']:
                        cur = c['blocker']
                        hops += 1
                        continue
                    cm = moved(a, b, cur)
                    doing = ' moving' if cm and cm >= 1 else ' idle' if c['idle'] else ' waiting for a path' if c['waiting'] else ' standing'
                    heads[(kind(cur) + doing, min(hops, 4))] += 1
                    break
    total = sum(reasons.values())
    print(f'== {who}: stood with an order {total * sec:.0f} unit-s: ' + ', '.join(f'{k} {v * sec:.0f}' for k, v in reasons.most_common()))
    n = sum(by.values())
    if not n:
        continue
    pct = lambda c: ', '.join(f'{k}: {v * 100 // n}%' for k, v in c.most_common())
    print('  blocked by: ' + pct(by))
    print('  what processCollision made of it: ' + pct(hows))
    print('  speed it was allowed: ' + pct(caps))
    print('  temporary state: ' + pct(temps))
    print('  the blocker (kind, moved, blocked itself, order):')
    for k, v in blocker_state.most_common(8):
        print(f'    {" / ".join(k):50} {v * 100 // n:3}%')
    print('  the head of the chain (what it does, hops):')
    for k, v in heads.most_common(10):
        print(f'    {k[0]:35} {k[1]} hops {v * 100 // n:3}%')
    ever = collections.Counter(min(v, 61) for u, v in maxever.items() if names[u] == who)
    print('  most frames in a row ever counted blocked, units: ' + ', '.join(f'{"61+" if k == 61 else k}: {v}' for k, v in sorted(ever.items())))
