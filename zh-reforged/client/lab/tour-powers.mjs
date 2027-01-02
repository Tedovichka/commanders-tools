import { writeFileSync } from 'node:fs';
import { NEAR } from './armies.mjs';
// The general's window and every power that the army has: buys all that can be bought with the mouse, then uses each
// power on the enemy and keeps what is seen, heard and said of it. part=1|2 halves the powers for runs at the same time.
export default async function (g) {
	const { wait } = g;
	const noise = /Amb|MoveStart|MoveLoop|Move$|Turret|Damaged|Collapse|Crumble|VoiceSelect/;
	if (g.options.reference) await g.lab('lab rank 5 20');
	await wait(300);

	// the window of the promotions
	const inWindow = async () => (await g.windows()).filter((w) => /GeneralsExpPoints.wnd/.test(w.n || ''));
	await g.until(async () => {
		if ((await inWindow()).some((w) => /ButtonRank|ButtonTalent/.test(w.n) && w.e)) return true;
		await g.lab('press ControlBar.wnd:ButtonGeneral');
		return false;
	}, 12000, 1500);
	await g.snapshot('promotions');
	const bought = [];
	for (let pass = 0; pass < 24; pass++) {
		const next = (await inWindow()).find((w) => /ButtonRank|ButtonTalent/.test(w.n) && w.e && !bought.includes(w.n));
		if (!next) break;
		await g.click(next.r[0] + next.r[2] / 2, next.r[1] + next.r[3] / 2);
		bought.push(next.n);
		await wait(350);
	}
	g.result('bought', bought.map((n) => n.replace('GeneralsExpPoints.wnd:', '')).sort());
	await g.snapshot('promotions-bought');
	await g.lab('press GeneralsExpPoints.wnd:ButtonExit');
	await wait(900);
	if (g.options.reference) await g.lab('lab charge');
	await wait(1500);

	const powers = ((await g.lab('lab powers')).powers || []).sort((a, b) => (a[1] < b[1] ? -1 : 1));
	g.result('powers', powers.map((p) => `${p[1]} by ${p[2].replace(g.army.prefix, '')} ${p[4]}`));
	await g.snapshot('tray');
	const silo = (await g.objects()).find((o) => /MissileLauncher|ParticleCannon|ScudStorm/.test(o.template));
	if (silo && g.options.pictures) {
		await g.lab(`lab look ${silo.x} ${silo.y}`);
		await wait(1200);
		await g.snapshot('superweapon');
	}
	const part = Number(g.options.part || 0), only = g.options.only ? g.options.only.split(',') : null;
	const mine = powers.filter((p, i) => (!part || i % 2 === part - 1) && (!only || only.includes(p[1])));
	const seconds = Number(g.options.each || 9);
	let kind = 0;
	for (const [button, power, , , asks] of mine) {
		if (g.options.reference) await g.lab('lab charge');
		await g.collect();
		const sounds = { ...g.counts.sounds }, particles = { ...g.counts.particles }, decals = { ...g.counts.decals };
		const had = new Set(await g.texts()), said = new Set();
		const before = (await g.objects()).length, his = (await g.objects(1)).length;
		const [x, y] = g.place(NEAR - 60, (kind++ % 3) * 30, g.enemyOrigin);
		await g.lab(`lab look ${x} ${y}`);
		if (g.options.follow) await g.lab(`lab follow ${g.options.follow}`);
		await wait(300);
		const aimed = await g.lab(`aim ${button}`);
		await wait(150);
		if (aimed.ok !== false && asks === 'object') {
			const target = (await g.objects(1))[0];
			if (target) await g.clickMap(target.x, target.y);
		}
		else if (aimed.ok !== false && asks === 'place') await g.clickMap(x, y);
		const trees = async () => { const t = await g.lab('lab trees'); return [t.fell, t.burnt]; };
		const stood = await trees();
		// what is drawn there, with an object or without, and what of it fades and grows
		const shapes = new Set(), fades = new Set(), grows = new Set();
		const pictures = g.options.pictures === '1' ? 3 : Number(g.options.pictures || 0), began = Date.now(), end = began + seconds * 1000;
		for (let shot = 0; Date.now() < end;) {
			for (const d of (await g.lab(`lab drawn ${x} ${y} 260`)).drawn || []) {
				if (/^(Amb|Tree|Shrub|Generic(Tree|Shrub))/.test(d[0]) || !d[0]) continue;
				shapes.add(d[0]);
				if (d[6] < 95) fades.add(d[0]);
				if (d[5] > 105 || d[5] < 95) grows.add(d[0]);
			}
			for (const t of await g.texts()) if (!had.has(t) && g.said(t)) said.add(g.said(t));
			if (shot < pictures && Date.now() - began > seconds * 1000 * (shot + 0.9) / pictures) await g.snapshot(`${power}-${++shot}`);
			await wait(200);
		}
		const [fell, burnt] = await trees();
		await g.collect();
		const fresh = (now, then) => Object.keys(now).filter((k) => now[k] !== (then[k] || 0) && !noise.test(k)).sort();
		for (const name of shapes) g.counts.drawn[name] = 1;
		g.log(`trees: ${fell} fell, ${burnt} burnt`);
		g.result(power, { said: [...said].sort(), sounds: fresh(g.counts.sounds, sounds), particles: fresh(g.counts.particles, particles), decals: fresh(g.counts.decals, decals), drawn: [...shapes].sort(), fades: [...fades].sort(), grows: [...grows].sort(), 'trees fell': fell > stood[0], 'trees burnt': burnt > stood[1], mine: Math.sign((await g.objects()).length - before), his: Math.sign((await g.objects(1)).length - his) });
		await g.lab('lab select 0');
		if (g.options.follow) writeFileSync(`${g.out}/followed-${power}.json`, JSON.stringify((await g.lab('lab followed')).places));
	}
	await g.snapshot('end');
}
