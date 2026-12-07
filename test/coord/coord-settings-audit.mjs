// The settings of the lobby in the engine, the kit's engine page alone in headless Chromium as the frame of the lobby
// (embed=1), a recorded battle (bench-gfx) as the match. Three parts:
// - a restart: settings given (6) just before another engine starts (a benchmark 0.1 s after them, as when a new
//   account runs the BENCHMARK at once) are those the new engine says it has at its hello (10);
// - in the match, at the Custom detail level: each setting the lobby sends reads back as sent, and those with an effect
//   show it (the filters of the textures, the anisotropy, the trees, the 3D shadows, the gamma of the page, the camera
//   height that waits for the end of a benchmark); the engine does not stop;
// - a benchmark at a detail level of its own (Low) keeps it when the lobby then gives another (High).
//   ZH_DIR=<game folder> [PARTS=restart] node coord-settings-audit.mjs <stand url> <out dir> <engine build folder of the site>
// PARTS=restart runs the first part alone (the suite's settings-restart).
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [base, out, build] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const started = Date.now();
const say = (text) => console.log(`[+${((Date.now() - started) / 1000).toFixed(1)}s] ${text}`);
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };

const browser = await chromium.launch({ channel: 'chromium', headless: true,
  args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
await context.route((url) => !url.href.startsWith(base), (route) => route.abort());
const page = await context.newPage();
await page.addInitScript(() => { delete window.showDirectoryPicker; });
// What the page and its engine workers say to each other about saving, for a restart that loses the settings: when the
// page asks a worker to save, when one says it saved, when one stops and when a new one starts.
await page.addInitScript(() => {
  window.workerTrace = [];
  const note = (what) => window.workerTrace.push([Math.round(performance.now()), what]);
  const Base = window.Worker;
  window.Worker = class extends Base {
    constructor(...args) {
      super(...args);
      note('a new worker');
      this.addEventListener('message', (e) => { if (e.data && e.data.type === 'saved') note('a worker saved'); });
    }
    postMessage(message, transfer) {
      if (message && message.type === 'save')
        note('the page asks a worker to save' + (message.reply ? ', with a reply' : ''));
      return super.postMessage(message, transfer);
    }
    terminate() {
      note('a worker stops');
      return super.terminate();
    }
  };
});
page.on('pageerror', (e) => say('page error: ' + e.message));
await page.goto(`${base}/engine/${build}/index.html?${new URLSearchParams({ mod: `${base}/patch/index.json`, gpu: 'webgl', lobby: base, embed: '1' })}`);
await page.setInputFiles('#pickInput', ZH);
const state = () => page.evaluate(() => commanders.state);
const until = async (test, seconds) => {
  for (let i = 0; i < seconds * 4; i++) {
    if (await test())
      return true;
    await page.waitForTimeout(250);
  }
  return false;
};
const logLines = () => page.evaluate(() => Array.from(document.getElementById('log')?.children || [], (c) => c.textContent));
const writeLog = async () => writeFileSync(join(out, 'engine-log.txt'), (await logLines()).join('\n'));
// A step the rest needs did not happen: the log of the engine, its end shown, and the end of the check.
const stop = async (what) => {
  expect(false, what);
  await writeLog();
  for (const line of (await logLines()).slice(-15))
    console.log('  log: ' + line.slice(0, 240));
  await browser.close();
  console.log(`${failures.length} FAILED`);
  process.exit(1);
};
if (!(await until(async () => (await state()) === 'ready', 300)))
  await stop('the engine comes up');
await page.evaluate(() => {
  window.settingsReplies = [];
  window.progress = null;
  commanders.addEventListener('frontend', (e) => {
    if (e.detail.kind === 10)
      window.settingsReplies.push(new TextDecoder().decode(e.detail.payload));
  });
  commanders.addEventListener('benchmarkprogress', (e) => { window.progress = e.detail; });
});
const protocol = await page.evaluate(() => commanders.protocolVersion);
// The lobby serves site/benchmark/<name>.gz as /benchmark/<name> (BenchmarkFiles). A kit has the recording of its
// protocol as bench-gfx-p<N>, or, the kits of protocol 17, as bench-gfx-p<N>-v2 alone (the melee): the check plays
// the one the kit has. With a name the kit has not, no benchmark starts and the engine waits in the lobby for nothing
// (kit v311: 404 for bench-gfx-p17.bin, "the engine of the benchmark says its settings" failed).
const served = (url) => page.evaluate(async (address) => {
  const response = await fetch(address);
  if (response.body)
    await response.body.cancel();
  return response.ok;
}, url);
let recording = `/benchmark/bench-gfx-p${protocol}.bin`;
if (!(await served(recording)) && (await served(`/benchmark/bench-gfx-p${protocol}-v2.bin`)))
  recording = `/benchmark/bench-gfx-p${protocol}-v2.bin`;
say(`the recording of the benchmark: ${recording}`);
const parse = (text) => Object.fromEntries(text.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), Number(l.slice(l.indexOf('=') + 1))]));
const replies = () => page.evaluate(() => window.settingsReplies.length);
// The settings to the engine (6) and what it says it has after them (10), or null without an answer within 2 s.
const ask = async (text) => {
  const before = await replies();
  await page.evaluate((t) => commanders.frontendSend(6, t), text);
  if (!(await until(async () => (await replies()) > before, 2)))
    return null;
  return parse(await page.evaluate(() => window.settingsReplies[window.settingsReplies.length - 1]));
};
const run = (options) => page.evaluate(({ url, options }) => {
  window.progress = null;
  commanders.runBenchmark(url, { report: false, restore: false, ...options }).catch(() => {});
}, { url: recording, options });
const playing = (seconds) => until(() => page.evaluate((s) => window.progress && window.progress.seconds >= s, seconds), 180);
// The frames of a while, as the engine's log closes them (commanders.logFrames): the last window of the while.
const frames = async (ms) => {
  await page.evaluate(() => commanders.logFrames());
  const from = (await logLines()).length;
  await page.waitForTimeout(ms);
  await page.evaluate(() => commanders.logFrames());
  await page.waitForTimeout(150);
  const lines = (await logLines()).slice(from);
  const pick = (re) => { for (const l of lines.slice().reverse()) { const m = re.exec(l); if (m) return m; } return null; };
  const main = pick(/Frames: ([0-9.]+) per second.*each frame ([0-9]+) draws/);
  const filters = pick(/filter ([0-9.]+) none, ([0-9.]+) point, ([0-9.]+) linear, ([0-9.]+) anisotropic \(up to ([0-9]+)x\)/);
  return { draws: main ? Number(main[2]) : null,
    filters: filters ? { point: Number(filters[2]), linear: Number(filters[3]), anisotropic: Number(filters[4]), upTo: Number(filters[5]) } : null };
};
const logSince = async (from, re) => (await logLines()).slice(from).some((l) => re.test(l));
const gammaOfPage = () => page.evaluate(() => (document.querySelector('canvas')?.style.filter || 'none')
  + ' ' + (document.querySelector('#gammaFilter feFuncR')?.getAttribute('tableValues') || ''));

