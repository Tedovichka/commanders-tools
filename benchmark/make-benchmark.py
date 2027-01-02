#!/usr/bin/env python3
"""Makes a benchmark of Commanders Online: a recorded broadcast of a game that the engine plays as a spectator,
without a game server, with the camera on a script, and measures how it draws.

    make-benchmark.py <server.cfg> <broadcast.raw> <camera.txt> <out.bin> --protocol N [--name NAME] [--seconds N] [--camera-height P]
                      [--game ID] [--map-name NAME] [--camera-orbit DEGREES]

server.cfg is the config of the game server that recorded the broadcast (broadcastFile=): its gameOptions and its
rate of the logic. --protocol is the version of the protocol of that game server (PROTOCOL_VERSION of its
Protocol.h): an engine plays only a recording of its own protocol. camera.txt has a line per key of the camera,
"seconds x y zoom yaw pitch" (seconds since the start of the recording, what the camera looks at in world units,
zoom 1 the default and less closer, the yaw and the pitch in degrees, a negative pitch for the one of the game).
--camera-height is the limit of the camera in percent of the game's MaxCameraHeight for the whole run, the same for
every player whatever their own setting: 300 by default, the farthest a player can set; 0 leaves the player's own.
--camera-orbit turns the camera so far around the middle of the starts during the recording, in place of the keys of a
camera file (then <camera.txt> is -), for a map whose middle nobody measured.
--game is the game of the lobby that it was recorded on, for a game whose data checksum the lobby does not know, and
--map-name its map's name for the players: comments for the engine, which takes no line it does not know, read by the lobby.
The benchmark is a config of the client (-authoritativeClient): its lines, then "#broadcast", then the records of
the broadcast.
"""
import argparse
import os
import re
import struct
import sys

OBSERVER_TEMPLATE = -2   # Matches.ObserverTemplate of the lobby


def read_config(path):
    values = {}
    with open(path, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            values[key.strip()] = value.strip()
    return values


def with_observer(options, name):
    """The options of the spectator: an observer in the first free slot, or after the players."""
    start = options.find(';S=')
    if start < 0:
        sys.exit('no slot list in the game options')
    head = options[:start + 3]
    entries = options[start + 3:].rstrip(';').rstrip(':').split(':')
    observer = 'H%s,0,8088,TT,-1,%d,-1,-1,1' % (name, OBSERVER_TEMPLATE)
    if 'X' in entries:
        slot = entries.index('X')
        entries[slot] = observer
    else:
        slot = len(entries)
        entries.append(observer)
    return head + ':'.join(entries) + ':;', slot


def check_records(data):
    """The records of the stream: a hello first, a keyframe, frames, the end. Returns the frames and their span."""
    position = 0
    kinds = []
    while position + 5 <= len(data):
        size = struct.unpack_from('<I', data, position)[0]
        kinds.append(data[position + 4])
        position += 4 + size
    if position != len(data):
        sys.exit('the recording is cut: %d of %d bytes are whole records' % (position, len(data)))
    if not kinds or kinds[0] != 1 or 2 not in kinds:
        sys.exit('the recording does not start with a hello and a keyframe')
    return kinds.count(3), kinds[-1] == 5


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('config')
    parser.add_argument('recording')
    parser.add_argument('camera')
    parser.add_argument('out')
    parser.add_argument('--name', default='battle-8x500')
    parser.add_argument('--protocol', type=int, required=True, help='the protocol of the game server that recorded it')
    parser.add_argument('--seconds', type=int, default=0, help='how long it plays, from the frames by default')
    parser.add_argument('--camera-height', type=int, default=300,
                        help="the camera's limit in percent of the game's, 50 to 300 (engine 20a4c006 on); 0 for the player's own")
    parser.add_argument('--camera-orbit', type=float, help='degrees around the middle of the starts, in place of keys')
    parser.add_argument('--map-name', default='', help='the name of the map in the lobby')
    parser.add_argument('--game', default='', help='the id of the game in the lobby')
    args = parser.parse_args()
    if args.camera_height != 0 and not 50 <= args.camera_height <= 300:
        sys.exit('the camera height is 50 to 300 percent, or 0 for the player\'s own')

    config = read_config(args.config)
    rate = int(config.get('logicFramesPerSecond', '30'))
    # The data of the game of the server, from its log beside its config: a client of other data plays another world.
    checksum = None
    try:
        with open(args.config + '.log', encoding='utf-8', errors='replace') as f:
            for line in f:
                found = re.search(r'the data of the game have the checksum ([0-9A-Fa-f]{8})', line)
                if found:
                    checksum = found.group(1).upper()
                    break
    except OSError:
        pass
    if checksum is None:
        sys.exit('no checksum of the data of the game in %s.log' % args.config)
    options, slot = with_observer(config['gameOptions'], 'Benchmark')
    with open(args.recording, 'rb') as f:
        data = f.read()
    frames, ended = check_records(data)
    seconds = args.seconds or round(frames / rate)
    cameras = []
    if (args.camera == '-') != (args.camera_orbit is not None):
        sys.exit('either the keys of a camera file or --camera-orbit')
    with open(os.devnull if args.camera == '-' else args.camera, encoding='utf-8') as f:
        for line in f:
            line = line.split('#', 1)[0].strip()
            if line:
                numbers = line.split()
                if len(numbers) != 6:
                    sys.exit('a camera key needs 6 numbers: ' + line)
                cameras.append(' '.join(numbers))
    header = [
        '# Commanders Online benchmark %s: a recorded broadcast that the engine plays as a spectator' % args.name,
        'benchmark=%s' % args.name,
    ] + (['#game=%s' % args.game] if args.game else []) + (['#map=%s' % args.map_name] if args.map_name else []) + [
        'protocol=%d' % args.protocol,
        'logicFramesPerSecond=%d' % rate,
        'dataChecksum=%s' % checksum,
        'recordedSeconds=%d' % seconds,
        'slot=%d' % slot,
        'gameOptions=%s' % options,
    ] + (['cameraHeight=%d' % args.camera_height] if args.camera_height else []) \
        + (['cameraOrbit=%g' % args.camera_orbit] if args.camera_orbit is not None else []) \
        + ['camera=%s' % c for c in cameras] + ['#broadcast']
    with open(args.out, 'wb') as f:
        f.write(('\n'.join(header) + '\n').encode('utf-8'))
        f.write(data)
    print('%s: protocol %d, %d frames, %d s at %d frames a second, %s, data %s, observer in slot %d, %d camera keys, %d bytes'
          % (args.out, args.protocol, frames, seconds, rate, 'ends' if ended else 'NO END', checksum, slot, len(cameras), len(data)))


if __name__ == '__main__':
    main()
