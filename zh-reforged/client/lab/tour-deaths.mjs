import { writeFileSync } from 'node:fs';
import { strikes } from './armies.mjs';
// How units die: each is hit by the same strike at the same moment of its way (armies.mjs has them), and its places in
// every picture tell how far it slides or falls, how it tips and when it is gone; then what lies there. A unit that a
// blast throws and does not kill has to land and drive on.
export default async function (g) {
	const only = g.options.only ? g.options.only.split('+') : null;
	const taken = new Set();
	for (const [i, [name, kind, group, goes]] of cases(g.army).entries()) {
		if (only && !only.includes(name.replace(/ /g, '-'))) continue;
		const template = g.army[kind], all = (await g.objects()).filter((o) => o.template === template && !taken.has(o.id));
		const [x, y] = g.place(...spot(i, goes));
		const unit = all.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
		if (!unit) { g.log(`no ${template} for ${name}`); continue; }
		taken.add(unit.id);
		await g.step(name, () => die(g, name, template, unit, group, goes));
	}
	if (g.army.jet && (!only || only.includes('jet'))) await g.step('jet', () => jet(g));
}

/// [name, kind of the army, number of the strike, whether it drives]
export const cases = (army) => [
	['tank from behind', 'tank', 1, true], ['tank from the side', 'tank', 2, true], ['tank by bullets', 'tank', 3, true],
	['car from behind', 'carrier', 1, true], ['car from the side', 'carrier', 2, true], ['car by bullets', 'carrier', 3, true],
	['parked tank', 'tank', 2, false], ['parked car', 'carrier', 2, false], ['soldier by a blast', 'foot', 4, false], ['soldier by fire', 'foot', 5, false],
	['tank thrown and alive', 'tank', 7, false], ['car killed by a shock', 'carrier', 6, false],
	...(army.flyer ? [['flyer on its way', 'flyer', 1, true], ['flyer in its place', 'flyer', 1, false]] : []),
	...(army.copter ? [['copter on its way', 'copter', 1, true], ['copter in its place', 'copter', 1, false]] : []),
];

/// Where each begins, from the start of the player: those that go on lanes of their own, the others further on.
export function spot(i, goes) {
	return i >= 12 ? [goes ? -40 : 190, 180 + (i - 12) * 45] : goes ? [-40, -180 - i * 45] : [250, -180 - (i - 6) * 50];
}

async function strike(g, id, group) {
	if (g.options.reference) return g.lab(`lab strike ${id} ${strikes[group]}`);
	await g.lab(`lab select ${id}`);
	await g.wait(60);
	await g.page.keyboard.down('Control');
	await g.page.keyboard.press(`Digit${group}`, { delay: 60 });
	await g.page.keyboard.up('Control');
}

async function die(g, name, template, unit, group, goes, gone = 100) {
	const [dx, dy] = [g.origin.fx, g.origin.fy], places = [];
	await g.lab(`lab look ${unit.x + dx * (goes ? gone + 20 : 0)} ${unit.y + dy * (goes ? gone + 20 : 0)}`);
	await g.wait(300);
	const take = async () => { for (const p of (await g.lab('lab followed')).places || []) if (p[0] === unit.id) places.push(p); };
	await g.lab(`lab follow ${template}`);
	if (goes) {
		await g.lab(`lab select ${unit.id}`);
		await g.clickMap(unit.x + dx * 260, unit.y + dy * 260);
		await g.lab(`lab look ${unit.x + dx * (gone + 20)} ${unit.y + dy * (gone + 20)}`);
		await g.until(async () => { await take(); const p = places[places.length - 1]; return p && Math.hypot(p[2] - unit.x, p[3] - unit.y) >= gone; }, 15000, 30);
	} else await g.until(async () => { await take(); return places.length > 3; }, 3000, 50);
	const from = places.length;
	await strike(g, unit.id, group);
	return watch(g, name, places, from, take);
}

