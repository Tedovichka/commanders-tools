"""PPO with self-play on games of the authoritative server (env.GameEnv): one learner against a pool of opponents,
the current network, its past snapshots and scripted players, in many games at once.

    python3 train.py --server <commanders-server> --patch <kit>/game/patch --zh <game folder> --out <run folder>
                     [--envs 24] [--cpus 0-7,16-21] [--hours 7]

Rewards of the learner: winning above all, +20 for a win, -20 for a loss and -3 for a game that ends on time; and every
decision the change of (its value - the enemy's value) / 8000, the values being the costs of the living units and
structures of each side, a hint that a sacrifice for a win outweighs. The log (train.log) and the results (episodes.csv) go to --out, with checkpoints.
"""

import argparse
import collections
import csv
import math
import os
import queue
import random
import threading
import time

import numpy as np
import torch
import torch.nn as nn

from env import AI_OPPONENTS, N_ACTIONS, OBS_SIZE, GameEnv, random_policy, rush_policy

GAMMA = 0.997
LAMBDA = 0.95
CLIP = 0.2
ENTROPY = 0.01
VALUE = 0.5
LR = 3e-4
ROLLOUT = 8192
EPOCHS = 4
MINIBATCH = 1024
SNAPSHOT_EVERY = 10
POOL_SIZE = 20
WIN = 20.0        # the reward of a win, minus for a loss
TIME_OUT = -3.0   # a game that nobody won
SHAPING = 8000.0  # the change of the value lead per unit of reward


class Net(nn.Module):
    def __init__(self, hidden=256):
        super().__init__()
        self.body = nn.Sequential(nn.Linear(OBS_SIZE, hidden), nn.ReLU(), nn.Linear(hidden, hidden), nn.ReLU())
        self.pi = nn.Linear(hidden, N_ACTIONS)
        self.v = nn.Linear(hidden, 1)

    def forward(self, obs, mask):
        h = self.body(obs)
        logits = self.pi(h).masked_fill(mask == 0, -1e9)
        return logits, self.v(h).squeeze(-1)


def infantry_policy(obs, mask, step):
    """A scripted player that masses infantry and attacks often."""
    order = []
    if obs[9] * 5 < 1:
        order.append(3)
    if obs[8] * 5 < 2:
        order.append(2)
    if obs[4] * 40 < 2:
        order.append(1)
    if obs[11] * 5 < 2:
        order.append(6)
    if obs[35] * 20 >= 8 and step % 10 == 0:
        order.append(11)
    order += [7, 8]
    for action in order:
        if mask[action]:
            return action
    return 0


SCRIPTED = {'rush': rush_policy, 'infantry': infantry_policy, 'random': random_policy}


class Worker(threading.Thread):
    """One game at a time: its messages go to the trainer, its actions come back."""

    def __init__(self, env, requests, trainer):
        super().__init__(daemon=True)
        self.env = env
        self.requests = requests
        self.trainer = trainer
        self.replies = queue.Queue()
        self.stop = False
        self.opponent = 'current'

    def run(self):
        while not self.stop:
            try:
                # The opponent of the next game: the game's skirmish AI plays its own slot, any other one is played from here.
                self.opponent = self.trainer.sample_opponent()
                message = self.env.reset(opponent=self.opponent if self.opponent in AI_OPPONENTS else 'self',
                                         learner_start=random.randrange(2))
                self.requests.put((self, 'start', message))
                while True:
                    actions = self.replies.get()
                    if actions is None:
                        break
                    self.env.send(actions)
                    message = self.env.read()
                    self.requests.put((self, 'end' if message['end'] else 'step', message))
                    if message['end']:
                        break
            except Exception as error:  # a game that broke: tell the trainer and start another
                self.requests.put((self, 'error', repr(error)))
            finally:
                self.env.close()


class Episode:
    def __init__(self, learner_slot, opponent):
        self.learner_slot = learner_slot
        self.opponent = opponent  # 'current', 'snap:<i>', or a scripted name
        self.step = 0
        self.pending = None  # the learner's last decision, waiting for its reward
        self.reward = 0.0


def lead(values):
    own, enemy = values[0] + values[1], values[2] + values[3]
    return own - enemy


