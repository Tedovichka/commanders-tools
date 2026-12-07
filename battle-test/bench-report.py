#!/usr/bin/env python3
"""The report of a run of bench-server, always the same form, and its row of results.csv.

  bench-report.py <run folder> [results.csv]

The run folder has what battle.sh wrote with GAME_SECONDS:
- server.cfg.log, the summaries of the server every 10 s of game;
- frames.txt, each frame of the server (frameTimes=);
- clients.txt, the test clients;
- bench.env: the wall time and the CPU of the server at the start and the end of the window, and the load of
  the machine;
- bench.meta: the commit, the protocol and the SERVER_KEYS, from bench-server.sh.
The window is the fight: from FIGHT_FROM to GAME_SECONDS seconds of game.
"""
import csv
import importlib.util
import os
import re
import shlex
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('report', os.path.join(HERE, 'report.py'))
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)

COLUMNS = ['date', 'run', 'commit', 'base', 'protocol', 'rate', 'server_keys', 'cores_server', 'cores_clients', 'deterministic', 'seed',
           'rtf', 'logic_avg', 'logic_p50', 'logic_p99', 'logic_max', 'work_avg', 'work_p99', 'work_max',
           'entities_avg', 'views_avg', 'events_avg', 'snapshots_avg', 'cpu_pct',
           'snap_kb_per_game_s_avg', 'snap_kb_per_game_s_max', 'snap_bytes_avg', 'snap_bytes_max', 'recv_kbs_avg', 'recv_kbs_max',
           'slow_frames', 'objects_start', 'objects_end', 'crc_end', 'load_start', 'load_end']


def read_env(path):
    values = {}
    if not os.path.exists(path):
        return values
    for line in open(path):
        for token in shlex.split(line):
            key, _, value = token.partition('=')
            values[key] = value
    return values


