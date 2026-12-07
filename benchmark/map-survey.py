#!/usr/bin/env python3
"""How flat the middle of each map is, for a benchmark that fights there: the maps of a .big of the game, or .map files.

    map-survey.py <MapsZH.big | file.map>... [--radius R] [--map NAME] [--heights out.pgm]

For each map:
- its playable size and its start positions (the waypoints Player_<n>_Start);
- around the middle of the starts, within R world units (700 by default): the spread of the ground's height
  (p5 to p95), the share of cliff cells (the 4 corners of a cell more than 9.8 apart, as setCellCliffFlagFromHeights
  of the engine) and the share of water (inside a polygon trigger of a water area or a river, and the ground below
  the height of its points).
--map NAME also prints the starts of that map, and --heights writes its heightmap as a PNG picture, the heights
stretched to black and white, cliff cells red, water blue, the starts and the middle of the starts yellow.
The formats are those of the engine: BIGF, RefPack ("EAR\\0", EAC/refdecode.cpp), zlib ("ZL5\\0"), the data chunks of
DataChunk.cpp, HeightMapData of WorldHeightMap.cpp, Object of WorldHeightMap::ParseObjectData and PolygonTriggers of
PolygonTrigger.cpp.
"""
import argparse
import math
import os
import struct
import sys
import zlib

MAP_XY_FACTOR = 10.0
MAP_HEIGHT_SCALE = MAP_XY_FACTOR / 16.0
CLIFF_RANGE = 9.8


def read_big(path):
    with open(path, 'rb') as f:
        data = f.read()
    if data[:4] not in (b'BIGF', b'BIG4'):
        sys.exit('%s is not a .big' % path)
    count = struct.unpack_from('>I', data, 8)[0]
    position = 16
    for _ in range(count):
        offset, size = struct.unpack_from('>II', data, position)
        end = data.index(b'\0', position + 8)
        name = data[position + 8:end].decode('latin-1')
        position = end + 1
        yield name, data[offset:offset + size]


def refpack(src):
    i = 0
    kind = (src[0] << 8) | src[1]
    i = 2
    width = 4 if kind & 0x8000 else 3
    if kind & 0x100:
        i += width
    size = int.from_bytes(src[i:i + width], 'big')
    i += width
    out = bytearray()
    while True:
        first = src[i]
        if not first & 0x80:
            second = src[i + 1]
            i += 2
            run = first & 3
            out += src[i:i + run]
            i += run
            offset = ((first & 0x60) << 3) + second + 1
            length = ((first & 0x1c) >> 2) + 3
        elif not first & 0x40:
            second, third = src[i + 1], src[i + 2]
            i += 3
            run = second >> 6
            out += src[i:i + run]
            i += run
            offset = ((second & 0x3f) << 8) + third + 1
            length = (first & 0x3f) + 4
        elif not first & 0x20:
            second, third, forth = src[i + 1], src[i + 2], src[i + 3]
            i += 4
            run = first & 3
            out += src[i:i + run]
            i += run
            offset = (((first & 0x10) >> 4) << 16) + (second << 8) + third + 1
            length = (((first & 0x0c) >> 2) << 8) + forth + 5
        else:
            i += 1
            run = ((first & 0x1f) << 2) + 4
            if run <= 112:
                out += src[i:i + run]
                i += run
                continue
            run = first & 3
            out += src[i:i + run]
            break
        start = len(out) - offset
        for k in range(length):
            out.append(out[start + k])
    if len(out) != size:
        raise ValueError('refpack gave %d bytes, not %d' % (len(out), size))
    return bytes(out)


def unpack(data):
    if data[:4] == b'EAR\0':
        return refpack(data[8:])
    if data[:2] == b'ZL' and data[3:4] == b'\0':
        return zlib.decompress(data[8:])
    return data


class Reader:
    def __init__(self, data, position, end):
        self.data, self.position, self.end = data, position, end

    def take(self, fmt):
        values = struct.unpack_from('<' + fmt, self.data, self.position)
        self.position += struct.calcsize('<' + fmt)
        return values if len(values) > 1 else values[0]

    def string(self):
        length = self.take('H')
        text = self.data[self.position:self.position + length].decode('latin-1')
        self.position += length
        return text

    def wide(self):
        length = self.take('H')
        text = self.data[self.position:self.position + 2 * length].decode('utf-16-le', 'replace')
        self.position += 2 * length
        return text

    def dict(self, names):
        values = {}
        for _ in range(self.take('H')):
            key_type = self.take('i')
            kind, key = key_type & 0xff, names.get(key_type >> 8, '?')
            values[key] = [lambda: self.take('B') != 0, lambda: self.take('i'), lambda: self.take('f'),
                           self.string, self.wide][kind]()
        return values


