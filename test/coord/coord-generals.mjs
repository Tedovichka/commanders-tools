// C&C Generals on the Zero Hour engine in the browser (the mod generals of a lobby): a match of the player as USA
// against a hard computer player, with a scenario of the node (generals-scenario.txt); the camera as in the original.
// Pictures of the engine's frame, for
// generals-shots.py to compare with its references and for review:
//   start, cc (the Command Center selected: cameos, portrait, the bar of the side), powers (the window of the general's
//   powers), bought (the Spy Drone bought there), right (the right side with the power bought).
//   node coord-generals.mjs <lobby url> <out dir> <profile dir>
// The scenario goes to the node before (generals-check.sh). Built on games-mod.mjs (MOD=generals, chrome).
// A mod downloads once (Lobby games/catalog, phase 2): one visit of a persistent browser profile on the games stand.
// The first visit gets the mod and plays a match of it; the next one must load it from where it was kept, with no byte of
// its archives over the network. The bytes of /mods/ archives of the visit go to <out>/bytes.txt.
//   [MOD=<id>] [MOD_STRINGS=<strings.json>] node games-mod.mjs <lobby url> <out dir> <profile dir | cdp:<port>> <first|again> [chrome|brave]
// MOD: the game's id in the lobby's catalog (contra by default); its card and buttons go by the catalog's name and tag.
// In the match it reads the engine's missing strings ("MISSING: '<label>'" in the WebAssembly memory of its worker). A
// mod lacks some labels itself (Contra 009 Final P3 HF4: 219 such strings, 97 labels on the server); a string table lost
// whole or in part gives thousands (4,255 with the engine before 0291bd9c). MOD_STRINGS, the mod's own table
// (lib/mod-strings.py), is the bound: a label the engine misses that the table holds is a failure, and so is a label of
// the middle or the end of the table that the engine's memory does not hold. MODS_MISSING_MAX, when given, bounds the
// count of the strings too. The labels missed go to <out>/missing-<visit>.txt.
// chrome: Chromium of Playwright with File System Access. Its native folder picker cannot be clicked by Playwright, so
// showDirectoryPicker gives a folder of the private storage of the site with an INIZH.big in it, standing in for the
// game folder: the mod goes to its CommandersOnlineData/Mods as into a real one, and the handle is kept as one.
// brave: a Brave started with --remote-debugging-port; with its flag of File System Access on (Local State of the
// profile), it goes as Chromium does; without it, the pop-up of the setting must show and nothing download.
// other: Chromium without File System Access, as Firefox or Safari: the note, and the buttons of mods off.
import { chromium } from 'playwright';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [base, out, profile, visit, kind = 'chrome'] = process.argv.slice(2);
const ZH = `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const step = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const MOD = process.env.MOD || 'generals';
const MISSING_MAX = process.env.MODS_MISSING_MAX ? Number(process.env.MODS_MISSING_MAX) : Infinity;
const table = process.env.MOD_STRINGS ? JSON.parse(readFileSync(process.env.MOD_STRINGS, 'utf8')) : null;
const TABLE_LABELS = table?.probe ?? [];
const game = (await (await fetch(`${base}/api/games`)).json()).find((g) => g.id === MOD);
if (!game) {
  console.log(`FAIL ${visit}: the lobby offers no game ${MOD} (a testOnly game needs Lobby__TestGames)`);
  process.exit(1);
}
const TAG = game.tag.toUpperCase();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let context;
let browser;
if (profile.startsWith('cdp:')) {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${profile.slice(4)}`);
  context = browser.contexts()[0];
} else {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
    // GPU=webgpu: the engine on WebGPU, as most players have it; WebGL 2 without it.
    args: process.env.GPU === 'webgpu' || game.enginePath && process.env.QA_GPU !== 'webgl'
      ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--autoplay-policy=no-user-gesture-required', '--mute-audio']
      : ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  // ENGINE_PARAMS: more parameters for the engine's page (the switches of its main.js), before it reads them.
  if (process.env.ENGINE_PARAMS)
    await context.addInitScript((more) => {
      if (location.pathname.startsWith('/engine') && !location.search.includes(more))
        history.replaceState(null, '', location.pathname + (location.search ? location.search + '&' : '?') + more + location.hash);
    }, process.env.ENGINE_PARAMS);
}
// Where the browser has the picker of its own, the stand-in replaces it; where it has none, there is none.
await context.addInitScript((kind) => {
  window.__nativePicker = typeof window.showDirectoryPicker === 'function';
  if (kind === 'other')
    delete window.showDirectoryPicker;
  if (window.__nativePicker && kind !== 'other')
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('stand-in-zero-hour', { create: true });
      await folder.getFileHandle('INIZH.big', { create: true });
      return folder;
    };
}, kind);
// The engine's worker keeps a handle on the WebAssembly memory it instantiates, for the count of the missing strings:
// a change of the served engine-worker.js for this test, not of the engine.
await context.route(/\/engine\/[^/]+\/engine-worker\.js(\?.*)?$/, async (route) => {
  const response = await route.fetch();
  const keep = `{ const keep = (p) => p.then((r) => { for (const v of Object.values((r.instance || r).exports)) if (v instanceof WebAssembly.Memory) self.__wasmMemory = v; return r; });
  // An engine with threads gets its memory with its imports.
  const given = (imports) => { for (const module of Object.values(imports || {})) for (const v of Object.values(module || {})) if (v instanceof WebAssembly.Memory) self.__wasmMemory = v; };
  const i = WebAssembly.instantiate, s = WebAssembly.instantiateStreaming;
  WebAssembly.instantiate = function (...a) { given(a[1]); return keep(i.apply(this, a)); };
  if (s) WebAssembly.instantiateStreaming = function (...a) { given(a[1]); return keep(s.apply(this, a)); }; }
`;
  await route.fulfill({ response, body: keep + await response.text() });
});
// The engine's missing strings: "MISSING: '" in UTF-16 (GameTextManager::fetch keeps one per missing label, and the
// screen copies of those shown) with the labels after it, and each of TABLE_LABELS as a label of the string table (an
// AsciiString, 0 after it).
async function missingStrings() {
  for (const worker of page.workers()) {
    const found = await worker.evaluate((labels) => {
      if (!self.__wasmMemory)
        return null;
      const m = new Uint8Array(self.__wasmMemory.buffer);
      const find = (bytes) => {
        const at = [];
        for (let i = m.indexOf(bytes[0]); i !== -1; i = m.indexOf(bytes[0], i + 1)) {
          let j = 1;
          while (j < bytes.length && m[i + j] === bytes[j])
            j++;
          if (j === bytes.length)
            at.push(i);
        }
        return at;
      };
      const wide = Uint8Array.from([..."MISSING: '"].flatMap((c) => [c.charCodeAt(0), 0]));
      const missed = new Set();
      const at = find(wide);
      for (const i of at) {
        let label = '';
        for (let k = i + wide.length; k < i + wide.length + 400 && !(m[k] === 0x27 && m[k + 1] === 0); k += 2)
          label += String.fromCharCode(m[k] | (m[k + 1] << 8));
        if (!label.startsWith('%'))   // not the engine's own format, "MISSING: '%hs'"
          missed.add(label);
      }
      const table = {};
      for (const l of labels)
        table[l] = find(Uint8Array.from([...l].map((c) => c.charCodeAt(0)).concat(0))).length;
      return { missing: at.length, labels: [...missed].sort(), table };
    }, TABLE_LABELS).catch(() => null);
    if (found)
      return found;
  }
  return null;
}
// A tab of its own: Brave opens again the tabs of the visit before, each with an engine, which slows the new one.
const page = await context.newPage();
for (const other of context.pages())
  if (other !== page)
    await other.close();
