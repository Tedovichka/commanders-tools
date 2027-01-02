// What the game tells the player of his own: a building that is being captured, captured or sabotaged, stolen
// money. For an army of China against the GLA, whom only our server can order.
export default async function (g) {
	// Everything that was said so far, when it was said; a step that waits for its turn must not miss what came before it.
	const first = new Map(), before = { ...g.counts.sounds };
	const listen = async () => {
		const add = (what) => { if (!first.has(what)) first.set(what, Date.now()); };
		for (const t of await g.texts()) add(g.said(t));
		await g.collect();
		for (const s of Object.keys(g.counts.sounds)) if (g.counts.sounds[s] !== before[s]) add(s);
	};
	const heard = async (name, ms, ...what) => g.step(name, async () => {
		const missing = () => what.filter((w) => ![...first.keys()].some((a) => w.test(a)));
		await g.until(async () => { await listen(); return !missing().length; }, ms, 100);
		for (const w of missing()) g.fault(`${name}: ${w} was not told`);
		return [...first.keys()].filter((a) => what.some((w) => w.test(a)));
	});
	await heard('a building is being captured', 40000, /BuildingBeingCaptured/, /infiltrat/i);
	await heard('it was captured', 40000, /VoiceBuildingStolen/);
	await heard('a building is sabotaged', 40000, /VoiceBaseAttack/);
	await heard('money is stolen', 40000, /CashStolen/);
}