def chunks(data, position, end, names):
    """The chunks from position to end: (name, version, start of the data, end of the data)."""
    while position + 10 <= end:
        ident, version, size = struct.unpack_from('<IHi', data, position)
        start = position + 10
        yield names.get(ident, '?'), version, start, start + size
        position = start + size


def parse_map(data):
    data = unpack(data)
    if data[:4] != b'CkMp':
        raise ValueError('no CkMp')
    count = struct.unpack_from('<i', data, 4)[0]
    position = 8
    names = {}
    for _ in range(count):
        length = data[position]
        name = data[position + 1:position + 1 + length].decode('latin-1')
        ident = struct.unpack_from('<I', data, position + 1 + length)[0]
        names[ident] = name
        position += 1 + length + 4
    result = {'starts': {}, 'water': []}
    for name, version, start, end in chunks(data, position, len(data), names):
        r = Reader(data, start, end)
        if name == 'HeightMapData':
            width, height = r.take('i'), r.take('i')
            border = r.take('i') if version >= 3 else 0
            if version >= 4:
                boundaries = [r.take('ii') for _ in range(r.take('i'))]
            else:
                boundaries = [(width - 2 * border, height - 2 * border)]
            size = r.take('i')
            result.update(width=width, height=height, border=border, boundaries=boundaries,
                          heights=data[r.position:r.position + size])
        elif name == 'ObjectsList':
            for child, child_version, child_start, child_end in chunks(data, start, end, names):
                if child != 'Object':
                    continue
                o = Reader(data, child_start, child_end)
                x, y, z, angle = o.take('ffff')
                o.take('i')
                template = o.string()
                properties = o.dict(names)
                waypoint = properties.get('waypointName', '')
                if waypoint.startswith('Player_') and waypoint.endswith('_Start'):
                    result['starts'][int(waypoint[7:-6])] = (x, y)
                elif 'waypointID' not in properties:
                    result.setdefault('objects', []).append((template, x, y))
        elif name == 'PolygonTriggers':
            for _ in range(r.take('i')):
                r.string()
                if version >= 4:
                    r.string()
                r.take('i')
                water = r.take('B') if version >= 2 else 0
                river = 0
                if version >= 3:
                    river = r.take('B')
                    r.take('i')
                points = [r.take('iii') for _ in range(r.take('i'))]
                if (water or river) and len(points) > 2:
                    # The water stands at the height of its points: ground above it is dry.
                    result['water'].append(([p[:2] for p in points], max(p[2] for p in points)))
    return result


def inside(x, y, polygon):
    hit = False
    j = len(polygon) - 1
    for i in range(len(polygon)):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def survey(info, radius, middle=None):
    width, border, h = info['width'], info['border'], info['heights']
    starts = info['starts']
    if middle is None:
        if starts:
            middle = (sum(p[0] for p in starts.values()) / len(starts), sum(p[1] for p in starts.values()) / len(starts))
        else:
            bx, by = info['boundaries'][0]
            middle = (bx * MAP_XY_FACTOR / 2, by * MAP_XY_FACTOR / 2)
    cells = int(radius / MAP_XY_FACTOR) + 1
    cx, cy = int(middle[0] / MAP_XY_FACTOR) + border, int(middle[1] / MAP_XY_FACTOR) + border
    heights, cliffs, wet, total = [], 0, 0, 0
    water = info['water']
    for j in range(cy - cells, cy + cells + 1):
        for i in range(cx - cells, cx + cells + 1):
            wx, wy = (i - border + 0.5) * MAP_XY_FACTOR, (j - border + 0.5) * MAP_XY_FACTOR
            if (wx - middle[0]) ** 2 + (wy - middle[1]) ** 2 > radius ** 2:
                continue
            if not (0 <= i < width - 1 and 0 <= j < info['height'] - 1):
                continue
            corners = [h[j * width + i], h[j * width + i + 1], h[(j + 1) * width + i], h[(j + 1) * width + i + 1]]
            total += 1
            heights.append(sum(corners) / 4.0 * MAP_HEIGHT_SCALE)
            if (max(corners) - min(corners)) * MAP_HEIGHT_SCALE > CLIFF_RANGE:
                cliffs += 1
            if water and any(heights[-1] < level and inside(wx, wy, p) for p, level in water):
                wet += 1
    heights.sort()
    if not heights:
        return middle, 0, 0, 0, 0
    p5, p95 = heights[int(0.05 * len(heights))], heights[int(0.95 * len(heights)) - 1]
    mean = sum(heights) / len(heights)
    std = math.sqrt(sum((v - mean) ** 2 for v in heights) / len(heights))
    return middle, p95 - p5, std, 100.0 * cliffs / total, 100.0 * wet / total