await page.setViewportSize({ width: 1600, height: 900 });
page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
// The console of the page, its frames and the engine's worker, into <out>/console-<visit>.txt: what the engine says
// when a room's game does not load.
const consoleFile = `${out}/console-${visit}.txt`;
const keep = (where) => (m) => appendFileSync(consoleFile, `${new Date().toISOString().slice(11, 23)} ${where} ${m.type()}: ${m.text()}\n`);
page.on('console', keep('page'));
page.on('worker', (w) => w.on?.('console', keep('worker')));
// The bytes of the archives of mods over the network, as the browser counts them.
let bytes = 0;
let archives = 0;
page.on('requestfinished', async (request) => {
  if (!/\/mods\/.*\.big/.test(request.url()))
    return;
  const sizes = await request.sizes().catch(() => null);
  archives += 1;
  bytes += sizes?.responseBodySize ?? 0;
  step(`archive ${request.url().split('/').pop()}: ${sizes?.responseBodySize} bytes over the network`);
});
const engine = () => page.frames().find((f) => f.url().includes('/engine/'));
const checksum = () => engine().evaluate(() => window.commanders?.dataChecksum ?? '');
async function snapshot(name) {
  await page.screenshot({ path: `${out}/${name}-page.png` });
  const png = await engine().evaluate(async () => {
    if (!window.commanders.snapshot)
      return null;
    const raw = new Uint8Array(await (await window.commanders.snapshot()).arrayBuffer());
    let text = '';
    for (let i = 0; i < raw.length; i += 0x8000)
      text += String.fromCharCode.apply(null, raw.subarray(i, i + 0x8000));
    return btoa(text);
  }).catch(() => null);
  if (png)
    writeFileSync(`${out}/${name}.png`, Buffer.from(png, 'base64'));
}

