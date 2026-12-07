"""A game of the authoritative server that a controller plays (the server's RLBridge, AuthoritativeServer.cpp).

One GameEnv is one server process at a time: a 1v1 game on a map of the game, both slots played from here. Every
`every` logic frames the server sends a line of JSON with each slot's observation, the mask of its macro actions and
the values of both sides; the controller answers with one action per slot. The game ends when one side is defeated,
or after `frames`.
"""

import json
import os
import random
import shutil
import socket
import subprocess
import time

# The macro actions of RLBridge (RLAction), in its order.
ACTIONS = ['none', 'power', 'barracks', 'supply', 'factory', 'dozer', 'gatherer', 'infantry', 'antitank', 'tank',
           'light', 'attack', 'retreat', 'sell', 'garrison', 'unload', 'forward', 'defense']
N_ACTIONS = len(ACTIONS)
OBS_SIZE = 40 + 4 * 8 * 8

# Starting positions and factions per slot: 2 USA, 3 China, 4 GLA.
MAPS = {
    'tournament-desert': ('00maps/tournament desert', 144534),
    'tournament-plains': ('00maps/tournament plains', 158876),
    'final-crusade': ('00maps/final crusade', 190347),
}


# The game's own skirmish AI as the opponent: the code of its slot.
AI_OPPONENTS = {'ai-easy': 'CE', 'ai-medium': 'CM', 'ai-hard': 'CH'}


def zh_view(view, zh):
    """A folder that shows the game's files without being the Steam folder: links to its entries, Maps of its own."""
    os.makedirs(os.path.join(view, 'Maps'), exist_ok=True)
    for name in os.listdir(zh):
        if name in ('Maps', 'CommandersOnlineData'):
            continue
        target = os.path.join(view, name)
        if not os.path.lexists(target):
            os.symlink(os.path.join(zh, name), target)


class GameEnv:
    def __init__(self, index, server, patch, zh, work, cpus, map_name='tournament-desert', factions=(2, 2),
                 frames=21600, every=15, nice=15):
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
        self.episodes = 0
        os.makedirs(work, exist_ok=True)
        self.view = os.path.join(work, 'zh')
        if not os.path.isdir(self.view):
            zh_view(self.view, zh)

    def _config(self, seed, opponent='self', learner_start=0):
        path, size = MAPS[self.map_name]
        if opponent in AI_OPPONENTS:
            # The controller plays slot 0 from one start, the game's skirmish AI slot 1 from the other.
            slots = (f'HAgent0,0,8088,TT,0,{self.factions[0]},{learner_start},-1,1:'
                     f'{AI_OPPONENTS[opponent]},1,{self.factions[1]},{1 - learner_start},-1')
            rl_slots = '0'
        else:
            slots = ':'.join(f'HAgent{i},0,8088,TT,{i},{self.factions[i]},{i},-1,1' for i in range(2))
            rl_slots = '0,1'
        lines = [
            f'port={20000 + self.index}',
            'bindAddress=127.0.0.1',
            f'gameOptions=US=0;M={path};MC=0;MS={size};SD={seed};C=100;SR=0;SC=10000;O=N;S={slots};',
            'waitForPlayersSeconds=0',
            f'statusFile={self.work}/status.json',
            f'testFrames={self.frames}',
            'testSpeed=0',
            f'rlSocket={self.work}/rl.sock',
            f'rlSlots={rl_slots}',
            f'rlEvery={self.every}',
        ]
        with open(os.path.join(self.work, 'server.cfg'), 'w') as f:
            f.write('\n'.join(lines) + '\n')

    def reset(self, seed=None, opponent='self', learner_start=0):
        """Starts a new game; returns the first observation message."""
        self.close()
        seed = seed if seed is not None else random.randrange(1, 2 ** 31)
        self._config(seed, opponent, learner_start)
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
        self.episodes += 1
        return self.read()

    def read(self):
        while b'\n' not in self.buffer:
            chunk = self.connection.recv(1 << 16)
            if not chunk:
                raise ConnectionError(f'env {self.index}: the server went')
            self.buffer += chunk
        line, self.buffer = self.buffer.split(b'\n', 1)
        return json.loads(line)

    def send(self, actions):
        self.connection.sendall((' '.join(str(int(a)) for a in actions) + '\n').encode())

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


def rush_policy(obs, mask, step):
    """A scripted player: barracks, power, supply, infantry, and an attack when its army is big enough."""
    counts = {name: obs[5 + i] * 5 for i, name in enumerate(
        ['cc', 'dozer', 'power', 'barracks', 'supply', 'factory', 'gatherer', 'infantry', 'antitank', 'tank', 'light'])}
    army = obs[35] * 20
    power_balance = obs[4] * 40
    order = []
    if counts['supply'] < 1:
        order.append(3)
    if counts['barracks'] < 1:
        order.append(2)
    if power_balance < 2:
        order.append(1)
    if counts['gatherer'] < 2:
        order.append(6)
    if counts['factory'] < 1 and counts['barracks'] >= 1:
        order.append(4)
    if army >= 10 and step % 20 == 0:
        order.append(11)
    order += [9, 7, 8, 10]
    for action in order:
        if mask[action]:
            return action
    return 0


def random_policy(obs, mask, step):
    valid = [i for i, m in enumerate(mask) if m]
    return random.choice(valid) if valid else 0