// 1. A restart just after the settings: the new engine starts with them.
// /user/Options.ini of the engine that runs: its StaticGameLOD and MusicVolume, as the file has them.
const optionsFile = () => page.evaluate(async () => {
  const file = await window.commanders.readEngineFile('/user/Options.ini').catch(() => null);
  const text = file == null ? '' : typeof file === 'string' ? file
    : new TextDecoder().decode(file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(file));
  return ['StaticGameLOD', 'MusicVolume'].map((key) => `${key} ${(new RegExp('^' + key + '\\s*=\\s*(\\S+)', 'm').exec(text) || [])[1] ?? '-'}`).join(', ');
});
const given = await ask('StaticGameLOD=1\nMusicVolume=37\n');
expect(given && given.StaticGameLOD === 1 && given.MusicVolume === 37, `the engine takes Medium and the music at 37 (says ${given && given.StaticGameLOD}, ${given && given.MusicVolume})`);
say(`the Options.ini of the engine before the restart: ${await optionsFile()}`);
const helloFrom = await replies();
const restartAt = await page.evaluate(() => Math.round(performance.now()));
await run({});
if (!(await until(async () => (await replies()) > helloFrom, 120)))
  await stop('the engine of the benchmark says its settings');
const hello = parse(await page.evaluate((i) => window.settingsReplies[i], helloFrom));
say(`the Options.ini of the engine after the restart: ${await optionsFile()}`);
for (const [at, what] of await page.evaluate(() => window.workerTrace))
  say(`  workers, ${at - restartAt} ms after the restart: ${what}`);
expect(hello.StaticGameLOD === 1 && hello.MusicVolume === 37,
  `the engine started 0.1 s after the settings has them: StaticGameLOD ${hello.StaticGameLOD} (1), MusicVolume ${hello.MusicVolume} (37)`);
// settings-restart (PARTS=restart): only this, the one thing only a browser shows; the rest is the unit tests' and by name.
if (process.env.PARTS === 'restart') {
  await writeLog();
  await browser.close();
  console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
  process.exit(failures.length ? 1 : 0);
}

// 2. In the match: each setting.
if (!(await playing(6)))
  await stop('the battle plays');
