#!/usr/bin/env python3
"""The armies of the battle test: a scenario file of the game server (see applyScenario in
AuthoritativeServer.cpp) with a part for each player, its units in rows in front of its start.

  gen-armies.py <players> <units per player> [--mixed] [--attack <seconds> [--every <seconds>]] > scenario.txt

The units stand from the start of their player ("origin start"): x towards the middle of the map,
y to the side. Each player gets the units of its faction (USA, China, GLA in turn, as run.sh gives
the slots), with --mixed of all three. --attack lets the server order the attack-move itself, for
the players that no test client orders (the computer players of a lobby game, a browser player).

--ring <map> [--maps <.big>] [--inner R] [--dense F] [--starts 0,1,...] packs the armies around the middle of the starts
instead, in contact from the first second (the benchmark of the graphics, tools/benchmark): each army fills the
sector of the ring on the side of its start, its rows arcs from R (150) outwards, the units F (1) times as far apart
as in the rows of --forward, its front rows beside those of its neighbours. The objects have the coordinates of the map (no origin line), facing the middle. They keep off
cliffs, the edge of the map and its structures, which map-survey.py reads from the .big of the maps (MapsZH.big of
the game by default); the base stays at the start. --starts are the start positions of the slots, as gameOptions
gives them (battle.sh STARTS). --reserve N [--reserve-from R] gives each army N more units in rows from R (1500) out,
off the screen of a camera on the ring, which the attack-moves bring into the fight over the first minute.
"""
import argparse
import importlib.util
import math
import os
import sys

# Template, share of the army, spacing in world units. Rows go from the front: tanks, infantry,
# artillery and support, aircraft (helicopters: jets, the Comanche of Zero Hour too, need an airfield, the server leaves them out).
FACTIONS = {
    'USA': [
        ('AmericaTankCrusader', 20, 26), ('AmericaTankPaladin', 10, 26), ('AmericaVehicleHumvee', 8, 26),
        ('AmericaInfantryRanger', 25, 12), ('AmericaInfantryMissileDefender', 15, 12),
        ('AmericaVehicleTomahawk', 8, 28), ('AmericaTankAvenger', 4, 26),
        ('AmericaVehicleChinook', 10, 40),
    ],
    'China': [
        ('ChinaTankBattleMaster', 20, 26), ('ChinaTankOverlord', 8, 34), ('ChinaTankGattling', 10, 26),
        ('ChinaInfantryRedguard', 25, 12), ('ChinaInfantryTankHunter', 15, 12),
        ('ChinaVehicleInfernoCannon', 8, 28), ('ChinaVehicleNukeLauncher', 4, 30),
        ('ChinaVehicleHelix', 10, 40),
    ],
    'GLA': [
        ('GLATankScorpion', 20, 26), ('GLATankMarauder', 10, 26), ('GLAVehicleTechnical', 8, 26),
        ('GLAInfantryRebel', 25, 12), ('GLAInfantryTunnelDefender', 15, 12),
        ('GLAVehicleRocketBuggy', 10, 26), ('GLAVehicleQuadCannon', 7, 26), ('GLAVehicleToxinTruck', 5, 26),
    ],
}
ORDER = ['USA', 'China', 'GLA']
# A network game is lost with the last building that counts for victory (MP_COUNT_FOR_VICTORY): each player keeps a
# small base at its start, far behind its army. A command center alone does not hold: a computer player of a general
# destroys it when it loads its build list (AISkirmishPlayer::adjustBuildList) and does not build its own again,
# so the base has three more structures, beside the start (x towards the middle, y to the side).
BASE = {
    'USA': [('AmericaCommandCenter', 0, 0), ('AmericaBarracks', 0, 330), ('AmericaWarFactory', 0, -330), ('AmericaPowerPlant', 250, 0)],
    'China': [('ChinaCommandCenter', 0, 0), ('ChinaBarracks', 0, 330), ('ChinaWarFactory', 0, -330), ('ChinaPowerPlant', 250, 0)],
    'GLA': [('GLACommandCenter', 0, 0), ('GLABarracks', 0, 330), ('GLAArmsDealer', 0, -330), ('GLASupplyStash', 250, 0)],
}
AIRCRAFT = {'AmericaVehicleChinook', 'ChinaVehicleHelix'}
WIDTH = 640       # The width of the rows, across the direction to the middle
FIRST_ROW = 120   # The distance of the first row from the start, by default


