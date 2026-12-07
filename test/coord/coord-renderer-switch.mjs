// Another renderer, as a player changes it in the settings: out of a match the settings page stays while the engine
// loads again with it; in a match the engine loads again and the player is back in the match with it.
//   ZH_DIR=<game folder> node coord-renderer-switch.mjs <lobby url> <out dir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const browser = await chromium.launch({ channel: 'chromium', headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.addInitScript(() => { delete window.showDirectoryPicker; });
const engine = () => page.frames().find((f) => f.url().includes('/engine/'));
const now = () => page.evaluate(() => performance.now());
const renderer = async () => (await engine()?.evaluate(() => `${window.commanders?.state} ${window.commanders?.renderer || ''}`).catch(() => 'none')) ?? 'none';
// A closed stand (staging.commanders-online.net) lets in only with its key: STAGING_KEY sets its cookie first.
if (process.env.STAGING_KEY)
  await page.goto(`${base}/__staging?key=${encodeURIComponent(process.env.STAGING_KEY)}`);
await page.goto(`${base}/app/`);
await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor();
await page.setInputFiles('input[type=file]', ZH);
await page.getByText('Create one', { exact: true }).waitFor({ timeout: 90000 });
await page.getByText('Create one', { exact: true }).click();
await page.locator('input.input').first().fill('rend' + Math.floor(Math.random() * 1e6));
const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
await page.locator('input[type=password]').nth(0).fill(password);
await page.locator('input[type=password]').nth(1).fill(password);
await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
console.log('  engine: ' + await renderer());
// WebGPU is the default where the browser draws with it, as this one with its flags does.
expect((await renderer()) === 'ready webgpu', `a first visit draws with WebGPU: ${await renderer()}`);

// 1. Out of a match: the settings page stays while the engine loads again.
await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
await page.getByRole('button', { name: 'PICTURE', exact: true }).click();
// The renderer is a choice of two radio buttons (in place of a select of the lobby before), each with its value.
const select = page.getByRole('radiogroup', { name: 'Renderer' });
const before = await select.locator('[role="radio"][aria-checked="true"]').getAttribute('data-value');
const target = before === '1' ? '0' : '1';
let left = 0;
let start = await now();
await select.locator(`[role="radio"][data-value="${target}"]`).click();
for (let i = 0; i < 600; i++) {
  if ((await page.getByRole('radiogroup', { name: 'Renderer' }).count()) === 0)
    left++;
  const r = await renderer();
  if (i > 10 && r === `ready ${target === '1' ? 'webgpu' : 'webgl'}`)
    break;
  await page.waitForTimeout(100);
}
console.log(`  engine after ${Math.round((await now()) - start)} ms: ${await renderer()}`);
expect(left === 0, `the settings page stays while the engine loads again (gone in ${left} looks of 100 ms)`);
expect((await renderer()) === `ready ${target === '1' ? 'webgpu' : 'webgl'}`, `the engine runs with the new renderer: ${await renderer()}`);
await page.screenshot({ path: `${out}/settings-after.png` });

// 2. In a match: the engine loads again and the player is back in the match.
try {
  await page.getByRole('button', { name: 'PLAY', exact: true }).click();
  await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
  await page.locator('form.side-card').locator('input.input').first().fill('renderer in a match');
  await page.locator('form.side-card').locator('button.primary').click();
  await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 90000 });
  await page.getByRole('button', { name: '+ Bot' }).first().click();
  await page.waitForTimeout(1500);
  // The stand is shared: while its game servers are all busy, the start is asked for again.
  const shown = () => page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true).catch(() => false);
  let inMatch = false;
  for (let attempt = 0; attempt < 40 && !inMatch; attempt++) {
    const startButton = page.getByRole('button', { name: 'START THE MATCH', exact: true });
    if (await startButton.isVisible().catch(() => false) && await startButton.isEnabled().catch(() => false))
      await startButton.click().catch(() => {});
    for (let i = 0; i < 150 && !inMatch; i++) {
      inMatch = await shown();
      if (!inMatch)
        await page.waitForTimeout(100);
    }
    if (!inMatch && attempt % 5 === 4)
      console.log(`  no match yet after ${attempt + 1} starts`);
  }
  if (!inMatch) {
    await page.screenshot({ path: `${out}/no-match.png` });
    console.log('FAIL the match did not start');
    process.exit(1);
  }
  const matchId = await engine().evaluate(() => window.commanders.match.matchId);
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${out}/match-before.png` });
  await page.keyboard.press('Escape');
  // The menu over the match: its buttons, not those of the lobby under it.
  const overlay = page.locator('.match-overlay');
  await overlay.getByRole('button', { name: 'SETTINGS', exact: true }).click();
  await overlay.getByRole('button', { name: 'PICTURE', exact: true }).click();
  await page.screenshot({ path: `${out}/match-settings.png` });
  const back = target === '1' ? '0' : '1';
  start = await now();
  await overlay.getByRole('radiogroup', { name: 'Renderer' }).locator(`[role="radio"][data-value="${back}"]`).click();
  let shownAgain = false;
  for (let i = 0; i < 900 && !shownAgain; i++) {
    const r = await renderer();
    shownAgain = r.startsWith('match') && r.endsWith(back === '1' ? 'webgpu' : 'webgl')
      && await engine().evaluate((id) => window.commanders.match?.shown === true && window.commanders.match?.matchId === id, matchId).catch(() => false);
    await page.waitForTimeout(100);
  }
  console.log(`  back in the match after ${Math.round((await now()) - start)} ms: ${await renderer()}`);
  expect(shownAgain, 'the player is back in the same match with the new renderer');
  for (const seconds of [0, 3, 10, 20]) {
    await page.waitForTimeout(seconds === 0 ? 0 : 1000 * (seconds - ([0, 3, 10, 20][[0, 3, 10, 20].indexOf(seconds) - 1])));
    await page.screenshot({ path: `${out}/match-after-${seconds}s.png` });
  }
} catch (e) {
  await page.screenshot({ path: `${out}/fail.png` }).catch(() => {});
  console.log('FAIL in the match part: ' + String(e.message).split('\n')[0]);
  failures.push('the match part');
}
await engine().evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
await page.waitForTimeout(2000);
await browser.close();
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
