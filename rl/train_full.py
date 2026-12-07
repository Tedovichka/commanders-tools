"""PPO of full control (env_full, FullNet), from the weights of imitation (bc.py) or of an earlier run: the learner
plays one slot against the game's skirmish AI or against a network (itself or its snapshots) on the other.
    python3 train_full.py --server <s> --patch <p> --zh <z> --out <run> --init <net.pt> [--anchor <bc.pt>]
                          [--envs 16] [--hours 6]

An action is (subject, verb, group, point: cell and fine, object); its log-probability is the sum over the parts the
verb uses. Rewards: +20 a win, -20 a loss, -3 a game on time, and every decision the parts of REWARD_PARTS from the
server's values (damage, kills and losses, command centers, enemies seen, the map seen, income, sales, captures,
veterancy, supply centers and how near they are to supplies, two gatherers each, the general's promotions and powers,
an early first attack). A KL to the anchor (the imitation network; --init's own weights unless --anchor names it) keeps what
imitation taught. The opponents come in the shares of opponent_shares: Medium grows as Easy is beaten, Hard as Medium
is. latest.pt keeps the network, the optimizer and the update count, so --init latest.pt continues a run; SIGTERM saves
it and stops.
"""

import argparse
import collections
import csv
import os
import queue
import random
import signal
import threading
import time

import numpy as np
import torch

from env_full import ENTITIES, FullGameEnv
from full_model import FullNet, point_of, point_parts, target_kinds

KEYS = ('scalars', 'map', 'features', 'types', 'verbs', 'targets')
GAMMA = 0.997
LAMBDA = 0.95
CLIP = 0.15
ENTROPY = 0.003
VALUE = 0.5
LR = 5e-5
ROLLOUT = 4096
EPOCHS = 3
MINIBATCH = 256
WIN, TIME_OUT, SHAPING = 20.0, -3.0, 8000.0
ANCHOR = 0.1      # the weight of the KL to the imitation network
SNAPSHOT_EVERY = 10


def lead(v):
    return v[0] + v[1] - v[2] - v[3]


# The parts of the reward of one decision, from the values of the server before (b) and after (n) it; see
# RLBridge::appendValues for the meaning of each value. Each part's sum over a game goes to episodes.csv.
REWARD_PARTS = {
    'health': lambda b, n: ((n[12] - n[13]) - (b[12] - b[13])) / 6000.0,   # damage dealt +, taken -, builds +
    'units_killed': lambda b, n: 0.05 * (n[6] - b[6]),
    'buildings_killed': lambda b, n: 0.5 * (n[7] - b[7]),
    'units_lost': lambda b, n: -0.05 * (n[8] - b[8]),
    'buildings_lost': lambda b, n: -0.5 * (n[9] - b[9]),
    'cc_killed': lambda b, n: 3.0 * max(0, b[19] - n[19]),
    'cc_lost': lambda b, n: -3.0 * max(0, b[18] - n[18]),
    'scouting': lambda b, n: min(0.1, 0.005 * (n[10] - b[10])),
    'map': lambda b, n: 2.0 * (n[14] - b[14]) / 1000.0,
    'income': lambda b, n: (n[5] - b[5]) / 10000.0,
    'sold': lambda b, n: -0.5 * (n[11] - b[11]),
    'capture': lambda b, n: 1.0 * (n[17] - b[17]),
    'veterancy': lambda b, n: 0.05 * max(0, n[20] - b[20]),
    # The economy (values 21-23): supply centers, up to four; each near supplies (1 within 200 of a supply source that
    # has boxes, 0 from 700); two gatherers a center, each one more counts against.
    'supply_centers': lambda b, n: 0.5 * (min(n[21], MAX_CENTERS) - min(b[21], MAX_CENTERS)),
    'supply_near': lambda b, n: 1.0 * (n[22] - b[22]) / 1000.0,
    'gatherers': lambda b, n: 0.3 * (gatherer_score(n) - gatherer_score(b)),
    # The general's promotions bought (sciences) and the special powers used.
    'promotions': lambda b, n: 0.5 * max(0, n[24] - b[24]),
    'powers': lambda b, n: 0.3 * max(0, n[25] - b[25]),
    # The first attack (value 26, its frame): the sooner after the start, the more; nothing from 6 minutes on.
    'first_attack': lambda b, n: 3.0 * max(0.0, 1.0 - n[26] / FIRST_ATTACK_FRAMES) if b[26] == 0 and n[26] > 0 else 0.0,
}
MAX_CENTERS = 4
FIRST_ATTACK_FRAMES = 6 * 60 * 30
VALUES = 27


