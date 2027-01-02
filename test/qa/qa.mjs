// QA of the matches in the browser, as a player plays them: Playwright drives the web lobby of a test stand and its
// engine frame, and every case records what the player sees, when, and whether he gets back to the lobby and to a
// new match. Runs on the build host in the box commanders-web.
//   node qa.mjs <case> <lobby url> <out dir>
// Cases against a bot: save-resume (Save game of the menu, Save and exit, RESUME of the first save on the SAVES page), save-exit (Save and exit, SAVED, RESUME), solo-away (the tab closes: the match ends as saved), bot-surrender (then a second match in
// the same tab), surrender-to-lobby (MAIN MENU before the
// lobby's ending came), bot-lose (its scenario is armed by
// run-qa.sh), chat-line. A victory is the one of the person left in two-surrender and two-close-tab: the scenario of
// the trace server is for slot 0 only, and no scenario makes a bot lose at once. Two people: room-checks, two-surrender, two-close-tab, two-reload, two-pause,
// host-leaves. network-stall and network-drop (the network of the page cut 25 s, or QA_CUT_SECONDS, in a match through net-proxy.mjs: it
// must come back by itself), server-dies (its server killed in the match), renderer-change (WebGPU by default, then WebGL 2,
// a match with each), benchmark (the BENCHMARK of the settings, then a match). guest-reloading (the guest's engine
// loads again as the host starts), spectator (WATCH, STOP WATCHING, the end). The outages of the lobby's side, each
// changing the stand: lobby-restart (restart-lobby.sh mid-match), lobby-restart-ended (just after a match ended, then
// a new one at once) and node-away (a node of run-qa.sh, killed by node-away.sh). rematch: H, matches started
// seconds after the last one's Results. The votes for a player who lost the connection (his network cut through
// net-proxy.mjs, so the server keeps his slot): wait-early (the panel at once, two early waits, his return), wait-kick,
// wait-timeout (nobody votes), wait-four (four people: a pause by 3 of 4, waits and a kick by majority).
// Test accounts of that lobby only are made, with random credentials.
// In the suite of tools/test (README.md) every case runs on an ephemeral stand with short timers (stand.json): what a
// case expects of a timer comes from the server.cfg of its match (serverCfg), the scripted waits are seconds, not
// minutes (IDLE), and screenshots are taken only once a case has a finding (QA_SHOTS=all: always).
import { chromium } from 'playwright';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [caseName, base, out] = process.argv.slice(2);
if (!caseName || !base || !out) {
	console.error('node qa.mjs <case> <lobby url> <out dir>');
	process.exit(2);
}
mkdirSync(out, { recursive: true });
const ZH = process.env.QA_ZH || `${process.env.HOME}/commanders-host/zh`;
// The wait of a case where it only needs the match to run a moment (ms); the old cases waited 8-15 s.
const IDLE = Number(process.env.QA_IDLE_MS) || 3000;
// The end of a game shows this long before its results when the room does not end quickly (EndShowSeconds of the lobby,
// RoomSettings.QuickEnd): the window of victory or defeat after 6 s, the engine leaving after 10.
const END_SHOW_S = 10;
const MAP = 'tournament-tundra';
const started = Date.now();
const record = { case: caseName, lobby: base, steps: [], findings: [] };
const stamp = () => ((Date.now() - started) / 1000).toFixed(1);
function step(text, extra) {
	const line = { at: Number(stamp()), text, ...(extra || {}) };
	record.steps.push(line);
	console.log(`[${stamp()} s] ${text}${extra ? ' ' + JSON.stringify(extra) : ''}`);
}
function finding(text) {
	record.findings.push({ at: Number(stamp()), text });
	console.log(`[${stamp()} s] FINDING: ${text}`);
}
function save() {
	writeFileSync(`${out}/record.json`, JSON.stringify(record, null, 1) + '\n');
}

// QA_GAME="Zero Hour Reforged": a mod with an engine of its own. Its engine draws with WebGPU, the browser keeps its
// files, and the menu of the match and the score screen are windows of the game, which the lobby has not: their places come
// from the engine (-lab, window.commandersLab), and the mouse of the page presses them.
const OWN_ENGINE = /Reforged/.test(process.env.QA_GAME ?? '');
// QA_GAME="Zero Hour Remastered": our engine with a renderer on Direct3D 11 of its own, which draws on WebGPU; the menu, the
// saves and the score are the lobby's.
const OWN_RENDERER = /Remastered/.test(process.env.QA_GAME ?? '');
// QA_GPU=webgl: the engines of those two in a browser without WebGPU, where they draw on WebGL 2.
const WITHOUT_WEBGPU = process.env.QA_GPU === 'webgl';

// WebGL on ANGLE over the driver's OpenGL; the case of the renderer needs WebGPU too, on Vulkan.
// QA_CHANNEL=chrome and QA_BROWSER_ARGS (one string): another browser and its flags, as for a GPU on Metal without Vulkan.
const browser = await chromium.launch({ channel: process.env.QA_CHANNEL || 'chromium', headless: true, args: process.env.QA_BROWSER_ARGS ? process.env.QA_BROWSER_ARGS.split(' ') : !WITHOUT_WEBGPU && (OWN_ENGINE || OWN_RENDERER) || caseName === 'renderer-change' || caseName === 'laser-beams-webgpu' || caseName === 'gla-build-webgpu'
	? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--autoplay-policy=no-user-gesture-required', '--mute-audio']
	: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });

/** Every player of the case, for what is kept when it breaks. */
const players = [];

/** A player: a page of the lobby with the game folder given and a new test account signed in. */
async function newPlayer(name, options = {}) {
	if (OWN_ENGINE || OWN_RENDERER)
		options = { folderAccess: true, ...(OWN_ENGINE ? { engineArgs: '-lab' } : {}), ...options };
	// QA_VIEWPORT=<width>x<height>: the page at the size of a player's monitor (an ultrawide
	// 3440x1440 for the benchmark, for example); 1280x720 by default.
	const [viewportWidth, viewportHeight] = (process.env.QA_VIEWPORT ?? '1280x720').split('x').map(Number);
	const context = await browser.newContext({ viewport: { width: viewportWidth || 1280, height: viewportHeight || 720 } });
	const page = await context.newPage();
	const player = { name, context, page, console: [] };
	players.push(player);
	// The probe of the room (a WebSocket to /play/probe) shut at once, as a firewall would, until let through.
	if (options.blockProbe) {
		player.probeBlocked = true;
		await page.routeWebSocket(/\/play\/probe/, (ws) => {
			if (player.probeBlocked)
				ws.close();
			else
				ws.connectToServer();
		});
	}
	// The lobby's hub through Playwright, its MatchEnded held back player.endingDelayMs (0 none): the ending as late as
	// on the live site, 1-3 s after the end of the match, where the stand's comes in a fraction of a second.
	if (options.delayEnding) {
		player.endingDelayMs = 0;
		await page.routeWebSocket(/\/hub\/lobby/, (ws) => {
			const server = ws.connectToServer();
			ws.onMessage((message) => server.send(message));
			server.onMessage((message) => {
				if (!player.endingDelayMs || typeof message !== 'string' || !message.includes('"MatchEnded"'))
					return ws.send(message);
				// SignalR's JSON: records ended by 0x1E, several in a frame at times. The ending goes later, the rest now.
				const records = message.split('\x1e').filter(Boolean);
				const ending = (r) => r.includes('"target":"MatchEnded"');
				const now = records.filter((r) => !ending(r));
				const later = records.filter(ending);
				if (now.length)
					ws.send(now.map((r) => r + '\x1e').join(''));
				if (later.length)
					setTimeout(() => ws.send(later.map((r) => r + '\x1e').join('')), player.endingDelayMs);
			});
		});
	}
	// The console also goes to its file as it comes: a case that hangs is looked into while it runs.
	page.on('console', (m) => {
		const line = `[${stamp()} s] ${m.type()} ${m.text()}`;
		player.console.push(line);
		appendFileSync(`${out}/${name}-console.log`, line + '\n');
	});
	page.on('pageerror', (e) => player.console.push(`[${stamp()} s] pageerror ${e.message}`));
	if (options.folderAccess) {
		// A browser that may keep mods: a folder in this browser's own storage (OPFS) for the one the player would
		// choose, as coord-watch-contra.mjs gives it; the game's own folder still comes from the stand's files below.
		await page.addInitScript(() => {
			window.showDirectoryPicker = async () => {
				const root = await navigator.storage.getDirectory();
				const folder = await root.getDirectoryHandle('stand-in-zero-hour', { create: true });
				await folder.getFileHandle('INIZH.big', { create: true });
				return folder;
			};
		});
	} else {
		await page.addInitScript(() => { delete window.showDirectoryPicker; });
	}
	// Arguments for the engine (its page takes them as ?args=), as a test gives them, like the trace of ClientTrace.h:
	// the lobby builds the address of the engine's frame, so its src gets them on the way.
	if (options.engineArgs) {
		await page.addInitScript((args) => {
			if (window !== window.top)
				return;
			const withArgs = (src) => {
				try {
					const url = new URL(String(src), location.href);
					if (!url.pathname.includes('/engine/'))
						return src;
					url.searchParams.set('args', args);
					return url.pathname + url.search;
				} catch {
					return src;
				}
			};
			const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
			Object.defineProperty(HTMLIFrameElement.prototype, 'src', { ...src, set(value) { src.set.call(this, withArgs(value)); } });
			const setAttribute = Element.prototype.setAttribute;
			Element.prototype.setAttribute = function (name, value) {
				return setAttribute.call(this, name, this instanceof HTMLIFrameElement && name === 'src' ? withArgs(value) : value);
			};
		}, options.engineArgs);
	}
	// The page's own record of what it shows, stamped by its clock (performance.timeOrigin + performance.now(), ms since
	// the epoch): each change of the waiting panel, the pause, the engine and Results, looked at every 100 ms, and each
	// button pressed. The times of the votes come from it, not from how long a Playwright call took.
	await page.addInitScript(() => {
		if (window !== window.top)
			return;
		const qa = window.__qa = { events: [] };
		const now = () => performance.timeOrigin + performance.now();
		document.addEventListener('click', (e) => {
			const button = e.target instanceof Element ? e.target.closest('button') : null;
			if (button)
				qa.events.push({ t: now(), click: button.innerText.replace(/\s+/g, ' ').trim() });
		}, true);
		const last = {};
		// Since a match, until Results or the results page that waits shows: what the page shows meanwhile is the lobby
		// between the end and the results (seen after SURRENDER).
		let afterMatch = false;
		// The events of the engine's page to the lobby's (its messages to the lobby by kind, the start and the end of
		// its matches), from each engine page as it comes.
		let heard = null;
		const listen = (game) => {
			heard = game;
			for (const name of ['frontend', 'matchstarted', 'matchshown', 'matchended', 'matchfailed', 'ready', 'quit', 'crashed']) {
				game.addEventListener(name, (event) => {
					const detail = event.detail;
					const note = { t: now(), api: name };
					if (name === 'frontend' && detail) {
						note.kind = detail.kind;
						note.first = detail.payload?.[0];
					} else if (detail && typeof detail === 'object' && 'reason' in detail) {
						note.reason = detail.reason;
					}
					qa.events.push(note);
				});
			}
		};
		setInterval(() => {
			const frame = document.querySelector('iframe.engine');
			let engine = null;
			try {
				const game = frame?.contentWindow?.commanders;
				engine = game ? `${game.state}/${game.match?.shown ?? null}` : null;
				if (game && game !== heard && typeof game.addEventListener === 'function')
					listen(game);
			} catch {
				engine = 'unreadable';
			}
			const rows = [...document.querySelectorAll('.waiting-row')].map((row) => ({
				text: row.innerText.replace(/\s+/g, ' ').trim(),
				buttons: [...row.querySelectorAll('button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim() + (b.disabled ? ' (disabled)' : '')),
			}));
			const inMatch = !!frame?.className.includes('engine-match');
			const results = !!document.querySelector('.results') && !inMatch;
			const resultsWait = !!document.querySelector('.results-wait') && !inMatch;
			if (inMatch)
				afterMatch = true;
			if (results)
				afterMatch = false;
			const state = {
				frame: inMatch ? 'match' : frame?.className.includes('engine-parked') ? 'parked' : frame?.className ?? '',
				engine,
				waiting: rows.length ? JSON.stringify(rows) : '',
				paused: [...document.querySelectorAll('.h1')].some((e) => e.textContent === 'The game is paused'),
				results,
				resultsWait,
				between: afterMatch && !inMatch && !results && !resultsWait,
			};
			for (const [key, value] of Object.entries(state)) {
				if (last[key] !== value) {
					last[key] = value;
					qa.events.push({ t: now(), [key]: value });
				}
			}
		}, 100);
	});
	await page.goto(`${options.base || base}/app/`);
	await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
	await page.setInputFiles('input[type=file]', ZH);
	// QA_START_WAIT=<seconds>: for an engine that starts slowly, as one with the checks of AddressSanitizer.
	await page.getByText('Create one', { exact: true }).waitFor({ timeout: (Number(process.env.QA_START_WAIT) || 90) * 1000 });
	await page.getByText('Create one', { exact: true }).click();
	// QA_LOGIN=stage: on the staging stand, whose lists leave out the players named so.
	const login = (process.env.QA_LOGIN || name) + Math.floor(Math.random() * 1e6);
	const password = 'pw' + Math.random().toString(36).slice(2) + 'Z9';
	await page.locator('input.input').first().fill(login);
	const secrets = page.locator('input[type=password]');
	await secrets.nth(0).fill(password);
	await secrets.nth(1).fill(password);
	await page.getByRole('button', { name: 'CREATE AND SIGN IN', exact: true }).click();
	await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 60000 });
	// A browser that can keep files may be asked to, once (NOT NOW, as coord-watch-contra.mjs answers it).
	if (options.folderAccess && await page.getByRole('button', { name: 'NOT NOW', exact: true }).count())
		await page.getByRole('button', { name: 'NOT NOW', exact: true }).first().click();
	player.login = login;
	step(`${name} signed in as ${login}`);
	return player;
}

const engineFrame = (p) => p.page.frames().find((f) => f.url().includes('/engine/'));

/** What the player sees and what the engine is in, at this moment. Nothing in it waits: a text is read only when its
 * element is there, since innerText() of a missing one waits out Playwright's 30 s, and the times of the ends with it. */
async function look(p) {
	const page = p.page;
	const has = async (text) => (await page.getByText(text, { exact: true }).count()) > 0;
	const text = async (selector) => (await page.locator(selector).count()) > 0
		? await page.locator(selector).first().innerText({ timeout: 1000 }).catch(() => '') : '';
	const frameClass = await page.evaluate(() => document.querySelector('iframe.engine')?.className || '');
	const engine = await engineFrame(p)?.evaluate(() => ({ state: window.commanders?.state, shown: window.commanders?.match?.shown ?? null })).catch(() => null);
	const results = await page.locator('.results').count() > 0;
	return {
		frame: frameClass.includes('engine-match') ? 'match' : frameClass.includes('engine-parked') ? 'parked' : frameClass,
		engine,
		results,
		resultsVisible: results && !frameClass.includes('engine-match'),
		resultText: (await text('.results')).split('\n').slice(0, 3).join(' | '),
		// The results page that waits for the server's ending once the engine has left the player's match (lobby 10 Nov).
		resultsWait: await page.locator('.results-wait').count() > 0,
		banner: await has('YOU ARE IN A MATCH'),
		loading: await has('THE MATCH IS STARTING'),
		menu: await has('SURRENDER'),
		games: await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).count() > 0,
		notice: await text('.notice'),
	};
}

/** Where the workers of the page stand, for an engine that hangs: a second of the CPU profiler in each, which sees a
 * thread that waits (Atomics.wait) too, where the debugger gets no answer; the threads of the engine are workers of its
 * worker. For each the exceptions it threw since it started and its stacks, the most seen first, from the innermost
 * function. */
async function workerStacks(p) {
	const cdp = await p.context.newCDPSession(p.page);
	const all = [];
	// A session of the protocol: raw(method, params) sends without an answer, messages come in by receive().
	const session = (raw, label) => {
		const answers = new Map();
		const children = new Map();
		let id = 0;
		const self = {
			label, thrown: [],
			send: (method, params = {}) => new Promise((resolve) => {
				const n = ++id;
				answers.set(n, resolve);
				setTimeout(() => resolve(null), 5000);
				raw(JSON.stringify({ id: n, method, params }));
			}),
			receive: (text) => {
				const m = JSON.parse(text);
				if (m.id !== undefined)
					answers.get(m.id)?.(m.result ?? null);
				else
					self.event(m.method, m.params);
			},
			event: (method, params) => {
				if (method === 'Target.attachedToTarget') {
					const { sessionId, targetInfo } = params;
					const child = session((message) => void self.send('Target.sendMessageToTarget', { sessionId, message }),
						`${label}${targetInfo.url.split('/').pop()} ${targetInfo.title}`.trim() + ' #' + (children.size + 1) + ' / ');
					children.set(sessionId, child);
					all.push(child);
					void child.send('Runtime.enable');
					void child.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
				} else if (method === 'Target.receivedMessageFromTarget') {
					children.get(params.sessionId)?.receive(params.message);
				} else if (method === 'Runtime.exceptionThrown') {
					const d = params.exceptionDetails;
					self.thrown.push(`${d.text} ${d.exception?.description ?? d.exception?.value ?? ''}`.trim());
				}
			},
		};
		return self;
	};
	const root = session(() => null, '');
	root.send = (method, params) => cdp.send(method, params).catch(() => null);
	cdp.on('Target.attachedToTarget', (params) => root.event('Target.attachedToTarget', params));
	cdp.on('Target.receivedMessageFromTarget', (params) => root.event('Target.receivedMessageFromTarget', params));
	await root.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
	await new Promise((resolve) => setTimeout(resolve, 3000));
	const lines = await Promise.all(all.map(async (worker) => {
		// QA_WORKER_EVAL: an expression to evaluate in each of them, as a look into the memory of an engine built for that.
		const asked = process.env.QA_WORKER_EVAL ? await worker.send('Runtime.evaluate', { expression: process.env.QA_WORKER_EVAL, returnByValue: true }) : null;
		const label = [worker.label, ...worker.thrown.map((t) => `\tthrew: ${t.replace(/\n\s*/g, ' < ')}`),
			...(asked ? [`\tevaluated: ${JSON.stringify(asked.result?.value ?? asked.exceptionDetails?.exception?.description ?? asked)}`] : [])].join('\n');
		await worker.send('Profiler.enable');
		if (await worker.send('Profiler.start') === null)
			return `${label}\n\tno answer`;
		await new Promise((resolve) => setTimeout(resolve, 1000));
		const profile = (await worker.send('Profiler.stop'))?.profile;
		if (!profile)
			return `${label}\n\tno profile`;
		const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
		const parent = new Map(profile.nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])));
		return [label, ...profile.nodes.filter((n) => n.hitCount > 0).sort((x, y) => y.hitCount - x.hitCount).slice(0, 8).map((n) => {
			const names = [];
			for (let at = n.id; at !== undefined; at = parent.get(at)) {
				const f = nodes.get(at).callFrame;
				names.push(f.functionName || `@${f.url.split('/').pop()}:${f.lineNumber}:${f.columnNumber}`);
			}
			return `\t${n.hitCount} ${names.join(' < ')}`;
		})].join('\n');
	}));
	await cdp.detach().catch(() => null);
	return lines.join('\n');
}

/** The log of the engine's page and where its workers stand, kept under a label. */
async function engineState(p, label) {
	const log = await engineFrame(p)?.evaluate(() => [...(document.getElementById('log')?.children ?? [])].map((l) => l.textContent).join('\n')).catch(() => '');
	if (log)
		writeFileSync(`${out}/${p.name}-${label}-page.log`, log);
	writeFileSync(`${out}/${p.name}-${label}-workers.txt`, await workerStacks(p).catch((e) => String(e)));
}

/** The log of the authoritative client in the engine (AuthorityLog of /tmp/match.cfg, which the engine page writes
 * for each match), kept under a label: the page console does not carry it. */
async function clientLog(p, label) {
	// An engine that hangs answers nothing: the log goes without then.
	const text = await Promise.race([p.page.waitForTimeout(10000).then(() => null), engineFrame(p)?.evaluate(async () => {
		if (typeof window.commanders?.readEngineFile !== 'function')
			return null;
		const data = await window.commanders.readEngineFile('/tmp/match.cfg.log');
		return data ? new TextDecoder().decode(data) : null;
	}).catch(() => null)]);
	if (text)
		writeFileSync(`${out}/${p.name}-${label}-client.cfg.log`, text);
	return text;
}

/** A screenshot, only once the case has a finding (the evidence of a failure), or always with QA_SHOTS=all. */
/** How bright the engine's frame is above its interface (the top 60%, below the overlay): the mean of its colors, 0..255,
 * from commanders.snapshot(); null without an engine that takes one. */
async function worldBrightness(p) {
	return p.page.evaluate(async () => {
		const engine = document.querySelector('iframe.engine')?.contentWindow;
		if (!engine?.commanders?.snapshot)
			return null;
		const bitmap = await createImageBitmap(await engine.commanders.snapshot());
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d');
		context.drawImage(bitmap, 0, 0);
		const top = Math.floor(bitmap.height * 0.05);
		const data = context.getImageData(0, top, bitmap.width, Math.floor(bitmap.height * 0.6)).data;
		let sum = 0, count = 0;
		for (let i = 0; i < data.length; i += 16) {
			sum += data[i] + data[i + 1] + data[i + 2];
			count += 3;
		}
		return count > 0 ? sum / count : null;
	});
}

async function shot(p, label, always = false) {
	if (!always && process.env.QA_SHOTS !== 'all' && record.findings.length === 0)
		return;
	await p.page.screenshot({ path: `${out}/${p.name}-${label}.png` }).catch(() => {});
	// A canvas of WebGPU is empty in the picture of the page: the engine gives its own.
	if (!OWN_ENGINE && !OWN_RENDERER)
		return;
	const picture = await engineFrame(p)?.evaluate(async () => {
		if (!window.commanders?.match?.shown)
			return null;
		const blob = await Promise.race([window.commanders.snapshot(), new Promise((done) => setTimeout(() => done(null), 5000))]);
		if (!blob)
			return null;
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let text = '';
		for (let i = 0; i < bytes.length; i += 0x8000)
			text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
		return btoa(text);
	}).catch(() => null);
	if (picture)
		writeFileSync(`${out}/${p.name}-${label}-engine.png`, Buffer.from(picture, 'base64'));
}

/** The keys of the server.cfg of the player's match, which the lobby wrote with its timers (rejoinWindowSeconds,
 * spectatorDelaySeconds, voteWaitSeconds…); {} when it cannot be read. */
function serverCfg(p) {
	const id = String(p.matchId ?? '').replace(/-/g, '');
	try {
		return Object.fromEntries(readFileSync(`${process.env.QA_STAND}/data/matches/${id}/server.cfg`, 'utf8').split('\n')
			.filter((l) => /^[A-Za-z]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
	} catch {
		return {};
	}
}
/** A timer of the player's match in seconds: its key in server.cfg, else what the server takes without the key. */
const SERVER_DEFAULTS = { rejoinWindowSeconds: 180, spectatorDelaySeconds: 30, waitForPlayersSeconds: 120, voteWaitSeconds: 60,
	lostAfterSeconds: 3, timeoutSeconds: 10, pauseRequestSeconds: 30, pauseSeconds: 60 };
function timer(p, key) {
	const value = Number(serverCfg(p)[key]);
	return Number.isFinite(value) && value > 0 ? value : SERVER_DEFAULTS[key];
}

/**
 * The map of the form of a new room or of the room (scope): its button opens the window of the maps (lobby 6 Nov, in
 * place of a select), where the card of the map, by its id, takes it and closes the window.
 */
async function pickMap(page, scope, map) {
	await scope.locator('.map-button').first().click();
	const dialog = page.locator('.map-dialog');
	await dialog.waitFor({ timeout: 10000 });
	const card = dialog.locator(`.map-card[data-map="${map}"]`).first();
	// The sectioned picker of lobby 501d757 shows one section at a time, takes a map in hand on a click and
	// chooses it on a double click; its search looks through every section. The flat dialog before it chose on a click.
	const sectioned = (await dialog.locator('.map-sections').count()) > 0;
	if (sectioned && !(await card.isVisible().catch(() => false))) {
		await dialog.locator('.map-search').fill(map.replace(/-/g, ' '));
		for (const section of await dialog.locator('.map-section').all()) {
			if (await card.isVisible().catch(() => false))
				break;
			await section.click();
		}
	}
	if (sectioned)
		await card.dblclick();
	else
		await card.click();
	await dialog.waitFor({ state: 'detached', timeout: 10000 });
}

/** The army of the nth choice of an army of the room (0, the player's own: the host's slot is first) by its name there. */
async function pickArmy(page, army, nth = 0) {
	await page.locator('.army-button').nth(nth).click();
	await page.locator('.army-panel [role="option"]').filter({ hasText: new RegExp(`^${army}$`) }).first().click();
}

/** The option of that name of a choice of a few, a group of radio buttons by its label (the lobby's Segmented). */
async function pickChoice(scope, label, name, options = {}) {
	await scope.getByRole('radiogroup', { name: label, exact: true }).first().getByRole('radio', { name, exact: true }).click(options);
}

/** The room of the player on the map with bots; returns when START can be pressed. */
async function createRoom(p, bots, army = 'China', map = MAP, game = process.env.QA_GAME, choices = {}) {
	const page = p.page;
	if (await page.getByRole('button', { name: 'PLAY', exact: true }).count())
		await page.getByRole('button', { name: 'PLAY', exact: true }).click();
	await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
	const form = page.locator('form.side-card');
	await form.locator('input.input').first().fill(`qa ${caseName} ${p.name}`);
	// QA_GAME="Zero Hour 1.04", or the case's game: the game of the room, by its name in the picker (the Community Patch
	// by default).
	if (game) {
		await form.locator('.game-picker-button').click();
		await form.locator('.game-picker-option', { hasText: game }).first().click();
		await page.waitForTimeout(500);
	}
	await pickMap(page, form, map);
	// Choices of the form by the label of their group and of the option, as { 'Fog of war': 'Off' }.
	for (const [group, option] of Object.entries(choices)) {
		await form.getByRole('radiogroup', { name: group, exact: true }).first().getByRole('radio', { name: option, exact: true }).click();
		step(`${p.name} chose ${group}: ${option}`);
	}
	if (Object.keys(choices).length)
		await form.screenshot({ path: `${out}/${p.name}-room-form.png` }).catch(() => {});
	await form.locator('button.primary').click();
	await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 30000 });
	await gameOfRoom(p);
	await pickArmy(page, army);
	for (let i = 0; i < bots; i++) {
		await page.getByRole('button', { name: '+ Bot' }).first().click();
		await page.waitForTimeout(600);
	}
	step(`${p.name} made a room on ${map} with ${bots} bots`);
}

/** The page got the game of the room, a mod: its files (DOWNLOADING ...), then its engine. */
async function gameOfRoom(p) {
	if (!OWN_ENGINE && !OWN_RENDERER)
		return;
	await p.page.waitForTimeout(500);
	const t0 = Date.now();
	if (await poll(p, async () => !/DOWNLOADING|LOADING THE GAME OF THE ROOM|Cannot play/i.test(await p.page.evaluate(() => document.body.innerText)), 420) === null)
		throw new Error(`the room of ${p.name} did not get its game within 420 s: ${(await look(p)).notice}`);
	if (Date.now() - t0 > 1500)
		step(`${p.name} has the game of the room`, { seconds: (Date.now() - t0) / 1000 });
}

/** The windows of the game that a player sees, with their places. */
const gameWindows = async (p) => (await engineFrame(p)?.evaluate(() => window.commandersLab?.('uitree')).catch(() => null))?.windows ?? [];

/** Presses a button of the game with the mouse, once it is there and on: whether it was. */
async function pressGame(p, name, seconds = 10) {
	const find = async () => (await gameWindows(p)).find((w) => name.test(w.n ?? '') && w.e);
	if (await poll(p, async () => await find() !== undefined, seconds) === null)
		return false;
	const { r } = await find();
	const canvas = await p.page.frameLocator('iframe.engine').locator('canvas').first().boundingBox();
	await p.page.mouse.move(canvas.x + r[0] + r[2] / 2, canvas.y + r[1] + r[3] / 2, { steps: 3 });
	await p.page.waitForTimeout(100);
	await p.page.mouse.down();
	await p.page.waitForTimeout(60);
	await p.page.mouse.up();
	return true;
}

/** The menu of the match, by Esc: whether it is there. The buttons of the lobby's by their text, those of the game by name. */
const MENU_BUTTONS = { 'Save game': /^QuitMenu\.wnd:ButtonSaveLoad$/, 'Save and exit': /^QuitMenu\.wnd:ButtonRestart$/, SURRENDER: /^Quit\w+\.wnd:ButtonExit$/ };
async function menuButton(p, text) {
	const page = p.page;
	const there = async () => OWN_ENGINE ? (await gameWindows(p)).some((w) => MENU_BUTTONS[text].test(w.n ?? '') && w.e)
		: page.getByRole('button', { name: text, exact: true }).first().isVisible().catch(() => false);
	if (!(await there())) {
		await page.mouse.click(640, 300);
		await page.keyboard.press('Escape');
	}
	return await poll(p, there, 10) !== null;
}
const pressMenu = async (p, text) => OWN_ENGINE ? pressGame(p, MENU_BUTTONS[text]) : p.page.getByRole('button', { name: text, exact: true }).first().click();
/** Whether the button of the save says that the game is saved. */
const saysSaved = async (p) => OWN_ENGINE
	? ((await engineFrame(p)?.evaluate(() => window.commandersLab('lab texts')).catch(() => null))?.texts ?? []).some((t) => /^GAME SAVED$/i.test(t[3]))
	: p.page.getByRole('button', { name: 'Game saved', exact: true }).isVisible().catch(() => false);
/** Asks for a pause: the menu of the match, or the /pause of the game's own chat. */
async function askPause(p) {
	if (!OWN_ENGINE) {
		await menuButton(p, 'Request pause');
		await pressMenu(p, 'Request pause');
		return;
	}
	await p.page.mouse.click(640, 300);
	await p.page.keyboard.press('Enter');
	await p.page.waitForTimeout(500);
	await p.page.keyboard.type('/pause', { delay: 40 });
	await p.page.keyboard.press('Enter');
}

/** The room of the player in Contra X with a bot, as coord-watch-contra.mjs makes it: a browser of newPlayer with
 * folderAccess gets Contra when the room is made (DOWNLOADING CONTRA, then the engine loads the game of the room) on the
 * game's own map. The army is the room's own; a scenario of run-case.sh puts what the case needs at the player's start.
 * Returns when START can be pressed. */
async function createContraRoom(p) {
	const page = p.page;
	if (await page.getByRole('button', { name: 'PLAY', exact: true }).count())
		await page.getByRole('button', { name: 'PLAY', exact: true }).click();
	await page.getByRole('button', { name: 'CREATE LOBBY', exact: true }).click();
	const form = page.locator('form.side-card');
	await form.locator('.game-picker-button').click();
	await form.locator('.game-picker-option', { hasText: 'Contra' }).first().click();
	await form.locator('input.input').first().fill(`qa ${caseName} ${p.name}`);
	await form.locator('button.primary').click();
	await page.getByRole('button', { name: '+ Bot' }).first().waitFor({ timeout: 60000 });
	// A notice of the mod ("Contra X: mod.ini: 404", a kit whose site lacked a file of the mod's index) ends the wait at once.
	let failed = '';
	if (await poll(p, async () => {
		const notice = await page.evaluate(() => [...document.querySelectorAll('.notice')].map((n) => n.innerText).join(' | '));
		failed = (notice.match(/Contra[^\n|]*(\b[45]\d\d\b|error|fail|cannot|could not)[^\n|]*/i) ?? [''])[0];
		return failed !== '' || !/DOWNLOADING CONTRA|LOADING THE GAME OF THE ROOM/.test(await page.evaluate(() => document.body.innerText));
	}, 300) === null)
		throw new Error(`the room of ${p.name} did not get Contra within 300 s`);
	if (failed)
		throw new Error(`the room of ${p.name} did not get Contra: "${failed}"`);
	await page.getByRole('button', { name: '+ Bot' }).first().click();
	await poll(p, async () => !(await page.evaluate(() => document.body.innerText.includes('Cannot play'))), 60);
	await page.waitForTimeout(1500);
	step(`${p.name} made a room of Contra with a bot`);
}

/** A guest joins the room of that name from the list of games and presses READY. */
async function joinRoom(p, roomName, ready = true) {
	const page = p.page;
	if (await page.getByRole('button', { name: 'PLAY', exact: true }).count())
		await page.getByRole('button', { name: 'PLAY', exact: true }).click();
	await page.locator('.list-row', { hasText: roomName }).first().waitFor({ timeout: 30000 });
	await page.locator('.list-row', { hasText: roomName }).first().click();
	// A guest without the game of the room gets it with the same press: DOWNLOAD 265 MB AND JOIN.
	const joins = page.getByRole('button', { name: /^(JOIN THE ROOM|DOWNLOAD .* AND JOIN)$/ });
	await joins.waitFor({ timeout: 30000 });
	const loads = /DOWNLOAD/.test(await joins.innerText());
	await joins.click();
	await page.getByRole('button', { name: 'READY', exact: true }).or(page.getByText('Cannot play', { exact: true })).first().waitFor({ timeout: loads ? 300000 : 30000 });
	await gameOfRoom(p);
	step(`${p.name} joined "${roomName}"`);
	if (ready)
		await setReady(p);
}

async function setReady(p) {
	const button = p.page.getByRole('button', { name: 'READY', exact: true });
	await button.waitFor({ timeout: 30000 });
	if (await button.isDisabled())
		return false;
	await button.click();
	step(`${p.name} is ready`);
	return true;
}

/** Wait until the predicate on the page holds, polling; the seconds it took, or null. */
async function poll(p, test, seconds) {
	const t0 = Date.now();
	while ((Date.now() - t0) / 1000 < seconds) {
		if (await test().catch(() => false))
			return (Date.now() - t0) / 1000;
		await p.page.waitForTimeout(500);
	}
	return null;
}

/** As poll, with a finding when it does not come. */
async function until(p, what, test, seconds) {
	const took = await poll(p, test, seconds);
	if (took === null)
		finding(`${p.name}: ${what} did not come within ${seconds} s`);
	return took;
}

const visible = (p, text) => p.page.getByText(text, { exact: false }).first().isVisible().catch(() => false);

/** The chat line over the game: Enter, the text, Enter. */
async function chatLine(p, text) {
	const page = p.page;
	await page.mouse.click(640, 300);
	await page.keyboard.press('Enter');
	const line = page.locator('.chat-over-game input');
	if (!(await line.waitFor({ timeout: 5000 }).then(() => true).catch(() => false))) {
		finding(`${p.name}: Enter in the match opened no chat line over the game`);
		return false;
	}
	await line.fill(text);
	await line.press('Enter');
	const closed = await line.waitFor({ state: 'detached', timeout: 3000 }).then(() => true).catch(() => false);
	if (!closed)
		finding(`${p.name}: the chat line stayed open after Enter sent it`);
	step(`${p.name} said "${text}" on the chat line`);
	return true;
}

/** Whether the chat of the match (the panel of the match menu, by Esc) has the text; the menu is closed again. */
async function matchChatHas(p, text) {
	const page = p.page;
	await page.mouse.click(640, 300);
	await page.keyboard.press('Escape');
	await page.getByText('MATCH CHAT', { exact: true }).waitFor({ timeout: 10000 }).catch(() => {});
	const has = await page.getByText(text, { exact: false }).count() > 0;
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);
	return has;
}

/** The UDP ports of the stand's games (lobby port + 8 to + 19) that some process holds now. The box shares the host's
 * network, so /proc/net/udp shows the game servers. */
function boundPorts() {
	const first = Number(new URL(base).port) + 8;
	const ports = new Set();
	for (const file of ['/proc/net/udp', '/proc/net/udp6']) {
		try {
			for (const line of readFileSync(file, 'utf8').split('\n').slice(1)) {
				const port = parseInt(line.trim().split(/\s+/)[1]?.split(':')[1] ?? '', 16);
				if (port >= first && port <= first + 11)
					ports.add(port);
			}
		} catch {
			// No such table: nothing held.
		}
	}
	return [...ports].sort();
}

/** Failure H of v107: the lobby gave a new match the UDP port of a match that had just ended while its server still
 * ran (3-10 s more), and the new one failed. With QA_WAIT_H=1, for a kit without the fix, START waits until no server
 * holds a port of the stand's games, so that the other cases test what they test; the wait is noted. */
async function waitForFreePorts(p) {
	if (!process.env.QA_WAIT_H)
		return;
	const t0 = Date.now();
	let ports = boundPorts();
	while (ports.length > 0 && (Date.now() - t0) / 1000 < 30) {
		await p.page.waitForTimeout(250);
		ports = boundPorts();
	}
	if (Date.now() - t0 > 300)
		step(`${p.name} waited for the game servers that ended to let their ports go (H)`, { seconds: (Date.now() - t0) / 1000, stillBound: ports });
}

