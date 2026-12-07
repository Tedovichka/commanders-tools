// A page loaded again with the game kept: it must show the start of the kept game and never the folder gate on the
// way to the lobby; then the removal in the settings (GAME FILES) loads the page again, which asks for the folder.
//   node coord-keep-smooth.mjs <lobby url> <profile dir with the game kept> <out dir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base, profile, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
  args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'] });
const page = context.pages()[0] ?? await context.newPage();
await page.goto(`${base}/app/`, { waitUntil: 'commit' });
const seen = new Set();
let folderShown = 0;
for (let i = 0; i < 1200; i++) {
  const state = await page.evaluate(() => ({
    folder: [...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'CHOOSE THE FOLDER' && b.offsetParent !== null),
    status: document.querySelector('.starting .status')?.textContent ?? '',
    play: [...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'PLAY'),
  })).catch(() => null);
  if (state) {
    if (state.folder)
      folderShown++;
    if (state.status)
      seen.add(state.status);
    if (state.play)
      break;
  }
  await page.waitForTimeout(50);
}
console.log('  start screens seen: ' + [...seen].join(' | '));
expect(folderShown === 0, `the folder gate never shows on the way (${folderShown} looks of 50 ms showed it)`);
expect(seen.has('Starting the game kept in this browser…'), 'the start of the kept game shows');
// A visit after a match of the kept game (coord-keep-match.mjs) may open on its Results or the banner of the match:
// the player goes back to the lobby first, as he would. What the page shows is kept when SETTINGS does not come.
const settings = page.getByRole('button', { name: 'SETTINGS', exact: true });
for (let i = 0; i < 100 && (await settings.count()) === 0; i++) {
  for (const name of ['MAIN MENU', 'ABANDON']) {
    const button = page.getByRole('button', { name, exact: true });
    if (await button.count()) {
      console.log(`  ${name} first: the visit opened on ${(await page.locator('.results .h1, .h1').first().innerText({ timeout: 1000 }).catch(() => '?')).replace(/\s+/g, ' ')}`);
      await button.first().click().catch(() => {});
    }
  }
  await page.waitForTimeout(200);
}
if ((await settings.count()) === 0) {
  await page.screenshot({ path: `${out}/no-settings.png` });
  console.log('FAIL no SETTINGS in the lobby: ' + (await page.locator('body').innerText().catch(() => '')).slice(0, 300).replace(/\s+/g, ' '));
  await context.close();
  process.exit(1);
}
await settings.first().click();
await page.getByRole('button', { name: 'GAME FILES', exact: true }).click();
await page.getByRole('button', { name: 'REMOVE THE GAME FROM THIS BROWSER', exact: true }).click();
await page.screenshot({ path: `${out}/confirm.png` });
await page.getByRole('button', { name: 'REMOVE IT', exact: true }).click();
await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
// Right after the reload the page still looks for a copy (the button is off for that moment); then it asks.
const folder = page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true });
let enabled = false;
for (let i = 0; i < 300 && !enabled; i++) {
  enabled = await folder.isEnabled().catch(() => false);
  if (!enabled)
    await page.waitForTimeout(100);
}
expect(enabled, 'after the removal the page asks for the folder again');
await page.reload({ waitUntil: 'commit' });
let startingAgain = false;
for (let i = 0; i < 100; i++) {
  if (await page.evaluate(() => !!document.querySelector('.starting .status')).catch(() => false))
    startingAgain = true;
  if (await folder.isEnabled().catch(() => false))
    break;
  await page.waitForTimeout(100);
}
expect(!startingAgain && await folder.isEnabled(), 'another reload asks for the folder at once, nothing kept is left');
await page.screenshot({ path: `${out}/after-remove.png` });
await context.close();
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
