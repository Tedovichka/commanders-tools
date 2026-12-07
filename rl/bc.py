"""Imitation of the computer players: FullNet learns to do what they did (the shards of collect.py).
    python3 bc.py --data <folder of shards> --out <folder> [--epochs 4] [--batch 256] [--resume net.pt]
Every head learns from the action as the computer player gave it (teacher forcing): the subject (or no action), the
verb, the group, the point (cell, then within the cell) and the object. A label whose subject or verb the observation
does not allow is left out. The last shards are held out; the log has the accuracy of each head on them.
"""

import argparse
import glob
import os
import time

import numpy as np
import torch
import torch.nn.functional as F

from env_full import ENTITIES
from full_model import FullNet, point_parts, target_kinds

KEYS = ('scalars', 'map', 'features', 'types', 'verbs', 'targets')


def load(paths):
    data = {k: [] for k in KEYS}
    labels = []
    base = 0
    for path in paths:
        with np.load(path) as shard:
            n = len(shard['count'])
            for k in KEYS:
                data[k].append(shard[k])
            lab = shard['labels'].copy()
            lab[:, 0] += base
            labels.append(lab)
            base += n
    data = {k: np.concatenate(v) for k, v in data.items()}
    labels = np.concatenate(labels)
    # Labels the observation allows: a subject of the view with that verb, or no action.
    subject, verb = labels[:, 1], labels[:, 3]
    ok = subject < 0
    has = (subject >= 0) & (subject < ENTITIES)
    rows = np.nonzero(has)[0]
    allowed = data['verbs'][labels[rows, 0], subject[rows], verb[rows]] > 0
    ok[rows[allowed]] = True
    return data, labels[ok]


def batch_tensors(data, labels, idx, device):
    rows = labels[idx]
    ex = rows[:, 0]
    obs = {k: torch.as_tensor(data[k][ex], device=device) for k in KEYS}
    lab = torch.as_tensor(rows[:, 1:], device=device, dtype=torch.long)
    return obs, lab


def losses(net, obs, lab):
    subject, group, verb, lx, ly, target = lab.unbind(1)
    enc = net.encode(obs)
    out = {}
    s_logits = net.subject_logits(enc, obs)
    s_target = torch.where(subject < 0, torch.full_like(subject, ENTITIES), subject)
    out['subject'] = F.cross_entropy(s_logits, s_target)
    out['subject_acc'] = (s_logits.argmax(-1) == s_target).float().mean()
    act = subject >= 0
    if act.any():
        a = torch.nonzero(act).squeeze(1)
        sub = {k: v[a] for k, v in enc.items()}
        o = {k: v[a] for k, v in obs.items()}
        h = net.subject_state(sub, subject[a])
        v_logits = net.verb_logits(sub, o, subject[a], h)
        out['verb'] = F.cross_entropy(v_logits, verb[a])
        out['verb_acc'] = (v_logits.argmax(-1) == verb[a]).float().mean()
        ctx = net.context(sub, h, verb[a])
        g_logits = net.group_logits(ctx)
        out['group'] = F.cross_entropy(g_logits, group[a])
        kind = target_kinds(o['targets'], subject[a], verb[a])
        point = (kind & 1) > 0
        if point.any():
            p = torch.nonzero(point).squeeze(1)
            coarse, fine = point_parts(lx[a][p], ly[a][p])
            sp = {k: v[p] for k, v in sub.items()}
            c_logits = net.coarse_logits(sp, ctx[p])
            out['coarse'] = F.cross_entropy(c_logits, coarse)
            pred = c_logits.argmax(-1)
            out['coarse_near'] = (((pred // 32 - coarse // 32).abs() <= 1) & ((pred % 32 - coarse % 32).abs() <= 1)).float().mean()
            f_logits = net.fine_logits(sp, ctx[p], coarse)
            out['fine'] = F.cross_entropy(f_logits, fine)
        objective = ((kind & 2) > 0) & (target[a] >= 0)
        if objective.any():
            q = torch.nonzero(objective).squeeze(1)
            sq = {k: v[q] for k, v in sub.items()}
            o_logits = net.object_logits(sq, ctx[q])
            out['object'] = F.cross_entropy(o_logits, target[a][q])
            out['object_acc'] = (o_logits.argmax(-1) == target[a][q]).float().mean()
    weights = {'subject': 1.0, 'verb': 1.0, 'group': 0.5, 'coarse': 1.0, 'fine': 0.5, 'object': 1.0}
    out['loss'] = sum(weights[k] * out[k] for k in weights if k in out)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--data', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--epochs', type=float, default=4)
    parser.add_argument('--batch', type=int, default=256)
    parser.add_argument('--lr', type=float, default=3e-4)
    parser.add_argument('--resume', default='')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    log = open(os.path.join(args.out, 'bc.log'), 'a')

    def say(text):
        line = f'[{time.strftime("%H:%M:%S")}] {text}'
        print(line, flush=True)
        log.write(line + '\n')
        log.flush()

    paths = sorted(glob.glob(os.path.join(args.data, 'shard-*.npz')))
    held = max(1, len(paths) // 20)
    train_data, train_labels = load(paths[:-held])
    test_data, test_labels = load(paths[-held:])
    say(f'{len(paths)} shards: {len(train_labels)} labels to learn from ({len(train_data["count"]) if "count" in train_data else ""}), '
        f'{len(test_labels)} held out; no action {np.mean(train_labels[:, 1] < 0):.2f} of them')
    device = torch.device('cuda')
    net = FullNet().to(device)
    if args.resume:
        net.load_state_dict(torch.load(args.resume, map_location=device)['net'])
    optimizer = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=1e-4)
    steps = int(args.epochs * len(train_labels) / args.batch)
    scheduler = torch.optim.lr_scheduler.OneCycleLR(optimizer, max_lr=args.lr, total_steps=steps, pct_start=0.05)
    rng = np.random.default_rng(0)
    totals = {}
    for step in range(1, steps + 1):
        idx = rng.integers(0, len(train_labels), args.batch)
        obs, lab = batch_tensors(train_data, train_labels, idx, device)
        out = losses(net, obs, lab)
        optimizer.zero_grad()
        out['loss'].backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        optimizer.step()
        scheduler.step()
        for k, v in out.items():
            totals[k] = totals.get(k, 0.0) * 0.98 + float(v) * 0.02
        if step % 500 == 0 or step == steps:
            net.eval()
            with torch.no_grad():
                test = {}
                for start in range(0, min(len(test_labels), 8192), 512):
                    idx = np.arange(start, min(start + 512, len(test_labels)))
                    o, l = batch_tensors(test_data, test_labels, idx, device)
                    for k, v in losses(net, o, l).items():
                        test.setdefault(k, []).append(float(v))
            net.train()
            fmt = lambda d: ' '.join(f'{k} {(sum(v) / len(v) if isinstance(v, list) else v):.3f}' for k, v in sorted(d.items()))
            say(f'step {step}/{steps}: train {fmt(totals)} | held out {fmt(test)}')
            torch.save({'net': net.state_dict(), 'step': step}, os.path.join(args.out, 'bc.pt'))
    say('done')


if __name__ == '__main__':
    main()
