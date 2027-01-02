// What the client is told of the buildings that the enemy begins, on a server without fog (FW=2 in its game options): when
// each comes, how much of it is built and how far its builder is then. With the rule BuildersKeepJobs a plan is hidden
// until the work begins.
export default async function (g) {
	const { wait } = g;
	const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
	const known = new Map(), began = Date.now();
	while (Date.now() - began < (Number(g.options.part) || 90) * 1000) {
		const theirs = (await g.lab('objects 1')).objects || [];
		const hands = theirs.filter((o) => o.kind === 'builder' || /Worker|Dozer/.test(o.template));
		for (const o of theirs) {
			if (known.has(o.id) || o.kind !== 'structure') continue;
			const distance = Math.round(Math.min(9999, ...hands.map((h) => far(h, o))));
			known.set(o.id, { template: o.template, distance, built: o.built });
			g.log(`${o.template} ${o.id} at ${o.x},${o.y} comes: ${o.underConstruction ? o.built + ' %' : 'whole'}, health ${o.health}, the nearest builder ${distance} away`);
		}
		await wait(100);
	}
	g.result('buildings of the enemy that came', known.size);
	g.result('of them with the builder still on his way', [...known.values()].filter((v) => v.built === 0 && v.distance > 90).map((v) => `${v.template} ${v.distance}`));
}