def percentile(values, share):
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def main():
    folder = sys.argv[1]
    env = read_env(os.path.join(folder, 'bench.env'))
    env.update(read_env(os.path.join(folder, 'bench.meta')))
    rate = int(env.get('RATE', 30))
    first, last = int(env.get('FIGHT_FROM', 10)) * rate, int(env.get('GAME_SECONDS', 190)) * rate

    logic, work = [], []
    for line in open(os.path.join(folder, 'frames.txt')):
        if line.startswith('#'):
            continue
        _, frame, logic_ms, work_ms = line.split()
        if first < int(frame) <= last:
            work.append(float(work_ms))
            if float(logic_ms) >= 0:
                logic.append(float(logic_ms))
    slow = sum(1 for ms in logic if ms > 1000.0 / rate)

    blocks, events = report.parse_server(os.path.join(folder, 'server.cfg.log'))
    window = [b for b in blocks if first < b['frame'] <= last + rate]
    parts = {key: [b['parts'][key] for b in window if key in b.get('parts', {})] for key in ('logic', 'entities', 'views', 'events', 'snapshots')}
    snap_per_s, snap_bytes, snap_largest = [], [], 0
    previous = None
    for block in blocks:
        if previous and block in window and block['frame'] > previous['frame']:
            game_seconds = (block['frame'] - previous['frame']) / float(rate)
            for slot in block['slots'].values():
                if slot.get('count'):
                    snap_per_s.append(slot['count'] * slot['average'] / 1024.0 / game_seconds)
                    snap_bytes.append(slot['average'])
                    snap_largest = max(snap_largest, slot['largest'])
        previous = block
    received, _ = report.parse_clients(os.path.join(folder, 'clients.txt'))
    start_wall, end_wall = float(env.get('START_WALL') or 0), float(env.get('END_WALL') or 0)
    # The clients report every 10 s of the clock from their start: those inside the window.
    clients_wall = float(env.get('CLIENTS_WALL') or 0)
    recv = [v for samples in received.values() for (t, v, _, _) in samples
            if clients_wall and start_wall - clients_wall < t <= end_wall - clients_wall + 10 and v > 0]
    wall = end_wall - start_wall if start_wall and end_wall else 0.0
    game = (int(env.get('END_FRAME') or 0) - int(env.get('START_FRAME') or 0)) / float(rate)
    rtf = game / wall if wall else 0.0
    cpu = 100.0 * (float(env.get('END_CPU') or 0) - float(env.get('START_CPU') or 0)) / wall if wall else 0.0
    crcs = re.findall(r'crc of logic frame (\d+): ([0-9a-f]+)', open(os.path.join(folder, 'server.cfg.log'), errors='replace').read())
    crc_end = next((c for f, c in reversed(crcs) if int(f) <= last), '')
    objects = [(b['frame'] / float(rate), b['objects']) for b in blocks if b['frame'] <= last + rate]
    units = [own for samples in received.values() for (_, _, _, own) in samples[-1:]]
    mean = report.mean

    row = {
        'date': env.get('DATE', ''), 'run': os.path.basename(os.path.normpath(folder)), 'commit': env.get('COMMIT', ''),
        'base': env.get('BASE', ''), 'protocol': env.get('PROTOCOL', ''), 'rate': rate, 'server_keys': env.get('SERVER_KEYS', ''),
        'cores_server': env.get('CPUS_SERVER', ''), 'cores_clients': env.get('CPUS_CLIENTS', ''),
        'deterministic': env.get('DETERMINISTIC', ''), 'seed': env.get('SEED', ''),
        'rtf': '%.3f' % rtf, 'logic_avg': '%.2f' % mean(logic), 'logic_p50': '%.2f' % percentile(logic, 0.5),
        'logic_p99': '%.2f' % percentile(logic, 0.99), 'logic_max': '%.1f' % (max(logic) if logic else 0),
        'work_avg': '%.2f' % mean(work), 'work_p99': '%.2f' % percentile(work, 0.99), 'work_max': '%.1f' % (max(work) if work else 0),
        'entities_avg': '%.2f' % mean(v[0] for v in parts['entities']), 'views_avg': '%.2f' % mean(v[0] for v in parts['views']),
        'events_avg': '%.2f' % mean(v[0] for v in parts['events']), 'snapshots_avg': '%.2f' % mean(v[0] for v in parts['snapshots']),
        'cpu_pct': '%.0f' % cpu,
        'snap_kb_per_game_s_avg': '%.1f' % mean(snap_per_s), 'snap_kb_per_game_s_max': '%.1f' % (max(snap_per_s) if snap_per_s else 0),
        'snap_bytes_avg': '%.0f' % mean(snap_bytes), 'snap_bytes_max': snap_largest,
        'recv_kbs_avg': '%.1f' % mean(recv), 'recv_kbs_max': '%.1f' % (max(recv) if recv else 0),
        'slow_frames': slow, 'objects_start': objects[0][1] if objects else 0, 'objects_end': objects[-1][1] if objects else 0,
        'crc_end': crc_end, 'load_start': '%s; vm %s' % (env.get('LOAD_START', ''), env.get('VM_START', '')),
        'load_end': '%s; vm %s' % (env.get('LOAD_END', ''), env.get('VM_END', '')),
    }

    out = []
    say = out.append
    say('bench-server %s' % row['run'])
    say('server %s (%s), protocol %s, %d logic frames a second; server on cores %s, clients on %s; deterministic %s, seed %s' % (
        row['commit'], row['base'], row['protocol'], rate, row['cores_server'], row['cores_clients'], row['deterministic'], row['seed']))
    say('more keys of server.cfg: %s' % (row['server_keys'] or 'none'))
    say('machine before: %s' % row['load_start'])
    say('machine after:  %s' % row['load_end'])
    say('window: %d to %d s of game (logic frames %d to %d), %.0f s of game in %.0f s of clock' % (first // rate, last // rate, first, last, game, wall))
    say('')
    say('real-time factor          %8.3f' % rtf)
    say('logic ms a frame          avg %6.2f  p50 %6.2f  p99 %6.2f  worst %7.1f   (%d frames)' % (mean(logic), percentile(logic, 0.5), percentile(logic, 0.99), max(logic) if logic else 0, len(logic)))
    say('all work ms a frame       avg %6.2f  p50 %6.2f  p99 %6.2f  worst %7.1f' % (mean(work), percentile(work, 0.5), percentile(work, 0.99), max(work) if work else 0))
    for key in ('logic', 'entities', 'views', 'events', 'snapshots'):
        values = parts[key]
        say('  part %-10s           avg %6.2f  worst %7.1f' % (key, mean(v[0] for v in values), max((v[1] for v in values), default=0)))
    say('server CPU                %6.0f%% of one core' % cpu)
    say('snapshots per client      %6.1f KB a second of game on average, %.1f the largest client' % (mean(snap_per_s), max(snap_per_s) if snap_per_s else 0))
    say('snapshot size             %6.0f bytes on average, %d the largest' % (mean(snap_bytes), snap_largest))
    say('received by each client   %6.1f KB/s of clock on average, %.1f the most in 10 s' % (mean(recv), max(recv) if recv else 0))
    say('slow frames               %6d (logic over %.1f ms)' % (slow, 1000.0 / rate))
    say('objects                   %s' % '  '.join('%.0fs:%d' % (s, n) for s, n in objects))
    # With the orders of the server the clients do not look for their armies, and count nothing.
    if any(units):
        say('units of each client at the end: %s' % ' '.join(str(u) for u in units))
    say('crc of the world          %s' % ('  '.join('%ds:%s' % (int(f) // rate, c) for f, c in crcs if int(f) % (30 * rate) == 0 and int(f) <= last) or '(not deterministic)'))
    print('\n'.join(out))

    if len(sys.argv) > 2:
        path = sys.argv[2]
        new = not os.path.exists(path)
        # A table of older columns is written again with these first, its old rows keeping their values.
        if not new:
            with open(path, newline='') as table:
                reader = csv.DictReader(table)
                older = reader.fieldnames != COLUMNS and list(reader)
            if older is not False:
                with open(path, 'w', newline='') as table:
                    writer = csv.DictWriter(table, fieldnames=COLUMNS, restval='')
                    writer.writeheader()
                    writer.writerows(older)
        with open(path, 'a', newline='') as table:
            writer = csv.DictWriter(table, fieldnames=COLUMNS)
            if new:
                writer.writeheader()
            writer.writerow(row)


if __name__ == '__main__':
    main()