/** START, then the match shows: the seconds it took. */
async function startAndShow(p) {
	await waitForFreePorts(p);
	// The engine of its own comes up in the room, and the lobby answers START before that with "the game is not up in this tab".
	if ((OWN_ENGINE || OWN_RENDERER) && await poll(p, async () => await engineFrame(p)?.evaluate(() => window.commanders?.state).catch(() => null) === 'ready', 120) === null)
		throw new Error(`${p.name}: the engine of the room was not ready within 120 s: ${JSON.stringify(await look(p))}`);
	let t0 = Date.now();
	const held = boundPorts();
	const start = p.page.getByRole('button', { name: 'START THE MATCH', exact: true });
	await start.click();
	step(`${p.name} pressed START THE MATCH`, held.length ? { portsHeld: held } : undefined);
	// "All game servers are busy" (the stand's MAX_GAMES, which counts the servers still ending their games): START
	// again a few seconds later, as a player would; "Too many requests at once" (the lobby takes 3 STARTs at once, then
	// one each 10 s): 10 s later.
	const busy = () => visible(p, 'All game servers are busy');
	const tooMany = () => visible(p, 'Too many requests at once');
	const shownNow = () => p.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true);
	for (let tries = 1; tries <= 10 && await poll(p, async () => await busy() || await tooMany() || await shownNow(), 2) !== null
		&& (await busy() || await tooMany()); tries++) {
		const limited = await tooMany();
		step(`${p.name}: "${limited ? 'Too many requests at once' : 'All game servers are busy'}"`, { tries, sinceFirstStart: (Date.now() - t0) / 1000, portsHeld: boundPorts() });
		await p.page.locator('.notice').getByText('✕').first().click().catch(() => {});
		await p.page.waitForTimeout(limited ? 10000 : 3000);
		t0 = Date.now();
		await start.click();
	}
	// What the player sees until the match shows, for a match that does not.
	const shown = await follow(p, t0, 180, 0, true, 0);
	if (shown.times.engineBack === null) {
		step(`${p.name}: the match did not show`, { ...shown.times, seen: shown.seen, notices: shown.notices, last: shown.last });
		await clientLog(p, 'not-shown');
		throw new Error(`the match of ${p.name} did not show within 180 s after START`);
	}
	const seconds = (Date.now() - t0) / 1000;
	const matchId = await engineFrame(p).evaluate(() => window.commanders.match?.matchId);
	p.matchId = matchId;
	step(`${p.name} sees the match`, { seconds, matchId });
	return seconds;
}

/** Esc, SURRENDER, and the confirmation, as the player does it. */
async function surrender(p) {
	const page = p.page;
	if (OWN_ENGINE) {
		if (!(await menuButton(p, 'SURRENDER')))
			throw new Error(`${p.name}: Esc in the match opened no menu: ${JSON.stringify(await look(p))}`);
		await pressMenu(p, 'SURRENDER');
		await pressGame(p, /ButtonYes$/);
		step(`${p.name} left the match by the game's menu`);
		return leaveScore(p);
	}
	await page.mouse.click(640, 300);
	await page.keyboard.press('Escape');
	// A player whose Esc opens nothing presses it again: each try is kept, with what the page and the engine had.
	const menu = page.getByRole('button', { name: 'SURRENDER', exact: true }).first();
	for (let tries = 1; !(await menu.waitFor({ timeout: 5000 }).then(() => true).catch(() => false)); tries++) {
		finding(`${p.name}: Esc number ${tries} in the match opened no menu within 5 s: ${JSON.stringify(await look(p))}`);
		await shot(p, `no-menu-${tries}`);
		await clientLog(p, `no-menu-${tries}`);
		if (tries === 3)
			throw new Error(`${p.name}: three Esc in the match opened no menu`);
		await page.keyboard.press('Escape');
	}
	await menu.click();
	await page.getByText('Surrender? Your base blows up', { exact: false }).waitFor({ timeout: 10000 });
	const t0 = Date.now();
	await page.getByRole('button', { name: 'SURRENDER', exact: true }).last().click();
	step(`${p.name} surrendered`);
	return t0;
}

/** The score screen of the game, which stays until the player closes it: the moment of its EXIT, or now when none came. */
async function leaveScore(p) {
	const t0 = Date.now();
	if (await poll(p, async () => (await gameWindows(p)).some((w) => /^ScoreScreen\.wnd:ButtonOk$/.test(w.n ?? '') && w.e), 20) === null) {
		finding(`${p.name}: no score screen within 20 s of the end: ${JSON.stringify(await look(p))}`);
		return t0;
	}
	step(`${p.name} sees the score screen`, { seconds: (Date.now() - t0) / 1000 });
	await p.page.waitForTimeout(2000);
	await shot(p, `score${(p.ends || 0) + 1}`);
	await pressGame(p, /^ScoreScreen\.wnd:ButtonOk$/);
	p.scoreLeft = Date.now();
	return p.scoreLeft;
}

/** From a moment, when the engine leaves the match, when Results is in the page, and when the player sees it; when the
 * results page that waits for the ending showed (a screenshot of it), and when the lobby showed between the end and
 * Results (lobbyBetween, seen twice in a row: a player got the lobby for seconds after SURRENDER). */
async function watchEnd(p, t0, limitSeconds) {
	const times = { engineLeft: null, resultsWait: null, lobbyBetween: null, resultsInPage: null, resultsVisible: null };
	let last = null;
	let between = 0;
	// The screen that the player has just closed still stands for a moment.
	let scored = Date.now() - (p.scoreLeft ?? 0) < 5000;
	while ((Date.now() - t0) / 1000 < limitSeconds) {
		if (OWN_ENGINE && !scored && (await gameWindows(p)).some((w) => /^ScoreScreen\.wnd:ButtonOk$/.test(w.n ?? '') && w.e)) {
			scored = true;
			times.scoreShown = (Date.now() - t0) / 1000;
			await leaveScore(p);
		}
		const now = await look(p);
		const at = (Date.now() - t0) / 1000;
		if (times.engineLeft === null && now.engine && now.engine.state !== 'match')
			times.engineLeft = at;
		if (times.resultsWait === null && now.resultsWait) {
			times.resultsWait = at;
			await shot(p, `results-wait${(p.ends || 0) + 1}`, true);
		}
		between = times.engineLeft !== null && now.frame !== 'match' && !now.results && !now.resultsWait ? between + 1 : 0;
		if (times.lobbyBetween === null && between === 2)
			times.lobbyBetween = at;
		if (times.resultsInPage === null && now.results)
			times.resultsInPage = at;
		if (times.resultsVisible === null && now.resultsVisible) {
			times.resultsVisible = at;
			last = now;
			break;
		}
		last = now;
		await p.page.waitForTimeout(500);
	}
	step(`${p.name} end`, { ...times, seen: last });
	p.ends = (p.ends || 0) + 1;
	await clientLog(p, `end${p.ends}`);
	return { times, last };
}

/** What the player goes through from a moment: each change of what he sees, the notices, when the engine left the
 * match and came back to it, and when Results showed. Ends at Results or at the limit; with steadyAfter also once the
 * match has gone on that long without the engine leaving it, or 10 s after the engine came back to it. leftBefore:
 * the engine left the match before t0 (its coming back counts); backGrace: how long to stay after it came back. */
async function follow(p, t0, limitSeconds, steadyAfter = null, leftBefore = false, backGrace = 10) {
	const seen = [];
	const notices = new Set();
	const times = { engineLeft: leftBefore ? 0 : null, engineBack: null, resultsVisible: null };
	let now = null;
	while ((Date.now() - t0) / 1000 < limitSeconds) {
		now = await look(p);
		const at = Math.round((Date.now() - t0) / 100) / 10;
		const what = now.resultsVisible ? 'results' : now.banner ? 'banner' : now.loading ? 'loading' : `${now.frame}/${now.engine?.state}`;
		if (seen.length === 0 || seen[seen.length - 1].what !== what)
			seen.push({ at, what });
		if (now.notice)
			notices.add(now.notice.replace(/\n✕$/, ''));
		if (times.engineLeft === null && now.engine && now.engine.state !== 'match')
			times.engineLeft = at;
		if (times.engineLeft !== null && times.engineBack === null && now.engine?.state === 'match' && now.engine.shown && now.frame === 'match')
			times.engineBack = at;
		if (now.resultsVisible) {
			times.resultsVisible = at;
			break;
		}
		// Steady: the match plays on (shown, in its frame) that long without the engine leaving it, or the grace after it
		// came back. A page between the match and Results (loading, the banner, a match not shown) is followed to the limit.
		const playing = now.engine?.state === 'match' && now.engine.shown && now.frame === 'match';
		if (steadyAfter !== null && playing && (times.engineLeft === null ? at > steadyAfter : times.engineBack !== null && at >= times.engineBack + backGrace))
			break;
		await p.page.waitForTimeout(500);
	}
	return { times, seen, notices: [...notices], last: now };
}

/** The way out of where follow() ended, as a player takes it: a match that goes on is surrendered; a page with
 * neither the match nor Results is tried with BACK TO THE GAME, then ABANDON. Results is left to backToLobby. */
async function wayOut(p, now, what) {
	const page = p.page;
	if (now.resultsVisible)
		return;
	if (now.engine?.state === 'match' && now.engine.shown && now.frame === 'match') {
		step(`${p.name}: the match goes on after ${what}`);
		const t1 = await surrender(p);
		const end = await watchEnd(p, t1, 60);
		if (end.times.resultsVisible === null)
			finding(`${p.name}: after ${what}, a surrender gave no Results within 60 s: ${JSON.stringify(end.last)}`);
		return;
	}
	finding(`${p.name}: after ${what} the player has neither the match nor Results: ${JSON.stringify(now)}`);
	const back = page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first();
	if (await back.isVisible().catch(() => false)) {
		await back.click();
		const shown = await until(p, 'the match after BACK TO THE GAME', () => page.evaluate(() =>
			document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true), 60);
		step('BACK TO THE GAME', { seconds: shown, seen: await look(p) });
		if (shown !== null) {
			const t1 = await surrender(p);
			await watchEnd(p, t1, 60);
			return;
		}
	}
	const abandon = page.getByRole('button', { name: 'ABANDON', exact: true });
	if (await abandon.first().isVisible().catch(() => false)) {
		await abandon.first().click();
		await page.waitForTimeout(1000);
		if (await abandon.last().isVisible().catch(() => false))
			await abandon.last().click().catch(() => {});
		step('ABANDON', { seen: await look(p) });
	}
}

/** The time restart-lobby.sh says the lobby took to exit after SIGTERM: a finding over 6 s, or with SIGKILL. */
function lobbyExit(said) {
	const exited = said.match(/exited ([\d.]+) s after SIGTERM/);
	if (!exited || Number(exited[1]) > 6)
		finding(`the lobby took ${exited ? exited[1] + ' s' : 'over 20 s (SIGKILL)'} to exit after SIGTERM`);
	return exited ? Number(exited[1]) : null;
}

/** After an outage of the lobby's side in a match (its lobby restarted, its node gone): what the player goes through
 * for up to 3 minutes, his way out, then a new match in the same tab. */
async function afterOutage(p, t0, what, limitSeconds = 180) {
	const end = await follow(p, t0, limitSeconds, 20);
	step(`after ${what}`, { ...end.times, seen: end.seen, notices: end.notices, last: end.last });
	if (end.notices.length)
		finding(`after ${what} the page showed the notice "${end.notices.join('" and "')}"`);
	await shot(p, 'after-outage');
	await clientLog(p, 'outage');
	await wayOut(p, end.last, what);
	await backToLobby(p);
	if (await p.page.getByRole('button', { name: 'SIGN IN', exact: true }).count())
		finding(`${what} signed the player out`);
	await createRoom(p, 1);
	await startAndShow(p);
	const t2 = await surrender(p);
	await watchEnd(p, t2, 60);
	await backToLobby(p);
	await finish([p]);
}

/** MAIN MENU on Results, then the lobby must be clean: the games, no banner of a match, no stuck screen. */
async function backToLobby(p) {
	const page = p.page;
	if (await page.getByRole('button', { name: 'MAIN MENU', exact: true }).count())
		await page.getByRole('button', { name: 'MAIN MENU', exact: true }).click();
	await page.waitForTimeout(2000);
	const now = await look(p);
	step(`${p.name} back in the lobby`, now);
	if (now.banner)
		finding(`${p.name}: "YOU ARE IN A MATCH" is still shown after the match ended and MAIN MENU`);
	if (!now.games)
		finding(`${p.name}: no list of games (CREATE LOBBY) after MAIN MENU: ${JSON.stringify(now)}`);
	return now;
}

// The SAVES tab of the top bar, and its saved game of the menu (not an autosave) of that index, the newest 0: null when it
// lists no such one in 15 s.
async function openSaves(page, index = 0) {
	await page.getByRole('button', { name: 'SAVES', exact: true }).first().click();
	const row = page.locator('.saves .list-row', { hasText: 'Saved game' }).nth(index);
	return (await row.waitFor({ timeout: 15000 }).then(() => true).catch(() => false)) ? row : null;
}

/** The cases save-vision*: the stand scenario save-vision of run-case.sh, where a Humvee drives from the start of the player
 * and comes back, and three Missile Defenders make group 1. Then Save and exit, RESUME on a new page and a reload of the
 * page: the client must have the same of the map, of the enemy's structures and of the groups each time. The VISION lines of
 * the trace tell what it has; explored() says whether the first of them shows what the case is about. */
const BORDER_MAP = process.env.QA_BORDER_MAP || 'aod-general-his-army-final-remade';
async function saveVision(map, choices, explored) {
	const TRACE = '/tmp/save-vision.trace';
	const ACTIONS = '/tmp/save-vision.actions';
	const SOLDIER = 'AmericaInfantryMissileDefender';
	const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
	const page = p.page;
	const writeActions = async (text) => {
		await poll(p, async () => await engineFrame(p)?.evaluate(() => typeof window.commanders?.writeEngineFile === 'function').catch(() => false), 60);
		await engineFrame(p).evaluate(([path, t]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(t)), [ACTIONS, text]);
	};
	const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
		const data = await window.commanders.readEngineFile(path).catch(() => null);
		return data ? new TextDecoder().decode(data) : '';
	}, TRACE).catch(() => '') ?? '').split('\n');
	// The last VISION line: cells in the shroud, the structures of the enemies hidden, in the fog and in sight, the groups.
	const vision = async () => {
		// The last line may still be on its way into the file.
		const l = (await readTrace()).slice(0, -1).filter((line) => / VISION /.test(line)).pop();
		const m = l?.match(/^(\d+) .*VISION border=(\d+) cells=(\d+)x(\d+) shroud=(\d+) fog=(\d+) sight=(\d+) enemy=(\d+)\/(\d+)\/(\d+) groups=(\S+)/);
		return m ? { frame: +m[1], border: +m[2], cells: m[3] * m[4], shroud: +m[5], fog: +m[6], sight: +m[7], hidden: +m[8], inFog: +m[9], inSight: +m[10], groups: m[11] } : null;
	};
	const reload = async () => {
		await page.reload();
		if (await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 15000 }).then(() => true).catch(() => false))
			await page.setInputFiles('input[type=file]', ZH);
	};
	const picture = async (name) => page.screenshot({ path: `${out}/${p.name}-${name}.png` }).catch(() => {});
	// What must be there again: as much of the map in the shroud, the enemy's structures, the group.
	const check = (what, before, now) => {
		step(what, now);
		if (!now)
			finding(`${what}: no VISION line in the trace`);
		else {
			if (Math.abs(now.shroud - before.shroud) > before.cells * 0.01 || now.fog > before.fog + before.cells * 0.03)
				finding(`${what}: ${now.shroud} of ${now.cells} cells are in the shroud and ${now.fog} in the fog, ${before.shroud} and ${before.fog} were before`);
			if (now.inFog + now.inSight < before.inFog + before.inSight)
				finding(`${what}: the client shows ${now.inFog} structures of the enemy in the fog and ${now.inSight} in sight, ${before.inFog} and ${before.inSight} before`);
			if (now.groups !== before.groups)
				finding(`${what}: the groups are ${now.groups}, they were ${before.groups}`);
		}
	};
	await createRoom(p, 0, 'USA', map, process.env.QA_GAME, choices);
	// The bots of a map of its own waves are in the room already.
	const easy = page.getByRole('button', { name: '+ Easy', exact: true }).first();
	if (map !== BORDER_MAP) {
		await easy.click();
		await page.waitForTimeout(600);
	}
	await writeActions(`1s vision 15\n3s selectall ${SOLDIER}\n`);
	await startAndShow(p);
	await until(p, 'the soldiers selected (trace)', async () => (await readTrace()).some((l) => / ACTION selectall /.test(l)), 60);
	await page.waitForTimeout(500);
	await page.keyboard.press('Control+1');
	// The Humvee is back 50 s after the start.
	await poll(p, async () => ((await vision())?.frame ?? 0) > Number(process.env.QA_EXPLORE_FRAMES || 55 * 30), 90);
	await picture('explored');
	const before = await vision();
	step('explored', before);
	if (!before || !explored(before))
		finding(`the map is not as this case needs it: ${JSON.stringify(before)}`);
	else if (before.groups !== '1:3')
		finding(`Ctrl+1 did not make a group of the three soldiers: ${before.groups}`);
	await page.mouse.click(640, 300);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Save and exit', exact: true }).waitFor({ timeout: 10000 });
	const tExit = Date.now();
	await page.getByRole('button', { name: 'Save and exit', exact: true }).click();
	await watchEnd(p, tExit, 60);
	writeFileSync(`${out}/save-vision.trace`, (await readTrace()).join('\n'));
	await backToLobby(p);
	// A page of its own for the game of the save: the trace of an engine ends with its first match.
	await reload();
	const row = await openSaves(page, 0);
	if (!row || !before) {
		finding(`the SAVES page does not list the save of Save and exit: ${JSON.stringify(await look(p))}`);
		await finish([p]);
		return;
	}
	await row.click();
	await page.getByRole('button', { name: 'RESUME', exact: true }).click();
	await writeActions('0s vision 15\n');
	await startAndShow(p);
	await poll(p, async () => ((await vision())?.frame ?? 0) > before.frame + 60, 30);
	await page.waitForTimeout(2000);
	check('the game of the save', before, await vision());
	await picture('resumed');
	writeFileSync(`${out}/save-vision-resumed.trace`, (await readTrace()).join('\n'));
	await reload();
	await until(p, 'BACK TO THE GAME after the reload', () => page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first().isVisible(), 60);
	await writeActions('0s vision 15\n');
	await page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first().click();
	await until(p, 'the match again', () => page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true), 60);
	await poll(p, async () => (await vision()) !== null, 20);
	await page.waitForTimeout(3000);
	check('after a reload of the page', before, await vision());
	// The group answers its number: the soldiers are selected.
	await page.mouse.click(640, 300);
	await page.keyboard.press('1');
	const selected = await poll(p, async () => new RegExp(`SELECTION n=3 .*${SOLDIER}`).test((await readTrace()).filter((l) => / SELECTION /.test(l)).pop() ?? ''), 10);
	if (selected === null)
		finding(`the key 1 did not select the three soldiers after the reload: ${(await readTrace()).filter((l) => / SELECTION /.test(l)).pop() ?? 'no selection'}`);
	await picture('reloaded');
	await clientLog(p, 'end');
	writeFileSync(`${out}/save-vision-reloaded.trace`, (await readTrace()).join('\n'));
	await watchEnd(p, await surrender(p), 60);
	await finish([p]);
}

// The saves that the SAVES tab lists a few seconds after the lobby came back: the list comes after each ending.
async function savesLeft(page) {
	await page.getByRole('button', { name: 'SAVES', exact: true }).first().click();
	await page.waitForTimeout(5000);
	return page.locator('.saves .list-row').count();
}

async function finish(players) {
	for (const p of players) {
		await shot(p, 'end');
		writeFileSync(`${out}/${p.name}-console.log`, p.console.join('\n') + '\n');
		writeFileSync(`${out}/${p.name}-page-events.json`, JSON.stringify(await pageEvents(p)) + '\n');
		record[`${p.name}MatchIds`] = p.matchIds || (p.matchId ? [p.matchId] : []);
	}
	record.seconds = Number(stamp());
	save();
	await browser.close();
}

async function networkCut(mode) {
	const proxy = process.env.QA_PROXY_PORT;
	const control = process.env.QA_CUT_FILE;
	if (!proxy || !control)
		throw new Error('the network cases need QA_PROXY_PORT and QA_CUT_FILE of run-qa.sh');
	const p = await newPlayer('qa', { base: `http://127.0.0.1:${proxy}` });
	await createRoom(p, 1);
	await startAndShow(p);
	await p.page.waitForTimeout(IDLE);
	// QA_CUT_SECONDS: how long the network is cut; by default 5 s past the silence after which the server ends the
	// player's session (timeoutSeconds of the match), so that the page has to bring him back (25 s before the suite).
	const seconds = Number(process.env.QA_CUT_SECONDS) || timer(p, 'timeoutSeconds') + 5;
	const t0 = Date.now();
	writeFileSync(control, mode + '\n');
	step(`the network is cut (${mode}) for ${seconds} s`);
	const cut = await follow(p, t0, seconds);
	const left = cut.times.engineLeft;
	await shot(p, 'cut');
	unlinkSync(control);
	const tBack = Date.now();
	step('the network is back', { engineLeftAfter: left, seen: cut.seen, notices: cut.notices });
	// Back in the match by itself: the engine left and came back, or it held on through the cut.
	const after = await follow(p, tBack, 120, 30, left !== null);
	const now = after.last;
	const again = after.times.engineBack ?? (after.times.engineLeft === null && now.engine?.state === 'match' ? 0 : null);
	step('after the cut', { secondsToMatch: again, ...after.times, seen: after.seen, notices: after.notices, last: now });
	await shot(p, 'after');
	await clientLog(p, 'after-cut');
	// The world of the match it came back to: the render thread drew none in a match after a match.
	if (again !== null) {
		await p.page.waitForTimeout(10000);
		const light = await worldBrightness(p).catch(() => null);
		step('the world after the cut', { brightness: light });
		if (light !== null && light < 5)
			finding(`after a cut of the network (${mode}) the match came back without its world: the frame above the interface is black (mean ${light.toFixed(1)} of 255)`);
	}
	if (again === null) {
		finding(`after a cut of the network (${mode}) the page did not take the player back into the match within 120 s: ${now.banner ? '"YOU ARE IN A MATCH"' : JSON.stringify(now)}`);
		const button = p.page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first();
		if (await button.isVisible().catch(() => false)) {
			await button.click();
			const manual = await until(p, 'the match after BACK TO THE GAME', () => p.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true), 120);
			step('BACK TO THE GAME', { seconds: manual });
		}
	}
	if (left === null)
		step('the engine did not leave the match during the cut: it held on through it');
	const t1 = await surrender(p).catch(() => null);
	if (t1)
		await watchEnd(p, t1, 60);
	await backToLobby(p);
	await finish([p]);
}

/** The page's own record (see newPlayer) from a moment on, in ms since the epoch on the page's clock. */
/** The longest time after t0 that the page showed the lobby between a match and its Results, from its own record
 * (between: neither the match nor Results nor the results page that waits), in seconds. */
async function lobbyBetweenSeconds(p, t0) {
	let from = null, longest = 0;
	for (const e of (await pageEvents(p, t0)).filter((e) => 'between' in e)) {
		if (e.between && from === null)
			from = e.t;
		else if (!e.between && from !== null) {
			longest = Math.max(longest, e.t - from);
			from = null;
		}
	}
	if (from !== null)
		longest = Math.max(longest, Date.now() - from);
	return longest / 1000;
}

/** When the page first showed the results page that waits after t0, in seconds from t0, by its own record; null never. */
async function resultsWaitAt(p, t0) {
	const first = (await pageEvents(p, t0)).find((e) => e.resultsWait === true);
	return first ? (first.t - t0) / 1000 : null;
}

async function pageEvents(p, since = 0) {
	const events = await p.page.evaluate(() => window.__qa?.events ?? []).catch(() => []);
	return events.filter((e) => e.t >= since);
}

/** The seconds left of the first player on the waiting panel, from its "2:57 left"; null without a panel. */
function leftOf(waiting) {
	const text = waiting ? JSON.parse(waiting)[0]?.text : null;
	const m = text?.match(/(\d+):(\d\d) left/);
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** When something first held on the page after a moment, from its record: the seconds on its clock, or null. A look
 * of Playwright may see a change before the record's next tick, so the record gets 1.5 s to have it. */
async function pageTime(p, since, test) {
	for (let tries = 0; tries < 6; tries++) {
		const event = (await pageEvents(p, since)).find(test);
		if (event)
			return Math.round(event.t - since) / 1000;
		await p.page.waitForTimeout(250);
	}
	return null;
}

/** The waiting panel of the player from a moment (the cut): when it showed on the page's clock, the time left on it
 * and its buttons then, waiting up to that many seconds for it. */
async function panelShows(p, since, seconds = 60) {
	await until(p, 'the waiting panel', async () => (await p.page.locator('.waiting-row').count()) > 0, seconds);
	const first = (await pageEvents(p, since)).find((e) => e.waiting);
	const panel = first ? { sinceCut: Math.round(first.t - since) / 1000, left: leftOf(first.waiting), rows: JSON.parse(first.waiting) } : null;
	step(`${p.name} sees the waiting panel`, panel ?? { panel: null });
	return panel;
}

/** A vote on the waiting panel as the player presses it, "Wait +N s" (N: voteWaitSeconds of the match, 60 by default)
 * or "Kick": the page's time of the press, the label and the time left then; null, with a finding, when the button is
 * not there or is disabled. */
async function vote(p, which) {
	const button = p.page.locator('.waiting-row').first().getByRole('button', { name: which === 'wait' ? /^Wait \+\d+ s/ : /^Kick/ });
	const label = (await button.count()) ? await button.innerText({ timeout: 1000 }).catch(() => '') : null;
	if (label === null || !(await button.isEnabled({ timeout: 1000 }).catch(() => false))) {
		finding(`${p.name}: no ${which === 'wait' ? '"Wait +N s"' : '"Kick"'} to press on the waiting panel (${label === null ? 'none' : `"${label}", disabled`})`);
		return null;
	}
	const before = Date.now();
	await button.click();
	const events = await pageEvents(p);
	const press = events.find((e) => e.t >= before - 100 && e.click?.startsWith(which === 'wait' ? 'Wait' : 'Kick'));
	const t = press?.t ?? before;
	const shown = events.filter((e) => 'waiting' in e && e.t <= t).pop();
	const left = leftOf(shown?.waiting);
	step(`${p.name} votes to ${which}`, { label, left });
	return { t, label, left };
}

/** When the time left on the player's waiting panel went up after a moment (a wait that passed): the seconds from it on
 * the page's clock, the time left before and after, and the buttons then; null if it did not within that many seconds. */
async function jumpAfter(p, t, seconds) {
	const deadline = Date.now() + seconds * 1000;
	for (;;) {
		let before = null;
		for (const e of (await pageEvents(p)).filter((e) => 'waiting' in e)) {
			const left = leftOf(e.waiting);
			if (e.t > t && before !== null && left !== null && left > before)
				return { seconds: Math.round(e.t - t) / 1000, from: before, to: left, buttons: JSON.parse(e.waiting)[0]?.buttons };
			before = left;
		}
		if (Date.now() > deadline)
			return null;
		await p.page.waitForTimeout(250);
	}
}

/** The labels of the buttons on the player's waiting panel now. */
async function panelButtons(p) {
	const rows = (await pageEvents(p)).filter((e) => 'waiting' in e).pop()?.waiting;
	return rows ? JSON.parse(rows)[0]?.buttons ?? [] : [];
}

/** The lines of the server's log of the match (on the stand, which the box shares) that a pattern finds. */
function serverLines(p, pattern) {
	const id = String(p.matchId).replace(/-/g, '');
	try {
		return readFileSync(`${process.env.QA_STAND}/data/matches/${id}/server.cfg.log`, 'utf8').split('\n').filter((l) => pattern.test(l));
	} catch {
		return [];
	}
}
/** Until the server's log says that a player lost the connection: the waiting panel shows ~7 s before that, while he
 * is only silent, and the votes of these cases come after it, as for a player whose connection is gone. */
async function lostInLog(p, seconds = 30) {
	const t0 = Date.now();
	while ((Date.now() - t0) / 1000 < seconds) {
		const line = serverLines(p, /lost the connection/)[0];
		if (line) {
			step('the server says', { line });
			return line;
		}
		await p.page.waitForTimeout(250);
	}
	finding(`the server's log said no "lost the connection" within ${seconds} s`);
	return null;
}
const VOTE_LINES = /lost the connection|waiting for \d+ players|votes to (wait|kick)|vote to wait|voted out|is back|come back in time|asks for a pause|agree to the pause|wants to go on/;

/** People in one match on the map, the last of them through the proxy of run-qa.sh, whose cut makes him lose the
 * connection the way a network does: the server keeps his slot and the others wait for him. */
async function matchWithCut(count, map = MAP) {
	const proxy = process.env.QA_PROXY_PORT;
	if (!proxy || !process.env.QA_CUT_FILE)
		throw new Error('the wait cases need QA_PROXY_PORT and QA_CUT_FILE of run-qa.sh');
	const names = count === 2 ? ['host', 'guest'] : ['host', ...Array.from({ length: count - 1 }, (_, i) => `g${i + 1}`)];
	const people = [];
	for (const [i, name] of names.entries())
		people.push(await newPlayer(name, i === count - 1 ? { base: `http://127.0.0.1:${proxy}` } : {}));
	const [host, ...guests] = people;
	await createRoom(host, 0, 'China', map);
	for (const g of guests)
		await joinRoom(g, `qa ${caseName} host`);
	for (const p of people)
		p.ratingBefore = await rating(p);
	await startAndShow(host);
	for (const g of guests) {
		await g.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
		g.matchId = host.matchId;
	}
	step(`all ${count} see the match`, { lost: names[count - 1] });
	await host.page.waitForTimeout(IDLE);
	return people;
}

/** The network of the player behind the proxy cut (every connection dropped, new ones refused), and back. */
function cutNetwork() {
	writeFileSync(process.env.QA_CUT_FILE, 'drop\n');
	step('the network of the last player is cut');
	return Date.now();
}
function networkBack() {
	unlinkSync(process.env.QA_CUT_FILE);
	step('the network of the last player is back');
	return Date.now();
}

/** What the player who lost the connection goes through once his network is back: up to that many seconds, his way
 * out, and the lobby. */
async function lostPlayerAfter(p, since, seconds, what) {
	const end = await follow(p, since, seconds, 20);
	step(`${p.name} after ${what}`, { ...end.times, seen: end.seen, notices: end.notices, last: end.last });
	await shot(p, 'after');
	await clientLog(p, 'after');
	const results = end.last?.resultsVisible ? await p.page.locator('.results').first().innerText({ timeout: 1000 }).catch(() => '') : null;
	await wayOut(p, end.last, what);
	await backToLobby(p);
	step(`${p.name}: his Results and rating`, { results: results?.replace(/\n+/g, ' | ') ?? null, ratingBefore: p.ratingBefore, ratingAfter: await rating(p) });
	return end;
}

/** The rating in the lobby's header ("Rating 1184"), or null where it is not shown. */
async function rating(p) {
	const shown = p.page.getByText(/^Rating \d+$/).first();
	return (await shown.count()) ? await shown.innerText({ timeout: 1000 }).catch(() => null) : null;
}

/** The case of laser beams on a renderer: see 'laser-beams'. */
async function laserBeams(renderer) {
	const TRACE = '/tmp/laser-beams.trace';
	const ACTIONS = '/tmp/laser-beams.actions';
	const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
	if (renderer !== 'WebGL 2' && await pickRenderer(p, renderer) === null) {
		await finish([p]);
		return;
	}
	await createRoom(p, 1, 'USA');
	const actions = ['2s selectall Lazr_AmericaTankCrusader', '3s forceattack Lazr_AmericaCommandCenter'].join('\n') + '\n';
	await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
	await startAndShow(p);
	const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
		const data = await window.commanders.readEngineFile(path).catch(() => null);
		return data ? new TextDecoder().decode(data) : '';
	}, TRACE).catch(() => '') ?? '').split('\n');
	// The first beams, then pictures while the tanks fire: a beam lasts 7 frames of 30, one from each tank every 2 s.
	await until(p, 'the first laser beam', async () => (await readTrace()).some((l) => / LASER id=/.test(l)), 60);
	// The beams on the screen, from the trace: the ends of each that W3DLaserDraw laid out (sfrom, sto).
	const segments = (lines) => {
		const seen = new Map();
		for (const l of lines) {
			const m = l.match(/ LASERDRAW id=\d+ .* sfrom=(-?\d+),(-?\d+) sto=(-?\d+),(-?\d+)/);
			if (m && !/ from=0,0,0 to=0,0,0 /.test(l))
				seen.set(m.slice(1).join(','), m.slice(1).map(Number));
		}
		return [...seen.values()];
	};
	// The engine's own pictures (commanders.snapshot): headless Chromium shows no screenshot of a WebGPU canvas. In each,
	// the middle of every beam of the trace: a beam drawn there is red over the blue snow (R - G > 50; the ground ~0).
	let framesWithBeam = 0;
	for (let i = 0; i < 16; i++) {
		const seen = await engineFrame(p).evaluate(async (segs) => {
			const blob = await window.commanders.snapshot();
			const bitmap = await createImageBitmap(blob);
			const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
			const g = canvas.getContext('2d');
			g.drawImage(bitmap, 0, 0);
			const pixels = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
			let beams = 0;
			for (const [x0, y0, x1, y1] of segs) {
				let red = 0;
				for (let t = 0.3; t <= 0.701; t += 0.05) {
					const x = Math.round(x0 + (x1 - x0) * t);
					for (let d = -3; d <= 3; d++) {
						const y = Math.round(y0 + (y1 - y0) * t) + d;
						if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height)
							continue;
						const at = (y * bitmap.width + x) * 4;
						if (pixels[at] > 110 && pixels[at] - pixels[at + 1] > 50)
							red++;
					}
				}
				if (red >= 3)
					beams++;
			}
			const png = await new Promise((resolve) => {
				const reader = new FileReader();
				reader.onload = () => resolve(String(reader.result).split(',')[1]);
				reader.readAsDataURL(blob);
			});
			return { beams, png };
		}, segments(await readTrace())).catch(() => null);
		if (seen) {
			writeFileSync(`${out}/${p.name}-beam-${String(i).padStart(2, '0')}.png`, Buffer.from(seen.png, 'base64'));
			framesWithBeam += seen.beams > 0 ? 1 : 0;
		}
		await p.page.waitForTimeout(100);
	}
	await p.page.waitForTimeout(4000);
	const lines = await readTrace();
	const count = (re) => lines.filter((l) => re.test(l)).length;
	const result = {
		renderer,
		events: count(/ LASEREVENT /),
		late: count(/ LASERLATE /),
		lost: count(/ LASERLOST /),
		started: count(/ LASER id=/),
		hiddenOrFogged: count(/ LASER id=.*(hidden=1|fogged=1)/),
		laidOut: count(/ LASERDRAW id=/),
		laidOutAtZero: count(/ LASERDRAW id=.* from=0,0,0 to=0,0,0/),
		onScreen: segments(lines).length,
		framesWithBeam,
	};
	step('the laser beams of the trace', result);
	writeFileSync(`${out}/laser-beams.trace`, lines.join('\n'));
	// The engine's log, with the errors of the WebGPU device (engine-worker.js onuncapturederror).
	const engineLog = await engineFrame(p)?.evaluate(() => {
		const view = document.getElementById('log');
		return view ? Array.from(view.children, (line) => (line.className === 'error' ? '! ' : '') + line.textContent).join('\n') + '\n'
			: 'no #log in the engine page\n';
	}).catch((e) => `the engine page could not be read: ${e}\n`) ?? 'no engine frame\n';
	writeFileSync(`${out}/${p.name}-engine.log`, engineLog);
	if (result.started === 0)
		finding(`${renderer}: no laser beam started in the trace`);
	else if (result.laidOut === result.laidOutAtZero)
		finding(`${renderer}: no laser beam was laid out with its ends (${result.started} started)`);
	else if (result.onScreen > 0 && framesWithBeam === 0)
		finding(`${renderer}: ${result.onScreen} laser beams were laid out on the screen, and none of 16 pictures shows one`);
	const t1 = await surrender(p);
	await watchEnd(p, t1, 60);
	await backToLobby(p);
	await finish([p]);
}


/** The case of GLA structures under construction on a renderer: see 'gla-build'. */
async function glaBuild(renderer) {
	const TRACE = '/tmp/gla-build.trace';
	const ACTIONS = '/tmp/gla-build.actions';
	const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
	if (renderer !== 'WebGL 2' && await pickRenderer(p, renderer) === null) {
		await finish([p]);
		return;
	}
	await createRoom(p, 1, 'GLA', 'tournament-desert');
	const actions = ['3s select GLAInfantryWorker', '3.5s button Command_ConstructGLABarracks'].join('\n') + '\n';
	await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
	await startAndShow(p);
	const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
		const data = await window.commanders.readEngineFile(path).catch(() => null);
		return data ? new TextDecoder().decode(data) : '';
	}, TRACE).catch(() => '') ?? '').split('\n');
	await until(p, 'the barracks button pressed (trace)', async () => (await readTrace()).some((l) => / ACTION button name=/.test(l)), 60);
	const pressed = (await readTrace()).find((l) => / ACTION button name=/.test(l)) ?? '';
	step('the barracks button', { pressed: pressed.slice(0, 200) });
	// The place of the barracks: a click beside the command center, which the camera starts at.
	const box = await p.page.locator('iframe.engine').boundingBox();
	await p.page.waitForTimeout(500);
	await p.page.mouse.click(box.x + box.width / 2 + box.width * 0.18, box.y + box.height / 2 + box.height * 0.12);
	// Pictures of the engine itself (commanders.snapshot) while the barracks rises, every 2 s for 40 s.
	for (let i = 0; i < 20; i++) {
		await p.page.waitForTimeout(2000);
		const png = await engineFrame(p).evaluate(async () => {
			const blob = await window.commanders.snapshot();
			return await new Promise((resolve) => {
				const reader = new FileReader();
				reader.onload = () => resolve(String(reader.result).split(',')[1]);
				reader.readAsDataURL(blob);
			});
		}).catch(() => null);
		if (png)
			writeFileSync(`${out}/${p.name}-build-${String(i).padStart(2, '0')}.png`, Buffer.from(png, 'base64'));
	}
	const lines = await readTrace();
	writeFileSync(`${out}/gla-build.trace`, lines.join('\n'));
	const barracks = lines.filter((l) => / DRAW id=\d+ t=GLABarracks /.test(l));
	step('the barracks in the trace', { draws: barracks.length, first: (barracks[0] ?? '').slice(0, 220), last: (barracks.at(-1) ?? '').slice(0, 220) });
	if (!barracks.length)
		finding(`${renderer}: no GLABarracks was drawn`);
	const engineLog = await engineFrame(p)?.evaluate(() => {
		const view = document.getElementById('log');
		return view ? Array.from(view.children, (line) => (line.className === 'error' ? '! ' : '') + line.textContent).join('\n') + '\n' : '';
	}).catch(() => '') ?? '';
	writeFileSync(`${out}/${p.name}-engine.log`, engineLog);
	const t1 = await surrender(p);
	await watchEnd(p, t1, 60);
	await finish([p]);
}