// Through the tunnel the first load of the site can take more than the default 30 s.
await page.goto(`${base}/app/${process.env.GPU ? `?gpu=${process.env.GPU}` : ''}`, { timeout: 120000, waitUntil: 'domcontentloaded' });
const folderButton = page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true });
const create = page.getByText('Create one', { exact: true });
const play = page.getByRole('button', { name: 'PLAY', exact: true });
await Promise.race([folderButton.waitFor({ timeout: 120000 }), play.waitFor({ timeout: 60000 })]);
if (await folderButton.isVisible()) {
  step('pages of the browser: ' + context.pages().map((p) => p.url()).join(', '));
  await page.screenshot({ path: `${out}/gate-${visit}.png` });
  await page.setInputFiles('input[type=file]', ZH, { timeout: 120000 });
  step('folder given');
}
const mainMenu = page.getByRole('button', { name: 'MAIN MENU', exact: true });
await Promise.race([create.waitFor({ timeout: 120000 }), play.waitFor({ timeout: 120000 }), mainMenu.waitFor({ timeout: 120000 })]).catch(async (e) => {
  await page.screenshot({ path: `${out}/failure-${visit}.png` });
  console.log((await page.evaluate(() => document.body.innerText)).slice(0, 1500));
  throw e;
});
if (await create.isVisible()) {
  await create.click();
  const login = 'mod' + kind + Math.floor(Math.random() * 1e5);
  const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
  await page.locator('input.input').first().fill(login);
  await page.locator('input[type=password]').nth(0).fill(password);
  await page.locator('input[type=password]').nth(1).fill(password);
  await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
  step('signed up as ' + login);
}
// The ending of the match of the visit before shows until it is closed.
if (await mainMenu.isVisible().catch(() => false))
  await mainMenu.click();
