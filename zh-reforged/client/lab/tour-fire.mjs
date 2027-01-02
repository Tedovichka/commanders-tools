// The enemy's fire bases that shoot out of the fog, on Tournament Desert: for how long after each hit its place and the shooter are shown.
import { writeFileSync } from 'node:fs';
export default async function (g) {
	const { wait, army } = g;
	const spans = [], hits = [];
	let health = null, shown = null, known = null, last = null, pictures = 0;
	for (const end = Date.now() + (Number(g.options.watch) || 45) * 1000; Date.now() < end; await wait(60)) {
		const s = await g.lab('lab shroud');
		const now = (await g.objects()).filter((o) => o.template === army.foot).reduce((sum, o) => sum + o.health, 0);
		if (health !== null && now < health) hits.push([s.frame, health - now]);
		health = now;
		const guns = s.objects.filter((o) => o[1] === 'AmericaFireBase');
		if (guns.length) last = guns[0];
		const cell = last ? s.cells[Math.floor(last[3] / 40) * s.width + Math.floor(last[2] / 40)] : null;
		if (cell !== shown || guns.length !== known) {
			spans.push([s.frame, cell, guns.length]);
			shown = cell; known = guns.length;
			writeFileSync(`${process.argv[4]}/shroud-${String(spans.length).padStart(3, '0')}-${cell === '0' ? 'shown' : 'hidden'}.json`, JSON.stringify(s));
			if (cell === '0' && pictures < 2) { await g.pixel(last[2], last[3]); await wait(150); await g.snapshot(`shooter${++pictures}`); }
		}
	}
	g.result('the shooter that is followed', last && last.slice(0, 4));
	g.result('hits', hits.slice(0, 40));
	g.result('frame, cell of the shooter (0 in sight), shooters known', spans.slice(0, 60));
}
