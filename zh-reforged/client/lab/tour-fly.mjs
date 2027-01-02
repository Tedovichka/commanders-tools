import { writeFileSync } from 'node:fs';
import { ways, measures } from './tour-drive.mjs';
// Aircraft as tour-drive.mjs has it for what drives: helicopters go their ways, and a jet of the airfield comes out of its
// hangar, flies to a place, circles there and goes home.
export default async function (g) {
	if (g.options.only !== 'jet') await ways(g, ['flyer', 'copter']);
	if (g.army.jet) await jets(g);
}

async function jets(g) {
	const jet = g.army.jet, name = jet.replace(g.army.prefix, '');
	const field = await g.until(async () => (await g.objects()).find((o) => /Airfield/.test(o.template) && !o.underConstruction), 5000);
	if (!field) { g.log('no airfield'); return; }
	await g.lab(`lab look ${field.x} ${field.y}`);
	await g.lab(`lab select ${field.id}`);
	await g.wait(400);
	const button = (await g.buttons()).find((b) => new RegExp(`${name.replace(/^(America|China)/, '').replace(/^Jet/, '')}$`, 'i').test(b[0]));
	g.log(`the airfield makes ${JSON.stringify((await g.buttons()).map((b) => b[0]))}`);
	if (!button) return;
	const taxi = await g.follow(jet, 0, () => g.click(button[1], button[2]), 45000, 3500);
	writeFileSync(`${g.out}/drive-${name}-hangar.json`, JSON.stringify(taxi));
	const unit = (await g.objects()).find((o) => o.template === jet);
	if (!unit) { g.log(`no ${jet} came`); return; }
	g.result(`${name}, out of the hangar`, measures(taxi));
	await g.lab(`lab select ${unit.id}`);
	const [x, y] = g.place(500, 0);
	const takeoff = [];	// the burners and the trails of the start, with the camera at the airfield
	const flight = await g.follow(jet, unit.id, async () => {
		await g.clickMap(x, y);
		await g.lab(`lab look ${field.x} ${field.y}`);
		for (const [i, ms] of [5100, 5900, 6500].entries()) takeoff.push(g.wait(ms).then(() => g.snapshot(`takeoff${i + 1}`)));
	}, 22000, 30000);
	await Promise.all(takeoff);
	writeFileSync(`${g.out}/drive-${name}-flight.json`, JSON.stringify(flight));
	const { 'stops in~': stops, ...round } = measures(flight);	// it circles and does not stop
	g.result(`${name}, to a place and round it`, round);
	await g.snapshot('circle');
	await g.lab(`lab select ${unit.id}`);
	const home = await g.follow(jet, unit.id, () => g.clickMap(field.x, field.y), 45000, 4000);
	writeFileSync(`${g.out}/drive-${name}-home.json`, JSON.stringify(home));
	g.result(`${name}, home`, measures(home));
	await g.snapshot('home');
}
