// What stays selected when one object takes the place of another: a mob of which one was clicked, a soldier who gets on a
// combat cycle, a fake building that becomes a real one. For the GLA.
export default async function (g) {
	const { wait, army } = g;
	const all = async (what) => (await g.objects()).filter((o) => what.test(o.template));
	const template = new Map();
	const chosen = async () => {
		for (const o of await g.objects()) template.set(o.id, o.template);
		const count = {};
		for (const s of await g.selection()) { const name = template.get(s.id ?? s[0] ?? s) || '?'; count[/AngryMob(?!Nexus)/.test(name) ? 'one of the mob' : name] = (count[/AngryMob(?!Nexus)/.test(name) ? 'one of the mob' : name] || 0) + 1; }
		return Object.fromEntries(Object.entries(count).sort());
	};
	const press = async (o) => { await g.lab(`lab look ${o.x} ${o.y}`); await wait(500); const now = (await g.objects()).find((n) => n.id === o.id) || o; await g.clickMap(now.x, now.y); await wait(700); };
	const pick = async (o) => { await g.lab(`lab look ${o.x} ${o.y}`); await g.lab(`lab select ${o.id}`); await wait(400); };
	const none = async () => { await g.lab('lab select 0'); await wait(300); };

	await g.step('a mob by one of it', async () => {
		await none();
		const [one] = await all(/AngryMob(?!Nexus)/);
		if (!one) return 'no mob';
		await press(one);
		const buttons = (await g.buttons()).map((b) => b[0]);
		await g.snapshot('mob');
		return { selected: await chosen(), buttons };
	});
	await g.step('the mob goes', async () => {
		const [before] = await all(/AngryMobNexus/);
		await g.clickMap(...await g.free(420, 150));
		await wait(5000);
		const after = (await all(/AngryMobNexus/))[0];
		return { went: Math.hypot(after.x - before.x, after.y - before.y) > 60, selected: await chosen() };
	});
	await g.step('a soldier gets on a cycle', async () => {
		await none();
		const [bike] = await all(/VehicleCombatBike/), [man] = await all(/TunnelDefender/);
		await pick(man);
		await g.lab(`lab look ${bike.x} ${bike.y}`); await wait(300);
		await g.clickMap(bike.x, bike.y);
		const on = await g.until(async () => (await chosen())[bike.template], 15000, 100);
		await wait(1000);
		return { on: !!on, selected: await chosen(), buttons: (await g.buttons()).map((b) => b[0]) };
	});
	await g.step('and off it', async () => {
		const no = await g.command('Command_ScuttleCombatBike');
		await wait(2500);
		return { no, selected: await chosen(), buttons: (await g.buttons()).map((b) => b[0]) };
	});
	await g.step('a fake becomes real', async () => {
		await none();
		const [fake] = await all(/FakeGLABarracks/);
		await pick(fake);
		await g.page.keyboard.down('Control'); await g.page.keyboard.press('Digit4', { delay: 60 }); await g.page.keyboard.up('Control');
		await wait(500);
		const no = await g.command('Command_BecomeRealGLABarracks');
		await g.until(async () => (await all(/^(\w+_)?GLABarracks/)).length, 60000, 300);
		await wait(1200);
		const selected = await chosen(), buttons = (await g.buttons()).map((b) => b[0]).length > 3;
		await none();
		await g.key('Digit4'); await wait(600);
		return { no, selected, buttons, group: await chosen() };
	});
}
