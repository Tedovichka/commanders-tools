// WebGPU by default, WebGL 2 where it does not start (lobby web/src/clientSettings.ts, the engine page's main.js and engine-worker.js). In headless Chromium, as a
// player comes:
// - none: a browser that does not draw with WebGPU (Chromium on Linux without its flags). The game comes up on WebGL 2
//   in its first start, the lobby keeps that WebGPU did not start, the settings show WebGL 2, the next visit asks for
//   WebGL 2 at once, and a match plays;
// - webgpu: a browser that draws with WebGPU. A first visit draws with it; a player from before, whose kept settings
//   say WebGL 2 as the default of then, gets WebGPU; WebGL 2 picked on the settings page is the next visit's too, and
//   WebGPU picked again comes back;
// - stopped: an engine that stops while it starts on WebGPU (its worker's message of a crash, given by the test) starts
//   again on WebGL 2 by itself, the lobby keeps it for good, and WebGPU picked on the settings page is tried again and
//   comes back to WebGL 2;
// - unended: a start on WebGPU that never ended before this one in the tab (its mark in the tab's storage, left by the
//   test as a crashed tab leaves it): the game comes up on WebGL 2 and the lobby keeps it.
//   ZH_DIR=<game folder> [PARTS="none webgpu"] node coord-renderer-default.mjs <lobby url> <out dir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base, out] = process.argv.slice(2);
const ZH = process.env.ZH_DIR || `${process.env.HOME}/commanders-host/zh`;
const PARTS = (process.env.PARTS || 'none webgpu stopped unended').split(/\s+/).filter(Boolean);
mkdirSync(out, { recursive: true });
const started = Date.now();
const say = (text) => console.log(`[+${((Date.now() - started) / 1000).toFixed(1)}s] ${text}`);
const failures = [];
const expect = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures.push(what); };

// WebGL on ANGLE over the driver's OpenGL, the default of Chromium on Linux, which gives no adapter of WebGPU; with
// the flags of WebGPU, on Vulkan.
const NO_WEBGPU = ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required', '--mute-audio'];
const WEBGPU = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface',
  '--autoplay-policy=no-user-gesture-required', '--mute-audio'];

const engine = (page) => page.frames().find((f) => f.url().includes('/engine/'));
/** What the lobby asked the engine page for, what the page says it draws with, and what the lobby keeps. */
async function look(page) {
  const frame = engine(page);
  const asked = frame ? new URL(frame.url()).searchParams.get('gpu') : null;
  const says = await frame?.evaluate(() => ({ state: window.commanders?.state, renderer: window.commanders?.renderer,
    failure: window.commanders?.webGpuFailure, stopped: window.commanders?.webGpuStopped })).catch(() => null);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('commanders.settings') ?? '{}'));
  return { asked, ...(says ?? {}), chosen: kept.rendererChosen, failed: kept.webGpuFailed };
}
const text = (facts) => JSON.stringify(facts);
/** What the log of the engine page says of what draws: the lines of WebGPU, WebGL and the device. */
async function drawLines(page) {
  const lines = await engine(page)?.evaluate(() => Array.from(document.getElementById('log')?.children || [], (c) => c.textContent)).catch(() => []);
  return (lines ?? []).filter((line) => /^(! )?(WebGPU|WebGL|WebD3D8)[: ]/.test(line)).slice(0, 8).map((line) => line.slice(0, 200));
}

/** The gate: the folder of the game given, then the lobby (a new account the first time, the kept sign-in after). */
async function enter(page, name) {
  await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
  await page.setInputFiles('input[type=file]', ZH);
  if (name) {
    await page.getByText('Create one', { exact: true }).waitFor({ timeout: 120000 });
    await page.getByText('Create one', { exact: true }).click();
    await page.locator('input.input').first().fill(name + Math.floor(Math.random() * 1e6));
    const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
    await page.locator('input[type=password]').nth(0).fill(password);
    await page.locator('input[type=password]').nth(1).fill(password);
    await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
  }
  await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 120000 });
  await ready(page);
}

