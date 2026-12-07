#!/usr/bin/env python3
"""Two or more runs of the battle test side by side, row by row at the same second of game: the battles are not
deterministic and a faster server reaches later, lighter parts of them, so averages over seconds mislead.
Runs of other logic rates (60 or 30 frames a second, from the server log) meet at the seconds of game they share.

  compare.py <run folder> <run folder> [...]

Columns per run, of the 10 s of game before the row: objects; logic, snapshots and all work in ms a frame;
core %: the share of one core that all the work takes at real time (work x rate); average snapshot bytes;
the snapshot KB/s per client at real time (KB a frame x rate).
"""
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('report', os.path.join(HERE, 'report.py'))
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


def rows_of(folder):
    blocks, events = report.parse_server(os.path.join(folder, 'server.cfg.log'))
    rate = events['rate']
    rows = {}
    previous = None
    for block in blocks:
        if previous and block['frame'] > previous['frame'] and block['connected'] == block['players'] and block['players'] > 0:
            slots = [s for s in block['slots'].values() if s.get('count')]
            frames = block['frame'] - previous['frame']
            work = block.get('work', 0)
            kbf = report.mean(s['count'] * s['average'] / 1024.0 / frames for s in slots)
            # The row of the second of game, rounded to tens: runs of other rates meet there.
            rows[int(round(block['frame'] / float(rate) / 10.0)) * 10] = {
                'rate': rate,
                'objects': block['objects'],
                'logic': block.get('parts', {}).get('logic', (0, 0))[0],
                'snapshots': block.get('parts', {}).get('snapshots', (0, 0))[0],
                'work': work,
                'core': work * rate / 10.0,
                'bytes': report.mean(s['average'] for s in slots),
                'kbs': kbf * rate,
            }
        previous = block
    return rows


def main():
    folders = sys.argv[1:]
    if len(folders) < 2:
        print(__doc__)
        return
    runs = [rows_of(f) for f in folders]
    for i, folder in enumerate(folders):
        print('run %d: %s' % (i + 1, os.path.basename(os.path.normpath(folder))))
    keys = sorted(set.intersection(*(set(r) for r in runs)))
    columns = [('rate', '%d'), ('objects', '%d'), ('logic', '%.1f'), ('snapshots', '%.1f'), ('work', '%.1f'), ('core', '%.0f%%'),
               ('bytes', '%.0f'), ('kbs', '%.0f')]
    titles = {'rate': 'frames/s', 'core': 'core %', 'bytes': 'snapshot bytes', 'kbs': 'KB/s per client'}
    print('| s of game | ' + ' | '.join('%s %s' % (titles.get(name, name), '/'.join(str(i + 1) for i in range(len(runs))))
                                       for name, _ in columns) + ' |')
    print('|---' * (len(columns) + 1) + '|')
    for key in keys:
        cells = ['/'.join(fmt % run[key][name] for run in runs) for name, fmt in columns]
        print('| %d | %s |' % (key, ' | '.join(cells)))


if __name__ == '__main__':
    main()
