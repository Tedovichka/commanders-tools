// A vehicle that poses as another (the Bomb Truck): its owner orders it and sees it turn, its enemy sees the other
// vehicle in the color of the one it poses as. In a match of our server the scenario orders that of the enemy.
export default async function (g) {
	const { wait, army } = g;
	const own = army.side === 'GLA';
	const truck = (await g.objects(own ? 0 : 1)).find((o) => /BombTruck$/.test(o.template));
	const other = (await g.objects(own ? 1 : 0)).filter((o) => o.template === (own ? g.enemy : army).builder).sort((a, b) => Math.hypot(a.x - truck.x, a.y - truck.y) - Math.hypot(b.x - truck.x, b.y - truck.y))[0];
	await g.lab(`lab look ${Math.round((truck.x + other.x) / 2)} ${Math.round((truck.y + other.y) / 2)}`);
	const now = async () => ((await g.lab('lab disguises')).disguises || []).find((d) => d[0] === truck.id);
	/// The looks one after the other, and the least that was to be seen of the vehicle at the turn.
	const watch = async (ms) => {
		const looks = [];
		let least = 1, chosen = true;
		for (const end = Date.now() + ms; Date.now() < end; await wait(60)) {
			const [, template, opacity, , selected] = (await now()) || [0, 'gone', 0, false, false];
			if (looks[looks.length - 1] !== template) looks.push(template);
			least = Math.min(least, opacity);
			chosen = selected;
		}
		const [, , opacity, disguised] = (await now()) || [0, '', 0, false];
		return { looks, faded: least < 0.4, whole: opacity === 1, disguised, chosen };
	};
	await g.step('disguise', async () => {
		if (own) {
			await g.lab(`lab select ${truck.id}`);
			await wait(300);
			g.log(`buttons ${JSON.stringify(await g.buttons())}`);
			g.log(`the button: ${await g.command('Command_DisguiseAsVehicle') || 'pressed'}`);
			await wait(300);
			await g.clickMap(other.x, other.y);
		} else if (g.options.reference) await g.lab(`lab disguise ${truck.id} ${other.id}`);
		const began = Date.now();
		await g.until(async () => { const d = await now(); return d && (d[1] !== truck.template || d[2] < 0.95); }, 60000, 50);
		const after = Math.round((Date.now() - began) / 100) / 10;
		const seen = await watch(3500);
		await g.snapshot('disguise');
		return { ...seen, ...(own ? { 'after~': after } : {}) };
	});
	if (own) await g.step('unmasked', async () => {
		// it unmasks near what it attacks
		await g.lab(`lab select ${truck.id}`);
		await wait(200);
		await g.clickMap(other.x, other.y);
		const seen = await watch(4000);
		await g.snapshot('unmasked');
		return seen;
	});
}