/** The engine page up; with a renderer, up and drawing with it. */
async function ready(page, renderer) {
  for (let i = 0; i < 1200; i++) {
    const says = await look(page).catch(() => ({}));
    if (says.state === 'ready' && (!renderer || says.renderer === renderer))
      return true;
    await page.waitForTimeout(100);
  }
  return false;
}

/** A new visit of the same browser: the page of the lobby loaded again. */
async function again(page) {
  await page.reload();
  await enter(page, '');
}

/** The settings page, PICTURE: the renderer its control shows ('0' WebGL 2, '1' WebGPU) and how many it offers. */
async function settings(page) {
  await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click();
  await page.getByRole('button', { name: 'PICTURE', exact: true }).first().click();
  const group = page.getByRole('radiogroup', { name: 'Renderer' }).first();
  await group.waitFor({ timeout: 30000 });
  return { group, shown: await group.locator('[role="radio"][aria-checked="true"]').getAttribute('data-value'), offered: await group.locator('[role="radio"]').count() };
}
const shown = async (page) => {
  const { shown: value } = await settings(page);
  await page.getByRole('button', { name: 'PLAY', exact: true }).first().click();
  return value;
};

/** The renderer picked on the settings page: the engine loads again; true once it is up with the one wanted. */
async function pick(page, value, wanted) {
  const { group } = await settings(page);
  await group.locator(`[role="radio"][data-value="${value}"]`).click();
  await page.waitForTimeout(1500);
  const up = await ready(page, wanted);
  await page.getByRole('button', { name: 'PLAY', exact: true }).first().click().catch(() => {});
  return up;
}

/** A match with a bot until it shows, then SURRENDER through the engine page. */
async function match(page) {
  await page.getByRole('button', { name: 'PLAY', exact: true }).first().click();
  await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
  await page.locator('form.side-card').locator('input.input').first().fill('the default renderer');
  await page.locator('form.side-card').locator('button.primary').click();
  await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 90000 });
  await page.getByRole('button', { name: '+ Bot' }).first().click();
  await page.waitForTimeout(1500);
  const isShown = () => engine(page)?.evaluate(() => window.commanders?.match?.shown === true).catch(() => false);
  let inMatch = false;
  // The stand is shared: while its game servers are all busy, the start is asked for again.
  for (let attempt = 0; attempt < 40 && !inMatch; attempt++) {
    const start = page.getByRole('button', { name: 'START THE MATCH', exact: true });
    if (await start.isVisible().catch(() => false) && await start.isEnabled().catch(() => false))
      await start.click().catch(() => {});
    for (let i = 0; i < 150 && !inMatch; i++) {
      inMatch = await isShown();
      if (!inMatch)
        await page.waitForTimeout(100);
    }
  }
  if (inMatch) {
    await page.waitForTimeout(3000);
    await engine(page).evaluate(() => window.commanders.leaveMatch({ surrender: true })).catch(() => {});
    await page.waitForTimeout(2000);
  }
  return inMatch;
}

/** A browser, a page of the lobby in it, and the part's work; the page's picture if it breaks. */
async function part(name, args, work) {
  if (!PARTS.includes(name))
    return;
  say(`--- ${name}`);
  const browser = await chromium.launch({ channel: 'chromium', headless: true, args });
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    await context.addInitScript(() => { delete window.showDirectoryPicker; });
    const page = await context.newPage();
    page.on('pageerror', (e) => say('page error: ' + e.message));
    // A closed stand (staging.commanders-online.net) lets in only with its key: STAGING_KEY sets its cookie first.
    if (process.env.STAGING_KEY)
      await page.goto(`${base}/__staging?key=${encodeURIComponent(process.env.STAGING_KEY)}`);
    try {
      await work(context, page);
    } catch (e) {
      await page.screenshot({ path: `${out}/${name}-fail.png` }).catch(() => {});
      expect(false, `${name}: ${String(e.message).split('\n')[0]}; ${text(await look(page).catch(() => ({})))}`);
    }
  } finally {
    await browser.close();
  }
}

