#!/usr/bin/env python3
"""The report of a run of the battle test: what the server log (server.cfg.log, its summary every
10 seconds) and the test clients (clients.txt) say, and the browser client (browser-*.txt) if any.

  report.py <run folder> [--csv]
"""
import glob
import os
import re
import sys

TIME = r'^\[\s*([\d.]+)\] '


def parse_server(path):
    blocks = []
    events = {'scenario': [], 'starts': [], 'orders': [], 'build': '', 'started': None, 'listening': 0.0, 'slow': [], 'rate': 60}
    block = None
    with open(path, errors='replace') as log:
        for line in log:
            m = re.match(TIME + r'(.*)$', line.rstrip('\n'))
            if not m:
                continue
            t, text = float(m.group(1)), m.group(2)
            if text.startswith('build ') and not events['build']:
                events['build'] = text
            # The logic frames a second of the server, which it says from protocol 15 on; before, its snapshots
            # every N frames, M a second, at 60.
            r = re.match(r'the game logic steps (\d+) frames a second', text)
            if r:
                events['rate'] = int(r.group(1))
                events['rateSaid'] = True
            r = re.match(r'snapshots every (\d+) frames, (\d+) a second', text)
            if r and not events.get('rateSaid'):
                events['rate'] = int(r.group(1)) * int(r.group(2))
            if text.startswith('listening on UDP port'):
                events['listening'] = t
            if text.startswith('game started'):
                events['started'] = t
            if text.startswith('started from the scenario'):
                events['scenario'].append((t, text))
            if 'stand from its start at' in text:
                events['starts'].append(text.strip())
            if 'ordered to attack-move' in text or 'attack-move to' in text:
                events['orders'].append((t, text.strip()))
            if text.startswith('slow frame '):
                events['slow'].append((t, text))
            b = re.match(r'logic frame (\d+), (\d+) of (\d+) players connected, (\d+) objects', text)
            if b:
                block = {'t': t, 'frame': int(b.group(1)), 'connected': int(b.group(2)), 'players': int(b.group(3)),
                         'objects': int(b.group(4)), 'slots': {}, 'slow': 0}
                blocks.append(block)
                continue
            if block is None:
                continue
            w = re.match(r'\s+frame work: average ([\d.]+) ms, worst ([\d.]+) ms, ([\d.]+)%', text)
            if w:
                block['work'], block['workWorst'], block['busy'] = float(w.group(1)), float(w.group(2)), float(w.group(3))
            p = re.match(r'\s+frame parts in ms, average/worst: (.*)', text)
            if p:
                block['parts'] = {k: (float(a), float(b)) for k, a, b in re.findall(r'(\w+) ([\d.]+)/([\d.]+)', p.group(1))}
            s = re.match(r'\s+slow frames over [\d.]+ ms: (\d+)', text)
            if s:
                block['slow'] = int(s.group(1))
            c = re.match(r'\s+slot (\d+): (\w+)', text)
            if c:
                block['current'] = int(c.group(1))
                block['slots'][block['current']] = {'state': c.group(2)}
            n = re.match(r'\s+snapshots: (\d+), average (\d+) bytes, largest (\d+)', text)
            if n and 'current' in block:
                block['slots'][block['current']].update(count=int(n.group(1)), average=int(n.group(2)), largest=int(n.group(3)))
    return blocks, events


def parse_clients(path):
    """client -> [(time, KB/s received, view size, own units)], and the orders."""
    received = {}
    orders = []
    if not os.path.exists(path):
        return received, orders
    with open(path, errors='replace') as log:
        for line in log:
            m = re.match(r'\[\s*([\d.]+)\] client (\d+): (\w+), snapshot \d+, view (\d+) entities, (\d+) own, \d+ events, received ([\d.]+) KB/s', line)
            if m:
                received.setdefault(int(m.group(2)), []).append((float(m.group(1)), float(m.group(6)), int(m.group(4)), int(m.group(5))))
            o = re.match(r'\[\s*([\d.]+)\] client (\d+) \(player (-?\d+)\): (\d+) units ordered', line)
            if o:
                orders.append((float(o.group(1)), int(o.group(2)), int(o.group(4))))
    return received, orders


def mean(values):
    values = list(values)
    return sum(values) / len(values) if values else 0.0