/** The buttons of the Tedovichka Patch: Board Evenly puts the scenario's nine Rebels into its two Technicals and its
 * Battle Bus, three in each (PASSENGERS of the trace); Lock Queue on the command center makes it build workers on and on
 * from one order (WATCHN of the workers). The engine's pictures show the bar with each button. */
async function tpatchButtons() {
	const TRACE = '/tmp/tpatch-buttons.trace';
	const ACTIONS = '/tmp/tpatch-buttons.actions';
	const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
	// The room shows everything and its money never runs out: the bot's command center is drawn unshrouded, and the
	// money of the bar stays at 1 000 000 (the picture lock-bar).
	await createRoom(p, 1, 'GLA', 'tournament-desert', 'Tedovichka Patch', { 'STARTING CASH': '∞', 'FOG OF WAR': 'Off' });
	const actions = ['2s passengers GLAVehicleTechnicalChassisOne', '2s passengers GLAVehicleBattleBus', '2s watchcount GLAInfantryWorker',
		'2s passengers StanApartment01',
		'3s selectall GLAInfantryRebel', '3.2s selectadd GLAVehicleTechnicalChassisOne', '3.4s selectadd GLAVehicleBattleBus',
		'6s button Command_BoardEvenly', '20s select GLACommandCenter', '20.5s button Command_ConstructGLAWorker',
		'21s button Command_LockQueue',
		'24s selectall GLAInfantryTunnelDefender', '27s button Command_GarrisonEvenly', '28s garrisonat StanApartment01',
		'31s progress GLABarracks', '31s selectall GLABarracks', '33s button Command_ConstructGLAInfantryRebel',
		'33.3s button Command_ConstructGLAInfantryRebel', '33.6s button Command_ConstructGLAInfantryRebel',
		'33.9s button Command_ConstructGLAInfantryRebel'].join('\n') + '\n';
	await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
	await startAndShow(p);
	const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
		const data = await window.commanders.readEngineFile(path).catch(() => null);
		return data ? new TextDecoder().decode(data) : '';
	}, TRACE).catch(() => '') ?? '').split('\n');
	const picture = async (name) => {
		const png = await engineFrame(p).evaluate(async () => {
			const blob = await window.commanders.snapshot();
			return await new Promise((resolve) => {
				const reader = new FileReader();
				reader.onload = () => resolve(String(reader.result).split(',')[1]);
				reader.readAsDataURL(blob);
			});
		}).catch(() => null);
		if (png)
			writeFileSync(`${out}/${p.name}-${name}.png`, Buffer.from(png, 'base64'));
	};
	await until(p, 'infantry and vehicles selected (trace)', async () => (await readTrace()).some((l) => / ACTION selectadd t=GLAVehicleBattleBus /.test(l)), 60);
	await p.page.waitForTimeout(1000);
	await picture('board-bar');
	await until(p, 'Board Evenly pressed (trace)', async () => (await readTrace()).some((l) => / ACTION button name=Command_BoardEvenly /.test(l)), 30);
	const board = (await readTrace()).find((l) => / ACTION button name=Command_BoardEvenly /.test(l)) ?? '';
	step('Board Evenly', { pressed: board.slice(0, 200) });
	if (!/ shown=1 enabled=1/.test(board))
		finding(`the bar of infantry and vehicles has no enabled Board Evenly: ${board.slice(0, 200)}`);
	// The Rebels walk to their vehicles: the last count of each vehicle, 12 s after the order.
	await p.page.waitForTimeout(12000);
	const seats = {};
	for (const l of await readTrace()) {
		const m = l.match(/ PASSENGERS id=(\d+) t=(GLAVehicle\S+) n=(\d+)/);
		if (m)
			seats[`${m[2]} ${m[1]}`] = Number(m[3]);
	}
	step('the passengers of each vehicle', seats);
	const counts = Object.values(seats);
	if (counts.length !== 3 || !counts.every((n) => n === 3))
		finding(`Board Evenly did not put 3 Rebels into each of the 3 vehicles: ${JSON.stringify(seats)}`);
	await until(p, 'Lock Queue pressed (trace)', async () => (await readTrace()).some((l) => / ACTION button name=Command_LockQueue /.test(l)), 60);
	const lock = (await readTrace()).find((l) => / ACTION button name=Command_LockQueue /.test(l)) ?? '';
	step('Lock Queue', { pressed: lock.slice(0, 200) });
	if (!/ shown=1 enabled=1/.test(lock))
		finding(`the command center's bar has no enabled Lock Queue: ${lock.slice(0, 200)}`);
	await p.page.waitForTimeout(1500);
	await picture('lock-bar');
	// One order of a worker (3 s each) with the queue locked: workers on and on, at least 6 in 30 s.
	await p.page.waitForTimeout(30000);
	const workers = (await readTrace()).filter((l) => / WATCHN t=GLAInfantryWorker /.test(l)).map((l) => Number(l.match(/ n=(\d+)/)[1]));
	const most = workers.length ? Math.max(...workers) : 0;
	step('workers from one order with the queue locked', { most, last: workers.at(-1) ?? 0 });
	if (most < 6)
		finding(`the locked queue of the command center made ${most} workers in 30 s from one order, not 6 or more`);
	// Garrison Evenly: the six Tunnel Defenders into the three apartments around the click, two in each.
	await until(p, 'the Tunnel Defenders selected (trace)', async () => (await readTrace()).some((l) => / ACTION selectall t=GLAInfantryTunnelDefender /.test(l)), 60);
	await p.page.waitForTimeout(300);
	await picture('garrison-bar');
	await until(p, 'Garrison Evenly clicked (trace)', async () => (await readTrace()).some((l) => / ACTION garrisonat /.test(l)), 60);
	const clicked = (await readTrace()).find((l) => / ACTION garrisonat /.test(l)) ?? '';
	step('Garrison Evenly', { clicked: clicked.slice(0, 200) });
	await p.page.waitForTimeout(8000);
	const houses = {};
	for (const l of await readTrace()) {
		// The most each held: the bot, with money that never runs out and no fog of war, may break them later.
		const m = l.match(/ PASSENGERS id=(\d+) t=StanApartment01 n=(\d+)/);
		if (m)
			houses[m[1]] = Math.max(houses[m[1]] ?? 0, Number(m[2]));
	}
	step('the soldiers in each apartment', houses);
	if (Object.keys(houses).length !== 3 || !Object.values(houses).every((n) => n === 2))
		finding(`Garrison Evenly did not put 2 soldiers into each of the 3 apartments: ${JSON.stringify(houses)} (${clicked.slice(0, 120)})`);
	// Several barracks selected as one: four Rebels ordered, both barracks build (PROGRESS of each with a production).
	await p.page.waitForTimeout(6000);
	const building = new Set();
	for (const l of await readTrace()) {
		const m = l.match(/ PROGRESS .* id=(\d+) t=GLABarracks cp=\S+ pp=(\S+)/);
		if (m && Number(m[2]) > 0)
			building.add(m[1]);
	}
	step('barracks that build from one selection', { barracks: [...building] });
	if (building.size !== 2)
		finding(`four Rebels ordered with both barracks selected, ${building.size} of them built`);
	// Everything seen: the bot's command center, far from the player's start, is drawn without the shroud over it.
	const centers = new Set();
	for (const l of await readTrace()) {
		const m = l.match(/ DRAW id=(\d+) t=(\S*CommandCenter) .* o=0 /);
		if (m)
			centers.add(`${m[2]} ${m[1]}`);
	}
	step('command centers drawn unshrouded', { centers: [...centers] });
	if (centers.size < 2)
		finding(`with the fog of war off, the bot's command center was never drawn unshrouded: ${JSON.stringify([...centers])}`);
	await picture('end-bar');
	writeFileSync(`${out}/tpatch-buttons.trace`, (await readTrace()).join('\n'));
	const t1 = await surrender(p);
	await watchEnd(p, t1, 60);
	await finish([p]);
}

