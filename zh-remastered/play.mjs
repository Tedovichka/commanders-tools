// What the player of match.sh does: looks at the battle, with pictures at the seconds of at=3,10,... (play_seconds= at most).
// do=<second>:<what>;... what he does by himself: click,x,y  right,x,y  drag,x,y,x2,y2  double,x,y  key,<name of Playwright>
// hold,<name>,<milliseconds>
// (pixels of the game).
export default async function (game) {
	const { page, snapshot, log, wait, options } = game;
	const last = Number(options.play_seconds || 30);
	const steps = (options.at || '2,8,16,28').split(',').map((s) => [Number(s), 'picture']);
	for (const step of (options.do || '').split(';').filter(Boolean)) {
		const colon = step.indexOf(':');
		steps.push([Number(step.slice(0, colon)), step.slice(colon + 1)]);
	}
	steps.sort((a, b) => a[0] - b[0]);
	const [width, height] = (options.size || '1280x720').split('x').map(Number);
	const move = async (x, y, how) => {
		const box = await page.locator('#screen canvas').first().boundingBox();
		await page.mouse.move(box.x + (x + 0.5) * box.width / width, box.y + (y + 0.5) * box.height / height, how);
	};
	const began = Date.now();
	for (const [second, what] of steps.filter((s) => s[0] <= last)) {
		await wait(Math.max(0, began + second * 1000 - Date.now()));
		const [act, ...rest] = what.split(',');
		const n = rest.map(Number);
		if (act === 'picture') await snapshot('at-' + second);
		else if (act === 'key') await page.keyboard.press(rest[0], { delay: 60 });
		else if (act === 'hold') { await page.keyboard.down(rest[0]); await wait(n[1]); await page.keyboard.up(rest[0]); }
		else {
			const button = act === 'right' ? 'right' : 'left';
			await move(n[0], n[1]);
			await wait(60);
			await page.mouse.down({ button });
			await wait(60);
			if (act === 'drag') await move(n[2], n[3], { steps: 8 });
			await wait(60);
			await page.mouse.up({ button });
			if (act === 'double') { await page.mouse.down(); await wait(40); await page.mouse.up(); }
		}
		log(what + ' at ' + second);
	}
	await wait(Math.max(0, began + last * 1000 - Date.now()));
}
