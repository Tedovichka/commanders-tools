// Builds every building of an army with the mouse, then makes every unit and buys every upgrade of each, and keeps the
// buttons of all that it selects.
const names = (buttons) => buttons.map((b) => b[0]).sort();
export default async function (g) {
	const { wait } = g;
	const seconds = Number(g.options.tour_seconds || 100);
	const end = Date.now() + seconds * 1000;
	const looks = new Set();
	const see = async (what) => {
		if (looks.has(what)) return;
		looks.add(what);
		g.result(`buttons of ${what}`, names(await g.buttons()));
	};
	const pick = async (id) => { const all = await g.objects(); const o = all.find((v) => v.id === id); return o; };

	const sites = [];
	for (const x of [-260, 260, 420, 580]) for (const y of [-380, -190, 0, 190, 380]) if (Math.abs(x) + Math.abs(y) > 200) sites.push([x, y]);
	const tried = new Map();
	const made = new Set();
	const builtAt = new Map();
	const produced = new Map();
	let shots = 0, failures = 0;
	while (Date.now() < end) {
		const mine = await g.objects();
		// what was built is there, with nothing of its construction left
		for (const o of mine) if (o.kind === 'structure' && !o.underConstruction && !made.has(o.template)) { made.add(o.template); builtAt.set(o.template, o.id); g.log(`built: ${o.template}`); }
		const idle = mine.find((o) => o.kind === 'builder' && o.idle);
		if (idle) {
			await g.lab(`lab select ${idle.id}`);
			await wait(250);
			await see(idle.template);
			const next = (await g.buttons()).find((b) => /Command_Construct/.test(b[0]) && b[3] && !tried.has(b[0]) && !/Fence|Wall|Bunker.*Line/.test(b[0]));
			if (next && sites.length) {
				tried.set(next[0], 1);
				const before = new Set(mine.map((o) => o.id));
				await g.click(next[1], next[2]);
				await wait(120);
				let came = null;
				for (let i = 0; i < 4 && !came && sites.length; i++) {
					const [x, y] = g.place(...sites.shift());
					const spot = await g.lab(`buildspot 0 ${idle.template.replace(/(ChinaVehicleDozer|AmericaVehicleDozer|GLAInfantryWorker)$/, '')}${next[0].replace(/.*Command_Construct/, '')} ${Math.round(x)} ${Math.round(y)} 150`);
					g.log(`spot for ${next[0]} near ${Math.round(x)},${Math.round(y)}: ${JSON.stringify(spot)}`);
					await g.clickMap(spot.ok ? spot.x : x, spot.ok ? spot.y : y);
					came = await g.until(async () => (await g.objects()).find((o) => !before.has(o.id) && o.kind === 'structure'), 1500);
				}
				g.result(`places ${next[0]}`, came ? came.template : 'nothing came');
				if (came) g.log(`came: ${came.id} ${came.template} at ${came.x},${came.y}`);
				if (!came) { if (failures++ < 3) await g.snapshot(`refused${failures}`); await g.click(1200, 300, { button: 'right' }); }
				else if (shots < 2) { await wait(700); await g.snapshot(`site${++shots}`); }
				continue;
			}
		}
		// every building that stands makes one of each thing
		const maker = mine.find((o) => o.kind === 'structure' && !o.underConstruction && (o.queue || []).length < 2 && !(produced.get(o.template) || {}).done);
		if (maker) {
			const entry = produced.get(maker.template) || { orders: new Set() };
			produced.set(maker.template, entry);
			await g.lab(`lab select ${maker.id}`);
			await wait(250);
			await see(maker.template);
			const next = (await g.buttons()).find((b) => /Command_(Construct|Upgrade|Train)/.test(b[0]) && b[3] && !entry.orders.has(b[0]));
			if (!next) { entry.done = true; continue; }
			entry.orders.add(next[0]);
			const queue = maker.queue.length;
			await g.click(next[1], next[2]);
			const took = await g.until(async () => { const now = await pick(maker.id); return now && now.queue.length > queue ? now.queue[now.queue.length - 1] : ''; }, 1500);
			g.result(`${maker.template} makes ${next[0]}`, took || 'nothing queued');
			if (!took && failures++ < 3) await g.snapshot(`refused${failures}`);
			continue;
		}
		if ([...produced.values()].every((e) => e.done) && mine.every((o) => !o.underConstruction && !(o.queue || []).length)) break;
		await wait(400);
		await g.collect();
	}
	const mine = await g.objects();
	const units = new Set(mine.filter((o) => o.kind === 'unit').map((o) => o.template));
	for (const template of units) {
		await g.lab(`lab select ${mine.find((o) => o.template === template).id}`);
		await wait(250);
		await see(template);
	}
	g.result('objects at the end', [...new Set(mine.map((o) => o.template))].sort());
	g.result('unfinished', mine.filter((o) => o.underConstruction).map((o) => o.template));
	await g.snapshot('end');
}
