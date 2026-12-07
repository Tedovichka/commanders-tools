#!/usr/bin/env python3
# What the INI of the game says of objects, for the question whether the client could make them itself:
# their KindOf, body, modules, weapons, geometry and what they inherit, from a folder of INI files (bigx.py):
#   ini-objects.py <ini dir> <object name>...        one paragraph per object
#   ini-objects.py <ini dir> --ocl                   the objects that object creation lists make, with their nuggets
import os, re, sys

def strip(line):
    return line.split(';', 1)[0].split('//', 1)[0].rstrip()

def load(root):
    objects = {}
    for folder, _, files in os.walk(root):
        for name in files:
            if not name.endswith('.ini'):
                continue
            path = os.path.join(folder, name)
            current = None
            for raw in open(path, encoding='latin-1'):
                line = strip(raw)
                m = re.match(r'^(Object|ChildObject|ObjectReskin)\s+(\S+)(?:\s+(\S+))?', line)
                if m:
                    current = {'name': m[2], 'parent': m[3] if m[1] != 'Object' else None, 'file': os.path.relpath(path, root), 'lines': []}
                    objects[m[2]] = current
                    continue
                if '=' not in line and re.match(r'^(ObjectCreationList|Weapon|Locomotor|FXList|ParticleSystem|Armor|CommandButton|CommandSet|Upgrade|SpecialPower|Science|DamageFX)\s', line):
                    current = None
                    continue
                if current is not None and line.strip():
                    current['lines'].append(line.strip())
    return objects

def summary(objects, name):
    o = objects.get(name)
    if o is None:
        return '%s: not in the INI' % name
    chain, lines = [], []
    while o is not None:
        chain.append(o['name'])
        lines = o['lines'] + lines
        o = objects.get(o['parent']) if o['parent'] else None
    kinds, modules, weapons, geometry, other = [], [], [], [], []
    for line in lines:
        key, _, value = line.partition('=')
        key, value = key.strip(), value.strip()
        if key == 'KindOf':
            kinds = value.split()
        elif key in ('Body', 'Behavior', 'Draw', 'ClientUpdate'):
            modules.append('%s %s' % (key, value.split()[0] if value else ''))
        elif key == 'Weapon':
            weapons.append(value.split()[-1])
        elif key.startswith('Geometry'):
            geometry.append('%s=%s' % (key, value))
        elif key in ('MaxHealth', 'EditorSorting', 'IsTrainable', 'Side', 'BuildCost', 'VisionRange', 'ShroudClearingRange'):
            other.append('%s=%s' % (key, value))
    text = '%s (%s%s)\n' % (name, chain[0] if len(chain) == 1 else ' < '.join(chain), ', ' + objects[name]['file'])
    text += '  KindOf: %s\n' % ' '.join(kinds)
    text += '  modules: %s\n' % ', '.join(modules)
    text += '  weapons: %s\n' % (', '.join(sorted(set(w for w in weapons if w != 'NONE'))) or 'none')
    text += '  geometry: %s; %s' % (' '.join(geometry), ' '.join(other))
    return text

def ocl_objects(root):
    """The object creation lists and the objects their nuggets make: CreateObject, CreateDebris with ObjectNames."""
    found = {}
    for folder, _, files in os.walk(root):
        for name in files:
            if name.lower() != 'objectcreationlist.ini':
                continue
            ocl, nugget = None, None
            for raw in open(os.path.join(folder, name), encoding='latin-1'):
                line = strip(raw).strip()
                m = re.match(r'^ObjectCreationList\s+(\S+)', line)
                if m:
                    ocl = m[1]
                    continue
                m = re.match(r'^(CreateObject|CreateDebris|DeliverPayload|FireWeapon|Attack|ApplyRandomForce|SpawnUnit)\b', line)
                if m:
                    nugget = m[1]
                    continue
                m = re.match(r'^(ObjectNames|PutInContainer|Transport|Payload)\s*=\s*(.+)', line)
                if m and ocl:
                    for obj in m[2].split():
                        if not re.match(r'^\d+$', obj):
                            found.setdefault(obj, set()).add('%s %s.%s' % (ocl, nugget, m[1]))
    return found

if __name__ == '__main__':
    objects = load(sys.argv[1])
    if sys.argv[2:3] == ['--ocl']:
        for obj, uses in sorted(ocl_objects(sys.argv[1]).items()):
            print('%s  <- %d uses, e.g. %s' % (obj, len(uses), sorted(uses)[0]))
    else:
        for name in sys.argv[2:]:
            print(summary(objects, name))
