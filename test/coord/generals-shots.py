#!/usr/bin/env python3
"""The pictures of coord-generals.mjs against references: generals-shots.py <out dir> <reference dir> [--make].

Each check compares a region of one picture of the engine's frame (1600x900) with the same region of its reference by the
mean difference of the pixels (0-255): the cameos and the portrait of the selected Command Center, the window of the
general's powers. Two more need no reference:
- the window opens: its region differs from the same region before it opened;
- the power bought shows on the right: the right side differs from before the purchase.
The engine's log must have no file of edits missing, no serious error and no missing string. --make writes the references
from this run (after a look at its pictures). Prints PASS or FAIL lines; exits 1 on a failure."""
import os
import sys

from PIL import Image, ImageChops, ImageStat

REGIONS = {
    'cameos': ('cc', (436, 734, 1105, 887)),
    'portrait': ('cc', (1236, 723, 1433, 829)),
    'powers': ('powers', (516, 0, 1108, 652)),
}
# The right end above the control bar, where the button of a power bought shows (the Spy Drone's).
RIGHT = (1490, 560, 1600, 650)
SAME = 28      # at most this mean difference from a reference
CHANGED = 12   # at least this mean difference for a change


def diff(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a.convert('RGB'), b.convert('RGB'))).mean) / 3


def main():
    out, refs = sys.argv[1], sys.argv[2]
    make = '--make' in sys.argv[3:]
    failed = False

    def say(ok, text):
        nonlocal failed
        failed |= not ok
        print(('PASS ' if ok else 'FAIL ') + text)

    shots = {}
    for name in ('start', 'cc', 'powers', 'bought', 'right'):
        path = os.path.join(out, name + '.png')
        if os.path.exists(path):
            shots[name] = Image.open(path)
        else:
            say(False, f'no picture {name}.png')
    os.makedirs(refs, exist_ok=True)
    for check, (shot, box) in REGIONS.items():
        if shot not in shots:
            continue
        region = shots[shot].crop(box)
        ref = os.path.join(refs, check + '.png')
        if make or not os.path.exists(ref):
            region.save(ref)
            print(f'NOTE new reference {check}.png')
            continue
        d = diff(region, Image.open(ref))
        say(d <= SAME, f'{check}: {d:.1f} from its reference (at most {SAME})')
    if 'cc' in shots and 'powers' in shots:
        box = REGIONS['powers'][1]
        d = diff(shots['powers'].crop(box), shots['cc'].crop(box))
        say(d >= CHANGED, f'the window of the powers opens: {d:.1f} from before (at least {CHANGED})')
    if 'cc' in shots and 'right' in shots:
        d = diff(shots['right'].crop(RIGHT), shots['cc'].crop(RIGHT))
        say(d >= CHANGED, f'the power bought shows on the right: {d:.1f} from before (at least {CHANGED})')
    log_path = os.path.join(out, 'engine-log.txt')
    log = open(log_path, errors='replace').read() if os.path.exists(log_path) else ''
    say(bool(log), 'the engine\'s log was read')
    for bad in ('are not there', 'Technical Difficulties', 'serious error', "MISSING: '"):
        say(bad not in log, f'the engine\'s log has no "{bad}"')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
