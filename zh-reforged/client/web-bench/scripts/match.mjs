// starts the match of config= through the page, and plays a little of it
import { existsSync, readFileSync } from 'node:fs';
export default async function ({ page, snapshot, log, wait, options, load }) {
	const [w, h] = (options.res || options.size || '1600x900').split('x').map(Number);
	const configs = [0, 1, 2].map((i) => options.config.replace('match0', 'match' + i)).filter((f) => existsSync(f));
	log('self check: ' + JSON.stringify(await page.evaluate(() => window.commanders.selfCheck().then((r) => ({ ok: r.ok, problems: r.problems })))));
	const listen = async () => { for (const name of ['matchstarted', 'matchshown', 'matchended', 'matchfailed'])
		await page.evaluate((n) => window.commanders.addEventListener(n, (e) => window.testLog('[event] ' + n + ' ' + JSON.stringify(e.detail || {}).slice(0, 200))), name); };
	await listen();
	let box; const measure = async () => { box = await page.locator('#screen canvas').first().boundingBox(); };
	const at = (x, y) => [box.x + x * box.width / w, box.y + y * box.height / h];
	const game = {
		page, snapshot, log, wait, options, load, w, h, listen: () => listen(),
		async move(x, y) { await measure(); await page.mouse.move(...at(x, y), { steps: 4 }); },
		async click(x, y, button = 'left') { await this.move(x, y); await wait(120); await page.mouse.down({ button }); await wait(60); await page.mouse.up({ button }); await wait(120); },
		async drag(x, y, x2, y2) { await this.move(x, y); await page.mouse.down(); await page.mouse.move(...at(x2, y2), { steps: 8 }); await wait(80); await page.mouse.up(); await wait(150); },
		key: (k) => page.keyboard.press(k, { delay: 60 }),
	};
	for (const config of configs) {
	const prof = options.loadprof ? await (await import('./profile.mjs')).attach(page, log) : null;
	if (prof) await prof.start();
	await page.evaluate(([config, width, height]) => window.commanders.startMatch({ matchId: 'test', slot: 0 }, config, { width, height }),
		[readFileSync(config, 'utf8'), w, h]).catch((e) => log('the match did not start: ' + e.message));
	if (options.loadshots) await page.evaluate(() => {
		// what the canvas of the page shows, looked at with every picture of the screen
		const small = new OffscreenCanvas(160, 90).getContext('2d', { willReadFrequently: true });
		const seen = window.canvasSeen = { looks: 0, changes: [], black: 0, shots: [] }; let last = '';
		const look = () => {
			const canvas = document.querySelector('#screen canvas');
			if (canvas) { small.drawImage(canvas, 0, 0, 160, 90); const d = small.getImageData(0, 0, 160, 90).data; let h = 0, sum = 0; for (let i = 0; i < d.length; i += 4) { h = (h * 31 + d[i] * 65536 + d[i + 1] * 256 + d[i + 2]) | 0; sum += d[i]; }
				seen.looks++; if (sum === 0) seen.black++; if (h !== last) { last = h; seen.changes.push(performance.now()); }
				if (seen.shots.length < 40 && performance.now() - (seen.at || 0) > 700) { seen.at = performance.now(); const big = document.createElement('canvas'); big.width = 480; big.height = 270; big.getContext('2d').drawImage(canvas, 0, 0, 480, 270); seen.shots.push(big.toDataURL('image/jpeg', 0.8)); } }
			requestAnimationFrame(look);
		};
		requestAnimationFrame(look);
	});
	const shown = await page.waitForFunction(() => window.commanders.match && window.commanders.match.shown, null, { timeout: 70000 }).then(() => true, () => false);
	log('shown: ' + shown);
	if (prof) { await prof.stop(process.argv[4] + '/load.cpuprofile', 90); }
	if (options.loadshots) {
		const seen = await page.evaluate(() => window.canvasSeen); const { writeFileSync } = await import('node:fs');
		const per = {}; for (const t of seen.changes) { const k = Math.floor((t - seen.changes[0]) / 1000); per[k] = (per[k] || 0) + 1; }
		log('the canvas: ' + seen.looks + ' looks, ' + seen.black + ' black, pictures by second ' + JSON.stringify(per));
		seen.shots.forEach((u, i) => writeFileSync(process.argv[4] + '/load-' + String(i).padStart(2, '0') + '.jpg', Buffer.from(u.split(',')[1], 'base64')));
	}
	if (options.play)
		await (await import('./' + options.play + '.mjs')).default(game);
	else {
		for (const s of (options.at || '3,10').split(',').map(Number)) { await wait(s * 1000); await snapshot('match-' + s); }
	}
	await page.evaluate(() => window.commanders.logFrames && window.commanders.logFrames());
	await wait(300);
	log('sound: ' + JSON.stringify(await page.evaluate(() => window.commandersSound && window.commandersSound())));
	await page.evaluate(() => window.commanders.leaveMatch({ surrender: false }));
	await wait(4500);
	}
	log('state ' + await page.evaluate(() => window.commanders.state));
}
