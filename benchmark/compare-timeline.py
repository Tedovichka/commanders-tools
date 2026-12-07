#!/usr/bin/env python3
"""Timelines of bench-gfx runs side by side (bench-gfx.mjs with TIMELINE=1), in bins of seconds of the run:
fps, draws a frame, objects drawn a frame, particles on screen a frame and in the world, each the average of the bin.

    compare-timeline.py <name>=<setup-timeline.json>... [--bin 10]
"""
import argparse
import json

FIELDS = [('fps', 'fps', '%5.1f'), ('draws', 'draws', '%5.0f'), ('objects', 'objects', '%5.0f'),
          ('particlesOnScreen', 'parts on', '%5.0f'), ('particles', 'parts all', '%5.0f')]


def bins(rows, size):
    out = {}
    for row in rows:
        out.setdefault(int(row['second']) // size, []).append(row)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('runs', nargs='+')
    parser.add_argument('--bin', type=int, default=10)
    args = parser.parse_args()
    runs = []
    for run in args.runs:
        name, _, path = run.partition('=')
        with open(path) as f:
            runs.append((name, bins(json.load(f), args.bin)))
    print('%-8s' % 'seconds' + ''.join('  %-*s' % (6 * len(FIELDS), name) for name, _ in runs))
    print('%-8s' % '' + ''.join('  ' + ''.join('%6s' % label[:6] for _, label, _ in FIELDS) for _ in runs))
    for key in sorted(set(k for _, b in runs for k in b)):
        line = '%3d-%-4d' % (key * args.bin, (key + 1) * args.bin)
        for _, b in runs:
            rows = b.get(key, [])
            for field, _, fmt in FIELDS:
                values = [r[field] for r in rows if field in r]
                line += ' ' + (fmt % (sum(values) / len(values)) if values else '    -')
            line += ' '
        print(line)
    print()
    for name, b in runs:
        rows = [r for k in b for r in b[k]]
        print('%s, the whole run: ' % name + ', '.join(
            '%s %s' % (label, fmt % (sum(r[f] for r in rows if f in r) / max(1, sum(1 for r in rows if f in r))))
            for f, label, fmt in FIELDS))


if __name__ == '__main__':
    main()