await play.waitFor({ timeout: 60000 });
step(`in the lobby, engine ${await checksum()}`);
// The copy of the game in this browser is not kept in this test: the folder each visit. KEEP=1 keeps it and loads the
// lobby again, so that the engine starts from the copy, which has no music, as with most players after their first visit.
if (process.env.KEEP) {
  await page.getByRole('button', { name: 'KEEP IT', exact: true }).click();
  await page.waitForFunction(() => /The game is kept in this browser|could not be kept/.test(document.body.innerText), null, { timeout: 240000 });
  if (/could not be kept/.test(await page.evaluate(() => document.body.innerText)))
    console.log(`FAIL ${visit}: the browser does not keep the game`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await play.waitFor({ timeout: 120000 });
  step(`the game kept in the browser, in the lobby again, engine ${await checksum()}`);
} else
  await page.getByRole('button', { name: 'NOT NOW', exact: true }).click().catch(() => {});

step('File System Access of the browser itself: ' + await page.evaluate(() => window.__nativePicker) + ', navigator.brave: ' + await page.evaluate(() => !!navigator.brave));
// The camera as in the original (100%, not the lobby's 300%): the units big enough to see.
await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
await page.waitForTimeout(1500);
await page.getByText('WINDOW AND CAMERA', { exact: true }).first().click();
await page.waitForTimeout(1500);
const cameraSelect = page.locator('select').filter({ has: page.locator('option', { hasText: 'As in the original' }) }).first();
// A mod with an engine of its own plays with the height that a new player has: its camera is not the one of our engine.
if (game.enginePath) step('camera: the default of the lobby');
else {
  if (await cameraSelect.count()) await cameraSelect.selectOption('100');
  else await page.getByText('As in the original').first().click();
  await page.waitForTimeout(2000);
  step('camera: as in the original');
}
// The card of the mod.
await page.getByRole('button', { name: 'MODS', exact: true }).click();
await page.locator('.cols-mods.list-row', { hasText: game.name }).click();
await page.waitForTimeout(3000);
await page.screenshot({ path: `${out}/card-${visit}.png` });
const card = page.locator('section.side-card');
step('card: ' + (await card.innerText()).split('\n').slice(-6).join(' | '));

async function finish() {
  writeFileSync(`${out}/bytes-${visit}.txt`, `${archives} archive requests, ${bytes} bytes over the network\n`);
  step(`${visit} visit: ${archives} archive requests, ${bytes} bytes of archives over the network`);
  await (browser ?? context).close();
  process.exit(0);
}
if (kind === 'other') {
  // No mods here: the note says why, the download is off, and so is the JOIN of a room of the mod.
  step('download button enabled: ' + await card.getByRole('button', { name: /DOWNLOAD AND PLAY/ }).isEnabled());
  await page.getByRole('button', { name: 'PLAY', exact: true }).click();
  const room = page.locator('.cols-rooms.list-row', { hasText: game.tag }).first();
  if (await room.count()) {
    await room.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/room-card-${visit}.png` });
    const join = page.locator('section.side-card button.primary');
    const note = (await page.locator('section.side-card .note-box').innerText()).replace(/\n/g, ' ');
    step(`room card: join "${await join.innerText()}" enabled ${await join.isEnabled()}; ${note}`);
  }
  await finish();
}
const started = Date.now();
const download = card.getByRole('button', { name: /DOWNLOAD AND PLAY/ });
if (await download.isVisible().catch(() => false)) {
  await download.click();
  // Brave without its setting: the steps to turn it on, and nothing downloads.
  const help = page.getByRole('dialog', { name: /File System Access in Brave/ });
  if (await help.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
    await page.screenshot({ path: `${out}/brave-help-${visit}.png` });
    step('pop-up: ' + (await help.innerText()).replace(/\n/g, ' | '));
    await help.getByRole('button', { name: 'CHECK AGAIN' }).click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/brave-help-still-off-${visit}.png` });
    step('after CHECK AGAIN: ' + (await help.innerText()).split('\n').filter((l) => /Still off/.test(l)).join(''));
    await page.waitForTimeout(5000);
    await finish();
  }
  // A small mod can be downloaded before its DOWNLOADING line is seen: either will do.
  const ready = card.getByRole('button', { name: new RegExp(`PLAY ${escape(TAG)}`) });
  await Promise.any([page.getByText(`DOWNLOADING ${TAG}`).waitFor({ timeout: 60000 }), ready.waitFor({ timeout: 60000 })]);
  await page.screenshot({ path: `${out}/downloading-${visit}.png` });
  // A big mod (Revolution's 4 GB) downloads for minutes on a busy machine: the wait goes on while its archives keep
  // arriving, and fails 150 s after the last one (or the start) without the button.
  for (let seen = archives, since = Date.now(); ;) {
    if (await ready.waitFor({ timeout: 10000 }).then(() => true, () => false))
      break;
    if (archives !== seen) {
      seen = archives;
      since = Date.now();
    } else if (Date.now() - since > 150000) {
      throw new Error(`no PLAY ${TAG} 150 s after the last archive (${archives} archives, ${bytes} bytes)`);
    }
  }
  step(`downloaded and checked in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
await card.getByRole('button', { name: new RegExp(`PLAY ${escape(TAG)}`) }).waitFor({ timeout: 120000 });
await page.screenshot({ path: `${out}/ready-${visit}.png` });
step('card: ' + (await card.innerText()).split('\n').slice(-5).join(' | '));

// A room of the mod with a bot: the engine loads again with the kept archives, then the match.
await card.getByRole('button', { name: new RegExp(`PLAY ${escape(TAG)}`) }).click();
const form = page.locator('form.side-card');
await form.locator('input.input').first().fill(`${MOD} ${visit}`);
await form.locator('button.primary').click();
await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 60000 });
await page.screenshot({ path: `${out}/room-loading-${visit}.png` });
// The engine's own log (the #log of its page) goes to engine-log-<visit>.txt when the room's game does not load.
await page.waitForFunction(() => !document.body.innerText.includes('LOADING THE GAME OF THE ROOM'), null, { timeout: 120000 })
  .catch(async (e) => {
    const log = await engine()?.evaluate(() => document.getElementById('log')?.textContent ?? '').catch(() => '');
    writeFileSync(`${out}/engine-log-${visit}.txt`, log || '(no log of the engine)\n');
    throw e;
  });
step(`engine of the room: ${await checksum()}`);
// The player as USA: its powers of rank 1 have the Spy Drone, a power the right side shows once bought. The army of the
// player's row (the first "Random" of the room) is a menu of the lobby, not a select.
await page.getByText('Random', { exact: true }).first().click();
await page.waitForTimeout(800);
const ARMY = process.env.ARMY || 'USA';
// Zero Hour's armies stand in the columns of their sides, the army of the side itself first; those of Generals in a list.
const column = page.locator('.army-side').filter({ has: page.locator('.label', { hasText: new RegExp(`^${ARMY}$`, 'i') }) }).locator('.army-option');
const usa = await column.count() ? column : page.getByText(ARMY, { exact: true });
if (await usa.count()) { await usa.first().click(); step(`army: ${ARMY}`); } else step(`no army ${ARMY} in the menu`);
await page.waitForTimeout(1000);
await page.getByRole('button', { name: '+ Bot' }).first().click();
await page.waitForFunction(() => !document.body.innerText.includes('Cannot play'), null, { timeout: 60000 }).catch(() => step('still cannot play'));
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/room-${visit}.png` });
await page.getByRole('button', { name: 'START THE MATCH', exact: true }).click();
await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 120000 })
  .then(() => step(`the match of ${MOD} shows`), async (e) => {
    // Without the match there is nothing to take pictures of: the page and the engine's own log say why.
    console.log(`FAIL ${visit}: no match: ` + e.message.split('\n')[0]);
    await page.screenshot({ path: `${out}/no-match.png` });
    writeFileSync(`${out}/engine-log.txt`, await Promise.race([engine()?.evaluate(() => document.getElementById('log')?.textContent ?? '').catch((x) => x.message),
      new Promise((resolve) => setTimeout(() => resolve('(the page of the engine does not answer)'), 5000))]) ?? '(no page of the engine)');
    await context.close();
    process.exit(1);
  });
