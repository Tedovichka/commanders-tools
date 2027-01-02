import { writeFileSync } from 'node:fs';
// How units drive, walk and fly: each kind goes ahead, back beside its way and to the side, and its places in every
// picture give what the eye sees of that: how fast it goes, how it starts, turns and stops, and whether it turns past its
// heading. The numbers are measures ("~"), which compare.py lets differ a little.
export default (g) => ways(g, ['tank', 'foot', 'carrier', 'gun']);

export async function ways(g, kinds) {
	for (const kind of g.options.only ? g.options.only.split('+') : kinds) {
		if (!g.army[kind]) continue;
		const unit = (await g.objects()).find((o) => o.template === g.army[kind]);
		if (!unit) { g.log(`no ${g.army[kind]}`); continue; }
		const name = g.army[kind].replace(g.army.prefix, '');
		await g.lab(`lab select ${unit.id}`);
		let n = 0;
		for (const [ahead, side] of [[260, 0], [60, 70], [180, -60]]) {
			const [dx, dy] = [ahead * g.origin.fx - side * g.origin.fy, ahead * g.origin.fy + side * g.origin.fx];
			await g.pixel(unit.x + dx, unit.y + dy);
			await g.lab(`lab look ${unit.x + dx * 0.5} ${unit.y + dy * 0.5}`);
			await g.wait(300);
			const places = await g.follow(g.army[kind], unit.id, () => g.clickMap(unit.x + dx, unit.y + dy), kind === 'gun' ? 25000 : 16000);
			writeFileSync(`${g.out}/drive-${name}-${n}.json`, JSON.stringify(places));
			// the first way ends in the same place and heading for both; what it begins with is not the same
			if (n++) g.result(`${name}, leg ${n - 1}`, measures(places));
		}
	}
}

const WINDOW = 250;
/// What the eye sees of a way: seconds, units of the map and degrees.
export function measures(places) {
	const v = [];
	for (let i = 1, from = 0; i < places.length; i++) {
		while (places[i][1] - places[from + 1][1] >= WINDOW) from++;	// a single picture comes too early or too late to tell a speed
		const [a, b] = [places[from], places[i]], s = (b[1] - a[1]) / 1000;
		if (s >= WINDOW / 1000) v.push({ t: (a[1] + b[1]) / 2000, speed: Math.hypot(b[2] - a[2], b[3] - a[3]) / s, turn: angle(b[10] - a[10]) / s, x: b[2], y: b[3], z: b[4], heading: b[10], lean: b[9], nose: b[8] });
	}
	const top = Math.max(...v.map((p) => p.speed), 0);
	if (top < 1) return { moved: false };
	const first = v.findIndex((p) => p.speed > 0.05 * top || Math.abs(p.turn) > 5), last = v.findLastIndex((p) => p.speed > 0.05 * top);
	const fast = v.findIndex((p) => p.speed > 0.9 * top), slows = v.findLastIndex((p) => p.speed > 0.9 * top);
	const end = v[v.length - 1], moving = v.slice(first, last + 1);
	let turned = 0, jerk = 0;
	for (let i = first + 1; i <= last; i++) turned += Math.abs(angle(v[i].heading - v[i - 1].heading));
	for (let i = first + 1; i < last; i++) jerk = Math.max(jerk, Math.abs(v[i].speed - v[i - 1].speed));
	return {
		moved: true, 'speed~': round(top), 'seconds~': round(end && v[last].t - v[first].t), 'until full speed~': round(v[fast].t - v[first].t),
		'stops in~': round(v[last].t - v[slows].t), 'turned~': Math.round(turned / 10), 'fastest turn~': Math.round(Math.max(...moving.map((p) => Math.abs(p.turn))) / 10),
		'leans~': round(10 * (Math.max(...moving.map((p) => p.lean)) - Math.min(...moving.map((p) => p.lean)))),
		'noses~': round(10 * (Math.max(...moving.map((p) => p.nose)) - Math.min(...moving.map((p) => p.nose)))),
		'jerk~': round(jerk / top * 10),
	};
}
const angle = (d) => ((d + 540) % 360 + 360) % 360 - 180;
const round = (n) => Math.round(n * 10) / 10;