def gatherer_score(v):
    """Gatherers up to two a supply center count for, each one beyond against."""
    want = 2 * min(v[21], MAX_CENTERS)
    return min(v[23], want) - max(0, v[23] - want)


def reward_parts(before, now):
    if len(now) < 21 or len(before) < 21:
        return {'health': (lead(now) - lead(before)) / SHAPING}
    # A server from before the values of the economy gives 21: the parts of the missing ones stay at zero.
    before = list(before) + [0] * (VALUES - len(before))
    now = list(now) + [0] * (VALUES - len(now))
    return {name: float(part(before, now)) for name, part in REWARD_PARTS.items()}


SELF_PLAY = 0.2   # the share of games against the network itself, now or a snapshot


def opponent_shares(results):
    """The share of games against each opponent from the last results (win rates over at least 20 games): Medium goes
    from a fifth of the AI games to seven tenths as the win rate against Easy goes from 0.3 to 0.7, and Hard takes up to
    four tenths as the win rate against Medium does the same."""
    def wins(name):
        r = list(results.get(name, ()))
        return sum(x == 'win' for x in r) / len(r) if len(r) >= 20 else 0.0

    def ramp(w):
        return min(1.0, max(0.0, (w - 0.3) / 0.4))

    ai = 1.0 - SELF_PLAY
    hard = ai * 0.4 * ramp(wins('ai-medium'))
    medium = (ai - hard) * (0.2 + 0.5 * ramp(wins('ai-easy')))
    return {'ai-easy': ai - hard - medium, 'ai-medium': medium, 'ai-hard': hard,
            'current': SELF_PLAY / 2, 'snap': SELF_PLAY / 2}


def to_tensors(batch, device):
    return {k: torch.as_tensor(np.stack([b[k] for b in batch]), device=device) for k in KEYS}


