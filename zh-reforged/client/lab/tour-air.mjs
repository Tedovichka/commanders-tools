// The shroud of the client against the server's, as tour-sight.mjs, for helicopters (army 7).
import { writeFileSync } from 'node:fs';
export default async function (g) {
	const { wait, army } = g;
	let n = 0;
	const take = async (what) => {
		const shroud = await g.lab('lab shroud');
		writeFileSync(`${process.argv[4]}/shroud-${String(n++).padStart(3, '0')}-${what}.json`, JSON.stringify(shroud));
		return ['0', '1', '2'].map((c) => shroud.cells.split(c).length - 1);
	};
	await wait(3000);
	g.result('at rest', await take('rest'));
	const flyers = (await g.objects()).filter((o) => /Chinook/.test(o.template));
	await g.lab(`lab select ${flyers.map((o) => o.id).join(' ')}`);
	await wait(200);
	await g.clickMap(...g.place(640, 0), { button: 'left' });
	for (let i = 0; i < 6; i++) { await wait(1000); await take('fly'); }
	await wait(9000);
	g.result('hovering', await take('hover'));
	await g.snapshot('hover');
}
