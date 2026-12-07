// The graphics benchmark bench-gfx in headless Chromium: the engine page of a build in its URL form, with no lobby,
// a fresh browser for each setup (renderer and detail), and the results per commit of the page:
//   <OUT_DIR>/<commit>/<renderer>-<detail>.json, and <renderer>-<detail>-30s.png, the frame at 30 s (SHOTS)
//   (OUT_DIR ~/commanders-host/bench/gfx for bench-gfx-p15, bench/<BENCH> for another recording)
//   node bench-gfx.mjs <engine page dir> <commit> [setup...]      setups: webgl-high webgl-veryhigh webgpu-high webgpu-veryhigh
// ISOLATION=0 serves the page without COOP and COEP (the engine without threads), LOG_GREP keeps the lines of the page's log that match it, RENDER_THREAD=0 keeps the device on the engine's thread, WIDTH and HEIGHT (1920x1080), BENCH_SECONDS (the result after so many seconds of the recording), BENCH (bench-gfx-p15), BENCH_FILE (~/commanders-host/bench/<BENCH>.bin), PATCH_DIR (the
// Community Patch of a site, which the recording needs), GAME_DIR, OUT_DIR.
// A setup that gives no result writes <setup>.failed.txt with the end of the log of the page instead.
// SHOTS=10,30,60 takes the frames at those seconds of the run (<setup>-<s>s.png), 30 by default.
// TIMELINE=1 also asks the engine for its frame log every second of the run (commanders.logFrames()) and writes
// <setup>-timeline.json: each second's fps, draws a frame and, from engines that log the scene, objects drawn and particles
// on screen a frame and particles in the world. The averages of the result stay as they are, but leave it off for numbers
// that compare with runs without it.
// BROWSER=webkit runs the page in Playwright's WebKit instead of Chromium (no Chromium flags; its results go to
// <OUT_DIR>-webkit, apart from Chromium's). A check that the page plays in WebKit, not numbers for Safari.
// PROFILE=<from>,<seconds> records a trace of Chromium with the CPU profile of V8 from that second of the recording on for
// so many seconds (40,20 by PROFILE=1), and writes <setup>-profile.txt: the functions of the engine's worker by the time
// they took themselves and with what they called, from the names that --profiling-funcs keeps in the wasm; the trace in
// <setup>-trace.json.gz. Its fps are not comparable: profiling costs time.
import { chromium, webkit } from 'playwright';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadavg } from 'node:os';
import { join } from 'node:path';

const HOME = process.env.HOME;
const [engineDir, commit, ...wanted] = process.argv.slice(2);
if (!engineDir || !commit || !/^[0-9a-z]+$/.test(commit)) {
  console.error('node bench-gfx.mjs <engine page dir> <commit> [webgl-high webgl-veryhigh webgpu-high webgpu-veryhigh]');
  process.exit(2);
}
const setups = wanted.length ? wanted : ['webgl-high', 'webgl-veryhigh', 'webgpu-high', 'webgpu-veryhigh'];
const width = Number(process.env.WIDTH || 1920);
const height = Number(process.env.HEIGHT || 1080);
const bench = process.env.BENCH || 'bench-gfx-p15';
const benchFile = process.env.BENCH_FILE || `${HOME}/commanders-host/bench/${bench}.bin`;
const patchDir = process.env.PATCH_DIR || `${HOME}/commanders-host/staging/kit/site/patch`;
const gameDir = process.env.GAME_DIR || `${process.env.HOME}/commanders-host/zh`;
const timeline = process.env.TIMELINE === '1';
const shots = (process.env.SHOTS || '30').split(',').map(Number).filter((n) => n > 0);
const [profileFrom, profileSeconds] = process.env.PROFILE === '1' ? [40, 20] : (process.env.PROFILE || '').split(',').map(Number);
const inWebKit = process.env.BROWSER === 'webkit';
const outDir = join((process.env.OUT_DIR || `${HOME}/commanders-host/bench/${bench === 'bench-gfx-p15' ? 'gfx' : bench}`) + (inWebKit ? '-webkit' : ''), commit);
for (const path of [join(engineDir, 'index.html'), benchFile, join(patchDir, 'index.json'), gameDir]) {
  if (!existsSync(path)) {
    console.error('missing ' + path);
    process.exit(2);
  }
}
mkdirSync(outDir, { recursive: true });

