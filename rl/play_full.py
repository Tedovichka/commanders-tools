"""Games of a FullNet (bc.py or later) against the game's skirmish AI, as a player plays: full control.
    python3 play_full.py --server <s> --patch <p> --zh <z> --out <folder> --net <bc.pt>
                         [--opponent ai-easy] [--games 8] [--envs 8] [--greedy] [--temperature 1.0]
Prints each game (result, value lead, what the network did) and the totals.
"""

import argparse
import collections
import os
import threading

import numpy as np
import torch

from env_full import ENTITIES, FullGameEnv
from full_model import FullNet, point_of, target_kinds

KEYS = ('scalars', 'map', 'features', 'types', 'verbs', 'targets')
VERB_NAMES = {0: 'none', 1: 'move', 2: 'attack-move', 3: 'attack', 4: 'enter', 5: 'repair', 6: 'guard'}


def pick(logits, greedy, temperature):
    if greedy:
        return logits.argmax(-1)
    return torch.distributions.Categorical(logits=logits / temperature).sample()


@torch.no_grad()
def decide(net, obs, device, greedy=False, temperature=1.0):
    """One action of full control for one observation."""
    o = {k: torch.as_tensor(np.asarray(obs[k])[None], device=device) for k in KEYS}
    enc = net.encode(o)
    subject = pick(net.subject_logits(enc, o), greedy, temperature)
    if int(subject) >= ENTITIES:
        return (0, 0, 0, 0, 0, -1)
    h = net.subject_state(enc, subject)
    verb = pick(net.verb_logits(enc, o, subject, h), greedy, temperature)
    ctx = net.context(enc, h, verb)
    group = pick(net.group_logits(ctx), greedy, temperature)
    kind = int(target_kinds(o['targets'], subject, verb)[0])
    lx = ly = 0
    target = -1
    if kind & 1:
        coarse = pick(net.coarse_logits(enc, ctx), greedy, temperature)
        fine = pick(net.fine_logits(enc, ctx, coarse), greedy, temperature)
        lx, ly = point_of(int(coarse), int(fine))
    if kind & 2:
        target = int(pick(net.object_logits(enc, ctx), greedy, temperature))
    return (int(subject), int(group), int(verb), int(lx), int(ly), target)


def play(index, args, device, net, results, lock):
    env = FullGameEnv(400 + index, args.server, args.patch, args.zh, os.path.join(args.out, f'play{index}'), args.cpus,
                      map_name=args.map, frames=args.frames)
    for game in range(index, args.games, args.envs):
        message = env.reset(seed=5000 + game, opponent=args.opponent, learner_start=game % 2)
        verbs = collections.Counter()
        while not message['end']:
            player = message['p'][0]
            action = decide(net, player['obs'], device, args.greedy, args.temperature)
            verbs[VERB_NAMES.get(action[2], 'button')] += 1
            env.send([action])
            message = env.read()
        mine = message['p'][0]
        v = mine['v']
        lead = v[0] + v[1] - v[2] - v[3]
        result = 'win' if mine['won'] else 'loss' if mine['lost'] else 'time'
        with lock:
            results.append((result, lead))
            print(f'game {game}: {result} at frame {message["f"]}, lead {lead:+d}, values {v}, '
                  f'actions {dict(verbs.most_common(8))}', flush=True)
    env.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', required=True)
    parser.add_argument('--patch', required=True)
    parser.add_argument('--zh', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--net', required=True)
    parser.add_argument('--opponent', default='ai-easy')
    parser.add_argument('--games', type=int, default=8)
    parser.add_argument('--envs', type=int, default=8)
    parser.add_argument('--cpus', default='0-7,16-21')
    parser.add_argument('--map', default='tournament-desert')
    parser.add_argument('--frames', type=int, default=36000)
    parser.add_argument('--greedy', action='store_true')
    parser.add_argument('--temperature', type=float, default=1.0)
    args = parser.parse_args()
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    net = FullNet().to(device)
    net.load_state_dict(torch.load(args.net, map_location=device)['net'])
    net.eval()
    results, lock = [], threading.Lock()
    threads = [threading.Thread(target=play, args=(i, args, device, net, results, lock)) for i in range(min(args.envs, args.games))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    counts = collections.Counter(r for r, _ in results)
    print(f'{len(results)} games against {args.opponent}: {counts["win"]} wins, {counts["loss"]} losses, '
          f'{counts["time"]} on time; mean lead {np.mean([l for _, l in results]):+.0f}')


if __name__ == '__main__':
    main()
