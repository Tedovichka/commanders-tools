// The window changes its size in a match: the picture follows, stands still for no longer than a moment and looks the
// same afterwards.
export default async function (g) {
	const at = g.place(300, 0);
	await g.lab(`lab look ${at[0]} ${at[1]}`);
	await g.wait(1500);
	await g.snapshot('resize-0');
	const lines = () => g.page.evaluate(() => Array.from(document.getElementById('log')?.children ?? []).map((l) => l.textContent));
	for (const [i, [width, height]] of [[1024, 612], [1920, 1080], [1600, 900]].entries()) {
		await g.page.setViewportSize({ width, height });
		await g.page.evaluate(([w, h]) => window.commanders.setResolution(w, h), [width, height]);
		await g.wait(6500);
		const said = await lines();
		g.result(`size ${width}x${height}`, said.filter((l) => /^The resolution is/.test(l)).at(-1)?.match(/\d+x\d+/)?.[0]);
		const longest = Number(said.filter((l) => /^The longest picture after the resolution/.test(l)).at(-1)?.match(/(\d+) ms/)?.[1]);
		g.log(`the longest picture ${longest} ms`);
		if (!(longest < 1000))
			g.fault?.(`the picture stood for ${longest} ms after ${width}x${height}`);
		await g.snapshot(`resize-${i + 1}`);
	}
}