def main():
    folder = sys.argv[1]
    blocks, events = parse_server(os.path.join(folder, 'server.cfg.log'))
    received, orders = parse_clients(os.path.join(folder, 'clients.txt'))
    out = []
    say = out.append
    say('Battle test: %s' % os.path.basename(os.path.normpath(folder)))
    say('Server: %s' % events['build'])
    for t, text in events['scenario']:
        m = re.search(r'for player (\d+): .*?(\d+) objects made.*?(\d+) left out, (\d+) unknown', text)
        if m:
            say('  player %s: %s units made, %s left out, %s unknown' % m.groups())
    for text in events['starts']:
        say('  ' + text)
    if orders:
        say('  orders of the test clients: %d, the first at %.0f s, %d units in all' % (len(orders), orders[0][0], sum(o[2] for o in orders)))
    if not blocks:
        say('no summary of the server in the log')
        print('\n'.join(out))
        return
    scenario_at = events['scenario'][0][0] if events['scenario'] else blocks[0]['t']

    say('')
    rate = events['rate']
    say('Every 10 s of game, %d logic frames (server log). time: seconds of the server; fps: logic frames a second (%d is real time); work: all the work of a frame, ms average/worst;' % (10 * rate, rate))
    say('logic, views, events, snapshots: its parts, ms average/worst; snap: snapshot KB/s per client average/largest client;')
    say('recv: KB/s that the test clients received, average/largest client; units: the units of all armies alive')
    say('%6s %6s %5s %7s %6s %13s %13s %11s %11s %11s %13s %13s %5s' % (
        'time', 'frame', 'fps', 'objects', 'units', 'work', 'logic', 'views', 'events', 'snapshots', 'snap KB/s', 'recv KB/s', 'slow'))
    rows = []
    previous = None
    for block in blocks:
        interval = block['t'] - previous['t'] if previous else None
        fps = (block['frame'] - previous['frame']) / interval if previous and interval > 0 else 0.0
        snap = []
        for slot in block['slots'].values():
            if interval and 'count' in slot:
                snap.append(slot['count'] * slot['average'] / 1024.0 / interval)
        # The test clients start when the server listens, and report every 10 s of their own.
        recv = [v for samples in received.values() for (t, v, _, _) in samples if abs(t + events['listening'] - block['t']) < 5]
        units = sum(own for samples in received.values() for (t, _, _, own) in samples if abs(t + events['listening'] - block['t']) < 5)
        parts = block.get('parts', {})
        part = lambda k: '%5.1f/%5.0f' % parts[k] if k in parts else '-'
        row = dict(block, fps=fps, snap=snap, recv=recv, units=units, interval=interval)
        rows.append(row)
        say('%6.0f %6d %5.1f %7d %6s %13s %13s %11s %11s %11s %13s %13s %5d' % (
            block['t'], block['frame'], fps, block['objects'], units or '-',
            '%5.1f/%6.0f' % (block.get('work', 0), block.get('workWorst', 0)), part('logic'), part('views'), part('events'), part('snapshots'),
            '%5.1f/%6.1f' % (mean(snap), max(snap)) if snap else '-', '%5.1f/%6.1f' % (mean(recv), max(recv)) if recv else '-', block['slow']))
        previous = block

    # The battle: from the armies on, while all players are connected.
    battle = [r for r in rows if r['t'] > scenario_at and r['interval'] and r['connected'] == r['players'] and r['connected'] > 0]
    say('')
    if battle:
        all_snap = [v for r in battle for v in r['snap']]
        say('Battle, %d summaries from %.0f s to %.0f s after the start of the log:' % (len(battle), battle[0]['t'], battle[-1]['t']))
        say('  objects: %d at the start of the battle, %d at its end, %d the most' % (
            battle[0]['objects'], battle[-1]['objects'], max(r['objects'] for r in battle)))
        say('  logic frames a second: %.1f average, %.1f the lowest (%d is real time): %.0f s of game in %.0f s' % (
            mean(r['fps'] for r in battle), min(r['fps'] for r in battle), rate,
            (battle[-1]['frame'] - battle[0]['frame'] + battle[0]['fps'] * battle[0]['interval']) / float(rate),
            battle[-1]['t'] - battle[0]['t'] + battle[0]['interval']))
        if battle[0]['units'] and battle[-1]['units']:
            say('  units of all armies: %d at the start of the battle, %d at its end' % (battle[0]['units'], battle[-1]['units']))
        say('  server ms per frame (all work): %.1f average, %.0f the worst frame; %.0f%% of the frame time on average' % (
            mean(r.get('work', 0) for r in battle), max(r.get('workWorst', 0) for r in battle), mean(r.get('busy', 0) for r in battle)))
        for key in ('logic', 'entities', 'views', 'events', 'snapshots'):
            values = [r['parts'][key] for r in battle if key in r.get('parts', {})]
            if values:
                say('    %-10s %6.2f ms average, %7.1f ms the worst' % (key, mean(v[0] for v in values), max(v[1] for v in values)))
        say('  slow frames: %d' % sum(r['slow'] for r in battle))
        if all_snap:
            say('  snapshots per client: %.1f KB/s average, %.1f KB/s the largest client in 10 s' % (mean(all_snap), max(all_snap)))
            largest = max((s.get('largest', 0) for r in battle for s in r['slots'].values()), default=0)
            sizes = [s['average'] for r in battle for s in r['slots'].values() if s.get('count')]
            say('  snapshot size: %.0f bytes on average, %d the largest; per second it falls with the logic frames a second' % (mean(sizes), largest))
    if battle and any(r['recv'] for r in battle):
        values = [v for r in battle for v in r['recv']]
        say('  received by each test client (snapshots, events and all): %.1f KB/s average, %.1f KB/s the most in 10 s' % (mean(values), max(values)))
    if received:
        units = [own for samples in received.values() for (_, _, _, own) in samples[-1:]]
        say('  units of each client at the end: %s' % ' '.join(str(u) for u in units))

    for path in sorted(glob.glob(os.path.join(folder, 'browser-*.txt'))):
        say('')
        say('Browser client (%s):' % os.path.basename(path)[8:-4])
        with open(path, errors='replace') as browser:
            for line in browser:
                if line.startswith('summary') or line.startswith('  '):
                    say('  ' + line.rstrip())
    print('\n'.join(out))


if __name__ == '__main__':
    main()
