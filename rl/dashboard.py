"""A page with the live charts of the training runs (episodes.csv and the update lines of stdout.txt of each run).
    python3 dashboard.py [runs folder, rl/ of the data disk by default (ROOT below)] [port, 8765]
It listens on 127.0.0.1 only: open it through an SSH tunnel (ssh -L 8765:127.0.0.1:8765 <build host>).
"""
import csv
import http.server
import json
import os
import re
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else '/srv/games/commanders/rl'
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
UPDATE = re.compile(r'^\[(\d\d):(\d\d):(\d\d)\] update (\d+): \d+ transitions, (\d+) decisions, (\d+)/s;.*?'
                    r'policy (-?[\d.]+) value (-?[\d.]+) entropy (-?[\d.]+) kl (-?[\d.]+)')

PAGE = r"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>RL training</title>
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>
<style>
:root { --bg:#0f1115; --panel:#171a21; --text:#e6e6e6; --muted:#9aa0aa; --grid:#2a2f3a; }
@media (prefers-color-scheme: light) { :root { --bg:#f6f7f9; --panel:#fff; --text:#1d2129; --muted:#5f6670; --grid:#e3e6ea; } }
body { margin:0; background:var(--bg); color:var(--text); font:14px/1.4 system-ui, sans-serif; }
header { padding:14px 16px; display:flex; gap:16px; align-items:baseline; flex-wrap:wrap; }
h1 { font-size:18px; margin:0; }
#status { color:var(--muted); }
select { background:var(--panel); color:var(--text); border:1px solid var(--grid); border-radius:6px; padding:4px 8px; }
main { display:grid; grid-template-columns:repeat(auto-fit, minmax(420px, 1fr)); gap:12px; padding:0 16px 16px; }
section { background:var(--panel); border-radius:10px; padding:12px; }
h2 { font-size:14px; margin:0 0 8px; color:var(--muted); font-weight:600; }
table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
td, th { padding:4px 6px; text-align:right; border-bottom:1px solid var(--grid); }
td:first-child, th:first-child { text-align:left; }
canvas { max-height:320px; }
</style></head><body>
<header><h1>Training: self-play 1×1</h1><label>Run <select id="run"></select></label><span id="status"></span></header>
<main>
<section style="grid-column:1/-1"><h2>Lead at game end by opponent type ($, moving average of 30 games)</h2><canvas id="lead"></canvas></section>
<section><h2>Results by opponent (last 200 games)</h2><table id="table"></table></section>
<section style="grid-column:1/-1"><h2>Reward by part per game (moving average of 30 games)</h2><canvas id="parts"></canvas></section>
<section><h2>Decisions per second</h2><canvas id="speed"></canvas></section>
<section><h2>Policy entropy</h2><canvas id="entropy"></canvas></section>
<section><h2>Value error</h2><canvas id="value"></canvas></section>
</main>
<script>
const colors = { rush:'#e4572e', infantry:'#f3a712', random:'#29335c', current:'#669bbc', snap:'#2a9d8f', 'ai-easy':'#06d6a0', 'ai-medium':'#ffd166', 'ai-hard':'#ef476f' };
const names = { rush:'rush bot', infantry:'infantry bot', random:'random', current:'current net', snap:'old snapshots', 'ai-easy':'AI Easy', 'ai-medium':'AI Medium', 'ai-hard':'AI Hard' };
const charts = {};
function chart(id, datasets, xTitle) {
  const css = getComputedStyle(document.documentElement);
  const grid = css.getPropertyValue('--grid'), muted = css.getPropertyValue('--muted');
  if (charts[id]) { charts[id].data.datasets = datasets; charts[id].update('none'); return; }
  charts[id] = new Chart(document.getElementById(id), { type:'line', data:{ datasets },
    options:{ animation:false, parsing:false, normalized:true, maintainAspectRatio:false, responsive:true,
      scales:{ x:{ type:'linear', title:{ display:true, text:xTitle, color:muted }, grid:{ color:grid }, ticks:{ color:muted } },
               y:{ grid:{ color:grid }, ticks:{ color:muted } } },
      plugins:{ legend:{ labels:{ color:muted } } }, elements:{ point:{ radius:0 } } } });
  document.getElementById(id).parentElement.style.height = '340px';
}
function rolling(points, n) {
  const out = []; let sum = 0; const q = [];
  for (const p of points) { q.push(p.y); sum += p.y; if (q.length > n) sum -= q.shift(); out.push({ x:p.x, y:sum / q.length }); }
  return out;
}
async function refresh() {
  const select = document.getElementById('run');
  const data = await (await fetch('data' + (select.value ? '?run=' + encodeURIComponent(select.value) : ''))).json();
  if (!select.options.length || select.options.length !== data.runs.length) {
    const keep = select.value; select.innerHTML = '';
    for (const r of data.runs) select.add(new Option(r, r));
    select.value = keep && data.runs.includes(keep) ? keep : data.run;
  }
  const eps = data.episodes; const t0 = eps.length ? eps[0].t : 0;
  const byKind = {};
  for (const e of eps) { (byKind[e.kind] ||= []).push(e); }
  chart('lead', Object.entries(byKind).map(([k, list]) => ({ label:names[k] || k, borderColor:colors[k] || '#888',
    backgroundColor:colors[k] || '#888', borderWidth:2, data:rolling(list.map(e => ({ x:(e.t - t0) / 60, y:e.lead })), 30) })), 'training minutes');
  const rows = Object.entries(byKind).map(([k, list]) => { const last = list.slice(-200);
    const w = last.filter(e => e.result === 'win').length, l = last.filter(e => e.result === 'loss').length;
    const mean = last.reduce((s, e) => s + e.lead, 0) / last.length;
    return `<tr><td>${names[k] || k}</td><td>${list.length}</td><td>${w}</td><td>${l}</td><td>${last.length - w - l}</td><td>${Math.round(mean).toLocaleString('ru')}</td></tr>`; });
  document.getElementById('table').innerHTML = '<tr><th>opponent</th><th>games</th><th>wins</th><th>losses</th><th>on time</th><th>lead</th></tr>' + rows.join('');
  const withParts = eps.filter(e => e.parts);
  if (withParts.length) {
    const names = Object.keys(withParts[withParts.length - 1].parts);
    const palette = ['#e4572e','#f3a712','#29335c','#669bbc','#2a9d8f','#8338ec','#ff006e','#3a86ff','#fb5607','#06d6a0','#118ab2','#ef476f','#ffd166','#073b4c','#9d4edd'];
    chart('parts', names.map((name, i) => ({ label:name, borderColor:palette[i % palette.length], borderWidth:2,
      data:rolling(withParts.map((e, j) => ({ x:j, y:e.parts[name] || 0 })), 30) })), 'game');
  }
  const up = data.updates;
  const series = (key, color) => [{ label:key, borderColor:color, borderWidth:2, data:up.map(u => ({ x:u.update, y:u[key] })) }];
  chart('speed', series('speed', '#669bbc'), 'update');
  chart('entropy', series('entropy', '#2a9d8f'), 'update');
  chart('value', series('value', '#e4572e'), 'update');
  const last = up[up.length - 1];
  document.getElementById('status').textContent = last ? `update ${last.update}, ${eps.length} games, ${last.decisions.toLocaleString('ru')} decisions, updated ${new Date().toLocaleTimeString('ru')}` : 'waiting for data';
}
document.getElementById('run').addEventListener('change', refresh);
refresh(); setInterval(refresh, 15000);
</script></body></html>
"""


def runs():
    """The runs, the one written last at the end."""
    found = []
    for name in os.listdir(ROOT):
        path = os.path.join(ROOT, name, 'episodes.csv')
        if os.path.exists(path):
            found.append((os.path.getmtime(path), name))
    return [name for _, name in sorted(found)]


def data(run):
    folder = os.path.join(ROOT, run)
    episodes = []
    try:
        with open(os.path.join(folder, 'episodes.csv')) as f:
            for row in csv.DictReader(f):
                if row.get('time', '').isdigit():
                    episode = {'t': int(row['time']), 'kind': row['opponent'].split(':')[0], 'lead': int(float(row['lead'])),
                               'result': row['result'], 'update': int(row['update'])}
                    parts = {k: float(v) for k, v in row.items()
                             if k not in ('time', 'update', 'opponent', 'learner_slot', 'result', 'frames', 'lead', 'return')
                             and v not in (None, '')}
                    if parts:
                        episode['parts'] = parts
                    episodes.append(episode)
    except OSError:
        pass
    updates = []
    try:
        with open(os.path.join(folder, 'stdout.txt')) as f:
            for line in f:
                m = UPDATE.match(line)
                if m:
                    updates.append({'update': int(m[4]), 'decisions': int(m[5]), 'speed': int(m[6]), 'policy': float(m[7]),
                                    'value': float(m[8]), 'entropy': float(m[9]), 'kl': float(m[10])})
    except OSError:
        pass
    return {'run': run, 'runs': runs(), 'episodes': episodes, 'updates': updates}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/' or self.path.startswith('/?'):
            body, kind = PAGE.encode(), 'text/html; charset=utf-8'
        elif self.path.startswith('/data'):
            names = runs()
            run = names[-1] if names else ''
            if '?run=' in self.path:
                wanted = self.path.split('?run=', 1)[1]
                run = wanted if wanted in names else run
            body, kind = json.dumps(data(run)).encode(), 'application/json'
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
