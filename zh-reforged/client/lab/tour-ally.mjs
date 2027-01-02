// What a player can do for an ally, a computer player here (ALLY=<army>, a map with three starts): money through the window of
// the players, the three signals on the map, the request for money. Only in a match of our server.
export default async function (g) {
	const { wait } = g;
	const money = async (slot = 0) => (await g.lab('status')).players.find((p) => p.slot === slot).money;
	const buttons = async (re) => (await g.windows()).filter((w) => re.test(w.n || ''));
	const press = async (w) => { await g.click(w.r[0] + w.r[2] / 2, w.r[1] + w.r[3] / 2); await wait(250); };
	const texts = async () => (await g.texts()).map((t) => g.said(t)).filter((t) => /[a-z]{3}/i.test(t));
	await g.lab('lab meta DIPLOMACY');
	await wait(1200);
	await g.snapshot('players');
	const rows = await buttons(/Diplomacy.*Money/);
	g.result('money buttons', rows.map((w) => [w.n.split(':')[1], !!w.e]));
	const plus = rows.find((w) => /Plus/.test(w.n)), send = rows.find((w) => /Send/.test(w.n));
	if (plus && send) {
		const before = await money();
		for (let i = 0; i < 3; i++) await press(plus);
		g.result('set aside', (await texts()).filter((t) => /\$|\d/.test(t)).slice(0, 12));
		await press(send);
		await wait(1500);
		g.result('sent', before - await money());
		await g.snapshot('sent');
	}
	await g.lab('lab meta DIPLOMACY');
	await wait(900);
	for (const kind of ['SIGNAL_ATTACK', 'SIGNAL_DEFEND', 'SIGNAL_ATTENTION']) {
		await g.collect();
		const old = JSON.stringify(g.counts.particles);
		await g.page.mouse.move(900, 300);
		await wait(200);
		const answer = await g.lab(`lab meta ${kind}`);
		await wait(1200);
		await g.collect();
		await g.snapshot(kind);
		const was = JSON.parse(old);
		g.result(kind, { answer: answer.error || 'ok', particles: Object.entries(g.counts.particles).filter(([n, v]) => v > (was[n] || 0) && /Signal|Beacon|Smoke/i.test(n)).map(([n]) => n), texts: (await texts()).slice(-4) });
	}
	const asked = await g.lab('lab meta REQUEST_MONEY');
	const held = await money();
	await wait(4000);
	g.result('request money', { answer: asked.error || 'ok', texts: (await texts()).slice(-6), more: (await money()) - held });
	await g.snapshot('asked');
}
