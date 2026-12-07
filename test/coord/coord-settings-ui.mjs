// The settings page of the lobby across visits, as a player uses it: the music volume (a setting of the game, in its
// Options.ini) and the camera height (one the lobby keeps), changed on the page; the browser closes 5 s later; a new
// visit of the same profile opens the page and reads both.
//   ZH_DIR=<game folder> node coord-settings-ui.mjs <lobby url> <out dir>
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base, out] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'settings-ui-'));
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };

async function visit(n, act) {
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
    args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'] });
  const page = context.pages()[0] ?? await context.newPage();
  await page.addInitScript(() => { delete window.showDirectoryPicker; });
  await page.goto(`${base}/app/`);
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
  await page.setInputFiles('input[type=file]', ZH);
  if (n === 1) {
    await page.getByText('Create one', { exact: true }).waitFor({ timeout: 90000 });
    await page.getByText('Create one', { exact: true }).click();
    await page.locator('input.input').first().fill('setui' + Math.floor(Math.random() * 1e6));
    const secrets = page.locator('input[type=password]');
    const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
    await secrets.nth(0).fill(password);
    await secrets.nth(1).fill(password);
    await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
  }
  await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 90000 });
  await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready', null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
  const result = await act(page);
  await page.screenshot({ path: `${out}/visit${n}.png` });
  await context.close();
  return result;
}

const music = (page) => page.getByRole('slider', { name: 'Music' });
const camera = (page) => page.getByRole('radiogroup', { name: 'How high the camera goes' });
// A choice of the settings is a group of radio buttons (in place of a select of the lobby before), each with its value.
const valueOf = (group) => group.locator('[role="radio"][aria-checked="true"]').getAttribute('data-value');
const valuesOf = (group) => group.locator('[role="radio"]').evaluateAll((o) => o.map((x) => x.dataset.value));
const choose = (group, value) => group.locator(`[role="radio"][data-value="${value}"]`).click();
const first = await visit(1, async (page) => {
  await page.getByRole('button', { name: 'SOUND', exact: true }).click();
  const before = await music(page).inputValue();
  await music(page).focus();
  for (let i = 0; i < 17; i++)
    await page.keyboard.press('ArrowLeft');
  const set = await music(page).inputValue();
  await page.getByRole('button', { name: 'WINDOW AND CAMERA', exact: true }).click();
  const options = await valuesOf(camera(page));
  const cameraBefore = await valueOf(camera(page));
  const cameraSet = options.find((v) => v !== cameraBefore);
  await choose(camera(page), cameraSet);
  await page.waitForTimeout(5000);
  return { before, set, cameraBefore, cameraSet };
});
console.log(`visit 1: music ${first.before} → ${first.set}, camera ${first.cameraBefore} → ${first.cameraSet}`);
const second = await visit(2, async (page) => {
  await page.getByRole('button', { name: 'SOUND', exact: true }).click();
  const m = await music(page).inputValue();
  await page.getByRole('button', { name: 'WINDOW AND CAMERA', exact: true }).click();
  return { music: m, camera: await valueOf(camera(page)) };
});
expect(second.music === first.set, `the music volume outlives the visit: ${second.music} (set ${first.set})`);
expect(second.camera === first.cameraSet, `the camera height outlives the visit: ${second.camera} (set ${first.cameraSet})`);
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
