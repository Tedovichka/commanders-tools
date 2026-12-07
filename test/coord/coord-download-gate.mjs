// The gate of the lobby while the game downloads, as a player on a slow line sees it: the folder chosen, then the
// megabytes, the percent and the time left of the download of the Community Patch and the engine, then the start.
// The line is throttled (CDP), and the browser keeps a profile on disk, as a player's does, for a second visit:
//   node coord-download-gate.mjs <lobby url> <out dir> [megabytes a second, 2]
// Times are of the page's clock; a look at something that may not be there counts it first.
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base, out, rate = '2'] = process.argv.slice(2);
const ZH = `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'gate-profile-'));
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };

async function visit(name) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
    args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = context.pages()[0] ?? await context.newPage();
  await page.addInitScript(() => { delete window.showDirectoryPicker; });
  const throttle = async (target) => {
    const cdp = await context.newCDPSession(target);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40,
      downloadThroughput: Number(rate) * 1024 * 1024, uploadThroughput: 1024 * 1024 });
  };
  await throttle(page);
  // The engine page is a frame of its own, and its worker fetches the wasm: they take the throttle of the page's target.
  await page.goto(`${base}/app/`);
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
  const start = await page.evaluate(() => performance.now());
  await page.setInputFiles('input[type=file]', ZH);
  const seen = [];
  let last = '';
  for (let i = 0; i < 600; i++) {
    const at = Math.round((await page.evaluate(() => performance.now())) - start);
    const label = page.locator('.login .card .label');
    const labels = (await label.count()) ? await label.allInnerTexts() : [];
    const line = page.locator('.login .card .stack > span:nth-child(2)');
    const text = (await line.count()) ? (await line.first().innerText()) : '';
    const now = `${labels.join(' / ')} | ${text}`;
    if (now !== last) {
      seen.push({ at, labels, text });
      last = now;
    }
    if ((await page.getByText('Create one', { exact: true }).count()) > 0 || (await page.getByRole('button', { name: 'PLAY', exact: true }).count()) > 0)
      break;
    if (seen.length === 6)
      await page.screenshot({ path: `${out}/${name}-downloading.png` });
    await page.waitForTimeout(250);
  }
  const end = Math.round((await page.evaluate(() => performance.now())) - start);
  console.log(`${name}: the lobby after ${end} ms; what the gate said (${seen.length} changes):`);
  const shown = seen.length <= 40 ? seen : [...seen.slice(0, 20), { at: '…', labels: [], text: '' }, ...seen.slice(-15)];
  console.log(shown.map((s) => `  ${s.at} ms: ${s.labels.join(' / ')} | ${s.text}`).join('\n'));
  await context.close();
  return { end, seen };
}

const first = await visit('first');
const downloads = first.seen.map((s) => /([0-9.]+) of ([0-9.]+) MB · (\d+)%/.exec(s.text)).filter(Boolean);
const percents = downloads.map((m) => Number(m[3]));
expect(downloads.length >= 10, `the first visit shows the download in ${downloads.length} steps`);
expect(percents.every((p, i) => i === 0 || p >= percents[i - 1]), `the percent never goes back: ${percents.slice(0, 8).join(', ')} … ${percents.slice(-4).join(', ')}`);
expect(downloads.length > 0 && Number(downloads[0][2]) > 40, `the total is the whole download: ${downloads.length ? downloads[0][2] : '?'} MB`);
expect(first.seen.some((s) => / left$/.test(s.text)), 'the time left shows');
expect(first.seen.some((s) => s.text === 'Starting the game…'), 'then "Starting the game…"');
const second = await visit('second');
expect(second.end < first.end / 2, `the second visit, from the cache, is quicker: ${second.end} ms against ${first.end} ms`);
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
