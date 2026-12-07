"""Games of a checkpoint of train.py against a scripted player, the network's most likely action each time.
    python3 evaluate.py --server <commanders-server> --patch <patch> --zh <game> --out <folder> --net <checkpoint.pt>
                        [--opponent rush|infantry|random|net:<checkpoint.pt>] [--games 8] [--envs 8]
Prints each game (result, value lead, the learner's actions) and the totals.
"""

import argparse
import collections
import os
import threading

import numpy as np
import torch

from env import ACTIONS, AI_OPPONENTS, GameEnv
from train import SCRIPTED, Net, lead


def load(path, device):
    net = Net().to(device)
    net.load_state_dict(torch.load(path, map_location=device)['net'])
    net.eval()
    return net


@torch.no_grad()
def greedy(net, device, obs, mask):
    o = torch.as_tensor(np.asarray([obs], dtype=np.float32), device=device)
    m = torch.as_tensor(np.asarray([mask], dtype=np.float32), device=device)
    logits, _ = net(o, m)
    return int(logits.argmax(-1).item())


def play(index, args, device, net, opponent_net, results, lock):
    env = GameEnv(200 + index, args.server, args.patch, args.zh, os.path.join(args.out, f'eval{index}'), args.cpus,
                  map_name=args.map, frames=args.frames)
    for game in range(index, args.games, args.envs):
        ai = args.opponent in AI_OPPONENTS
        learner = 0 if ai else game % 2
        message = env.reset(seed=1000 + game, opponent=args.opponent if ai else 'self', learner_start=game % 2)
        step = 0
        taken = collections.Counter()
        while not message['end']:
            players = message['p']
            actions = [0] * len(players)
            mine = players[learner]
            theirs = players[1 - learner] if len(players) > 1 else None
            actions[learner] = greedy(net, device, mine['o'], mine['m'])
            taken[ACTIONS[actions[learner]]] += 1
            if theirs is None:
                pass
            elif opponent_net is not None:
                actions[1 - learner] = greedy(opponent_net, device, theirs['o'], theirs['m'])
            else:
                actions[1 - learner] = SCRIPTED[args.opponent](theirs['o'], theirs['m'], step)
            env.send(actions)
            message = env.read()
            step += 1
        mine = message['p'][learner]
        result = 'win' if mine['won'] else 'loss' if mine['lost'] else 'time'
        with lock:
            results.append((result, lead(mine['v']), message['f']))
            print(f'game {game}: slot {learner} {result} at frame {message["f"]}, lead {lead(mine["v"]):+.0f}, '
                  f'values {mine["v"]}, actions {dict(taken.most_common(8))}', flush=True)
    env.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', required=True)
    parser.add_argument('--patch', required=True)
    parser.add_argument('--zh', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--net', required=True)
    parser.add_argument('--opponent', default='rush')
    parser.add_argument('--games', type=int, default=8)
    parser.add_argument('--envs', type=int, default=8)
    parser.add_argument('--cpus', default='0-7,16-21')
    parser.add_argument('--map', default='tournament-desert')
    parser.add_argument('--frames', type=int, default=36000)
    args = parser.parse_args()
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    net = load(args.net, device)
    opponent_net = load(args.opponent[4:], device) if args.opponent.startswith('net:') else None
    results, lock = [], threading.Lock()
    threads = [threading.Thread(target=play, args=(i, args, device, net, opponent_net, results, lock))
               for i in range(min(args.envs, args.games))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    counts = collections.Counter(r for r, _, _ in results)
    print(f'{len(results)} games against {args.opponent}: {counts["win"]} wins, {counts["loss"]} losses, '
          f'{counts["time"]} on time; mean lead {np.mean([l for _, l, _ in results]):+.0f}')


if __name__ == '__main__':
    main()
