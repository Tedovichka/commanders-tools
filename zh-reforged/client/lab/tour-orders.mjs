import { NEAR } from './armies.mjs';
// Every order and command of the keys on an army that stands ready: what is selected, what moves, what fires, what is
// said on the screen and what is heard after each.
export default async function (g) {
	const { wait, army } = g;
	const side = army.prefix;
	const short = (t) => t.replace(side, '');
	const only = g.options.only ? g.options.only.split(',') : null;
	let everything = [], chosen = [];
	const mine = async () => (everything = await g.objects());
	const ids = (list) => list.map((o) => o.id).join(' ');
	const of = (...templates) => everything.filter((o) => templates.includes(o.template));
	await mine();
	const troops = () => of(army.tank, army.foot, army.carrier, army.gun);
	const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const noise = /Amb|IRPing|UnitLost|MoveStart|MoveLoop|Move$|Turret|Weapon|Explosion|Impact|Die|Fire|Loop|Damaged|Collapse|Crumble/;

	/// What an order did: the difference of everything between before and some time after.
	async function order(name, select, act, { ms = 1800, still = false } = {}) {
		if (only && !only.includes(name)) return;
		if (still) { await stop(); await wait(600); }	// nothing goes on with the order before
		await mine();
		chosen = select();
		await g.lab(chosen.length ? `lab select ${ids(chosen)}` : 'lab select 0');
		await wait(250);
		await g.collect();
		const heard = { ...g.counts.sounds };
		const before = new Map((await mine()).map((o) => [o.id, o])), picked = new Set(chosen.map((o) => o.id));
		const textsBefore = new Set(await g.texts());
		const back = await act();
		const said = new Set();
		for (const end = Date.now() + ms; Date.now() < end;) {
			for (const t of await g.texts()) if (!textsBefore.has(t) && g.said(t)) said.add(g.said(t));
			await wait(200);
		}
		await mine();
		await g.collect();
		const now = new Map(everything.map((o) => [o.id, o]));
		const count = (list) => { const c = {}; for (const o of list) c[short(o.template)] = (c[short(o.template)] || 0) + 1; return Object.keys(c).sort().map((k) => `${k} ${c[k]}`).join(', '); };
		const kindsOf = (list) => [...new Set(list.map((o) => short(o.template)))].sort().join(', ');	// how many is chance
		const sounds = Object.keys(g.counts.sounds).filter((s) => g.counts.sounds[s] !== (heard[s] || 0) && !noise.test(s)).map((s) => s.replace(/\d+$/, '')).sort();
		const value = {
			selected: count((await g.selection()).map(([, template]) => ({ template }))),
			moved: kindsOf(everything.filter((o) => before.has(o.id) && picked.has(o.id) && (o.moving || far(o, before.get(o.id)) > 12))),
			aims: kindsOf(everything.filter((o) => o.victim)),
			gone: count([...before.values()].filter((o) => !now.has(o.id))),
			came: count(everything.filter((o) => !before.has(o.id))),
			said: [...said].sort(), sounds: [...new Set(sounds)],
		};
		if (back !== undefined) value.back = back;
		for (const k of Object.keys(value)) if (value[k] === '' || (Array.isArray(value[k]) && !value[k].length)) delete value[k];
		g.result(name, value);
		if (g.options.pictures) await g.snapshot(name.replace(/\W+/g, '-'));
	}
	const meta = (name) => g.lab(`lab meta ${name}`);
	const map = async (x, y, how) => { const [wx, wy] = await g.free(x, y); await g.clickMap(wx, wy, how); };	// a unit there would be what the click means
	/// A click on the ground beside those who got the order, wherever the orders before have left them.
	const beside = async (dx, dy, how) => {
		const middle = (k) => chosen.reduce((sum, o) => sum + o[k], 0) / chosen.length, a = g.place(0, 0), b = g.place(dx, dy);
		const { sx, sy, fx, fy } = g.origin, x = middle('x') + b[0] - a[0] - sx, y = middle('y') + b[1] - a[1] - sy;
		await map(x * fx + y * fy, y * fx - x * fy, how);
	};
	const press = async (name) => { const r = await g.command(name); return r || undefined; };
	const at = (o) => g.clickMap(o.x, o.y);
	const tanks = () => of(army.tank), foot = () => of(army.foot), builder = () => of(army.builder).slice(0, 1);
	const building = () => everything.find((o) => o.template === army.prefix + army.side + (army.side === 'GLA' ? 'Barracks' : 'PowerPlant'));
	const stop = async () => { await g.lab(`lab select ${ids(troops())}`); await meta('STOP'); await wait(300); };

	// two halves, for runs at the same time
	const part = Number(g.options.part || 0);
	if (part !== 2) {
	const keys = (await g.lab('lab keys')).keys || [];
	g.result('keys', keys.map((k) => k.join(' ')).sort());

	// selecting
	for (const name of ['SELECT_ALL', 'SELECT_ALL_MILITARY', 'SELECT_ALL_VEHICLES', 'SELECT_ALL_AIRCRAFT', 'SELECT_ALL_IDLE_UNITS', 'SELECT_ALL_IDLE_VEHICLES', 'SELECT_ALL_BARRACKS',
		'SELECT_NEXT_IDLE_WORKER', 'SELECT_NEXT_IDLE_VEHICLE', 'SELECT_NEXT_IDLE_INFANTRY', 'SELECT_NEXT_UNIT', 'SELECT_PREV_UNIT', 'SELECT_MATCHING_UNITS', 'SELECT_HERO', 'VIEW_COMMAND_CENTER', 'VIEW_LAST_RADAR_EVENT'])
		await order(name, () => (name === 'SELECT_MATCHING_UNITS' ? tanks().slice(0, 1) : []), async () => {
			if (name === 'SELECT_MATCHING_UNITS') { await g.lab(`lab look ${chosen[0].x} ${chosen[0].y}`); await wait(300); }	// those in the picture
			await meta(name);
		}, { ms: 500 });
	await order('group make', tanks, () => meta('CREATE_TEAM1').then(() => undefined), { ms: 400 });
	await order('group add', foot, () => meta('ADD_TEAM1').then(() => undefined), { ms: 400 });
	await order('group select', () => [], () => meta('SELECT_TEAM1').then(() => undefined), { ms: 400 });

	// orders on the ground
	await order('move', tanks, () => beside(180, -60), { still: true });
	await order('stop', tanks, () => meta('STOP').then(() => undefined), { ms: 900 });
	await order('attack move', tanks, async () => { await meta('TOGGLE_ATTACKMOVE'); await wait(150); await beside(-150, 60); }, { still: true });
	await order('scatter', tanks, () => meta('SCATTER').then(() => undefined), { still: true });
	await order('formation', troops, () => meta('CREATE_FORMATION').then(() => undefined), { ms: 700, still: true });
	await order('formation move', troops, () => beside(140, 60));
	await order('formation off', troops, () => meta('CREATE_FORMATION').then(() => undefined), { ms: 700, still: true });
	await order('hold', tanks, () => meta('HOLD_POSITION').then(() => undefined), { still: true });
	await order('guard', tanks, async () => { await meta('TOGGLE_GUARD'); await wait(150); await beside(-120, 100); }, { still: true });
	await order('force attack', tanks, async () => { await meta('TOGGLE_FORCEATTACK'); await wait(150); await beside(160, 60); }, { ms: 2500, still: true });
	await stop();
	await order('waypoints', foot, async () => { for (const p of [[260, -200], [330, -120], [260, -40]]) { const [x, y] = g.place(...p); await g.clickMap(x, y, { keys: ['Shift'] }); await wait(150); } });
	await order('follow', foot, async () => { await meta('FOLLOW'); await wait(150); const t = tanks()[0]; if (t) await at(t); });
	await stop();

	}
	if (part !== 1) {
	// each command of the bar for each kind
	for (const kind of ['tank', 'foot', 'carrier', 'gun', 'builder']) {
		const one = () => of(army[kind]).slice(0, 1);
		await g.lab(`lab select ${ids(one())}`);
		await wait(300);
		g.result(`bar of ${kind}`, (await g.buttons()).map((b) => b[0] + (b[3] ? '' : ' (off)')).sort());
	}
	await order('enter', () => foot().slice(0, 2), async () => { const c = of(army.carrier)[0]; if (c) await at(c); }, { ms: 4000 });
	await order('bar with men inside', () => of(army.carrier), async () => (await g.buttons()).map((b) => b[0] + (b[3] ? '' : ' (off)')).sort(), { ms: 300 });
	await order('evacuate', () => of(army.carrier), () => press('Command_Evacuate').then(async (r) => (r ? (await meta('EVACUATE'), r) : undefined)), { ms: 2500 });
	await order('auto garrison', () => [...foot(), ...of(army.carrier)], () => meta('AUTO_GARRISON').then(() => undefined), { ms: 4000 });
	await order('deploy', () => of(army.gun), () => meta('DEPLOY').then(() => undefined));

	// the work of a base
	await order('auto repair', builder, () => meta('AUTO_REPAIR').then(() => undefined), { ms: 2500 });
	await order('repair mode', () => [], async () => { await meta('REPAIR_MODE'); await wait(200); await at(building()); }, { ms: 2500 });
	await order('rally point', () => everything.filter((o) => o.template === army.center), async () => { const r = await press('Command_SetRallyPoint'); await wait(150); await map(200, 200); return r; });

	// between players
	for (const name of ['SIGNAL_ATTACK', 'SIGNAL_DEFEND', 'SIGNAL_ATTENTION', 'PLACE_BEACON'])
		await order(name, () => [], async () => { const [x, y] = await g.free(300, 100); await meta(name); await wait(200); await g.clickMap(x, y); }, { ms: 1200 });
	for (const name of ['REQUEST_MONEY', 'ALL_CHEER', 'TOGGLE_RADAR_COLORS', 'DEPLOY'])
		await order(name, troops, () => meta(name).then(() => undefined), { ms: 900 });
	await order('attack', tanks, async () => { const [x, y] = g.place(NEAR, 0, g.enemyOrigin); await g.clickMap(x, y); }, { ms: 5000 });
	await order('sell mode', () => [], async () => { await meta('SELL_MODE'); await wait(200); await at(building()); }, { ms: 2500 });
	}
	await g.snapshot('end');
}
