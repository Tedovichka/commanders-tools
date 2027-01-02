// a new ticket in the match, the page loaded anew with the match going on, then a spectator of the server
import { readFileSync } from 'node:fs';
export default async function (g) {
	const { page, wait, log, load, w, h } = g;
	const config = readFileSync(g.options.config, 'utf8');
	const watch = readFileSync(g.options.config.replace('match0', 'watch0'), 'utf8');
	const start = async (text, spectator) => {
		await page.evaluate(([c, width, height, spectator]) => window.commanders.startMatch({ matchId: 'test', slot: 0, spectator }, c, { width, height }), [text, w, h, spectator]).catch((e) => log('the match did not start: ' + e.message));
		log('shown: ' + await page.waitForFunction(() => window.commanders.match && window.commanders.match.shown, null, { timeout: 60000 }).then(() => true, () => false));
	};
	await wait(3000);
	log('reconnect: ' + await page.evaluate((c) => window.commanders.reconnect({ matchId: 'test', slot: 0 }, c, {}), config));
	await wait(4000); await g.snapshot('r1-reconnected');
	log('the page is loaded anew'); log('up: ' + await load()); await g.listen();
	await start(config, false);
	await wait(3000); await g.snapshot('r2-reloaded');
	await g.drag(60, 60, 1540, 740); await wait(300); await g.click(1300, 120); await wait(3000); await g.snapshot('r3-orders');
	log('the page is loaded anew, for a spectator'); log('up: ' + await load()); await g.listen();
	await start(watch, true);
	await wait(8000); await g.snapshot('r4-spectator');
}