class Trainer:
    def __init__(self, args):
        self.args = args
        self.device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        self.net = Net().to(self.device)
        self.optimizer = torch.optim.Adam(self.net.parameters(), lr=LR)
        self.pool = []  # (name, net) snapshots
        self.requests = queue.Queue()
        self.workers = []
        self.episodes = {}
        self.sequences = collections.defaultdict(list)  # worker -> completed transitions in order
        self.completed = 0
        self.updates = 0
        self.decisions = 0
        self.results = collections.defaultdict(lambda: collections.deque(maxlen=200))
        self.leads = collections.defaultdict(lambda: collections.deque(maxlen=200))
        self.lengths = collections.deque(maxlen=200)
        self.started = time.time()
        os.makedirs(args.out, exist_ok=True)
        self.log_file = open(os.path.join(args.out, 'train.log'), 'a')
        self.csv_file = open(os.path.join(args.out, 'episodes.csv'), 'a', newline='')
        self.csv = csv.writer(self.csv_file)
        self.csv.writerow(['time', 'update', 'opponent', 'learner_slot', 'result', 'frames', 'lead', 'return'])
        if args.resume and os.path.exists(args.resume):
            state = torch.load(args.resume, map_location=self.device)
            weights = state['net']
            old_actions = weights['pi.weight'].shape[0]
            if old_actions < N_ACTIONS:
                # New actions: the old rows kept, the new ones start a little less likely than the average one.
                weight = torch.zeros(N_ACTIONS, weights['pi.weight'].shape[1], device=self.device)
                bias = torch.full((N_ACTIONS,), float(weights['pi.bias'].mean()) - 1.0, device=self.device)
                weight[:old_actions] = weights['pi.weight']
                bias[:old_actions] = weights['pi.bias']
                weights['pi.weight'] = weight
                weights['pi.bias'] = bias
            self.net.load_state_dict(weights)
            if old_actions == N_ACTIONS:
                self.optimizer.load_state_dict(state['optimizer'])
            self.updates = state.get('updates', 0)
            self.log(f'resumed {args.resume} at update {self.updates}, {old_actions} actions then, {N_ACTIONS} now')

    def log(self, text):
        line = f'[{time.strftime("%H:%M:%S")}] {text}'
        print(line, flush=True)
        self.log_file.write(line + '\n')
        self.log_file.flush()

    def sample_opponent(self):
        r = random.random()
        if r < 0.15:
            return 'ai-easy'
        if r < 0.30:
            return 'ai-medium'
        if r < 0.40:
            return 'ai-hard'
        if r < 0.52:
            return 'rush'
        if r < 0.62:
            return 'infantry'
        if r < 0.65:
            return 'random'
        if r < 0.85 or not self.pool:
            return 'current'
        return f'snap:{random.randrange(len(self.pool))}'

    def start(self):
        for i in range(self.args.envs):
            env = GameEnv(i, self.args.server, self.args.patch, self.args.zh, os.path.join(self.args.out, 'envs', str(i)),
                          self.args.cpus, map_name=self.args.map, frames=self.args.frames)
            worker = Worker(env, self.requests, self)
            self.workers.append(worker)
            worker.start()

    @torch.no_grad()
    def act(self, net, obs, masks):
        o = torch.as_tensor(np.asarray(obs, dtype=np.float32), device=self.device)
        m = torch.as_tensor(np.asarray(masks, dtype=np.float32), device=self.device)
        logits, values = net(o, m)
        dist = torch.distributions.Categorical(logits=logits)
        actions = dist.sample()
        return actions.cpu().numpy(), dist.log_prob(actions).cpu().numpy(), values.cpu().numpy()

    def finish_transition(self, worker, episode, reward, done, next_value):
        if episode.pending is None:
            return
        obs, mask, action, logp, value = episode.pending
        self.sequences[worker].append((obs, mask, action, logp, value, reward, done, next_value))
        episode.reward += reward
        episode.pending = None
        self.completed += 1

    def handle(self, batch):
        """The messages of a batch: rewards of the decisions before, the learner's and the opponents' actions now."""
        learner_items = []
        opponent_items = collections.defaultdict(list)
        for worker, kind, message in batch:
            if kind == 'error':
                self.log(f'env {worker.env.index}: {message}')
                self.episodes.pop(worker, None)
                continue
            if kind == 'start':
                players = len(message['p'])
                self.episodes[worker] = Episode(random.randrange(players), worker.opponent)
            episode = self.episodes.get(worker)
            if episode is None:
                continue
            players = message['p']
            mine = players[episode.learner_slot]
            theirs = players[1 - episode.learner_slot] if len(players) > 1 else None
            if kind == 'end':
                previous = episode.last_lead if hasattr(episode, 'last_lead') else 0.0
                now = lead(mine['v'])
                reward = (now - previous) / SHAPING
                if mine['won']:
                    reward += WIN
                    result = 'win'
                elif mine['lost']:
                    reward -= WIN
                    result = 'loss'
                else:
                    reward += TIME_OUT
                    result = 'time'
                self.finish_transition(worker, episode, reward, 1.0, 0.0)
                self.results[episode.opponent.split(':')[0]].append(result)
                self.leads[episode.opponent.split(':')[0]].append(now)
                self.lengths.append(message['f'])
                self.csv.writerow([int(time.time()), self.updates, episode.opponent, episode.learner_slot, result,
                                   message['f'], int(now), round(episode.reward, 2)])
                self.csv_file.flush()
                del self.episodes[worker]
                continue
            now = lead(mine['v'])
            if hasattr(episode, 'last_lead'):
                learner_items.append((worker, episode, mine, theirs, (now - episode.last_lead) / SHAPING))
            else:
                learner_items.append((worker, episode, mine, theirs, None))
            episode.last_lead = now
        if not learner_items:
            return
        # The learner's decisions, in one batch.
        actions, logps, values = self.act(self.net, [it[2]['o'] for it in learner_items], [it[2]['m'] for it in learner_items])
        replies = {}
        for (worker, episode, mine, theirs, reward), action, logp, value in zip(learner_items, actions, logps, values):
            if reward is not None:
                self.finish_transition(worker, episode, reward, 0.0, float(value))
            episode.pending = (np.asarray(mine['o'], dtype=np.float32), np.asarray(mine['m'], dtype=np.float32),
                               int(action), float(logp), float(value))
            replies[worker] = [0] * (2 if theirs is not None else 1)
            replies[worker][episode.learner_slot] = int(action)
            if theirs is not None:
                opponent_items[episode.opponent].append((worker, episode, theirs))
            episode.step += 1
            self.decisions += 1
        # The opponents' decisions: by the network or the script each one plays with.
        for opponent, items in opponent_items.items():
            if opponent in SCRIPTED:
                for worker, episode, theirs in items:
                    replies[worker][1 - episode.learner_slot] = SCRIPTED[opponent](theirs['o'], theirs['m'], episode.step)
                continue
            net = self.net if opponent == 'current' else self.pool[int(opponent.split(':')[1]) % len(self.pool)][1]
            acts, _, _ = self.act(net, [it[2]['o'] for it in items], [it[2]['m'] for it in items])
            for (worker, episode, theirs), action in zip(items, acts):
                replies[worker][1 - episode.learner_slot] = int(action)
        for worker, reply in replies.items():
            worker.replies.put(reply)

    def update(self):
        """PPO on the completed transitions of every game, by their sequences."""
        obs, masks, actions, logps, advantages, returns = [], [], [], [], [], []
        for worker, sequence in self.sequences.items():
            if not sequence:
                continue
            advantage = 0.0
            seq_adv = [0.0] * len(sequence)
            for i in reversed(range(len(sequence))):
                _, _, _, _, value, reward, done, next_value = sequence[i]
                delta = reward + GAMMA * next_value * (1.0 - done) - value
                advantage = delta + GAMMA * LAMBDA * (1.0 - done) * advantage
                # The last transition of a sequence bootstraps from the value of the state after it.
                if i == len(sequence) - 1:
                    advantage = delta
                seq_adv[i] = advantage
            for (o, m, a, lp, value, _, _, _), adv in zip(sequence, seq_adv):
                obs.append(o)
                masks.append(m)
                actions.append(a)
                logps.append(lp)
                advantages.append(adv)
                returns.append(adv + value)
        self.sequences.clear()
        self.completed = 0
        o = torch.as_tensor(np.stack(obs), device=self.device)
        m = torch.as_tensor(np.stack(masks), device=self.device)
        a = torch.as_tensor(np.asarray(actions), device=self.device)
        old = torch.as_tensor(np.asarray(logps, dtype=np.float32), device=self.device)
        adv = torch.as_tensor(np.asarray(advantages, dtype=np.float32), device=self.device)
        ret = torch.as_tensor(np.asarray(returns, dtype=np.float32), device=self.device)
        adv = (adv - adv.mean()) / (adv.std() + 1e-8)
        n = len(obs)
        stats = collections.defaultdict(float)
        count = 0
        for _ in range(EPOCHS):
            order = torch.randperm(n, device=self.device)
            for start in range(0, n, MINIBATCH):
                idx = order[start:start + MINIBATCH]
                logits, values = self.net(o[idx], m[idx])
                dist = torch.distributions.Categorical(logits=logits)
                logp = dist.log_prob(a[idx])
                ratio = torch.exp(logp - old[idx])
                surrogate = torch.min(ratio * adv[idx], torch.clamp(ratio, 1 - CLIP, 1 + CLIP) * adv[idx])
                policy_loss = -surrogate.mean()
                value_loss = ((values - ret[idx]) ** 2).mean()
                entropy = dist.entropy().mean()
                loss = policy_loss + VALUE * value_loss - ENTROPY * entropy
                self.optimizer.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(self.net.parameters(), 0.5)
                self.optimizer.step()
                stats['policy'] += policy_loss.item()
                stats['value'] += value_loss.item()
                stats['entropy'] += entropy.item()
                stats['kl'] += (old[idx] - logp).mean().item()
                count += 1
        self.updates += 1
        if self.updates % SNAPSHOT_EVERY == 0:
            snapshot = Net().to(self.device)
            snapshot.load_state_dict(self.net.state_dict())
            snapshot.eval()
            self.pool.append((f'u{self.updates}', snapshot))
            if len(self.pool) > POOL_SIZE:
                self.pool.pop(random.randrange(len(self.pool) - 1))
            torch.save({'net': self.net.state_dict(), 'optimizer': self.optimizer.state_dict(), 'updates': self.updates},
                       os.path.join(self.args.out, 'latest.pt'))
            torch.save({'net': self.net.state_dict(), 'updates': self.updates},
                       os.path.join(self.args.out, f'net-u{self.updates:05d}.pt'))
        elapsed = time.time() - self.started
        rates = ' '.join(f'{name} {sum(r == "win" for r in res) / max(1, len(res)):.2f}/{sum(r == "loss" for r in res) / max(1, len(res)):.2f}'
                         f' lead {np.mean(self.leads[name]):+.0f} ({len(res)})'
                         for name, res in sorted(self.results.items()))
        self.log(f'update {self.updates}: {n} transitions, {self.decisions} decisions, '
                 f'{self.decisions / elapsed:.0f}/s; wins {rates}; frames {np.mean(self.lengths) if self.lengths else 0:.0f}; '
                 f'policy {stats["policy"] / count:.3f} value {stats["value"] / count:.3f} '
                 f'entropy {stats["entropy"] / count:.3f} kl {stats["kl"] / count:.4f}; pool {len(self.pool)}')

    def run(self):
        self.start()
        deadline = self.started + self.args.hours * 3600
        while time.time() < deadline:
            batch = [self.requests.get()]
            wait_until = time.time() + 0.003
            while len(batch) < len(self.workers):
                try:
                    batch.append(self.requests.get(timeout=max(0.0, wait_until - time.time())))
                except queue.Empty:
                    break
            self.handle(batch)
            if self.completed >= ROLLOUT:
                self.update()
        self.log('time is up')
        torch.save({'net': self.net.state_dict(), 'optimizer': self.optimizer.state_dict(), 'updates': self.updates},
                   os.path.join(self.args.out, 'latest.pt'))
        for worker in self.workers:
            worker.stop = True
            worker.replies.put(None)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', required=True)
    parser.add_argument('--patch', required=True)
    parser.add_argument('--zh', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--envs', type=int, default=24)
    parser.add_argument('--cpus', default='0-7,16-21')
    parser.add_argument('--map', default='tournament-desert')
    parser.add_argument('--frames', type=int, default=36000)
    parser.add_argument('--hours', type=float, default=7.0)
    parser.add_argument('--resume', default='')
    args = parser.parse_args()
    torch.set_num_threads(4)
    Trainer(args).run()


if __name__ == '__main__':
    main()
