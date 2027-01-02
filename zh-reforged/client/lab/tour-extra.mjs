// The orders that Zero Hour has not: the stance, a unit on repeat, a guard's radius by the wheel, unloading at a place,
// signals to allies.
export default async function (g) {
	const { wait, army } = g;
	const only = g.options.only ? g.options.only.split(',') : null;
	const step = (name, work) => (only && !only.includes(name) ? undefined : g.step(name, work));
	const all = async (template) => (await g.objects()).filter((o) => o.template === template);
	const pick = async (list) => { await g.lab(`lab select ${list.map((o) => o.id).join(' ') || 0}`); await wait(300); };
	const states = async () => (await g.lab('lab states')).states.map(([, aggressive, repeats]) => `${aggressive}${repeats && ' ' + repeats}`).sort().join(', ');
	const map = async (x, y, how) => { const [wx, wy] = g.place(x, y); await g.clickMap(wx, wy, how); };
	const heardSince = async (act, ms) => {
		await g.collect();
		const before = { ...g.counts.sounds }, had = new Set(await g.texts()), said = new Set();
		await act();
		for (const end = Date.now() + ms; Date.now() < end; await wait(150))
			for (const t of await g.texts()) if (!had.has(t) && !/^[\d,.:%$s+-]*$/.test(t)) said.add(t.replace(/\s+/g, ' ').replace(/\b(emscripten|Player)\b/g, 'P').slice(0, 80));
		await g.collect();
		return { said: [...said].sort(), sounds: Object.keys(g.counts.sounds).filter((s) => g.counts.sounds[s] !== (before[s] || 0) && /Beacon|GUI|Money|Radar/.test(s)).sort() };
	};

	await step('stance', async () => {
		const men = await all(army.foot);
		await pick(men);
		const before = await states();
		await g.lab('lab stance');
		await wait(700);
		const on = await states();
		await g.lab('lab stance');
		await wait(700);
		return { before, on, off: await states() };
	});

	await step('repeat', async () => {
		const [barracks] = await all(`${army.prefix}${army.side}Barracks`);
		await pick([barracks]);
		const names = (await g.buttons()).map((b) => b[0]);
		const button = (await g.buttons()).find((b) => /Construct/.test(b[0]) && b[3]);
		const had = (await all(army.foot)).length, units = async () => (await g.objects()).filter((o) => /Infantry/.test(o.template) && !/Worker/.test(o.template)).length;
		const before = await units();
		await g.click(button[1], button[2], { keys: ['Control', 'Alt'] });
		await wait(800);
		const on = await states();
		await g.snapshot('repeat');
		await g.until(async () => (await units()) >= before + 2, 25000, 300);
		const made = (await units()) - before;
		await g.click(button[1], button[2], { keys: ['Control', 'Alt'] });
		await wait(800);
		return { button: button[0], on, madeTwo: made >= 2, off: await states(), had, buttons: names.length };
	});

	await step('guard with a radius', async () => {
		const men = (await all(army.foot)).slice(0, 2);
		await pick(men);
		await g.lab('lab meta TOGGLE_GUARD');
		await wait(200);
		const [x, y] = g.place(300, -160), at = await g.pixel(x, y);
		await g.mouse(at.x, at.y);
		for (let i = 0; i < 6; i++) { await g.page.mouse.wheel(0, -120); await wait(80); }
		await g.snapshot('guard-circle');
		await g.click(at.x, at.y);
		const ids = men.map((o) => o.id), went = [];
		for (let i = 0; i < 4; i++) {
			await wait(700);
			const now = (await g.objects()).filter((o) => ids.includes(o.id));
			went.push(Math.round(Math.max(...now.map((o) => Math.hypot(o.x - men.find((m) => m.id === o.id).x, o.y - men.find((m) => m.id === o.id).y))) / 20));
		}
		return { 'went~': went[3] * 20 };
	});

	await step('unload at a place', async () => {
		const [carrier] = await all(army.carrier), men = (await all(army.foot)).slice(2, 4);
		await pick(men);
		await g.clickMap(carrier.x, carrier.y);
		const count = async () => (await all(army.foot)).length;
		await wait(5000);
		await pick([carrier]);
		const bar = (await g.buttons()).map((b) => b[0]).filter((b) => /Evac|Exit/.test(b));
		const pressed = await g.command('Command_Evacuate');
		await wait(200);
		const [tx, ty] = g.place(420, 120);
		await g.clickMap(tx, ty);
		await wait(6000);
		const now = (await all(army.carrier)).find((o) => o.id === carrier.id), places = (await g.objects()).filter((o) => men.some((m) => m.id === o.id));
		return { bar, pressed, carrierWent: Math.hypot(now.x - tx, now.y - ty) < 60, menThere: places.filter((o) => Math.hypot(o.x - tx, o.y - ty) < 120).length, of: await count() > 0 };
	});

	for (const name of ['SIGNAL_ATTACK', 'SIGNAL_DEFEND', 'SIGNAL_ATTENTION'])
		await step(name, async () => {
			const [x, y] = g.place(300, 100), at = await g.pixel(x, y);
			const heard = await heardSince(async () => { await g.mouse(at.x, at.y); await g.lab(`lab meta ${name}`); }, 1200);
			await g.snapshot(name);
			return heard;
		});
	// Alt and a press held opens the wheel of signals; a short one puts the plain call down
	await step('ping wheel', async () => {
		const [x, y] = g.place(300, 0), at = await g.pixel(x, y);
		return heardSince(async () => {
			await g.mouse(at.x, at.y);
			await g.page.keyboard.down('Alt');
			await g.page.mouse.down();
			await wait(600);
			await g.snapshot('ping-wheel');
			await g.mouse(at.x + 90, at.y);
			await wait(150);
			await g.page.mouse.up();
			await g.page.keyboard.up('Alt');
		}, 1200);
	});
}
