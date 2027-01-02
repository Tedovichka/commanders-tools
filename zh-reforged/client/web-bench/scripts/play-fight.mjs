// counts the frames of a big fight that runs by itself
export default async function (g) {
	const frames = () => g.page.evaluate(() => window.commanders.logFrames());
	await g.wait(1000); await frames();
	await g.wait(1500); await g.snapshot('g1');
	for (let i = 0; i < 4; i++) { await g.wait(3500); await frames(); await g.snapshot('g' + (i + 2)); }
}