/** The renderer of the settings (PICTURE), as the player picks it: the engine loads again with it. */
async function pickRenderer(p, name) {
	const page = p.page;
	await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click();
	// The sections are on the left; the renderer is under PICTURE.
	await page.getByRole('button', { name: 'PICTURE', exact: true }).first().click();
	const option = page.getByRole('radiogroup', { name: 'Renderer', exact: true }).first().getByRole('radio', { name, exact: true });
	if (!(await option.count())) {
		finding(`${p.name}: the settings offer no renderer "${name}"`);
		return null;
	}
	const t0 = Date.now();
	await option.click();
	step(`${p.name} picked the renderer ${name}`);
	// The engine page loads again: away from ready, then back.
	await until(p, 'the engine reloading for the renderer', () => p.page.evaluate(() =>
		document.querySelector('iframe.engine')?.contentWindow?.commanders?.state !== 'ready'), 30);
	const ready = await until(p, `the engine ready with ${name}`, () => p.page.evaluate(() =>
		document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready'), 180);
	step(`${p.name}: the engine with ${name}`, { seconds: ready, sincePick: (Date.now() - t0) / 1000, seen: await look(p) });
	await page.getByRole('button', { name: 'PLAY', exact: true }).first().click().catch(() => {});
	return ready;
}

/** Two people and a bot in a match; the host surrenders while the guest plays on, sees his own DEFEAT and goes to the
 * lobby (MAIN MENU). For the cases of one who is out of a match the others play on. */
async function outOfMatch() {
	const host = await newPlayer('host');
	const guest = await newPlayer('guest');
	await createRoom(host, 1);
	await joinRoom(guest, `qa ${caseName} host`);
	await startAndShow(host);
	await guest.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
	host.matchId ??= guest.matchId;
	await host.page.waitForTimeout(IDLE);
	const t0 = await surrender(host);
	const own = await watchEnd(host, t0, 60);
	step('the host is out, the guest plays on', { ...own.times, resultText: own.last?.resultText });
	if (!/DEFEAT/.test(own.last?.resultText ?? '') || !/goes on for the others/.test(own.last?.resultText ?? ''))
		finding(`host: his own ending says "${own.last?.resultText}", not DEFEAT while the match goes on`);
	await backToLobby(host);
	return [host, guest];
}

const cases = {
	// The host's quick bots (Room.tsx QuickBots): + Easy and + Hard put one bot each into the first open slots, Fill with
	// bots fills every open slot, Clear bots empties them all; the slots say so after each.
	async 'quick-bots'() {
		const p = await newPlayer('qa');
		const page = p.page;
		await createRoom(p, 0);
		const bots = () => page.locator('[title="Remove the bot"]').count();
		const open = () => page.getByRole('button', { name: '+ Bot' }).count();
		const slots = await open();
		const expect = async (what, wantBots, wantOpen) => {
			for (let i = 0; i < 20 && ((await bots()) !== wantBots || (await open()) !== wantOpen); i++)
				await page.waitForTimeout(250);
			const [b, o] = [await bots(), await open()];
			step(`${what}: ${b} bots, ${o} open slots`);
			if (b !== wantBots || o !== wantOpen)
				finding(`${what}: ${b} bots and ${o} open slots, not ${wantBots} and ${wantOpen}`);
		};
		await page.getByRole('button', { name: '+ Easy', exact: true }).click();
		await expect('+ Easy', 1, slots - 1);
		await page.getByRole('button', { name: '+ Hard', exact: true }).click();
		await expect('+ Hard', 2, slots - 2);
		await page.getByRole('button', { name: 'Fill with bots', exact: true }).click();
		await expect('Fill with bots', slots, 0);
		await shot(p, 'filled');
		if (!(await page.getByRole('button', { name: '+ Easy', exact: true }).isDisabled()))
			finding('+ Easy is not greyed in a full room');
		await page.getByRole('button', { name: 'Clear bots', exact: true }).click();
		await expect('Clear bots', 0, slots);
		await finish([p]);
	},
	// A match whose frame changes size twice: the engine changes its resolution in the match (on the web a reset of the
	// device that makes only the back buffer again, 34773703) and draws the world on. An iPad hung in that change at the
	// start of its matches. The shots before and after are kept.
	async 'resize-match'() {
		const p = await newPlayer('qa');
		const page = p.page;
		await createRoom(p, 1);
		await startAndShow(p);
		await page.waitForTimeout(8000);
		// The log of the page, a <div> a line.
		const logText = async () => await engineFrame(p)?.evaluate(() => Array.from(document.getElementById('log')?.children ?? [])
			.map((line) => line.textContent).join('\n')).catch(() => '') ?? '';
		await shot(p, 'before', true);
		const before = page.viewportSize();
		const sizes = [{ width: Math.round(before.width * 0.8), height: Math.round(before.height * 0.85) }, before];
		for (const [i, size] of sizes.entries()) {
			await page.setViewportSize(size);
			await page.waitForTimeout(12000);
			await shot(p, `after-${i + 1}`, true);
		}
		const lines = (await logText()).split('\n');
		const light = lines.filter((l) => /Device reset: the back buffer only/.test(l)).length;
		const resolutions = lines.filter((l) => /^The resolution is \d+x\d+/.test(l)).slice(-3);
		const draws = lines.filter((l) => /^Frames: [0-9.]+ per second, .*each frame \d+ draws/.test(l)).slice(-2);
		// The two changes of this case: one before them is the size at the start of the match, whose picture has the load of
		// the map in it.
		const longest = lines.map((l) => Number((l.match(/^The longest picture after the resolution took (\d+) ms/) ?? [])[1])).filter((v) => v >= 0).slice(-sizes.length);
		const state = await engineFrame(p)?.evaluate(() => window.commanders?.state).catch(() => null);
		step('the match resized', { light, resolutions, draws, longest, state });
		if (OWN_ENGINE) {
			const size = await engineFrame(p)?.evaluate(() => [innerWidth, innerHeight].join('x')).catch(() => null);
			if (!resolutions.at(-1)?.startsWith(`The resolution is ${size}`) || resolutions.length < 3)
				finding(`the resolution did not follow the page to ${size}: ${resolutions.join(' | ')}`);
			if (longest.length < 2 || Math.max(...longest) > 1500)
				finding(`the picture stood after a change of the size for ${longest.join(', ')} ms`);
		} else if (OWN_RENDERER) {
			const size = await engineFrame(p)?.evaluate(() => [innerWidth, innerHeight].join('x')).catch(() => null);
			if (!resolutions.at(-1)?.startsWith(`The resolution is ${size}`) || resolutions.length < 3)
				finding(`the resolution did not follow the page to ${size}: ${resolutions.join(' | ')}`);
		} else if (light < 1)
			finding(`the resolution did not change in the match with the light reset: ${resolutions.join(' | ')}`);
		if (state !== 'match')
			finding(`the engine is ${state} after the resizes, not in the match`);
		const lastDraws = Number((draws.at(-1)?.match(/each frame (\d+) draws/) ?? [0, 0])[1]);
		if (!OWN_ENGINE && !(lastDraws > 100))
			finding(`after the resizes the world draws ${lastDraws} a frame`);
		await finish([p]);
	},
	// Surrender against a bot, then a second match in the same tab, without a reload.
	async 'bot-surrender'() {
		// Round 2 has the ending of the lobby 3 s late, as on the live site: the results page must wait for it at once
		// (DEFEAT, the running line), never the lobby in between.
		const p = await newPlayer('qa', { delayEnding: true });
		p.matchIds = [];
		for (const round of [1, 2]) {
			const delay = round === 2 ? 3000 : 0;
			await createRoom(p, 1);
			await startAndShow(p);
			p.matchIds.push(p.matchId);
			await p.page.waitForTimeout(IDLE);
			await shot(p, `match${round}`);
			p.endingDelayMs = delay;
			const t0 = await surrender(p);
			const { times, last } = await watchEnd(p, t0, 180);
			p.endingDelayMs = 0;
			await shot(p, `results${round}`);
			const between = await lobbyBetweenSeconds(p, t0);
			const waitAt = await resultsWaitAt(p, t0);
			step(`round ${round}: the ending ${delay / 1000} s late`, { resultsWaitAt: waitAt, lobbyBetween: between, resultsVisible: times.resultsVisible });
			if (times.resultsVisible === null)
				finding(`round ${round}: no visible Results within 180 s after surrender (in page: ${times.resultsInPage}, engine left: ${times.engineLeft}); seen ${JSON.stringify(last)}`);
			else if (times.resultsVisible > 3 + delay / 1000)
				finding(`round ${round}: Results came ${times.resultsVisible.toFixed(1)} s after surrender (the ending ${delay / 1000} s late)`);
			if (times.lobbyBetween !== null || between >= 0.2)
				finding(`round ${round}: the lobby showed between the end and Results: ${between.toFixed(1)} s by the page (polled: ${times.lobbyBetween?.toFixed(1)} s after surrender, Results ${times.resultsVisible?.toFixed(1)} s)`);
			if (delay && waitAt === null)
				finding(`round ${round}: no results page waited for the ending, which came ${delay / 1000} s late`);
			await backToLobby(p);
		}
		await finish([p]);
	},
	// Surrender against a bot, then MAIN MENU at once on the results page that waits, before the lobby's ending came (held
	// 5 s, longer than the live site's 1-3 s): the lobby must not show YOU ARE IN A MATCH, neither before the ending nor
	// after it. bot-surrender waits for Results and leaves through them, where the match was always dropped. A banner
	// that shows is pressed (BACK TO THE GAME), as a player did: the match is over, so it must not end in an error.
	async 'surrender-to-lobby'() {
		const p = await newPlayer('qa', { delayEnding: true });
		await createRoom(p, 1);
		await startAndShow(p);
		p.matchIds = [p.matchId];
		await p.page.waitForTimeout(IDLE);
		p.endingDelayMs = 5000;
		const t0 = await surrender(p);
		const toLobby = p.page.locator('.results-wait').getByRole('button', { name: 'MAIN MENU', exact: true });
		if (await toLobby.waitFor({ timeout: 10000 }).then(() => true).catch(() => false)) {
			await shot(p, 'results-wait');
			await toLobby.click();
			step('MAIN MENU on the results page that waits', { seconds: (Date.now() - t0) / 1000 });
		} else {
			finding(`no results page waited for the ending within 10 s after SURRENDER: ${JSON.stringify(await look(p))}`);
		}
		// Until well after the held ending came: the lobby, without the banner of a match, the results or a notice.
		const notices = new Set();
		let banner = null, results = null, now = null;
		while ((Date.now() - t0) / 1000 < 15) {
			now = await look(p);
			const at = (Date.now() - t0) / 1000;
			if (now.banner && banner === null) {
				banner = at;
				await shot(p, 'banner');
			}
			if (now.resultsVisible && results === null)
				results = at;
			if (now.notice)
				notices.add(now.notice.replace(/\n✕$/, ''));
			await p.page.waitForTimeout(500);
		}
		p.endingDelayMs = 0;
		step('the lobby after the ending', { banner, results, notices: [...notices], last: now });
		if (banner !== null)
			finding(`"YOU ARE IN A MATCH" showed ${banner.toFixed(1)} s after SURRENDER and MAIN MENU on the results page that waited`);
		if (results !== null)
			finding(`the results showed over the lobby ${results.toFixed(1)} s after SURRENDER, after MAIN MENU on the results page that waited`);
		if (notices.size)
			finding(`after MAIN MENU on the results page that waited the page showed the notice "${[...notices].join('" and "')}"`);
		if (!now?.games)
			finding(`no list of games (CREATE LOBBY) after the ending: ${JSON.stringify(now)}`);
		const back = p.page.locator('.banner-rejoin').getByRole('button', { name: 'BACK TO THE GAME', exact: true });
		if (await back.count()) {
			await back.click();
			await p.page.waitForTimeout(3000);
			const after = await look(p);
			step('BACK TO THE GAME on the banner of a match that is over', after);
			if (after.notice)
				finding(`BACK TO THE GAME on a match that is over said "${after.notice.replace(/\n✕$/, '')}"`);
			if (after.banner)
				finding('"YOU ARE IN A MATCH" is still shown after BACK TO THE GAME on a match that is over');
		}
		await finish([p]);
	},
	// TheSuperHackers @feature tedovichka 21/12/2026 A match against a bot saved with Save game of the menu, and its way back: the
	// server writes the save and the button says so, Save and exit ends the match, the SAVES page lists both saves and PLAY
	// none, RESUME of the first makes its room, START THE MATCH plays on, the new game server goes on from the save at its
	// logic frame, and once that match ends with a result SAVES lists nothing.
	async 'save-resume'() {
		const p = await newPlayer('qa');
		const page = p.page;
		await createRoom(p, 1);
		await startAndShow(p);
		p.matchIds = [p.matchId];
		await page.waitForTimeout(IDLE);
		if (!(await menuButton(p, 'Save game'))) {
			finding(`no Save game in the menu of the match: ${JSON.stringify(await look(p))}`);
			await finish([p]);
			return;
		}
		const t0 = Date.now();
		await pressMenu(p, 'Save game');
		const saved = await poll(p, () => saysSaved(p), 20) !== null;
		const savedLine = serverLines(p, /saved the game of logic frame \d+ as save-/).pop() ?? null;
		await shot(p, 'saved');
		step('Save game in the menu', { saved, seconds: (Date.now() - t0) / 1000, log: savedLine });
		if (!saved)
			finding(`the button did not say "Game saved" within 20 s; the server log: ${savedLine ?? 'no save'}`);
		const frame = Number((savedLine?.match(/logic frame (\d+)/) ?? [0, 0])[1]);
		if (!(await menuButton(p, 'Save and exit')))
			finding(`no Save and exit in the menu of the match: ${JSON.stringify(await look(p))}`);
		const tExit = Date.now();
		await pressMenu(p, 'Save and exit');
		await watchEnd(p, tExit, 60);
		await backToLobby(p);
		const onPlay = await page.locator('.games:not(.saves) .list-row', { hasText: 'Saved game' }).count();
		if (onPlay > 0)
			finding(`the PLAY page lists ${onPlay} saved games: they belong on the SAVES page`);
		// The newest first: the save of Save and exit, then the one of Save game.
		const row = await openSaves(page, 1);
		if (!row) {
			finding(`the SAVES page does not list both saves after Save and exit: ${JSON.stringify(await look(p))}`);
			await finish([p]);
			return;
		}
		await shot(p, 'saved-games');
		await row.click();
		await page.getByRole('button', { name: 'RESUME', exact: true }).click();
		await startAndShow(p);
		p.matchIds.push(p.matchId);
		await page.waitForTimeout(IDLE);
		const loaded = serverLines(p, /loaded the saved game .* of logic frame \d+/).pop() ?? null;
		const notes = serverLines(p, /the load could not put back/).pop() ?? null;
		await shot(p, 'resumed');
		step('the match of the save', { loaded, notes, savedFrame: frame });
		if (loaded === null)
			finding('the match of RESUME did not load the save: its server log has no "loaded the saved game"');
		else if (frame > 0 && !loaded.includes(`logic frame ${frame} `))
			finding(`the match of RESUME went on at another frame than the save of frame ${frame}: ${loaded}`);
		if (notes !== null)
			finding(`the load could not put everything back: ${notes}`);
		await watchEnd(p, await surrender(p), 60);
		await backToLobby(p);
		const left = await savesLeft(page);
		step('SAVES after the match of the save ended', { left });
		if (left > 0)
			finding(`the match of RESUME ended with a result, yet SAVES still lists ${left} saves of it or of the match before`);
		await finish([p]);
	},
	// What a player explored and his groups of Ctrl and a number, in the game of his save and after a reload of the page
	// (29/12: the explored map was black again and the groups were empty, since only the server had them): see saveVision.
	// Tournament Desert, whose map is explored from the start: the barracks of the bot that a Humvee saw stays in the fog.
	async 'save-vision'() {
		await saveVision('tournament-desert', {}, (now) => now.inFog > 0);
	},
	// The same after the scenario's "shroud" (the script action MAP_SHROUD_ALL): the map is in the shroud but for what the
	// units of the player explored since.
	async 'save-vision-shroud'() {
		await saveVision('tournament-desert', {}, (now) => now.fog > 0 && now.shroud > now.cells * 0.3);
	},
	// A room with the fog of war off, on a map whose scripts switch its border as the game starts, which put all of it in the
	// shroud: nothing of it is in the shroud or in the fog.
	async 'save-vision-off'() {
		await saveVision(BORDER_MAP, { 'FOG OF WAR': 'Off' }, (now) => now.border !== 0 && now.shroud === 0 && now.fog === 0);
	},
	// A person against a bot whose tab closes for good: the match waits RejoinWindowSeconds, then ends as saved, and SAVES
	// lists it. RESUME plays on; he pauses, his tab closes, and he starts another match instead: the paused one ends as saved
	// at once.
	async 'solo-away'() {
		const p = await newPlayer('qa');
		const page = p.page;
		// An easy bot: a hard one may beat a player who does nothing within the minute, and a lost match is not saved.
		const againstEasy = async () => {
			await createRoom(p, 0);
			await page.getByRole('button', { name: '+ Easy', exact: true }).click();
			await page.waitForTimeout(600);
		};
		// A page opened anew during a match asks CONTINUE HERE (ActiveClients); one that loads again is the same client.
		const comeBack = async (again = false) => {
			await (again ? page.reload() : page.goto(`${base}/app/`));
			if (await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false))
				await page.setInputFiles('input[type=file]', ZH);
			// The results of a match which ended while he was away (SAVED) come first.
			const saves = page.getByRole('button', { name: 'SAVES', exact: true }).first();
			const results = page.getByRole('button', { name: 'MAIN MENU', exact: true });
			// The lobby may hear of the end a moment after the server's log says it.
			const here = page.getByRole('button', { name: 'CONTINUE HERE', exact: true });
			await saves.or(results).or(here).first().waitFor({ timeout: 90000 });
			await page.waitForTimeout(2000);
			if (await here.count()) {
				step('the match still runs for the lobby: CONTINUE HERE');
				await here.click();
				// The page that he takes over has no folder yet.
				const folder = page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true });
				await saves.or(results).or(folder).first().waitFor({ timeout: 60000 });
				if (await folder.count()) {
					await page.setInputFiles('input[type=file]', ZH);
					await saves.or(results).first().waitFor({ timeout: 60000 });
				}
				await page.waitForTimeout(2000);
			}
			if (await results.count()) {
				step('the results on the way back', { text: (await look(p)).resultText });
				await results.click();
			}
			await saves.waitFor({ timeout: 30000 });
		};
		await againstEasy();
		await startAndShow(p);
		p.matchIds = [p.matchId];
		// A match of less than a minute is not worth a save (SOLO_SAVE_WORTH_SECONDS of the server).
		await page.waitForTimeout(66000);
		await page.goto('about:blank');
		step('the tab is gone');
		const saved = await until(p, 'the match without its player ends as saved', async () => serverLines(p, /the match ends as saved in save-\d+/).length > 0, 40 + timer(p, 'rejoinWindowSeconds'));
		step('the match of the gone player', { seconds: saved, log: serverLines(p, /ends as saved|leaves the match|did not come back/) });
		await comeBack();
		const row = await openSaves(page);
		await shot(p, 'saves');
		if (!row) {
			finding(`SAVES lists no saved game of the match whose player went away: ${JSON.stringify(await look(p))}`);
			await finish([p]);
			return;
		}
		await row.click();
		await page.getByRole('button', { name: 'RESUME', exact: true }).click();
		await startAndShow(p);
		p.matchIds.push(p.matchId);
		await page.waitForTimeout(IDLE);
		// The menu of the game holds the match by itself.
		if (OWN_ENGINE)
			await menuButton(p, 'Save game');
		else
			await askPause(p);
		await page.waitForTimeout(2000);
		await shot(p, 'paused');
		await comeBack(true);
		// Until the game server misses his game and its next status says so, the lobby refuses him another room (in_match).
		await until(p, 'the paused match misses its player', async () => serverLines(p, /lost the connection during the pause of the solo match/).length > 0, 30);
		await page.waitForTimeout(4000);
		step('the lobby during the paused match', await look(p));
		const held = p.matchId;
		await againstEasy();
		await startAndShow(p);
		const anew = p.matchId;
		p.matchId = held;
		const ended = await until(p, 'the paused match ends as saved', async () => serverLines(p, /the match ends as saved in save-\d+/).length > 0, 20);
		step('the paused match after the start of another', { seconds: ended, log: serverLines(p, /starts another match|ends as saved/) });
		if (serverLines(p, /starts another match/).length === 0)
			finding('the paused match did not hear that its player started another one');
		p.matchId = anew;
		p.matchIds.push(anew);
		await watchEnd(p, await surrender(p), 60);
		await backToLobby(p);
		const kept = await savesLeft(page);
		await shot(p, 'saves-after');
		step('the saves after the third match', { kept });
		if (kept !== 2)
			finding(`SAVES lists ${kept} saves after two matches ended as saved and a third was surrendered, not 2`);
		await finish([p]);
	},
	// Save and exit of the menu against a bot: the one person is every player, so his vote ends the match as saved at once.
	// Results say SAVED, the SAVES page lists the save, RESUME plays on from its frame, and once that match ends with a result
	// SAVES lists nothing.
	async 'save-exit'() {
		const p = await newPlayer('qa');
		const page = p.page;
		await createRoom(p, 1);
		await startAndShow(p);
		p.matchIds = [p.matchId];
		await page.waitForTimeout(IDLE);
		if (!(await menuButton(p, 'Save and exit'))) {
			finding(`no Save and exit in the menu of the match: ${JSON.stringify(await look(p))}`);
			await finish([p]);
			return;
		}
		const t0 = Date.now();
		await pressMenu(p, 'Save and exit');
		const { times } = await watchEnd(p, t0, 60);
		const endLine = serverLines(p, /the match ends as saved in save-\d+/).pop() ?? null;
		const title = await page.getByText('SAVED', { exact: true }).first().isVisible().catch(() => false);
		await shot(p, 'results');
		step('Save and exit in the menu', { seconds: times.resultsVisible, saved: title, log: endLine });
		if (endLine === null)
			finding('the server did not end the match as saved: its log has no "the match ends as saved"');
		if (!title)
			finding('the Results of the match do not say SAVED');
		const frame = Number((serverLines(p, /saved the game of logic frame \d+ as save-/).pop()?.match(/logic frame (\d+)/) ?? [0, 0])[1]);
		await backToLobby(p);
		const row = await openSaves(page);
		if (!row) {
			finding(`the SAVES page lists no saved game after save and exit: ${JSON.stringify(await look(p))}`);
			await finish([p]);
			return;
		}
		await row.click();
		await page.getByRole('button', { name: 'RESUME', exact: true }).click();
		await startAndShow(p);
		p.matchIds.push(p.matchId);
		await page.waitForTimeout(IDLE);
		const loaded = serverLines(p, /loaded the saved game .* of logic frame \d+/).pop() ?? null;
		step('the match of the save', { loaded, savedFrame: frame });
		if (loaded === null)
			finding('the match of RESUME did not load the save of save and exit');
		else if (frame > 0 && !loaded.includes(`logic frame ${frame} `))
			finding(`the match of RESUME went on at another frame than the save of frame ${frame}: ${loaded}`);
		await watchEnd(p, await surrender(p), 60);
		await backToLobby(p);
		const left = await savesLeft(page);
		step('SAVES after the match of the save ended', { left });
		if (left > 0)
			finding(`the match of RESUME ended with a result, yet SAVES still lists ${left} saves of it or of the match before`);
		await finish([p]);
	},
	// The scenario leaves the player with nothing: a defeat at once. The player presses nothing.
	async 'bot-lose'() {
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		const t0 = Date.now();
		const { times, last } = await watchEnd(p, t0, 240);
		await shot(p, 'results');
		if (times.resultsVisible === null)
			finding(`defeat: no visible Results within 240 s after the match showed (in page: ${times.resultsInPage}, engine left: ${times.engineLeft}); seen ${JSON.stringify(last)}`);
		else if (times.resultsVisible > END_SHOW_S + 5)
			finding(`defeat: Results came ${times.resultsVisible.toFixed(1)} s after the match showed`);
		else if (times.resultsVisible < 5)
			finding(`defeat: Results came ${times.resultsVisible.toFixed(1)} s after the match showed, before the end of the game could show`);
		const between = await lobbyBetweenSeconds(p, t0);
		if (times.lobbyBetween !== null || between >= 0.2)
			finding(`defeat: the lobby showed ${between.toFixed(1)} s between the end (${times.engineLeft?.toFixed(1)} s) and Results (${times.resultsVisible?.toFixed(1)} s)`);
		await backToLobby(p);
		await finish([p]);
	},
	// The chat line over the game on Enter (eed4006): it opens, sends, closes, and the game goes on under it.
	async 'chat-line'() {
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		await p.page.waitForTimeout(IDLE);
		const text = 'qa line ' + Math.floor(Math.random() * 1000);
		if (await chatLine(p, text)) {
			const now = await look(p);
			if (now.engine?.state !== 'match' || now.frame !== 'match')
				finding(`after the chat line the game is not on: ${JSON.stringify(now)}`);
			if (!(await matchChatHas(p, text)))
				finding(`the line "${text}" is not in the chat of the match`);
		}
		await shot(p, 'chat');
		const t0 = await surrender(p);
		await watchEnd(p, t0, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// The checks of the room (756521d): a guest whose probe cannot get through cannot be ready, the host sees
	// "Cannot play" and cannot start; once it gets through (the check comes every minute) the match can start.
	async 'room-checks'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest', { blockProbe: true });
		await createRoom(host, 0);
		const room = `qa ${caseName} host`;
		await joinRoom(guest, room, false);
		await guest.page.waitForTimeout(5000);
		const guestSees = await visible(guest, 'This browser cannot play yet');
		const readyDisabled = await guest.page.getByRole('button', { name: 'READY', exact: true }).isDisabled({ timeout: 1000 }).catch(() => null);
		const hostSees = await visible(host, 'Cannot play');
		const startDisabled = await host.page.getByRole('button', { name: 'START THE MATCH', exact: true }).isDisabled({ timeout: 1000 }).catch(() => null);
		step('with the probe of the guest blocked', { guestSees, readyDisabled, hostSees, startDisabled });
		await shot(guest, 'blocked');
		await shot(host, 'blocked');
		if (!guestSees)
			finding('the guest whose probe is blocked sees no "This browser cannot play yet"');
		if (readyDisabled !== true)
			finding('the guest whose probe is blocked can press READY');
		if (!hostSees)
			finding('the host does not see "Cannot play" for the blocked guest');
		if (startDisabled !== true)
			finding('the host can press START with a guest who cannot play');
		guest.probeBlocked = false;
		const cleared = await until(guest, 'the check passing once the probe gets through', async () => !(await visible(guest, 'This browser cannot play yet'))
			&& !(await guest.page.getByRole('button', { name: 'READY', exact: true }).isDisabled({ timeout: 1000 })), 90);
		step('the probe gets through again', { seconds: cleared });
		if (cleared !== null) {
			await setReady(guest);
			await startAndShow(host);
			await guest.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
			step('both see the match');
			const t0 = await surrender(guest);
			await watchEnd(guest, t0, 60);
			await watchEnd(host, t0, 60);
			await backToLobby(guest);
			await backToLobby(host);
		}
		await finish([host, guest]);
	},
	// Three people, no match: the host kicks a guest, who comes again, then bans him: he comes into no room of the host, his
	// chat goes from the host's page and does not come, the list on the page of the chat has him, and UNBAN takes it all back.
	async 'kick-ban'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		const third = await newPlayer('third');
		const open = (p, name) => p.page.getByRole('button', { name, exact: true }).click();
		const say = async (p, text) => {
			await p.page.locator('.chat-main input').fill(text);
			await p.page.locator('.chat-main input').press('Enter');
			await until(p, `the own line "${text}"`, () => visible(p, text), 10);
		};
		const hears = (p, text) => p.page.locator('.chat-main .chat-line', { hasText: text }).count().then((n) => n > 0);
		const row = (p, who) => p.page.locator('.slot-row', { hasText: who.login });
		const inRoom = async (p) => (await p.page.locator('.room').count()) > 0;
		const notice = (p) => p.page.locator('.notice').first().innerText({ timeout: 1000 }).catch(() => '');
		/** JOIN THE ROOM of a room by its name; what the page says when it does not let him in. */
		const join = async (p, room) => {
			if (await p.page.locator('.notice button').count())
				await p.page.locator('.notice button').click();
			await p.page.locator('.list-row', { hasText: room }).first().click();
			await p.page.getByRole('button', { name: 'JOIN THE ROOM', exact: true }).click();
			await poll(p, async () => (await inRoom(p)) || /banned/.test(await notice(p)), 10);
			return { in: await inRoom(p), notice: await notice(p) };
		};
		const before = `before ${Math.floor(Math.random() * 1e6)}`, during = `during ${Math.floor(Math.random() * 1e6)}`;
		await open(host, 'CHAT');
		await open(guest, 'CHAT');
		await say(guest, before);
		await until(host, "the guest's line before the ban", () => hears(host, before), 10);
		await open(guest, 'PLAY');

		await createRoom(host, 0, 'China', 'twilight-flame');
		const room = `qa ${caseName} host`;
		for (const p of [guest, third]) {
			await until(p, 'the room in the list', async () => (await p.page.locator('.list-row', { hasText: room }).count()) > 0, 10);
			await join(p, room);
		}
		await until(host, 'both guests in the room', async () => (await row(host, guest).count()) > 0 && (await row(host, third).count()) > 0, 10);
		const buttons = async (p) => p.page.locator('.slot-row').evaluateAll((rows) => rows.map((r) => r.querySelectorAll('.slot-out button').length));
		const seen = { host: await buttons(host), guest: await buttons(guest) };
		step('KICK and BAN beside the players', seen);
		if (seen.host.join() !== '0,2,2,0,0,0,0,0' || seen.guest.some((n) => n))
			finding(`the buttons beside the players: ${JSON.stringify(seen)}, not two beside each guest on the host's page alone`);

		// The row holds them at the size of a computer, of a phone upright and of one held sideways, with the longest words of the languages.
		for (const [width, height] of [[1920, 1080], [1280, 720], [820, 1180], [390, 844], [844, 390]]) {
			await host.page.setViewportSize({ width, height });
			await host.page.waitForTimeout(400);
			for (const words of [['KICK', 'BAN'], ['EXPULSAR', 'YASAKLA']]) {
				const fit = await host.page.evaluate(([login, kick, ban]) => {
					const row = [...document.querySelectorAll('.slot-row')].find((r) => r.innerText.includes(login));
					const [k, b] = row.querySelectorAll('.slot-out button');
					k.querySelector('span').textContent = kick;
					b.querySelector('span').textContent = ban;
					const cell = row.children[1].getBoundingClientRect(), last = b.getBoundingClientRect(), name = row.querySelector('.semibold');
					return { overflow: Math.round(last.right - cell.right), nameShown: Math.round(name.clientWidth), nameWhole: name.scrollWidth, height: Math.round(last.height) };
				}, [guest.login, ...words]);
				step(`the row at ${width}x${height} with ${words.join(' and ')}`, fit);
				await shot(host, `room-${width}x${height}-${words[1]}`);
				if (fit.overflow > 0 || fit.nameShown < Math.min(60, fit.nameWhole))
					finding(`at ${width}x${height} the row of a player does not hold ${words.join(' and ')}: ${JSON.stringify(fit)}`);
			}
		}
		await host.page.setViewportSize({ width: 1280, height: 720 });
		await host.page.evaluate(([login]) => {
			const row = [...document.querySelectorAll('.slot-row')].find((r) => r.innerText.includes(login));
			const [k, b] = row.querySelectorAll('.slot-out button');
			k.querySelector('span').textContent = 'KICK';
			b.querySelector('span').textContent = 'BAN';
		}, [guest.login]);

		await row(host, guest).getByRole('button', { name: 'KICK', exact: true }).click();
		await until(guest, 'the way out after KICK', async () => !(await inRoom(guest)), 10);
		const kicked = await notice(guest);
		step('kicked', { notice: kicked, thirdStays: await inRoom(third) });
		await shot(guest, 'kicked');
		if (!kicked.includes(`The host removed you from the room “${room}”.`) || !(await inRoom(third)))
			finding(`after KICK the guest's page says "${kicked}"`);
		const again = await join(guest, room);
		if (!again.in)
			finding(`the kicked guest does not come in again: ${again.notice}`);

		await until(host, 'the guest back in the room', async () => (await row(host, guest).count()) > 0, 10);
		await row(host, guest).getByRole('button', { name: 'BAN', exact: true }).click();
		await until(guest, 'the way out after BAN', async () => !(await inRoom(guest)), 10);
		const banned = await notice(guest);
		const refused = await join(guest, room);
		step('banned', { notice: banned, refused });
		await shot(guest, 'banned');
		if (!banned.includes(`The host of the room “${room}” banned you.`) || refused.in || !refused.notice.includes('The host banned you.'))
			finding(`after BAN the guest's page says "${banned}", and on JOIN ${JSON.stringify(refused)}`);

		// The chat of the lobby and the list of the bans.
		await host.page.locator('.room-head button').first().click();
		await third.page.locator('.room-head button').first().click();
		for (const p of [host, guest, third])
			await open(p, 'CHAT');
		await say(guest, during);
		await until(third, "the banned guest's line on the page of another one", () => hears(third, during), 10);
		await host.page.waitForTimeout(1000);
		const bansButton = host.page.locator('.btn.bans');
		const rows = host.page.locator('.ban-dialog .ban-row');
		const search = host.page.locator('.ban-dialog input');
		const openBans = async () => {
			await bansButton.click();
			await host.page.locator('.ban-dialog').waitFor({ timeout: 5000 });
		};
		const inChat = { before: await hears(host, before), during: await hears(host, during), button: await bansButton.innerText() };
		await openBans();
		inChat.list = await rows.allInnerTexts();
		step("the host's page of the chat and the window of the bans", inChat);
		await shot(host, 'bans-one');
		if (inChat.before || inChat.during || !/1$/.test(inChat.button) || inChat.list.length !== 1 || !inChat.list[0].includes(guest.login))
			finding(`the host's page of the chat with the ban: ${JSON.stringify(inChat)}`);
		await host.page.keyboard.press('Escape');
		if (await host.page.locator('.ban-dialog').count() || !(await bansButton.count()))
			finding('Esc does not close the window of the bans and stay on the page of the chat');

		// Many bans: 49 more, the longest names among them, put in the database of the stand, which the lobby reads as it starts.
		const said = execFileSync('distrobox-host-exec', ['python3', '-I', '-c', `
import sqlite3, sys, uuid
db = sqlite3.connect(sys.argv[1] + '/data/lobby.db', timeout=10)
owner = db.execute('select UserId from Bans where Login = ?', (sys.argv[2],)).fetchone()[0]
for n in range(1, 50):
    login = f'WWWWWWWWWWWWWW{n:02}' if n % 10 == 0 else f'Troll_{n:02}'
    db.execute('insert into Bans (UserId, BannedId, Login, At) values (?, ?, ?, ?)', (owner, str(uuid.uuid4()).upper(), login, f'2026-11-{1 + n % 28:02} 12:00:00'))
db.commit()
print(db.execute('select count(*) from Bans where UserId = ?', (owner,)).fetchone()[0])
`, process.env.QA_STAND, guest.login]).toString().trim();
		execFileSync('distrobox-host-exec', ['bash', process.env.QA_RESTART_LOBBY, process.env.QA_STAND, new URL(base).port]);
		await until(host, '50 bans on the button', async () => /50$/.test(await bansButton.innerText()), 30);
		const after = `after ${Math.floor(Math.random() * 1e6)}`;
		await until(guest, 'the lobby again', () => visible(guest, 'ONLINE'), 20);
		await say(guest, after);
		await shot(host, 'chat-50');
		for (const [width, height] of [[390, 844], [844, 390]]) {
			await host.page.setViewportSize({ width, height });
			await bansButton.scrollIntoViewIfNeeded();
			await shot(host, `chat-50-${width}x${height}`);
			const word = await bansButton.locator('span').first().evaluate((e) => ({ shown: e.clientWidth, whole: e.scrollWidth }));
			if (word.shown < word.whole)
				finding(`at ${width}x${height} the button of the bans cuts its word: ${JSON.stringify(word)}`);
		}
		await openBans();
		const list = host.page.locator('.ban-list');
		for (const [width, height] of [[1280, 720], [820, 1180], [390, 844], [844, 390]]) {
			await host.page.setViewportSize({ width, height });
			await host.page.waitForTimeout(300);
			await list.evaluate((e) => e.scrollTo({ top: 0 }));
			const head = await host.page.locator('.ban-dialog .map-head').evaluate((e) => ['.h3', '.map-close'].map((c) => e.querySelector(c).getBoundingClientRect()).map((b) => Math.round(b.top + b.height / 2)));
			if (Math.abs(head[0] - head[1]) > 6)
				finding(`at ${width}x${height} CLOSE is not in the line of the title: ${head}`);
			await shot(host, `bans-50-${width}x${height}`);
			const top = await list.evaluate((e) => ({ rows: e.children.length, high: e.clientHeight, whole: e.scrollHeight,
				cut: [...e.querySelectorAll('.ban-row > span')].filter((n) => n.clientWidth < n.scrollWidth).length }));
			await rows.last().getByRole('button').scrollIntoViewIfNeeded();
			const box = await rows.last().getByRole('button').boundingBox();
			const dialog = await host.page.locator('.ban-dialog').boundingBox();
			step(`50 bans at ${width}x${height}`, { ...top, last: box, dialog });
			if (top.rows !== 50 || top.high < 150 || top.whole <= top.high || top.cut)
				finding(`at ${width}x${height} the window of the bans does not show 50 in a list that scrolls, or cuts names: ${JSON.stringify(top)}`);
			if (dialog.x < 0 || dialog.y < 0 || dialog.x + dialog.width > width || dialog.y + dialog.height > height || !box || box.y + box.height > dialog.y + dialog.height)
				finding(`at ${width}x${height} the window of the bans or its last row is out of the page: ${JSON.stringify({ dialog, box })}`);
		}
		await host.page.setViewportSize({ width: 1280, height: 720 });
		await search.fill('troll_1');
		const some = await rows.allInnerTexts();
		await shot(host, 'bans-search');
		await search.fill('nobody has this name');
		const none = await host.page.locator('.ban-list').innerText();
		step('the search', { inDatabase: said, some: some.length, none });
		if (some.length !== 9 || some.some((r) => !r.includes('Troll_1')) || none !== 'No player matches')
			finding(`the search of the bans: ${JSON.stringify({ some, none })}`);
		// The page loaded again has the bans too.
		await host.page.reload();
		if (await host.page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 10000 }).then(() => true).catch(() => false))
			await host.page.setInputFiles('input[type=file]', ZH);
		await host.page.getByRole('button', { name: 'CHAT', exact: true }).waitFor({ timeout: 60000 });
		await open(host, 'CHAT');
		await until(host, 'the bans after a reload', async () => /50$/.test(await bansButton.innerText()), 10);
		if (await hears(host, after))
			finding("the host reads the banned guest's lines after a reload");
		await openBans();
		await search.fill(guest.login.toUpperCase());
		await rows.getByRole('button', { name: 'Unban', exact: true }).click();
		await until(host, 'the list without the guest', async () => (await rows.count()) === 0 && /49$/.test(await host.page.locator('.ban-dialog .h3').innerText()), 10);
		await host.page.locator('.ban-dialog').getByRole('button', { name: 'CLOSE', exact: true }).click();
		// The lobby keeps the talk of a channel until it starts again: what the guest said since then comes back.
		await until(host, "the guest's lines once the ban is gone", () => hears(host, after), 10);
		await createRoom(host, 0, 'China', 'twilight-flame');
		await open(guest, 'PLAY');
		await until(guest, 'the new room in the list', async () => (await guest.page.locator('.list-row', { hasText: room }).count()) > 0, 10);
		const last = await join(guest, room);
		step('after Unban', last);
		if (!last.in)
			finding(`the guest does not come in after Unban: ${last.notice}`);
		await finish([host, guest, third]);
	},
	// Two people: one surrenders and the other plays on; the one left wins alone.
	async 'two-surrender'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		await startAndShow(host);
		await guest.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
		await host.page.waitForTimeout(IDLE);
		const t0 = await surrender(guest);
		const g = await watchEnd(guest, t0, 60);
		const h = await watchEnd(host, t0, 180);
		// The server ends the match 10 s after its result, which a stand at four times the real time makes 2.5 s; the cases of
		// a mod play in real time.
		const ending = OWN_ENGINE || OWN_RENDERER ? 10 : 0;
		if (g.times.resultsVisible === null || g.times.resultsVisible > 3 + ending)
			finding(`the guest who surrendered saw Results after ${g.times.resultsVisible} s`);
		if (h.times.resultsVisible === null || h.times.resultsVisible > 10 + ending)
			finding(`the host left alone saw Results after ${h.times.resultsVisible} s: ${JSON.stringify(h.last)}`);
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// Two people: the guest closes his tab. The host waits for him, then kicks him (one vote is the majority alone).
	async 'two-close-tab'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		await startAndShow(host);
		await guest.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
		await host.page.waitForTimeout(IDLE);
		const t0 = Date.now();
		await guest.page.close();
		step('the guest closed his tab');
		const waiting = await until(host, 'the waiting page for the gone guest', () => visible(host, 'lost the connection'), 60);
		step('the host sees the guest gone', { seconds: waiting });
		await shot(host, 'waiting');
		if (waiting !== null) {
			const kick = host.page.getByRole('button', { name: /^Kick/ }).first();
			await kick.click();
			step('the host votes to kick');
			const h = await watchEnd(host, t0, 120);
			if (h.times.resultsVisible === null)
				finding(`the host saw no Results after kicking the guest who closed his tab: ${JSON.stringify(h.last)}`);
		}
		await backToLobby(host);
		await finish([host]);
	},
	// Two people: the guest reloads his page in the match and comes back to it.
	async 'two-reload'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		await startAndShow(host);
		await guest.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
		await host.page.waitForTimeout(IDLE);
		const t0 = Date.now();
		await guest.page.reload();
		step('the guest reloaded his page');
		// The page needs the game folder again (or its kept copy); then the banner of the match.
		const gate = await guest.page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
		if (gate)
			await guest.page.setInputFiles('input[type=file]', ZH);
		const back = await until(guest, 'BACK TO THE GAME after the reload', () => guest.page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first().isVisible(), 180);
		const hostWaits = await visible(host, 'lost the connection');
		step('after the reload', { backSeconds: back, folderAgain: gate, hostSeesWaiting: hostWaits });
		await shot(guest, 'banner');
		if (back !== null) {
			await guest.page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first().click();
			const shown = await until(guest, 'the match again after BACK TO THE GAME', () => guest.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true), 180);
			step('the guest is back in the match', { seconds: shown, sinceReload: (Date.now() - t0) / 1000 });
			const hostOn = await until(host, 'the host playing on, no waiting page', async () => !(await visible(host, 'lost the connection')), 60);
			step('the host plays on', { seconds: hostOn });
			await shot(guest, 'back');
			const t1 = await surrender(guest);
			await watchEnd(guest, t1, 60);
			await watchEnd(host, t1, 180);
		}
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// Two people: a pause asked and agreed, a line of chat during it, then the resume.
	async 'two-pause'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		await startAndShow(host);
		await guest.page.waitForFunction(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true, null, { timeout: 60000 });
		await host.page.waitForTimeout(IDLE);
		await askPause(host);
		const asked = Date.now();
		step('the host asks for a pause');
		// The asker sees "You asked for a pause", the other "<name> asks for a pause" with AGREE, floating over the game
		// without the menu; the host closes his menu, and his strip must stay.
		const hostStrip = await until(host, 'the strip "You asked for a pause" at the host', () => visible(host, 'You asked for a pause'), 10);
		const hostMenu = await visible(host, 'MATCH MENU');
		if (hostMenu)
			await host.page.keyboard.press('Escape');
		const guestStrip = await until(guest, 'the strip "asks for a pause" at the guest, without the menu', () => visible(guest, 'asks for a pause'), 10);
		const agree = guest.page.getByRole('button', { name: 'AGREE', exact: true });
		const asks = await until(guest, 'AGREE at the guest, without the menu', () => agree.isVisible(), 10);
		await shot(host, 'asked');
		await shot(guest, 'asked');
		step('the strips after the request', { hostStrip, guestStrip, agree: asks, sinceAsked: (Date.now() - asked) / 1000,
			hostMenuAfterRequest: hostMenu, hostWithoutMenu: await visible(host, 'You asked for a pause'), guestMenuOpen: await visible(guest, 'MATCH MENU') });
		if (!(await visible(host, 'You asked for a pause')))
			finding('the host\'s strip "You asked for a pause" went away when he closed the menu');
		if (asks !== null) {
			await agree.click();
			step('the guest agrees');
		}
		const paused = await until(host, 'the page of the pause', () => visible(host, 'The game is paused'), 30);
		await shot(host, 'paused');
		await shot(guest, 'paused');
		if (paused !== null) {
			// Chat during the pause, from the chat page of the pause screen (Enter), then the resume.
			const text = 'qa pause line ' + Math.floor(Math.random() * 1000);
			await host.page.keyboard.press('Enter');
			const field = host.page.locator('input.input.grow').first();
			if (await field.waitFor({ timeout: 5000 }).then(() => true).catch(() => false)) {
				await field.fill(text);
				await field.press('Enter');
				step('the host wrote during the pause');
				const got = await until(guest, 'the line of the pause at the guest', () => visible(guest, text), 15);
				if (got === null)
					finding('a line of chat written during the pause did not reach the other player');
			} else {
				finding('Enter on the pause screen opened no chat field');
			}
			// Resume, voted by both.
			const tResume = Date.now();
			for (const p of [guest, host]) {
				const resume = p.page.getByRole('button', { name: /^Resume/ }).first();
				if (!(await visible(p, 'The game is paused')))
					continue;
				if (await resume.isVisible().catch(() => false)) {
					await resume.click();
					step(`${p.name} votes to resume`, { button: await resume.innerText({ timeout: 1000 }).catch(() => '') });
				} else {
					finding(`${p.name}: no Resume on the pause screen`);
				}
			}
			const resumed = await until(host, 'the end of the pause', async () => !(await visible(host, 'The game is paused')), 75);
			const guestResumed = await until(guest, 'the end of the pause at the guest', async () => !(await visible(guest, 'The game is paused')), 15);
			step('the pause ended', { host: resumed, guest: guestResumed, sinceResume: (Date.now() - tResume) / 1000, hostSeen: await look(host), guestSeen: await look(guest) });
		}
		const t0 = await surrender(guest);
		await watchEnd(guest, t0, 60);
		await watchEnd(host, t0, 180);
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// Two people: the host leaves his room before the start. The guest must not be left in a dead room.
	async 'host-leaves'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		await host.page.getByRole('button', { name: 'Leave the room', exact: false }).first().click();
		step('the host left his room');
		await guest.page.waitForTimeout(5000);
		const now = await look(guest);
		const inRoom = await guest.page.getByRole('button', { name: /READY/ }).count() > 0;
		step('the guest after the host left', { ...now, inRoom });
		await shot(guest, 'after');
		if (inRoom) {
			const canStart = await guest.page.getByRole('button', { name: 'START THE MATCH', exact: true }).count() > 0;
			step('the guest is in the room still', { canStart });
		}
		// The guest can make a room and play a match afterwards.
		await guest.page.getByRole('button', { name: 'Leave the room', exact: false }).first().click().catch(() => {});
		await createRoom(guest, 1);
		await startAndShow(guest);
		const t0 = await surrender(guest);
		await watchEnd(guest, t0, 60);
		await backToLobby(guest);
		await finish([host, guest]);
	},
	// The network of the player cut for 25 s in a match against a bot, by the proxy of run-qa.sh (net-proxy.mjs) that
	// all of his page goes through: stalled (nothing goes through, the connections stay) or dropped (every connection
	// cut, new ones refused). The engine loses its server, and the page must take the player back into the match by
	// itself once the network is back (connectionLost, rejoin).
	async 'network-stall'() { await networkCut('stall'); },
	async 'network-drop'() { await networkCut('drop'); },
	// The server of the match dies in the middle of it (SIGKILL): the player must get a result, not a stuck screen,
	// and a new match must start.
	async 'server-dies'() {
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		await p.page.waitForTimeout(IDLE);
		const id = String(p.matchId).replace(/-/g, '');
		const t0 = Date.now();
		try {
			// The server is a child of the lobby's game server host, on the host: found and killed there by kill-match.sh.
			const said = execFileSync('distrobox-host-exec', ['bash', process.env.QA_KILL_MATCH || `${out}/../../../qa-tool/kill-match.sh`, id, process.env.QA_STAND]).toString().trim();
			step('the server of the match was killed', { id, said });
		} catch (error) {
			finding(`the server of match ${id} could not be killed: ${error.message.split('\n')[0]}`);
		}
		const notices = new Set();
		const end = await (async () => {
			const times = { engineLeft: null, resultsVisible: null };
			let last = null;
			while ((Date.now() - t0) / 1000 < 120) {
				const now = await look(p);
				const at = (Date.now() - t0) / 1000;
				if (now.notice)
					notices.add(now.notice.replace(/\n✕$/, ''));
				if (times.engineLeft === null && now.engine && now.engine.state !== 'match')
					times.engineLeft = at;
				last = now;
				if (now.resultsVisible) {
					times.resultsVisible = at;
					break;
				}
				await p.page.waitForTimeout(500);
			}
			return { times, last };
		})();
		step('after the server died', { ...end.times, notices: [...notices], seen: end.last });
		await shot(p, 'results');
		await clientLog(p, 'server-died');
		if (end.times.resultsVisible === null)
			finding(`the server died: no Results within 120 s (engine left: ${end.times.engineLeft}); seen ${JSON.stringify(end.last)}`);
		else if (!/NO RESULT/.test(end.last.resultText))
			finding(`the server died: Results says "${end.last.resultText}", not NO RESULT`);
		await backToLobby(p);
		await createRoom(p, 1);
		await startAndShow(p);
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// The renderer: WebGPU by default where the browser draws with it, so the first match plays
	// on it as the page comes; then WebGL 2 picked in the settings, the engine loads again with it, and a match on it.
	async 'renderer-change'() {
		const p = await newPlayer('qa');
		const draws = () => engineFrame(p)?.evaluate(() => `${window.commanders?.renderer ?? ''}${window.commanders?.webGpuFailure
			? ` (WebGPU: ${window.commanders.webGpuFailure})` : ''}`).catch(() => '');
		if (await draws() !== 'webgpu')
			finding(`${p.name}: the engine of a first visit, in a browser with WebGPU, draws with "${await draws()}", not with WebGPU`);
		await createRoom(p, 1);
		await startAndShow(p);
		await p.page.waitForTimeout(IDLE);
		await shot(p, 'webgpu-match');
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		if (await pickRenderer(p, 'WebGL 2') !== null) {
			if (await draws() !== 'webgl')
				finding(`${p.name}: WebGL 2 picked in the settings, and the engine draws with "${await draws()}"`);
			await createRoom(p, 1);
			await startAndShow(p);
			const t2 = await surrender(p);
			await watchEnd(p, t2, 60);
			await backToLobby(p);
		}
		await finish([p]);
	},
	// The BENCHMARK of the settings: it runs, shows its result, the engine comes back, and a match starts after it.
	async benchmark() {
		const p = await newPlayer('qa');
		const page = p.page;
		await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click();
		// QA_CAMERA=100..300: the camera of the player, which the benchmark draws from, the same on every stand compared
		// (a new account has 300% from lobby 6b6ebe5 on, 100% before).
		if (process.env.QA_CAMERA) {
			await page.getByRole('button', { name: 'WINDOW AND CAMERA', exact: true }).first().click();
			const camera = process.env.QA_CAMERA === '100' ? 'As in the original' : `${process.env.QA_CAMERA}%`;
			await pickChoice(page, 'How high the camera goes', camera);
			step(`the camera: ${camera}`);
			await page.waitForTimeout(500);
		}
		await page.getByText('BENCHMARK', { exact: true }).first().click();
		const run = page.getByRole('button', { name: 'RUN THE BENCHMARK', exact: true });
		await run.waitFor({ timeout: 15000 });
		const t0 = Date.now();
		await run.click();
		step('the benchmark runs');
		// What the page shows while it runs, every 30 s: the page, the progress, the state of the engine.
		let result = null;
		for (let i = 0; i < 8 && result === null; i++) {
			result = await poll(p, () => page.getByText(/^\d+(\.\d+)? FPS$/).first().isVisible(), 30);
			if (result === null) {
				await shot(p, `benchmark-${(i + 1) * 30}`);
				const progress = await page.getByText(/ s of \d+, \d+ fps$/).first().innerText({ timeout: 1000 }).catch(() => '');
				step('the benchmark at', { seconds: (i + 1) * 30, progress, settings: await visible(p, 'RUN THE BENCHMARK') || await visible(p, 'RUNNING'), seen: await look(p) });
			}
		}
		if (result === null)
			finding('the result of the benchmark did not come within 240 s');
		const text = result !== null ? await page.getByText(/^\d+(\.\d+)? FPS$/).first().innerText() : null;
		await shot(p, 'benchmark');
		step('the benchmark ended', { seconds: result, result: text });
		if (result !== null) {
			// The result names the build of the engine page that ran it, and stays on the settings page while the
			// engine starts again after the run.
			const card = page.locator('.card', { has: page.getByText(/^\d+(\.\d+)? FPS$/) }).first();
			const cardText = (await card.innerText({ timeout: 1000 }).catch(() => '')).replace(/\n/g, ' | ');
			const build = engineFrame(p)?.url().match(/\/engine\/([0-9a-f]+)\//)?.[1] ?? null;
			step('the result card', { cardText, engineBuild: build });
			if (!build || !cardText.includes(build))
				finding(`the benchmark result does not name the build of the engine page (${build}): "${cardText}"`);
			await page.waitForTimeout(15000);
			const still = await page.getByText(/^\d+(\.\d+)? FPS$/).first().isVisible().catch(() => false);
			await shot(p, 'benchmark-15s-later');
			step('the result 15 s later', { visible: still, seen: await look(p) });
			if (!still)
				finding('the benchmark result went away from the settings page within 15 s');
		}
		const ready = await until(p, 'the engine ready after the benchmark', () => page.evaluate(() =>
			document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready'), 60);
		step('the engine after the benchmark', { seconds: ready, seen: await look(p) });
		await page.getByRole('button', { name: 'PLAY', exact: true }).first().click().catch(() => {});
		await createRoom(p, 1);
		await startAndShow(p);
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		record.benchmarkSeconds = (Date.now() - t0) / 1000;
		await finish([p]);
	},
	// The BENCHMARK of the settings as the player runs it (Lobby bench/local): the recording of the game's data for
	// the engine's protocol (<name>-p<protocol>-v2 of the kit's site/benchmark), played in the browser with no game server.
	// The choice offers every game with a recording, as the lobby names them (GameInfo.benchmark of /api/games); a mod of
	// the lobby without one is a finding. The card "<game>, <map>: <recording>: …" with its FPS and no times of a server,
	// its report to the lobby, the engine ready again and RUN enabled again. The Community Patch, or QA_BENCH_GAMES: the
	// names of the games, separated by ';', each a run in the same page. QA_BENCH_AGAIN=1 runs the last a second time.
	async 'bench-local'() {
		// A mod is kept by the browser as a player's is, and its engine gets no arguments of the tests.
		// QA_ENGINE_ARGS: arguments for the engine, as "--modern 0", which draws the way of Direct3D 8, for a comparison.
		const p = await newPlayer('qa', { folderAccess: !!process.env.QA_BENCH_GAMES, engineArgs: process.env.QA_ENGINE_ARGS || undefined });
		const page = p.page;
		// The reports the page sends to the lobby (the engine page's /api/reports), with when they went.
		const reports = [];
		page.on('request', (request) => {
			if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/api/reports'))
				reports.push({ at: Date.now(), request });
		});
		await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click();
		await page.getByText('BENCHMARK', { exact: true }).first().click();
		const run = page.getByRole('button', { name: 'RUN THE BENCHMARK', exact: true });
		await run.waitFor({ timeout: 15000 });
		const lobbyGames = await page.evaluate(() => fetch('/api/games').then((r) => r.json()));
		const without = lobbyGames.filter((g) => g.status !== 'soon' && !g.benchmark).map((g) => g.name);
		if (without.length)
			finding(`games of the lobby without a benchmark: ${without.join(', ')}`);
		const picker = page.getByRole('button', { name: /^Game: / }).first();
		const protocol = await engineFrame(p)?.evaluate(() => window.commanders?.protocolVersion ?? null).catch(() => null) ?? null;
		step('the benchmark of the settings', { protocol, games: Object.fromEntries(lobbyGames.filter((g) => g.benchmark).map((g) => [g.name, `${g.benchmark.name}, ${g.benchmark.map}`])) });
		record.benchLocal = {};
		let game = 'Community Patch';
		let expected = `${game}, `;
		// The game in the choice of the page, and what its result must begin with.
		const pickBench = async (wanted) => {
			game = wanted;
			const recording = lobbyGames.find((g) => g.name === wanted)?.benchmark;
			expected = `${wanted}, ${recording?.map}: ${recording?.name}-p${protocol ?? ''}`;
			if (await picker.getAttribute('aria-label') === `Game: ${wanted}`)
				return true;
			await picker.click();
			const option = page.getByRole('option').filter({ has: page.getByText(wanted, { exact: true }) }).first();
			const there = await option.waitFor({ timeout: 5000 }).then(() => true, () => false);
			if (!there) {
				finding(`BENCHMARK does not offer ${wanted}`);
				await page.keyboard.press('Escape');
				return false;
			}
			await option.click();
			return true;
		};
		// One run: RUN THE BENCHMARK, the strip over the game, the result card, its report, the engine ready again.
		const runOnce = async (tag, seconds) => {
			const card = page.locator('.card', { has: page.getByText(/^\d+(\.\d+)? FPS$/) }).first();
			// Why a run did not run stays in view until the next run has its own: only a new text counts.
			const failed = page.getByText(/^The benchmark did not run: /).first();
			const failedText = async () => await failed.isVisible() ? await failed.innerText({ timeout: 1000 }).catch(() => '') : null;
			const failedBefore = await failedText();
			const failedNow = async () => { const text = await failedText(); return text !== null && text !== failedBefore; };
			// A run again: the card of the run before stays until the new one, so only a new text is this run's.
			const cardBefore = await card.isVisible() ? await card.innerText({ timeout: 1000 }).catch(() => '') : null;
			const cardIsNew = async () => await card.isVisible() && (cardBefore === null || await card.innerText({ timeout: 1000 }).catch(() => cardBefore) !== cardBefore);
			const t0 = Date.now();
			await run.click();
			step(`the benchmark runs (${tag})`);
			// Done: a new card, a new reason why not, or RUN THE BENCHMARK back for 10 s with neither.
			let idleSince = null;
			let strip = false;
			const done = async () => {
				strip ||= await page.locator('.bench-strip').first().isVisible().catch(() => false);
				if (await cardIsNew() || await failedNow())
					return true;
				if (await run.isVisible() && await run.isEnabled({ timeout: 1000 })) {
					idleSince ??= Date.now();
					return Date.now() - idleSince > 10000;
				}
				idleSince = null;
				return false;
			};
			let took = null;
			// The strip counts the seconds: the same text three times, 90 s, is a benchmark that hangs, looked into at once.
			let last = '';
			let same = 0;
			// QA_BENCH_SHOTS=<seconds>: a picture each so many seconds, to compare two runs by the clock of the strip.
			const every = Number(process.env.QA_BENCH_SHOTS) || 30;
			while (took === null && same < 90 / every && (Date.now() - t0) / 1000 < seconds) {
				took = await poll(p, done, every);
				if (took === null) {
					const waited = Math.round((Date.now() - t0) / 1000);
					const text = await page.locator('.bench-strip').first().innerText({ timeout: 1000 }).catch(() => '');
					same = text && text === last ? same + 1 : 0;
					last = text;
					step(`${tag} at ${waited} s`, { strip: text.replace(/\s+/g, ' ').trim(), seen: await look(p) });
					await shot(p, `bench-${tag}-${waited}`);
				}
			}
			const resultAt = Date.now();
			const total = (resultAt - t0) / 1000;
			await clientLog(p, `bench-${tag}`);
			if (!(await cardIsNew().catch(() => false))) {
				const notes = (await page.locator('.settings-note').allInnerTexts().catch(() => [])).join(' | ');
				if (await failedNow().catch(() => false))
					finding(`the benchmark (${tag}) did not run: "${await failedText()}"`);
				else if (took === null)
					finding(same < 90 / every ? `the result of the benchmark (${tag}) did not come within ${seconds} s (${notes})`
						: `the benchmark (${tag}) hangs: "${last.replace(/\s+/g, ' ').trim()}" for 90 s`);
				else
					finding(`the benchmark (${tag}) ended after ${total} s with no result and no reason (${notes})`);
				step(`no result (${tag})`, { seconds: total, notes, seen: await look(p) });
				await engineState(p, `bench-${tag}`);
				await shot(p, `bench-${tag}`);
				return null;
			}
			const cardText = (await card.innerText({ timeout: 1000 }).catch(() => '')).replace(/\n/g, ' | ');
			const fps = Number(cardText.match(/(\d+(?:\.\d+)?) FPS/)?.[1] ?? NaN);
			step(`the result (${tag})`, { seconds: total, fps, strip, cardText });
			if (!(fps > 0))
				finding(`the result of the benchmark (${tag}) has no frame rate: "${cardText}"`);
			if (!cardText.includes(expected))
				finding(`the result of the benchmark (${tag}) does not name "${expected}": "${cardText}"`);
			if (/server [\d.]+ ms/.test(cardText))
				finding(`the result of the benchmark (${tag}) has times of a game server: "${cardText}"`);
			if (!strip)
				finding(`the benchmark (${tag}) showed no strip over the game while it ran`);
			// The report of the result (the engine page's reportProblem 'benchmark'): its note says "Sent by the engine page
			// by itself: benchmark."; a body that the browser does not give counts by its time.
			let report = null;
			await poll(p, async () => {
				report = reports.find((r) => {
					if (r.at < t0)
						return false;
					const body = r.request.postDataBuffer();
					return body ? body.includes('by itself: benchmark.') : r.at >= resultAt - 5000;
				}) ?? null;
				return report !== null;
			}, 20);
			const response = report ? await Promise.race([report.request.response().catch(() => null),
				page.waitForTimeout(15000).then(() => null)]) : null;
			const status = response?.status() ?? null;
			step(`the report of the result (${tag})`, { sent: !!report, status, reportsInRun: reports.filter((r) => r.at >= t0).length });
			if (!report)
				finding(`the result of the benchmark (${tag}) went to the lobby as no report within 20 s`);
			else if (status === null || status < 200 || status >= 300)
				finding(`the report of the benchmark (${tag}) was not taken by the lobby: HTTP ${status}`);
			const ready = await until(p, `the engine ready after the benchmark (${tag})`, () => page.evaluate(() =>
				document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready'), 60);
			const again = ready !== null && await poll(p, () => run.isEnabled({ timeout: 1000 }), 30) !== null;
			if (ready !== null && !again)
				finding(`RUN THE BENCHMARK stays disabled after the benchmark (${tag})`);
			await shot(p, `bench-${tag}`);
			record.benchLocal[tag] = { seconds: total, fps, report: status, cardText };
			return record.benchLocal[tag];
		};
		// QA_BENCH_WAIT=<seconds>: for a run that hangs, looked into with a shorter wait.
		const wait = Number(process.env.QA_BENCH_WAIT) || 330;
		for (const wanted of (process.env.QA_BENCH_GAMES || 'Community Patch').split(';').map((g) => g.trim()).filter(Boolean))
			if (await pickBench(wanted))
				await runOnce(wanted === 'Community Patch' ? 'cp' : wanted.toLowerCase().replace(/[^a-z0-9]+/g, '-'), wait);
		// QA_BENCH_AGAIN=1: a second run in the same page, as an iPad hung on its second.
		if (process.env.QA_BENCH_AGAIN === '1')
			await runOnce('again', wait);
		await finish([p]);
	},
	// The client in the BENCHMARK of the settings, measured quickly (only by name: which
	// settings cost the most, 30 s each). Each run of QA_BENCH_RUNS starts the benchmark of the
	// Community Patch at its detail level, changes its picture settings as the match shows (matchSettings), and measures
	// the engine's frames from QA_BENCH_FROM (8) seconds after the match showed for QA_BENCH_SECONDS (30): frames a second,
	// the engine's ms a frame, the draws and their ms, the present and the GPU's ms (frameWindow); then STOP. The same
	// seconds of the same battle in every run, so the runs compare. The page at QA_VIEWPORT, the size of a monitor.
	// QA_BENCH_RUNS: runs separated by ';', each "<label>|<veryhigh, high, medium or low>|<changes>", the changes
	// "<label of the setting>=<on|off|text of an option>" separated by ','; the very high benchmark alone by default.
	async 'bench-quick'() {
		const p = await newPlayer('qa', { folderAccess: true });
		const page = p.page;
		const seconds = Number(process.env.QA_BENCH_SECONDS) || 30;
		const from = Number(process.env.QA_BENCH_FROM) || 8;
		const runs = (process.env.QA_BENCH_RUNS || 'very high|veryhigh|').split(';').map((r) => r.trim()).filter(Boolean).map((r) => {
			const [label, detail, changes = ''] = r.split('|');
			// "own": the benchmark at the detail of the player's settings, which the changes set on the PICTURE page of the
			// lobby before the run (the benchmark's match has no settings of its own in its menu).
			return { label, detail: detail === 'own' ? '' : detail || 'veryhigh', own: detail === 'own', changes: changes.split(',').map((c) => c.trim()).filter(Boolean).map((c) => {
				const [name, value] = c.split('=');
				return [name.trim(), value === 'on' ? true : value === 'off' ? false : value.trim()];
			}) };
		});
		const size = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, ratio: window.devicePixelRatio }));
		// What draws: the GPU of the browser as WebGL names it (a software renderer would be SwiftShader or llvmpipe), and
		// how busy the GPU of the machine is before each run (another program on it, as a game or VR, slows every run).
		const gpu = await page.evaluate(() => {
			const gl = document.createElement('canvas').getContext('webgl2');
			const info = gl?.getExtension('WEBGL_debug_renderer_info');
			return gl ? { vendor: info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
				renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) } : null;
		}).catch(() => null);
		const gpuLoad = () => {
			try {
				return execFileSync('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,clocks.gr', '--format=csv,noheader'], { encoding: 'utf8', timeout: 5000 }).trim();
			} catch {
				return null;
			}
		};
		step('the runs of the quick benchmark', { size, gpu, seconds, from, runs });
		record.benchQuick = { size, gpu, seconds, from, runs: [] };
		await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click();
		await page.getByText('BENCHMARK', { exact: true }).first().click();
		const run = page.getByRole('button', { name: 'RUN THE BENCHMARK', exact: true });
		await run.waitFor({ timeout: 15000 });
		// A lobby of before bench/local played the benchmark on a game server and held it until that ended the game, about two
		// minutes after the start: a run after a STOP was refused (in_match, "You are still in a match: …"), and asks again.
		// The recording of the lobby since then has nothing to wait for.
		const refused = page.getByText(/still in a match|in a match or a benchmark already/i).first();
		// The PICTURE page of the lobby's settings: each change a choice by the text of its option or a box ticked or not.
		const lobbySettings = async (changes) => {
			await page.getByRole('button', { name: 'PICTURE', exact: true }).filter({ visible: true }).first().click({ timeout: 10000 });
			for (const [label, value] of changes) {
				if (typeof value === 'boolean')
					await page.getByLabel(label, { exact: true }).filter({ visible: true }).first().setChecked(value, { timeout: 10000 });
				else
					await page.getByRole('radiogroup', { name: label, exact: true }).filter({ visible: true }).first().getByRole('radio', { name: value, exact: true }).click({ timeout: 10000 });
				await page.waitForTimeout(300);
			}
			step('the picture settings of the lobby', { changes });
			await page.getByText('BENCHMARK', { exact: true }).filter({ visible: true }).first().click({ timeout: 10000 });
			await run.waitFor({ timeout: 15000 });
		};
		// QA_BENCH_RELOAD=1: the page loaded again before each run after the first, so that every run has an engine as
		// fresh as the first's (one engine through run after run grew slower, 9 Nov: 34.6 ms a frame in the first run, 42
		// by the sixth). The game's folder is given again; the sign-in stays.
		const reloadEach = process.env.QA_BENCH_RELOAD === '1';
		for (const [index, r] of runs.entries()) {
			if (reloadEach && index > 0) {
				await page.reload({ waitUntil: 'load' });
				await page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 60000 });
				await page.setInputFiles('input[type=file]', ZH);
				await page.getByRole('button', { name: 'PLAY', exact: true }).waitFor({ timeout: 90000 });
				if (await page.getByRole('button', { name: 'NOT NOW', exact: true }).count())
					await page.getByRole('button', { name: 'NOT NOW', exact: true }).first().click();
				await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click({ timeout: 10000 });
				await page.getByText('BENCHMARK', { exact: true }).first().click({ timeout: 10000 });
				await run.waitFor({ timeout: 15000 });
				step(`the page loaded again before "${r.label}"`);
			}
			const loadBefore = gpuLoad();
			step(`the GPU before "${r.label}"`, { load: loadBefore });
			if (r.own && r.changes.length)
				await lobbySettings(r.changes);
			let shown = null;
			for (let attempt = 0; attempt < 20 && shown === null; ++attempt) {
				await page.locator('[role=radiogroup][aria-label="Detail"] [role=radio][data-value="' + r.detail + '"]').filter({ visible: true }).first().click({ timeout: 10000 });
				await poll(p, () => run.isEnabled({ timeout: 1000 }), 60);
				await run.click();
				// The text of a refusal before this click goes as the run starts.
				await page.waitForTimeout(1500);
				let wasRefused = false;
				shown = await poll(p, async () => {
					if (await refused.isVisible().catch(() => false)) {
						wasRefused = true;
						return true;
					}
					return (await look(p)).frame === 'match' && await page.locator('.bench-strip').first().isVisible().catch(() => false);
				}, 240);
				if (wasRefused) {
					step(`the lobby still holds the last benchmark: "${r.label}" waits`);
					shown = null;
					await page.waitForTimeout(15000);
				} else if (shown === null) {
					break;
				}
			}
			if (shown === null) {
				finding(`the benchmark "${r.label}" did not show its match within 240 s`);
				continue;
			}
			const t0 = Date.now();
			await page.waitForTimeout(3000);
			if (!r.own && r.changes.length)
				await matchSettings(p, r.changes);
			await page.waitForTimeout(Math.max(0, from * 1000 - (Date.now() - t0)));
			// QA_BENCH_PROFILE=1: a profile of the engine over the window of each run, engine-<label>.cpuprofile.
			const profiler = process.env.QA_BENCH_PROFILE === '1' ? await profileEngineWorker() : null;
			if (profiler?.error)
				finding(profiler.error);
			const stats = await frameWindow(p, r.label, seconds);
			if (profiler?.stop) {
				const profile = await profiler.stop();
				const file = `engine-${r.label.replace(/[^\w-]+/g, '-')}.cpuprofile`;
				if (profile)
					writeFileSync(`${out}/${file}`, JSON.stringify(profile));
				step(`the profile of "${r.label}"`, { file: profile ? file : null, samples: profile?.samples?.length ?? 0 });
			}
			const strip = await page.locator('.bench-strip').first().innerText({ timeout: 1000 }).catch(() => '');
			const canvas = await engineFrame(p)?.evaluate(() => { const c = document.querySelector('canvas'); return c ? { width: c.width, height: c.height } : null; }).catch(() => null);
			record.benchQuick.runs.push({ label: r.label, detail: r.detail, changes: r.changes, canvas, gpuLoadBefore: loadBefore, gpuLoadAfter: gpuLoad(),
				strip: strip.replace(/\s+/g, ' ').trim(), ...stats });
			await shot(p, `quick-${r.label.replace(/[^\w-]+/g, '-')}`);
			await page.locator('.bench-strip').getByRole('button', { name: 'STOP', exact: true }).first().click({ timeout: 10000 }).catch(() => {});
			const ready = await until(p, `the engine ready after "${r.label}"`, () => page.evaluate(() =>
				document.querySelector('iframe.engine')?.contentWindow?.commanders?.state === 'ready'), 90);
			if (ready === null)
				finding(`the engine was not ready again after the benchmark "${r.label}"`);
			if (!(await page.locator('[role=radiogroup][aria-label="Detail"]').filter({ visible: true }).count()))
				await page.getByText('BENCHMARK', { exact: true }).first().click().catch(() => {});
		}
		step('the quick benchmark', record.benchQuick);
		await finish([p]);
	},
	// A CPU profile of the engine in the benchmark of the settings (only by name): the benchmark at the detail level
	// QA_BENCH_DETAIL (veryhigh) and the size QA_VIEWPORT; QA_BENCH_FROM (8) seconds after its match showed, the profiler of
	// Chromium samples the worker that runs the engine (engine-worker.js) for QA_PROFILE_SECONDS (20), every 200 µs, while
	// frameWindow measures the frames. The profile goes to engine.cpuprofile, with the names of the functions of the
	// WebAssembly (--profiling-funcs of the web build). Then STOP.
	async 'bench-profile'() {
		const p = await newPlayer('qa', { folderAccess: true });
		const page = p.page;
		const detail = process.env.QA_BENCH_DETAIL || 'veryhigh';
		const from = Number(process.env.QA_BENCH_FROM) || 8;
		const seconds = Number(process.env.QA_PROFILE_SECONDS) || 20;
		await page.getByRole('button', { name: 'SETTINGS', exact: true }).first().click();
		await page.getByText('BENCHMARK', { exact: true }).first().click();
		const run = page.getByRole('button', { name: 'RUN THE BENCHMARK', exact: true });
		await run.waitFor({ timeout: 15000 });
		await page.locator('[role=radiogroup][aria-label="Detail"] [role=radio][data-value="' + detail + '"]').filter({ visible: true }).first().click({ timeout: 10000 });
		await run.click();
		const shown = await until(p, 'the match of the benchmark', async () => (await look(p)).frame === 'match'
			&& await page.locator('.bench-strip').first().isVisible().catch(() => false), 240);
		if (shown === null) {
			await finish([p]);
			return;
		}
		await page.waitForTimeout(from * 1000);
		// The worker of the engine is a target of the browser: attached through the browser's session, not flattened, its
		// messages go through Target.sendMessageToTarget.
		const cdp = await browser.newBrowserCDPSession();
		const { targetInfos } = await cdp.send('Target.getTargets');
		const target = targetInfos.find((t) => t.type === 'worker' && /engine-worker/.test(t.url));
		if (!target) {
			finding(`no worker of the engine among the targets: ${JSON.stringify(targetInfos.map((t) => [t.type, t.url]))}`);
			await finish([p]);
			return;
		}
		const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
		let nextId = 1;
		const pending = new Map();
		cdp.on('Target.receivedMessageFromTarget', (event) => {
			if (event.sessionId !== sessionId)
				return;
			const message = JSON.parse(event.message);
			if (message.id && pending.has(message.id)) {
				pending.get(message.id)(message);
				pending.delete(message.id);
			}
		});
		const send = (method, params = {}) => new Promise((resolve) => {
			const id = nextId++;
			pending.set(id, resolve);
			void cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) });
		});
		await send('Profiler.enable');
		await send('Profiler.setSamplingInterval', { interval: 200 });
		await send('Profiler.start');
		const stats = await frameWindow(p, 'profiled', seconds);
		const stopped = await send('Profiler.stop');
		const profile = stopped.result?.profile ?? null;
		if (profile)
			writeFileSync(`${out}/engine.cpuprofile`, JSON.stringify(profile));
		else
			finding(`the profiler gave no profile: ${JSON.stringify(stopped).slice(0, 300)}`);
		step('the profile of the engine', { worker: target.url, seconds, samples: profile?.samples?.length ?? 0, ...stats });
		await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
		await page.locator('.bench-strip').getByRole('button', { name: 'STOP', exact: true }).first().click({ timeout: 10000 }).catch(() => {});
		await finish([p]);
	},
	// H: new matches started seconds after the last one's Results, four in a row in one tab, then a second player
	// starting his match just as the first player's ends. Each must start: the ended server still holds its port.
	async rematch() {
		const p = await newPlayer('qa');
		const shown = [];
		let resultsAt = null;
		for (let i = 1; i <= 4; i++) {
			await createRoom(p, 1);
			if (resultsAt !== null)
				step(`match ${i} starts`, { sinceResults: (Date.now() - resultsAt) / 1000 });
			try {
				shown.push(await startAndShow(p));
			} catch (error) {
				finding(`match ${i} in a row did not start: ${error.message}`);
				await finish([p]);
				return;
			}
			p.matchIds = [...(p.matchIds || []), p.matchId];
			const t1 = await surrender(p);
			const end = await watchEnd(p, t1, 60);
			resultsAt = t1 + (end.times.resultsVisible ?? 0) * 1000;
			if (await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).count())
				await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).click();
		}
		step('four matches in a row', { secondsToShow: shown });
		// Another player starts his match the moment the first one's ends.
		const other = await newPlayer('other');
		await createRoom(p, 1);
		await createRoom(other, 1);
		await startAndShow(p);
		p.matchIds = [...p.matchIds, p.matchId];
		const t2 = await surrender(p);
		await p.page.locator('.results').first().waitFor({ timeout: 30000 }).catch(() => {});
		step('qa sees Results; other starts now', { sinceSurrender: (Date.now() - t2) / 1000 });
		try {
			await startAndShow(other);
		} catch (error) {
			finding(`a match started as another one ended did not start: ${error.message}`);
		}
		const t3 = await surrender(other).catch(() => null);
		if (t3)
			await watchEnd(other, t3, 60);
		await backToLobby(p);
		await backToLobby(other);
		await finish([p, other]);
	},
	// The lobby service starts again in the middle of a match against a bot (the stand's Lobby.Server stopped and
	// started with its settings by restart-lobby.sh, on the host): what the player goes through, whether the match goes
	// on or ends with a result, and whether a new match starts once the lobby is back.
	async 'lobby-restart'() {
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		await p.page.waitForTimeout(IDLE);
		const t0 = Date.now();
		try {
			const said = execFileSync('distrobox-host-exec', ['bash', process.env.QA_RESTART_LOBBY, process.env.QA_STAND, new URL(base).port]).toString().trim();
			step('the lobby started again', { seconds: (Date.now() - t0) / 1000, exitSeconds: lobbyExit(said), said });
		} catch (error) {
			finding(`the lobby could not be started again: ${error.message.split('\n')[0]}`);
			await finish([p]);
			return;
		}
		await afterOutage(p, t0, 'the lobby restart');
	},
	// A deploy around a match (own stand): the site gets a new build of the lobby's page as the host presses START, and
	// both pages look at the site at that moment (as a page does when it comes to the front), then the lobby restarts
	// with it while the match runs. The pages must play the match on, keep the lobby through the restart, and load the
	// new build only after the match; the game server must see both players (no "nobody joined"). On a stand the match
	// starts within 0.3 s, so the look lands in the match: the start itself is held by the lobby's frontend.test.ts.
	async 'deploy-start'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		// The stand's kit is a copy of hard links of the kit (stand.sh): the page is written as a new file, not over the
		// one that the kit and the other stands share.
		const app = `${process.env.QA_STAND}/kit/site/app`;
		const page = readFileSync(`${app}/index.html`, 'utf8');
		const script = page.match(/\/app\/assets\/(index-[^"']+)\.js/)[1];
		copyFileSync(`${app}/assets/${script}.js`, `${app}/assets/${script}-next.js`);
		unlinkSync(`${app}/index.html`);
		writeFileSync(`${app}/index.html`, page.replace(`${script}.js`, `${script}-next.js`));
		step('the site has a new build of the lobby page', { build: `${script}-next` });
		const loads = { host: 0, guest: 0 };
		for (const p of [host, guest])
			p.page.on('framenavigated', (frame) => { if (frame === p.page.mainFrame()) loads[p.name]++; });
		// What the page sees then: its visibility, the build that /app/index.html names, the engine's state.
		const lookAtSite = (p) => p.page.evaluate(async () => {
			document.dispatchEvent(new Event('visibilitychange'));
			const site = await fetch(`/app/index.html?build=${Date.now()}`, { cache: 'no-store' }).then((r) => r.text()).catch(() => '');
			const engine = document.querySelector('iframe.engine')?.contentWindow?.commanders;
			return { visibility: document.visibilityState, site: (site.match(/index-[^"']+\.js/) || [''])[0],
				page: document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') || '', engine: engine?.state ?? null };
		}).catch((error) => ({ error: error.message.split('\n')[0] }));
		const looking = (async () => {
			await host.page.waitForTimeout(300);
			const [h, g] = await Promise.all([lookAtSite(host), lookAtSite(guest)]);
			step('both pages looked at the site during the start', { host: h, guest: g });
		})();
		await startAndShow(host);
		await looking;
		const guestShown = await until(guest, 'the match on the guest', () => guest.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true), 120);
		step('both in the match', { guestSeconds: guestShown, loads: { ...loads } });
		if (loads.host || loads.guest)
			finding(`a page loaded again while its match started: ${JSON.stringify(loads)}`);
		await host.page.waitForTimeout(IDLE);
		const t0 = Date.now();
		try {
			const said = execFileSync('distrobox-host-exec', ['bash', process.env.QA_RESTART_LOBBY, process.env.QA_STAND, new URL(base).port]).toString().trim();
			step('the lobby started again with the new build', { seconds: (Date.now() - t0) / 1000, exitSeconds: lobbyExit(said), said });
		} catch (error) {
			finding(`the lobby could not be started again: ${error.message.split('\n')[0]}`);
			await finish([host, guest]);
			return;
		}
		const end = await follow(host, t0, 120, 20);
		step('after the restart', { ...end.times, seen: end.seen, notices: end.notices, last: end.last, loads: { ...loads } });
		if (loads.host || loads.guest)
			finding(`a page loaded again during its match: ${JSON.stringify(loads)}`);
		const nobody = serverLines(host, /nobody joined/);
		if (nobody.length)
			finding(`the game server says nobody joined: ${nobody[0]}`);
		// The end: the pages load the new build as soon as the match is over (before its results), so the end is read on
		// the game server and on the pages' builds, and the lobby after the folder that a loaded page asks for again.
		await surrender(guest);
		const over = await until(host, 'game over on the game server', async () => serverLines(host, /game over/).length > 0, 60);
		const onNext = (p) => p.page.evaluate((next) => [...document.scripts].some((s) => (s.getAttribute('src') || '').includes(next)),
			`${script}-next`).catch(() => false);
		const next = {};
		for (const p of [host, guest])
			next[p.name] = await until(p, `${p.name}: the new build after the match`, () => onNext(p), 60);
		step('after the match', { gameOverSeconds: over, newBuildSeconds: next, loads: { ...loads } });
		for (const p of [host, guest]) {
			if (next[p.name] === null)
				continue;
			const gate = await p.page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
			if (gate)
				await p.page.setInputFiles('input[type=file]', ZH);
			// The loaded page shows the match's results again: MAIN MENU, then the games.
			const results = await until(p, `${p.name}: the results of the match on the new build`, () => p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).isVisible(), 60);
			if (results !== null)
				await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).click();
			const games = await until(p, `${p.name}: the games of the lobby on the new build`, async () => (await look(p)).games, 60);
			step(`${p.name} in the lobby of the new build`, { folderAgain: gate, resultsSeconds: results, seconds: games });
		}
		await finish([host, guest]);
	},
	// The lobby restarts just after a match ended, while its server may still run, and the player starts a new match
	// at once: the new one must not get a port that server still holds.
	async 'lobby-restart-ended'() {
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		await p.page.waitForTimeout(IDLE);
		const t1 = await surrender(p);
		const t0 = Date.now();
		let said = '';
		try {
			said = execFileSync('distrobox-host-exec', ['bash', process.env.QA_RESTART_LOBBY, process.env.QA_STAND, new URL(base).port]).toString().trim();
		} catch (error) {
			finding(`the lobby could not be started again: ${error.message.split('\n')[0]}`);
			await finish([p]);
			return;
		}
		step('the lobby started again just after the end', { seconds: (Date.now() - t0) / 1000, exitSeconds: lobbyExit(said), sinceSurrender: (Date.now() - t1) / 1000, said, portsHeld: boundPorts() });
		const end = await follow(p, t1, 60);
		step('the end through the restart', { ...end.times, seen: end.seen, notices: end.notices, last: end.last });
		await backToLobby(p);
		await createRoom(p, 1);
		try {
			await startAndShow(p);
		} catch (error) {
			finding(`a match started at once after the lobby restart did not start: ${error.message}`);
			await finish([p]);
			return;
		}
		const t2 = await surrender(p);
		await watchEnd(p, t2, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// A game node of the stand's lobby (qa-node, started by run-qa.sh) takes the match against a bot, then goes away as a
	// machine goes (node-away.sh kills it and its game servers at once): the player must get a result, not a stuck
	// screen, and a new match must start on the lobby's own servers.
	async 'node-away'() {
		const data = process.env.QA_NODE_DATA;
		if (!process.env.QA_NODE_PID || !data)
			throw new Error('node-away needs QA_NODE_PID and QA_NODE_DATA of run-qa.sh');
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		const id = String(p.matchId).replace(/-/g, '');
		const onNode = existsSync(`${data}/node-games/${id}`) || existsSync(`${data}/node-games/${p.matchId}`);
		step('the match', { id, onNode, nodeGames: existsSync(`${data}/node-games`) ? readdirSync(`${data}/node-games`) : null });
		if (!onNode) {
			finding(`match ${id} did not run on the node: the lobby kept it`);
			const t1 = await surrender(p);
			await watchEnd(p, t1, 60);
			await backToLobby(p);
			await finish([p]);
			return;
		}
		await p.page.waitForTimeout(IDLE);
		const t0 = Date.now();
		const said = execFileSync('distrobox-host-exec', ['bash', process.env.QA_NODE_AWAY, process.env.QA_NODE_PID, data]).toString().trim();
		step('the node went away', { said });
		// The lobby waits for the node for 180 s (NodeGraceSeconds), then ends the match.
		await afterOutage(p, t0, 'the node went away', 210);
	},
	// Seen in real play: one who is out of a match the others play on watches it (WATCH; it said "You play in this
	// match"), and gets the end as a spectator, not a second result of his own. Two people and a bot: the host surrenders,
	// gets DEFEAT, goes to the lobby and watches; the guest surrenders, which ends the match.
	async 'out-watch'() {
		const [host, guest] = await outOfMatch();
		const row = host.page.locator('.list-row.match', { hasText: host.login }).first();
		if (await host.page.getByRole('button', { name: 'PLAY', exact: true }).count())
			await host.page.getByRole('button', { name: 'PLAY', exact: true }).first().click();
		const button = row.getByRole('button', { name: 'WATCH', exact: true });
		if (!(await button.waitFor({ timeout: 20000 }).then(() => true).catch(() => false))) {
			finding(`host: no WATCH on his own match after he went out; the row says "${(await row.innerText({ timeout: 1000 }).catch(() => '')).replace(/\n/g, ' | ')}"`);
			await finish([host, guest]);
			return;
		}
		const t0 = Date.now();
		await button.click();
		const shown = await until(host, 'his match as a spectator', () => host.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true
			&& document.querySelector('iframe.engine')?.className.includes('engine-match')), 120);
		const seen = await look(host);
		step('the host watches the match he went out of', { seconds: shown, sinceClick: (Date.now() - t0) / 1000, seen });
		if (/play in this match/i.test(seen.notice))
			finding(`host: WATCH said "${seen.notice}"`);
		await host.page.waitForTimeout(IDLE);
		const t1 = await surrender(guest);
		const g = await watchEnd(guest, t1, 60);
		if (!/DEFEAT/.test(g.last?.resultText ?? ''))
			finding(`guest: his Results say "${g.last?.resultText}", not DEFEAT`);
		const h = await watchEnd(host, t1, timer(host, 'spectatorDelaySeconds') + 90);
		step('the end for the host, who watched', { ...h.times, resultText: h.last?.resultText });
		if (h.times.resultsVisible === null)
			finding(`host: no end of the match he watched: ${JSON.stringify(h.last)}`);
		else if (!/THE MATCH IS OVER/.test(h.last?.resultText ?? ''))
			finding(`host: the end of the match he watched says "${h.last?.resultText}", not THE MATCH IS OVER: a second result of his own`);
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// Seen in real play: one who left a match (surrendered, his DEFEAT, MAIN MENU) got the results again when it
	// ended for the others. His page loads again after he went to the lobby, so that only the lobby can tell it apart:
	// when the guest's surrender ends the match, the host gets no results.
	async 'out-no-second'() {
		const [host, guest] = await outOfMatch();
		await host.page.reload();
		step('the host reloaded his page in the lobby');
		if (await host.page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false))
			await host.page.setInputFiles('input[type=file]', ZH);
		await until(host, 'the lobby after the reload', async () => (await look(host)).games
			|| (await host.page.getByRole('button', { name: 'PLAY', exact: true }).count()) > 0, 120);
		const before = await look(host);
		if (before.resultsVisible)
			finding(`host: the reload brought his own results back: ${before.resultText}`);
		await guest.page.waitForTimeout(IDLE);
		const t1 = await surrender(guest);
		const g = await watchEnd(guest, t1, 60);
		if (g.times.resultsVisible === null)
			finding(`guest: no Results after his surrender: ${JSON.stringify(g.last)}`);
		// The match has ended for the guest: the host's page has had the time to hear of it.
		await host.page.waitForTimeout(5000);
		const again = (await pageEvents(host, t1)).filter((e) => e.results === true);
		const now = await look(host);
		step('the host after the match ended for the guest', { resultsShown: again.length, seen: now });
		if (again.length || now.resultsVisible)
			finding(`host: the results showed again when the match ended for the others: ${now.resultText}`);
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// The stream as a spectator sees it, short: a second player WATCHes the match of the first (with a bot); the engine
	// shows it to him as a spectator, its picture moves, and when the player surrenders the spectator gets the end. The
	// lobby's side (watch again, the end once as a spectator's) is MatchFlowTests of Lobby.Tests.
	// The HUD of a spectator in a big game (6 Nov; by name; run-case.sh arms its scenario, two power plants and one or two
	// superweapons for each of sixteen players): the list of the players with the numbers of the server by team, Tab and a
	// click on it to watch a player, the hint of the observer's panel for more than eight players, and the superweapon
	// timers as the nearest eight and as tiles, before and after the particle cannons are ready (4 minutes). Screenshots
	// of each, for a look by hand; findings only where the page did not get as far.
	async 'hud-spectator'() {
		const host = await newPlayer('host');
		const watcher = await newPlayer('watcher');
		const page = watcher.page;
		await createRoom(host, 0, 'China', 'casino-resurrection-16');
		await host.page.getByRole('button', { name: 'Fill with bots', exact: true }).click();
		await host.page.waitForTimeout(2000);
		// Four teams of four, from the team choice of each slot.
		const teams = host.page.getByRole('radiogroup', { name: 'TEAM', exact: true });
		const slots = await teams.count();
		for (let i = 0; i < slots; i++) {
			await teams.nth(i).getByRole('radio', { name: String((i % 4) + 1), exact: true }).click().catch(() => {});
			await host.page.waitForTimeout(250);
		}
		step(`the host's room: ${slots} slots with a team choice`);
		await startAndShow(host);
		if (await page.getByRole('button', { name: 'PLAY', exact: true }).count())
			await page.getByRole('button', { name: 'PLAY', exact: true }).first().click();
		const row = page.locator('.list-row.match', { hasText: host.login }).first();
		const button = row.getByRole('button', { name: 'WATCH', exact: true });
		if (!(await button.waitFor({ timeout: 60000 }).then(() => true).catch(() => false))) {
			finding(`watcher: no WATCH on the match of ${host.login}`);
			await finish([host, watcher]);
			return;
		}
		const t0 = Date.now();
		await button.click();
		let shown = null;
		while ((Date.now() - t0) / 1000 < 90) {
			if (await page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true)) {
				shown = (Date.now() - t0) / 1000;
				break;
			}
			await page.waitForTimeout(250);
		}
		step('the watcher watches', { shown });
		if (shown === null) {
			finding(`watcher: the match did not show to the spectator within 90 s: ${JSON.stringify(await look(watcher))}`);
			await finish([host, watcher]);
			return;
		}
		// The stream comes the spectators' delay late, and the numbers of the players once a second after it.
		await page.waitForTimeout((timer(host, 'spectatorDelaySeconds') + 8) * 1000);
		await shot(watcher, '1-table-nearest', true);
		// Tab watches the next player of the table; the picture first takes the keys.
		await page.mouse.click(900, 200);
		await page.waitForTimeout(500);
		await page.keyboard.press('Tab');
		await page.waitForTimeout(1000);
		await shot(watcher, '2-tab', true);
		await page.keyboard.press('Tab');
		await page.waitForTimeout(1000);
		await shot(watcher, '3-tab-again', true);
		// The table of the players in the observer's panel of the bar. At 1280x720 the panel spans about x 358-970 and
		// y 590-710: lines of 13 pixels from y 609 (a team's, then its players), its buttons at x 913-964 (up at y 606,
		// BACK at 650, down at 693). A click on the fourth line watches the player there.
		await page.mouse.click(450, 654);
		await page.waitForTimeout(1000);
		await shot(watcher, '4-click', true);
		// The wheel on the table scrolls it a line a turn, and its arrow down a line more.
		await page.mouse.move(600, 660);
		for (let i = 0; i < 3; i++) {
			await page.mouse.wheel(0, 100);
			await page.waitForTimeout(200);
		}
		await page.mouse.click(938, 693);
		await page.waitForTimeout(800);
		await shot(watcher, '5-table-scrolled', true);
		// BACK stops watching.
		await page.mouse.click(938, 650);
		await page.waitForTimeout(800);
		await shot(watcher, '6-back', true);
		await matchSettings(watcher, [['Superweapon timers', 'Tiles', 'INTERFACE']]);
		await page.waitForTimeout(2000);
		await shot(watcher, '7-tiles', true);
		// The particle cannons are ready 4 minutes into the game.
		await page.waitForTimeout(Math.max(0, 255000 - (Date.now() - t0)));
		await shot(watcher, '8-tiles-ready', true);
		// The wheel on the box of the timers (top right, below the clock) scrolls it a row of tiles a turn.
		await page.mouse.move(1180, 70);
		await page.mouse.wheel(0, 100);
		await page.waitForTimeout(800);
		await shot(watcher, '9-tiles-scrolled', true);
		await matchSettings(watcher, [['Superweapon timers', 'Nearest', 'INTERFACE']]);
		await page.waitForTimeout(2000);
		await shot(watcher, '10-nearest-ready', true);
		// A line of the list a turn.
		await page.mouse.move(1180, 70);
		for (let i = 0; i < 2; i++) {
			await page.mouse.wheel(0, 100);
			await page.waitForTimeout(200);
		}
		await page.waitForTimeout(600);
		await shot(watcher, '11-nearest-scrolled', true);
		// The log of the spectator's client: how the players of the server map to its own, the numbers that came.
		await clientLog(watcher, 'hud');
		const t1 = await surrender(host);
		await watchEnd(host, t1, 60);
		await backToLobby(host);
		await finish([host, watcher]);
	},
	async 'watch-stream'() {
		const host = await newPlayer('host');
		const watcher = await newPlayer('watcher');
		const page = watcher.page;
		await createRoom(host, 1);
		await startAndShow(host);
		if (await page.getByRole('button', { name: 'PLAY', exact: true }).count())
			await page.getByRole('button', { name: 'PLAY', exact: true }).first().click();
		const row = page.locator('.list-row.match', { hasText: host.login }).first();
		const button = row.getByRole('button', { name: 'WATCH', exact: true });
		if (!(await button.waitFor({ timeout: 30000 }).then(() => true).catch(() => false))) {
			finding(`watcher: no WATCH on the match of ${host.login}`);
			await finish([host, watcher]);
			return;
		}
		const t0 = Date.now();
		await button.click();
		let spectatorScreen = false;
		let shown = null;
		while ((Date.now() - t0) / 1000 < 60) {
			if (!spectatorScreen && await visible(watcher, 'YOU ARE A SPECTATOR'))
				spectatorScreen = true;
			if (await page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true
				&& document.querySelector('iframe.engine')?.className.includes('engine-match'))) {
				shown = (Date.now() - t0) / 1000;
				break;
			}
			await page.waitForTimeout(250);
		}
		const spectating = await engineFrame(watcher)?.evaluate(() => window.commanders?.match?.spectator === true).catch(() => false);
		step('the watcher watches', { shown, spectatorScreen, spectating });
		if (shown === null)
			finding(`watcher: the match did not show to the spectator within 60 s: ${JSON.stringify(await look(watcher))}`);
		else if (!spectating)
			finding('watcher: the engine shows the match, but not as a spectator');
		if (shown !== null) {
			// The stream comes the spectators' delay late; then its picture moves.
			await page.waitForTimeout((timer(host, 'spectatorDelaySeconds') + 2) * 1000);
			const before = await page.screenshot().catch(() => null);
			await page.waitForTimeout(4000);
			const after = await page.screenshot().catch(() => null);
			const moved = before && after ? !before.equals(after) : null;
			step('the picture of the stream', { moved });
			if (moved === false)
				finding('watcher: the picture of the stream did not change in 4 s');
		}
		const t1 = await surrender(host);
		await watchEnd(host, t1, 60);
		const end = await watchEnd(watcher, t1, timer(host, 'spectatorDelaySeconds') + 60);
		if (end.times.resultsVisible === null && end.times.engineLeft === null)
			finding(`watcher: still watching ${timer(host, 'spectatorDelaySeconds') + 60} s after the end of the match: ${JSON.stringify(end.last)}`);
		await backToLobby(watcher);
		await backToLobby(host);
		await finish([host, watcher]);
	},
	// A second player watches the match of the first from the list of matches (WATCH), stops (STOP WATCHING), watches
	// again, and sees its end when the player surrenders. The stream is spectatorDelaySeconds of the match late (30 s
	// by default, 5 on a stand of the suite).
	async spectator() {
		const host = await newPlayer('host');
		const watcher = await newPlayer('watcher');
		const page = watcher.page;
		await createRoom(host, 1);
		await startAndShow(host);
		const row = page.locator('.list-row.match', { hasText: host.login }).first();
		const watch = async (label) => {
			if (await page.getByRole('button', { name: 'PLAY', exact: true }).count())
				await page.getByRole('button', { name: 'PLAY', exact: true }).first().click();
			if (!(await row.waitFor({ timeout: 30000 }).then(() => true).catch(() => false))) {
				finding(`watcher: the match of ${host.login} is not in the list of matches (${label})`);
				return null;
			}
			const button = row.getByRole('button', { name: 'WATCH', exact: true });
			if (!(await button.waitFor({ timeout: 20000 }).then(() => true).catch(() => false))) {
				finding(`watcher: no WATCH on the match of ${host.login} (${label}); the row says "${(await row.innerText({ timeout: 1000 }).catch(() => '')).replace(/\n/g, ' | ')}"`);
				return null;
			}
			const t0 = Date.now();
			await button.click();
			// A game that the watcher lacks downloads first, after his word.
			const get = page.getByRole('button', { name: 'DOWNLOAD AND WATCH', exact: true });
			const gets = (OWN_ENGINE || OWN_RENDERER) && await get.waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
			if (gets)
				await get.click();
			let spectatorScreen = false;
			let shown = null;
			while ((Date.now() - t0) / 1000 < (gets ? 420 : 120)) {
				if (!spectatorScreen && await visible(watcher, 'YOU ARE A SPECTATOR'))
					spectatorScreen = true;
				if (await page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true
					&& document.querySelector('iframe.engine')?.className.includes('engine-match'))) {
					shown = (Date.now() - t0) / 1000;
					break;
				}
				await page.waitForTimeout(250);
			}
			const match = await engineFrame(watcher)?.evaluate(() => window.commanders?.match
				? Object.fromEntries(Object.entries(window.commanders.match).filter(([, v]) => typeof v !== 'object')) : null).catch(() => null);
			step(`watcher watches (${label})`, { shown, spectatorScreen, match, seen: await look(watcher) });
			if (shown === null)
				finding(`watcher: the match did not show to the spectator within 120 s (${label}): ${JSON.stringify(await look(watcher))}`);
			return shown;
		};
		const stop = async () => {
			if (OWN_ENGINE) {
				if (!(await menuButton(watcher, 'SURRENDER'))) {
					finding('watcher: Esc shows no menu of the game');
					return null;
				}
				const t0 = Date.now();
				await pressMenu(watcher, 'SURRENDER');
				await pressGame(watcher, /ButtonYes$/);
				const away = await until(watcher, 'the lobby after the menu of the game', () => page.evaluate(() =>
					!document.querySelector('iframe.engine')?.className.includes('engine-match')), 30);
				step('watcher stopped watching', { seconds: away, sinceClick: (Date.now() - t0) / 1000, seen: await look(watcher) });
				return away;
			}
			await page.mouse.click(640, 300);
			await page.keyboard.press('Escape');
			const button = page.getByRole('button', { name: 'STOP WATCHING', exact: true });
			if (!(await button.first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false))) {
				finding('watcher: Esc shows no STOP WATCHING');
				return null;
			}
			const t0 = Date.now();
			await button.first().click();
			// A confirmation, if the menu asks for one.
			await page.waitForTimeout(500);
			if (await button.last().isVisible().catch(() => false))
				await button.last().click().catch(() => {});
			const away = await until(watcher, 'the lobby after STOP WATCHING', () => page.evaluate(() =>
				!document.querySelector('iframe.engine')?.className.includes('engine-match')), 30);
			step('watcher stopped watching', { seconds: away, sinceClick: (Date.now() - t0) / 1000, seen: await look(watcher) });
			return away;
		};
		if (await watch('first') !== null) {
			// The stream is the delay late: by the delay and 5 s the spectator sees the match move.
			const delay = timer(host, 'spectatorDelaySeconds');
			step('the delay of the spectators', { seconds: delay });
			await page.waitForTimeout(2000);
			await shot(watcher, 'watching-2s');
			await page.waitForTimeout((delay + 3) * 1000);
			await shot(watcher, `watching-${delay + 5}s`);
			await clientLog(watcher, 'watching');
			if (await stop() !== null) {
				await backToLobby(watcher);
				if (await watch('again') !== null) {
					await page.waitForTimeout(IDLE);
					const t1 = await surrender(host);
					await watchEnd(host, t1, 60);
					// The spectator sees the end the delay after the players.
					const end = await watchEnd(watcher, t1, timer(host, 'spectatorDelaySeconds') + 90);
					if (end.times.resultsVisible === null && end.times.engineLeft === null)
						finding(`watcher: still watching 120 s after the end of the match: ${JSON.stringify(end.last)}`);
					await backToLobby(watcher);
					await backToLobby(host);
					await finish([host, watcher]);
					return;
				}
			}
		}
		const t1 = await surrender(host);
		await watchEnd(host, t1, 60);
		await backToLobby(host);
		await finish([host, watcher]);
	},
	// The guest's page and its engine load again (a reload of the tab) just after the host starts the match: the room
	// has no way to the settings, so this is how a guest's engine is loading, and then without a folder, at the start.
	// The guest must still get into the match once his engine is back, not be lost or counted out.
	async 'guest-reloading'() {
		const host = await newPlayer('host');
		const guest = await newPlayer('guest');
		await createRoom(host, 0);
		await joinRoom(guest, `qa ${caseName} host`);
		const start = host.page.getByRole('button', { name: 'START THE MATCH', exact: true });
		await start.waitFor({ timeout: 30000 });
		await waitForFreePorts(host);
		const engineState = (p) => engineFrame(p)?.evaluate(() => window.commanders?.state).catch(() => null) ?? null;
		// A reload takes the guest out of the room at once, and START with him: START first, the reload right after it,
		// so that the match starts while the guest's page and engine load again.
		const t0 = Date.now();
		await start.click();
		const reload = guest.page.reload();
		step('host pressed START THE MATCH, and the guest reloads his page at once', { hostSees: await look(host) });
		await reload.catch(() => {});
		const gate = await guest.page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
		if (gate)
			await guest.page.setInputFiles('input[type=file]', ZH);
		step('the guest gave the folder again', { gate, sinceReload: (Date.now() - t0) / 1000 });
		const shown = (p) => p.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true
			&& document.querySelector('iframe.engine')?.className.includes('engine-match'));
		// The guest at the same time as the host waits: in the match by himself, or by BACK TO THE GAME on the banner,
		// pressed as soon as it shows, as a player would. QA_GUEST_WAITS=1: he presses nothing, to see what the page does.
		const guestPath = (async () => {
			const seen = [];
			let byButton = null;
			while ((Date.now() - t0) / 1000 < 180) {
				const now = await look(guest);
				const what = now.resultsVisible ? 'results' : now.banner ? 'banner' : now.loading ? 'loading' : `${now.frame}/${now.engine?.state}`;
				if (seen.length === 0 || seen[seen.length - 1].what !== what)
					seen.push({ at: Math.round((Date.now() - t0) / 100) / 10, what });
				if (await shown(guest))
					return { guestIn: (Date.now() - t0) / 1000, byButton, seen };
				if (now.resultsVisible)
					return { guestIn: null, byButton, seen, results: now.resultText };
				const back = guest.page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first();
				if (byButton === null && !process.env.QA_GUEST_WAITS && await back.isVisible().catch(() => false)) {
					byButton = (Date.now() - t0) / 1000;
					await back.click().catch(() => {});
				}
				await guest.page.waitForTimeout(250);
			}
			return { guestIn: null, byButton, seen };
		})();
		const [hostIn, guestRun] = await Promise.all([until(host, 'the match shown to the host', () => shown(host), 180), guestPath]);
		const guestIn = guestRun.guestIn;
		const byButton = guestRun.byButton;
		const guestEnd = { seen: guestRun.seen, notices: [] };
		host.matchId = await engineFrame(host)?.evaluate(() => window.commanders.match?.matchId).catch(() => null);
		step('both in the match?', { hostIn, guestIn, byButton, sinceReload: (Date.now() - t0) / 1000, guestSeen: guestEnd.seen,
			guestNotices: guestEnd.notices, guestEngine: await engineState(guest), host: await look(host), guest: await look(guest) });
		await shot(guest, 'guest-in');
		if (guestIn === null)
			finding(`the guest whose page reloaded as the host started did not get into the match: ${JSON.stringify(await look(guest))}`);
		if (guestIn !== null) {
			await guest.page.waitForTimeout(IDLE);
			const t1 = await surrender(guest);
			await watchEnd(guest, t1, 60);
			await watchEnd(host, t1, 60);
		} else {
			await clientLog(guest, 'not-in');
			const t1 = await surrender(host).catch(() => Date.now());
			await watchEnd(host, t1, 60);
			await watchEnd(guest, t1, 60);
		}
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// N (v117): Esc in a match that opened no menu, in a later match of a tab. QA_ESC_MATCHES (4; 12 before the suite)
	// matches against a bot in one tab, each surrendered a few seconds after it shows; an Esc that opens nothing is a
	// finding with its record of the engine's messages to the page.
	async 'esc-loop'() {
		const p = await newPlayer('qa');
		p.matchIds = [];
		const matches = Number(process.env.QA_ESC_MATCHES) || 4;
		for (let i = 1; i <= matches; i++) {
			await createRoom(p, 1);
			await startAndShow(p);
			p.matchIds.push(p.matchId);
			await p.page.waitForTimeout(3000);
			const failedBefore = record.findings.length;
			const t1 = await surrender(p);
			if (record.findings.length > failedBefore)
				step(`match ${i}: the menu came only after more Esc`, { events: (await pageEvents(p)).filter((e) => e.api || e.click).slice(-40) });
			await watchEnd(p, t1, 60);
			if (await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).count())
				await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).click();
		}
		step(`${matches} matches in one tab`, await staleEnds(p));
		await finish([p]);
	},
	// v127 (engine 79df285a): Texture filtering, Anisotropy and Trees and props changed in the settings of a running match
	// take effect at once. The engine's own costs of its frames over 15 s before and after each change (logFrames),
	// with the filters its draws used, which say whether the filtering came.
	async 'settings-live'() {
		const p = await newPlayer('qa');
		await createRoom(p, 1);
		await startAndShow(p);
		await p.page.waitForTimeout(IDLE);
		await p.page.mouse.click(1200, 80);
		const windows = {};
		// QA_FRAME_WINDOW: the seconds of each window of frames (15 before the suite).
		const W = Number(process.env.QA_FRAME_WINDOW) || 5;
		windows.before = await frameWindow(p, 'as the match starts', W);
		await shot(p, 'before');
		await matchSettings(p, [['Texture filtering', 'Anisotropic'], ['Anisotropy', '16×']]);
		windows.anisotropic16 = await frameWindow(p, 'Anisotropic 16×', W);
		await shot(p, 'anisotropic16');
		await matchSettings(p, [['Detail', 'Custom'], ['Trees and props', false]]);
		windows.noTrees = await frameWindow(p, 'trees and props off', W);
		await shot(p, 'no-trees');
		await matchSettings(p, [['Trees and props', true], ['Texture filtering', 'Point']]);
		windows.pointTrees = await frameWindow(p, 'trees on, Point', W);
		await shot(p, 'point-trees');
		step('the windows', windows);
		// Retaliation (CONTROLS) goes to the server when the match shows and at each change (web 8fd7cc07): off, then on,
		// each in the client's log.
		const retaliation = () => clientLog(p, 'retaliation').then((log) => (log || '').split('\n').filter((l) => /the setting of retaliation goes to the server/.test(l)));
		const atStart = await retaliation();
		await matchSettings(p, [['Units fire back when attacked', false, 'CONTROLS']]);
		await p.page.waitForTimeout(2000);
		const afterOff = await retaliation();
		await matchSettings(p, [['Units fire back when attacked', true, 'CONTROLS']]);
		await p.page.waitForTimeout(2000);
		const afterOn = await retaliation();
		step('retaliation in the client\'s log', { atStart, afterOff: afterOff.slice(atStart.length), afterOn: afterOn.slice(afterOff.length) });
		if (!atStart.some((l) => /fire back when attacked/.test(l)))
			finding(`the client sent no retaliation setting when the match showed: ${JSON.stringify(atStart)}`);
		if (!afterOff.slice(atStart.length).some((l) => /do not fire back/.test(l)))
			finding('turning retaliation off in the match sent nothing to the server');
		if (!afterOn.slice(afterOff.length).some((l) => /fire back when attacked/.test(l)))
			finding('turning retaliation on again in the match sent nothing to the server');
		const f = (w) => w?.filters;
		if (f(windows.anisotropic16) && !(f(windows.anisotropic16).anisotropic > 0 && f(windows.anisotropic16).upTo === 16))
			finding(`after Anisotropic 16× in the match the draws filter ${JSON.stringify(f(windows.anisotropic16))}: not anisotropic up to 16x`);
		if (f(windows.pointTrees) && !(f(windows.pointTrees).point > f(windows.before)?.point))
			finding(`after Point in the match the draws filter ${JSON.stringify(f(windows.pointTrees))}, before ${JSON.stringify(f(windows.before))}`);
		// Trees and props are a few draws in this view (1-3 of ~950 on tournament-tundra, instanced), and the draws creep up
		// by a draw or two as the match goes on: off must draw less than the windows just before and just after it.
		const around = [windows.anisotropic16?.draws, windows.pointTrees?.draws].filter((d) => d != null);
		if (windows.noTrees?.draws != null && around.length && !(windows.noTrees.draws < Math.min(...around)))
			finding(`with trees and props off the frames draw ${windows.noTrees.draws}, with them on just before and after ${around.join(' and ')}`);
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// A Combat Cycle whose rider was swapped is selected by a click, a box and a double click of the mouse: the player's
	// Jarmen Kell on his bike could not be selected (04/11), since the client of the server scuttled the bike as its old
	// rider left. run-qa.sh arms the scenario: two bikes, a Rebel and Jarmen Kell at the start of the GLA player. The
	// engine's trace (ClientTrace.h, with the player's camera) gives the ids of the objects (DRAW), the points of the
	// screen at them (PICK), what each click picked (CLICK) and the selection (SELECTION); an engine with the verb
	// writes how the selection sees each bike and rider (OBJECT). Everything the player does here is the mouse's.
	/** The beams of laser weapons (LaserUpdate, W3DLaserDraw) in WebGL 2: three laser Crusaders of the stand's scenario attack
	 * their command center. The trace of the engine says whether each beam came (LASEREVENT), started (LASER) and was
	 * laid out with its ends (LASERDRAW); screenshots in the middle of the firing show what the renderer drew. */
	async 'laser-beams'() {
		await laserBeams('WebGL 2');
	},

	async 'laser-beams-webgpu'() {
		await laserBeams('WebGPU');
	},

	/** GLA structures under construction (their scaffold and the rising building) in WebGL 2 and WebGPU: the worker of the
	 * player builds barracks beside the command center, and the engine's pictures show what the renderer drew. */
	async 'gla-build'() {
		await glaBuild('WebGL 2');
	},

	async 'gla-build-webgpu'() {
		await glaBuild('WebGPU');
	},

	async 'tpatch-buttons'() {
		await tpatchButtons();
	},

	async 'rider-select'() {
		const TRACE = '/tmp/rider-select.trace';
		const ACTIONS = '/tmp/rider-select.actions';
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'GLA');
		const looked = ['GLAVehicleCombatBike', 'GLAInfantryRebel', 'GLAInfantryJarmenKell', 'GLAInfantryTerrorist'];
		// Riders who got off (below): Attack Move of the command bar, pressed for what is selected then, says whether the
		// bar shows and enables it (not Stop, which the bar enables for disabled units too).
		const actions = [2, 15, 17].flatMap((s) => looked.map((t, i) => `${s + i * 0.1}s objects ${t}`))
			.concat([30, 31, 32].map((s) => `${s}s button Command_AttackMove`)).join('\n') + '\n';
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		// The objects of the scenario by their ids (DRAW) and the points of the screen at them (PICK, every 5 s).
		const box = await p.page.locator('iframe.engine').boundingBox();
		const scene = async () => {
			const lines = await readTrace();
			const ids = {};
			const points = {};
			for (const l of lines) {
				let m = l.match(/ DRAW id=(\d+) t=(\S+)/);
				if (m)
					ids[m[1]] = m[2];
				m = l.match(/ PICK want=(\d+) got=\d+ sx=(-?\d+) sy=(-?\d+)/);
				if (m)
					points[m[1]] = { x: box.x + Number(m[2]), y: box.y + Number(m[3]) };
			}
			const of = (t) => Object.keys(ids).filter((id) => ids[id] === t).map(Number).sort((a, b) => a - b);
			return { lines, ids, points, bikes: of('GLAVehicleCombatBike'), rebel: of('GLAInfantryRebel')[0], jarmen: of('GLAInfantryJarmenKell')[0] };
		};
		let s = null;
		await until(p, 'the bikes and riders of the scenario on the screen (DRAW, PICK)', async () => {
			s = await scene();
			return s.bikes.length === 2 && [...s.bikes, s.rebel, s.jarmen].every((id) => id && s.points[id]);
		}, 30);
		if (!s || s.bikes.length !== 2 || ![...s.bikes, s.rebel, s.jarmen].every((id) => id && s.points[id])) {
			finding(`the scenario's bikes and riders are not all on the screen: ${JSON.stringify({ bikes: s?.bikes, rebel: s?.rebel, jarmen: s?.jarmen, points: s?.points })}`);
			await finish([p]);
			return;
		}
		const [bike1, bike2] = s.bikes;
		const at = (id) => s.points[id];
		step('the scenario on the screen', { bike1, bike2, rebel: s.rebel, jarmen: s.jarmen, points: s.points });
		// Right on the ground deselects, as in the game; a left click there would order the selected to move.
		const deselect = async () => { await p.page.mouse.click(box.x + 60, box.y + 120, { button: 'right' }); await p.page.waitForTimeout(400); };
		// The selection after a way of selecting, and what its click picked: the last SELECTION and CLICK of the trace.
		const tryWay = async (way, id, label) => {
			await deselect();
			const pt = at(id);
			if (way === 'click')
				await p.page.mouse.click(pt.x, pt.y);
			else if (way === 'double')
				await p.page.mouse.dblclick(pt.x, pt.y);
			else {
				await p.page.mouse.move(pt.x - 45, pt.y - 45);
				await p.page.mouse.down();
				await p.page.mouse.move(pt.x + 45, pt.y + 45, { steps: 6 });
				await p.page.mouse.up();
			}
			// The trace reaches its file in blocks: the selection may come a little later.
			let selected = null;
			let lines = [];
			for (let i = 0; i < 12 && !selected?.includes(id); i++) {
				await p.page.waitForTimeout(500);
				lines = await readTrace();
				const last = lines.filter((l) => / SELECTION /.test(l)).pop() ?? '';
				selected = (last.match(/ids=([\d,]+)/)?.[1] ?? '').split(',').filter(Boolean).map(Number);
			}
			const click = lines.filter((l) => / CLICK /.test(l)).pop() ?? '';
			const ok = selected.includes(id);
			step(`${way} at ${label} (${id})`, { selected, ok, click: click.slice(0, 160) });
			if (!ok)
				finding(`a ${way} of the mouse at ${label} (${id}, ${pt.x},${pt.y}) did not select it: selection ${JSON.stringify(selected)}, the click ${click.slice(0, 160)}`);
			return ok;
		};
		// Before any swap: each bike has its Terrorist and can be selected.
		await tryWay('click', bike1, 'the first bike before a swap');
		// The swaps, by the mouse: the rider selected, then a click at the bike.
		await deselect();
		await p.page.mouse.click(at(s.rebel).x, at(s.rebel).y);
		await p.page.waitForTimeout(400);
		await p.page.mouse.click(at(bike1).x, at(bike1).y);
		await p.page.waitForTimeout(600);
		await deselect();
		await p.page.mouse.click(at(s.jarmen).x, at(s.jarmen).y);
		await p.page.waitForTimeout(400);
		await p.page.mouse.click(at(bike2).x, at(bike2).y);
		step('the Rebel and Jarmen Kell were sent onto the bikes');
		// They walk the few steps to the bikes and get on; the bikes stand where they stood.
		await p.page.waitForTimeout(10000);
		await shot(p, 'after-swaps');
		const results = {};
		for (const [label, id] of [['the Rebel\'s bike', bike1], ['Jarmen Kell\'s bike', bike2]])
			for (const way of ['click', 'box', 'double'])
				results[`${way} ${label}`] = await tryWay(way, id, label);
		// Riders who got off a bike must be let go: held, the control bar greyed out their buttons (04/11). The rider the
		// bike came with, whom the swap put off, selected with the mouse;
		// then the Attack Move of the actions above says whether the bar shows and enables it. (A pressed Attack Move waits for
		// its target, and the mouse then orders rather than selects: one rider only.) The game's time is the trace's.
		const fps = Number((s.lines.find((l) => / START /.test(l))?.match(/ fps=(\d+)/) ?? [0, 30])[1]);
		const gameSeconds = (lines) => {
			for (let i = lines.length - 1; i >= 0; i--) {
				const m = lines[i].match(/^(\d+) /);
				if (m)
					return Number(m[1]) / fps;
			}
			return 0;
		};
		const untilGame = (seconds) => until(p, `the game at ${seconds} s (trace)`, async () => gameSeconds(await readTrace()) >= seconds, 90);
		// The Attack Move buttons pressed while exactly that object was selected, from a frame on.
		const buttonsOf = (lines, id, from) => {
			let selection = [];
			const found = [];
			for (const l of lines) {
				const frame = Number(l.split(' ')[0]);
				const sel = l.match(/ SELECTION n=\d+ ids=(\S+)/);
				if (sel)
					selection = sel[1] === '-' ? [] : sel[1].split(',').map(Number);
				const b = l.match(/ ACTION button name=Command_AttackMove known=\d shown=(\d) enabled=(\d)/);
				if (b && frame >= from && selection.length === 1 && selection[0] === id)
					found.push({ frame, shown: Number(b[1]), enabled: Number(b[2]) });
			}
			return found;
		};
		const checkButtons = (label, id, found) => {
			step(`the Attack Move of ${label} (${id})`, { pressed: found });
			if (found.length === 0)
				finding(`no Attack Move was pressed while ${label} (${id}) alone was selected: the mouse did not select him in time`);
			else if (found.some((b) => b.shown === 1 && b.enabled === 0))
				finding(`${label} (${id}) got off a bike, and his Attack Move is shown but disabled: ${JSON.stringify(found)}`);
			else if (!found.some((b) => b.shown === 1 && b.enabled === 1))
				finding(`${label} (${id}) has no Attack Move shown on the command bar: ${JSON.stringify(found)}`);
		};
		const off = await scene();
		const swappedOff = Object.keys(off.ids).map(Number).filter((id) => ['GLAInfantryRebel', 'GLAInfantryTunnelDefender'].includes(off.ids[id])
			&& id !== s.rebel && off.points[id]).sort((a, b) => a - b)[0];
		if (await untilGame(28) !== null && swappedOff) {
			await deselect();
			await p.page.mouse.click(off.points[swappedOff].x, off.points[swappedOff].y);
			await untilGame(33);
			checkButtons('the rider the swap put off', swappedOff, buttonsOf(await readTrace(), swappedOff, 29 * fps));
		} else if (!swappedOff) {
			finding(`no rider the swap put off is on the screen: ${JSON.stringify(off.ids)}`);
		}
		const objects = (await readTrace()).filter((l) => / OBJECT /.test(l));
		step('the selection of the bikes after the swaps', { results, objects: objects.slice(-16) });
		writeFileSync(`${out}/rider-select.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// A vehicle whose crew Jarmen Kell sniped is taken by any infantry (04/11, v149/v150: none could be sent into it).
	// run-case.sh arms the scenario on Tournament Desert, a map of two starts: the GLA player's Jarmen Kell and a Rebel
	// at its start, an Ambulance of the bot (no weapon) between them and the bot, out of the Rebel's sight, and at the
	// bot's start its command center and a dozer. The trace plays the player: Jarmen Kell selected and his vehicle snipe
	// pressed; then the mouse, as the player: a click at the Ambulance (the target of the snipe), the Rebel selected and
	// a click at the Ambulance. The Rebel must get in (no longer drawn) and the Ambulance become the player's (the trace
	// selects it among the player's own objects). The trace says what each click sent (CMD): on v151 the second selected
	// the empty Ambulance instead of ordering the Rebel in (MSG_CREATE_SELECTED_GROUP, no MSG_ENTER).
	async 'unmanned-enter'() {
		const TRACE = '/tmp/unmanned-enter.trace';
		const ACTIONS = '/tmp/unmanned-enter.actions';
		const SNIPE = 'Command_GLAInfantryJarmenKellSnipeVehicleAttack';
		const VEHICLE = 'AmericaVehicleMedic';
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'GLA', 'tournament-desert');
		// The bot plays USA, whose command center and dozer the scenario gives it: a bot without a unit of its own, once
		// the Ambulance is neutral, or with a command center of another army, sells it and loses.
		await pickArmy(p.page, 'USA', 1);
		await p.page.waitForTimeout(600);
		// Late, the trace selects the player's Ambulance, which it finds only among the player's own objects (id=0 else).
		const actions = `6s select GLAInfantryJarmenKell\n6.2s button ${SNIPE}\n60s select ${VEHICLE}\n90s select ${VEHICLE}\n`;
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const box = await p.page.locator('iframe.engine').boundingBox();
		// The objects by their ids (DRAW), the points of the screen at them (PICK) and the last DRAW of each.
		const scene = async () => {
			const lines = await readTrace();
			const ids = {};
			const points = {};
			const draws = {};
			for (const l of lines) {
				let m = l.match(/ DRAW id=(\d+) t=(\S+)/);
				if (m) {
					ids[m[1]] = m[2];
					draws[m[1]] = l;
				}
				m = l.match(/ PICK want=(\d+) got=\d+ sx=(-?\d+) sy=(-?\d+)/);
				if (m)
					points[m[1]] = { x: box.x + Number(m[2]), y: box.y + Number(m[3]) };
			}
			const of = (t) => Object.keys(ids).filter((id) => ids[id] === t).map(Number).sort((a, b) => a - b);
			return { lines, ids, points, draws, vehicle: of(VEHICLE).find((id) => points[id]), rebel: of('GLAInfantryRebel')[0], jarmen: of('GLAInfantryJarmenKell')[0] };
		};
		const origins = () => serverLines(p, /objects of slot \d+ of the scenario stand from its start/).map((l) => l.slice(0, 200));
		let s = null;
		await until(p, 'Jarmen Kell, the Rebel and the Ambulance on the screen (DRAW, PICK)', async () => {
			s = await scene();
			return [s.vehicle, s.rebel, s.jarmen].every((id) => id && s.points[id]);
		}, 40);
		if (!s || ![s.vehicle, s.rebel, s.jarmen].every((id) => id && s.points[id])) {
			finding(`the scenario's units are not all on the screen: ${JSON.stringify({ vehicle: s?.vehicle, rebel: s?.rebel, jarmen: s?.jarmen, points: s?.points, origins: origins() })}`);
			writeFileSync(`${out}/unmanned-enter.trace`, (await readTrace()).join('\n'));
			await finish([p]);
			return;
		}
		const { vehicle, rebel, jarmen } = s;
		const at = (id) => s.points[id];
		step('the scenario on the screen', { vehicle, rebel, jarmen, points: { vehicle: at(vehicle), rebel: at(rebel), jarmen: at(jarmen) }, origins: origins() });
		const fps = Number((s.lines.find((l) => / START /.test(l))?.match(/ fps=(\d+)/) ?? [0, 30])[1]);
		const frameOf = (l) => Number((l.match(/^(\d+) /) ?? [0, -1])[1]);
		const lastFrame = (lines) => lines.reduce((f, l) => Math.max(f, frameOf(l)), 0);
		const after = (lines, from, re) => lines.filter((l) => frameOf(l) >= from && re.test(l));
		// The snipe: Jarmen Kell selected and his button pressed by the trace, then the click of the mouse at the target.
		let lines = [];
		await until(p, `Jarmen Kell's ${SNIPE} pressed (trace)`, async () => {
			lines = await readTrace();
			return lines.some((l) => / ACTION button name=/.test(l));
		}, 40);
		const pressed = lines.find((l) => / ACTION button name=/.test(l)) ?? '';
		step('Jarmen Kell selected and his snipe pressed', { select: (lines.find((l) => / ACTION select /.test(l)) ?? '').slice(0, 120), pressed: pressed.slice(0, 200) });
		if (!/ shown=1 enabled=1/.test(pressed))
			finding(`Jarmen Kell's vehicle snipe is not on the command bar: ${pressed || 'not pressed'}`);
		let from = lastFrame(lines);
		await p.page.mouse.click(at(vehicle).x, at(vehicle).y);
		await until(p, 'the command of the click at the Ambulance (trace)', async () => {
			lines = await readTrace();
			return after(lines, from, / CMD /).length > 0;
		}, 20);
		const snipe = { click: after(lines, from, / CLICK /).map((l) => l.slice(0, 160)), sent: after(lines, from, / CMD /).map((l) => l.slice(0, 160)) };
		step('the click at the Ambulance with the snipe', snipe);
		if (!snipe.sent.some((l) => new RegExp(`type=MSG_DO_WEAPON_AT_OBJECT .* o=${vehicle}\\b`).test(l)))
			finding(`the click at the Ambulance (${vehicle}) did not order the snipe: ${JSON.stringify(snipe)}`);
		// Jarmen Kell aims and shoots in about a second of the game. The camera may have moved a little since the first
		// points (it did on v151, right after the click): the points of the screen of the next PICK, after the snipe.
		from = lastFrame(lines);
		const picksSince = (lines, frame) => {
			const points = {};
			for (const l of lines) {
				const m = frameOf(l) > frame && l.match(/ PICK want=(\d+) got=\d+ sx=(-?\d+) sy=(-?\d+)/);
				if (m)
					points[m[1]] = { x: box.x + Number(m[2]), y: box.y + Number(m[3]) };
			}
			return points;
		};
		await until(p, 'the points of the Rebel and the Ambulance after the snipe (PICK)', async () => {
			lines = await readTrace();
			const fresh = picksSince(lines, from + 3 * fps);
			if (!fresh[rebel] || !fresh[vehicle])
				return false;
			Object.assign(s.points, fresh);
			return true;
		}, 40);
		// The Rebel: selected by a click, then a click at the empty Ambulance, which a player's mouse orders as entering.
		from = lastFrame(lines);
		await p.page.mouse.click(box.x + 60, box.y + 120, { button: 'right' });
		await p.page.waitForTimeout(400);
		await p.page.mouse.click(at(rebel).x, at(rebel).y);
		await until(p, 'the Rebel selected (trace)', async () => {
			lines = await readTrace();
			return (after(lines, from, / SELECTION /).pop() ?? '').includes(`ids=${rebel} `);
		}, 15);
		from = lastFrame(lines);
		await p.page.mouse.move(at(vehicle).x, at(vehicle).y, { steps: 4 });
		await p.page.waitForTimeout(300);
		await p.page.mouse.click(at(vehicle).x, at(vehicle).y);
		await poll(p, async () => {
			lines = await readTrace();
			return after(lines, from, / CMD /).length > 0;
		}, 10);
		const order = { click: after(lines, from, / CLICK /).map((l) => l.slice(0, 160)), sent: after(lines, from, / CMD /).map((l) => l.slice(0, 160)) };
		step('the Rebel sent to the empty Ambulance', order);
		if (!order.sent.some((l) => new RegExp(`type=MSG_ENTER .* o=${vehicle}\\b`).test(l)))
			finding(`the click of the selected Rebel (${rebel}) at the empty Ambulance (${vehicle}) did not order him in: ${JSON.stringify(order)}`);
		// He walks about 200 to it and gets in: no longer drawn in the snapshot of the DRAW of every 3 s. The trace reaches
		// its file in blocks, so the last snapshot may be cut: the one before it is whole.
		from = lastFrame(lines);
		const inside = () => {
			const draws = lines.filter((l) => frameOf(l) > from && / DRAW id=/.test(l));
			const frames = [...new Set(draws.map(frameOf))].sort((a, b) => a - b);
			if (frames.length < 2)
				return false;
			const whole = frames[frames.length - 2];
			return !draws.some((l) => frameOf(l) === whole && l.includes(` DRAW id=${rebel} `) && / h=0 /.test(l));
		};
		await poll(p, async () => {
			lines = await readTrace();
			return inside() && lastFrame(lines) >= from + 4 * fps;
		}, 40);
		const rebelIn = inside();
		step('the Rebel after the order', { inside: rebelIn, lastDraw: (lines.filter((l) => l.includes(` DRAW id=${rebel} `)).pop() ?? 'none').slice(0, 160) });
		// The Ambulance is the player's: the trace's select of it, at 60 s and 90 s of the game, finds it among the player's
		// own objects. (A click or a box of the mouse selects the neutral Ambulance too: v151 did both.)
		let owned = [];
		await until(p, `the trace's select of the ${VEHICLE} (60 s of the game)`, async () => {
			lines = await readTrace();
			owned = lines.filter((l) => new RegExp(` ACTION select t=${VEHICLE} `).test(l)).map((l) => l.slice(0, 120));
			return owned.length > 0;
		}, 60);
		const taken = owned.some((l) => l.includes(` id=${vehicle}`));
		step('the trace selects the player\'s Ambulance', { owned });
		if (!rebelIn || !taken)
			finding(`the Rebel (${rebel}) did not take the empty Ambulance (${vehicle}): ${rebelIn ? 'he is not drawn' : 'he is still drawn'}, and the player's own ${VEHICLE}: ${JSON.stringify(owned)}`);
		writeFileSync(`${out}/unmanned-enter.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// A formation (26/12, v368): Ctrl+F reached the server and the units kept their places at one speed, but no client
	// learned it, so the letter beside them never showed and players pressed the key again, which ended the formation.
	// Tournament Desert, a stand scenario of the USA player: three Missile Defenders and two Humvees, which are twice as
	// fast. All selected by the trace, a real Ctrl+F in the page, a click on the ground: every unit must be in a formation
	// as the client knows it, and the Humvees no faster than the soldiers. The page reloads in the match and must know the
	// formation again; a second Ctrl+F ends it.
	async 'formation'() {
		const TRACE = '/tmp/formation.trace';
		const ACTIONS = '/tmp/formation.actions';
		const SOLDIER = 'AmericaInfantryMissileDefender';
		const CAR = 'AmericaVehicleHumvee';
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'USA', 'tournament-desert');
		const actions = [`2s formed ${SOLDIER}`, `2s formed ${CAR}`, `2s watch ${SOLDIER}`, `2s watch ${CAR}`,
			`4s selectall ${SOLDIER}`, `4.2s selectadd ${CAR}`].join('\n') + '\n';
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const picture = async (name) => {
			const png = await engineFrame(p).evaluate(async () => {
				const blob = await window.commanders.snapshot();
				return await new Promise((resolve) => {
					const reader = new FileReader();
					reader.onload = () => resolve(String(reader.result).split(',')[1]);
					reader.readAsDataURL(blob);
				});
			}).catch(() => null);
			if (png)
				writeFileSync(`${out}/${p.name}-${name}.png`, Buffer.from(png, 'base64'));
		};
		let lines = [];
		// The last that the client wrote of each unit: 1 in a formation, 0 not.
		const formed = () => {
			const state = {};
			for (const l of lines) {
				const m = l.match(/ FORMED id=(\d+) t=(\S+) f=(\d)/);
				if (m)
					state[`${m[2]} ${m[1]}`] = Number(m[3]);
			}
			return state;
		};
		const all = (state, value) => Object.keys(state).length === 5 && Object.values(state).every((f) => f === value);
		const waitFor = (value, seconds) => poll(p, async () => {
			lines = await readTrace();
			return all(formed(), value);
		}, seconds);
		await until(p, 'the soldiers and the cars selected (trace)', async () => (await readTrace()).some((l) => / ACTION selectadd t=AmericaVehicleHumvee /.test(l)), 60);
		await p.page.waitForTimeout(700);
		await picture('selected');
		await p.page.keyboard.press('Control+f');
		await waitFor(1, 10);
		step('Ctrl+F: the units in a formation, as the client knows them', formed());
		if (!all(formed(), 1))
			finding(`after Ctrl+F the client does not know its five units in a formation: ${JSON.stringify(formed())}`);
		await p.page.waitForTimeout(500);
		await picture('formation');
		// The order to move: a click on the ground, up and to the right of the units.
		const box = await p.page.locator('iframe.engine').boundingBox();
		await p.page.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.22);
		await p.page.waitForTimeout(5000);
		await picture('formation-moves');
		lines = await readTrace();
		// The speed of each unit: how far it went between the frames of WATCH a second apart, the fastest second of the walk.
		const fps = Number((lines.find((l) => / START /.test(l))?.match(/ fps=(\d+)/) ?? [0, 30])[1]);
		const places = {};
		for (const l of lines) {
			const m = l.match(/^(\d+) .*WATCH id=(\d+) t=(\S+) at=(-?[\d.]+),(-?[\d.]+)/);
			if (m)
				(places[`${m[3]} ${m[2]}`] ??= new Map()).set(Number(m[1]), [Number(m[4]), Number(m[5])]);
		}
		const speeds = {};
		for (const [unit, at] of Object.entries(places)) {
			speeds[unit] = 0;
			// The frame a second later, or the next one that the client showed: at the speed of the stand it shows one of four.
			const frames = [...at.keys()].sort((a, b) => a - b);
			for (const frame of frames) {
				const later = frames.find((f) => f >= frame + fps);
				if (later !== undefined && later < frame + 2 * fps)
					speeds[unit] = Math.max(speeds[unit], Math.hypot(at.get(later)[0] - at.get(frame)[0], at.get(later)[1] - at.get(frame)[1]) * fps / (later - frame));
			}
			speeds[unit] = Math.round(speeds[unit] * 10) / 10;
		}
		step('the speed of each unit of the formation, a second', speeds);
		const of = (template) => Object.entries(speeds).filter(([unit]) => unit.startsWith(template)).map(([, speed]) => speed);
		if (of(SOLDIER).length !== 3 || of(CAR).length !== 2 || Math.min(...of(SOLDIER)) < 5)
			finding(`the units of the formation did not move: ${JSON.stringify(speeds)}`);
		else if (Math.max(...of(CAR)) > Math.max(...of(SOLDIER)) * 1.25)
			finding(`the Humvees of the formation were faster than its soldiers: ${JSON.stringify(speeds)}`);
		// The page reloaded in the match: the new connection learns the formation again.
		writeFileSync(`${out}/formation.trace`, lines.join('\n'));
		await p.page.reload();
		if (await p.page.getByRole('button', { name: 'CHOOSE THE FOLDER', exact: true }).waitFor({ timeout: 15000 }).then(() => true).catch(() => false))
			await p.page.setInputFiles('input[type=file]', ZH);
		await until(p, 'BACK TO THE GAME after the reload', () => p.page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first().isVisible(), 60);
		await poll(p, async () => await engineFrame(p)?.evaluate(() => typeof window.commanders?.writeEngineFile === 'function').catch(() => false), 30);
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await p.page.getByRole('button', { name: 'BACK TO THE GAME', exact: true }).first().click();
		await until(p, 'the match again', () => p.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true), 60);
		lines = [];
		await waitFor(1, 20);
		step('after the reload: the units in a formation, as the client knows them', formed());
		if (!all(formed(), 1))
			finding(`after a reload of the page the client does not know its five units in a formation: ${JSON.stringify(formed())}`);
		await until(p, 'the units selected again (trace)', async () => (await readTrace()).some((l) => / ACTION selectadd t=AmericaVehicleHumvee /.test(l)), 30);
		await p.page.waitForTimeout(700);
		await picture('formation-after-reload');
		await p.page.keyboard.press('Control+f');
		await waitFor(0, 10);
		step('Ctrl+F again: the formation ended', formed());
		if (!all(formed(), 0))
			finding(`after the second Ctrl+F the client still knows units in a formation: ${JSON.stringify(formed())}`);
		await p.page.waitForTimeout(500);
		await picture('formation-ended');
		writeFileSync(`${out}/formation-after-reload.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await finish([p]);
	},
	// A hijacker in the car he took is hidden, masked and unselectable (08/11, v182): the clients of the server, which run
	// no logic, still drew him on the car, to every player. Tournament Desert, the stand scenario of unmanned-enter with the
	// GLA player's Hijacker at its start and the bot's Ambulance (no weapon) 200 from it towards the bot. The Hijacker is
	// selected by a click, then a click at the Ambulance, which a player's mouse orders as the hijack: he must get in, no
	// longer drawn in the snapshots of the trace, and the Ambulance become the player's (the trace selects it among the
	// player's own objects at 60 s of the game).
	async 'hijack'() {
		const TRACE = '/tmp/hijack.trace';
		const ACTIONS = '/tmp/hijack.actions';
		const VEHICLE = 'AmericaVehicleMedic';
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'GLA', 'tournament-desert');
		await pickArmy(p.page, 'USA', 1);
		await p.page.waitForTimeout(600);
		const actions = `60s select ${VEHICLE}\n90s select ${VEHICLE}\n`;
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const box = await p.page.locator('iframe.engine').boundingBox();
		const scene = async () => {
			const lines = await readTrace();
			const ids = {};
			const points = {};
			for (const l of lines) {
				let m = l.match(/ DRAW id=(\d+) t=(\S+)/);
				if (m)
					ids[m[1]] = m[2];
				m = l.match(/ PICK want=(\d+) got=\d+ sx=(-?\d+) sy=(-?\d+)/);
				if (m)
					points[m[1]] = { x: box.x + Number(m[2]), y: box.y + Number(m[3]) };
			}
			const of = (t) => Object.keys(ids).filter((id) => ids[id] === t).map(Number).sort((a, b) => a - b);
			return { lines, points, vehicle: of(VEHICLE).find((id) => points[id]), hijacker: of('GLAInfantryHijacker')[0] };
		};
		let s = null;
		await until(p, 'the Hijacker and the Ambulance on the screen (DRAW, PICK)', async () => {
			s = await scene();
			return [s.vehicle, s.hijacker].every((id) => id && s.points[id]);
		}, 40);
		if (!s || ![s.vehicle, s.hijacker].every((id) => id && s.points[id])) {
			finding(`the scenario's units are not both on the screen: ${JSON.stringify({ vehicle: s?.vehicle, hijacker: s?.hijacker, points: s?.points })}`);
			writeFileSync(`${out}/hijack.trace`, (await readTrace()).join('\n'));
			await finish([p]);
			return;
		}
		const { vehicle, hijacker } = s;
		const at = (id) => s.points[id];
		step('the scenario on the screen', { vehicle, hijacker, points: { vehicle: at(vehicle), hijacker: at(hijacker) } });
		const fps = Number((s.lines.find((l) => / START /.test(l))?.match(/ fps=(\d+)/) ?? [0, 30])[1]);
		const frameOf = (l) => Number((l.match(/^(\d+) /) ?? [0, -1])[1]);
		const lastFrame = (lines) => lines.reduce((f, l) => Math.max(f, frameOf(l)), 0);
		const after = (lines, from, re) => lines.filter((l) => frameOf(l) >= from && re.test(l));
		let lines = s.lines;
		// The Hijacker: selected by a click, then a click at the bot's Ambulance, which a player's mouse orders as the hijack.
		let from = lastFrame(lines);
		await p.page.mouse.click(box.x + 60, box.y + 120, { button: 'right' });
		await p.page.waitForTimeout(400);
		await p.page.mouse.click(at(hijacker).x, at(hijacker).y);
		await until(p, 'the Hijacker selected (trace)', async () => {
			lines = await readTrace();
			return (after(lines, from, / SELECTION /).pop() ?? '').includes(`ids=${hijacker} `);
		}, 15);
		from = lastFrame(lines);
		await p.page.mouse.move(at(vehicle).x, at(vehicle).y, { steps: 4 });
		await p.page.waitForTimeout(300);
		await p.page.mouse.click(at(vehicle).x, at(vehicle).y);
		await poll(p, async () => {
			lines = await readTrace();
			return after(lines, from, / CMD /).length > 0;
		}, 10);
		const order = { click: after(lines, from, / CLICK /).map((l) => l.slice(0, 160)), sent: after(lines, from, / CMD /).map((l) => l.slice(0, 160)) };
		step('the Hijacker sent to the Ambulance', order);
		if (!order.sent.some((l) => new RegExp(` o=${vehicle}\\b`).test(l)))
			finding(`the click of the selected Hijacker (${hijacker}) at the Ambulance (${vehicle}) sent no order for it: ${JSON.stringify(order)}`);
		// He runs about 200 to it and takes it: from then on not drawn in a whole snapshot (the last one may be cut).
		from = lastFrame(lines);
		const inside = () => {
			const draws = lines.filter((l) => frameOf(l) > from && / DRAW id=/.test(l));
			const frames = [...new Set(draws.map(frameOf))].sort((a, b) => a - b);
			if (frames.length < 2)
				return false;
			const whole = frames[frames.length - 2];
			return !draws.some((l) => frameOf(l) === whole && l.includes(` DRAW id=${hijacker} `) && / h=0 /.test(l));
		};
		let owned = [];
		await until(p, `the trace's select of the ${VEHICLE} (60 s of the game)`, async () => {
			lines = await readTrace();
			owned = lines.filter((l) => new RegExp(` ACTION select t=${VEHICLE} `).test(l)).map((l) => l.slice(0, 120));
			return owned.length > 0;
		}, 60);
		await poll(p, async () => {
			lines = await readTrace();
			return inside() && lastFrame(lines) >= from + 4 * fps;
		}, 20);
		const hidden = inside();
		const lastDraw = (lines.filter((l) => l.includes(` DRAW id=${hijacker} `)).pop() ?? 'none').slice(0, 160);
		const taken = owned.some((l) => l.includes(` id=${vehicle}`));
		step('the Hijacker after the order', { hidden, lastDraw, owned });
		if (!taken)
			finding(`the Hijacker (${hijacker}) did not take the Ambulance (${vehicle}): the trace's select of the player's ${VEHICLE}: ${JSON.stringify(owned)}`);
		else if (!hidden)
			finding(`the Hijacker (${hijacker}) took the Ambulance (${vehicle}) but is still drawn: ${lastDraw}`);
		writeFileSync(`${out}/hijack.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// What the logic does to drawables, which the client of the server runs no logic for (08/11): a structure that
	// collapses shakes and sinks by its instance matrix, and the logic times animations, which the server now sends
	// (ENGINE_EVENT_ANIMATION): a Nuke Cannon that deploys shows the frame of its deploy every frame, a Hacker unpacks in
	// a time of the logic. Tournament Desert, run-case.sh: the China player's Nuke Cannon and Hacker, the bot's highrise
	// 240 from the player's start at a tenth of its health. The trace has the Hacker hack the internet and selects the
	// cannon; a click at the highrise orders the attack, as a player's mouse does, and one shell brings it down. The trace
	// watches the highrise every frame (WATCH im=: the move of its instance matrix): it must shake (x or y) and sink (z).
	// And the client must apply timings of the server (ANIMATION applied=1): the Hacker's and the cannon's frames.
	async 'looks'() {
		const TRACE = '/tmp/looks.trace';
		const ACTIONS = '/tmp/looks.actions';
		const TOWER = 'CivilianHighrise01';
		const CANNON = 'ChinaVehicleNukeLauncher';
		const HACKER = 'ChinaInfantryHacker';
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'China', 'tournament-desert');
		await pickArmy(p.page, 'USA', 1);
		await p.page.waitForTimeout(600);
		const actions = `0s watch ${TOWER}\n3s select ${HACKER}\n4s button Command_ChinaInfantryHackerInternetHack\n8s select ${CANNON}\n`;
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const box = await p.page.locator('iframe.engine').boundingBox();
		const frameOf = (l) => Number((l.match(/^(\d+) /) ?? [0, -1])[1]);
		const lastFrame = (lines) => lines.reduce((f, l) => Math.max(f, frameOf(l)), 0);
		const scene = async () => {
			const lines = await readTrace();
			const ids = {};
			const points = {};
			for (const l of lines) {
				let m = l.match(/ DRAW id=(\d+) t=(\S+)/);
				if (m)
					ids[m[1]] = m[2];
				m = l.match(/ PICK want=(\d+) got=\d+ sx=(-?\d+) sy=(-?\d+)/);
				if (m)
					points[m[1]] = { x: box.x + Number(m[2]), y: box.y + Number(m[3]) };
			}
			const of = (t) => Object.keys(ids).filter((id) => ids[id] === t).map(Number).sort((a, b) => a - b);
			return { lines, points, tower: of(TOWER)[0], cannon: of(CANNON)[0], hacker: of(HACKER)[0] };
		};
		let s = null;
		await until(p, 'the highrise on the screen and the cannon selected (DRAW, PICK, SELECTION)', async () => {
			s = await scene();
			return s.tower && s.points[s.tower] && s.cannon && s.lines.some((l) => / SELECTION /.test(l) && l.includes(`ids=${s.cannon} `));
		}, 40);
		if (!s || !s.tower || !s.points[s.tower] || !s.cannon) {
			finding(`the scenario is not on the screen: ${JSON.stringify({ tower: s?.tower, cannon: s?.cannon, hacker: s?.hacker, points: s?.points })}`);
			writeFileSync(`${out}/looks.trace`, (await readTrace()).join('\n'));
			await finish([p]);
			return;
		}
		const { tower, cannon, hacker } = s;
		let lines = s.lines;
		let from = lastFrame(lines);
		const at = s.points[tower];
		await p.page.mouse.move(at.x, at.y, { steps: 4 });
		await p.page.waitForTimeout(300);
		await p.page.mouse.click(at.x, at.y);
		await poll(p, async () => {
			lines = await readTrace();
			// Not any order: the one that selected the cannon can be of the same frame as the last line read before the click.
			return lines.some((l) => frameOf(l) >= from && / CMD /.test(l) && new RegExp(` o=${tower}\\b`).test(l));
		}, 10);
		const sent = lines.filter((l) => frameOf(l) >= from && / CMD /.test(l)).map((l) => l.slice(0, 160));
		step('the cannon sent at the highrise', { tower, cannon, hacker, at, sent });
		if (!sent.some((l) => new RegExp(` o=${tower}\\b`).test(l)))
			finding(`the click of the selected Nuke Cannon (${cannon}) at the highrise (${tower}) sent no order for it: ${JSON.stringify(sent)}`);
		// The highrise as it is drawn every frame: the move of its instance matrix, x, y, z.
		const moves = () => lines.map((l) => l.match(new RegExp(` WATCH id=${tower} t=${TOWER} .* im=(\\S+)`))).filter(Boolean)
			.map((m) => (m[1] === '-' ? [0, 0, 0] : m[1].split(',').slice(0, 3).map(Number)));
		const shook = () => moves().some(([x, y]) => Math.abs(x) > 0.01 || Math.abs(y) > 0.01);
		const sank = () => moves().reduce((low, [, , z]) => Math.min(low, z), 0);
		// It deploys (3.3 s), fires and the shell flies; the highrise waits up to a second to fall, then sinks in about one.
		await until(p, 'the highrise shaking and sunk (WATCH im=)', async () => {
			lines = await readTrace();
			return shook() && sank() < -4;
		}, 50);
		const timings = (id, timing) => lines.filter((l) => new RegExp(` ANIMATION id=${id} timing=${timing} `).test(l));
		const applied = (list) => list.filter((l) => / applied=1/.test(l)).length;
		const hackerTimings = timings(hacker, '\\d');
		const cannonFrames = timings(cannon, 2);
		const watched = moves();
		step('the looks', { watches: watched.length, shook: shook(), sankTo: Number(sank().toFixed(2)),
			hacker: { timings: hackerTimings.length, applied: applied(hackerTimings), first: (hackerTimings[0] ?? '').slice(0, 120) },
			cannon: { frames: cannonFrames.length, applied: applied(cannonFrames), first: (cannonFrames[0] ?? '').slice(0, 120) } });
		if (watched.length === 0)
			finding(`no WATCH of the highrise (${tower}) in the trace`);
		else if (!shook())
			finding(`the highrise (${tower}) did not shake as it collapsed: no move sideways in ${watched.length} watches`);
		if (watched.length > 0 && !(sank() < -4))
			finding(`the highrise (${tower}) did not sink as it collapsed: its lowest move down was ${sank().toFixed(2)} in ${watched.length} watches`);
		if (hacker && applied(hackerTimings) === 0)
			finding(`the client applied no timing of the Hacker's animation (${hacker}): ${hackerTimings.length} in the trace`);
		if (applied(cannonFrames) < 10)
			finding(`the client applied ${applied(cannonFrames)} frames of the Nuke Cannon's deploy (${cannon}), not at least 10: ${cannonFrames.length} in the trace`);
		writeFileSync(`${out}/looks.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// The GLA Worker's switch between its real and its fake buildings (04/11, v149): the fake ones came, the way back did
	// nothing. Each toggle is an object upgrade whose CommandSetUpgrade changes the Worker's command set, and the way back
	// takes itself and the fake one away as it runs. The trace plays the player: the Worker selected, then each toggle
	// pressed on the set the other brings, twice round. A toggle that the bar does not show or enable is the bug.
	async 'worker-command-set'() {
		const TRACE = '/tmp/worker-command-set.trace';
		const ACTIONS = '/tmp/worker-command-set.actions';
		const FAKE = 'Command_UpgradeGLAWorkerFakeCommandSet';
		const REAL = 'Command_UpgradeGLAWorkerRealCommandSet';
		const presses = [[4, FAKE], [8, REAL], [12, FAKE], [16, REAL], [20, FAKE]];
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'GLA');
		const actions = ['2s select GLAInfantryWorker'].concat(presses.map(([s, b]) => `${s}s button ${b}`)).join('\n') + '\n';
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		let lines = [];
		const pressed = () => lines.map((l) => l.match(/ ACTION button name=(\S+) known=(\d) shown=(\d) enabled=(\d)/)).filter(Boolean)
			.map((m) => ({ name: m[1], known: Number(m[2]), shown: Number(m[3]), enabled: Number(m[4]) }));
		await until(p, `the ${presses.length} presses of the toggles (trace)`, async () => {
			lines = await readTrace();
			return pressed().length >= presses.length;
		}, 90);
		const select = lines.find((l) => / ACTION select t=GLAInfantryWorker /.test(l)) ?? '';
		const got = pressed();
		step('the Worker and the toggles pressed', { select: select.slice(0, 120), pressed: got });
		if (!/ id=[1-9]/.test(select))
			finding(`the Worker was not selected: ${select || 'no select in the trace'}`);
		presses.forEach(([s, name], i) => {
			const what = name === FAKE ? 'switch to the fake buildings' : 'switch back to the real buildings';
			const g = got[i];
			if (!g || g.name !== name)
				finding(`press ${i + 1} at ${s} s (${name}) is not in the trace: ${JSON.stringify(g)}`);
			else if (!g.known || !g.shown || !g.enabled)
				finding(`press ${i + 1} at ${s} s: the Worker's ${what} (${name}) is not on the command bar: shown=${g.shown} enabled=${g.enabled}`);
		});
		writeFileSync(`${out}/worker-command-set.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// The paratroopers of a paradrop come down under their chutes (05/11, v150): no chute showed. A ParachuteContain hides
	// its chute until it opened, which only its update knew, and the client of the server runs none: the chute stayed
	// hidden. run-case.sh gives the USA player the Paradrop science; the trace plays the player: the power 250 to the side
	// of its command center. Each draw of an opened chute (model condition PARACHUTING, bit 9) must show it.
	// And its rider must hang under it (08/11, v182): the chutes came down empty, as the client placed a rider only when
	// it went into its parachute, which was then still at the corner of the map (0,0) where the client makes an object, and
	// not as the chute moved; the trace of v160 already drew the paratroopers there. In each snapshot of the trace (its
	// frame), an opened chute needs a shown unit of the paradrop (one ever drawn PARACHUTING) within RIDER_DISTANCE.
	// And the opened chutes must sway (08/11): the update of the parachute turns its drawable on a spring every frame
	// (60 degrees a second at most at the start), which the client did not run, so the chutes came down stiff. The trace
	// watches the chutes every frame (WATCH im=: the pitch and roll of the instance matrix); one of an opened chute must
	// lean more than SWAY_DEGREES.
	async 'paradrop'() {
		const TRACE = '/tmp/paradrop.trace';
		const ACTIONS = '/tmp/paradrop.actions';
		const PARACHUTING = 9n;
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'USA');
		// QA_PARADROP_CLICK=x,y: the way of an engine without the action power, the button of the command center and a
		// click at that point of the world, as a player does (the probe of the bug on the live v150).
		const click = (process.env.QA_PARADROP_CLICK ?? '').split(',').map(Number);
		const actions = click.length === 2 && click.every(Number.isFinite)
			? `0s watch AmericaParachute\n2s select AmericaCommandCenter\n3s button Command_Paradrop\n3.5s click ${click[0]} ${click[1]}\n`
			: '0s watch AmericaParachute\n3s power Command_Paradrop AmericaCommandCenter 250 0\n';
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, actions]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		let lines = [];
		// The chutes as the trace draws every drawable each 3 s: the high and the low 64 bits of the model condition.
		const chutes = () => lines.map((l) => l.match(/ DRAW id=(\d+) t=AmericaParachute at=\S+ c=([0-9a-f]{16})([0-9a-f]{16}) h=(\d)/))
			.filter(Boolean).map((m) => ({ id: Number(m[1]), open: ((BigInt('0x' + m[3]) >> PARACHUTING) & 1n) === 1n, hidden: m[4] === '1' }));
		await until(p, 'the opened chutes of the paradrop (trace)', async () => {
			lines = await readTrace();
			return chutes().filter((c) => c.open).length >= 3;
		}, 90);
		const power = lines.find((l) => / ACTION power /.test(l)) ?? '';
		const all = chutes();
		const opened = all.filter((c) => c.open);
		const hidden = opened.filter((c) => c.hidden);
		// Every drawable of the trace with its frame and place, for the riders of the opened chutes.
		const RIDER_DISTANCE = 60;
		const draws = lines.map((l) => l.match(/^(\d+) DRAW id=(\d+) t=(\S+) at=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+) c=([0-9a-f]{16})([0-9a-f]{16}) h=(\d)/))
			.filter(Boolean).map((m) => ({ frame: Number(m[1]), id: Number(m[2]), t: m[3], x: Number(m[4]), y: Number(m[5]),
				z: Number(m[6]), parachuting: ((BigInt('0x' + m[8]) >> PARACHUTING) & 1n) === 1n, hidden: m[9] === '1' }));
		const riderIds = new Set(draws.filter((d) => d.t !== 'AmericaParachute' && d.parachuting).map((d) => d.id));
		const riders = draws.filter((d) => riderIds.has(d.id) && !d.hidden);
		const openDraws = draws.filter((d) => d.t === 'AmericaParachute' && d.parachuting);
		const nearest = (c) => riders.filter((r) => r.frame === c.frame)
			.reduce((best, r) => Math.min(best, Math.hypot(r.x - c.x, r.y - c.y, r.z - c.z)), Infinity);
		const empty = openDraws.filter((c) => !(nearest(c) <= RIDER_DISTANCE));
		const sample = empty[0];
		const far = sample ? riders.filter((r) => r.frame === sample.frame).slice(0, 2).map((r) => `${r.t} ${r.id} at ${r.x},${r.y},${r.z}`) : [];
		// The sway of the opened chutes, every frame: the largest lean of the instance matrix, and how many watches had one.
		const SWAY_DEGREES = 1;
		const openIds = new Set(opened.map((c) => c.id));
		const watches = lines.map((l) => l.match(/ WATCH id=(\d+) t=AmericaParachute .* im=(\S+)/)).filter((m) => m && openIds.has(Number(m[1])));
		const leans = watches.map((m) => m[2] === '-' ? 0 : Math.max(...m[2].split(',').slice(3, 5).map((v) => Math.abs(Number(v)))));
		const sway = leans.reduce((a, b) => Math.max(a, b), 0);
		step('the paradrop and its chutes', { power: power.slice(0, 160), draws: all.length, opened: opened.length, hidden: hidden.length,
			riders: riderIds.size, emptyChutes: empty.length, watches: watches.length, withMatrix: watches.filter((m) => m[2] !== '-').length,
			swayDegrees: Number(sway.toFixed(2)) });
		const used = / ACTION power name=\S+ known=1 source=[1-9]/.test(power)
			|| lines.some((l) => / ACTION click .*msg=MSG_DO_SPECIAL_POWER_AT_LOCATION/.test(l));
		if (!used)
			finding(`the paradrop was not used: ${power || lines.filter((l) => / ACTION /.test(l)).slice(-3).join(' | ') || 'no action in the trace'}`);
		else if (all.length === 0)
			finding('no parachute in the trace: the paradrop dropped none that the client has');
		else if (opened.length === 0)
			finding(`no parachute opened (PARACHUTING) in the trace: ${all.length} draws, all closed`);
		else if (hidden.length > 0)
			finding(`${hidden.length} of ${opened.length} draws of opened parachutes hid the chute`);
		else if (riderIds.size === 0)
			finding(`no unit of the paradrop drawn PARACHUTING in the trace: ${opened.length} draws of opened chutes`);
		else if (empty.length > 0)
			finding(`${empty.length} of ${openDraws.length} draws of opened parachutes had no shown rider within ${RIDER_DISTANCE}: `
				+ `frame ${sample.frame}, chute ${sample.id} at ${sample.x},${sample.y},${sample.z}; riders then: ${far.join('; ') || 'none shown'}`);
		if (used && opened.length > 0 && watches.length === 0)
			finding('no WATCH of an opened parachute in the trace: the engine does not watch AmericaParachute');
		else if (used && opened.length > 0 && !(sway > SWAY_DEGREES))
			finding(`the opened parachutes did not sway: the largest lean of ${watches.length} watches was ${sway.toFixed(2)} degrees `
				+ `(${watches.filter((m) => m[2] !== '-').length} with an instance matrix)`);
		writeFileSync(`${out}/paradrop.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// A drone without a master, like the prize that the scripts of a Casino map give a player: the mouse selects it and a
	// click at the ground moves it, which the server carries out. The Battle Drone that the upgrade of a Humvee gives it
	// stays unselectable while the Humvee is its master. Up to v215 every drone was NO_SELECT: the trace had no PICK of the
	// free drone (it picks only what may be selected), and the mouse selected nothing.
	async 'drone-select'() {
		const TRACE = '/tmp/drone-select.trace';
		const ACTIONS = '/tmp/drone-select.actions';
		const FREE = 'AmericaVehicleHellfireDrone';
		const SLAVED = 'AmericaVehicleBattleDrone';
		const MOVED = 60;
		const BOX_X = 55;
		const BOX_Y = 45;
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'USA');
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, `0s watch ${FREE}\n`]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const box = await p.page.locator('iframe.engine').boundingBox();
		const frameOf = (l) => Number((l.match(/^(\d+) /) ?? [0, -1])[1]);
		const lastFrame = (lines) => lines.reduce((f, l) => Math.max(f, frameOf(l)), 0);
		const after = (lines, from, re) => lines.filter((l) => frameOf(l) >= from && re.test(l));
		// The objects by their ids and places (DRAW), and the points of the screen of the selectable ones (PICK).
		const scene = (lines) => {
			const ids = {};
			const at = {};
			const points = {};
			const picked = {};
			for (const l of lines) {
				let m = l.match(/ DRAW id=(\d+) t=(\S+) at=(-?[\d.]+),(-?[\d.]+)/);
				if (m) {
					ids[m[1]] = m[2];
					at[m[1]] = { frame: frameOf(l), x: Number(m[3]), y: Number(m[4]) };
				}
				m = l.match(/ PICK want=(\d+) got=(\d+) sx=(-?\d+) sy=(-?\d+)/);
				if (m) {
					points[m[1]] = { x: box.x + Number(m[3]), y: box.y + Number(m[4]) };
					picked[m[1]] = Number(m[2]);
				}
			}
			const of = (t) => Object.keys(ids).filter((id) => ids[id] === t).map(Number).sort((a, b) => a - b);
			return { at, points, picked, free: of(FREE)[0], slaved: of(SLAVED), humvee: of('AmericaVehicleHumvee')[0] };
		};
		let lines = [];
		let s = null;
		await until(p, `the ${FREE}, the Humvee and its ${SLAVED} drawn, and the Humvee picked (DRAW, PICK)`, async () => {
			lines = await readTrace();
			s = scene(lines);
			return s.free && s.humvee && s.slaved.length > 0 && s.points[s.humvee];
		}, 40);
		// A few more probes of the picks (each 3 s) for the free drone.
		await poll(p, async () => {
			lines = await readTrace();
			s = scene(lines);
			return s.free && s.points[s.free];
		}, 12);
		const origins = serverLines(p, /objects of slot \d+ of the scenario stand from its start/).map((l) => l.slice(0, 200));
		step('the drones on the screen', { free: s?.free, slaved: s?.slaved, humvee: s?.humvee, freePick: s?.free ? s.points[s.free] ?? null : null, origins });
		const slavedPicks = (s?.slaved ?? []).filter((id) => s.points[id]);
		if (slavedPicks.length > 0)
			finding(`the ${SLAVED} of the Humvee, which it keeps, is selectable (PICK of ${slavedPicks.join(',')})`);
		if (!s?.free || !s.points[s.free] || s.picked[s.free] !== s.free) {
			finding(`the ${FREE} without a master is not selectable on the client: ${s?.free ? `PICK ${s.points[s.free] ? `got=${s.picked[s.free]}` : 'none'}` : 'not drawn'}`);
			writeFileSync(`${out}/drone-select.trace`, (await readTrace()).join('\n'));
			await finish([p]);
			return;
		}
		const free = s.free;
		// A box of the mouse around the free drone, after a right click that clears the selection. Not a click: the drone
		// without a master hovers about, 30 points of the screen and more between the picks of the trace (each 5 s), and on
		// v219 a click at its last pick, 50 frames later, missed it. The box is around its newest pick.
		let from = lastFrame(lines);
		await p.page.mouse.click(box.x + 60, box.y + 120, { button: 'right' });
		await p.page.waitForTimeout(400);
		lines = await readTrace();
		s = scene(lines);
		const centre = s.points[free];
		const drag = { x0: centre.x - BOX_X, y0: centre.y - BOX_Y, x1: centre.x + BOX_X, y1: centre.y + BOX_Y };
		await p.page.mouse.move(drag.x0, drag.y0, { steps: 2 });
		await p.page.mouse.down();
		await p.page.mouse.move(drag.x1, drag.y1, { steps: 8 });
		await p.page.mouse.up();
		await poll(p, async () => {
			lines = await readTrace();
			return (after(lines, from, / SELECTION /).pop() ?? '').includes(`ids=${free}`);
		}, 15);
		const last = after(lines, from, / SELECTION /).pop() ?? 'none';
		const selected = (last.match(/ ids=(\S+)/) ?? [0, ''])[1].split(',').map(Number);
		const selection = last.slice(0, 160);
		step('the box of the mouse around the free drone', { drag, selection, humvee: s.points[s.humvee] ?? null });
		if (selected.some((id) => s.slaved.includes(id)))
			finding(`the box of the mouse selected the ${SLAVED} that the Humvee keeps: ${selection}`);
		if (!selected.includes(free)) {
			finding(`a box of the mouse around the ${FREE} (${free}) did not select it: ${selection}`);
			writeFileSync(`${out}/drone-select.trace`, lines.join('\n'));
			await finish([p]);
			return;
		}
		// A click at the ground, 100 points of the screen or more from everything that the trace picked and from the box:
		// the order to move.
		const taken = [...Object.values(s.points), centre];
		const ground = [[0.5, 0.3], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7], [0.5, 0.75]]
			.map(([fx, fy]) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy }))
			.find((g) => taken.every((t) => Math.hypot(t.x - g.x, t.y - g.y) >= 100));
		if (!ground) {
			finding(`no point of the ground away from the picked objects to move the drone to: ${JSON.stringify(taken)}`);
			await finish([p]);
			return;
		}
		from = lastFrame(lines);
		const before = s.at[free];
		await p.page.mouse.move(ground.x, ground.y, { steps: 4 });
		await p.page.waitForTimeout(300);
		await p.page.mouse.click(ground.x, ground.y);
		await poll(p, async () => {
			lines = await readTrace();
			return after(lines, from, / CMD /).length > 0;
		}, 10);
		const order = { click: after(lines, from, / CLICK /).map((l) => l.slice(0, 160)), sent: after(lines, from, / CMD /).map((l) => l.slice(0, 160)) };
		step('the click at the ground', order);
		const moveTo = order.sent.map((l) => l.match(/type=MSG_DO_MOVETO\b.* at=(-?[\d.]+),(-?[\d.]+)/)).find(Boolean);
		if (!moveTo) {
			finding(`the click at the ground with the ${FREE} selected sent no move: ${JSON.stringify(order)}`);
			writeFileSync(`${out}/drone-select.trace`, lines.join('\n'));
			await finish([p]);
			return;
		}
		// The server moves it: its place in the DRAW of every 3 s, MOVED or more nearer the place of the order than it was
		// (it hovers about by itself, 30 or so).
		const target = { x: Number(moveTo[1]), y: Number(moveTo[2]) };
		const away = (at) => Math.hypot(at.x - target.x, at.y - target.y);
		let nearer = 0;
		await poll(p, async () => {
			lines = await readTrace();
			const now = scene(lines).at[free];
			nearer = now && now.frame > from ? away(before) - away(now) : 0;
			return nearer >= MOVED;
		}, 20);
		step('the free drone after the order', { from: before, target, nearer: Math.round(nearer), now: scene(lines).at[free] });
		if (!(nearer >= MOVED))
			finding(`the ${FREE} (${free}) did not go to the place of the order: ${Math.round(nearer)} nearer than it was, of ${Math.round(away(before))}`);
		writeFileSync(`${out}/drone-select.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// Contra X, the Widow of the Cybernetic General jumps (Command_AmericaVehicleWidowJump): the jump's OCL puts a rider of
	// its mode into the Widow (RiderChangeContain), whose entry evacuates the old rider, who dies outside within a frame.
	// No view showed him out: the client destroyed him while he rode, which scuttled the Widow on the client alone, and it
	// stayed unselectable for the rest of the match (the Laser General's Omega Cannon the same, by its shield). The PICK of
	// the trace probes what a click at each selectable object picks, every 3 s: the Widow must keep its PICK after the jump.
	async 'contra-widow-jump'() {
		const TRACE = '/tmp/contra-widow-jump.trace';
		const ACTIONS = '/tmp/contra-widow-jump.actions';
		const WIDOW = 'Cybr_AmericaVehicleWidow';
		const SETTLE = 150; // frames of the logic after the button: the jump's riders came and went
		const p = await newPlayer('qa', { folderAccess: true, engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createContraRoom(p);
		// The jump recharges 20 s from the Widow's creation (SpecialAbilityWidowJump, ReloadTime 20000; at 3 s its button was
		// at 2 %, readyFrame 620): the press comes at 25 s of the game, the Widow selected again just before. A stand in real
		// time (REAL_TIME of suite.py): the client counts the recharge in frames of its own, 30 a real second.
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)),
			[ACTIONS, `2s select ${WIDOW}\n24s select ${WIDOW}\n25s button Command_AmericaVehicleWidowJump\n`]);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const frameOf = (l) => Number((l.match(/^(\d+) /) ?? [0, -1])[1]);
		let lines = [];
		await until(p, 'the button of the jump pressed (ACTION button)', async () => {
			lines = await readTrace();
			return lines.some((l) => / ACTION button name=Command_AmericaVehicleWidowJump /.test(l));
		}, 120);
		const selected = lines.find((l) => / ACTION select t=Cybr_AmericaVehicleWidow /.test(l)) ?? '';
		const widow = Number((selected.match(/ id=(\d+)/) ?? [0, 0])[1]);
		const button = lines.find((l) => / ACTION button name=Command_AmericaVehicleWidowJump /.test(l)) ?? '';
		const pressed = frameOf(button);
		const picksOf = (from, to) => lines.filter((l) => frameOf(l) >= from && frameOf(l) < to)
			.map((l) => [frameOf(l), l.match(/ PICK want=(\d+) got=(\d+)/)]).filter(([, m]) => m)
			.map(([frame, m]) => ({ frame, want: Number(m[1]), got: Number(m[2]) }));
		// Two probes of the picks after the jump settled (each probe picks the objects on the screen, the command center too).
		await poll(p, async () => {
			lines = await readTrace();
			return new Set(picksOf(pressed + SETTLE, Infinity).map((k) => k.frame)).size >= 2;
		}, 60);
		const before = picksOf(0, pressed).filter((k) => k.want === widow);
		const after = picksOf(pressed + SETTLE, Infinity);
		const probes = new Set(after.map((k) => k.frame)).size;
		const ofWidow = after.filter((k) => k.want === widow);
		const jumps = serverLines(p, /orders SpecialAbilityWidowJump/).map((l) => l.slice(0, 200));
		const scenario = serverLines(p, /started from the scenario/).map((l) => l.slice(0, 240));
		step('the Widow and its jump', { widow, button: button.slice(0, 200), pressed, jumps, scenario, picksBefore: before.length,
			probesAfter: probes, picksAfter: ofWidow.length, picked: ofWidow.slice(0, 3) });
		if (!widow)
			finding(`the player has no ${WIDOW} to select: ${selected || 'no ACTION select'}`);
		else if (!/ enabled=1 /.test(button))
			finding(`the button of the Widow's jump was not enabled: ${button.slice(0, 200) || 'not pressed'}`);
		else if (jumps.length === 0)
			finding('the server got no SpecialAbilityWidowJump');
		else if (before.length === 0)
			finding(`the Widow (${widow}) was never picked before its jump: not on the screen?`);
		else if (probes < 2)
			finding(`only ${probes} probes of the picks after the jump`);
		else if (ofWidow.length === 0 || ofWidow.some((k) => k.got !== widow))
			finding(`the Widow (${widow}) is not selectable after its jump: ${ofWidow.length} of ${probes} probes picked it`
				+ (ofWidow.length ? `, got ${ofWidow.map((k) => k.got).join(',')}` : ''));
		writeFileSync(`${out}/contra-widow-jump.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// Contra X, a laser fence of the Laser General's promotions (SuperweaponLaserFenceSupport1, SPECIAL_SNEAK_ATTACK of an
	// OCLSpecialPower without ReferenceObject) from the bar of the general's powers, 200 from the command center: the server
	// refused every one (ActionManager::canDoSpecialPowerAtLocation found no building to test the placement with), and no
	// fence came. The power's objects one after the other: Lazr_LaserFenceSpawner, Lazr_LaserFenceDeploy (1.5 s), then
	// Lazr_LaserFence, counted every frame (WATCHN).
	async 'contra-laser-fence'() {
		const TRACE = '/tmp/contra-laser-fence.trace';
		const ACTIONS = '/tmp/contra-laser-fence.actions';
		const p = await newPlayer('qa', { folderAccess: true, engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createContraRoom(p);
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)),
			[ACTIONS, '0s watchcount Lazr_LaserFenceDeploy\n0s watchcount Lazr_LaserFence\n3s power Command_LaserFenceSupport1FromShortcut Lazr_AmericaCommandCenter 200 0\n']);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		let lines = [];
		const most = (t) => lines.map((l) => l.match(new RegExp(` WATCHN t=${t} n=(\\d+)`))).filter(Boolean)
			.reduce((n, m) => Math.max(n, Number(m[1])), 0);
		await until(p, 'the laser fence on the client (WATCHN of Lazr_LaserFenceDeploy or Lazr_LaserFence)', async () => {
			lines = await readTrace();
			return most('Lazr_LaserFenceDeploy') > 0 || most('Lazr_LaserFence') > 0;
		}, 60);
		// The fence itself after its deployment, a few seconds more.
		await poll(p, async () => {
			lines = await readTrace();
			return most('Lazr_LaserFence') > 0;
		}, 20);
		const power = lines.find((l) => / ACTION power /.test(l)) ?? '';
		const scenario = serverLines(p, /started from the scenario/).map((l) => l.slice(0, 240));
		step('the laser fence', { power: power.slice(0, 200), scenario, deploy: most('Lazr_LaserFenceDeploy'), fence: most('Lazr_LaserFence') });
		if (!/ ACTION power name=\S+ known=1 source=[1-9]/.test(power))
			finding(`the laser fence was not used: ${power || 'no ACTION power in the trace'}`);
		else if (most('Lazr_LaserFence') === 0)
			finding(`no Lazr_LaserFence on the client (Lazr_LaserFenceDeploy at most ${most('Lazr_LaserFenceDeploy')})`);
		writeFileSync(`${out}/contra-laser-fence.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// A popup of a map's script, like "PLAYER 1 HAS WON AURORA!" of the Casino maps: the scenario runs the script action
	// on the server 4 s into the game, asking for a pause. The server must not pause, the client shows the popup, and a
	// click at its OK closes it. Up to v215 OK sent the logic's message to clear the popup to the server, and the popup
	// on the screen stayed.
	async 'popup-ok'() {
		const TRACE = '/tmp/popup-ok.trace';
		const ACTIONS = '/tmp/popup-ok.actions';
		const LABEL = 'GUI:Ok';
		const p = await newPlayer('qa', { engineArgs: `-clientTrace ${TRACE} -clientTracePlay -clientTraceActions ${ACTIONS}` });
		await createRoom(p, 1, 'USA');
		await engineFrame(p).evaluate(([path, text]) => window.commanders.writeEngineFile(path, new TextEncoder().encode(text)), [ACTIONS, '0s watch AmericaCommandCenter\n']);
		await startAndShow(p);
		const readTrace = async () => (await engineFrame(p)?.evaluate(async (path) => {
			const data = await window.commanders.readEngineFile(path).catch(() => null);
			return data ? new TextDecoder().decode(data) : '';
		}, TRACE).catch(() => '') ?? '').split('\n');
		const box = await p.page.locator('iframe.engine').boundingBox();
		const frameOf = (l) => Number((l.match(/^(\d+) /) ?? [0, -1])[1]);
		const lastFrame = (lines) => lines.reduce((f, l) => Math.max(f, frameOf(l)), 0);
		let lines = [];
		await until(p, `the popup ${LABEL} of the scenario and its OK (trace POPUP, POPUP_OK)`, async () => {
			lines = await readTrace();
			return lines.some((l) => / POPUP_OK /.test(l));
		}, 40);
		const shown = lines.find((l) => / POPUP label=/.test(l)) ?? '';
		const ok = (lines.find((l) => / POPUP_OK /.test(l)) ?? '').match(/ POPUP_OK sx=(-?\d+) sy=(-?\d+) w=(\d+) h=(\d+) pause=(\d)/);
		const server = serverLines(p, /the popup \S+ of the scenario/).map((l) => l.slice(0, 200));
		step('the popup on the screen', { shown: shown.slice(0, 160), ok: ok?.[0] ?? null, server });
		if (!server.some((l) => /did not pause/.test(l)))
			finding(`the server paused for the popup, or did not run it: ${JSON.stringify(server)}`);
		if (!shown.includes(`label=${LABEL}`) || !ok) {
			finding(`the client did not show the popup ${LABEL} with its OK: ${shown || 'no POPUP'}`);
			writeFileSync(`${out}/popup-ok.trace`, lines.join('\n'));
			await finish([p]);
			return;
		}
		if (ok[5] !== '0')
			finding(`the popup paused the client: ${ok[0]}`);
		const from = lastFrame(lines);
		const at = { x: box.x + Number(ok[1]), y: box.y + Number(ok[2]) };
		await p.page.mouse.move(at.x, at.y, { steps: 4 });
		await p.page.waitForTimeout(300);
		await p.page.mouse.click(at.x, at.y);
		await poll(p, async () => {
			lines = await readTrace();
			return lines.some((l) => frameOf(l) >= from && / POPUP_CLOSED/.test(l));
		}, 10);
		const closed = lines.some((l) => frameOf(l) >= from && / POPUP_CLOSED/.test(l));
		step('the click at OK', { at, closed, click: lines.filter((l) => frameOf(l) >= from && / CLICK /.test(l)).map((l) => l.slice(0, 160)) });
		if (!closed)
			finding(`a click at the OK of the popup (${at.x}, ${at.y}) did not close it`);
		writeFileSync(`${out}/popup-ok.trace`, (await readTrace()).join('\n'));
		const t1 = await surrender(p);
		await watchEnd(p, t1, 60);
		await backToLobby(p);
		await finish([p]);
	},
	// N made to happen: the engine's end of the match before (frontend kind 7, MATCH_END_NORMAL) reaches the page in
	// the window where it came on v117, after the lobby's ticket of the new match and before the engine starts it, from
	// a wrapper of the engine page's startMatch that sends it once. Three matches in one tab, the 2nd and the 3rd with
	// it: Esc must open the menu in each (on v117 it opens none, which is N).
	async 'stale-end'() {
		const p = await newPlayer('qa');
		p.matchIds = [];
		for (let i = 1; i <= 3; i++) {
			await createRoom(p, 1);
			if (i > 1) {
				const armed = await engineFrame(p).evaluate(() => {
					const api = window.commanders;
					const start = api.startMatch;
					api.startMatch = function (...args) {
						api.startMatch = start;
						api.dispatchEvent(new CustomEvent('frontend', { detail: { kind: 7, payload: [0] } }));
						return start.apply(this, args);
					};
					return api.startMatch !== start;
				});
				step(`match ${i}: the end of the match before goes to the page as the engine starts this one`, { armed });
			}
			await startAndShow(p);
			p.matchIds.push(p.matchId);
			await p.page.waitForTimeout(3000);
			const t1 = await surrender(p);
			await watchEnd(p, t1, 60);
			if (await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).count())
				await p.page.getByRole('button', { name: 'MAIN MENU', exact: true }).click();
		}
		step('three matches in one tab', await staleEnds(p));
		await finish([p]);
	},
	// v114 (server 90b5a276, lobby 37014d2): the waiting panel of a 1v1 whose guest lost the connection (his network cut,
	// so the server keeps his slot) offers "Wait +N s · 0/1" and "Kick · 0/1" at once, with about the rejoin window left
	// (rejoinWindowSeconds of the match: 3:00 by default, 0:20 on a stand of the suite). Two waits pressed early each add
	// voteWaitSeconds (a minute by default) within a second or two; then the guest's network comes back, the server logs
	// "slot N is back", the panel goes, and he plays on.
	// The waits as the players see them, under a minute on a stand of short timers; their rules (times, majorities, the
	// pause, the end of the time) are the unit tests of MatchWaits in NetAuthority. Of two, the host asks for a pause:
	// his strip "You asked for a pause" stays without the menu, the guest's strip has AGREE; agreed, both see the pause,
	// a line of chat in it reaches the other, and the pause ends when both resume, before its time. Then the guest's
	// network is cut: the host's panel shows with the rejoin window and "Wait +N s", "Kick"; a wait adds its seconds,
	// and the kick (1 of 1) gives the host VICTORY.
	async 'wait-ui'() {
		const [host, guest] = await matchWithCut(2);
		const pauseSeconds = timer(host, 'pauseSeconds');
		await host.page.mouse.click(640, 300);
		await host.page.keyboard.press('Escape');
		await host.page.getByRole('button', { name: 'Request pause', exact: true }).click();
		step('the host asks for a pause');
		await until(host, 'the strip "You asked for a pause" at the host', () => visible(host, 'You asked for a pause'), 10);
		if (await visible(host, 'MATCH MENU'))
			await host.page.keyboard.press('Escape');
		if (!(await visible(host, 'You asked for a pause')))
			finding('the host\'s strip "You asked for a pause" went away when he closed the menu');
		await until(guest, 'the strip "asks for a pause" at the guest, without the menu', () => visible(guest, 'asks for a pause'), 10);
		const agree = guest.page.getByRole('button', { name: 'AGREE', exact: true });
		if (await until(guest, 'AGREE at the guest, without the menu', () => agree.isVisible(), 10) !== null)
			await agree.click();
		const paused = await until(host, 'the page of the pause', () => visible(host, 'The game is paused'), 15);
		await until(guest, 'the page of the pause at the guest', () => visible(guest, 'The game is paused'), 15);
		if (paused !== null) {
			const text = 'qa pause line ' + Math.floor(Math.random() * 1000);
			await host.page.keyboard.press('Enter');
			const field = host.page.locator('input.input.grow').first();
			if (await field.waitFor({ timeout: 5000 }).then(() => true).catch(() => false)) {
				await field.fill(text);
				await field.press('Enter');
				if (await until(guest, 'the line of the pause at the guest', () => visible(guest, text), 10) === null)
					finding('a line of chat written during the pause did not reach the other player');
			} else {
				finding('Enter on the pause screen opened no chat field');
			}
			let lastResume = 0;
			for (const p of [guest, host]) {
				const resume = p.page.getByRole('button', { name: /^Resume/ }).first();
				if ((await resume.count()) && await resume.isVisible().catch(() => false)) {
					await resume.click();
					lastResume = Date.now();
				} else {
					finding(`${p.name}: no Resume on the pause screen`);
				}
			}
			const ended = await until(host, 'the end of the pause', async () => !(await visible(host, 'The game is paused')), pauseSeconds + 10);
			const sinceResume = lastResume ? (Date.now() - lastResume) / 1000 : null;
			step('the pause ended', { seconds: ended, sinceResume });
			if (sinceResume !== null && sinceResume > Math.min(3, pauseSeconds / 2))
				finding(`the pause ended ${sinceResume} s after both resumed: by its time, not by the resume`);
		}
		await host.page.waitForTimeout(IDLE);
		const rejoin = timer(host, 'rejoinWindowSeconds');
		const voteWait = timer(host, 'voteWaitSeconds');
		const tCut = cutNetwork();
		const panel = await panelShows(host, tCut, timer(host, 'lostAfterSeconds') + 30);
		if (panel) {
			const buttons = panel.rows[0]?.buttons ?? [];
			if (!buttons.includes(`Wait +${voteWait} s · 0/1`) || !buttons.includes('Kick · 0/1'))
				finding(`the host's waiting panel has the buttons ${JSON.stringify(buttons)}, not "Wait +${voteWait} s · 0/1" and "Kick · 0/1"`);
			if (panel.left === null || Math.abs(panel.left - rejoin) > 1)
				finding(`the host's waiting panel shows ${panel.left} s left, not ${rejoin} s`);
		}
		const waited = await vote(host, 'wait');
		const jump = waited ? await jumpAfter(host, waited.t, 10) : null;
		step('the wait on the host\'s panel', { jump });
		if (!jump || Math.abs(jump.to - jump.from - voteWait) > 1)
			finding(`the vote to wait took the time left from ${jump?.from} to ${jump?.to} s, not +${voteWait} s`);
		const kicked = await vote(host, 'kick');
		if (kicked) {
			const end = await watchEnd(host, kicked.t, 30);
			const results = await pageTime(host, kicked.t, (e) => e.results === true);
			step('the host after the kick', { resultsOnPage: results, resultText: end.last?.resultText });
			if (results === null || results > END_SHOW_S + 5)
				finding(`the host saw Results ${results} s after he kicked the guest`);
			if (!/VICTORY/.test(end.last?.resultText ?? ''))
				finding(`the host's Results after the kick say "${end.last?.resultText}", not VICTORY`);
		}
		const lines = serverLines(host, VOTE_LINES);
		step('the server log', { lines });
		for (const [pattern, what] of [[/agree to the pause/, 'the agreed pause'], [/every player wants to go on/, 'the resume by all'],
			[new RegExp(`vote to wait ${voteWait} more seconds`), 'the wait'], [/was voted out by 1 of 1 players/, 'the kick']])
			if (!lines.some((l) => pattern.test(l)))
				finding(`the server log has no line of ${what}`);
		networkBack();
		await backToLobby(host);
		await finish([host, guest]);
	},
	async 'wait-early'() {
		const [host, guest] = await matchWithCut(2);
		const rejoin = timer(host, 'rejoinWindowSeconds');
		const voteWait = timer(host, 'voteWaitSeconds');
		step('the timers of the match', { rejoin, voteWait });
		const tCut = cutNetwork();
		const panel = await panelShows(host, tCut);
		await shot(host, 'panel');
		if (panel) {
			const buttons = panel.rows[0]?.buttons ?? [];
			if (!buttons.includes(`Wait +${voteWait} s · 0/1`) || !buttons.includes('Kick · 0/1'))
				finding(`the host's first waiting panel has the buttons ${JSON.stringify(buttons)}, not "Wait +${voteWait} s · 0/1" and "Kick · 0/1"`);
			if (panel.left === null || panel.left < rejoin - 10 || panel.left > rejoin)
				finding(`the host's first waiting panel shows ${panel.left} s left, not about ${rejoin} s`);
		}
		await lostInLog(host);
		await shot(host, 'panel-lost');
		for (const round of [1, 2]) {
			const pressed = await vote(host, 'wait');
			if (!pressed)
				break;
			const jump = await jumpAfter(host, pressed.t, 10);
			step(`wait ${round}: the time left on the host's panel`, { pressedWithLeft: pressed.left, jump });
			await shot(host, `wait${round}`);
			if (jump === null)
				finding(`wait ${round}, pressed with ${pressed.left} s left: the time left did not go up within 10 s`);
			else if (jump.seconds > 2 || jump.to - jump.from < voteWait - 5)
				finding(`wait ${round}: the time left went from ${jump.from} to ${jump.to} s, ${jump.seconds} s after the press (+${voteWait} s wanted)`);
			await host.page.waitForTimeout(2000);
		}
		const tBack = networkBack();
		await until(guest, 'the guest back in the match', () => guest.page.evaluate(() => document.querySelector('iframe.engine')?.contentWindow?.commanders?.match?.shown === true
			&& document.querySelector('iframe.engine')?.className.includes('engine-match')), 120);
		await until(host, 'the host\'s waiting panel gone', async () => (await host.page.locator('.waiting-row').count()) === 0, 60);
		const back = { guestInMatch: await inMatchSince(guest, tBack), hostPanelGone: await pageTime(host, tBack, (e) => e.waiting === '') };
		step('the guest is back', { secondsAfterNetwork: back, host: await look(host) });
		await shot(host, 'back');
		await shot(guest, 'back');
		const lines = serverLines(host, VOTE_LINES);
		step('the server log', { lines });
		for (const n of [1, 2])
			if (!lines.some((l) => new RegExp(`the players vote to wait ${voteWait} more seconds for slot \\d+, the ${n}\\. time`).test(l)))
				finding(`the server log has no "the players vote to wait ${voteWait} more seconds" for the ${n}. wait`);
		if (!lines.some((l) => /slot \d+ is back/.test(l)))
			finding('the server log has no "slot N is back"');
		const t1 = await surrender(guest);
		await watchEnd(guest, t1, 60);
		await watchEnd(host, t1, 60);
		step('Results on the page\'s clock', { guest: await pageTime(guest, t1, (e) => e.results === true), host: await pageTime(host, t1, (e) => e.results === true) });
		await backToLobby(guest);
		await backToLobby(host);
		await finish([host, guest]);
	},
	// v114: the guest of a 1v1 lost the connection, and the host kicks him at once (one vote of one): the match ends with
	// the host's victory within a few seconds. The guest's network comes back after, to see what he gets.
	async 'wait-kick'() {
		const [host, guest] = await matchWithCut(2);
		const tCut = cutNetwork();
		await panelShows(host, tCut);
		await shot(host, 'panel');
		await lostInLog(host);
		const pressed = await vote(host, 'kick');
		if (pressed) {
			const end = await watchEnd(host, pressed.t, 60);
			const results = await pageTime(host, pressed.t, (e) => e.results === true);
			step('the host after the kick', { resultsOnPage: results, resultText: end.last?.resultText });
			await shot(host, 'results');
			if (results === null || results > END_SHOW_S + 5)
				finding(`the host saw Results ${results} s after he kicked the guest`);
			if (!/VICTORY/.test(end.last?.resultText ?? ''))
				finding(`the host's Results after the kick say "${end.last?.resultText}", not VICTORY`);
		}
		const lines = serverLines(host, VOTE_LINES);
		step('the server log', { lines });
		if (!lines.some((l) => /was voted out by 1 of 1 players/.test(l)))
			finding('the server log has no "slot N was voted out by 1 of 1 players"');
		const tBack = networkBack();
		await lostPlayerAfter(guest, tBack, 120, 'he was kicked while his network was cut');
		await backToLobby(host);
		await finish([host, guest]);
	},
	// v114: the guest of a 1v1 lost the connection and nobody votes: his time runs out (~180 s from when the server began
	// to wait), the server logs "did not come back in time", and the match ends with the host's victory as before.
	async 'wait-timeout'() {
		const [host, guest] = await matchWithCut(2);
		const rejoin = timer(host, 'rejoinWindowSeconds');
		const tCut = cutNetwork();
		const panel = await panelShows(host, tCut);
		await shot(host, 'panel');
		const lastLeft = async () => leftOf((await pageEvents(host)).filter((e) => 'waiting' in e).pop()?.waiting) ?? 999;
		await until(host, 'the last 10 s on the waiting panel', async () => (await lastLeft()) <= 10, rejoin + 60);
		await shot(host, 'panel-last');
		const end = await watchEnd(host, tCut, rejoin + 120);
		await shot(host, 'results');
		await host.page.waitForTimeout(1000);
		const events = await pageEvents(host, tCut);
		const lastPanel = events.filter((e) => e.waiting).pop();
		const results = events.find((e) => e.results === true);
		step('the time ran out', { rejoin, panelSinceCut: panel?.sinceCut, leftAtFirst: panel?.left,
			lastPanelSinceCut: lastPanel ? Math.round(lastPanel.t - tCut) / 1000 : null, leftOnLastPanel: leftOf(lastPanel?.waiting),
			resultsSinceCut: results ? Math.round(results.t - tCut) / 1000 : null,
			resultsAfterLastPanel: results && lastPanel ? Math.round(results.t - lastPanel.t) / 1000 : null, resultText: end.last?.resultText });
		if (!results)
			finding('no Results at the host when the guest\'s time ran out');
		else if (lastPanel && results.t - lastPanel.t > 5000)
			finding(`Results came ${Math.round(results.t - lastPanel.t) / 1000} s after the last waiting panel`);
		else if (panel && (results.t - tCut) / 1000 > panel.sinceCut + rejoin + 10)
			finding(`Results came ${Math.round(results.t - tCut) / 1000} s after the cut: more than the panel (${panel.sinceCut} s) and the rejoin window (${rejoin} s)`);
		if (!/VICTORY/.test(end.last?.resultText ?? ''))
			finding(`the host's Results after the time ran out say "${end.last?.resultText}", not VICTORY`);
		const lines = serverLines(host, VOTE_LINES);
		step('the server log', { lines });
		if (!lines.some((l) => /did not come back in time/.test(l)))
			finding('the server log has no "slot N did not come back in time"');
		const tBack = networkBack();
		await lostPlayerAfter(guest, tBack, 120, 'his time to come back ran out');
		await backToLobby(host);
		await finish([host, guest]);
	},
	// The times of the waits as the stand sets them (net/connection ae389d72, conn/players 777888c): the agreed pause ends
	// by itself after pauseSeconds; the guest's network drops for good, the panel shows after lostAfterSeconds with the
	// rejoin window left and "Wait +voteWaitSeconds s"; the host's vote to wait adds voteWaitSeconds; the match ends when
	// the time runs out, rejoin window and vote after the panel.
	async 'wait-times'() {
		const [host, guest] = await matchWithCut(2);
		const rejoin = timer(host, 'rejoinWindowSeconds');
		const voteWait = timer(host, 'voteWaitSeconds');
		const pauseSeconds = timer(host, 'pauseSeconds');
		const lostAfter = timer(host, 'lostAfterSeconds');
		step('the timers of the match', { rejoin, voteWait, pauseSeconds, lostAfter });
		await host.page.mouse.click(640, 300);
		await host.page.keyboard.press('Escape');
		await host.page.getByRole('button', { name: 'Request pause', exact: true }).click();
		if (await visible(host, 'MATCH MENU'))
			await host.page.keyboard.press('Escape');
		const agree = guest.page.getByRole('button', { name: 'AGREE', exact: true });
		await until(guest, 'AGREE at the guest', () => agree.isVisible(), 10);
		const tAgree = Date.now();
		await agree.click();
		await until(host, 'the pause', () => visible(host, 'The game is paused'), 15);
		await until(host, 'the end of the pause', async () => !(await visible(host, 'The game is paused')), pauseSeconds + 30);
		const pauseEvents = await pageEvents(host, tAgree);
		const on = pauseEvents.find((e) => e.paused === true);
		const off = on ? pauseEvents.find((e) => e.paused === false && e.t > on.t) : null;
		const lasted = on && off ? Math.round(off.t - on.t) / 1000 : null;
		step('the agreed pause on the host\'s page', { seconds: lasted, set: pauseSeconds });
		if (lasted === null || Math.abs(lasted - pauseSeconds) > 1.5)
			finding(`the agreed pause lasted ${lasted} s, not ${pauseSeconds} s`);
		await host.page.waitForTimeout(IDLE);
		const tCut = cutNetwork();
		const panel = await panelShows(host, tCut, lostAfter + 30);
		await shot(host, 'panel');
		if (!panel || Math.abs(panel.sinceCut - lostAfter) > 1.5)
			finding(`the waiting panel showed ${panel?.sinceCut} s after the cut, not about ${lostAfter} s`);
		if (!panel || Math.abs(panel.left - rejoin) > 1)
			finding(`the first waiting panel shows ${panel?.left} s left, not ${rejoin} s`);
		const pressed = await vote(host, 'wait');
		const jump = pressed ? await jumpAfter(host, pressed.t, 10) : null;
		step('the vote to wait: the time left on the host\'s panel', { label: pressed?.label, pressedWithLeft: pressed?.left, jump });
		if (!jump || Math.abs(jump.to - jump.from - voteWait) > 1)
			finding(`the vote to wait took the time left from ${jump?.from} to ${jump?.to} s, not +${voteWait} s`);
		if (pressed && !pressed.label.startsWith(`Wait +${voteWait} s`))
			finding(`the button to wait says "${pressed.label}", not "Wait +${voteWait} s"`);
		const end = await watchEnd(host, tCut, lostAfter + rejoin + voteWait + 60);
		await host.page.waitForTimeout(1000);
		const events = await pageEvents(host, tCut);
		const panels = events.filter((e) => e.waiting);
		const results = events.find((e) => e.results === true);
		const waited = panels.length && results ? Math.round(results.t - panels[0].t) / 1000 : null;
		const expected = rejoin + (jump ? voteWait : 0);
		step('the time ran out', { panelSinceCut: panel?.sinceCut, leftAtFirst: panel?.left,
			resultsSinceCut: results ? Math.round(results.t - tCut) / 1000 : null, panelToResults: waited, expected, resultText: end.last?.resultText });
		if (waited === null || Math.abs(waited - expected) > 3)
			finding(`from the panel to Results ${waited} s, not about ${expected} s`);
		if (!/VICTORY/.test(end.last?.resultText ?? ''))
			finding(`the host's Results say "${end.last?.resultText}", not VICTORY`);
		const lines = serverLines(host, VOTE_LINES);
		step('the server log', { lines });
		if (!lines.some((l) => new RegExp(`vote to wait ${voteWait} more seconds`).test(l)))
			finding(`the server log has no "vote to wait ${voteWait} more seconds"`);
		if (!lines.some((l) => /did not come back in time/.test(l)))
			finding('the server log has no "slot N did not come back in time"');
		const tBack = networkBack();
		await lostPlayerAfter(guest, tBack, 90, 'his time to come back ran out');
		await backToLobby(host);
		await finish([host, guest]);
	},
	// v114 with four people (dark-mountain): a pause needs two thirds (3 of 4) and the resume all four. Then the last one
	// loses the connection, and the three who stay vote: the first wait needs a majority (2 of 3), a wait after it all
	// three, a kick a majority. The match goes on for the three, and ends with the host's victory when two surrender.
	async 'wait-four'() {
		const people = await matchWithCut(4, 'dark-mountain');
		const [host, g1, g2, g3] = people;
		const stay = [host, g1, g2];
		const voteWait = timer(host, 'voteWaitSeconds');
		// The look that 2 of 4 do not pause the game ends well before the request runs out (pauseRequestSeconds).
		const notPausedYet = Math.min(3000, timer(host, 'pauseRequestSeconds') * 250);
		// The pause: the host asks, g1 agrees (2 of 4, not enough), g2 agrees (3 of 4).
		await host.page.mouse.click(640, 300);
		await host.page.keyboard.press('Escape');
		await host.page.getByRole('button', { name: 'Request pause', exact: true }).click();
		step('the host asks for a pause');
		if (await visible(host, 'MATCH MENU'))
			await host.page.keyboard.press('Escape');
		const agree = (p) => p.page.getByRole('button', { name: 'AGREE', exact: true });
		if (await until(g1, 'AGREE at g1', () => agree(g1).isVisible(), 10) !== null) {
			const t1 = Date.now();
			await agree(g1).click();
			step('g1 agrees');
			await g1.page.waitForTimeout(notPausedYet);
			if (await pageTime(host, t1, (e) => e.paused === true) !== null)
				finding('the pause came with 2 of 4 agreeing');
			await shot(g2, 'pause-2of4');
			await until(g2, 'AGREE at g2', () => agree(g2).isVisible(), 10);
			const t2 = Date.now();
			await agree(g2).click();
			step('g2 agrees');
			await until(host, 'the pause', () => visible(host, 'The game is paused'), 15);
			const paused = {};
			for (const p of people)
				paused[p.name] = await pageTime(p, t2, (e) => e.paused === true);
			step('the pause with 3 of 4', { secondsAfterThirdAgree: paused });
			await shot(host, 'paused');
			// The resume needs all four: the pause must hold until the last vote.
			const presses = [];
			for (const p of people) {
				const resume = p.page.getByRole('button', { name: /^Resume/ }).first();
				if (!(await resume.isVisible().catch(() => false))) {
					finding(`${p.name}: no Resume on the pause screen`);
					continue;
				}
				const label = await resume.innerText({ timeout: 1000 }).catch(() => '');
				if (await resume.isDisabled({ timeout: 1000 }).catch(() => true)) {
					step(`${p.name}: Resume is disabled`, { label });
					continue;
				}
				presses.push(Date.now());
				await resume.click();
				step(`${p.name} votes to resume`, { label });
				await p.page.waitForTimeout(1000);
			}
			await until(host, 'the end of the pause', async () => !(await visible(host, 'The game is paused')), 75);
			const last = presses[presses.length - 1] ?? Date.now();
			const resumed = {};
			for (const p of people)
				resumed[p.name] = await pageTime(p, presses[0] ?? last, (e) => e.paused === false);
			step('the pause ended', { votes: presses.length, lastVoteSinceFirst: (last - (presses[0] ?? last)) / 1000, resumedSinceFirstVote: resumed });
			if (presses.length === 4 && resumed.host !== null && resumed.host * 1000 < last - presses[0])
				finding(`the pause ended ${resumed.host} s after the first Resume, before the fourth vote`);
		}
		await host.page.waitForTimeout(5000);
		// g3 loses the connection.
		const tCut = cutNetwork();
		for (const p of stay) {
			const panel = await panelShows(p, tCut);
			const buttons = panel?.rows[0]?.buttons ?? [];
			if (!buttons.includes(`Wait +${voteWait} s · 0/2`) || !buttons.includes('Kick · 0/2'))
				finding(`${p.name}'s first waiting panel has the buttons ${JSON.stringify(buttons)}, not "Wait +${voteWait} s · 0/2" and "Kick · 0/2"`);
		}
		await shot(host, 'panel');
		await lostInLog(host);
		const jumps = async (pressed, label) => {
			const seen = {};
			for (const p of stay)
				seen[p.name] = await jumpAfter(p, pressed.t, 10);
			step(`${label}: the time left on the panels`, seen);
			for (const [name, jump] of Object.entries(seen)) {
				if (jump === null)
					finding(`${label}: the time left on ${name}'s panel did not go up within 10 s`);
				else if (jump.seconds > 2 || jump.to - jump.from < voteWait - 5)
					finding(`${label}: on ${name}'s panel the time left went from ${jump.from} to ${jump.to} s, ${jump.seconds} s after the vote (+${voteWait} s wanted)`);
			}
		};
		const notYet = async (pressed, label) => {
			const jump = await jumpAfter(host, pressed.t, 3);
			const buttons = await panelButtons(g2);
			step(`${label}: not yet`, { jump, g2Buttons: buttons });
			if (jump)
				finding(`${label}: the wait passed already`);
			return buttons;
		};
		// The first wait: a majority of the three, 2.
		const w1 = await vote(host, 'wait');
		if (w1)
			await notYet(w1, 'the first wait with 1 of 3');
		await shot(g2, 'wait1-1of3');
		const w2 = await vote(g1, 'wait');
		if (w2)
			await jumps(w2, 'the first wait with 2 of 3');
		await host.page.waitForTimeout(2000);
		// A wait after it: all three.
		await vote(host, 'wait');
		const w4 = await vote(g1, 'wait');
		if (w4) {
			const buttons = await notYet(w4, 'the second wait with 2 of 3');
			if (!buttons.some((b) => b.startsWith(`Wait +${voteWait} s · 2/3`)))
				finding(`after two votes of the second wait g2's panel says ${JSON.stringify(buttons)}, not "Wait +${voteWait} s · 2/3"`);
		}
		await shot(g2, 'wait2-2of3');
		const w5 = await vote(g2, 'wait');
		if (w5)
			await jumps(w5, 'the second wait with 3 of 3');
		await host.page.waitForTimeout(2000);
		// The kick: a majority, 2 of 3.
		await vote(host, 'kick');
		await host.page.waitForTimeout(3000);
		if ((await host.page.locator('.waiting-row').count()) === 0)
			finding('g3 was kicked with 1 of 3 votes');
		await shot(g1, 'kick-1of3');
		const k2 = await vote(g1, 'kick');
		if (k2) {
			for (const p of stay)
				await until(p, `${p.name}'s waiting panel gone after the kick`, async () => (await p.page.locator('.waiting-row').count()) === 0, 30);
			const gone = {};
			for (const p of stay)
				gone[p.name] = await pageTime(p, k2.t, (e) => e.waiting === '');
			await host.page.waitForTimeout(3000);
			const after = {};
			for (const p of stay)
				after[p.name] = await look(p);
			step('after the kick with 2 of 3', { panelGone: gone, seen: after });
			for (const [name, now] of Object.entries(after))
				if (now.engine?.state !== 'match' || now.frame !== 'match' || await visible(people.find((p) => p.name === name), 'The game is paused'))
					finding(`after the kick the match does not go on for ${name}: ${JSON.stringify(now)}`);
		}
		await shot(host, 'after-kick');
		const lines = serverLines(host, VOTE_LINES);
		step('the server log', { lines });
		for (const [pattern, what] of [[/agree to the pause/, 'the agreed pause'], [/wants to go on/, 'the resume'],
			[new RegExp(`the players vote to wait ${voteWait} more seconds for slot \\d+, the 1\\. time`), 'the first wait'],
			[new RegExp(`the players vote to wait ${voteWait} more seconds for slot \\d+, the 2\\. time`), 'the second wait'], [/was voted out by 2 of 3 players/, 'the kick by 2 of 3']])
			if (!lines.some((l) => pattern.test(l)))
				finding(`the server log has no line of ${what}`);
		const tBack = networkBack();
		await lostPlayerAfter(g3, tBack, 120, 'he was kicked while his network was cut');
		// The end: g1 and g2 surrender, and the host wins.
		const s1 = await surrender(g1);
		await watchEnd(g1, s1, 60);
		const s2 = await surrender(g2);
		await watchEnd(g2, s2, 60);
		const h = await watchEnd(host, s2, 60);
		step('Results on the page\'s clock', { g1: await pageTime(g1, s1, (e) => e.results === true), g2: await pageTime(g2, s2, (e) => e.results === true),
			hostAfterTheLastSurrender: await pageTime(host, s2, (e) => e.results === true) });
		if (!/VICTORY/.test(h.last?.resultText ?? ''))
			finding(`the host's Results say "${h.last?.resultText}", not VICTORY`);
		for (const p of stay)
			await backToLobby(p);
		await finish(people);
	},
};

