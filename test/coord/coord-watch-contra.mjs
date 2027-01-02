// WATCH on a match of Contra from a browser that lacks Contra (Lobby games/watch; --mods, a kit with Contra):
// - the host gets Contra (DOWNLOAD … AND CREATE), and plays a match of it with a bot;
// - the watcher, in a browser of its own, presses WATCH on that match: it asks first ("… is needed to watch this match.
//   Download …?"), and nothing downloads until DOWNLOAD AND WATCH; then Contra downloads ("GETTING THE GAME TO WATCH",
//   "DOWNLOADING CONTRA"), the engine switches to it, and the match shows to him as a spectator, the engine on Contra's
//   data (the catalog's checksum of Contra);
// - STOP WATCHING, then a room of the Community Patch: the engine goes back to its data (B649B667);
// - a browser without File System Access (as Firefox or Safari) has WATCH greyed, with the reason as its tooltip.
// Each browser with File System Access gets a stand-in of the game folder in the private storage of the site
// (games-mod.mjs), whose CommandersOnlineData/Mods takes the mod as a real one would.
// MOD=<id> plays another game of mods instead. One with an engine of its own (Zero Hour Reforged) draws with WebGPU, and its
// spectator leaves by its own menu: Esc, EXIT GAME, and EXIT of its score screen if that comes (Zero Hour Remastered: by the lobby's).
//   [MOD=<id>] node coord-watch-contra.mjs <lobby url> <out dir>
// Prints FAIL <what> for each finding and exits 1 with any; PASS at the end otherwise.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
// The data checksums of Contra and of the Community Patch as the lobby's catalog has them (Contra X: 1C6C4580).
const catalog = await (await fetch(`${base}/api/games`)).json();
const MOD = catalog.find((g) => g.id === (process.env.MOD || 'contra'));
if (!MOD) {
  console.log(`FAIL the lobby offers no ${process.env.MOD || 'contra'}`);
  process.exit(1);
}
// Zero Hour Remastered has an engine of its own and the menus of the lobby.
const OWN_MENU = !!MOD.enginePath && MOD.id !== 'zh-remastered';
const NAME = MOD.name;
const TAG = MOD.tag.toUpperCase();
const CONTRA = process.env.CONTRA_CHECKSUM || MOD.dataChecksum;
const PATCH = process.env.PATCH_CHECKSUM || catalog.find((g) => g.id === 'community-patch')?.dataChecksum || 'B649B667';
mkdirSync(out, { recursive: true });
const t0 = Date.now();
const step = (text) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${text}`);
const findings = [];
const finding = (text) => {
  findings.push(text);
  console.log('FAIL ' + text);
};
const browser = await chromium.launch({
  channel: 'chromium', headless: true,
  args: MOD.enginePath && process.env.QA_GPU !== 'webgl'
    ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--autoplay-policy=no-user-gesture-required', '--mute-audio']
    : ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});

/** A player in a context of its own: with the stand-in game folder, or without File System Access. */
async function newPlayer(name, folderAccess) {
  const context = await browser.newContext({ viewport: MOD.enginePath ? { width: 1600, height: 900 } : { width: 1280, height: 720 } });
  await context.addInitScript((folderAccess) => {
    if (!folderAccess) {
      delete window.showDirectoryPicker;
      return;
    }
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('stand-in-zero-hour', { create: true });
      await folder.getFileHandle('INIZH.big', { create: true });
      return folder;
    };
  }, folderAccess);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] pageerror ${e.message}`));
  const player = { name, page, login: name + Math.floor(Math.random() * 1e5) };
  await page.goto(`${base}/app/`);
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 120000 });
  await page.setInputFiles('input[type=file]', ZH, { timeout: 120000 });
  await page.getByText('Create one', { exact: true }).waitFor({ timeout: 180000 });
  await page.getByText('Create one', { exact: true }).click();
  const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
  await page.locator('input.input').first().fill(player.login);
  await page.locator('input[type=password]').nth(0).fill(password);
  await page.locator('input[type=password]').nth(1).fill(password);
  await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
  await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 60000 });
  if (await page.getByRole('button', { name: 'NOT NOW', exact: true }).count())
    await page.getByRole('button', { name: 'NOT NOW', exact: true }).first().click();
  step(`${name} signed in as ${player.login}`);
  return player;
}