class Policy:
    """Sampling and evaluating actions of full control with a FullNet."""

    def __init__(self, net):
        self.net = net

    @torch.no_grad()
    def sample(self, obs):
        net = self.net
        enc = net.encode(obs)
        n = obs['types'].shape[0]
        device = obs['types'].device
        s_logits = net.subject_logits(enc, obs)
        s_dist = torch.distributions.Categorical(logits=s_logits)
        subject = s_dist.sample()
        logp = s_dist.log_prob(subject)
        act = subject < ENTITIES
        verb = torch.zeros(n, dtype=torch.long, device=device)
        group = torch.zeros_like(verb)
        coarse = torch.zeros_like(verb)
        fine = torch.zeros_like(verb)
        target = torch.full_like(verb, -1)
        if act.any():
            a = torch.nonzero(act).squeeze(1)
            sub = {k: v[a] for k, v in enc.items()}
            o = {k: v[a] for k, v in obs.items()}
            h = net.subject_state(sub, subject[a])
            v_dist = torch.distributions.Categorical(logits=net.verb_logits(sub, o, subject[a], h))
            verb[a] = v_dist.sample()
            logp[a] += v_dist.log_prob(verb[a])
            ctx = net.context(sub, h, verb[a])
            g_dist = torch.distributions.Categorical(logits=net.group_logits(ctx))
            group[a] = g_dist.sample()
            logp[a] += g_dist.log_prob(group[a])
            kind = target_kinds(o['targets'], subject[a], verb[a])
            point = (kind & 1) > 0
            if point.any():
                p = torch.nonzero(point).squeeze(1)
                sp = {k: v[p] for k, v in sub.items()}
                c_dist = torch.distributions.Categorical(logits=net.coarse_logits(sp, ctx[p]))
                c = c_dist.sample()
                f_dist = torch.distributions.Categorical(logits=net.fine_logits(sp, ctx[p], c))
                f = f_dist.sample()
                coarse[a[p]] = c
                fine[a[p]] = f
                logp[a[p]] += c_dist.log_prob(c) + f_dist.log_prob(f)
            objective = ((kind & 2) > 0) & ~((kind & 1) > 0)
            if objective.any():
                q = torch.nonzero(objective).squeeze(1)
                sq = {k: v[q] for k, v in sub.items()}
                o_dist = torch.distributions.Categorical(logits=net.object_logits(sq, ctx[q]))
                t = o_dist.sample()
                target[a[q]] = t
                logp[a[q]] += o_dist.log_prob(t)
        value = net.value(enc['core']).squeeze(-1)
        return {'subject': subject, 'verb': verb, 'group': group, 'coarse': coarse, 'fine': fine, 'target': target}, logp, value

    def evaluate(self, obs, actions):
        """Log-probabilities, entropies and values of stored actions under the current network."""
        net = self.net
        enc = net.encode(obs)
        subject = actions['subject']
        s_dist = torch.distributions.Categorical(logits=net.subject_logits(enc, obs))
        logp = s_dist.log_prob(subject)
        entropy = s_dist.entropy()
        act = subject < ENTITIES
        if act.any():
            a = torch.nonzero(act).squeeze(1)
            sub = {k: v[a] for k, v in enc.items()}
            o = {k: v[a] for k, v in obs.items()}
            h = net.subject_state(sub, subject[a])
            verb = actions['verb'][a]
            v_dist = torch.distributions.Categorical(logits=net.verb_logits(sub, o, subject[a], h))
            ctx = net.context(sub, h, verb)
            g_dist = torch.distributions.Categorical(logits=net.group_logits(ctx))
            extra = v_dist.log_prob(verb) + g_dist.log_prob(actions['group'][a])
            ent = v_dist.entropy() + g_dist.entropy()
            kind = target_kinds(o['targets'], subject[a], verb)
            point = (kind & 1) > 0
            if point.any():
                p = torch.nonzero(point).squeeze(1)
                sp = {k: v[p] for k, v in sub.items()}
                c = actions['coarse'][a][p]
                c_dist = torch.distributions.Categorical(logits=net.coarse_logits(sp, ctx[p]))
                f_dist = torch.distributions.Categorical(logits=net.fine_logits(sp, ctx[p], c))
                extra = extra.index_add(0, p, c_dist.log_prob(c) + f_dist.log_prob(actions['fine'][a][p]))
                ent = ent.index_add(0, p, c_dist.entropy() * 0.2)
            objective = ((kind & 2) > 0) & ~point
            if objective.any():
                q = torch.nonzero(objective).squeeze(1)
                sq = {k: v[q] for k, v in sub.items()}
                o_dist = torch.distributions.Categorical(logits=net.object_logits(sq, ctx[q]))
                extra = extra.index_add(0, q, o_dist.log_prob(actions['target'][a][q]))
                ent = ent.index_add(0, q, o_dist.entropy() * 0.2)
            logp = logp.index_add(0, a, extra)
            entropy = entropy.index_add(0, a, ent)
        value = net.value(enc['core']).squeeze(-1)
        return logp, entropy, value


def as_message(action, i):
    subject = int(action['subject'][i])
    if subject >= ENTITIES:
        return (0, 0, 0, 0, 0, -1)
    lx, ly = point_of(int(action['coarse'][i]), int(action['fine'][i]))
    return (subject, int(action['group'][i]), int(action['verb'][i]), lx, ly, int(action['target'][i]))


class Worker(threading.Thread):
    def __init__(self, env, requests, trainer):
        super().__init__(daemon=True)
        self.env, self.requests, self.trainer = env, requests, trainer
        self.replies = queue.Queue()
        self.stop = False
        self.opponent = 'ai-easy'

    def run(self):
        while not self.stop:
            try:
                self.opponent = self.trainer.sample_opponent()
                env_opponent = self.opponent if self.opponent.startswith('ai-') else 'self'
                message = self.env.reset(opponent=env_opponent, learner_start=random.randrange(2))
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
            except Exception as error:
                self.requests.put((self, 'error', repr(error)))
            finally:
                self.env.close()