/** What the engine's frames cost over a window of the match: commanders.logFrames() prints the costs since its last
 * call and starts them again, so one call starts the window and one ends it; its "Frames:" lines are read from the
 * log of the engine page (#log, which keeps its last 2000 lines), the last block of them. */
/** The profiler of Chromium on the worker that runs the engine (engine-worker.js), sampling every 200 µs: started now,
 * it gives back a function that stops it and returns the profile (null when there is none). The worker is a target of
 * the browser: attached through the browser's session, not flattened, its messages go through
 * Target.sendMessageToTarget. Null when the browser has no such worker. */
async function profileEngineWorker() {
	const cdp = await browser.newBrowserCDPSession();
	const { targetInfos } = await cdp.send('Target.getTargets');
	const target = targetInfos.filter((t) => t.type === 'worker' && /engine-worker/.test(t.url)).pop();
	if (!target) {
		await cdp.detach().catch(() => {});
		return { error: `no worker of the engine among the targets: ${JSON.stringify(targetInfos.map((t) => [t.type, t.url]))}` };
	}
	const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
	let nextId = 1;
	const pending = new Map();
	cdp.on('Target.receivedMessageFromTarget', (event) => {
		if (event.sessionId !== sessionId)
			return;
		const message = JSON.parse(event.message);
		if (message.id && pending.has(message.id)) {
			pending.get(message.id)(message);
			pending.delete(message.id);
		}
	});
	const send = (method, params = {}) => new Promise((resolve) => {
		const id = nextId++;
		pending.set(id, resolve);
		void cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) });
	});
	await send('Profiler.enable');
	await send('Profiler.setSamplingInterval', { interval: 200 });
	await send('Profiler.start');
	return {
		worker: target.url,
		stop: async () => {
			const stopped = await send('Profiler.stop');
			await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
			await cdp.detach().catch(() => {});
			return stopped.result?.profile ?? null;
		},
	};
}

