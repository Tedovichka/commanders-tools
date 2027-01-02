// the scenario of a battle: takes the army, sends it at the enemy, counts the frames of the fight
export default async function (g) {
	const frames = () => g.page.evaluate(() => window.commanders.logFrames());
	await g.wait(1500);
	await frames();
	await g.snapshot('f1-start');
	await g.drag(60, 60, 1540, 740);
	await g.wait(500);
	await g.snapshot('f2-selected');
	const [x, y] = (g.options.goal || '1300,120').split(',').map(Number);
	await g.click(x, y, g.options.order || 'left');
	await g.wait(3000);
	await g.snapshot('f3-moved');
	await g.wait(4000);
	await g.snapshot('f4');
	await frames();
	await g.wait(8000);
	await frames();
	await g.snapshot('f5');
}
