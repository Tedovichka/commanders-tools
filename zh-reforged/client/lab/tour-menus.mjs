// The windows of a match, each opened with a click: which windows and texts it brings, that it closes again, and the
// score screen at the end. The same way in a match of our server and in their engine alone.
export default async function (g) {
	const { wait } = g;
	const names = async () => new Set((await g.windows()).map((w) => w.n).filter(Boolean));
	const words = async () => new Set((await g.texts()).map((t) => g.said(t).replace(/\d+:\d\d/g, '#:##').replace(/\$[\d,]+/g, '$#')).filter((t) => /[a-z]{3}/i.test(t)));
	const press = async (name) => {
		const w = (await g.windows()).find((v) => v.n === name);
		if (!w) return `no ${name}`;
		if (!w.e) return `${name} is off`;
		await g.click(w.r[0] + w.r[2] / 2, w.r[1] + w.r[3] / 2);
		await wait(1100);
		return '';
	};
	const opens = async (name, picture) => {
		const [w0, t0] = [await names(), await words()];
		const refused = await press(name);
		if (refused) return { refused };
		const [w1, t1] = [await names(), await words()];
		if (picture) await g.snapshot(picture);
		const layouts = [...new Set([...w1].filter((n) => !w0.has(n)).map((n) => n.split(':')[0]))].sort();
		return { layouts, buttons: [...w1].filter((n) => !w0.has(n) && /Button/.test(n)).map((n) => n.split(':')[1]).sort(), texts: [...t1].filter((t) => !t0.has(t)).sort().slice(0, 60) };
	};
	if (g.options.reference) await g.lab('lab rank 5 20');	// the scenario of the match gives it
	const base = await names();
	g.result('bar', [...base].filter((n) => /Button/.test(n)).map((n) => n.split(':')[1]).sort());

	g.result('menu of the match', await opens('ControlBar.wnd:ButtonOptions', 'menu'));
	const menu = [...(await names())].filter((n) => /QuitMenu|QuitNoSave/.test(n));
	const options = menu.find((n) => /ButtonOptions/.test(n));
	if (options) {
		g.result('options', await opens(options, 'options'));
		for (const tab of [...(await names())].filter((n) => /OptionsMenu.*(Tab|Page)/.test(n) && /Button/.test(n))) g.result(tab.split(':')[1], await opens(tab, tab.split(':')[1]));
		const back = [...(await names())].find((n) => /OptionsMenu.*Button(Back|Cancel)/.test(n));
		g.result('options closed', back ? await press(back) : 'no way back');
	}
	const go = [...(await names())].find((n) => /Quit.*ButtonReturn/.test(n));
	if (go) g.result('back in the match', await press(go));
	const after = await names();
	g.result('left open', [...after].filter((n) => !base.has(n)).sort());
	for (const button of ['ControlBar.wnd:PopupCommunicator', 'ControlBar.wnd:ButtonGeneral']) {
		g.result(button.split(':')[1], await opens(button, button.split(':')[1]));
		await press(button);
		g.result(`${button.split(':')[1]} closed`, [...(await names())].filter((n) => !base.has(n)).sort());
	}
	await g.lab('press ControlBar.wnd:ButtonOptions');
	await wait(900);
	const leave = [...(await names())].filter((n) => /Quit/.test(n));
	g.result('ways out', leave.filter((n) => /Button/.test(n)).map((n) => n.split(':')[1]).sort());
	const surrender = leave.find((n) => /ButtonSurrender|ButtonExit$/.test(n));
	if (surrender) {
		g.result('surrender', await opens(surrender, 'surrender'));
		const yes = [...(await names())].find((n) => /ButtonYes|ButtonOk/i.test(n));
		if (yes) await press(yes);
		await wait(6000);
		await g.snapshot('after');
		const t = await words();
		g.result('after the match', { layouts: [...new Set([...(await names())].map((n) => n.split(':')[0]))].sort(), texts: [...t].sort().slice(0, 80) });
	}
}
