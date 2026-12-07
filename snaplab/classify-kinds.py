#!/usr/bin/env python3
# The bytes of the snapshots by class of what the client could do itself, from the CSV of snapparts (CSV=) and the
# INI of the game (bigx.py):  classify-kinds.py <ini dir> <kinds.csv> [A-candidates file of ocl-classes]
#   A  only for show: debris, hulks, the other objects that object creation lists make for show
#   B  matters, but flies predictably: projectiles and missiles
#   C  fields of the rest that the client could work out: the tilt of what drives on the ground, model conditions
#   D  the rest
import csv, importlib.util, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('ini_objects', os.path.join(here, 'ini-objects.py'))
ini = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ini)
objects = ini.load(sys.argv[1])
rows = list(csv.DictReader(open(sys.argv[2])))
for_show = set()
if len(sys.argv) > 3:
    section = None
    for line in open(sys.argv[3]):
        if line.startswith('=='):
            section = line
        elif section and 'A candidate' in section and line.strip():
            for_show.add(line.split('|')[0].strip())

def facts(name):
    text = ini.summary(objects, name)
    kinds = (re.search(r'KindOf: (.*)', text) or [None, ''])[1].split()
    modules = [x.split()[1] for x in (re.search(r'modules: (.*)', text) or [None, ''])[1].split(', ') if ' ' in x]
    return kinds, modules

def klass(name):
    kinds, modules = facts(name)
    if name == 'GenericDebris':
        return 'A debris', kinds, modules
    if 'HULK' in kinds:
        return 'A hulk', kinds, modules
    if name in for_show:
        return 'A other for show', kinds, modules
    if 'LaserUpdate' in modules:
        return 'A laser beam', kinds, modules
    if any(k in kinds for k in ('PROJECTILE', 'SMALL_MISSILE', 'BALLISTIC_MISSILE')) or \
            any(m in modules for m in ('DumbProjectileBehavior', 'MissileAIUpdate', 'NeutronMissileUpdate')):
        return 'B projectile', kinds, modules
    return 'D', kinds, modules

total = sum(float(r['bytes']) for r in rows)
classes, fields = {}, {}
for r in rows:
    c, kinds, modules = klass(r['kind'])
    b = float(r['bytes'])
    entry = classes.setdefault(c, [0.0, 0.0, []])
    entry[0] += b
    entry[1] += float(r['new_bytes'])
    entry[2].append((b, r['kind']))
    if c == 'D':
        air = 'AIRCRAFT' in kinds or any(m in modules for m in ('JetAIUpdate', 'ChinookAIUpdate'))
        for f in ('motion (track)', 'position', 'orientation', 'tilt', 'model condition', 'turret', 'id+base', 'mask'):
            key = f + (' of aircraft' if f == 'tilt' and air else '')
            fields[key] = fields.get(key, 0.0) + float(r[f])
print('%.0f bytes a snapshot' % total)
for c, (b, new, kinds) in sorted(classes.items(), key=lambda x: -x[1][0]):
    top = ', '.join('%s %.1f%%' % (k, 100 * v / total) for v, k in sorted(kinds, reverse=True)[:6])
    print('%-18s %6.1f B %5.1f%%  (%.1f%% of it when new)  %d kinds: %s' % (c, b, 100 * b / total, 100 * new / b if b else 0, len(kinds), top))
print('the fields of D:')
for f, b in sorted(fields.items(), key=lambda x: -x[1]):
    print('  %-22s %6.1f B %5.1f%%' % (f, b, 100 * b / total))
