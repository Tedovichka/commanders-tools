// Range by height, on Tournament Desert: how far from its target a gun, which needs no line of sight, stands and fires, up the hill and down it.
export default async function (g) {
	const { wait, army, enemy } = g;
	const only = g.options.only ? g.options.only.split(',') : null;
	const step = (name, work) => (only && !only.includes(name) ? undefined : g.step(name, work));
	const mine = async (template) => (await g.objects()).filter((o) => o.template === template);
	const theirs = async () => (await g.objects(1));
	const near = (list, x, y) => { const [wx, wy] = g.place(x, y); return list.slice().sort((a, b) => Math.hypot(a.x - wx, a.y - wy) - Math.hypot(b.x - wx, b.y - wy))[0]; };
	const pick = async (...units) => { await g.lab(`lab select ${units.map((o) => o.id).join(' ')}`); await wait(300); };
	const get = async (id) => (await g.objects()).find((o) => o.id === id);
	const far = (a, b) => Math.round(Math.hypot(a.x - b.x, a.y - b.y));
	const cell = async (o) => { const s = await g.lab('lab shroud'); return s.cells ? s.cells[Math.floor(o.y / 40) * s.width + Math.floor(o.x / 40)] : ''; };
	const tanks = await mine(army.tank);
	const button = { button: g.options.order_button || 'left' };

	/// The gun goes for a building until it stands still: how far they are apart then, and how high each is.
	const attack = async (tankAt, targetAt) => {
		const tank = near([...tanks, ...await mine(army.gun)], ...tankAt), target = near((await theirs()).filter((o) => /Supply/.test(o.template)), ...targetAt);
		if (!target) return 'no target';
		await pick(tank);
		await g.clickMap(target.x, target.y, { ...button, keys: ['Control'] });
		let last = tank, still = 0;
		await g.until(async () => { const now = await get(tank.id); still = far(now, last) === 0 && far(now, tank) > 20 ? still + 1 : 0; last = now; return still >= 4; }, 30000, 200);
		const dead = !(await theirs()).some((o) => o.id === target.id);
		return { from: far(tank, target), fires: Math.round(Math.hypot(last.x - target.x, last.y - target.y) * 10) / 10, z: [Math.round(last.z), Math.round(target.z)], dead };
	};
	await step('up the hill', () => attack([36, 205], [36, 715]));
	await step('down the hill', () => attack([556, 805], [556, 305]));
	await step('on level ground', () => attack([-164, 5], [-164, 455]));
}
