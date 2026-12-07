"""The network of full control (env_full): what a slot sees, to what it does as a player.

Objects: their features, a learned embedding of their type and the verbs each may give, through a Transformer. The
map: a small CNN. The scalars: a layer. A core of their pools. Then, one after another as a player clicks: the
subject (a pointer over the objects, or no action), its verb (masked by what it may do), the group, and the target,
a point (a cell of 32x32 by the map's cells, then one of 8x8 within it, so 256x256 in all) or an object (a pointer).
"""

import math

import torch
import torch.nn as nn
import torch.nn.functional as F

from env_full import BUTTONS, CHANNELS, ENTITIES, FEATURES, GROUPS, MAP, OBJECT_VERBS, POINT_VERBS, SCALARS, VERBS

TYPE_BUCKETS = 4096
FINE = 8
NEG = -1e9


def target_kinds(targets, subject, verb):
    """For a batch: what each chosen verb aims at (0 nothing, 1 point, 2 object, 3 either)."""
    kind = torch.zeros_like(verb)
    point = torch.zeros_like(verb, dtype=torch.bool)
    obj = torch.zeros_like(verb, dtype=torch.bool)
    for v in POINT_VERBS:
        point |= verb == v
    for v in OBJECT_VERBS:
        obj |= verb == v
    kind = torch.where(point, torch.ones_like(kind), kind)
    kind = torch.where(obj, torch.full_like(kind, 2), kind)
    button = (verb >= 7) & (subject >= 0)
    if button.any():
        b = torch.nonzero(button).squeeze(1)
        kind[b] = targets[b, subject[b], verb[b] - 7].long()
    return kind


class FullNet(nn.Module):
    def __init__(self, d=128, core=512):
        super().__init__()
        self.d = d
        self.type_emb = nn.Embedding(TYPE_BUCKETS, 32)
        self.ent_in = nn.Linear(FEATURES + 32 + VERBS, d)
        layer = nn.TransformerEncoderLayer(d, 4, 256, dropout=0.0, batch_first=True)
        self.ent_enc = nn.TransformerEncoder(layer, 2)
        self.map_cells = nn.Sequential(nn.Conv2d(CHANNELS, 32, 3, padding=1), nn.ReLU(), nn.Conv2d(32, 64, 3, padding=1), nn.ReLU())
        self.map_down = nn.Sequential(nn.Conv2d(64, 64, 3, stride=2, padding=1), nn.ReLU(),
                                      nn.Conv2d(64, 64, 3, stride=2, padding=1), nn.ReLU())
        self.map_fc = nn.Linear(64 * 8 * 8, 256)
        self.scalar_fc = nn.Linear(SCALARS, 64)
        self.core = nn.Sequential(nn.Linear(2 * d + 256 + 64, core), nn.ReLU(), nn.Linear(core, core), nn.ReLU())
        self.noop_key = nn.Parameter(torch.zeros(d))
        self.subject_q = nn.Linear(core, d)
        self.verb_head = nn.Linear(core + d, VERBS)
        self.verb_emb = nn.Embedding(VERBS, 32)
        ctx = core + d + 32
        self.group_head = nn.Linear(ctx, GROUPS)
        self.coarse_q = nn.Linear(ctx, 64)
        self.fine_head = nn.Linear(ctx + 64, FINE * FINE)
        self.object_q = nn.Linear(ctx, d)
        self.value = nn.Linear(core, 1)

    def encode(self, obs):
        types = obs['types'].long()
        valid = types >= 0
        emb = self.type_emb(torch.where(valid, types % TYPE_BUCKETS, torch.zeros_like(types)))
        x = torch.cat([obs['features'].float(), emb, obs['verbs'].float()], dim=-1)
        x = self.ent_in(x)
        # An empty view still has the player as object 0, so no row of the mask is all padding.
        ent = self.ent_enc(x, src_key_padding_mask=~valid)
        own = valid & (obs['features'][..., 0] > 0.5)
        mean = (ent * own.unsqueeze(-1)).sum(1) / own.sum(1, keepdim=True).clamp(min=1)
        mx = ent.masked_fill(~valid.unsqueeze(-1), NEG).max(1).values
        cells = self.map_cells(obs['map'].float())
        m = self.map_fc(self.map_down(cells).flatten(1))
        s = self.scalar_fc(obs['scalars'].float())
        c = self.core(torch.cat([mean, mx, m, s], dim=-1))
        return {'ent': ent, 'valid': valid, 'cells': cells, 'core': c}

    def subject_logits(self, enc, obs):
        q = self.subject_q(enc['core'])
        logits = torch.einsum('bed,bd->be', enc['ent'], q) / math.sqrt(self.d)
        can_act = enc['valid'] & (obs['verbs'][..., 1:].sum(-1) > 0)
        logits = logits.masked_fill(~can_act, NEG)
        noop = (q * self.noop_key).sum(-1, keepdim=True) / math.sqrt(self.d)
        return torch.cat([logits, noop], dim=-1)  # index ENTITIES: no action

    def subject_state(self, enc, subject):
        index = subject.clamp(min=0)
        return enc['ent'][torch.arange(len(index), device=index.device), index]

    def verb_logits(self, enc, obs, subject, h):
        logits = self.verb_head(torch.cat([enc['core'], h], dim=-1))
        index = subject.clamp(min=0)
        mask = obs['verbs'][torch.arange(len(index), device=index.device), index] > 0
        return logits.masked_fill(~mask, NEG)

    def context(self, enc, h, verb):
        return torch.cat([enc['core'], h, self.verb_emb(verb)], dim=-1)

    def group_logits(self, ctx):
        return self.group_head(ctx)

    def coarse_logits(self, enc, ctx):
        q = self.coarse_q(ctx)
        return torch.einsum('bchw,bc->bhw', enc['cells'], q).flatten(1) / 8.0

    def fine_logits(self, enc, ctx, coarse):
        cells = enc['cells'].flatten(2)  # b, 64, 1024
        cell = cells[torch.arange(len(coarse), device=coarse.device), :, coarse]
        return self.fine_head(torch.cat([ctx, cell], dim=-1))

    def object_logits(self, enc, ctx):
        q = self.object_q(ctx)
        logits = torch.einsum('bed,bd->be', enc['ent'], q) / math.sqrt(self.d)
        return logits.masked_fill(~enc['valid'], NEG)


def point_parts(lx, ly):
    coarse = (ly // FINE) * MAP + (lx // FINE)
    fine = (ly % FINE) * FINE + (lx % FINE)
    return coarse, fine


def point_of(coarse, fine):
    cy, cx = coarse // MAP, coarse % MAP
    fy, fx = fine // FINE, fine % FINE
    return cx * FINE + fx, cy * FINE + fy
