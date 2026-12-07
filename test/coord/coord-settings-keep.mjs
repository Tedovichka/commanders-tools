// Whether the game's settings outlive a visit: a page changes them as the lobby's settings do (ToGameSettings), the
// browser closes, a new visit of the same browser profile starts the game again and reads its Options.ini. Twice: the
// browser closed 20 s after the change (the engine's IndexedDB sync runs every 15 s) and 2 s after it.
//   ZH_DIR=<game folder> node coord-settings-keep.mjs <lobby url> <out dir>
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base, out] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };

async function visit(profile, act) {
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
    args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'] });
  const page = context.pages()[0] ?? await context.newPage();
  await page.addInitScript(() => { delete window.showDirectoryPicker; });
  await page.goto(`${base}/app/`);
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
  await page.setInputFiles('input[type=file]', ZH);
  await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready', null, { timeout: 90000 });
  const engine = page.frames().find((f) => f.url().includes('/engine/'));
  const options = async () => engine.evaluate(async () => {
    const file = await window.commanders.readEngineFile('/user/Options.ini').catch(() => null);
    return file == null ? null : typeof file === 'string' ? file : new TextDecoder().decode(file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(file));
  });
  const result = await act(engine, options);
  await context.close();
  return result;
}

const volume = (text) => Number((/MusicVolume\s*=\s*(\d+)/.exec(text || '') || [])[1]);
for (const waitMs of [20000, 2000]) {
  const profile = mkdtempSync(join(tmpdir(), 'settings-profile-'));
  const wanted = 13 + waitMs / 1000;
  const before = await visit(profile, async (engine, options) => {
    const first = await options();
    await engine.evaluate((v) => window.commanders.frontendSend(6, `MusicVolume=${v}\n`), wanted);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const after = await options();
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return { first, after };
  });
  expect(volume(before.after) === wanted, `closed ${waitMs / 1000} s after: the change is in /user/Options.ini at once (MusicVolume ${volume(before.first)} → ${volume(before.after)})`);
  const again = await visit(profile, async (engine, options) => options());
  expect(volume(again) === wanted, `closed ${waitMs / 1000} s after: the next visit has MusicVolume ${volume(again)} (wanted ${wanted})`);
}
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