// The flags of web-port's runs: WebGPU on Vulkan, WebGL on ANGLE over the driver's OpenGL.
const FLAGS = {
  webgpu: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface'],
  webgl: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'],
};
const BASE = 'http://bench.localhost';
const started = Date.now();
const step = (text) => console.log(`[+${((Date.now() - started) / 1000).toFixed(0)}s] ${text}`);

async function run(setup) {
  const [renderer, detail] = setup.split('-');
  if (!FLAGS[renderer] || !['low', 'medium', 'high', 'veryhigh'].includes(detail))
    throw new Error('unknown setup ' + setup);
  const browser = inWebKit ? await webkit.launch({ headless: true })
    : await chromium.launch({ channel: 'chromium', headless: true, args: FLAGS[renderer].concat(['--autoplay-policy=no-user-gesture-required']) });
  try {
    const context = await browser.newContext({ viewport: { width, height } });
    // Nothing leaves the machine: the page's problem reports went to the live lobby before.
    await context.route((url) => !url.href.startsWith(BASE + '/'), (route) => route.abort());
    // As the lobby's site (CrossOriginIsolation, 10 Nov 2026): isolated from other origins, so that the engine page
    // loads the engine with threads (commanders-mt.js) where its build has it. ISOLATION=0: without, as before.
    // ISOLATION=credentialless: COEP as the lobby of after v242 sends it, which lets the scripts and images of other origins in.
    const coep = process.env.ISOLATION === 'credentialless' ? 'credentialless' : 'require-corp';
    const headers = process.env.ISOLATION === '0' ? {} : { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': coep };
    // A file the page dir lacks, like files.json of a build (only kits have it), is a 404, as on a site.
    const file = (route, path) => (existsSync(path) ? route.fulfill({ path, headers }) : route.fulfill({ status: 404, body: '', headers }));
    await context.route(`${BASE}/**`, (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path === `/benchmark/${bench}.bin`)
        return route.fulfill({ path: benchFile, contentType: 'application/octet-stream', headers });
      if (path.startsWith('/patch/') && !path.includes('..'))
        return file(route, join(patchDir, path.slice('/patch/'.length)));
      const engine = `/engine/${commit}/`;
      if (path.startsWith(engine) && !path.includes('..'))
        return file(route, join(engineDir, path.slice(engine.length) || 'index.html'));
      return route.fulfill({ status: 404, body: '', headers });
    });
    const page = await context.newPage();
    await page.addInitScript(() => { delete window.showDirectoryPicker; });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // lobby: the page sends its problem reports to the routed base, which answers 404, not to the live lobby.
    const query = new URLSearchParams({ benchmark: bench, renderer, detail, width: String(width), height: String(height), autostart: '1', report: '0',
      mod: `${BASE}/patch/index.json`, lobby: BASE });
    // BENCH_SECONDS: the result after so many seconds of the recording (pages of after 10 Nov 2026), for short runs.
    if (process.env.BENCH_SECONDS)
      query.set('seconds', process.env.BENCH_SECONDS);
    // RENDER_THREAD=0: the device on the engine's thread, as before its render thread (pages of after 10 Nov 2026).
    if (process.env.RENDER_THREAD === '0')
      query.set('renderthread', '0');
    await page.goto(`${BASE}/engine/${commit}/index.html?${query}`);
    await page.setInputFiles('#pickInput', gameDir);
    const load = [loadavg()[0]];
    let progress = null;
    const shotsLeft = [...shots];
    let profiling = profileFrom > 0 ? 'waiting' : 'off';
    await page.exposeFunction('benchProgress', async (p) => {
      progress = p;
      if (profiling === 'waiting' && p.seconds >= profileFrom) {
        profiling = 'on';
        await browser.startTracing(page, { categories: ['disabled-by-default-v8.cpu_profiler', 'v8', '__metadata'] });
        step(`${setup}: profiling from ${p.seconds} s for ${profileSeconds} s`);
      } else if (profiling === 'on' && p.seconds >= profileFrom + profileSeconds) {
        profiling = 'done';
        const trace = await browser.stopTracing();
        writeFileSync(join(outDir, `${setup}-trace.json.gz`), gzipSync(trace));
        writeFileSync(join(outDir, `${setup}-profile.txt`), summarizeProfile(JSON.parse(trace.toString())));
        step(`${setup}: profile written, ${setup}-profile.txt`);
      }
      // The frames at the seconds of SHOTS, 30 by default, to see that the camera of the recording still shows the clash.
      if (shotsLeft.length && p.seconds >= shotsLeft[0]) {
        const second = shotsLeft.shift();
        const b64 = await page.evaluate(async () => {
          const bytes = new Uint8Array(await (await commanders.snapshot()).arrayBuffer());
          let text = '';
          for (let i = 0; i < bytes.length; i += 0x8000)
            text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return btoa(text);
        });
        writeFileSync(join(outDir, `${setup}-${second}s.png`), Buffer.from(b64, 'base64'));
      }
    });
    await page.evaluate(() => commanders.addEventListener('benchmarkprogress', (e) => window.benchProgress(e.detail)));
    if (timeline) {
      await page.evaluate(() => {
        window.frameLines = [];
        window.frameMarks = [];
        new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes)
              if ((node.textContent || '').startsWith('Frames:'))
                window.frameLines.push([performance.now(), node.textContent]);
        }).observe(document.getElementById('log'), { childList: true });
        commanders.addEventListener('benchmarkprogress', (e) => {
          window.frameMarks.push([performance.now(), e.detail.seconds]);
          commanders.logFrames();
        });
      });
    }
    // The engine loads, the recording plays 90 s: 7 minutes in all at most.
    let result = null;
    for (let i = 0; i < 420 && !result; i++) {
      await page.waitForTimeout(1000);
      // An engine that crashed gives no result: its log is written at once, not after 7 minutes.
      result = await page.evaluate(() => window.commandersBenchmarkResult || (window.commanders && commanders.state === 'crashed' ? { error: 'the engine crashed' } : null));
      if (i % 30 === 29 && !result)
        step(`${setup}: ${progress ? `${progress.seconds} of ${progress.of} s, ${progress.fps} fps` : await page.evaluate(() => commanders.state)}`);
    }
    load.push(loadavg()[0]);
    if (!result || result.error) {
      const lines = await page.evaluate(() => Array.from(document.getElementById('log')?.children || [], (c) => c.textContent).slice(-60));
      writeFileSync(join(outDir, `${setup}.failed.txt`), [result ? 'result: ' + JSON.stringify(result) : 'no result in 7 minutes',
        ...errors.map((e) => 'page error: ' + e), ...lines].join('\n') + '\n');
      rmSync(join(outDir, `${setup}.json`), { force: true });
      step(`${setup}: FAILED, see ${setup}.failed.txt`);
      return null;
    }
    if (timeline) {
      const { lines, marks } = await page.evaluate(() => ({ lines: window.frameLines, marks: window.frameMarks }));
      writeFileSync(join(outDir, `${setup}-timeline.json`), JSON.stringify(frameTimeline(lines, marks)) + '\n');
    }
    // Whether the engine ran with threads: the page isolated from other origins, and the line of the engine's worker.
    // And the lines of the render thread of the device (dx8threaded.cpp), where the engine has it: its start and its counters.
    const threads = await page.evaluate(() => {
      const log = Array.from(document.getElementById('log')?.children || [], (c) => c.textContent);
      return { isolated: self.crossOriginIsolated, line: log.find((t) => /with threads|without them/.test(t)) || '',
        renderThread: log.filter((t) => /Render thread/.test(t)).slice(-6) };
    });
    // LOG_GREP=<regular expression>: the lines of the page's log that match it go into the result too (log).
    if (process.env.LOG_GREP)
      result.log = await page.evaluate((source) => Array.from(document.getElementById('log')?.children || [], (c) => c.textContent)
        .filter((t) => new RegExp(source, 'i').test(t)).slice(-40), process.env.LOG_GREP);
    // What the runner adds: when, the commit of the page, the setup, and the load of the machine around the run.
    Object.assign(result, { when: new Date().toISOString(), commit, setup, cpus: process.env.CPUS || '', loadavg: load, threads });
    step(`${setup}: isolated ${threads.isolated}; ${threads.line || 'no line of the threads in the log'}`);
    writeFileSync(join(outDir, `${setup}.json`), JSON.stringify(result, null, 1) + '\n');
    rmSync(join(outDir, `${setup}.failed.txt`), { force: true });
    step(`${setup}: ${result.text || JSON.stringify(result).slice(0, 300)}`);
    return result;
  } finally {
    await browser.close();
  }
}