async function frameWindow(p, label, seconds) {
	const frame = engineFrame(p);
	await frame.evaluate(() => window.commanders.logFrames());
	await p.page.waitForTimeout(seconds * 1000);
	await frame.evaluate(() => window.commanders.logFrames());
	await p.page.waitForTimeout(1000);
	const lines = await frame.evaluate(() => [...document.getElementById('log').childNodes].slice(-400).map((n) => n.textContent));
	const reports = lines.map((l, i) => (/^Frames: [0-9.]+ per second/.test(l) ? i : -1)).filter((i) => i >= 0);
	const first = reports.length ? reports[reports.length - 1] : -1;
	// The lines of the window itself, between the report that opened it and the one that closed it.
	const during = reports.length >= 2 ? lines.slice(reports[reports.length - 2] + 1, first) : [];
	const block = first < 0 ? [] : lines.slice(first).filter((l) => l.startsWith('Frames:'));
	const num = (re) => { const m = block.join('\n').match(re); return m ? m.slice(1).map(Number) : null; };
	const [fps, engineMs, longestMs, draws, drawMs, presentMs] = num(/([0-9.]+) per second, the engine ([0-9.]+) ms each on average, ([0-9.]+) ms the longest; each frame ([0-9]+) draws taking ([0-9.]+) ms, present ([0-9.]+) ms/) ?? [];
	const gpu = num(/the GPU took ([0-9.]+) ms each/);
	const filters = num(/filter ([0-9.]+) none, ([0-9.]+) point, ([0-9.]+) linear, ([0-9.]+) anisotropic \(up to ([0-9]+)x\)/);
	const repeats = num(/([0-9.]+) draws each frame repeat the draw before but for their uniforms, ([0-9.]+) of them with its lighting too/);
	const volumes = num(/each frame draws ([0-9.]+) shadow volumes from the dynamic buffer, ([0-9.]+) KB of them, and builds ([0-9.]+) volumes again/);
	const uploads = num(/present [0-9.]+ ms, ([0-9.]+) KB uploaded/);
	const stats = { fps, engineMs, longestMs, draws, drawMs, presentMs, gpuMs: gpu?.[0] ?? null, uploadKb: uploads?.[0] ?? null,
		repeatDraws: repeats?.[0] ?? null, repeatDrawsLit: repeats?.[1] ?? null,
		shadowVolumes: volumes ? { drawn: volumes[0], kb: volumes[1], built: volumes[2] } : null,
		filters: filters ? { none: filters[0], point: filters[1], linear: filters[2], anisotropic: filters[3], upTo: filters[4] } : null };
	step(`frames: ${label}`, { seconds, ...stats });
	// The engine's own notes of the window (as "Shadows:" of a diagnostic build), as they are.
	const notes = first < 0 ? [] : [...during.filter((l) => /^frame [0-9]+, server frame|^  render /.test(l)),
		...lines.slice(first).filter((l) => /^[A-Z][a-z]+: /.test(l) && !l.startsWith('Frames:'))];
	if (notes.length)
		step(`notes: ${label}`, { notes });
	if (!block.length)
		finding(`${p.name}: no "Frames:" lines from logFrames() for the window "${label}"`);
	return stats;
}

