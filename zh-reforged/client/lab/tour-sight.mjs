// What the client's own shroud shows against the server's, cell by cell. It needs a client with "lab shroud" (every cell of
// the map and the objects that the client has) and a server with shroudTrace; sight-compare.py puts the two side by side.
import { writeFileSync } from 'node:fs';
export default async function (g) {
	const { wait, army } = g;
	const out = process.argv[4];
	const parts = (g.options.part || 'still.move.still').split('.');
	let n = 0;
	const take = async (what) => {
		const shroud = await g.lab('lab shroud');
		writeFileSync(`${out}/shroud-${String(n++).padStart(3, '0')}-${what}.json`, JSON.stringify(shroud));
		return shroud;
	};
	const count = (s) => ['0', '1', '2'].map((c) => s.cells.split(c).length - 1);
	for (const part of parts) {
		if (part === 'still') {
			await wait(5000);
			for (let i = 0; i < 3; i++) { g.result(`cells in sight, fogged, black, at rest ${n}`, count(await take('still'))); await wait(1100); }
			await g.snapshot(`still${n}`);
		}
		if (part === 'move') {
			const mine = (await g.objects()).filter((o) => o.kind === 'unit' || o.kind === 'builder');
			for (let i = 0; i < 4; i++) {
				await g.lab(`lab select ${mine.filter((o, k) => k % 4 === i).map((o) => o.id).join(' ')}`);
				await wait(150);
				const [x, y] = g.place(300 + i * 250, (i % 2 ? 1 : -1) * 260);
				await g.clickMap(x, y, { button: g.options.move_button || 'left' });
				await wait(150);
			}
			for (let i = 0; i < 12; i++) { await take('move'); await wait(900); }
			await wait(Number(g.options.arrive || 25) * 1000);
		}
	}
}