// The CPU profile of a trace by thread: the samples of the ProfileChunk events of each thread, by the function of the
// sample (self) and by every function on its stack once (total), for the thread with the most samples in functions of
// the wasm, which is the engine's worker. Names are as the wasm keeps them; their parameters go.
function summarizeProfile(trace) {
  const events = trace.traceEvents || trace;
  const threads = new Map();
  for (const e of events) {
    if (e.name !== 'ProfileChunk' || !e.args?.data?.cpuProfile)
      continue;
    const key = `${e.pid}:${e.tid}`;
    if (!threads.has(key))
      threads.set(key, { nodes: new Map(), samples: [] });
    const t = threads.get(key);
    for (const n of e.args.data.cpuProfile.nodes || [])
      t.nodes.set(n.id, n);
    for (const s of e.args.data.cpuProfile.samples || [])
      t.samples.push(s);
  }
  const name = (n) => {
    const f = n.callFrame || {};
    const raw = f.functionName || (f.url ? `(${f.url.split('/').pop()})` : '(program)');
    return raw.replace(/\(.*$/, '') || raw;
  };
  const isWasm = (n) => (n.callFrame?.url || '').includes('.wasm') || /::/.test(n.callFrame?.functionName || '');
  // A thread of the engine's pool waits most of the time (a futex): the engine's own thread is the one busiest in the
  // wasm, not the one with the most samples there.
  const idle = (n) => /futex_wait|timedwait|cond_wait|condition_variable::wait|thread_sleep/.test(n.callFrame?.functionName || '');
  let best = null;
  const busyLines = [];
  for (const [key, t] of threads) {
    const wasm = t.samples.filter((s) => t.nodes.has(s) && isWasm(t.nodes.get(s))).length;
    const busy = t.samples.filter((s) => t.nodes.has(s) && isWasm(t.nodes.get(s)) && !idle(t.nodes.get(s))).length;
    if (wasm > 0)
      busyLines.push(`thread ${key}: ${t.samples.length} samples, ${busy} busy in the wasm`);
    if (!best || busy > best.busy)
      best = { key, wasm, busy, t };
  }
  if (!best)
    return 'no CPU profile in the trace\n';
  const { t } = best;
  const self = new Map();
  const total = new Map();
  for (const s of t.samples) {
    const n = t.nodes.get(s);
    if (!n)
      continue;
    self.set(name(n), (self.get(name(n)) || 0) + 1);
    const seen = new Set();
    for (let m = n; m; m = m.parent !== undefined ? t.nodes.get(m.parent) : null) {
      const k = name(m);
      if (!seen.has(k)) {
        seen.add(k);
        total.set(k, (total.get(k) || 0) + 1);
      }
    }
  }
  const count = t.samples.length;
  const table = (map, top) => [...map].sort((a, b) => b[1] - a[1]).slice(0, top)
    .map(([k, v]) => `${(100 * v / count).toFixed(2).padStart(6)}%  ${String(v).padStart(7)}  ${k}`).join('\n');
  return `${busyLines.join('\n')}\n\nthread ${best.key}: ${count} samples, ${best.wasm} of them in the wasm\n\n== self\n${table(self, 80)}\n\n== total\n${table(total, 120)}\n`;
}

// The frame logs that the engine wrote for the calls of each second, as rows: the second of the run that asked for it,
// fps, draws a frame, and objects drawn, particles on screen and in the world when the engine logs its scene.
function frameTimeline(lines, marks) {
  const rows = [];
  for (const [time, text] of lines) {
    const mark = marks.filter(([at]) => at <= time).pop();
    const main = /Frames: ([0-9.]+) per second, the engine ([0-9.]+) ms each.*each frame ([0-9]+) draws/.exec(text);
    if (main && mark) {
      rows.push({ second: mark[1], fps: Number(main[1]), engineMs: Number(main[2]), draws: Number(main[3]) });
      continue;
    }
    const scene = /Frames: the scene of each frame has ([0-9]+) objects drawn and ([0-9]+) particles on screen, ([0-9]+) particles in the world/.exec(text);
    if (scene && rows.length)
      Object.assign(rows[rows.length - 1], { objects: Number(scene[1]), particlesOnScreen: Number(scene[2]), particles: Number(scene[3]) });
  }
  return rows;
}

let failed = 0;
for (const setup of setups) {
  step(`${setup} at ${width}x${height}`);
  if (!(await run(setup)))
    ++failed;
}
process.exit(failed ? 1 : 0);
