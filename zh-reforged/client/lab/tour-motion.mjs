import { writeFileSync } from 'node:fs';
// How evenly things move from one picture to the next: each kind of unit goes a long way, and the place and the lean of
// its model in every picture say whether a step is short after a long one, or whether it leans and stands up in turn.
export default async function (g) {
	const { wait, army } = g;
	const kinds = [army.tank, army.foot, army.builder, army.flyer].filter(Boolean);
	const [x, y] = g.place(900, 0);
	for (const kind of kinds) {
		const mine = (await g.objects()).filter((o) => o.template === kind);
		if (!mine.length) { g.log(`no ${kind}`); continue; }
		await g.lab(`lab select ${mine.map((o) => o.id).join(' ')}`);
		await wait(200);
		await g.lab(`lab look ${mine[0].x} ${mine[0].y}`);
		await wait(200);
		const [px, py] = [mine[0].x + (x - mine[0].x) * 0.2, mine[0].y + (y - mine[0].y) * 0.2];
		await g.clickMap(px, py, { button: g.moveButton || 'left' });
		await wait(1500);
		await g.lab(`lab follow ${kind}`);
		await wait(Number(g.options.each || 5) * 1000);
		const places = (await g.lab('lab followed')).places || [];
		writeFileSync(`${g.out}/motion-${kind}.json`, JSON.stringify(places));
		const even = evenness(places);
		g.log(`${kind}: ${JSON.stringify(even)}`);
		// a picture that came late makes a step or two uneven in both games
		g.result(`motion of ${kind.replace(army.prefix, '')}`, Object.fromEntries(['moved', 'uneven', 'still', 'back', 'lean'].map((k) => [k, k === 'moved' ? even[k] : even[k] > 5])));
	}
}

function evenness(places) {
	const byId = {};
	for (const p of places) (byId[p[0]] ||= []).push(p);
	let steps = 0, uneven = 0, still = 0, back = 0, lean = 0, length = 0;
	for (const line of Object.values(byId)) {
		const step = line.slice(1).map((p, i) => [p[2] - line[i][2], p[3] - line[i][3], p[4] - line[i][4], p[1] - line[i][1]]);
		for (let i = 1; i + 1 < step.length; i++) {
			const [a, b, c] = [step[i - 1], step[i], step[i + 1]].map((s) => Math.hypot(s[0], s[1], s[2]) / Math.max(1, s[3]));
			const mean = (a + b + c) / 3;
			if (mean * 16.7 < 0.15) continue;
			steps++; length += b;
			if (b < 0.05 * mean) still++;
			if (Math.abs(b - (a + c) / 2) > 0.5 * mean) uneven++;
			if (step[i][0] * step[i - 1][0] + step[i][1] * step[i - 1][1] < 0) back++;
			const [n0, n1, n2] = [line[i][8], line[i + 1][8], line[i + 2] ? line[i + 2][8] : line[i + 1][8]];
			if ((n1 - n0) * (n2 - n1) < 0 && Math.min(Math.abs(n1 - n0), Math.abs(n2 - n1)) > 0.008) lean++;
		}
	}
	const share = (n) => (steps ? Math.round((100 * n) / steps) : 0);
	return { models: Object.keys(byId).length, moved: steps > 20, uneven: share(uneven), still: share(still), back: share(back), lean: share(lean) };
}
