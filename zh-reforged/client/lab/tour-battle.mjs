import { writeFileSync } from 'fs';
import { NEAR } from './armies.mjs';
// Two armies meet: what is heard, shown and said of it, who earns ranks, who is left, and what men in a bunker do.
export default async function (g) {
	const { wait, army } = g;
	const only = g.options.only ? g.options.only.split(',') : null;
	const step = (name, work) => (only && !only.includes(name) ? undefined : g.step(name, work));
	const all = async (template) => (await g.objects()).filter((o) => o.template === template);
	const pick = async (list) => { await g.lab(`lab select ${list.map((o) => o.id).join(' ') || 0}`); await wait(300); };
	const quiet = /Amb|MoveStart|MoveLoop|VoiceMove|VoiceSelect|VoiceAttack/;

	await step('bunker', async () => {
		const [host] = (await g.objects()).filter((o) => /Tank(Emperor|Overlord)$/.test(o.template));
		if (!host) return undefined;
		const men = (await all(army.foot)).sort((a, b) => Math.hypot(a.x - host.x, a.y - host.y) - Math.hypot(b.x - host.x, b.y - host.y)).slice(0, 3);
		await pick([host]);
		const upgrade = (await g.buttons()).map((b) => b[0]).find((b) => /Bunker/.test(b));
		if (upgrade) {
			await g.command(upgrade);
			await g.until(async () => { await wait(500); await pick([host]); return !(await g.buttons()).some((b) => b[0] === upgrade && b[3]) && (await g.buttons()).some((b) => /Exit|Evac/.test(b[0])); }, 45000, 1000);
		}
		await pick(men);
		await g.clickMap(host.x, host.y);
		const outside = async () => (await all(army.foot)).filter((o) => men.some((m) => m.id === o.id) && !o.inside).length;
		await wait(6000);
		await pick([host]);
		await wait(400);
		const bar = (await g.buttons()).map((b) => b[0]);
		await g.snapshot('bunker-full');
		const places = async () => { const now = await g.objects(); return men.map((m) => now.find((o) => o.id === m.id)).filter(Boolean).map((o) => [o.x, o.y]); };
		const pressed = await g.command(bar.find((b) => /Evac/.test(b)) || 'Command_Evacuate');
		await wait(5000);
		await g.snapshot('bunker-empty');
		await pick([host]);
		const left = (await places()).filter(([x, y]) => Math.hypot(x - host.x, y - host.y) > 12).length;
		return { upgrade: Boolean(upgrade), evacuate: bar.some((b) => /Evac/.test(b)), pressed, out: left, visible: await outside() };
	});

	await step('battle', async () => {
		const kinds = [army.tank, army.foot, army.gun];
		const mine = (await g.objects()).filter((o) => kinds.includes(o.template) && o.x !== undefined);
		await pick(mine);
		await g.collect();
		g.counts.sounds = {}; g.counts.particles = {};
		const [x, y] = g.place(NEAR - 160, 0, g.enemyOrigin);
		if (g.options.follow) await g.lab(`lab follow ${g.options.follow}`);
		await g.lab('lab meta TOGGLE_ATTACKMOVE');
		await wait(150);
		await g.clickMap(x, y);
		const said = new Set(), had = new Set(await g.texts());
		const seconds = Number(g.options.each || 28);
		for (let i = 0; i < seconds * 4; i++) {
			await wait(250);
			for (const t of await g.texts()) if (!had.has(t) && g.said(t)) said.add(g.said(t));
			if (i === 20 || i === 36 || i === 60 || i === 90) await g.snapshot(`battle-${i}`);
		}
		if (g.options.follow) writeFileSync(`${g.out}/followed.json`, JSON.stringify((await g.lab('lab followed')).places));
		await g.collect();
		g.result('heard', Object.keys(g.counts.sounds).filter((k) => !quiet.test(k)).sort());
		g.result('shown', Object.keys(g.counts.particles).sort());
		g.result('said', [...said].sort());
		return { mine: (await g.objects()).filter((o) => kinds.includes(o.template)).length > 0, his: (await g.objects(1)).filter((o) => /Tank|Infantry/.test(o.template)).length };
	});
}