def write_png(path, info, middle):
    width, height, border, h = info['width'], info['height'], info['border'], info['heights']
    low, high = min(h), max(h)
    marks = list(info['starts'].values()) + [middle]
    rows = []
    # Rows from the top of the picture: y grows up in the world.
    for j in range(height - 1, -1, -1):
        row = bytearray(b'\0')
        for i in range(width):
            v = h[j * width + i]
            grey = (v - low) * 255 // max(1, high - low)
            pixel = (grey, grey, grey)
            if i < width - 1 and j < height - 1:
                corners = [v, h[j * width + i + 1], h[(j + 1) * width + i], h[(j + 1) * width + i + 1]]
                wx, wy = (i - border + 0.5) * MAP_XY_FACTOR, (j - border + 0.5) * MAP_XY_FACTOR
                if (max(corners) - min(corners)) * MAP_HEIGHT_SCALE > CLIFF_RANGE:
                    pixel = (220, 40, 40)
                elif any(v * MAP_HEIGHT_SCALE < level and inside(wx, wy, p) for p, level in info['water']):
                    pixel = (40, 80, 220)
                if any(abs(wx - x) < 40 and abs(wy - y) < 40 for x, y in marks):
                    pixel = (255, 220, 0)
            row += bytes(pixel)
        rows.append(bytes(row))

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b''))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('files', nargs='+')
    parser.add_argument('--radius', type=float, default=700.0)
    parser.add_argument('--map', help='the map to print the starts of')
    parser.add_argument('--heights', help='with --map: write its heightmap as a PNG picture')
    args = parser.parse_args()
    maps = []
    for path in args.files:
        if path.lower().endswith('.big'):
            maps += [(name, data) for name, data in read_big(path) if name.lower().endswith('.map')]
        else:
            with open(path, 'rb') as f:
                maps.append((path, f.read()))
    rows = []
    for name, data in maps:
        short = os.path.basename(name.replace('\\', '/'))[:-4]
        try:
            info = parse_map(data)
        except Exception as error:   # A map that the survey cannot read is named, not fatal
            print('%s: %s' % (short, error), file=sys.stderr)
            continue
        if 'heights' not in info:
            continue
        middle, spread, std, cliffs, wet = survey(info, args.radius)
        bx, by = info['boundaries'][0]
        rows.append((cliffs + wet, spread, short, len(info['starts']), bx * MAP_XY_FACTOR, by * MAP_XY_FACTOR, middle, spread, std, cliffs, wet))
        if args.map and short.lower() == args.map.lower():
            print('%s: %dx%d cells, border %d, playable %s, %d water polygons' % (
                short, info['width'], info['height'], info['border'], info['boundaries'], len(info['water'])))
            for slot, (x, y) in sorted(info['starts'].items()):
                print('  start %d: %.0f %.0f, %.0f from the middle %.0f %.0f' % (
                    slot, x, y, math.hypot(x - middle[0], y - middle[1]), middle[0], middle[1]))
            for r in (300, 500, 700, 900, 1200):
                _, s, d, c, w = survey(info, r, middle)
                print('  within %4d: height p5-p95 %5.1f, std %5.1f, cliffs %4.1f%%, water %4.1f%%' % (r, s, d, c, w))
            near = {}
            for template, x, y in info.get('objects', []):
                if math.hypot(x - middle[0], y - middle[1]) <= args.radius:
                    near[template] = near.get(template, 0) + 1
            print('  objects within %.0f: %s' % (args.radius, ', '.join('%s %d' % kv for kv in sorted(near.items(), key=lambda kv: -kv[1])) or 'none'))
            if args.heights:
                write_png(args.heights, info, middle)
    rows.sort(key=lambda row: (row[0], row[1]))
    print('%-28s %6s %11s %11s %9s %8s %7s %7s' % ('map', 'starts', 'size', 'middle', 'height', 'std', 'cliff%', 'water%'))
    for _, _, short, starts, w, h, middle, spread, std, cliffs, wet in rows:
        print('%-28s %6d %5.0fx%-5.0f %5.0f,%-5.0f %9.1f %8.1f %7.1f %7.1f' % (
            short[:28], starts, w, h, middle[0], middle[1], spread, std, cliffs, wet))
    print('within %.0f of the middle of the starts; height = p5 to p95 of the ground in world units' % args.radius)


if __name__ == '__main__':
    main()
