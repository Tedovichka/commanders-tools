"""Full control of a slot (the server's RLBridge with rlMode=full): the controller plays as a player does.

Each message of the server: u32 length + JSON header, u32 length + binary part with, for each slot in order,
  scalars f32[32], map f32[8*32*32], features f32[160*22], types i32[160], verbs u8[160*25], targets u8[160*18].
Object 0 is the player (its buttons: the sciences of its promotions); then its own objects, the enemies it knows
and the supplies and buildings of nobody. Verbs: 0 none, 1 move, 2 attack-move, 3 attack, 4 enter, 5 repair,
6 guard, 7+k button k of the object's command set. Targets of button k: 0 none, 1 point, 2 object, 3 either.
An answer, per slot: subject, group (0 it, 1 same within 400, 2 all same, 3 army), verb, lx, ly (0..255 over the
map from the slot's side), target object index.
"""

import json
import os
import random
import shutil
import socket
import struct
import subprocess

import numpy as np

from env import AI_OPPONENTS, MAPS, zh_view

SCALARS = 32
MAP = 32
CHANNELS = 8
ENTITIES = 160
FEATURES = 22
BUTTONS = 18
VERBS = 7 + BUTTONS
TARGET = 256
GROUPS = 4
POINT_VERBS = {1, 2, 6}
OBJECT_VERBS = {3, 4, 5}
SLOT_BYTES = 4 * (SCALARS + CHANNELS * MAP * MAP + ENTITIES * FEATURES + ENTITIES) + ENTITIES * VERBS + ENTITIES * BUTTONS


def parse_slot(blob, offset):
    """The arrays of one slot from the binary part, and the offset after them."""
    def take(dtype, count):
        nonlocal offset
        size = np.dtype(dtype).itemsize * count
        array = np.frombuffer(blob, dtype=dtype, count=count, offset=offset)
        offset += size
        return array
    scalars = take(np.float32, SCALARS)
    spatial = take(np.float32, CHANNELS * MAP * MAP).reshape(CHANNELS, MAP, MAP)
    features = take(np.float32, ENTITIES * FEATURES).reshape(ENTITIES, FEATURES)
    types = take(np.int32, ENTITIES)
    verbs = take(np.uint8, ENTITIES * VERBS).reshape(ENTITIES, VERBS)
    targets = take(np.uint8, ENTITIES * BUTTONS).reshape(ENTITIES, BUTTONS)
    return {'scalars': scalars, 'map': spatial, 'features': features, 'types': types, 'verbs': verbs,
            'targets': targets}, offset


def target_kind(obs, subject, verb):
    """What a verb of an object aims at: 0 nothing, 1 a point, 2 an object, 3 either."""
    if verb in POINT_VERBS:
        return 1
    if verb in OBJECT_VERBS:
        return 2
    if verb >= 7:
        return int(obs['targets'][subject, verb - 7])
    return 0


