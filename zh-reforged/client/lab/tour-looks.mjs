// What the game logic draws by itself, with no object of its own or on the object's picture only: the ropes of a combat
// drop, the barrels at the windows of a bunker, the pieces of what breaks, the sphere of an EMP, the rebels that fade in.
import { NEAR } from './armies.mjs';
export default async function (g) {
	const { wait, army } = g;
	const only = g.options.only ? g.options.only.split('+') : null;
	const step = (name, work) => (only && !only.includes(name) ? undefined : g.step(name, work));
	const all = async (template, slot = 0) => (await g.objects(slot)).filter((o) => o.template === template);
	const pick = async (list) => { await g.lab(`lab select ${list.map((o) => o.id).join(' ') || 0}`); await wait(300); };
	const drawn = async (x, y, radius = 150) => (await g.lab(`lab drawn ${x} ${y} ${radius}`)).drawn || [];
	const near = (list, at) => list.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
	const most = (seen, now, name) => { seen[name] = Math.max(seen[name] || 0, now); };

	await step('garrison', async () => {
		const [bunker] = await all('ChinaBunker');
		if (!bunker) return 'no bunker';
		const men = near(await all(army.foot), bunker).slice(0, 4);
		await pick(men);
		await g.clickMap(bunker.x, bunker.y);
		await g.lab(`lab look ${bunker.x} ${bunker.y}`);
		const seen = {};
		for (let i = 0; i < 60; i++) {
			const guns = (await drawn(bunker.x, bunker.y, 60)).filter((d) => d[0] === 'GarrisonGun');
			most(seen, guns.length, 'guns');
			if (guns.length >= 2 && !seen.taken) { seen.taken = 1; await g.snapshot('garrison-fires'); }
			await wait(250);
		}
		await g.snapshot('garrison');
		await pick([bunker]);
		await g.command((await g.buttons()).map((b) => b[0]).find((b) => /Evac/.test(b)) || 'Command_Evacuate');
		await wait(4000);
		return { guns: seen.guns > 0, 'guns at once~': seen.guns, left: (await drawn(bunker.x, bunker.y, 60)).filter((d) => d[0] === 'GarrisonGun').length };
	});

	await step('drop', async () => {
		const [host] = await all(army.flyer || '');
		if (!host || army.side !== 'America') return 'no Chinook';
		const men = near(await all(army.foot), host).slice(0, 4);
		await pick(men);
		await g.lab(`lab look ${host.x} ${host.y}`);
		await wait(300);
		// it hovers: the click has to meet its picture
		const around = await drawn(host.x, host.y, 120), z = (o) => around.find((d) => d[1] === o.id)[4], above = z(host) - z(men[0]);
		const at = await g.lab(`lab screen ${host.x} ${host.y} ${above + 8}`);
		await g.click(at.x, at.y);
		await g.snapshot('drop-board');
		g.log(`drop: ${men.map((m) => m.id + ' ' + m.x + ',' + m.y).join(' ')} into ${host.id} ${host.x},${host.y}`);
		await g.until(async () => { await pick([host]); return (await g.buttons()).some((b) => b[0] === 'Command_CombatDrop' && b[3]) && (await g.objects()).filter((o) => men.some((m) => m.id === o.id) && !o.inside && o.x !== undefined).length === 0; }, 25000, 700);
		await pick([host]);
		const [x, y] = g.place(260, 330);
		g.log(`drop: ${await g.command('Command_CombatDrop')} ordered ${JSON.stringify(await g.selection())}`);
		await wait(300);
		await g.clickMap(x, y);
		await g.snapshot('drop-order');
		await g.lab(`lab look ${x} ${y}`);
		const seen = {}, began = Date.now();
		let out = 0, fell = 0;
		while (Date.now() - began < 35000 && !(seen.ropes && Date.now() - out > 1500)) {
			const ropes = (await drawn(x, y, 120)).filter((d) => d[0] === 'GenericRope').length;
			most(seen, ropes, 'ropes');
			if (ropes) { out = Date.now(); fell++; if (fell === 8 || fell === 25) await g.snapshot(`drop-${fell}`); }
			await wait(200);
		}
		return { ropes: seen.ropes || 0, 'seconds of ropes~': Math.round(fell * 0.25), down: (await all(army.foot)).filter((o) => men.some((m) => m.id === o.id) && Math.hypot(o.x - x, o.y - y) < 120).length };
	});

	await step('pieces', async () => {
		// the tank of the enemy that the gun of the player breaks: how many pieces fly and how many of them are of what model
		const [victim] = near(await all(g.enemy ? g.enemy.tank : '', 1), { x: 0, y: 0 });
		if (!victim) return 'no victim';
		await pick((await all(army.tank)));
		await g.lab(`lab look ${victim.x} ${victim.y}`);
		await g.clickMap(victim.x, victim.y);
		const seen = {}, looks = new Set();
		for (let i = 0; i < 120; i++) {
			const pieces = (await drawn(victim.x, victim.y, 200)).filter((d) => d[0] === 'GenericDebris');
			most(seen, pieces.length, 'pieces');
			for (const p of pieces) looks.add(p[7]);
			if (pieces.length && !seen.taken) { seen.taken = 1; await wait(150); await g.snapshot('pieces'); }
			await wait(120);
		}
		return { pieces: seen.pieces > 0, 'pieces at once~': seen.pieces || 0, 'without a model': [...looks].filter((l) => l === 0).length };
	});
}