/** The settings of the match (Esc, SETTINGS) as the player changes them: each [label, value, section] is a choice by
 * the text of its option, or a box ticked or not, in its section (PICTURE by default); then back to the game. */
async function matchSettings(p, changes) {
	const page = p.page;
	// Only the lobby's pages over the match: its own SETTINGS, PICTURE… of the lobby are in the page too, hidden under
	// the match, and .first() of the whole page took the hidden SETTINGS of the lobby's navigation (settings-live broke).
	const overlay = page.locator('.match-overlay');
	await page.mouse.click(640, 300);
	await page.keyboard.press('Escape');
	const settings = overlay.getByRole('button', { name: 'SETTINGS', exact: true }).first();
	await settings.waitFor({ timeout: 10000 });
	await settings.click();
	let shown = null;
	for (const [label, value, section = 'PICTURE'] of changes) {
		if (section !== shown) {
			await overlay.getByRole('button', { name: section, exact: true }).first().click({ timeout: 10000 });
			shown = section;
		}
		if (typeof value === 'boolean') {
			const box = overlay.getByLabel(label, { exact: true }).first();
			if (await box.isDisabled({ timeout: 10000 }))
				finding(`${p.name}: "${label}" is disabled in the settings of the match`);
			else
				await box.setChecked(value, { timeout: 10000 });
		} else {
			await pickChoice(overlay, label, value, { timeout: 10000 });
		}
		step(`${p.name} sets "${label}" to ${JSON.stringify(value)} in the match`);
		await page.waitForTimeout(400);
	}
	await shot(p, `settings-${changes.map(([, v]) => String(v)).join('-').replace(/[^\w-]+/g, '')}`);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);
	const backButton = overlay.getByRole('button', { name: 'BACK TO THE GAME', exact: true });
	if (await backButton.count() > 0) {
		await backButton.first().click({ timeout: 5000 }).catch(() => {});
		await page.waitForTimeout(500);
	}
	const back = await look(p);
	if (back.frame !== 'match' || back.menu)
		finding(`${p.name}: after the settings of the match the game is not back: ${JSON.stringify(back)}`);
	await page.mouse.click(1200, 80);
}

