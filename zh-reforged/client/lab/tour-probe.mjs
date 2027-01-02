// What a click on a button of a builder does, step by step.
export default async function (g) {
	const { wait } = g;
	const builders = (await g.objects()).filter((o) => o.kind === 'builder');
	g.log(`builders ${JSON.stringify(builders)}`);
	const spots = { PowerPlant: [-260, -380], Barracks: [-260, 380], CommandCenter: [-260, 190] };
	for (const name of ['PowerPlant', 'Barracks', 'CommandCenter']) {
		await g.lab(`lab select ${builders[0].id}`);
		await wait(400);
		const b = (await g.buttons()).find((v) => v[0].endsWith(name));
		g.log(`${name} button ${JSON.stringify(b)}, selection ${JSON.stringify(await g.selection())}`);
		await g.click(b[1], b[2]);
		await wait(250);
		g.log(`uistate ${JSON.stringify(await g.lab('uistate'))} hit ${JSON.stringify(await g.lab('uihit'))}`);
		const [x, y] = g.place(...spots[name]);
		const at = await g.pixel(x, y);
		await g.mouse(at.x, at.y); await wait(400);
		await g.snapshot(`armed-${name}`);
		await g.click(at.x, at.y);
		await wait(250); await g.snapshot(`just-${name}`); g.log(`texts ${JSON.stringify((await g.texts()).slice(0, 24))}`); await wait(900);
		g.log(`texts ${JSON.stringify((await g.texts()).slice(0, 14))}`);
		g.log(`objects ${JSON.stringify((await g.objects()).map((o) => [o.id, o.template, o.x, o.y, o.built]))}`);
		await g.snapshot(`placed-${name}`);
		await g.click(1200, 300, { button: 'right' });
		await wait(300);
	}
}
