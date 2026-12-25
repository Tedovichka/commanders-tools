// A match on a custom map whose files the engine lost before the start, as two players' games lost those of
// AOD - Extreme Sprial Final! once and showed an empty world: the room downloads the map, the test takes it out
// of the engine, then the host starts. The lobby must see that the engine lacks it, give it again and report it, and
// the match must load the map. MODE=plain plays the map as a player does, with nothing taken out. ZH_DIR names the game
// folder: one without the custom maps in its Maps (~/commanders-host/zh-nomaps), as a player's is; the stands'
// Steam folder has them and hides what the page gives. For the QA stand of a kit on the build host:
//   ZH_DIR=<game folder> MODE=guard|plain node coord-map-guard.mjs <lobby url> <out dir> <reports dir of the stand> [map id]
import { chromium } from 'playwright';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [base, out, reports, mapId = 'aod-extreme-sprial-final'] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
const MODE = process.env.MODE || 'guard';
mkdirSync(out, { recursive: true });
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const reportNames = () => readdirSync(reports).filter((f) => f.endsWith('.json'));
const browser = await chromium.launch({ channel: 'chromium', headless: true,
  args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.addInitScript(() => { delete window.showDirectoryPicker; });
const engine = () => page.frames().find((f) => f.url().includes('/engine/'));
const engineLog = async () => engine().evaluate(() => Array.from(document.getElementById('log').children, (c) => c.textContent));

await page.goto(`${base}/app/`);
await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor();
await page.setInputFiles('input[type=file]', ZH);
await page.getByText('Create one', { exact: true }).waitFor({ timeout: 90000 });
await page.getByText('Create one', { exact: true }).click();
const login = 'guard' + Math.floor(Math.random() * 1e6);
const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
await page.locator('input.input').first().fill(login);
const secrets = page.locator('input[type=password]');
await secrets.nth(0).fill(password);
await secrets.nth(1).fill(password);
await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 60000 });
const folder = await page.evaluate(async (id) => (await (await fetch('/api/maps')).json()).find((m) => m.id === id)?.folder, mapId);
expect(!!folder, `the map ${mapId} is in the lobby, folder "${folder}"`);
await page.getByRole('button', { name: 'PLAY', exact: true }).click();
await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
const form = page.locator('form.side-card');
await form.locator('input.input').first().fill('map guard');
// The window of the maps shows one section at a time; its search looks through every one, a double click takes the map.
await form.locator('.map-button').first().click();
const dialog = page.locator('.map-dialog');
await dialog.waitFor({ timeout: 10000 });
const card = dialog.locator(`.map-card[data-map="${mapId}"]`).first();
await dialog.locator('.map-search').fill(folder);
for (const section of await dialog.locator('.map-section').all()) {
  if (await card.isVisible().catch(() => false))
    break;
  await section.click();
  await page.waitForTimeout(300);
}
await card.dblclick({ timeout: 10000 });
await dialog.waitFor({ state: 'detached', timeout: 10000 });
await form.locator('button.primary').click();
await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 30000 });
await page.getByRole('button', { name: '+ Bot' }).first().click();
// The room downloads the map and gives it to the engine.
const listed = async () => engine().evaluate(async (f) => (await window.commanders.listMaps()).filter((p) => p.toLowerCase().startsWith(f.toLowerCase() + '/')), folder);
let inEngine = [];
for (let i = 0; i < 60 && inEngine.length === 0; i++) {
  await page.waitForTimeout(1000);
  inEngine = await listed();
}
expect(inEngine.length > 0, `the room put the map in the engine: ${inEngine.join(', ')}`);
const hasMap = () => engine().evaluate((f) => (window.commanders.hasMap ? window.commanders.hasMap(f) : null), folder);
expect((await hasMap()) === true, `the engine would find the map: ${await hasMap()}`);
if (MODE === 'guard') {
  // The engine loses it.
  await engine().evaluate((f) => window.commanders.removeMaps([f]), folder);
  expect((await listed()).length === 0, 'the test took the map out of the engine');
}
const before = new Set(reportNames());
await page.screenshot({ path: `${out}/room.png` });
await page.getByRole('button', { name: 'START THE MATCH', exact: true }).click();
await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 90000 });
await page.waitForTimeout(5000);
await page.screenshot({ path: `${out}/match.png` });
const log = await engineLog();
writeFileSync(`${out}/engine-log.txt`, log.join('\n'));
const loaded = log.map((l) => /map loaded with (\d+) local objects/.exec(l)).filter(Boolean).map((m) => Number(m[1]));
expect(!log.some((l) => /Could not find map/.test(l)), 'the engine found the map');
expect(loaded.length > 0 && loaded[loaded.length - 1] > 0, `the map loaded with ${loaded.join(', ')} local objects`);
await page.waitForTimeout(3000);
const added = reportNames().filter((f) => !before.has(f)).map((f) => JSON.parse(readFileSync(join(reports, f), 'utf8')));
const maps = added.filter((r) => /lacked/.test(r.note || ''));
if (MODE === 'guard')
  expect(maps.length === 1, `the page reported it: ${maps.map((r) => r.note).join(' | ') || 'no report'}`);
else
  expect(maps.length === 0, `no report of a lacking map: ${maps.map((r) => r.note).join(' | ') || 'none'}`);
await engine().evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
await page.waitForTimeout(2000);
await browser.close();
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
