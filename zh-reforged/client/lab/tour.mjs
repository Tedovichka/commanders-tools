// script=tests/tour.mjs, the reference: a skirmish of their engine alone, then the tour of the options. In a match of our
// server play=tour comes here from match.mjs.
import { makeLab } from './lab.mjs';
export default async function (g) {
	const out = process.argv[4];
	const { options, log, wait } = g;
	const game = makeLab({ ...g, out });
	if (options.reference) {
		await game.lab(`skirmish 2 ${options.seed || 1234} maps\\${options.map || 'tournament desert'}\\${options.map || 'tournament desert'}.map`);
		await wait(3000);
	}
	const up = await game.until(async () => { const s = await game.status(); return s && s.inGame && s.frame > 20 ? s : null; }, 60000, 300);
	log(`in the match: ${JSON.stringify(up).slice(0, 200)}`);
	await game.begin(options.tour);
	await (await import(`./tour-${options.tour}.mjs`)).default(game);
	await game.end();
	log(`the tour ${options.tour} ended: ${game.results.length} results, ${game.faults.length} faults, the worst picture ${game.worstGap} ms`);
}
