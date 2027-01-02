// A tank that guards its place does not go for what its player cannot see, on Tournament Desert.
export default async function (g) {
	const { wait, army } = g;
	const tank = (await g.objects()).find((o) => o.template === army.tank);
	await g.lab(`lab select ${tank.id}`);
	await wait(300);
	const aimed = await g.lab(`aim Command_Guard ${army.tank}`);
	await g.clickMap(tank.x, tank.y, { button: 'left' });
	let furthest = 0;
	const known = new Set();
	for (const end = Date.now() + 25000; Date.now() < end; await wait(200)) {
		const now = (await g.objects()).find((o) => o.id === tank.id);
		furthest = Math.max(furthest, Math.round(Math.hypot(now.x - tank.x, now.y - tank.y)));
		for (const o of await g.objects(1)) if (/RadarVan/.test(o.template)) known.add(`${o.template} ${Math.round(o.x)},${Math.round(o.y)}`);
	}
	g.result('guard', { aimed, furthest, known: [...known] });
	await g.snapshot('guard');
}