await part('none', NO_WEBGPU, async (context, page) => {
  await page.goto(`${base}/app/`);
  await enter(page, 'nogpu');
  const has = await page.evaluate(() => 'gpu' in navigator);
  const agent = await page.evaluate(() => navigator.userAgent);
  const first = await look(page);
  say(`navigator.gpu ${has ? 'is there' : 'is not there'}; ${text(first)}`);
  for (const line of await drawLines(page))
    say('  log: ' + line);
  expect(first.state === 'ready' && first.renderer === 'webgl', `without WebGPU that draws the game comes up on WebGL 2 in its first start: ${text(first)}`);
  if (has) {
    expect(first.asked === 'webgpu', `the lobby asked for WebGPU, the default: ${first.asked}`);
    expect(typeof first.failure === 'string' && first.failure !== '' && first.stopped === false, `the engine page says why WebGPU does not draw: "${first.failure}"`);
    expect(first.failed === agent, `the lobby keeps that WebGPU did not start in this browser: ${first.failed}`);
  } else {
    expect(first.asked === 'webgl' && first.failed === undefined, `a browser without navigator.gpu is asked for WebGL 2: ${text(first)}`);
  }
  expect(await shown(page) === '0', 'the settings show WebGL 2');
  const after = await look(page);
  expect(after.asked === first.asked && after.state === 'ready', `the engine did not load again for it: ${text(after)}`);
  expect(after.chosen === undefined, `WebGL 2 there is no choice of the player: ${after.chosen}`);
  await again(page);
  const next = await look(page);
  expect(next.asked === 'webgl' && next.renderer === 'webgl' && next.failure === '', `the next visit asks for WebGL 2 at once: ${text(next)}`);
  expect(await match(page), 'a match plays on it');
});

await part('webgpu', WEBGPU, async (context, page) => {
  await page.goto(`${base}/app/`);
  await enter(page, 'gpu');
  const first = await look(page);
  say(text(first));
  for (const line of await drawLines(page))
    say('  log: ' + line);
  expect(first.asked === 'webgpu' && first.renderer === 'webgpu' && first.failure === '', `a first visit draws with WebGPU: ${text(first)}`);
  expect(first.chosen === undefined && first.failed === undefined, `nothing is kept of it: ${text(first)}`);
  expect(await shown(page) === '1', 'the settings show WebGPU');
  // A player from before: the settings of then, kept with WebGL 2 as the default of then.
  await page.evaluate(() => localStorage.setItem('commanders.settings', JSON.stringify({ cameraHeight: 150, smoothMotion: true, matchFps: 0,
    renderer: 'webgl', controlBar: 'pro', controlBarChosen: false, controlBarSize: 0, hotkeyScheme: 0 })));
  await again(page);
  const before = await look(page);
  expect(before.asked === 'webgpu' && before.renderer === 'webgpu', `a player from before, with WebGL 2 kept as the default of then, gets WebGPU: ${text(before)}`);
  // The player's own choice.
  expect(await pick(page, '0', 'webgl'), `WebGL 2 picked on the settings page: the engine loads again with it: ${text(await look(page))}`);
  expect((await look(page)).chosen === 'webgl', `it is kept as the player's choice: ${text(await look(page))}`);
  await again(page);
  const kept = await look(page);
  expect(kept.asked === 'webgl' && kept.renderer === 'webgl', `the next visit keeps the choice: ${text(kept)}`);
  expect(await shown(page) === '0', 'the settings show WebGL 2');
  expect(await pick(page, '1', 'webgpu'), `WebGPU picked again: the engine loads again with it: ${text(await look(page))}`);
  expect((await look(page)).chosen === 'webgpu', `it is kept as the player's choice: ${text(await look(page))}`);
  expect(await match(page), 'a match plays on WebGPU');
});