class FullGameEnv:
    def __init__(self, index, server, patch, zh, work, cpus, map_name='tournament-desert', factions=(2, 2),
                 frames=36000, every=15, nice=15):
        self.index = index
        self.server = server
        self.patch = patch
        self.zh = zh
        self.work = work
        self.cpus = cpus
        self.map_name = map_name
        self.factions = factions
        self.frames = frames
        self.every = every
        self.nice = nice
        self.process = None
        self.connection = None
        self.listener = None
        self.buffer = b''
        os.makedirs(work, exist_ok=True)
        self.view = os.path.join(work, 'zh')
        if not os.path.isdir(self.view):
            zh_view(self.view, zh)

    def _config(self, seed, opponent, learner_start, extra):
        path, size = MAPS[self.map_name]
        if opponent.startswith('record:'):
            # Two computer players whose decisions the server records: record:<difficulty of 0>:<difficulty of 1>.
            _, first, second = opponent.split(':')
            slots = (f'{AI_OPPONENTS[first]},0,{self.factions[0]},{learner_start},-1:'
                     f'{AI_OPPONENTS[second]},1,{self.factions[1]},{1 - learner_start},-1')
            rl_slots = '0,1'
            extra = list(extra) + ['rlRecord=1']
        elif opponent in AI_OPPONENTS:
            slots = (f'HAgent0,0,8088,TT,0,{self.factions[0]},{learner_start},-1,1:'
                     f'{AI_OPPONENTS[opponent]},1,{self.factions[1]},{1 - learner_start},-1')
            rl_slots = '0'
        else:
            slots = ':'.join(f'HAgent{i},0,8088,TT,{i},{self.factions[i]},{i},-1,1' for i in range(2))
            rl_slots = '0,1'
        lines = [
            f'port={21000 + self.index}',
            'bindAddress=127.0.0.1',
            f'gameOptions=US=0;M={path};MC=0;MS={size};SD={seed};C=100;SR=0;SC=10000;O=N;S={slots};',
            'waitForPlayersSeconds=0',
            f'statusFile={self.work}/status.json',
            f'testFrames={self.frames}',
            'testSpeed=0',
            f'rlSocket={self.work}/rl.sock',
            f'rlSlots={rl_slots}',
            f'rlEvery={self.every}',
            'rlMode=full',
        ] + list(extra)
        with open(os.path.join(self.work, 'server.cfg'), 'w') as f:
            f.write('\n'.join(lines) + '\n')

    def reset(self, seed=None, opponent='self', learner_start=0, extra=()):
        self.close()
        seed = seed if seed is not None else random.randrange(1, 2 ** 31)
        self._config(seed, opponent, learner_start, extra)
        sock_path = os.path.join(self.work, 'rl.sock')
        if os.path.exists(sock_path):
            os.unlink(sock_path)
        self.listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.listener.bind(sock_path)
        self.listener.listen(1)
        self.listener.settimeout(120)
        data = os.path.join(self.work, 'data')
        shutil.rmtree(data, ignore_errors=True)
        os.makedirs(data, exist_ok=True)
        env = dict(os.environ, COMMANDERS_SERVER_DATA=data)
        log = open(os.path.join(self.work, 'stdout.txt'), 'w')
        command = ['nice', '-n', str(self.nice), 'taskset', '-c', self.cpus, self.server, '-setCwd', self.view,
                   '-mod', self.patch, '-authoritativeServer', os.path.join(self.work, 'server.cfg')]
        self.process = subprocess.Popen(command, cwd=self.view, env=env, stdout=log, stderr=subprocess.STDOUT)
        self.connection, _ = self.listener.accept()
        self.connection.settimeout(300)
        self.buffer = b''
        return self.read()

    def _exact(self, count):
        while len(self.buffer) < count:
            chunk = self.connection.recv(1 << 20)
            if not chunk:
                raise ConnectionError(f'env {self.index}: the server went')
            self.buffer += chunk
        data, self.buffer = self.buffer[:count], self.buffer[count:]
        return data

    def read(self):
        header_length = struct.unpack('<I', self._exact(4))[0]
        header = json.loads(self._exact(header_length))
        blob_length = struct.unpack('<I', self._exact(4))[0]
        blob = self._exact(blob_length)
        offset = 0
        for player in header['p']:
            if blob_length >= offset + SLOT_BYTES:
                player['obs'], offset = parse_slot(blob, offset)
        return header

    def send(self, actions):
        """actions: one tuple (subject, group, verb, lx, ly, target) per slot of the message."""
        self.connection.sendall(('|'.join(' '.join(str(int(x)) for x in a) for a in actions) + '\n').encode())

    def close(self):
        if self.connection is not None:
            try:
                self.connection.close()
            except OSError:
                pass
            self.connection = None
        if self.listener is not None:
            self.listener.close()
            self.listener = None
        if self.process is not None:
            try:
                self.process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
            self.process = None


def random_action(obs, count, rng=random):
    """A legal action at random: an object with a verb it may give, and its target."""
    verbs = obs['verbs'][:count]
    choices = np.argwhere(verbs[:, 1:] > 0)
    if len(choices) == 0 or rng.random() < 0.3:
        return (0, 0, 0, 0, 0, -1)
    subject, verb = choices[rng.randrange(len(choices))]
    verb = int(verb) + 1
    kind = target_kind(obs, int(subject), verb)
    target = -1
    if kind & 2 and count > 1:
        target = rng.randrange(1, count)
    return (int(subject), rng.randrange(GROUPS) if verb in POINT_VERBS else 0, verb, rng.randrange(TARGET),
            rng.randrange(TARGET), target)