def counts(mix, units):
    """The number of each template: the shares of the mix, rounded so that they add up to units."""
    total = sum(share for _, share, _ in mix)
    exact = [units * share / total for _, share, _ in mix]
    result = [int(x) for x in exact]
    for i in sorted(range(len(mix)), key=lambda i: exact[i] - result[i], reverse=True)[:units - sum(result)]:
        result[i] += 1
    return result


def army(faction, units, mixed, first_row=FIRST_ROW):
    if mixed:
        mix = [entry for name in ORDER for entry in FACTIONS[name]]
    else:
        mix = FACTIONS[faction]
    numbers = counts(mix, units)
    # Ground units first, aircraft in the last rows, each kind in its own rows.
    kinds = [(t, n, s) for (t, _, s), n in zip(mix, numbers) if n > 0]
    kinds.sort(key=lambda k: k[0] in AIRCRAFT)
    objects = []
    x = first_row
    for template, number, spacing in kinds:
        per_row = max(1, WIDTH // spacing)
        for i in range(number):
            row, column = divmod(i, per_row)
            in_row = min(per_row, number - row * per_row)
            y = (column - (in_row - 1) / 2.0) * spacing
            objects.append((template, x + row * spacing, y))
        x += ((number + per_row - 1) // per_row) * spacing
    return objects


MAPS_BIG = os.path.join(os.path.realpath(os.path.expanduser('~/commanders-host/zh')), 'MapsZH.big')
GAP = 16          # Between the sectors of two armies of the ring
# How far a unit keeps from an object of the map, by words of its template, the first that matches: none from roads,
# sounds and trees (crushed), about the size of the others, 12 for one not named here.
CLEARANCE = [
    (('Road', 'Lane', 'Sidewalk', 'Amb_', 'Scorch', 'ParkingLines', 'Tree', 'Shrub', 'Bush', 'Grass'), 0),
    (('Station', 'Repairbay', 'Quonset', 'Hotel', 'Highrise', 'Apartment', 'Office'), 60),
    (('Derrick', 'Storage', 'OilTank', 'ReinforcementPad', 'Tent', 'Bus', 'Truck', 'Hut', 'House', 'Building', 'Retail'), 40),
    (('WaterTower', 'FuelTank', 'Cart', 'Car', 'Billboard', 'Supply', 'ShippingCrate', 'Tower', 'Rock'), 25),
    (('SandBag', 'Sandbag', 'Barricade', 'Wall'), 14),
    (('Cone', 'Barrel', 'Drum', 'Tire', 'Cross', 'Crate', 'Chunk', 'Sign', 'FirePit', 'Pump', 'OutHouse'), 8),
]


def load_map(name, big):
    """The start positions, the heights and the objects of a map of the .big, by map-survey.py."""
    here = os.path.dirname(os.path.abspath(__file__))
    for path in (os.path.join(here, 'map-survey.py'), os.path.join(here, '..', 'benchmark', 'map-survey.py')):
        if os.path.exists(path):
            spec = importlib.util.spec_from_file_location('survey', path)
            survey = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(survey)
            break
    else:
        sys.exit('no map-survey.py beside gen-armies.py or in ../benchmark')
    for entry, data in survey.read_big(big):
        if entry.lower().replace('\\', '/').endswith('/%s.map' % name.lower()):
            return survey, survey.parse_map(data)
    sys.exit('no map %s in %s' % (name, big))


class Ground:
    def __init__(self, survey, info):
        self.survey, self.info = survey, info
        self.border, self.width, self.h = info['border'], info['width'], info['heights']
        bx, by = info['boundaries'][0]
        self.size = (bx * survey.MAP_XY_FACTOR, by * survey.MAP_XY_FACTOR)
        self.blocks = []
        for template, x, y in info.get('objects', []):
            radius = next((r for words, r in CLEARANCE if any(word in template for word in words)), 12)
            if radius:
                self.blocks.append((x, y, float(radius)))

    def height(self, x, y):
        i, j = int(x / 10.0) + self.border, int(y / 10.0) + self.border
        return self.h[j * self.width + i] * self.survey.MAP_HEIGHT_SCALE

    def cliff(self, x, y):
        i, j = int(x / 10.0) + self.border, int(y / 10.0) + self.border
        corners = [self.h[j * self.width + i], self.h[j * self.width + i + 1], self.h[(j + 1) * self.width + i], self.h[(j + 1) * self.width + i + 1]]
        return (max(corners) - min(corners)) * self.survey.MAP_HEIGHT_SCALE > self.survey.CLIFF_RANGE

    def connect(self, middle):
        """The cells that a unit walks to from the middle, around cliffs: no unit stands on a mesa with no way down."""
        self.reach = bytearray(self.width * self.info['height'])
        start = (int(middle[1] / 10.0) + self.border) * self.width + int(middle[0] / 10.0) + self.border
        todo = [start]
        self.reach[start] = 1
        while todo:
            cell = todo.pop()
            j, i = divmod(cell, self.width)
            x, y = (i - self.border + 0.5) * 10.0, (j - self.border + 0.5) * 10.0
            if not (0 < x < self.size[0] and 0 < y < self.size[1]) or self.cliff(x, y):
                continue
            for other in (cell - 1, cell + 1, cell - self.width, cell + self.width):
                if not self.reach[other]:
                    self.reach[other] = 1
                    todo.append(other)

    def free(self, x, y, radius):
        if not (radius < x < self.size[0] - radius and radius < y < self.size[1] - radius):
            return False
        if not self.reach[(int(y / 10.0) + self.border) * self.width + int(x / 10.0) + self.border]:
            return False
        for dx, dy in ((0, 0), (radius, 0), (-radius, 0), (0, radius), (0, -radius)):
            if self.cliff(x + dx, y + dy):
                return False
        return all((x - bx) ** 2 + (y - by) ** 2 >= (r + radius) ** 2 for bx, by, r in self.blocks)


def ring(kinds, middle, low, high, inner, ground):
    """The units of one army in the sector of the ring from angle low to high: rows of arcs from inner outwards, each
    kind in its own rows, each row filled from the middle of the sector out. (template, x, y, angle) each."""
    objects = []
    radius = inner
    centre = (low + high) / 2.0
    for template, number, spacing in kinds:
        left = number
        while left > 0:
            step = spacing / radius
            reach = (high - low) / 2.0 - (GAP / 2.0 + spacing / 2.0) / radius
            k = 0
            while left > 0 and k * step <= reach:
                for side in ((0,) if k == 0 else (k, -k)):
                    a = centre + side * step
                    x, y = middle[0] + radius * math.cos(a), middle[1] + radius * math.sin(a)
                    if left > 0 and ground.free(x, y, spacing / 2.0):
                        objects.append((template, x, y, math.atan2(middle[1] - y, middle[0] - x)))
                        left -= 1
                k += 1
            radius += spacing
            if radius > 3000:
                sys.exit('no room in the ring for %s' % template)
    return objects, radius


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('players', type=int)
    parser.add_argument('units', type=int)
    parser.add_argument('--mixed', action='store_true', help='every player gets units of all factions')
    parser.add_argument('--attack', type=float, help='the server orders the attack-move this long after the start')
    parser.add_argument('--every', type=float, default=0.0, help='and again so often')
    parser.add_argument('--forward', type=float, default=FIRST_ROW, help='the distance of the first row from the start')
    parser.add_argument('--attack-slots', help='the slots that get the attackMove lines, comma separated, by default all')
    parser.add_argument('--slots', help='the slots of the players, comma separated, by default 0 to players-1')
    parser.add_argument('--ring', metavar='MAP', help='pack the armies in a ring around the middle of the starts of this map')
    parser.add_argument('--maps', default=MAPS_BIG, help='the .big with the map of --ring')
    parser.add_argument('--inner', type=float, default=150.0, help='the radius of the front rows of the ring')
    parser.add_argument('--starts', help='the start positions of the slots (0 for Player_1_Start), by default 0 to players-1')
    parser.add_argument('--dense', type=float, default=1.0, help='the spacing of the units of the ring times this')
    parser.add_argument('--reserve', type=int, default=0, help='more units of each army of the ring, standing further out')
    parser.add_argument('--reserve-from', type=float, default=1500.0, help='the radius of the first row of the reserve')
    args = parser.parse_args()
    slots = [int(s) for s in args.slots.split(',')] if args.slots else list(range(args.players))
    if args.ring:
        return write_ring(args, slots)
    out = sys.stdout
    out.write('# The battle test of tools/battle-test: %d players with %d units each %.0f from their starts towards the middle,\n'
              '# and a base of four structures at each start%s\n' % (len(slots), args.units, args.forward,
              '; the armies of slots %s attack-move to the middle %g s after the start and again every %g s'
              % (args.attack_slots or ','.join(str(n) for n in slots), args.attack, args.every) if args.attack is not None else ''))
    next_id = 1
    for index, slot in enumerate(slots):
        faction = ORDER[index % len(ORDER)]
        out.write('slot %d\n' % slot)
        out.write('origin start\n')
        out.write('money 100000\n')
        out.write('rank 1\n')
        attackers = [int(n) for n in args.attack_slots.split(',')] if args.attack_slots else slots
        if args.attack is not None and slot in attackers:
            out.write('attackMove %g %g\n' % (args.attack, args.every))
        for template, x, y in BASE[faction] + army(faction, args.units, args.mixed, args.forward):
            # object <template> <x> <y> <z> <angle> <health> <veterancy> <construction> <id> <container> <upgrades>
            out.write('object %s %.1f %.1f 0 0 1.000 0 -1.0 %d 0 -\n' % (template, x, y, next_id))
            next_id += 1



def write_ring(args, slots):
    survey, info = load_map(args.ring, args.maps)
    ground = Ground(survey, info)
    places = [int(s) for s in args.starts.split(',')] if args.starts else list(range(len(slots)))
    starts = [info['starts'][place + 1] for place in places]
    # The middle of the starts of the players, as the server's attackMove (middleOfStarts).
    middle = (sum(x for x, _ in starts) / len(starts), sum(y for _, y in starts) / len(starts))
    angles = [math.atan2(y - middle[1], x - middle[0]) for x, y in starts]
    order = sorted(range(len(slots)), key=lambda i: angles[i])
    sectors = {}
    for n, i in enumerate(order):
        before, after = angles[order[n - 1]], angles[order[(n + 1) % len(order)]]
        low = angles[i] - ((angles[i] - before) % (2 * math.pi)) / 2.0
        high = angles[i] + ((after - angles[i]) % (2 * math.pi)) / 2.0
        sectors[i] = (low, high)
    ground.connect(middle)
    # The bases at the starts, which the units keep off as they keep off the structures of the map.
    bases = []
    for index, (sx, sy) in enumerate(starts):
        forward = math.atan2(middle[1] - sy, middle[0] - sx)
        for t, bx, by in BASE[ORDER[index % len(ORDER)]]:
            x, y = sx + bx * math.cos(forward) - by * math.sin(forward), sy + bx * math.sin(forward) + by * math.cos(forward)
            bases.append((t, x, y, forward))
            ground.blocks.append((x, y, 80.0))
    out = sys.stdout
    out.write('# The armies of tools/battle-test packed in a ring on %s: %d players with %d units each, the front rows %.0f from\n'
              '# the middle of the starts %.0f %.0f, each army in the sector on the side of its start, and a base at each start%s\n'
              % (args.ring, len(slots), args.units, args.inner, middle[0], middle[1],
                 '; all attack-move to the middle %g s after the start and again every %g s' % (args.attack, args.every)
                 if args.attack is not None else ''))
    if args.reserve:
        out.write('# and a reserve of %d units more each from %.0f out, which the attack-moves bring into the fight later\n'
                  % (args.reserve, args.reserve_from))
    next_id = 1
    for index, slot in enumerate(slots):
        faction = ORDER[index % len(ORDER)]
        mix = [entry for name in ORDER for entry in FACTIONS[name]] if args.mixed else FACTIONS[faction]
        units = []
        for number, inner in ((args.units, args.inner), (args.reserve, args.reserve_from)):
            kinds = [(t, n, sp * args.dense) for (t, _, sp), n in zip(mix, counts(mix, number)) if n > 0]
            kinds.sort(key=lambda k: k[0] in AIRCRAFT)
            placed, reach = ring(kinds, middle, sectors[index][0], sectors[index][1], inner, ground)
            units += placed
            if number:
                print('slot %d: start %.0f %.0f, sector %.0f to %.0f degrees, %d units in rows from %.0f to %.0f from the middle'
                      % (slot, starts[index][0], starts[index][1], math.degrees(sectors[index][0]), math.degrees(sectors[index][1]),
                         number, inner, reach), file=sys.stderr)
            if number and inner == args.inner and args.reserve and reach > args.reserve_from:
                sys.exit('the rows of slot %d reach %.0f, past the reserve from %.0f' % (slot, reach, args.reserve_from))
        out.write('slot %d\n' % slot)
        out.write('money 100000\n')
        out.write('rank 1\n')
        attackers = [int(n) for n in args.attack_slots.split(',')] if args.attack_slots else slots
        if args.attack is not None and slot in attackers:
            out.write('attackMove %g %g\n' % (args.attack, args.every))
        base = bases[index * 4:index * 4 + 4]
        for template, x, y, angle in base + units:
            # Aircraft keep the height they are given, on the ground here; the server puts the others on it.
            z = ground.height(x, y) if template in AIRCRAFT else 0.0
            out.write('object %s %.1f %.1f %.1f %.4f 1.000 0 -1.0 %d 0 -\n' % (template, x, y, z, angle, next_id))
            next_id += 1


if __name__ == '__main__':
    main()
