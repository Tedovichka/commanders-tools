#!/usr/bin/env python3
"""Two runs of bench-server side by side: the rows of results.csv, then the summaries at the same seconds of game.

  bench-compare.py <results.csv> <A> <B>

A and B name a run by its folder name (or the start of it), or by that name without its date:
<commit>[-<rate>hz][-<keys>], as 96a39577 or 96a39577-movement-modern. Else the newest run of a commit that starts so.
"""
import csv
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('compare', os.path.join(HERE, 'compare.py'))
compare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compare)

SHOWN = ['commit', 'base', 'protocol', 'rate', 'server_keys', 'cores_server', 'rtf', 'logic_avg', 'logic_p50', 'logic_p99', 'logic_max',
         'work_avg', 'work_p99', 'entities_avg', 'views_avg', 'events_avg', 'snapshots_avg', 'cpu_pct',
         'snap_kb_per_game_s_avg', 'snap_kb_per_game_s_max', 'snap_bytes_avg', 'snap_bytes_max', 'recv_kbs_avg', 'recv_kbs_max',
         'slow_frames', 'objects_start', 'objects_end', 'crc_end', 'load_start', 'load_end']


def find(rows, name):
    # The date of a run's name is 16 characters: 20261103-120000-.
    matches = ([r for r in rows if r['run'][16:] == name] or [r for r in rows if r['run'].startswith(name)]
               or [r for r in rows if r['commit'].startswith(name)])
    if not matches:
        sys.exit('no run of %s in results.csv' % name)
    return matches[-1]


def main():
    path, a, b = sys.argv[1:4]
    rows = list(csv.DictReader(open(path)))
    first, second = find(rows, a), find(rows, b)
    print('%-24s %-34s %-34s' % ('', first['run'], second['run']))
    for key in SHOWN:
        print('%-24s %-34s %-34s' % (key, first.get(key, '')[:34], second.get(key, '')[:34]))
    print()
    runs = os.path.join(os.path.dirname(os.path.abspath(path)), 'runs')
    print('The summaries of the server at the same seconds of game (compare.py):')
    sys.argv = ['compare.py', os.path.join(runs, first['run']), os.path.join(runs, second['run'])]
    compare.main()


if __name__ == '__main__':
    main()
