// The game kept in the browser, through the lobby: the first visit chooses the folder and keeps the game,
// the next visit with the same browser profile starts without the folder.
//   node coord-keep-test.mjs <lobby url> <profile dir> <first|second> <out dir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base, profile, phase, out] = process.argv.slice(2);
const ZH = `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
  args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'],
});
const page = context.pages()[0] ?? await context.newPage();
await page.addInitScript(() => { delete window.showDirectoryPicker; });
page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
const started = Date.now();
const step = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)} s] ${text}`);
await page.goto(`${base}/app/`);

if (phase === 'first') {
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor();
  await page.setInputFiles('input[type=file]', ZH);
  step('folder given');
  await page.getByText('Create one', { exact: true }).waitFor({ timeout: 90000 });
  step('the game is up from the folder');
  await page.getByText('Create one', { exact: true }).click();
  const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
  await page.locator('input.input').first().fill('keep' + Math.floor(Math.random() * 1e6));
  await page.locator('input[type=password]').nth(0).fill(password);
  await page.locator('input[type=password]').nth(1).fill(password);
  await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
  await page.getByText('Keep the game in this browser?').waitFor({ timeout: 60000 });
  await page.screenshot({ path: `${out}/offer.png` });
  step('the offer shows');
  await page.getByRole('button', { name: 'KEEP IT', exact: true }).click();
  await page.waitForFunction(() => /The game is kept in this browser|could not be kept/.test(document.body.innerText), null, { timeout: 240000 });
  step('kept: ' + (await page.locator('.banner-note').first().innerText()).replace(/\s+/g, ' '));
  await page.screenshot({ path: `${out}/kept.png` });
} else {
  let sawStore = false;
  for (let i = 0; i < 600; i++) {
    const text = await page.locator('body').innerText().catch(() => '');
    if (/kept in this browser/i.test(text))
      sawStore = true;
    // The lobby: its sign-in, or PLAY of a player still signed in from the first visit (the profile keeps the session).
    const signedIn = await page.getByRole('button', { name: 'PLAY', exact: true }).count().catch(() => 0) > 0;
    if ((signedIn || /Create one|SIGN IN/.test(text)) && !/CHOOSE THE FOLDER/.test(text)) {
      step('the lobby opens without the folder' + (sawStore ? ', after "the game kept in this browser"' : ''));
      break;
    }
    if (/CHOOSE THE FOLDER/.test(text) && !/kept in this browser/i.test(text) && i > 20) {
      step('the gate asks for the folder: ' + text.slice(0, 300).replace(/\s+/g, ' '));
      break;
    }
    await page.waitForTimeout(100);
  }
  const engine = page.frames().find((f) => f.url().includes('/engine/'));
  step('engine state ' + await engine.evaluate(() => `${window.commanders.state} ${window.commanders.dataChecksum}`));
  await page.screenshot({ path: `${out}/second.png` });
}
await context.close();
