"""The trend of a run: by opponent, the mean value lead of the learner and its wins and losses in five parts of the run.
    python3 summary.py <run folder>
"""
import collections
import csv
import os
import sys

run = sys.argv[1]
rows = list(csv.DictReader(open(os.path.join(run, 'episodes.csv'))))
by = collections.defaultdict(list)
for row in rows:
    by[row['opponent'].split(':')[0]].append(row)
print(f'{len(rows)} games')
for name, games in sorted(by.items()):
    parts = 5 if len(games) >= 20 else 1
    size = max(1, len(games) // parts)
    cells = []
    for i in range(parts):
        chunk = games[i * size:(i + 1) * size]
        if not chunk:
            continue
        leads = [int(g['lead']) for g in chunk]
        results = collections.Counter(g['result'] for g in chunk)
        cells.append(f'{sum(leads) / len(leads):+.0f} w{results["win"]} l{results["loss"]} u{chunk[0]["update"]}')
    print(f'{name:9s} {len(games):4d}: ' + ' | '.join(cells))
with open(os.path.join(run, 'stdout.txt')) as f:
    lines = [l for l in f if 'update' in l]
if lines:
    print(lines[-1][:140].rstrip())