const engine = (p) => p.page.frames().find((f) => f.url().includes('/engine/'));
const checksum = async (p) => (await engine(p)?.evaluate(() => window.commanders?.dataChecksum ?? '').catch(() => '')) ?? '';
const match = async (p) => (await engine(p)?.evaluate(() => {
  const m = window.commanders?.match;
  return m ? { shown: m.shown === true, spectator: m.spectator === true } : null;
}).catch(() => null)) ?? null;
async function until(test, seconds) {
  const start = Date.now();
  while ((Date.now() - start) / 1000 < seconds) {
    if (await test().catch(() => false))
      return (Date.now() - start) / 1000;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}
async function failed(p, what) {
  finding(what);
  await p.page.screenshot({ path: `${out}/${p.name}-failure.png` }).catch(() => {});
  console.log((await p.page.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 1200).replace(/\n/g, ' | '));
}

let host;
let watcher;
try {
  // The host: Contra, a room of it with a bot, the match.
  host = await newPlayer('host', true);
  const hp = host.page;
  await hp.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
  await hp.locator('form .game-picker-button').click();
  await hp.locator('.game-picker-option', { hasText: NAME }).click();
  await hp.locator('form.side-card input.input').first().fill(`watch-contra ${host.login}`);
  await hp.locator('form.side-card button.primary').click();
  await hp.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 60000 });
  if (await until(async () => !((text) => text.includes(`DOWNLOADING ${TAG}`) || text.includes('LOADING THE GAME OF THE ROOM'))(await hp.evaluate(() => document.body.innerText)), 300) === null)
    throw new Error(`the host's room did not get ${NAME} in 300 s`);
  step(`host: room of ${NAME}, engine ${await checksum(host)}`);
  await hp.getByRole('button', { name: '+ Bot' }).first().click();
  await until(async () => !(await hp.evaluate(() => document.body.innerText.includes('Cannot play'))), 60);
  await hp.waitForTimeout(1500);
  await hp.getByRole('button', { name: 'START THE MATCH', exact: true }).click();
  if (await until(async () => (await match(host))?.shown === true, 180) === null)
    throw new Error(`the host's match of ${NAME} did not show in 180 s`);
  step(`host: the match of ${NAME} shows`);

  // A browser without File System Access: WATCH greyed, with why.
  const plain = await newPlayer('plain', false);
  const plainRow = plain.page.locator('.list-row.match', { hasText: host.login }).first();
  const plainWatch = plainRow.getByRole('button', { name: 'WATCH', exact: true });
  if (await until(async () => (await plainWatch.count()) > 0, 30) === null)
    finding(`plain: no WATCH on the match of ${NAME}, greyed or not`);
  else {
    const disabled = await plainWatch.isDisabled();
    // The reason is the title of the span around WATCH (the game's tag beside it has a title of its own).
    const why = await plainWatch.evaluate((button) => button.parentElement?.getAttribute('title') ?? '');
    step(`plain: WATCH disabled ${disabled}, reason "${why}"`);
    if (!disabled)
      finding(`plain: WATCH on a match of ${NAME} is enabled in a browser that cannot keep mods`);
    if (!/Chrome, Edge or Opera/.test(why))
      finding(`plain: the greyed WATCH gives no reason: "${why}"`);
  }
  await plain.page.context().close();

  // The watcher: WATCH, Contra downloads, the engine switches, the match as a spectator.
  watcher = await newPlayer('watcher', true);
  const wp = watcher.page;
  const before = await checksum(watcher);
  const row = wp.locator('.list-row.match', { hasText: host.login }).first();
  const watch = row.getByRole('button', { name: 'WATCH', exact: true });
  if (await until(async () => (await watch.count()) > 0 && await watch.isEnabled(), 30) === null)
    throw new Error(`watcher: no enabled WATCH on the match of ${NAME}`);
  // The archives of Contra that this browser asks the site for.
  let archives = 0;
  wp.on('request', (request) => {
    if (/\/mods\/.*\.big/.test(request.url()))
      archives++;
  });
  await watch.click();
  // WATCH asks first, and nothing downloads before the answer.
  const dialog = wp.getByRole('dialog');
  const asked = await until(async () => (await dialog.count()) > 0 && /needed to watch this match/.test(await dialog.innerText()), 10);
  await wp.waitForTimeout(3000);
  const early = await wp.getByText('GETTING THE GAME TO WATCH').count();
  step(`watcher: WATCH ${asked === null ? 'asked nothing' : `asks "${(await dialog.innerText()).split('\n')[0]}"`}; before the answer ${archives} archive requests, the card ${early ? 'shown' : 'not shown'}`);
  if (asked === null)
    throw new Error(`watcher: WATCH on a match of ${NAME}, which he lacks, did not ask before the download`);
  if (archives > 0 || early)
    finding(`watcher: the download of ${NAME} started before DOWNLOAD AND WATCH`);
  const clicked = Date.now();
  await dialog.getByRole('button', { name: 'DOWNLOAD AND WATCH', exact: true }).click();
  const getting = await until(async () => (await wp.getByText('GETTING THE GAME TO WATCH').count()) > 0, 15);
  const downloading = await until(async () => (await wp.getByText(`DOWNLOADING ${TAG}`).count()) > 0, 60);
  step(`watcher: engine ${before} before; the card ${getting === null ? 'not seen' : 'seen'}, the download ${downloading === null ? 'not seen' : 'seen'}`);
  if (getting === null)
    finding('watcher: no "GETTING THE GAME TO WATCH" after WATCH');
  if (downloading === null)
    finding(`watcher: ${NAME} did not download after WATCH`);
  const shown = await until(async () => {
    const m = await match(watcher);
    return m?.shown === true && m.spectator === true;
  }, 420);
  const data = await checksum(watcher);
  step(`watcher: the match ${shown === null ? 'did not show' : `shows as a spectator ${((Date.now() - clicked) / 1000).toFixed(0)} s after WATCH`}, engine ${data}`);
  if (shown === null)
    await failed(watcher, `watcher: the match of ${NAME} did not show to the spectator within 420 s of WATCH`);
  if (data !== CONTRA)
    finding(`watcher: the engine watches on the data ${data}, not ${NAME}'s ${CONTRA}`);

  // STOP WATCHING, then a room of the Community Patch: the engine back on its data.
  if (shown !== null) {
    await wp.waitForTimeout(MOD.enginePath ? 12000 : 5000);
    if (OWN_MENU) {
      const picture = async (name) => {
        const png = await engine(watcher).evaluate(async () => {
          const bytes = new Uint8Array(await (await window.commanders.snapshot()).arrayBuffer());
          let text = '';
          for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          return btoa(text);
        }).catch(() => null);
        if (png) writeFileSync(`${out}/${name}.png`, Buffer.from(png, 'base64'));
      };
      await picture('watch-own');
      const leave = async () => wp.evaluate(() => !document.querySelector('iframe.engine')?.className.includes('engine-match'));
      await wp.keyboard.press('Escape');
      await wp.waitForTimeout(1500);
      await picture('watch-own-menu');
      // EXIT GAME, YES of its question, EXIT of the score screen, on the page of 1600x900.
      for (const [x, y] of [[700, 446], [1000, 517], [1424, 834]]) {
        if (await leave()) break;
        await wp.mouse.click(x, y);
        await wp.waitForTimeout(2500);
        if (!await leave()) await picture(`watch-own-${x}-${y}`);
      }
      writeFileSync(`${out}/watcher-engine-log.txt`, await engine(watcher).evaluate(() => document.getElementById('log')?.textContent ?? ''));
      if (await until(leave, 20) === null)
        await failed(watcher, 'watcher: still in the match after EXIT GAME');
      else
        step('watcher: left by the menu of the game');
      // REPLAY=1, for a lobby with a node, which keeps the replays: the host gives up, the watcher plays the recording of the match
      // from REPLAYS, and seeks by a click on its bar.
      if (process.env.REPLAY !== '1')
        throw null;
      await engine(host).evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
      const listed = async () => (await (await fetch(`${base}/api/replays?sort=new`)).json()).replays.find((r) => r.canWatch && JSON.stringify(r).includes(host.login));
      if (await until(async () => !!(await listed()), 60) === null)
        throw new Error('watcher: no replay of the match in 60 s');
      const replay = await listed();
      if (await wp.getByRole('button', { name: 'MAIN MENU', exact: true }).count())
        await wp.getByRole('button', { name: 'MAIN MENU', exact: true }).first().click();
      await wp.getByRole('button', { name: 'REPLAYS', exact: true }).first().click();
      await wp.locator('button.replay-watch').first().waitFor({ timeout: 30000 });
      await wp.waitForTimeout(1500);
      await wp.screenshot({ path: `${out}/replays-page.png` });
      await wp.locator('button.replay-watch').first().click();
      const plays = await until(async () => (await match(watcher))?.shown === true, 120);
      step(`watcher: the replay of ${replay.seconds} s ${plays === null ? 'did not show' : `shows after ${plays.toFixed(0)} s`}`);
      if (plays === null)
        throw new Error('watcher: the replay did not show in 120 s');
      await wp.waitForTimeout(8000);
      await picture('replay');
      const [left, right, y] = (process.env.BAR || '573,1277,878').split(',').map(Number);
      await wp.mouse.move(left + (right - left) * 0.8, y);
      await wp.waitForTimeout(500);
      await picture('replay-bar');
      await wp.mouse.click(left + (right - left) * 0.8, y);
      await wp.waitForTimeout(1200);
      await picture('replay-seek-1');
      await wp.waitForTimeout(6000);
      await picture('replay-seek-2');
      // A click on the row of the first player follows him, with his command bar.
      await wp.mouse.click(1410, 170);
      await wp.waitForTimeout(2500);
      await picture('replay-follow');
      writeFileSync(`${out}/replay-engine-log.txt`, await engine(watcher).evaluate(() => Array.from(document.getElementById('log').children, (c) => c.textContent).join('\n')));
      throw null;
    }
    await wp.mouse.click(640, 300);
    await wp.keyboard.press('Escape');
    const stop = wp.getByRole('button', { name: 'STOP WATCHING', exact: true });
    if (await until(async () => (await stop.count()) > 0, 15) === null)
      await failed(watcher, 'watcher: Esc shows no STOP WATCHING');
    else {
      await stop.first().click();
      // The menu asks to confirm, with a STOP WATCHING of its own (as the spectator case of qa.mjs).
      await wp.waitForTimeout(500);
      if (await stop.last().isVisible().catch(() => false))
        await stop.last().click().catch(() => {});
      if (await until(async () => wp.evaluate(() => !document.querySelector('iframe.engine')?.className.includes('engine-match')), 30) === null)
        await failed(watcher, 'watcher: still in the match 30 s after STOP WATCHING');
      if (await wp.getByRole('button', { name: 'MAIN MENU', exact: true }).count())
        await wp.getByRole('button', { name: 'MAIN MENU', exact: true }).first().click();
      await wp.getByRole('button', { name: 'PLAY', exact: true }).first().click();
      await wp.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
      await wp.locator('form .game-picker-button').click();
      await wp.locator('.game-picker-option', { hasText: 'Community Patch' }).click();
      await wp.locator('form.side-card input.input').first().fill(`after watching ${watcher.login}`);
      await wp.locator('form.side-card button.primary').click();
      await wp.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 60000 });
      const back = await until(async () => (await checksum(watcher)) === PATCH
        && !(await wp.evaluate(() => document.body.innerText.includes('LOADING THE GAME OF THE ROOM'))), 180);
      step(`watcher: a room of the Community Patch, engine ${await checksum(watcher)} ${back === null ? '' : `after ${back.toFixed(0)} s`}`);
      if (back === null)
        await failed(watcher, `watcher: the engine is not back on the Community Patch's data ${PATCH} for its room within 180 s`);
    }
  }
} catch (error) {
  if (error !== null) {
  const what = String(error?.message ?? error).split('\n')[0];
  const p = watcher ?? host;
  if (p)
    await failed(p, what);
  else
    finding(what);
  }
}
await browser.close();
if (findings.length > 0)
  process.exit(1);
console.log('PASS');
