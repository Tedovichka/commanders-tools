// The rules of building, production and economy, part=<n,n...> of them. Each says what the player sees of it, the same way
// in a match of our server and in their engine alone.
export default async function (g) {
	const { wait, army } = g;
	const own = army.prefix + army.side;
	const parts = String(g.options.part || '1').split('.').map(Number);
	const short = (t) => t.replace(own, '').replace(army.prefix, '');
	const get = async (id) => (await g.objects()).find((o) => o.id === id);
	const all = async (template) => (await g.objects()).filter((o) => o.template === template);
	const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const near = (list, x, y) => list.map((o) => [far(o, { x, y }), o]).sort((a, b) => a[0] - b[0]).map((v) => v[1])[0];
	const money = async () => (await g.lab('objects 0')).money;
	const seconds = (from) => Math.round((Date.now() - from) / 100) / 10;
	const select = async (...ids) => { await g.lab(`lab select ${ids.join(' ')}`); await wait(250); };
	const piles = async () => ((await g.lab('objects -1')).objects || []).filter((o) => o.boxes !== undefined);
	const line = (o) => o && `${short(o.template)} ${o.id} at ${o.x},${o.y} ${o.underConstruction ? o.built + ' %' : ''} ${o.health} ${o.task || ''}${o.idle ? ' idle' : ''}`;

	/// Places a building with the mouse, near a place counted from the start of the player.
	async function build(builder, name, x, y, keys = []) {
		const before = new Set((await g.objects()).map((o) => o.id));
		await select(builder);
		const refused = await g.command(`${army.prefix}Command_Construct${army.side}${name}`);
		if (refused) { g.log(`${name}: ${refused}; ${JSON.stringify((await g.buttons()).map((b) => b[0]))}`); return null; }
		await wait(150);
		const [wx, wy] = g.place(x, y);
		const spot = await g.lab(`buildspot 0 ${own}${name} ${Math.round(wx)} ${Math.round(wy)} 200`);
		await g.clickMap(spot.ok ? spot.x : wx, spot.ok ? spot.y : wy, { keys });
		const came = await g.until(async () => (await g.objects()).find((o) => !before.has(o.id) && o.kind === 'structure'), 2500);
		if (!came) {
			g.log(`${name} did not come: ${JSON.stringify(spot)}, ${(await g.texts()).filter((v) => /[a-z]{4}/.test(v)).slice(-6).join(' | ')}`);
			await g.snapshot(`refused-${name}-${x}-${y}`);
			await g.click(1200, 300, { button: 'right' });
		}
		return came || null;
	}
	const builders = async () => (await g.objects()).filter((o) => o.kind === 'builder').sort((a, b) => a.id - b.id);
	const small = army.side === 'GLA' ? 'StingerSite' : 'PowerPlant';
	/// Clicks the first button that its name fits.
	async function press(like) {
		const button = (await g.buttons()).find((b) => like.test(b[0]));
		if (!button) { g.log(`no button ${like} in ${JSON.stringify((await g.buttons()).map((b) => b[0]))}`); return 'no button'; }
		if (!button[3]) return 'not enabled';
		await g.click(button[1], button[2]);
		return '';
	}
	/// Watches some objects for a time, and logs each change.
	async function watch(ids, ms, done = () => false, every = 250) {
		const began = Date.now(), last = {}, history = [];
		while (Date.now() - began < ms) {
			const now = await g.objects();
			const some = ids.map((id) => now.find((o) => o.id === id));
			some.forEach((o, i) => { const l = o ? line(o) : `${ids[i]} is gone`; if (l !== last[i]) { last[i] = l; g.log(`  ${seconds(began)} ${l}`); } });
			history.push(some);
			if (done(some, now)) return { ms: Date.now() - began, history };
			await wait(every);
		}
		return { ms: -1, history };
	}
	const move = async (id, x, y) => { await select(id); await g.clickMap(...g.place(x, y)); };

	if (parts.includes(0)) {
		for (const p of await piles()) g.log(`pile ${p.id} ${p.template} at ${p.x},${p.y}: ${p.boxes}`);
		const seen = (await g.lab('observe 0')).units || [];
		for (const u of seen.filter((o) => o.owner === -1).slice(0, 60)) g.log(`near ${u.template} at ${u.x},${u.y} ${u.hp}/${u.hpMax}`);
		for (const o of await g.objects()) g.log(line(o));
		await g.snapshot('start');
	}

	if (parts.includes(1)) {
		// one builder is given four buildings, the others nothing
		const [first] = await builders();
		const sites = [];
		for (const [x, y] of [[250, 150], [250, -150], [420, 150], [420, -150]]) {
			const site = await build(first.id, small, x, y);
			g.log(`placed ${line(site)}`);
			if (site) sites.push(site.id);
			if (sites.length === 1) await g.until(async () => { const s = await get(site.id); return s && s.built >= 5; }, 15000);
		}
		await g.snapshot('plans');
		g.result('plans placed', sites.length);
		const run = await watch(sites, 75000, (some) => some.every((o) => o && !o.underConstruction));
		g.log(`all built after ${run.ms} ms`);
		g.result('all four are built without another order', run.ms > 0);
		const firsts = run.history.map((some) => some[0] && some[0].built);
		g.result('the first never stood still', firsts.filter((v) => v < 100).length < 60);

		// a builder that is taken away: somebody goes on
		const site = await build((await builders())[0].id, small, 560, 0);
		if (site) {
			await g.until(async () => (await get(site.id)).built >= 20, 20000);
			const near = (await builders()).filter((o) => o.task === 'build').sort((a, b) => far(a, site) - far(b, site))[0];
			await move(near.id, 100, 150);
			g.log(`taken away: ${line(near)}`);
			const end = await watch([site.id, ...(await builders()).map((o) => o.id)], 40000, ([s]) => s && !s.underConstruction);
			g.result('a building that was left is finished', end.ms > 0);
		}
	}

	if (parts.includes(2)) {
		// another builder takes over
		const all3 = await builders();
		const site = await build(all3[0].id, 'Barracks', 420, 0);
		await g.until(async () => (await get(site.id)).built >= 10, 20000);
		await select(all3[1].id);
		await g.clickMap(site.x, site.y);
		await wait(400);
		g.log(`selected after the click: ${JSON.stringify(await g.selection())}`);
		await watch([site.id, all3[0].id, all3[1].id], 5000);
		const [a, b] = [await get(all3[0].id), await get(all3[1].id)];
		g.result('take over', { first: a.task || 'none', second: b.task || 'none', near: [far(a, site) < 130, far(b, site) < 130] });
		await g.until(async () => !(await get(site.id)).underConstruction, 25000);

		// a site whose builder is still on the way
		const early = await build(all3[0].id, 'Barracks', 250, 380);
		if (early) {
			await wait(1200); // two clicks at once would be a double click
			await select(all3[1].id);
			await g.clickMap(early.x, early.y);
			await wait(400);
			g.log(`selected after the click: ${JSON.stringify(await g.selection())}`);
			await watch([early.id, all3[0].id, all3[1].id], 14000, ([s]) => s && s.built >= 10);
			const [c, d] = [await get(all3[0].id), await get(all3[1].id)];
			g.result('take over a plan', { first: far(c, early) < 130, second: far(d, early) < 130, tasks: [c.task, d.task] });
		}

		// a plan is no obstacle: a tank drives over it to the other side
		const tank = (await all(army.tank))[0];
		await move(tank.id, 420, -90);
		await watch([tank.id], 25000, ([o]) => o && !o.moving && far(o, { x: g.place(420, -90)[0], y: g.place(420, -90)[1] }) < 30);
		const last = (await builders()).sort((a, b) => far(b, tank) - far(a, tank))[0];
		await move(last.id, -150, 0);
		await wait(6000);
		const plan = await build(last.id, 'Barracks', 420, -230);
		if (!plan) return;
		g.result('a new plan', { built: plan.built, health: plan.health });
		await move(tank.id, 420, -370);
		const drive = await watch([plan.id, tank.id], 12000, ([o, t]) => o && t && (o.built > 0 || !t.moving && far(o, t) > 100 && far(t, g.place(420, -90)) > 100));
		const over = drive.history.filter(([o]) => o && o.built === 0).map(([o, t]) => Math.round(far(o, t)));
		g.log(`from the middle of the plan: ${over.join(' ')}`);
		g.result('a tank drives over a plan', Math.min(...over) < 35);
		await g.snapshot('onplan');
		await g.until(async () => (await get(plan.id)).built > 5, 25000);

		// a plan taken back gives the price back and goes at once
		const before = await money();
		const other = await build(last.id, 'Barracks', 250, 330);
		const paid = before - await money();
		await select(other.id);
		const no = await press(/Command_CancelConstruction/);
		await wait(1000);
		g.result('a plan taken back', { refused: no, back: before - await money() === 0, paid: paid > 0, gone: !(await get(other.id)) });
		await wait(1200);
		await g.snapshot('takenback');
	}

	const barracks = async () => (await all(own + 'Barracks')).sort((a, b) => a.id - b.id)[0];
	/// One soldier of the barracks, from the moment that he is there.
	async function train(like = /Command_Construct.*Infantry(Ranger|Redguard|Rebel|MiniGunner)$/, maker = null, ms = 25000) {
		const home = maker || await barracks();
		const before = new Set((await g.objects()).map((o) => o.id));
		await select(home.id);
		const no = await press(like);
		if (no) { g.log(`${like}: ${no}`); return null; }
		return g.until(async () => (await g.objects()).find((o) => !before.has(o.id) && o.kind !== 'structure'), ms, 80);
	}
	/// With the button, or with a click alone, which names what stands there.
	async function rally(home, x, y, button = true) {
		await select(home.id);
		const no = button ? await press(/Command_SetRallyPoint/) : '';
		await wait(150);
		await g.clickMap(x, y);
		await wait(400);
		return no;
	}

	if (parts.includes(3)) {
		// the queue, and the money of what is taken back
		const home = await barracks();
		await select(home.id);
		const like = /Command_Construct.*Infantry(Ranger|Redguard|Rebel|MiniGunner)$/;
		const before = await money();
		for (let i = 0; i < 14; i++) { await press(like); await wait(80); }
		await wait(700);
		const long = (await get(home.id)).queue.length;
		g.result('the queue of 14 orders', long >= 13);
		g.log(`the queue has ${long}, paid ${before - await money()}`);
		await g.snapshot('queue');
		for (let i = 0; i < 30 && (await get(home.id)).queue.length; i++) {
			const slot = (await g.lab('lab buttons')).buttons.find((b) => /CancelUnitCreate|CancelUpgrade/.test(b[0]));
			if (!slot) { g.log(`no slot in ${JSON.stringify((await g.lab('lab buttons')).buttons.map((b) => b[0]))}`); break; }
			await g.click(slot[1], slot[2]);
			await wait(150);
		}
		g.log(`left in the queue ${(await get(home.id)).queue.length}, paid ${before - await money()}`);
	}

	if (parts.includes(4)) {
		// the rally point: on the ground, on a transport, and an order given at the door
		const home = await barracks();
		const [rx, ry] = g.place(230, -470);
		g.result('rally point set', await rally(home, rx, ry));
		const one = await train();
		if (one) {
			const way = await watch([one.id], 45000, ([o]) => o && far(o, { x: rx, y: ry }) < 45 && !o.moving);
			// he stops for the enemy's van; the client of a server is not told whom he aims at
			const stood = way.history.filter(([o], i) => i > 8 && o && far(o, { x: rx, y: ry }) > 60 && far(o, way.history[i - 8][0]) < 2).length;
			g.result('a soldier fights on the way to the rally point', stood > 8);
			g.result('and comes there', far(await get(one.id), { x: rx, y: ry }) < 60);
		}
		const car = near(await all(army.carrier), ...g.place(330, -330));
		g.result('rally point set on a transport', await rally(home, car.x, car.y, false));
		const two = await train();
		if (two) {
			await watch([two.id, car.id], 28000, ([o, c]) => o && c && far(o, c) < 3);
			await wait(600);
			// who is inside goes where it goes
			await move(car.id, 330, -200);
			await watch([car.id], 12000, ([o]) => o && !o.moving && far(o, { x: g.place(330, -200)[0], y: g.place(330, -200)[1] }) < 40, 500);
			const [rider, ride] = [await get(two.id), await get(car.id)];
			g.log(`the transport ${line(ride)}, the soldier ${line(rider)}`);
			g.result('a soldier gets into the transport', !!rider && far(rider, ride) < 12);
			await select(car.id);
			g.log(`bar of the transport ${JSON.stringify((await g.buttons()).map((b) => b[0]))}`);
			await g.snapshot('transport');
		}
		// the order at the door
		await rally(home, rx, ry);
		const three = await train();
		if (three) {
			await select(three.id);
			const [mx, my] = g.place(200, -100);
			await g.clickMap(mx, my);
			g.log(`ordered to ${Math.round(mx)},${Math.round(my)}: ${line(await get(three.id))}`);
			await watch([three.id], 20000, ([o]) => o && far(o, { x: mx, y: my }) < 30);
			g.result('an order at the door is carried out', far(await get(three.id), { x: mx, y: my }) < 45);
		}
	}

	if (parts.includes(8)) {
		// research in a building that is not finished, selected first beside one that is
		const home = await barracks();
		const site = await build((await builders())[0].id, 'Barracks', 420, -230);
		if (!site) return;
		await g.until(async () => (await get(site.id)).built > 3, 25000);
		await select(site.id, home.id);
		const no = await press(/Command_Upgrade/);
		const queues = [];
		for (let i = 0; i < 8; i++) { await wait(150); queues.push([site.id, home.id].map((id) => id)); const now = await g.objects(); queues[i] = [site.id, home.id].map((id) => (now.find((o) => o.id === id).queue || []).length).join('+'); }
		g.log(`the site at ${(await get(site.id)).built} %, pressed "${no}", the queues of the site and the barracks: ${queues.join(' ')}`);
		g.result('research in an unfinished building', queues.some((q) => +q.split('+')[0] > 0) ? 'taken' : 'refused');
		g.result('and in the finished one', queues.some((q) => +q.split('+')[1] > 0) ? 'taken' : 'refused');
	}

	if (parts.includes(9)) {
		// the door of a war factory: pictures of it as the vehicle gets ready
		const home = (await all(own + 'WarFactory'))[0];
		await g.lab(`lab look ${home.x} ${home.y}`);
		await select(home.id);
		const before = new Set((await g.objects()).map((o) => o.id));
		const no = await press(/Command_Construct.*Humvee|Command_Construct.*Tank/);
		const began = Date.now();
		let shots = 0, came = null, shot = 0;
		while (!came && Date.now() - began < 40000) {
			const now = await g.objects();
			came = now.find((o) => !before.has(o.id) && o.kind !== 'structure');
			const entry = JSON.stringify((now.find((o) => o.id === home.id).queue || [])[0] || null);
			if (Date.now() - shot > 900 || came) { shot = Date.now(); g.log(`door ${shots}: ${seconds(began)} s ${came ? 'the vehicle is there' : entry} ${no}`); await g.snapshot(`door-${String(shots++).padStart(2, '0')}`); }
			await wait(60);
		}
	}

	if (parts.includes(5) || parts.includes(6)) {
		// built beside the pile of the start: one that only stands there takes nothing in on our server
		const hands = (await builders()).map((o) => o.id);
		await select(...hands);
		await g.clickMap(...g.place(-200, 150));
		await g.until(async () => far(await get(hands[0]), { x: g.place(-200, 150)[0], y: g.place(-200, 150)[1] }) < 120, 25000);
		const made = await build(hands[0], army.side === 'GLA' ? 'SupplyStash' : 'SupplyCenter', -300, 300);
		if (!made) return;
		await g.until(async () => !(await get(made.id)).underConstruction, 60000, 500);
		const center = await get(made.id);
		const pile = near(await piles(), center.x, center.y);
		g.log(`center ${line(center)}, pile ${pile.id} at ${pile.x},${pile.y} with ${pile.boxes}`);
		/// The boxes of the pile and its money for a time, each change with its second.
		const pileFor = async (ms, more = async () => false) => {
			const began = Date.now(); let last = -1; const steps = [];
			while (Date.now() - began < ms) {
				const now = (await piles()).find((o) => o.id === pile.id);
				if (now && now.boxes !== last) { steps.push([seconds(began), now.boxes]); last = now.boxes; }
				if (await more()) break;
				await wait(200);
			}
			return steps;
		};
		if (parts.includes(5)) {
			// a Chinook of the center, its rally point away from the pile
			const [rx, ry] = g.place(-330, 60);
			g.result('rally point of the center', await rally(center, rx, ry));
			await select(center.id);
			g.log(`bar of the center: ${JSON.stringify((await g.buttons()).map((b) => b[0]))}`);
			// combat=1: that of the Air Force, a gunship, which is not sent to gather
			const air = await train(g.options.combat ? /AirF_Command_ConstructAmericaVehicleChinook/ : /Command_Construct.*Chinook/, center, 60000);
			if (!air) return;
			const way = await watch([air.id], 14000);
			const end = await get(air.id);
			g.log(`the Chinook: ${line(end)}, ${Math.round(far(end, { x: rx, y: ry }))} from the rally point, ${Math.round(far(end, pile))} from the pile`);
			g.result('the Chinook after its door', way.history.some(([o]) => o && far(o, { x: rx, y: ry }) < 60) ? (far(end, { x: rx, y: ry }) < 130 ? 'waits at the rally point' : 'was at the rally point and went on') : 'went to work');
			await select(air.id);
			await g.clickMap(pile.x, pile.y);
			const trail = [];
			const steps = await pileFor(60000, async () => { const o = await get(air.id); trail.push(o ? `${o.x},${o.y}` : 'gone'); return !o; });
			g.log(`the Chinook goes: ${trail.filter((v, i) => i % 5 === 0).join(' ')}, money ${await money()}`);
			await g.snapshot('gathers');
			g.log(`the pile: ${JSON.stringify(steps)}`);
			const up = steps.filter((s, i) => i && s[1] > steps[i - 1][1]).map((s, i) => s);
			g.result('the pile was taken from', steps.some((s, i) => i && s[1] < steps[i - 1][1]));
			g.result('the pile grows', up.length > 0);
			g.log(`grew at ${JSON.stringify(up)}`);
		} else {
			// a worker that gathers is given a building, and goes back to its pile
			const worker = (await builders())[0];
			await select(worker.id);
			await g.clickMap(pile.x, pile.y);
			await watch([worker.id], 45000, ([o]) => o && far(o, pile) < 70);
			g.log(`gathers: ${line(await get(worker.id))}`);
			await wait(3000);
			const site = await build(worker.id, 'Barracks', -200, 60);
			if (!site) return;
			await watch([site.id, worker.id], 70000, ([s]) => s && !s.underConstruction, 500);
			const boxes = async () => (await piles()).find((o) => o.id === pile.id).boxes;
			const had = await boxes(), trail = [], began = Date.now();
			let took = 0;
			while (Date.now() - began < 45000 && !took) {
				const o = await get(worker.id);
				trail.push(`${o.x},${o.y}`);
				if (far(o, pile) < 75) took = seconds(began);	// the worker that comes with the stash takes boxes too
				await wait(1000);
			}
			g.log(`after the building: ${line(await get(worker.id))}, its way ${trail.join(' ')}, the pile ${had} then ${await boxes()}, money ${await money()}`);
			g.result('the worker goes back to its pile', took > 0);
		}
	}

	if (parts.includes(7)) {
		// a pile that is not full, all the while
		const poor = near(await piles(), ...g.place(-288, -726));
		const grown = [], born = Date.now();
		let watching = true;
		const eye = (async () => { while (watching) { const now = (await piles()).find((o) => o.id === poor.id); if (now && (!grown.length || grown[grown.length - 1][1] !== now.boxes)) grown.push([seconds(born), now.boxes]); await wait(500); } })();
		// the crate has lain longer than it did, and a tank takes its money
		const crates = async () => ((await g.lab('observe 0')).units || []).filter((o) => /Crate/.test(o.template)).map((o) => `${o.template} ${o.id} at ${o.x},${o.y} ${o.vis}`);
		g.log(`crates at the start: ${JSON.stringify(await crates())}`);
		const tank = (await all(army.tank))[0];
		const seen = async () => ((await g.lab('observe 0')).units || []);
		const bunker = near((await seen()).filter((o) => /CivilianBunker/.test(o.template) && o.vis === 'visible'), tank.x, tank.y);
		await select(tank.id);
		await g.lab('lab meta TOGGLE_FORCEATTACK'); await wait(150);
		await g.clickMap(bunker.x, bunker.y);
		const hp = async () => { const o = (await seen()).find((v) => v.id === bunker.id); return o && o.hp; };
		await g.until(async () => (await hp()) < bunker.hpMax * 0.8, 40000);
		await select(tank.id);
		await g.lab('lab meta STOP');
		const began = Date.now(), steps = [];
		while (Date.now() - began < 22000) { const h = await hp(); if (h !== undefined && (!steps.length || steps[steps.length - 1][1] !== h)) steps.push([seconds(began), Math.round(h)]); await wait(200); }
		g.log(`the bunker of ${bunker.hpMax}: ${JSON.stringify(steps)}`);
		const first = steps.find((s, i) => i && s[1] > steps[i - 1][1]);
		g.result('the bunker mends after', first ? `${Math.round(first[0] / 2) * 2} s` : 'never');
		const [cx, cy] = g.place(180, 420);
		const before = await money();
		g.log(`crates now: ${JSON.stringify(await crates())}`);
		// only the GLA sees and takes salvage; a worker is no salvager
		await select(army.side === 'GLA' ? (await builders())[0].id : tank.id);
		await g.clickMap(cx, cy);
		await g.lab(`lab look ${cx} ${cy}`); await wait(200);
		await g.snapshot('crate');
		await g.until(async () => (await money()) !== before, 30000);
		g.log(`the crate gave ${await money() - before}`);
		g.result(army.side === 'GLA' ? 'a worker takes the money of an old crate' : 'a tank takes the money of a crate of the GLA', await money() > before);
		await wait(Math.max(0, 95000 - (Date.now() - born)));
		watching = false; await eye;
		g.log(`the pile ${poor.template} ${poor.id}: ${JSON.stringify(grown)}`);
		const gains = grown.slice(1).map((v, i) => v[1] - grown[i][1]);
		g.result('a pile that is not full grows by', [...new Set(gains)]);
		g.result('and again after', grown.length > 2 ? `${Math.round(grown[2][0] - grown[1][0])} s` : 'never');
	}
}
