#!/usr/bin/env python3
"""Turns what the game server writes about its main thread into functions and lines.

    python3 -I profile-report.py <config>.profile.txt [--frames FIRST-LAST] [--top N]
    python3 -I profile-report.py <config>.log            (the "hang:" lines of a stuck server)
    python3 -I profile-report.py <config>.profile.txt --callers NAME   (who calls functions named so)
    python3 -I profile-report.py <config>.profile.txt --within NAME    (only samples inside them)

A profile line is "<logic frame> <where the main thread is, or x outside the exe> <callers...>",
from the top of the stack down. The callers come from a scan of the stack, so now and then a
stale one is among them: the inclusive counts can be a little too high, the self counts are exact.

--debug names the debug file of the build that ran, by default the one deployed with the game
server (game/ZeroHour/generalszh.exe.debug of the work folder, which make-test-kit.sh puts there).
"""

import argparse
import collections
import json
import os
import re
import subprocess
import sys

WORK = os.path.expanduser('~/work')
DEFAULT_DEBUG = os.path.join(WORK, 'game/ZeroHour/generalszh.exe.debug')
SYMBOLIZER = os.path.join(WORK, 'toolchain/llvm-mingw-20261020-ucrt-macos-universal/bin/llvm-symbolizer')


def symbolize(addresses, debug):
    """address -> list of (function, file:line), the innermost inlined function first."""
    addresses = sorted(addresses)
    if not addresses:
        return {}
    process = subprocess.run([SYMBOLIZER, '--obj=' + debug, '--inlining', '--output-style=JSON', '--relativenames'],
                             input=''.join('0x%x\n' % a for a in addresses), capture_output=True, text=True, check=True)
    result = {}
    for address, line in zip(addresses, process.stdout.splitlines()):
        frames = []
        for symbol in json.loads(line).get('Symbol', []):
            name = symbol.get('FunctionName') or '??'
            place = '%s:%s' % (os.path.basename(symbol.get('FileName') or '?'), symbol.get('Line', 0))
            frames.append((name, place))
        result[address] = frames or [('0x%x' % address, '?')]
    return result


def short(name, width=110):
    return name if len(name) <= width else name[:width - 3] + '...'


def report_hang(lines, debug):
    dumps = []
    for line in lines:
        match = re.search(r'hang: (.*)', line)
        if not match:
            continue
        text = match.group(1)
        if text.startswith('logic frame'):
            dumps.append((text, []))
            at = re.search(r'is at ([0-9a-f]{8})( outside the exe)?', text)
            if at and not at.group(2):
                dumps[-1][1].append(int(at.group(1), 16))
        elif dumps:
            dumps[-1][1].extend(int(word, 16) for word in text.split())
    if not dumps:
        print('no "hang:" lines in the log')
        return
    names = symbolize({a for _, stack in dumps for a in stack}, debug)
    for title, stack in dumps:
        print(title)
        for address in stack:
            for depth, (name, place) in enumerate(names[address]):
                print('  %08x %s%s  (%s)' % (address, '  inlined in ' if depth else '', short(name), place))
        print()


def report_callers(samples, names, pattern, top, depth=3):
    """The call chains above every function whose name contains pattern, by samples."""
    chains = collections.Counter()
    depth_limit = depth
    total = 0
    for _, where, callers in samples:
        stack = []
        for address in ([where] if where is not None else []) + callers:
            # The inlined functions of an address, innermost first, then its caller.
            stack.extend(name for name, _ in names[address])
        for depth, name in enumerate(stack):
            if pattern in name:
                skip = depth_limit
                total += 1
                chains[' < '.join(short(n, 50) for n in [x for x in stack[depth + 1:] if not x.startswith('std::')][:skip])] += 1
                break
    print('%d samples in functions named like "%s", called from:' % (total, pattern))
    for chain, count in chains.most_common(top):
        print('  %6d  %s' % (count, chain))


def report_profile(lines, debug, frames, top, callers_of=None, within=None, depth=3):
    samples = []
    for line in lines:
        words = line.split()
        if len(words) < 2:
            continue
        frame = int(words[0])
        if frames and not frames[0] <= frame <= frames[1]:
            continue
        where = None if words[1] == 'x' else int(words[1], 16)
        samples.append((frame, where, [int(w, 16) for w in words[2:]]))
    if not samples:
        print('no samples')
        return
    addresses = set()
    for _, where, callers in samples:
        if where is not None:
            addresses.add(where)
        addresses.update(callers)
    names = symbolize(addresses, debug)
    if within:
        def inside(sample):
            _, where, callers = sample
            return any(within in name for address in ([where] if where is not None else []) + callers for name, _ in names[address])
        before = len(samples)
        samples = [sample for sample in samples if inside(sample)]
        print('%d of %d samples are inside functions named like "%s"' % (len(samples), before, within))
        if not samples:
            return
    if callers_of:
        report_callers(samples, names, callers_of, top, depth)
        return

    self_time = collections.Counter()
    inclusive = collections.Counter()
    outside_by_caller = collections.Counter()
    per_frame = collections.Counter()
    per_frame_functions = collections.defaultdict(collections.Counter)
    for frame, where, callers in samples:
        per_frame[frame] += 1
        if where is None:
            first = names[callers[0]][-1][0] if callers else '??'
            self_time['(outside the exe, called from %s)' % first] += 1
            outside_by_caller[first] += 1
        else:
            self_time[names[where][0][0]] += 1
        seen = set()
        for address in ([where] if where is not None else []) + callers:
            for name, _ in names[address]:
                seen.add(name)
        for name in seen:
            inclusive[name] += 1
            per_frame_functions[frame][name] += 1

    total = len(samples)
    print('%d samples over logic frames %d-%d' % (total, min(per_frame), max(per_frame)))
    print('\nSelf, where the main thread was (with inlined functions as their own):')
    for name, count in self_time.most_common(top):
        print('  %5.1f%%  %6d  %s' % (100.0 * count / total, count, short(name)))
    print('\nInclusive, the functions on the stack:')
    for name, count in inclusive.most_common(top):
        print('  %5.1f%%  %6d  %s' % (100.0 * count / total, count, short(name)))
    print('\nThe longest logic frames, by samples, and what they spent them on:')
    for frame, count in sorted(per_frame.items(), key=lambda item: -item[1])[:10]:
        busiest = [n for n, c in per_frame_functions[frame].most_common(40) if c >= count * 0.6]
        # The deepest function that most of the frame was in tells the most.
        print('  frame %d: %d samples; %s' % (frame, count, ' > '.join(short(n, 60) for n in busiest[-4:])))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('file')
    parser.add_argument('--debug', default=DEFAULT_DEBUG)
    parser.add_argument('--frames', help='FIRST-LAST, only these logic frames')
    parser.add_argument('--top', type=int, default=40)
    parser.add_argument('--callers', help='who calls the functions whose name contains this')
    parser.add_argument('--depth', type=int, default=3, help='callers shown per chain, std:: frames left out')
    parser.add_argument('--within', help='only the samples inside functions whose name contains this')
    args = parser.parse_args()
    with open(args.file, errors='replace') as file:
        lines = file.read().splitlines()
    if any('hang: ' in line for line in lines[:200000]) and not args.file.endswith('.profile.txt'):
        report_hang(lines, args.debug)
    else:
        frames = tuple(int(x) for x in args.frames.split('-')) if args.frames else None
        report_profile(lines, args.debug, frames, args.top, args.callers, args.within, args.depth)
    return 0


if __name__ == '__main__':
    sys.exit(main())
