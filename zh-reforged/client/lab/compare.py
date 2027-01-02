# compare.py [--all] [--again=<TAG>] <out/tour-army>[:TAG]...: what the match of our server showed otherwise than their engine alone.
# Which sounds and particles a battle has is chance, so they are not compared pair by pair: a name that none of the server's
# runs has, of all the pairs given, is a difference; the more pairs, the more it says.
# --again: a second pair of runs of each, and only what differs in both pairs is told: a fight has chance in it.
# known.json holds the differences that have a reason, each with that reason: {"tour": "...", "result": "...", "what": "...", "why": "..."},
# three regular expressions that must match all of the name. They are counted; --all shows them too. The exit is 1 when a run failed or
# something else differs.
import json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
show_all = '--all' in sys.argv
again = next((a[8:] for a in sys.argv if a.startswith('--again=')), None)
CHANCE = re.compile(r'(heard|shown|battle\.his|(.*\.)?(sounds|particles|drawn)|.*([Pp]ower|[Ss]uperweapon).*\.(mine|his))$')
pool = {'sounds': ({}, {}), 'particles': ({}, {}), 'drawn': ({}, {})}
try:
    known = json.load(open(os.path.join(here, 'known.json')))
except FileNotFoundError:
    known = []


def text_of(v):
    """A value of a list as a text, without what the game rolls dice for: which of its three bodies a Technical has."""
    return re.sub(r'(TechnicalChassis)(One|Two|Three)', r'\1', str(v))


def lines_of(name, x, y):
    """The differences of one result, one short line each."""
    if x == y:
        return
    # a measure, by the "~" at its end: how fast, how long; the two games never agree to the last digit
    if name.endswith('~') and isinstance(x, (int, float)) and isinstance(y, (int, float)):
        share, step = (0.15, 0.2) if name.endswith('.speed~') else (0.5, 1.0)	# the rest hangs on the way the unit took, which is our server's own
        if abs(x - y) <= share * max(abs(x), abs(y)) + step:
            return
    if isinstance(x, dict) and isinstance(y, dict):
        for field in dict.fromkeys([*x, *y]):
            yield from lines_of(f'{name}.{field}', x.get(field), y.get(field))
    elif isinstance(x, list) and isinstance(y, list):
        a, b = [text_of(v) for v in x], [text_of(v) for v in y]
        for v in a:
            if v not in b:
                yield name, f'reference only: {v}'
        for v in b:
            if v not in a:
                yield name, f'server only: {v}'
    elif text_of(x) != text_of(y):
        yield name, f'reference {x!r}, server {y!r}'


def reason(tour, name, what):
    for k in known:
        if re.fullmatch(k['tour'], tour) and re.fullmatch(k['result'], name) and re.fullmatch(k['what'], what, re.S):
            k['times'] = k.get('times', 0) + 1
            return k['why']
    return None


def load(base, tag):
    runs = {}
    for kind in ('reference', 'server'):
        try:
            runs[kind] = json.load(open(f'{base}-{kind}{tag}/lab.json'))
        except (OSError, ValueError) as e:
            print(f'== {base.split("/")[-1]}{tag}: no result of the {kind}: {e}')
    return (runs['reference'], runs['server']) if len(runs) == 2 else None


def pictures(base, kind, tag):
    """The fewest pictures a second of a run, the start aside: under 20 the machine was busy with something else, and what is
    timed says nothing (a skirmish even goes slower then, a match of the server does not)."""
    try:
        text = open(f'{base}-{kind}{tag}/log.txt', errors='replace').read()
    except OSError:
        return None
    return min([float(n) for n in re.findall(r'Frames: ([0-9.]+) a second', text)][1:], default=None)


def jerks(run):
    """How often each kind of a template, with the worst of them; how each of the others looked is not told."""
    sums = {}
    for m in run['motion']:
        entry = sums.setdefault((m['kind'], text_of(m['template'])), [0, m['detail']])
        entry[0] += m['count']
    return sums


def differences(tour, ref, own):
    """[(where, what, why it is known or None, its key in another pair of runs)], and how many results are the same of how many."""
    found, same = [], 0
    a, b = dict(map(tuple, ref['results'])), dict(map(tuple, own['results']))
    names = dict.fromkeys([*a, *b])
    for name in names:
        lines = list(lines_of(name, a.get(name), b.get(name)))
        same += not lines
        for where, what in lines:
            if not CHANCE.match(where):
                found.append((where, what, reason(tour, where, what), (where, what if ' only: ' in what else '')))
    kind_of = lambda f: re.sub(r' \(\d+\), .*$', '', f)	# without how often and where
    theirs = {kind_of(f) for f in ref['faults']}
    for f in sorted(f for f in own['faults'] if kind_of(f) not in theirs):
        found.append(('fault', f, reason(tour, 'fault', f), ('fault', kind_of(f))))
    # a jerk that their engine alone does not have, by its kind and template
    had = jerks(ref)
    for (kind, template), (count, detail) in jerks(own).items():
        before = had.get((kind, template), [0])[0]
        if count > 2 * before + 2:
            what = f'{kind} {template} x{count} (reference {before}): {detail}'
            found.append(('motion', what, reason(tour, 'motion', what), ('motion', kind, template)))
    return found, same, len(names)


failed = False
for argument in [a for a in sys.argv[1:] if not a.startswith('--')]:
    base, _, tag = argument.partition(':')
    title = base.split('/')[-1]
    tour = title.rsplit('-', 1)[0]
    runs = load(base, tag)
    if not runs:
        failed = True
        continue
    ref, own = runs
    all_found, same, count = differences(tour, ref, own)
    excused = [f for f in all_found if f[2]]
    found = [f for f in all_found if not f[2]]
    note = ''
    if again and found:
        second = load(base, again)
        if second:
            stay = {f[3] for f in differences(tour, *second)[0]}
            note = f', {sum(f[3] not in stay for f in found)} of one pair of runs alone'
            found = [f for f in found if f[3] in stay]
    slow = [n for n in (pictures(base, kind, tag) for kind in ('reference', 'server')) if n is not None and n < 20]
    busy = f'; A BUSY MACHINE, {min(slow):.0f} pictures a second' if slow else ''
    for run in (runs, second) if again and note else (runs,):
        for kind, sides in pool.items():
            for side, one in zip(sides, run):
                for n in one['counts'].get(kind, {}):
                    if not n.startswith('Amb'):
                        side.setdefault(n, []).append(title)
    failed = failed or bool(found)
    print(f'== {title}: {same} of {count} results the same, {len(found)} differences, {len(excused)} known{note}{busy}; worst picture {ref["worstGap"]} and {own["worstGap"]} ms')
    for where, what, *_ in found:
        print(f'   {where}: {what[:400]}')
    if show_all:
        for where, what, why, _ in excused:
            print(f'   known, {why}: {where}: {what[:200]}')
for kind, sides in pool.items():
    for word, x, y in (('reference', *sides), ('server', sides[1], sides[0])):
        for n in sorted(set(x) - set(y), key=lambda n: (-len(x[n]), n)):
            what = f'{word} only: {n}'
            why = reason('all', kind, what)
            if not why:
                failed = True
                print(f'{kind}, {what} ({len(x[n])}: {" ".join(x[n][:4])})')
            elif show_all:
                print(f'{kind}, known, {why}: {what}')
sys.exit(1 if failed else 0)
