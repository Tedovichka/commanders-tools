// The check of a game folder in the lobby of a kit, as a player gives it: what the page says, and whether the game
// comes up after it. For the test lobby on the build host:
//   node coord-folder-check.mjs <lobby url> <folder> <out png>
import { chromium } from 'playwright';

const [base, folder, out] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.addInitScript(() => { delete window.showDirectoryPicker; });
page.on('pageerror', (e) => console.log('[pageerror] ' + e.message));
await page.goto(`${base}/app/`);
await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor();
const started = Date.now();
await page.setInputFiles('input[type=file]', folder);
// The notes of the gate go when the game comes up: they are read while it loads.
let seen = '';
const watch = setInterval(() => {
  page.locator('body').innerText().then((text) => {
    const line = text.split('\n').find((l) => /used as they are/i.test(l));
    if (line)
      seen = line;
  }).catch(() => {});
}, 200);
const outcome = await Promise.race([
  page.getByText('Create one', { exact: true }).waitFor({ timeout: 90000 }).then(() => 'the game is up: the sign-in shows'),
  page.getByText('The folder cannot be used').waitFor({ timeout: 90000 }).then(() => 'the folder was refused'),
]);
clearInterval(watch);
console.log('note while loading: ' + (seen || 'none'));
console.log(`${outcome} after ${((Date.now() - started) / 1000).toFixed(1)} s`);
const notes = await page.locator('p.faint, .login li, .login .card span').allInnerTexts().catch(() => []);
console.log(notes.filter((n) => /used as they are|cannot be used|damaged|missing|Left out|differ/i.test(n)).join('\n'));
await page.screenshot({ path: out });
await browser.close();