await part('stopped', WEBGPU, async (context, page) => {
  // The first worker of each engine page that says it starts on WebGPU is made to say, half a second later, that its
  // device was lost: as the page hears a crash of the engine while it starts.
  await context.addInitScript(() => {
    if (!location.pathname.includes('/engine/'))
      return;
    const Base = window.Worker;
    let done = false;
    window.Worker = class extends Base {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (done || !e.data || e.data.type !== 'renderer' || e.data.renderer !== 'webgpu')
            return;
          done = true;
          setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { type: 'crashed', message: 'the graphics device was lost: the test took it' } })), 500);
        });
      }
    };
  });
  await page.goto(`${base}/app/`);
  await enter(page, 'stop');
  const first = await look(page);
  say(text(first));
  for (const line of await drawLines(page))
    say('  log: ' + line);
  expect(first.asked === 'webgpu' && first.state === 'ready' && first.renderer === 'webgl',
    `an engine that stops while it starts on WebGPU starts again on WebGL 2 by itself, in the page that was asked for WebGPU: ${text(first)}`);
  expect(/the start on WebGPU stopped \(the graphics device was lost: the test took it\)/.test(first.failure ?? '') && first.stopped === true,
    `the engine page says that the start stopped: "${first.failure}"`);
  expect(first.failed === 'never', `the lobby keeps it, not to be tried again by itself: ${first.failed}`);
  expect(await shown(page) === '0', 'the settings show WebGL 2');
  await again(page);
  const next = await look(page);
  expect(next.asked === 'webgl' && next.renderer === 'webgl', `the next visit asks for WebGL 2 at once: ${text(next)}`);
  // WebGPU picked on the settings page is tried again: it stops again here, and the settings come back to WebGL 2.
  const { group } = await settings(page);
  await group.locator('[role="radio"][data-value="1"]').click();
  await page.waitForTimeout(1500);
  let back = false;
  for (let i = 0; i < 1200 && !back; i++) {
    const says = await look(page).catch(() => ({}));
    back = says.asked === 'webgpu' && says.state === 'ready' && says.renderer === 'webgl' && says.failed === 'never';
    if (!back)
      await page.waitForTimeout(100);
  }
  const tried = await look(page);
  expect(back && tried.chosen === 'webgpu', `WebGPU picked on the settings page is tried again, stops again, and WebGL 2 draws: ${text(tried)}`);
  const control = page.getByRole('radiogroup', { name: 'Renderer' }).first();
  let value = null;
  for (let i = 0; i < 50 && value !== '0'; i++) {
    value = await control.locator('[role="radio"][aria-checked="true"]').getAttribute('data-value').catch(() => null);
    if (value !== '0')
      await page.waitForTimeout(100);
  }
  expect(value === '0', `the settings page, still open, shows WebGL 2 again: ${value}`);
});

await part('unended', WEBGPU, async (context, page) => {
  // The mark that a start on WebGPU leaves in the tab while it goes on, as a tab that crashed in it leaves it.
  await context.addInitScript(() => {
    if (location.pathname.includes('/engine/'))
      sessionStorage.setItem('commanders.webgpuStart', '1');
  });
  await page.goto(`${base}/app/`);
  await enter(page, 'unended');
  const first = await look(page);
  say(text(first));
  for (const line of await drawLines(page))
    say('  log: ' + line);
  expect(first.asked === 'webgpu' && first.state === 'ready' && first.renderer === 'webgl',
    `after a start on WebGPU that never ended in the tab the game comes up on WebGL 2: ${text(first)}`);
  expect(first.failure === 'the start on WebGPU before this one never ended' && first.stopped === true, `the engine page says so: "${first.failure}"`);
  expect(first.failed === 'never', `the lobby keeps it: ${first.failed}`);
});

say(`${PARTS.join(', ')}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