const wrecks = new Set();
async function watch(g, name, places, from, take, longest = 14000) {
	const file = name.replace(/ /g, '-'), last = () => places[places.length - 1], began = Date.now(), pictures = [500, 1300, 2600];
	let lies = {};
	for (let at = Date.now(); Date.now() - began < longest && Date.now() - at < 1500;) {
		const before = places.length;
		await take();
		if (places.length > before) at = Date.now();
		if (pictures.length && Date.now() - began >= pictures[0]) await g.snapshot(`death-${file}-${pictures.shift()}`);
		await g.wait(60);
	}
	await g.lab('lab follow -');
	const end = last();
	// the insects of the map come and go, and the wrecks of the cases before may lie near
	const mine = (o) => !/^Amb/.test(o[0]) && !wrecks.has(o[1]);
	const lying = ((await g.lab(`lab remains ${end[2]} ${end[3]} 70`)).remains || []).filter(mine);
	for (const o of lying) lies[o[0]] = (lies[o[0]] || 0) + 1;
	for (const o of lying) wrecks.add(o[1]);
	await g.snapshot(`death-${file}-end`);
	writeFileSync(`${g.out}/death-${file}.json`, JSON.stringify({ from, places, lies }));
	return { ...measures(places, from), lies: Object.keys(lies).sort().join(', ') };
}

const round = (n) => Math.round(n * 10) / 10, turn = (d) => Math.abs(((d + 540) % 360 + 360) % 360 - 180);
/// What the eye sees of a death: units of the map, degrees and seconds from the strike on.
export function measures(places, from) {
	const a = places[Math.max(from - 1, 0)], v = places.slice(from), b = v[v.length - 1] || a;
	const still = v.find((p) => Math.hypot(p[2] - b[2], p[3] - b[3], p[4] - b[4]) < 0.5) || b;
	const tip = Math.max(0, ...v.map((p) => Math.asin(Math.min(1, Math.hypot(p[8], p[9]))) * 57.3));
	let turned = 0;
	for (let i = 1; i < v.length; i++) turned += turn(v[i][10] - v[i - 1][10]);
	return {
		'goes on~': round(Math.hypot(b[2] - a[2], b[3] - a[3]) / 5), 'rises~': round((Math.max(a[4], ...v.map((p) => p[4])) - a[4]) / 2),
		'falls~': round((a[4] - Math.min(a[4], ...v.map((p) => p[4]))) / 5), 'tips~': round(tip / 10), 'turned~': round(turned / 30),
		'rests after~': round((still[1] - a[1]) / 500), 'gone after~': round((b[1] - a[1]) / 500),
	};
}

async function jet(g) {
	const template = g.army.jet, name = template.replace(g.army.prefix, '');
	const field = await g.until(async () => (await g.objects()).find((o) => /Airfield/.test(o.template) && !o.underConstruction), 5000);
	if (!field) { g.log('no airfield: ' + (await g.objects()).map((o) => o.template + (o.underConstruction ? '*' : '')).join(' ')); return undefined; }
	await g.lab(`lab look ${field.x} ${field.y}`);
	await g.lab(`lab select ${field.id}`);
	await g.wait(400);
	const button = (await g.buttons()).find((b) => new RegExp(`${name.replace(/^(America|China)/, '').replace(/^Jet/, '')}$`, 'i').test(b[0]));
	if (!button) return 'no button';
	await g.follow(template, 0, () => g.click(button[1], button[2]), 45000, 3500);
	const unit = (await g.objects()).find((o) => o.template === template);
	if (!unit) return 'none came';
	const places = [], take = async () => { for (const p of (await g.lab('lab followed')).places || []) if (p[0] === unit.id) places.push(p); };
	await g.lab(`lab select ${unit.id}`);
	const [x, y] = g.place(900, 0);
	await g.lab(`lab follow ${template}`);
	await g.clickMap(x, y);
	await g.lab(`lab look ${(field.x + x) / 2 + 40} ${(field.y + y) / 2 + 40}`);
	await g.until(async () => { await take(); const p = places[places.length - 1]; return p && Math.hypot(p[2] - field.x, p[3] - field.y) >= 330; }, 25000, 30);
	const from = places.length;
	await strike(g, unit.id, 1);
	return watch(g, 'jet', places, from, take, 18000);
}
