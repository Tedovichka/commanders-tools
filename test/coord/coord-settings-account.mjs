// The settings of a player in his account: changed on the settings page of one browser, read in another browser (a new
// profile, as after its site data were cleared) by the same player after his sign-in. The music volume is a setting of
// the game, the camera height one the lobby keeps, the detail level one of the picture, which the browsers share and the
// native client keeps apart (lobby web/src/accountSettings.ts, whose unit test covers the native side).
//   ZH_DIR=<game folder> node coord-settings-account.mjs <lobby url> <out dir>
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [base, out] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
mkdirSync(out, { recursive: true });
const login = 'acct' + Math.floor(Math.random() * 1e6);
const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const music = (page) => page.getByRole('slider', { name: 'Music' });
const camera = (page) => page.getByRole('radiogroup', { name: 'How high the camera goes' });
const detail = (page) => page.getByRole('radiogroup', { name: 'Detail' });
// A choice of the settings is a group of radio buttons (in place of a select of the lobby before), each with its value.
const valueOf = (group) => group.locator('[role="radio"][aria-checked="true"]').getAttribute('data-value');
const valuesOf = (group) => group.locator('[role="radio"]').evaluateAll((o) => o.map((x) => x.dataset.value));
const choose = (group, value) => group.locator(`[role="radio"][data-value="${value}"]`).click();

async function visit(n, act) {
  const profile = mkdtempSync(join(tmpdir(), 'account-settings-'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
    args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'] });
  const page = context.pages()[0] ?? await context.newPage();
  await page.addInitScript(() => { delete window.showDirectoryPicker; });
  await page.goto(`${base}/app/`);
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
  await page.setInputFiles('input[type=file]', ZH);
  await page.getByText('Create one', { exact: true }).waitFor({ timeout: 90000 });
  if (n === 1) {
    await page.getByText('Create one', { exact: true }).click();
    await page.locator('input.input').first().fill(login);
    const secrets = page.locator('input[type=password]');
    await secrets.nth(0).fill(password);
    await secrets.nth(1).fill(password);
    await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
  } else {
    await page.locator('input.input').first().fill(login);
    await page.locator('input[type=password]').first().fill(password);
    await page.getByRole('button', { name: 'SIGN IN', exact: true }).click();
  }
  await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 90000 });
  await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready', null, { timeout: 90000 });
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
  const result = await act(page);
  await page.screenshot({ path: `${out}/visit${n}.png` });
  await context.close();
  return result;
}

const first = await visit(1, async (page) => {
  // A new player starts from the defaults of the browser: the camera at 300% and the Medium detail (the native client's
  // is Very High).
  await page.getByRole('button', { name: 'PICTURE', exact: true }).click();
  const startDetail = await valueOf(detail(page));
  await page.getByRole('button', { name: 'WINDOW AND CAMERA', exact: true }).click();
  const startCamera = await valueOf(camera(page));
  expect(startCamera === '300', `a new player's camera starts at 300%: ${startCamera}`);
  expect(startDetail === '1', `a new player's detail starts at Medium (1) in the browser: ${startDetail}`);
  await page.getByRole('button', { name: 'SOUND', exact: true }).click();
  const before = await music(page).inputValue();
  await music(page).focus();
  for (let i = 0; i < 21; i++)
    await page.keyboard.press('ArrowLeft');
  const set = await music(page).inputValue();
  await page.getByRole('button', { name: 'WINDOW AND CAMERA', exact: true }).click();
  const options = await valuesOf(camera(page));
  const cameraBefore = await valueOf(camera(page));
  const cameraSet = options.find((v) => v !== cameraBefore);
  await choose(camera(page), cameraSet);
  await page.getByRole('button', { name: 'PICTURE', exact: true }).click();
  const detailSet = '0';
  await choose(detail(page), detailSet);
  // The page saves into the account a second after the last change.
  await page.waitForTimeout(4000);
  return { before, set, cameraBefore, cameraSet, detailSet };
});
console.log(`browser 1: music ${first.before} → ${first.set}, camera ${first.cameraBefore} → ${first.cameraSet}, detail → ${first.detailSet}`);
const second = await visit(2, async (page) => {
  await page.getByRole('button', { name: 'SOUND', exact: true }).click();
  const m = await music(page).inputValue();
  await page.getByRole('button', { name: 'WINDOW AND CAMERA', exact: true }).click();
  const c = await valueOf(camera(page));
  await page.getByRole('button', { name: 'PICTURE', exact: true }).click();
  return { music: m, camera: c, detail: await valueOf(detail(page)) };
});
expect(second.music === first.set, `another browser of the same player has the music volume of his account: ${second.music} (set ${first.set})`);
expect(second.camera === first.cameraSet, `and the camera height: ${second.camera} (set ${first.cameraSet})`);
expect(second.detail === first.detailSet, `and the detail level of the browser: ${second.detail} (set ${first.detailSet})`);
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
