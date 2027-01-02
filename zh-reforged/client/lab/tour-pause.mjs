// The menu of a match against the computer holds the match, as in their engine alone: a column on its way stands still while
// the menu, its options or its question are open, and goes on after each way back. In a match of our server SAVE GAME is in
// the place of SAVE/LOAD and SAVE AND EXIT in that of RESTART GAME: with save=1 the tour saves, goes on and ends the match
// as saved.
export default async function (g) {
	const { wait } = g;
	const has = async (re) => (await g.windows()).map((w) => w.n).find((n) => re.test(n || ''));
	const press = async (re) => {
		const w = (await g.windows()).find((v) => re.test(v.n || ''));
		if (!w) return `no ${re}`;
		if (!w.e) return `${w.n} is off`;
		await g.click(w.r[0] + w.r[2] / 2, w.r[1] + w.r[3] / 2);
		g.log(`pressed ${w.n} at ${w.r[0] + w.r[2] / 2},${w.r[1] + w.r[3] / 2}`);
		await wait(700);
		return '';
	};
	const units = async () => (await g.objects(0)).filter((o) => o.id !== g.center.id && o.x !== undefined);
	const column = (await units()).filter((o) => /Tank|Humvee|Technical|Crusader|Scorpion|Battle[Mm]aster/i.test(o.template));
	await g.lab(`lab select ${column.map((o) => o.id).join(' ') || 0}`);
	await wait(250);
	await g.clickMap(...g.place(900, 0));
	await g.lab(`lab look ${Math.round(column[0].x)} ${Math.round(column[0].y)}`);
	await wait(1500);
	/// How far the first of the column goes in a while, by what is drawn, and the clock of the match.
	const goes = async (ms) => {
		const at = async () => { const o = (await units()).find((v) => v.id === column[0].id); return [o.x, o.y, (await g.lab('status')).frame]; };
		const a = await at(); await wait(ms); const b = await at();
		return Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]));
	};
	const texts = async () => (await g.texts()).map((t) => g.said(t)).filter(Boolean);
	g.result('before', (await goes(2000)) > 20);

	await g.key('Escape');
	await wait(900);
	const menu = [...new Set((await g.windows()).map((w) => w.n).filter((n) => /^Quit/.test(n || '')).map((n) => n.split(':')[1]).filter((n) => /Button/.test(n)))].sort();
	g.result('menu', { menu, title: (await texts()).filter((t) => /^(PAUSED|MENU)$/.test(t)) });
	g.result('stands', await goes(3000));
	await g.snapshot('paused');
	await wait(1500);
	await g.snapshot('paused later');

	g.result('options', [await press(/Quit.*ButtonOptions/), await goes(1000), await press(/OptionsMenu.*Button(Back|Cancel)/), await goes(1000)]);
	g.result('question', [await press(/Quit.*ButtonExit/), await goes(1000), await press(/ButtonNo$/), await goes(1000)]);
	g.result('return', [await press(/Quit.*ButtonReturn/), (await goes(1500)) > 15, !!(await has(/^Quit/))]);

	await g.key('Escape');
	await wait(900);
	g.result('again', await goes(1000));
	await g.key('Escape');
	await wait(700);
	g.result('Escape goes on', [(await goes(1500)) > 15, !!(await has(/^Quit/))]);
	// opened and closed at once
	for (let i = 0; i < 5; i++) { await g.key('Escape'); await wait(90); }
	await wait(900);
	g.result('five times fast', [!!(await has(/^Quit/)), await goes(1000)]);
	await g.key('Escape');
	await wait(700);
	g.result('and on', (await goes(1500)) > 15);
	if (g.options.reference) return;

	await g.key('Escape');
	await wait(900);
	if (g.options.save) {
		const keys = async () => (await g.windows()).filter((w) => /^Quit.*Button(SaveLoad|Restart)$/.test(w.n || '')).map((w) => w.t || '');
		g.result('save', [await press(/Quit.*ButtonSaveLoad/), await g.until(async () => (await texts()).includes('GAME SAVED'), 12000, 200)]);
		g.log(`the keys: ${await keys()}`);
		await g.snapshot('saved');
		await g.key('Escape');
		await wait(700);
		g.result('goes on after a save', (await goes(1500)) > 15);
		await g.key('Escape');
		await wait(900);
		g.result('save and exit', await press(/Quit.*ButtonRestart/));
		await wait(5000);
		g.result('the match is over', !(await has(/^Quit|^ControlBar/)));
	} else {
		await press(/Quit.*ButtonExit/);
		g.result('leave', await press(/ButtonYes/));
		await wait(5000);
		g.result('score', !!(await has(/^ScoreScreen/)));
	}
	await g.snapshot('after');
}
