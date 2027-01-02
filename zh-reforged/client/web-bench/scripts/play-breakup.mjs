// the scenario of breakup.txt: the tanks shoot three buildings of the enemy, a picture of each second
export default async function (g) {
	await g.wait(1200); await g.snapshot('b0');
	await g.drag(150, 330, 1450, 640);
	let n = 0;
	const watch = async (count) => { for (let i = 0; i < count; i++) { await g.wait(600); await g.snapshot('c' + String(n++).padStart(2, '0')); } };
	for (const x of [800, 430, 1180]) { await g.click(x, 230); await watch(6); }
}
