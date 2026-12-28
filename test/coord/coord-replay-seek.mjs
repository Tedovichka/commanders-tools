// A far seek of a long replay in the browser, as a spectator does it: WATCH in the tab REPLAYS, then clicks on the line of the
// playback bar. Pictures every 0.4 s show the sign Loading and the frame after it.
//   node coord-replay-seek.mjs <lobby url> <webgl|webgpu> <out dir> <match id> <minute[+minute][p]>...   (p: paused before the click; +minute: a click right after)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base, gpu, out, matchId, ...minutes] = process.argv.slice(2);
const ZH = '/srv/games/SteamLibrary/steamapps/common/Command & Conquer Generals - Zero Hour';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chromium', headless: true,
  // WebGL on ANGLE over the driver's OpenGL, the default of Chromium on Linux: ANGLE over Vulkan takes ten times the GPU time.
  args: gpu === 'webgpu'
    ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--autoplay-policy=no-user-gesture-required', '--mute-audio']
    : ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.addInitScript(() => { delete window.showDirectoryPicker; });
page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
page.on('websocket', (ws) => {
  ws.on('framesent', (f) => { const t = String(f.payload); if (/Watch|Spectate/.test(t)) console.log('[watch sent] ' + t.slice(0, 600)); });
  ws.on('framereceived', (f) => { const t = String(f.payload); if (/"error"|Watch|GameStarting/.test(t)) console.log('[watch got] ' + t.slice(0, 600)); });
});
// Keys and tokens in addresses stay out of the log (13 Nov the gate's key went into one).
const hide = (url) => url.replace(/([?&](?:key|stagingKey|access_token|token)=)[^&]*/g, '$1…');
// The page's errors and its WebSockets, for a lobby it cannot reach.
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[console ${m.type()}] ${m.text().slice(0, 300)}`); });
page.on('websocket', (ws) => {
  console.log('[ws open] ' + hide(ws.url()));
  ws.on('close', () => console.log('[ws close] ' + hide(ws.url())));
  ws.on('socketerror', (e) => console.log('[ws error] ' + e));
  let frames = 0;
  const frame = (dir) => (f) => { if (++frames <= 12) console.log(`[ws ${dir}] ${String(f.payload).slice(0, 120).replace(/\x1e/g, '<RS>')}`); };
  ws.on('framesent', frame('sent'));
  ws.on('framereceived', frame('got'));
});
page.on('requestfailed', (r) => console.log(`[request failed] ${hide(r.url()).slice(0, 200)} ${r.failure()?.errorText}`));
page.on('response', (r) => { if (r.status() >= 400) console.log(`[response ${r.status()}] ${hide(r.url()).slice(0, 200)}`); });
// The ticket of the broadcast, as the engine sends it, and the engine's own orders of the bar.
let watchUrl = null, ticket = null;
const seen = (r) => {
  const u = r.url();
  if (/\/relay\/[^/]+\/watch\//.test(u) && !ticket) { ticket = r.headers()['x-watch-ticket'] || null; watchUrl = u; }
  if (/\/relay\/[^/]+\/control\//.test(u)) console.log('[engine control] ' + u.replace(/^.*\/relay\//, '/relay/'));
};
page.context().on('request', seen);
page.on('request', seen);
page.on('response', (r) => { if (/\/control\//.test(r.url())) console.log(`[engine control ${r.status()}]`); });
const engine = () => page.frames().find((f) => f.url().includes('/engine/'));
const engineLog = async () => engine().evaluate(() => Array.from(document.getElementById('log').children, (c) => c.textContent));
// A picture of the game: the engine's own frame (commanders.snapshot, engine 6a1f4604 on) where it has one, as
// headless Chromium on Linux screenshots a WebGPU canvas blank; the page as well, for the lobby over it.
async function shot(name) {
  await page.screenshot({ path: `${out}/${name}-page.png` });
  const png = await engine().evaluate(async () => {
    if (!window.commanders.snapshot)
      return null;
    const blob = await window.commanders.snapshot();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }).catch(() => null);
  if (png)
    (await import('node:fs')).writeFileSync(`${out}/${name}.png`, Buffer.from(png, 'base64'));
}
const step = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);

// A closed stand (staging.commanders-online.net) lets in only with its key: STAGING_KEY sets its cookie first.
if (process.env.STAGING_KEY)
  await page.goto(`${base}/__staging?key=${encodeURIComponent(process.env.STAGING_KEY)}`);
// The renderer by the address, whatever the lobby would ask for by itself (WebGPU by default).
await page.goto(`${base}/app/?gpu=${gpu === 'webgpu' ? 'webgpu' : 'webgl'}`);
await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor();
await page.setInputFiles('input[type=file]', ZH);
step('folder given');
await page.getByText('Create one', { exact: true }).waitFor({ timeout: 180000 });
await page.getByText('Create one', { exact: true }).click();
// A test account of this lobby only, made for the run.
const login = 'stage' + Math.floor(Math.random() * 1e6);
const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
await page.locator('input.input').first().fill(login);
const secrets = page.locator('input[type=password]');
await secrets.nth(0).fill(password);
await secrets.nth(1).fill(password);
// The lobby's hub connects after the sign-in, once the maps, regions and games came: a room made before it fails
// with "No connection to the server" (through Cloudflare the 1172 maps take seconds).
const hubOpen = page.waitForEvent('websocket', { predicate: (ws) => ws.url().includes('/hub/lobby'), timeout: 180000 });
await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 60000 });
step('signed in');
await page.getByRole('button', { name: 'REPLAYS', exact: true }).first().click();
const replays = await (await fetch(`${base}/api/replays?sort=new`)).json();
const rep = replays.replays.find((r) => r.matchId.replace(/-/g, '') === matchId.replace(/-/g, ''));
if (!rep) { console.log('FAIL no such replay'); await browser.close(); process.exit(1); }
console.log(`[replay] ${rep.matchId} ${rep.seconds} s, canWatch ${rep.canWatch}, place ${replays.replays.indexOf(rep)}`);
const watch = page.locator('button.replay-watch').nth(replays.replays.filter((r) => r.canWatch).indexOf(rep));
await watch.waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
await watch.click();
step('watch pressed');
const shown = await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 120000 }).then(() => true, () => false);
if (!shown) {
  await page.screenshot({ path: `${out}/after-watch.png` });
  console.log('FAIL the playback did not show: ' + (await page.locator('.notice, .toast, [role=alert]').allTextContents().catch(() => [])).join(' | '));
  await browser.close();
  process.exit(3);
}
step('the playback shows');
await page.waitForTimeout(6000);
await shot('start');
// The line of the bar (PlaybackBar::layout): 960 of 1600 wide, BAR_Y its middle in the picture, TRACK its ends.
const [left, right] = (process.env.TRACK ?? '575,1273').split(',').map(Number);
const y = Number(process.env.BAR_Y ?? 0);
if (!y) { console.log('[notice] BAR_Y is not set: no clicks'); await browser.close(); process.exit(0); }
for (const text of minutes) {
  const minute = parseFloat(text);
  const x = left + (right - left) * Math.min(1, minute * 60 / rep.seconds);
  if (text.endsWith('p')) { await page.mouse.click(335, y); await page.waitForTimeout(1500); }
  await page.mouse.move(x, y); await page.waitForTimeout(100);
  await page.mouse.click(x, y);
  // m+m: a second click right after the first.
  if (text.includes('+')) {
    await page.waitForTimeout(400);
    await page.mouse.click(left + (right - left) * Math.min(1, parseFloat(text.split('+')[1]) * 60 / rep.seconds), y);
  }
  const t0 = Date.now();
  step(`clicked minute ${minute}`);
  await page.mouse.move(800, 300);
  for (let i = 0; i < 22; ++i) {
    await shot(`m${text}-${String(((Date.now() - t0) / 1000).toFixed(1)).padStart(4, '0')}`);
    await page.waitForTimeout(250);
  }
  if (text.endsWith('p')) { await page.mouse.click(335, y); await page.waitForTimeout(500); }
}
const log = await engineLog();
console.log(log.filter((l) => /spectat|watch|replay|playback|keyframe|seek|error|Error|lost|ended/i.test(l)).slice(-25).join('\n'));
await browser.close();
