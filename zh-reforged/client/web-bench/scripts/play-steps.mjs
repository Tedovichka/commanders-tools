// steps= : key K, click x,y, rclick x,y, move x,y, drag x,y,x2,y2, type text, wait ms, shot name, frames, state; separated by ;
export default async function (g) {
	for (const step of g.options.steps.split(';')) {
		const [what, ...rest] = step.trim().split(' '); const arg = rest.join(' '); const n = arg.split(',').map(Number);
		if (what === 'key') await g.key(arg);
		else if (what === 'click') await g.click(...n);
		else if (what === 'rclick') await g.click(n[0], n[1], 'right');
		else if (what === 'move') await g.move(...n);
		else if (what === 'drag') await g.drag(...n);
		else if (what === 'type') await g.page.keyboard.type(arg, { delay: 50 });
		else if (what === 'wait') await g.wait(n[0]);
		else if (what === 'shot') await g.snapshot(arg);
		else if (what === 'frames') await g.page.evaluate(() => window.commanders.logFrames());
		else if (what === 'state') g.log('state ' + await g.page.evaluate(() => window.commanders.state));
	}
}
