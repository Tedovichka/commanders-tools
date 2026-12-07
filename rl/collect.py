"""Games of two computer players with their decisions recorded (env_full, record:...), into shards of examples for
imitation: each example is what a slot saw (its observation) and what it then decided (its actions), and a few of
the moments when it decided nothing, as "no action".
    python3 collect.py --server <commanders-server> --patch <patch> --zh <game> --out <folder> [--games 1500]
                       [--workers 14] [--cpus 0-7,16-21] [--frames 27000]
Each shard (shard-<worker>-<n>.npz) holds per example: scalars f16[32], map f16[8,32,32], features f16[160,22],
types i32[160], verbs u8[160,25], targets u8[160,18], count i16; and labels i32[M,7]: example, subject, group, verb,
lx, ly, target (subject -1: no action).
"""

import argparse
import multiprocessing
import os
import random
import time

import numpy as np

from env_full import FullGameEnv

NOOP_SHARE = 0.08
SHARD = 3000
PAIRS = ['ai-hard:ai-hard', 'ai-hard:ai-hard', 'ai-hard:ai-medium', 'ai-medium:ai-hard']
FACTIONS = [(2, 2), (2, 3), (3, 2), (2, 4), (4, 2), (3, 3), (4, 4), (3, 4), (4, 3)]


class Shard:
    def __init__(self, folder, worker):
        self.folder = folder
        self.worker = worker
        self.number = 0
        self.clear()

    def clear(self):
        self.examples = {k: [] for k in ('scalars', 'map', 'features', 'types', 'verbs', 'targets', 'count')}
        self.labels = []

    def add(self, obs, count, actions):
        index = len(self.examples['count'])
        self.examples['scalars'].append(obs['scalars'].astype(np.float16))
        self.examples['map'].append(obs['map'].astype(np.float16))
        self.examples['features'].append(obs['features'].astype(np.float16))
        self.examples['types'].append(obs['types'].copy())
        self.examples['verbs'].append(obs['verbs'].copy())
        self.examples['targets'].append(obs['targets'].copy())
        self.examples['count'].append(count)
        for action in actions:
            self.labels.append([index] + list(action))
        if index + 1 >= SHARD:
            self.write()

    def write(self):
        if not self.examples['count']:
            return
        arrays = {k: np.stack(v) for k, v in self.examples.items() if k != 'count'}
        arrays['count'] = np.asarray(self.examples['count'], dtype=np.int16)
        arrays['labels'] = np.asarray(self.labels, dtype=np.int32).reshape(-1, 7)
        path = os.path.join(self.folder, f'shard-{self.worker:02d}-{self.number:04d}.npz')
        np.savez_compressed(path + '.tmp.npz', **arrays)
        os.replace(path + '.tmp.npz', path)
        self.number += 1
        self.clear()


def work(arguments):
    worker, args = arguments
    rng = random.Random(1000 + worker)
    env = FullGameEnv(300 + worker, args.server, args.patch, args.zh, os.path.join(args.out, 'envs', str(worker)), args.cpus,
                      map_name=args.map, frames=args.frames)
    shard = Shard(args.out, worker)
    games = labels = 0
    for game in range(worker, args.games, args.workers):
        env.factions = rng.choice(FACTIONS) if args.all_factions else (2, 2)
        try:
            message = env.reset(seed=rng.randrange(1, 2 ** 31), opponent='record:' + rng.choice(PAIRS),
                                learner_start=rng.randrange(2))
            previous = {}
            while True:
                for player in message['p']:
                    slot = player['s']
                    actions = player.get('a', [])
                    if slot in previous:
                        obs, count = previous[slot]
                        if actions:
                            shard.add(obs, count, actions)
                            labels += len(actions)
                        elif rng.random() < NOOP_SHARE:
                            shard.add(obs, count, [[-1, 0, 0, 0, 0, -1]])
                    if 'obs' in player:
                        previous[slot] = (player['obs'], player['n'])
                if message['end']:
                    break
                message = env.read()
            games += 1
        except Exception as error:
            print(f'worker {worker} game {game}: {error!r}', flush=True)
        finally:
            env.close()
        if games % 10 == 0:
            print(f'worker {worker}: {games} games, {labels} labels', flush=True)
    shard.write()
    return games, labels


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', required=True)
    parser.add_argument('--patch', required=True)
    parser.add_argument('--zh', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--games', type=int, default=1500)
    parser.add_argument('--workers', type=int, default=14)
    parser.add_argument('--cpus', default='0-7,16-21')
    parser.add_argument('--map', default='tournament-desert')
    parser.add_argument('--frames', type=int, default=27000)
    parser.add_argument('--all-factions', action='store_true')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    start = time.time()
    with multiprocessing.Pool(args.workers) as pool:
        results = pool.map(work, [(w, args) for w in range(args.workers)])
    games = sum(r[0] for r in results)
    labels = sum(r[1] for r in results)
    print(f'{games} games, {labels} labels in {time.time() - start:.0f} s')


if __name__ == '__main__':
    main()
