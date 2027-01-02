// Whether the two games run at the same speed: a tank's way and the frames of the logic against the clock.
export default async function (g) {
	const tank = (await g.objects()).find((o) => o.template === g.army.tank);
	g.log(`the speed of the game ${JSON.stringify(await g.lab('lab speed'))}`);
	await g.lab(`lab select ${tank.id}`);
	const [x, y] = g.place(800, 0);
	await g.lab(`lab look ${x} ${y}`);
	await g.clickMap(x, y);
	await g.wait(2500);	// until it drives at its full speed
	const at = async () => { const t = Date.now(); const [o, frame] = [(await g.objects()).find((v) => v.id === tank.id), (await g.status()).frame]; return { t, x: o.x, y: o.y, frame }; };
	const a = await at(); await g.wait(4000); const b = await at();
	const s = (b.t - a.t) / 1000;
	g.log(`speed ${(Math.hypot(b.x - a.x, b.y - a.y) / s).toFixed(1)} a second, ${((b.frame - a.frame) / s).toFixed(1)} frames a second`);
	g.result('speed', Math.round(Math.hypot(b.x - a.x, b.y - a.y) / s / 3));
}
