// What units do without an order: a point defense laser against missiles, an ambulance beside poison, soldiers around a
// horde, a mob on its way, a truck at a pile. Each case is there for the army that has such a unit.
export default async function (g) {
	const { wait, army } = g;
	const only = g.options.only ? g.options.only.split('+') : null;
	const all = async (template, slot = 0) => (await g.objects(slot)).filter((o) => template.test(o.template));
	const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const look = async (o) => { await g.lab(`lab look ${Math.round(o.x)} ${Math.round(o.y)}`); await wait(300); };
	const pick = async (list) => { await g.lab(`lab select ${list.map((o) => o.id).join(' ') || 0}`); await wait(250); };
	const step = async (name, what, work) => {
		const [unit] = await all(what);
		if (unit && (!only || only.includes(name.replace(/ /g, '-')))) await g.step(name, () => work(unit));
	};
	const counted = async (ms, kinds) => {
		await g.collect();
		const before = JSON.parse(JSON.stringify(g.counts));
		await wait(ms);
		await g.collect();
		const list = {};
		for (const kind of ['sounds', 'particles'])
			for (const [name, n] of Object.entries(g.counts[kind])) if (kinds.test(name) && n > (before[kind][name] || 0)) list[name] = n - (before[kind][name] || 0);
		return list;
	};

	await step('ambulance', /VehicleMedic$/, async (medic) => {
		// the poison lies out of its reach until it stands nearer, and it stands there with nothing to do
		const hazards = async () => (await all(/PoisonField/, 1)).length;
		const had = await hazards();
		await pick([medic]);
		await g.clickMap(...g.place(330, 380));
		await g.until(async () => far((await all(/VehicleMedic$/))[0], { x: g.place(330, 380)[0], y: g.place(330, 380)[1] }) < 25, 15000, 150);
		medic = (await all(/VehicleMedic$/))[0];
		await look(medic);
		let furthest = 0;
		for (const end = Date.now() + 30000; Date.now() < end;) {
			await wait(300);
			const now = (await all(/VehicleMedic$/))[0];
			furthest = Math.max(furthest, far(now, medic));
			if (furthest > 30 && far(now, medic) < 15) break;
		}
		await g.snapshot('ambulance');
		const now = (await all(/VehicleMedic$/))[0];
		return { had, 'furthest~': Math.round(furthest), back: far(now, medic) < 30, left: await hazards() };
	});

	await step('laser', /TankPaladin$/, async (tank) => {
		await look(tank);
		await pick([tank]);
		await g.clickMap(...g.place(210, -420));
		const seen = await counted(12000, /APSBlast|PointDefense/);
		await g.snapshot('laser');
		const after = (await all(/TankPaladin$/))[0];
		return { 'shots~': seen.PaladinPointDefenseLaserPulse || 0, seen: Object.keys(seen).sort(), counts: seen, health: after ? Math.round(after.health * 10) / 10 : 0 };
	});

	await step('horde', /Red[Gg]uard$|MiniGunner$/, async () => {
		const men = await all(/Red[Gg]uard$|MiniGunner$/);
		await look(men[0]);
		await pick([]);
		await wait(2500);
		await g.snapshot('horde');
		return { men: men.length, hordes: ((await g.lab('lab hordes')).hordes || []).filter((h) => men.some((m) => m.id === h[0]) && h[1]).length };
	});

	await step('mob', /AngryMobNexus$/, async (nexus) => {
		const members = async () => (await all(/AngryMob(?!Nexus)/)).filter((o) => o.x !== undefined);
		await pick([nexus]);
		const [x, y] = g.place(500, -90);
		await g.clickMap(x, y);
		const wide = [], long = [];
		await g.until(async () => {
			const now = (await all(/AngryMobNexus$/))[0], men = await members();
			if (far(now, nexus) > 80 && far(now, { x, y }) > 40) {
				const l = Math.hypot(x - nexus.x, y - nexus.y), ux = (x - nexus.x) / l, uy = (y - nexus.y) / l;
				const across = men.map((m) => (m.x - now.x) * -uy + (m.y - now.y) * ux), along = men.map((m) => (m.x - now.x) * ux + (m.y - now.y) * uy);
				wide.push(Math.max(...across) - Math.min(...across)); long.push(Math.max(...along) - Math.min(...along));
				if (wide.length === 4 || wide.length === 12) { await look(now); await g.snapshot(`mob-${wide.length}`); }
			}
			return far(now, { x, y }) < 15;
		}, 25000, 250);
		await look((await all(/AngryMobNexus$/))[0]);
		await wait(2500);
		await g.snapshot('mob-there');
		g.log(`wide ${wide.map(Math.round).join(' ')}; long ${long.map(Math.round).join(' ')}`);
		const middle = (v) => Math.round(v.sort((a, b) => a - b)[v.length >> 1] || 0), now = (await all(/AngryMobNexus$/))[0];
		return { 'wide~': middle(wide), 'long~': middle(long), there: far(now, { x, y }) < 40, near: (await members()).filter((m) => far(m, now) < 60).length };
	});

	await step('supplies', /SupplyCenter$|SupplyStash$/, async () => {
		const pile = ((await g.lab('objects -1')).objects || []).filter((o) => o.boxes !== undefined).sort((a, b) => Math.hypot(a.x - g.center.x, a.y - g.center.y) - Math.hypot(b.x - g.center.x, b.y - g.center.y))[0];
		const [gatherer] = await all(/SupplyTruck$|Chinook$|Worker$/);
		if (!pile || !gatherer) return `no ${pile ? 'gatherer' : 'pile'}`;
		await look(pile);
		await pick([gatherer]);
		await g.clickMap(pile.x, pile.y);
		const steps = [], began = Date.now();
		let last = pile.boxes;
		while (Date.now() - began < 75000 && steps.length < 3) {
			await wait(100);
			const now = ((await g.lab('objects -1')).objects || []).find((o) => o.id === pile.id);
			if (!now) break;
			if (now.boxes !== last) { steps.push([Math.round((Date.now() - began) / 100) / 10, last - now.boxes]); last = now.boxes; if (steps.length === 1) await g.snapshot('supplies'); }
		}
		g.log(`the pile: ${JSON.stringify(steps)}`);
		return { boxes: steps.slice(0, 2).map((s) => s[1]), 'between~': steps.length > 1 ? Math.round((steps[1][0] - steps[0][0]) * 10) / 10 : 0 };
	});
}