// The pictures, then the end of the run: the rest of games-mod.mjs (the strings, the ending) is not this check's.
const snap = async (name) => {
  const png = await engine().evaluate(async () => {
    if (!window.commanders.snapshot) return null;
    // An engine under the lobby draws no frame, and has no picture.
    const blob = await Promise.race([window.commanders.snapshot(), new Promise((resolve) => setTimeout(() => resolve(null), 8000))]);
    if (!blob) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }).catch(() => null);
  if (png) writeFileSync(`${out}/${name}.png`, Buffer.from(png, 'base64'));
  else { await page.screenshot({ path: `${out}/${name}-page.png` }); step(`${name}: no frame of the engine, the page instead`); }
};
// Coordinates of the 1600x900 page: the star button of the control bar, the third power of rank 1 (USA: Spy Drone), Done.
const STAR = [1505, 667], POWER3 = [877, 197], DONE = [999, 615];
await page.waitForTimeout(8000); await snap('start');
// CLICKS: steps in turn, a picture after each: "name:x,y" a click there, "name:hover:x,y", "name:right:x,y", "name:key:<Key>",
// "name:drag:x,y:x,y", "name:wait:<ms>" and "name:lobby:<ms>"; the page is 1600x900. PAGE_SHOTS=1: pictures of the page, not of the engine.
if (process.env.CLICKS) {
  let n = 0;
  for (const one of process.env.CLICKS.split(' ').filter(Boolean)) {
    const [name, ...rest] = one.split(':');
    const kind = /^[\d.]+,[\d.]+$/.test(rest[0]) ? 'click' : rest.shift();
    const points = rest.map((p) => p.split(',').map(Number));
    if (kind === 'key') await page.keyboard.press(rest[0]);
    else if (kind === 'wait') await page.waitForTimeout(Number(rest[0]));
    // "name:lobby:<ms>": until the lobby shows the ending of the match.
    else if (kind === 'lobby') await mainMenu.waitFor({ timeout: Number(rest[0]) }).then(() => step('the lobby shows the ending'), () => console.log(`FAIL ${visit}: no ending of the match in the lobby in ${rest[0]} ms`));
    else {
      await page.mouse.move(...points[0]);
      if (kind === 'click') await page.mouse.click(...points[0]);
      if (kind === 'right') await page.mouse.click(...points[0], { button: 'right' });
      if (kind === 'drag') { await page.mouse.down(); await page.mouse.move(...points[1], { steps: 12 }); await page.mouse.up(); }
    }
    await page.waitForTimeout(kind === 'hover' ? 2000 : 1200);
    const file = `${String(++n).padStart(2, '0')}-${name}`;
    if (process.env.PAGE_SHOTS) await page.screenshot({ path: `${out}/${file}.png` }); else await snap(file);
  }
  writeFileSync(`${out}/engine-log.txt`, await engine().evaluate(() => document.getElementById('log')?.textContent ?? ''));
  // The strings of a game with an engine of its own are not kept as ours keeps them.
  const missed = game.enginePath ? null : await missingStrings();
  step(`strings the engine misses: ${missed ? missed.labels.join(', ') || 'none' : 'not counted'}`);
  step('pictures of the clicks taken');
  await context.close();
  process.exit(0);
}
// Zero Hour Reforged (talents-check.sh): the strip of the talents beside the general's powers. TALENTS: the points of the page
// to click in turn, "x,y x,y", with a picture after each; a last point given as "hover:x,y" shows its tooltip.
if (process.env.TALENTS !== undefined) {
  await page.mouse.click(...STAR); await page.waitForTimeout(2500); await snap('talents');
  let n = 0;
  for (const at of process.env.TALENTS.split(' ').filter(Boolean)) {
    const [x, y] = at.replace('hover:', '').split(',').map(Number);
    await page.mouse.move(x, y);
    if (!at.startsWith('hover:')) await page.mouse.click(x, y);
    await page.waitForTimeout(at.startsWith('hover:') ? 2500 : 1500);
    await snap(`talents-${++n}`);
  }
  const missed = await missingStrings();
  step(`strings the engine misses: ${missed ? missed.labels.join(', ') || 'none' : 'not counted'}`);
  step('pictures of the talents taken');
  await context.close();
  process.exit(0);
}
// A battle of the scenario (talents-check.sh with BATTLE): <pictures>x<milliseconds between them>, and the costs of the frames.
if (process.env.BATTLE) {
  const [count, every] = process.env.BATTLE.split('x').map(Number);
  await engine().evaluate(() => window.commanders.logFrames());
  const from = Date.now();
  for (let n = 1; n <= count; n++) {
    await page.waitForTimeout(Math.max(0, from + n * every - Date.now()));
    if (process.env.BATTLE_PAGE) await page.screenshot({ path: `${out}/battle-${String(n).padStart(2, '0')}.png` });
    else await snap(`battle-${String(n).padStart(2, '0')}`);
  }
  await engine().evaluate(() => window.commanders.logFrames());
  await page.waitForTimeout(1500);
  writeFileSync(`${out}/engine-log.txt`, await engine().evaluate(() => document.getElementById('log')?.textContent ?? ''));
  step('pictures of the battle taken');
  await context.close();
  process.exit(0);
}
// The Command Center stands where the camera looks at the start: a click there selects it.
await page.mouse.click(800, 420); await page.waitForTimeout(2500); await snap('cc');
await page.mouse.click(...STAR); await page.waitForTimeout(2500); await snap('powers');
await page.mouse.click(...POWER3); await page.waitForTimeout(2000); await snap('bought');
await page.mouse.click(...DONE); await page.waitForTimeout(2500); await snap('right');
const log = await engine()?.evaluate(() => document.getElementById('log')?.textContent ?? '').catch(() => '');
writeFileSync(`${out}/engine-log.txt`, log || '');
step('pictures taken');
await context.close();
process.exit(0);
// The strings once the match's screen has drawn them: counted again every 2 s until the count holds (at least 6 s in,
// at most 40 s), whatever the speed of the game.
let strings = null;
for (let since = Date.now(), last = -1; Date.now() - since < 40000; last = strings?.missing ?? -1) {
  await page.waitForTimeout(2000);
  strings = await missingStrings();
  if (strings && strings.missing === last && Date.now() - since >= 6000)
    break;
}
if (!strings)
  console.log(`FAIL ${visit}: no memory of the engine to count its strings in`);