class Episode:
    def __init__(self, learner, opponent):
        self.learner, self.opponent = learner, opponent
        self.pending = None
        self.last_values = None
        self.reward = 0.0
        self.parts = collections.Counter()

    def shaped(self, now):
        if self.last_values is None:
            return None
        parts = reward_parts(self.last_values, now)
        self.parts.update(parts)
        return sum(parts.values())


class Trainer:
    def __init__(self, args):
        self.args = args
        self.device = torch.device('cuda')
        self.net = FullNet().to(self.device)
        state = torch.load(args.init, map_location=self.device)
        self.net.load_state_dict(state['net'])
        self.policy = Policy(self.net)
        # The anchor: the imitation network, frozen; the KL to it keeps what imitation taught while PPO improves.
        self.anchor = FullNet().to(self.device)
        self.anchor.load_state_dict((torch.load(args.anchor, map_location=self.device) if args.anchor else state)['net'])
        self.anchor.eval()
        for parameter in self.anchor.parameters():
            parameter.requires_grad_(False)
        self.optimizer = torch.optim.Adam(self.net.parameters(), lr=LR)
        if 'optimizer' in state:
            self.optimizer.load_state_dict(state['optimizer'])
        self.pool = []
        self.requests = queue.Queue()
        self.workers, self.episodes = [], {}
        self.sequences = collections.defaultdict(list)
        self.completed = self.decisions = 0
        self.updates = state.get('updates', 0)
        self.results = collections.defaultdict(lambda: collections.deque(maxlen=100))
        self.leads = collections.defaultdict(lambda: collections.deque(maxlen=100))
        # The workers read the shares; the main thread alone computes them, after each update.
        self.shares = opponent_shares(self.results)
        self.stopping = False
        signal.signal(signal.SIGTERM, lambda *_: setattr(self, 'stopping', True))
        self.started = time.time()
        os.makedirs(args.out, exist_ok=True)
        self.log_file = open(os.path.join(args.out, 'train.log'), 'a')
        self.csv_file = open(os.path.join(args.out, 'episodes.csv'), 'a', newline='')
        self.csv = csv.writer(self.csv_file)
        self.csv.writerow(['time', 'update', 'opponent', 'learner_slot', 'result', 'frames', 'lead', 'return'] + list(REWARD_PARTS))

    def log(self, text):
        line = f'[{time.strftime("%H:%M:%S")}] {text}'
        print(line, flush=True)
        self.log_file.write(line + '\n')
        self.log_file.flush()

    def sample_opponent(self):
        shares = self.shares
        name = random.choices(list(shares), weights=list(shares.values()))[0]
        if name == 'snap':
            pool = self.pool
            return f'snap:{random.randrange(len(pool))}' if pool else 'current'
        return name

    def save(self):
        path = os.path.join(self.args.out, 'latest.pt')
        torch.save({'net': self.net.state_dict(), 'updates': self.updates, 'optimizer': self.optimizer.state_dict()},
                   path + '.tmp')
        os.replace(path + '.tmp', path)

    def opponent_net(self, name):
        return self.net if name == 'current' else self.pool[int(name.split(':')[1]) % len(self.pool)]

    def finish(self, worker, episode, reward, done, next_value):
        if episode.pending is None:
            return
        obs, action, logp, value = episode.pending
        self.sequences[worker].append((obs, action, logp, value, reward, done, next_value))
        episode.reward += reward
        episode.pending = None
        self.completed += 1

    def handle(self, batch):
        learner_items, opponent_items = [], collections.defaultdict(list)
        for worker, kind, message in batch:
            if kind == 'error':
                self.log(f'env {worker.env.index}: {message}')
                self.episodes.pop(worker, None)
                continue
            if kind == 'start':
                self.episodes[worker] = Episode(random.randrange(len(message['p'])), worker.opponent)
            episode = self.episodes.get(worker)
            if episode is None:
                continue
            players = message['p']
            mine = players[episode.learner]
            theirs = players[1 - episode.learner] if len(players) > 1 else None
            now = lead(mine['v'])
            if kind == 'end':
                reward = episode.shaped(mine['v']) or 0.0
                result = 'win' if mine['won'] else 'loss' if mine['lost'] else 'time'
                reward += WIN if result == 'win' else -WIN if result == 'loss' else TIME_OUT
                self.finish(worker, episode, reward, 1.0, 0.0)
                name = episode.opponent.split(':')[0]
                self.results[name].append(result)
                self.leads[name].append(now)
                self.csv.writerow([int(time.time()), self.updates, episode.opponent, episode.learner, result, message['f'], now,
                                   round(episode.reward, 2)] + [round(episode.parts.get(k, 0.0), 3) for k in REWARD_PARTS])
                self.csv_file.flush()
                del self.episodes[worker]
                continue
            reward = episode.shaped(mine['v'])
            episode.last_values = list(mine['v'])
            learner_items.append((worker, episode, mine, theirs, reward))
        if not learner_items:
            return
        obs = to_tensors([it[2]['obs'] for it in learner_items], self.device)
        actions, logps, values = self.policy.sample(obs)
        replies = {}
        for i, (worker, episode, mine, theirs, reward) in enumerate(learner_items):
            if reward is not None:
                self.finish(worker, episode, reward, 0.0, float(values[i]))
            stored = {k: mine['obs'][k].astype(np.float16) if mine['obs'][k].dtype == np.float32 else mine['obs'][k].copy() for k in KEYS}
            episode.pending = (stored, {k: int(v[i]) for k, v in actions.items()}, float(logps[i]), float(values[i]))
            replies[worker] = [None] * (2 if theirs is not None else 1)
            replies[worker][episode.learner] = as_message(actions, i)
            if theirs is not None:
                opponent_items[episode.opponent].append((worker, episode, theirs))
            self.decisions += 1
        for name, items in opponent_items.items():
            net = self.opponent_net(name)
            obs = to_tensors([it[2]['obs'] for it in items], self.device)
            acts, _, _ = Policy(net).sample(obs)
            for i, (worker, episode, theirs) in enumerate(items):
                replies[worker][1 - episode.learner] = as_message(acts, i)
        for worker, reply in replies.items():
            worker.replies.put(reply)

    def anchor_kl(self, obs, acts):
        """KL(anchor || current) of the subject and of the verb for the stored subject, averaged over the batch."""
        enc = self.net.encode(obs)
        with torch.no_grad():
            enc_a = self.anchor.encode(obs)
            s_a = torch.log_softmax(self.anchor.subject_logits(enc_a, obs), -1)
        s_c = torch.log_softmax(self.net.subject_logits(enc, obs), -1)
        kl = (s_a.exp() * (s_a - s_c)).sum(-1).mean()
        subject = acts['subject']
        act = subject < ENTITIES
        if act.any():
            a = torch.nonzero(act).squeeze(1)
            sub_c = {k: v[a] for k, v in enc.items()}
            o = {k: v[a] for k, v in obs.items()}
            v_c = torch.log_softmax(self.net.verb_logits(sub_c, o, subject[a], self.net.subject_state(sub_c, subject[a])), -1)
            with torch.no_grad():
                sub_a = {k: v[a] for k, v in enc_a.items()}
                v_a = torch.log_softmax(self.anchor.verb_logits(sub_a, o, subject[a], self.anchor.subject_state(sub_a, subject[a])), -1)
            kl = kl + (v_a.exp() * (v_a - v_c)).sum(-1).mean()
        return kl

    def update(self):
        stored, advantages, returns = [], [], []
        for worker, sequence in self.sequences.items():
            advantage = 0.0
            adv = [0.0] * len(sequence)
            for i in reversed(range(len(sequence))):
                _, _, _, value, reward, done, next_value = sequence[i]
                delta = reward + GAMMA * next_value * (1.0 - done) - value
                advantage = delta + GAMMA * LAMBDA * (1.0 - done) * advantage
                adv[i] = advantage
            for item, a in zip(sequence, adv):
                stored.append(item)
                advantages.append(a)
                returns.append(a + item[3])
        self.sequences.clear()
        self.completed = 0
        n = len(stored)
        adv = torch.as_tensor(np.asarray(advantages, dtype=np.float32), device=self.device)
        adv = (adv - adv.mean()) / (adv.std() + 1e-8)
        ret = torch.as_tensor(np.asarray(returns, dtype=np.float32), device=self.device)
        old = torch.as_tensor(np.asarray([s[2] for s in stored], dtype=np.float32), device=self.device)
        stats = collections.defaultdict(float)
        count = 0
        for _ in range(EPOCHS):
            order = np.random.permutation(n)
            for start in range(0, n, MINIBATCH):
                idx = order[start:start + MINIBATCH]
                obs = to_tensors([stored[i][0] for i in idx], self.device)
                acts = {k: torch.as_tensor([stored[i][1][k] for i in idx], device=self.device) for k in stored[0][1]}
                logp, entropy, value = self.policy.evaluate(obs, acts)
                kl = self.anchor_kl(obs, acts)
                t = torch.as_tensor(idx, device=self.device)
                ratio = torch.exp(logp - old[t])
                surrogate = torch.min(ratio * adv[t], torch.clamp(ratio, 1 - CLIP, 1 + CLIP) * adv[t])
                policy_loss = -surrogate.mean()
                value_loss = ((value - ret[t]) ** 2).mean()
                loss = policy_loss + VALUE * value_loss - ENTROPY * entropy.mean() + ANCHOR * kl
                self.optimizer.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(self.net.parameters(), 0.5)
                self.optimizer.step()
                stats['policy'] += policy_loss.item()
                stats['value'] += value_loss.item()
                stats['entropy'] += entropy.mean().item()
                stats['kl'] += (old[t] - logp).mean().item()
                stats['anchor'] += kl.item()
                count += 1
        self.updates += 1
        if self.updates % SNAPSHOT_EVERY == 0:
            snapshot = FullNet().to(self.device)
            snapshot.load_state_dict(self.net.state_dict())
            snapshot.eval()
            self.pool = self.pool[-9:] + [snapshot]
            self.save()
        self.shares = opponent_shares(self.results)
        rates = ' '.join(f'{k} {sum(r == "win" for r in v) / len(v):.2f}/{sum(r == "loss" for r in v) / len(v):.2f} '
                         f'lead {np.mean(self.leads[k]):+.0f} ({len(v)})' for k, v in sorted(self.results.items()))
        mix = ' '.join(f'{k} {v:.2f}' for k, v in self.shares.items())
        self.log(f'update {self.updates}: {n} transitions, {self.decisions} decisions, '
                 f'{self.decisions / (time.time() - self.started):.0f}/s; wins {rates}; '
                 f'policy {stats["policy"] / count:.3f} value {stats["value"] / count:.3f} '
                 f'entropy {stats["entropy"] / count:.3f} kl {stats["kl"] / count:.4f} anchor {stats["anchor"] / count:.3f}; '
                 f'mix {mix}')

    def run(self):
        for i in range(self.args.envs):
            env = FullGameEnv(500 + i, self.args.server, self.args.patch, self.args.zh, os.path.join(self.args.out, 'envs', str(i)),
                              self.args.cpus, map_name=self.args.map, frames=self.args.frames)
            worker = Worker(env, self.requests, self)
            self.workers.append(worker)
            worker.start()
        deadline = self.started + self.args.hours * 3600
        while time.time() < deadline and not self.stopping:
            batch = [self.requests.get()]
            until = time.time() + 0.005
            while len(batch) < len(self.workers):
                try:
                    batch.append(self.requests.get(timeout=max(0.0, until - time.time())))
                except queue.Empty:
                    break
            self.handle(batch)
            if self.completed >= ROLLOUT:
                self.update()
        self.save()
        self.log('stopped' if self.stopping else 'time is up')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', required=True)
    parser.add_argument('--patch', required=True)
    parser.add_argument('--zh', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--init', required=True)
    parser.add_argument('--anchor', default='')
    parser.add_argument('--envs', type=int, default=16)
    parser.add_argument('--cpus', default='0-7,16-21')
    parser.add_argument('--map', default='tournament-desert')
    parser.add_argument('--frames', type=int, default=36000)
    parser.add_argument('--hours', type=float, default=6.0)
    args = parser.parse_args()
    Trainer(args).run()


if __name__ == '__main__':
    main()
