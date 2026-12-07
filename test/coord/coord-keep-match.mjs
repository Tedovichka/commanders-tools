// A match from the game kept in the browser, without its music: the profile of coord-keep-test.mjs, signed in and with
// the game kept, opens the lobby with no folder, plays a match against a bot, and tells what the engine said of the
// music it lacks and whether it fails.
//   node coord-keep-match.mjs <lobby url> <profile dir> <out dir>
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const [base, profile, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, viewport: { width: 1600, height: 900 },
  args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required'] });
const page = context.pages()[0] ?? await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`${base}/app/`);
await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 90000 });
expect((await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).count()) === 0, 'the lobby opens without asking for the folder');
await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready', null, { timeout: 90000 });
const engine = () => page.frames().find((f) => f.url().includes('/engine/'));
const stored = await engine().evaluate(async () => window.commanders.hasStoredData ? window.commanders.hasStoredData() : null);
expect(!!stored && (stored.leftOut || []).length > 0, `the copy leaves out ${(stored?.leftOut || []).join(', ')}, ${Math.round((stored?.bytes || 0) / 1e6)} MB kept`);
await page.getByRole('button', { name: 'PLAY', exact: true }).click();
await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
const form = page.locator('form.side-card');
await form.locator('input.input').first().fill('from the copy');
await form.locator('button.primary').click();
await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 30000 });
await page.getByRole('button', { name: '+ Bot' }).first().click();
await page.waitForTimeout(1500);
await page.getByRole('button', { name: 'START THE MATCH', exact: true }).click();
await page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 90000 });
// KEEP_MATCH_MS: how long the match plays before its log is read (10 s in the suite; 30 s before).
await page.waitForTimeout(Number(process.env.KEEP_MATCH_MS) || 10000);
const log = await engine().evaluate(() => Array.from(document.getElementById('log').children, (c) => c.textContent));
writeFileSync(`${out}/engine-log.txt`, log.join('\n'));
await page.screenshot({ path: `${out}/match.png` });
expect(log.some((l) => /map loaded with [1-9]/.test(l)), 'the match loads its map');
expect(log.some((l) => /The kept game is without/.test(l)), 'the engine says it plays without the music');
const missing = log.filter((l) => /is not there/.test(l));
expect(missing.length <= 5, `the missing music is said ${missing.length} times`);
expect(!log.some((l) => /crash|The engine stopped|Error in the worker/i.test(l)) && errors.length === 0, `no crash and no page error ${errors.join(' | ')}`);
await engine().evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
await page.waitForTimeout(2000);
await context.close();
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
