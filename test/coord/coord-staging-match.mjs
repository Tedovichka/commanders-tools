// A match through the lobby of a kit, as a player plays it: the game folder, a new account, a room on a map
// with a bot, the start, then the frame rate and the log of the engine. For the test lobby of a kit on the build host, or the
// staging stand (https://staging.commanders-online.net, STAGING_KEY in the environment):
//   node coord-staging-match.mjs <lobby url> <webgl|webgpu> <out dir> <seconds> [map id: the room's own] [army name]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base, gpu, out, seconds = '90', mapId = '', army = ''] = process.argv.slice(2);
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
// ENGINE_PARAMS: more parameters for the engine's page, as modern=0 (the switches of its main.js), before it reads them.
if (process.env.ENGINE_PARAMS) {
  await page.addInitScript((more) => {
    if (location.pathname.startsWith('/engine') && !location.search.includes(more))
      history.replaceState(null, '', location.pathname + (location.search ? location.search + '&' : '?') + more + location.hash);
  }, process.env.ENGINE_PARAMS);
}
page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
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
step('signed in as ' + login);
await hubOpen;
await page.waitForTimeout(2000);
await page.getByRole('button', { name: 'PLAY', exact: true }).click();
await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
const form = page.locator('form.side-card');
await form.locator('input.input').first().fill('staging check');
// The room's own map unless a map is named (the form of lobbies before the map pack had a select of them).
if (mapId)
  await form.locator('select.select').filter({ has: page.locator(`option[value="${mapId}"]`) }).first().selectOption(mapId);
let afterCreate = true;
page.on('request', (r) => { if (afterCreate) console.log(`[request] ${r.method()} ${hide(r.url()).slice(0, 160)}`); });
await form.locator('button.primary').click();
await page.waitForTimeout(3000);
afterCreate = false;
console.log('[notice] ' + (await page.locator('.notice, [role=alert], .toast').allTextContents().catch(() => [])).join(' | '));
await page.screenshot({ path: `${out}/created.png` });
console.log('[engine] ' + await engine()?.evaluate(() => `${window.commanders?.state} ${window.commanders?.renderer || ''}`).catch((e) => 'none: ' + e));
await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 90000 });
if (army) {
  const armySelect = page.locator('select').filter({ has: page.locator('option', { hasText: army }) }).first();
  const value = await armySelect.locator('option', { hasText: army }).first().getAttribute('value');
  await armySelect.selectOption(value);
}
await page.getByRole('button', { name: '+ Bot' }).first().click();
await page.waitForTimeout(1500);
// A custom map downloads in the room before the start.
await page.waitForTimeout(mapId.startsWith('aod') ? 12000 : 1000);
await page.screenshot({ path: `${out}/room.png` });
await page.getByRole('button', { name: 'START THE MATCH', exact: true }).click();
step('start');
await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 300000 });
step('the match shows');
// A battle of the scenario (talents-check.sh with BATTLE): only its pictures, <pictures>x<milliseconds between them>.
if (process.env.BATTLE) {
  const [count, every] = process.env.BATTLE.split('x').map(Number);
  const from = Date.now();
  await page.waitForTimeout(8000);
  for (let n = 1; n <= count; n++) {
    await page.waitForTimeout(Math.max(0, from + 8000 + n * every - Date.now()));
    await shot(`battle-${String(n).padStart(2, '0')}`);
  }
  (await import('node:fs')).writeFileSync(`${out}/engine-log.txt`, (await engineLog()).join('\n'));
  await engine().evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
  step('pictures of the battle taken');
  await browser.close();
  process.exit(0);
}
await page.waitForTimeout(5000);
await shot('match');
// The army moves: everything selected, sent to the middle of the screen and back.
const box = await page.evaluate(() => { const r = document.querySelector('iframe.engine').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
for (let i = 0; i < 4; i++) {
  await page.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.4);
  await page.keyboard.press('q');
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.w * (i % 2 ? 0.3 : 0.7), box.y + box.h * 0.35);
  await page.waitForTimeout(Number(seconds) * 250);
}
await shot('after');
const log = await engineLog();
console.log(log.filter((l) => /WebGL:|WebGPU|WebD3D8: Web|camera|scenario|fps|GPU|Frames|engine|error|Error|sync|SYNC|lost/i.test(l)).slice(-24).join('\n'));
// Leave the match, so that its server does not keep the place of the slot for minutes.
await engine().evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
await page.waitForTimeout(3000);
await browser.close();
