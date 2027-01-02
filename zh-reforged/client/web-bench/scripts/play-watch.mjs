// a second page watches the match that the first one plays
import { readFileSync, writeFileSync } from 'node:fs';
export default async function ({ page, wait, log, w, h, options }) {
	const watch = readFileSync(options.config.replace('match0', 'watch0'), 'utf8');
	const second = await page.context().newPage();
	second.on('console', (m) => log('[2] ' + m.text().slice(0, 200)));
	await second.setViewportSize({ width: w, height: h });
	await second.goto(page.url());
	await second.setInputFiles('#pickInput', process.argv[3], { timeout: 120000 });
	await second.waitForFunction(() => window.commanders.state === 'ready', null, { timeout: 60000 });
	log('the second page is up');
	await second.evaluate(([c, width, height]) => window.commanders.startMatch({ matchId: 'test', slot: 2, spectator: true }, c, { width, height }), [watch, w, h]).catch((e) => log('[2] no match: ' + e.message));
	log('[2] shown: ' + await second.waitForFunction(() => window.commanders.match && window.commanders.match.shown, null, { timeout: 60000 }).then(() => true, () => false));
	const shot = async (name) => {
		const text = await second.evaluate(async () => { const p = await window.commanders.snapshot(); const d = new Uint8Array(await p.arrayBuffer()); let t = ''; for (let i = 0; i < d.length; i += 32768) t += String.fromCharCode.apply(null, d.subarray(i, i + 32768)); return btoa(t); });
		writeFileSync(process.argv[4] + '/' + name + '.png', Buffer.from(text, 'base64')); log('picture ' + name);
	};
	await wait(4000); await shot('w1');
	await wait(6000); await shot('w2');
	const box = await second.locator('#screen canvas').first().boundingBox();
	const click = async (x, y) => { await second.mouse.move(box.x + x * box.width / 1600, box.y + y * box.height / 900, { steps: 4 }); await wait(150); await second.mouse.down(); await wait(60); await second.mouse.up(); };
	await click(700, 870); await wait(1500); await shot('w3');
	log('[2] log\n' + await second.evaluate(() => document.getElementById('log').innerText.split('\n').filter((l) => /spectat|connected|event|WebGPU|error|snapshots play|frame \d+, server|numbers|Frames:/i.test(l)).slice(-25).join('\n')));
	await second.evaluate(() => window.commanders.leaveMatch({ surrender: false })); await wait(3000);
	log('[2] state ' + await second.evaluate(() => window.commanders.state)); await second.close();
}
