"""Games of a network against a computer player, recorded for videos: the replay of each game (the server's replay=1,
which the normal game plays) and where a camera should look (the server's rlCamera).
    python3 record_games.py --server <s> --patch <p> --zh <z> --out <folder> --net <latest.pt>
                            [--opponent ai-easy] [--games 6] [--envs 6] [--frames 36000] [--greedy]
The servers play by the rules that the normal game applies to a replay of the server (ClientTrace::replayLoading):
paths found by count of cells (deterministic=1), the classic search, groups to the point itself and paths followed
exactly; the training's servers use the faster rules, which a replay does not know. Each game goes to
<out>/game-<n>-<result>/: server.cfg.rep, camera.txt, server.cfg.log, game.json.
"""

import argparse
import json
import os
import shutil
import threading

import torch

from env_full import FullGameEnv
from full_model import FullNet
from play_full import decide

REPLAY_RULES = ['replay=1', 'deterministic=1', 'pathSearch=classic', 'groupSpots=point', 'pathFollow=exact']


def play(index, args, device, net, lock, results):
    work = os.path.join(args.out, f'env{index}')
    env = FullGameEnv(460 + index, args.server, args.patch, args.zh, work, args.cpus, map_name=args.map, frames=args.frames)
    for game in range(index, args.games, args.envs):
        seed = args.seed + game
        camera = os.path.join(work, 'camera.txt')
        message = env.reset(seed=seed, opponent=args.opponent, learner_start=game % 2,
                            extra=REPLAY_RULES + [f'rlCamera={camera}'])
        while not message['end']:
            env.send([decide(net, message['p'][0]['obs'], device, args.greedy)])
            message = env.read()
        # The server writes the end of the replay as it stops: the files are whole once it is gone.
        env.close()
        mine = message['p'][0]
        result = 'win' if mine['won'] else 'loss' if mine['lost'] else 'time'
        v = mine['v']
        info = {'game': game, 'seed': seed, 'learner_start': game % 2, 'opponent': args.opponent, 'result': result,
                'frame': message['f'], 'lead': v[0] + v[1] - v[2] - v[3], 'values': v, 'net': args.net}
        folder = os.path.join(args.out, f'game-{game}-{result}')
        os.makedirs(folder, exist_ok=True)
        for name in ('server.cfg.rep', 'server.cfg.log', 'server.cfg', 'stdout.txt'):
            if os.path.exists(os.path.join(work, name)):
                shutil.copy(os.path.join(work, name), folder)
        if os.path.exists(camera):
            shutil.copy(camera, folder)
        with open(os.path.join(folder, 'game.json'), 'w') as f:
            json.dump(info, f, indent=1)
        with lock:
            results.append(info)
            print(f'game {game}: {result} at frame {message["f"]} ({message["f"] / 1800:.1f} min), lead {info["lead"]:+d}, '
                  f'replay {os.path.getsize(os.path.join(folder, "server.cfg.rep")) if os.path.exists(os.path.join(folder, "server.cfg.rep")) else 0} bytes',
                  flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', required=True)
    parser.add_argument('--patch', required=True)
    parser.add_argument('--zh', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--net', required=True)
    parser.add_argument('--opponent', default='ai-easy')
    parser.add_argument('--games', type=int, default=6)
    parser.add_argument('--envs', type=int, default=6)
    parser.add_argument('--seed', type=int, default=9000)
    parser.add_argument('--cpus', default='0-7,16-21')
    parser.add_argument('--map', default='tournament-desert')
    parser.add_argument('--frames', type=int, default=36000)
    parser.add_argument('--greedy', action='store_true')
    args = parser.parse_args()
    device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    net = FullNet().to(device)
    net.load_state_dict(torch.load(args.net, map_location=device)['net'])
    net.eval()
    lock, results = threading.Lock(), []
    threads = [threading.Thread(target=play, args=(i, args, device, net, lock, results)) for i in range(min(args.envs, args.games))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    wins = sum(r['result'] == 'win' for r in results)
    print(f'{len(results)} games against {args.opponent}: {wins} wins')


if __name__ == '__main__':
    main()
