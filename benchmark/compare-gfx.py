#!/usr/bin/env python3
"""The results of the graphics benchmark bench-gfx, kept per engine commit:
    ~/commanders-host/bench/gfx/<engine commit>/<renderer>-<detail>.json

    compare-gfx.py [--dir DIR]               a table of every commit and setup, newest last
    compare-gfx.py [--dir DIR] --commit C    the setups of one commit
    compare-gfx.py [--dir DIR] <old> <new>   the two commits side by side, with the change in percent
    compare-gfx.py [--dir DIR] --csv [FILE]  every result as a row of a CSV file, gfx/results.csv by default

A result is the JSON of the engine (frames, fps, low1, low01, frameMs, cpuMs) with what the page adds (gpuMs, drawsPerFrame,
uploadKBPerFrame, engineMsPerFrame, renderer, gpu, browser, detail) and what bench-gfx.mjs adds (when, commit, setup, loadavg).
"""
import argparse
import csv
import glob
import json
import os
import sys

FIELDS = [('fps', 'fps', '%.1f'), ('low1', '1% low', '%.1f'), ('low01', '0.1% low', '%.1f'), ('p99', 'p99 ms', '%.1f'),
          ('cpu', 'cpu ms', '%.2f'), ('gpu', 'gpu ms', '%.2f'), ('draws', 'draws', '%.0f'), ('upload', 'upload KB', '%.0f')]


def average(value):
    """An average of the page or the engine, {"avg": x}, or a plain number of an older result."""
    return value.get('avg') if isinstance(value, dict) else value


def load(directory):
    runs = {}
    for path in glob.glob(os.path.join(directory, '*', '*.json')):
        commit = os.path.basename(os.path.dirname(path))
        setup = os.path.splitext(os.path.basename(path))[0]
        with open(path, encoding='utf-8') as f:
            result = json.load(f)
        values = {
            'fps': result.get('fps'), 'low1': result.get('low1'), 'low01': result.get('low01'),
            'p99': (result.get('frameMs') or {}).get('p99'), 'cpu': average(result.get('cpuMs')), 'gpu': average(result.get('gpuMs')),
            'draws': average(result.get('drawsPerFrame', result.get('draws'))), 'upload': average(result.get('uploadKBPerFrame')),
            'when': result.get('when', ''), 'mtime': os.path.getmtime(path)}
        runs.setdefault(commit, {})[setup] = values
    return runs


def cell(value, form):
    return form % value if isinstance(value, (int, float)) else '-'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dir', default=os.path.expanduser('~/commanders-host/bench/gfx'))
    parser.add_argument('--csv', nargs='?', const='', default=None, help='write every result to this CSV file')
    parser.add_argument('--commit', help='the setups of this commit')
    parser.add_argument('commits', nargs='*')
    args = parser.parse_args()
    runs = load(args.dir)
    if not runs:
        sys.exit('no results in ' + args.dir)
    if args.csv is not None:
        path = args.csv or os.path.join(args.dir, 'results.csv')
        with open(path, 'w', newline='', encoding='utf-8') as f:
            writer = csv.writer(f)
            writer.writerow(['commit', 'setup', 'when'] + [key for key, _, _ in FIELDS])
            for commit in sorted(runs, key=lambda c: min(v['mtime'] for v in runs[c].values())):
                for setup in sorted(runs[commit]):
                    values = runs[commit][setup]
                    writer.writerow([commit, setup, values.get('when', '')] + [values.get(key, '') for key, _, _ in FIELDS])
        print('wrote ' + path)
        return
    setups = sorted({s for r in runs.values() for s in r})
    if args.commit:
        if args.commit not in runs:
            sys.exit('no results of %s in %s' % (args.commit, args.dir))
        print('%s:' % args.commit)
        print('| setup | ' + ' | '.join(name for _, name, _ in FIELDS) + ' |')
        print('|---|' + '---|' * len(FIELDS))
        for setup in sorted(runs[args.commit]):
            values = runs[args.commit][setup]
            print('| %s | ' % setup + ' | '.join(cell(values.get(key), form) for key, _, form in FIELDS) + ' |')
        return
    if len(args.commits) == 2:
        old, new = args.commits
        for commit in (old, new):
            if commit not in runs:
                sys.exit('no results of %s in %s' % (commit, args.dir))
        print('| setup | value | %s | %s | change |' % (old, new))
        print('|---|---|---|---|---|')
        for setup in setups:
            a, b = runs[old].get(setup), runs[new].get(setup)
            if a is None or b is None:
                continue
            for key, name, form in FIELDS:
                x, y = a.get(key), b.get(key)
                change = '%+.1f%%' % (100.0 * (y - x) / x) if isinstance(x, (int, float)) and isinstance(y, (int, float)) and x else '-'
                print('| %s | %s | %s | %s | %s |' % (setup, name, cell(x, form), cell(y, form), change))
        return
    order = sorted(runs, key=lambda c: min(v['mtime'] for v in runs[c].values()))
    for setup in setups:
        print('%s:' % setup)
        print('| commit | ' + ' | '.join(name for _, name, _ in FIELDS) + ' |')
        print('|---|' + '---|' * len(FIELDS))
        for commit in order:
            values = runs[commit].get(setup)
            if values is not None:
                print('| %s | ' % commit + ' | '.join(cell(values.get(key), form) for key, _, form in FIELDS) + ' |')
        print()


if __name__ == '__main__':
    main()