else {
  writeFileSync(`${out}/missing-${visit}.txt`, strings.labels.join('\n') + '\n');
  const held = table ? new Set(table.labels) : null;
  const lost = held ? strings.labels.filter((l) => held.has(l.toLowerCase())) : [];
  step(`strings: ${strings.missing} MISSING in the engine, ${strings.labels.length} labels` +
    (held ? `, ${lost.length} of them in ${MOD}'s table (${table.file}, ${table.count} labels)` : ', no table of the mod given') +
    `; table labels ${JSON.stringify(strings.table)}`);
  if (strings.missing > MISSING_MAX)
    console.log(`FAIL ${visit}: ${strings.missing} MISSING strings in the engine, more than ${MOD}'s own ${MISSING_MAX}`);
  if (lost.length)
    console.log(`FAIL ${visit}: the engine misses ${lost.length} labels that ${MOD}'s ${table.file} holds: ${lost.slice(0, 8).join(', ')}`);
  for (const [label, n] of Object.entries(strings.table))
    if (!n)
      console.log(`FAIL ${visit}: ${label} of ${MOD}'s ${table.file} is not in the engine's string table`);
}
await snapshot(`match-${visit}`);
await engine().evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
await mainMenu.waitFor({ timeout: 60000 }).catch(() => step('no ending of the match shown in 60 s'));
await page.screenshot({ path: `${out}/results-${visit}.png` });
writeFileSync(`${out}/bytes-${visit}.txt`, `${archives} archive requests, ${bytes} bytes over the network\n`);
step(`${visit} visit: ${archives} archive requests, ${bytes} bytes of archives over the network`);
if (browser)
  await browser.close();
else
  await context.close();
