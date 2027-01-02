import { writeFileSync } from 'node:fs';
// How shells and missiles fly: each kind of shooter fires at a building of the enemy, and the places of its shots in every
// picture give how long they fly, how fast, how high they rise, how much they turn and sway, and where on the building
// they land. Every shot has chance in it, so the numbers are the middle of a few of them.
export default async function (g) {
	const target = await g.until(async () => (await g.objects(1)).find((o) => /(WarFactory|ArmsDealer)$/.test(o.template)), 5000);
	if (!target) { g.log('nothing to fire at'); return; }
	const each = Number(g.options.each || 20) * 1000;
	const shooters = new Set(['gun', 'tank', 'rocket', 'extra'].map((kind) => g.army[kind]));
	for (const kind of g.options.only ? g.options.only.split('+') : ['gun', 'tank', 'rocket', 'extra']) {
		const template = g.army[kind], unit = template && (await g.objects()).find((o) => o.template === template);
		if (!unit) { g.log(`no ${template}`); continue; }
		const name = template.replace(g.army.prefix, '');
		await g.lab(`lab look ${(unit.x + target.x) / 2} ${(unit.y + target.y) / 2}`);
		await g.lab(`lab select ${unit.id}`);
		await g.wait(300);
		await g.lab('lab follow *');
		await g.clickMap(target.x, target.y);
		// The others fire at what they see by themselves meanwhile: a shot is this one's when it begins nearest to it.
		const shots = new Map(), others = new Set();
		for (const end = Date.now() + each; Date.now() < end;) {
			await g.wait(250);
			const all = (await g.objects()).filter((o) => shooters.has(o.template));
			for (const p of (await g.lab('lab followed')).places || []) {
				if (others.has(p[0])) continue;
				if (!shots.has(p[0])) {
					const from = all.sort((a, b) => Math.hypot(p[2] - a.x, p[3] - a.y) - Math.hypot(p[2] - b.x, p[3] - b.y))[0];
					if (!from || from.id !== unit.id) { others.add(p[0]); continue; }
					shots.set(p[0], []);
				}
				shots.get(p[0]).push(p);
			}
		}
		await g.lab('lab follow -');
		await g.snapshot(`shots-${kind}`);
		await g.key('s');
		await g.wait(600);
		writeFileSync(`${g.out}/shots-${name}.json`, JSON.stringify([...shots.values()]));
		const flown = [...shots.values()].filter((s) => s.length > 2).map((s) => flight(s, target));
		const what = [...new Set([...shots.values()].map((s) => s[0][12]))].sort().join(', ');
		const middle = (key) => { const v = flown.map((f) => f[key]).sort((a, b) => a - b); return v.length ? Math.round(10 * v[v.length >> 1]) / 10 : 0; };
		// A shell that is there for a few pictures only says nothing of its flight.
		if (middle('seconds') < 0.2) { g.result(name, { what }); continue; }
		// Nor does a picture every 50 ms give the speed of a flight of a quarter of a second.
		const keys = Object.keys(flown[0]).filter((key) => key !== 'speed' || middle('seconds') > 0.5);
		g.result(name, { what, 'shots~': flown.length, ...Object.fromEntries(keys.map((key) => [`${key}~`, middle(key)])) });
	}
}

function flight(places, target) {
	const [a, b] = [places[0], places[places.length - 1]], seconds = (b[1] - a[1]) / 1000;
	const length = Math.hypot(b[2] - a[2], b[3] - a[3]) || 1, ux = (b[2] - a[2]) / length, uy = (b[3] - a[3]) / length;
	let speed = 0, turned = 0, left = 0, right = 0, last;
	for (let i = 0, from = 0; i < places.length; i++) {
		while (from < i && places[i][1] - places[from][1] >= Math.min(150, b[1] - a[1])) {
			const p = places[from], q = places[i], s = (q[1] - p[1]) / 1000, step = [q[2] - p[2], q[3] - p[3], q[4] - p[4]], l = Math.hypot(...step);
			speed = Math.max(speed, l / s);
			if (last && l > 1) turned += Math.acos(Math.min(1, (step[0] * last[0] + step[1] * last[1] + step[2] * last[2]) / l / Math.hypot(...last))) * 57.3;
			if (l > 1) last = step;
			from = i;
		}
		const off = (places[i][2] - a[2]) * uy - (places[i][3] - a[3]) * ux;
		left = Math.max(left, off); right = Math.max(right, -off);
	}
	return {
		seconds, speed, rises: (Math.max(...places.map((p) => p[4])) - a[4]) / 5, turned: turned / 10, sways: left + right,
		'lands high': (b[4] - a[4]) / 5, 'lands beside': Math.hypot(b[2] - target.x, b[3] - target.y) / 10,
	};
}