/** The engine's ends of an old match (frontend kind 7) that reached the page between a START and the engine's
 * 'matchstarted' of the new match: the message of N, which must not cost the new match its menu. */
async function staleEnds(p) {
	const events = await pageEvents(p);
	const starts = events.filter((e) => e.click === 'START THE MATCH');
	const stale = [];
	starts.forEach((s, i) => {
		const started = events.find((e) => e.t > s.t && e.api === 'matchstarted')?.t ?? Infinity;
		const ends = events.filter((e) => e.t > s.t && e.t < started && e.api === 'frontend' && e.kind === 7);
		if (ends.length)
			stale.push({ start: i + 1, afterStart: Math.round(ends[0].t - s.t) / 1000, beforeMatchStarted: Math.round(started - ends[0].t) / 1000 });
	});
	return { starts: starts.length, matchesStarted: events.filter((e) => e.api === 'matchstarted').length, staleEnds: stale };
}

/** When the player was in the match (the frame shown and the engine in it) from a moment on, on the page's clock: 0 if
 * he already was, null if not since. */
async function inMatchSince(p, since) {
	const state = {};
	let atSince = false;
	const holds = () => state.frame === 'match' && state.engine === 'match/true';
	for (const e of await pageEvents(p)) {
		if (e.t >= since && !atSince) {
			atSince = true;
			if (holds())
				return 0;
		}
		Object.assign(state, e);
		if (e.t >= since && holds())
			return Math.round(e.t - since) / 1000;
	}
	return !atSince && holds() ? 0 : null;
}

if (!cases[caseName]) {
	console.error('cases: ' + Object.keys(cases).join(', '));
	process.exit(2);
}
try {
	await cases[caseName]();
} catch (error) {
	finding(`the case broke: ${error.message.split('\n')[0]}`);
	// The whole message: Playwright puts the locator it waited for in its call log, after the first line.
	console.log(String(error.message).slice(0, 3000));
	// What each player had then: the page, its console, the client log of the engine.
	for (const p of players) {
		step(`${p.name} when the case broke`, await look(p).catch(() => null));
		await shot(p, 'broke');
		await clientLog(p, 'broke');
		await engineState(p, 'broke');
		writeFileSync(`${out}/${p.name}-console.log`, p.console.join('\n') + '\n');
		writeFileSync(`${out}/${p.name}-page-events.json`, JSON.stringify(await pageEvents(p)) + '\n');
		record[`${p.name}MatchIds`] = p.matchIds || (p.matchId ? [p.matchId] : []);
	}
	// A match that the broken case leaves running would wait minutes for its gone players and hold a game of the
	// stand: its server is killed (kill-match.sh), so that the next case finds the stand free.
	for (const id of new Set(players.map((p) => p.matchId).filter(Boolean))) {
		try {
			const said = execFileSync('distrobox-host-exec', ['bash', process.env.QA_KILL_MATCH, String(id).replace(/-/g, ''), process.env.QA_STAND]).toString().trim();
			step('the server of the broken case\'s match', { id, said });
		} catch (error) {
			step('the server of the broken case\'s match', { id, said: error.message.split('\n')[0] });
		}
	}
	save();
	await browser.close().catch(() => {});
	process.exit(1);
}
