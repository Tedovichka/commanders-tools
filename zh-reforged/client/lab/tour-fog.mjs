import { writeFileSync } from 'node:fs';
// Orders at buildings under the fog, on Tournament Desert: what a soldier, a hacker
// and a tank do that are sent to a building which their player only remembers.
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

	const barracks = g.place(420, -330), fallen = g.place(420, 330), house = [1320, 1230];
	let dumps = 0;
	const dump = async (name) => writeFileSync(`${g.out}/shroud-00${dumps++}-${name}.json`, JSON.stringify(await g.lab('lab shroud')));
	const cells = async () => { const seen = []; for (const [x, y] of [barracks, fallen, house]) seen.push(await cell({ x, y })); return seen.join(' '); };
	await step('the scouts leave', async () => {
		const scouts = await mine(army.carrier), seen = await cells();
		await dump('before');
		await pick(...scouts);
		await g.clickMap(...g.place(-250, 50), button);
		await g.until(async () => { for (const s of scouts) if (far(await get(s.id), s) < 330) return false; return true; }, 20000, 400);
		await wait(3000); await dump('left');
		return { seen, now: await cells() };
	});
	await step('one barracks falls', async () => {
		const left = () => (g.lab('lab shroud')).then((s) => s.frame);
		await g.until(async () => (await left()) > 45 * 30, 60000, 500);
		return { now: await cells(), known: (await theirs()).filter((o) => /Barracks/.test(o.template)).map((o) => [o.x, o.y, o.health]) };
	});
	// pictures of the plates that turn over on a building that is being captured, seconds after the capture began
	let stood = null, shots = [], pressed = null;
	const watched = async (command, now) => {
		if (!command) return;
		if (!stood || stood.id !== now.id || far(stood, now) > 2) { stood = { ...now, at: Date.now() }; shots = [3, 8, 9.5, 11, 12.5, 14, 20, 23]; }
		else if (shots.length && Date.now() - stood.at > shots[0] * 1000) {
			if (!pressed) pressed = (await g.buttons()).filter((b) => b[0] === command);
			if (g.options.look === 'unit') await g.lab(`lab look ${now.x} ${now.y}`);
			await g.snapshot(`capture-${now.id}-${shots.shift()}`);
		}
	};
	/// Sends a unit by the mouse to a building, and tells how near it comes and what it does there.
	const send = async (unit, at, ms, command) => {
		await pick(unit);
		if (command) { const no = await g.command(command); if (no) return { no, has: (await g.buttons()).map((b) => b[0]).join(' ') }; await wait(200); }
		pressed = null;
		const before = await cell({ x: at[0], y: at[1] });
		await g.clickMap(...at, button);
		let closest = 1e9, gone = false;
		await g.until(async () => { const now = await get(unit.id); if (!now) { gone = true; return true; } closest = Math.min(closest, far(now, { x: at[0], y: at[1] })); await watched(command, now); return false; }, ms, 250);
		const now = await get(unit.id);
		return { before, from: far(unit, { x: at[0], y: at[1] }), closest, inside: gone || (now && now.container) || false, ...(pressed ? { pressed } : {}), now };
	};
	const lotus = async (x, y) => near(await mine(army.side === 'China' ? `${army.prefix}ChinaInfantryBlackLotus` : army.foot), x, y);
	const capture = g.options.capture || 'Command_ChinaInfantryBlackLotusCaptureHack';
	await step('capture what fell', async () => send(await lotus(-250, 200), fallen, 28000, capture));
	await step('attack what fell', async () => { await wait(300); return send(near(tanks, 60, 300), fallen, 10000); });
	await g.snapshot('fallen');
	await step('attack', async () => ({ ...await send(near(tanks, 60, 300), barracks, 30000), health: (await theirs()).filter((o) => /Barracks/.test(o.template)).map((o) => [o.x, o.y, o.health]) }));
	await step('enter a house', async () => send(near(await mine(army.foot), 200, -200), house, 20000));
	await step('capture', async () => ({ ...await send(await lotus(-250, -200), barracks, 45000, capture), mine: (await g.objects()).filter((o) => /Barracks/.test(o.template)).length }));
	await g.snapshot('capture');
}