let settings = await ask('StaticGameLOD=4\n');
expect(settings && settings.StaticGameLOD === 4, 'the Custom detail level');
settings = settings || {};
const toggle = (key) => (settings[key] ? 0 : 1);
// What a change must show besides its value read back: frames (the frames of a second before and after it: (before,
// after) => [ok, what]), log (a line of the engine's log after it), gamma (the filter of the page's canvas).
const frames2 = (key, value, check) => ({ key, value, frames: check });
const logged = (key, value, log) => ({ key, value, log });
const plain = (key, value = 'toggle') => ({ key, value });
const filtersOf = (a) => JSON.stringify(a.filters);
const CHANGES = [
  frames2('TextureFilter', 1, (b, a) => [a.filters && a.filters.point > a.filters.linear, `point filtering: ${filtersOf(a)}`]),
  frames2('TextureFilter', 4, (b, a) => [a.filters && a.filters.anisotropic > a.filters.linear, `anisotropic filtering: ${filtersOf(a)}`]),
  frames2('AnisotropyLevel', 16, (b, a) => [a.filters && a.filters.upTo === 16, `anisotropy up to 16x: ${filtersOf(a)}`]),
  plain('AnisotropyLevel', 2),
  frames2('TextureFilter', 2, (b, a) => [a.filters && a.filters.linear > a.filters.point && a.filters.anisotropic === 0, `bilinear filtering again: ${filtersOf(a)}`]),
  logged('ShowTrees', 0, /the trees hide/),
  logged('ShowTrees', 1, /the trees show/),
  plain('UseShadowVolumes', 0),
  frames2('UseShadowVolumes', 1, (b, a) => [a.draws > b.draws * 1.2, `the 3D shadows draw: ${b.draws} → ${a.draws} draws a frame`]),
  plain('UseShadowDecals'), plain('UseCloudMap'), plain('UseLightMap'), plain('ShowSoftWaterEdge'), plain('BuildingOcclusion'),
  plain('ExtraAnimations'), plain('DynamicLOD'), plain('MaxParticleCount', 100), plain('TextureReduction', 1), plain('TextureReduction', 0),
  { key: 'Gamma', value: 85, gamma: true },
  plain('RenderFpsFontSize', 30), plain('GameTimeFontSize', 30), plain('SystemTimeFontSize', 30), plain('PlayerInfoListFontSize', 24),
  plain('ShowMoneyPerMinute'),
  // The sound of a benchmark is off (--mute 1): the volumes only read back.
  plain('MusicVolume', 20), plain('SFXVolume', 30), plain('VoiceVolume', 40), plain('MoneyTransactionVolume', 50),
  plain('ScrollFactor', 150), plain('UseAlternateMouse'), plain('UseRightMouseScrollWithAlternateMouse'), plain('UseDoubleClickAttackMove'),
  plain('Retaliation'), plain('DrawScrollAnchor'), plain('MoveScrollAnchor'), plain('ScreenEdgeScrollEnabledInWindowedApp'),
  plain('ScreenEdgeScrollEnabledInFullscreenApp'), plain('LanguageFilter'),
  // Kept by the lobby: the engine says nothing of it in its settings, its log says it waits for the end of the benchmark.
  { ...logged('CameraHeight', 150, /the camera height of the player, 150%, waits for the end of the benchmark/), lobbyKey: true },
];
const results = [];
for (const change of CHANGES) {
  const { key } = change;
  if ((await state()) !== 'match') {
    expect(false, `the engine still plays before ${key} (state ${await state()})`);
    break;
  }
  const value = change.value === 'toggle' ? toggle(key) : change.value;
  const before = change.frames ? await frames(1000) : null;
  const gammaBefore = change.gamma ? await gammaOfPage() : null;
  const from = (await logLines()).length;
  const after0 = await ask(`${key}=${value}\n`);
  if (!change.lobbyKey)
    expect(after0 && after0[key] === value, `${key}=${value} reads back ${after0 ? after0[key] : 'nothing'}`);
  if (after0)
    settings = after0;
  const after = change.frames ? await frames(1200) : null;
  if (change.frames) {
    const [ok, what] = change.frames(before, after);
    expect(ok, `${key}=${value}: ${what}`);
  }
  if (change.log) {
    await page.waitForTimeout(300);
    expect(await logSince(from, change.log), `${key}=${value}: the log says ${change.log.source.replace(/\\/g, '')}`);
  }
  if (change.gamma) {
    await page.waitForTimeout(300);
    const gammaAfter = await gammaOfPage();
    expect(gammaAfter !== gammaBefore, `${key}=${value}: the gamma of the page changes (${gammaBefore.trim()} → ${gammaAfter.trim()})`);
  }
  results.push({ key, value, readBack: after0 ? after0[key] : null, before, after });
}
say(`${results.length} changes in the match`);

// 3. A benchmark at Low of its own keeps it when the lobby gives High.
await page.evaluate(() => commanders.stopBenchmark());
if (!(await until(async () => (await state()) === 'ready', 120)))
  await stop('the engine is up again after the stop');
await run({ detail: 'low' });
if (!(await playing(3)))
  await stop('the run at Low plays');
const from = (await logLines()).length;
const kept = await ask('StaticGameLOD=2\n');
expect(kept && kept.StaticGameLOD === 0 && kept.UseShadowVolumes === 0,
  `a run at Low stays at Low when the lobby gives High: StaticGameLOD ${kept && kept.StaticGameLOD}, UseShadowVolumes ${kept && kept.UseShadowVolumes}`);
expect(await logSince(from, /the detail level of the player waits: this run has its own, Low/), 'the engine says the detail of the run waits');
await page.evaluate(() => commanders.stopBenchmark());
await until(async () => (await state()) === 'ready', 60);

writeFileSync(join(out, 'settings-audit.json'), JSON.stringify(results, null, 1));
await writeLog();
await browser.close();
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
