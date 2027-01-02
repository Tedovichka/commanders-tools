// What every tour uses: the game through the engine's own control (window.commandersLab), the mouse and the keys of the
// page, and the record of what each step showed. The same tour runs in a match of our server and, as the reference, in
// a skirmish of their engine alone.
import { writeFileSync } from 'node:fs';
import { armies, setups } from './armies.mjs';

export function makeLab({ page, log, wait, out, snapshot, options }) {
	const [width, height] = (options.size || '1600x900').split('x').map(Number);
	const game = {
		page, log, wait, out, snapshot, options, results: [], faults: [],
		army: armies[options.army || 8], enemy: armies[options.enemy || 4],
		lab: (line) => page.evaluate((l) => window.commandersLab(l), line),
		async status() { return this.lab('status'); },
		async objects(slot = 0) { return (await this.lab(`objects ${slot}`)).objects || []; },
		async buttons() { return ((await this.lab('lab buttons')).buttons || []).filter((b) => !b[0].startsWith('NonCommand')); },
		async selection() { return (await this.lab('lab selection')).selection || []; },
		async texts() { return ((await this.lab('lab texts')).texts || []).map((t) => t[3]); },
		async windows() { return (await this.lab('uitree')).windows || []; },
		async until(what, ms = 5000, every = 150) {
			for (const end = Date.now() + ms; ;) {
				const value = await what();
				if (value || Date.now() > end) return value;
				await wait(every);
			}
		},
		async mouse(x, y) {
			const box = await page.locator('#screen canvas').first().boundingBox();
			await page.mouse.move(box.x + (x + 0.5) * box.width / width, box.y + (y + 0.5) * box.height / height, { steps: 3 });
		},
		async click(x, y, { button = 'left', keys = [] } = {}) {
			await this.mouse(x, y);
			for (const k of keys) await page.keyboard.down(k);
			await wait(60); await page.mouse.down({ button }); await wait(50); await page.mouse.up({ button }); await wait(60);
			for (const k of keys) await page.keyboard.up(k);
		},
		key: (k) => page.keyboard.press(k, { delay: 60 }),
		/// The pixel of a place of the map, the camera brought there first when it is not on the free part of the screen.
		async pixel(x, y, look = true) {
			let at = await this.lab(`lab screen ${x} ${y}`);
			if (look && !(at.x > 80 && at.x < 1520 && at.y > 60 && at.y < 600)) {
				await this.lab(`lab look ${x} ${y}`);
				await wait(200);
				at = await this.lab(`lab screen ${x} ${y}`);
			}
			return at;
		},
		async clickMap(x, y, how) { const at = await this.pixel(x, y); await this.click(at.x, at.y, how); },
		/// From the start of the player to the map: x towards its middle, y to the left of that.
		place(x, y, origin = this.origin) { const { sx, sy, fx, fy } = origin; return [sx + x * fx - y * fy, sy + x * fy + y * fx]; },
		/// The places of a unit in every picture from an order until it has rested for a while: [id, ms, x, y, z, ..., nose, side, heading, ...].
		async follow(template, id, order, ms = 15000, rest = 900) {
			await this.lab(`lab follow ${template}`);
			await order();
			const places = [];
			let since = 0;
			for (const end = Date.now() + ms; Date.now() < end;) {
				await wait(200);
				for (const p of (await this.lab('lab followed')).places || []) {
					if (id && p[0] !== id) continue;
					id = p[0];
					const before = places[places.length - 1];
					if (!before || Math.hypot(p[2] - before[2], p[3] - before[3], p[4] - before[4]) > 0.02 || Math.abs(p[10] - before[10]) > 0.15) since = p[1];
					places.push(p);
				}
				const now = places.length ? places[places.length - 1][1] : 0;
				if (places.some((p) => Math.hypot(p[2] - places[0][2], p[3] - places[0][3]) > 3) && now - since > rest) break;
			}
			await this.lab('lab follow -');
			return places;
		},
		async command(name) {
			const button = (await this.buttons()).find((b) => b[0] === name);
			if (!button) return 'no button';
			if (!button[3]) return 'not enabled';
			await this.click(button[1], button[2]);
			return '';
		},
		/// What a text says to the player, without the names that a match and a skirmish give differently; '' for a number,
		/// a letter of a key and the tooltip of an object.
		said(text) {
			const t = text.replace(/\s+/g, ' ').trim();
			if (/^([\d,.:%$s+-]*|[A-Z])$/.test(t) || /(^|. )(emscripten|Player|Easy AI|Civilian)( \d+)?$/.test(t) || /^Supply Pile .* remain$/.test(t)) return '';
			return t.replace(/\b(emscripten|Player)\b/g, 'P').slice(0, 70);
		},
		/// The nearest place where nothing stands, for a click on the ground.
		async free(x, y) {
			const all = [...await this.objects(0), ...await this.objects(1)];
			for (let r = 0; r < 400; r += 40)
				for (let a = 0; a < 8; a++) {
					const at = this.place(x + r * Math.cos(a * Math.PI / 4), y + r * Math.sin(a * Math.PI / 4));
					if (all.every((o) => o.x === undefined || Math.hypot(o.x - at[0], o.y - at[1]) > 70)) return at;
				}
			return this.place(x, y);
		},
		result(name, value) {
			this.results.push([name, value]);
			log(`= ${name}: ${JSON.stringify(value)}`.slice(0, 600));
		},
		fault(text) { this.faults.push(text); log(`! FAULT ${text}`); },
		async step(name, work) {
			try {
				const value = await work();
				if (value !== undefined) this.result(name, value);
			} catch (e) {
				this.result(name, 'did not end: ' + e.message.split('\n')[0]);
			}
		},
		trace: [], motion: [], counts: { sounds: {}, particles: {}, decals: {}, drawn: {} }, worstGap: 0,
		/// Takes what the sensors wrote since the last time.
		async collect() {
			this.trace.push(...((await this.lab('lab trace')).trace || []));
			this.motion.push(...((await this.lab('lab motion')).motion || []));
			const counts = await this.lab('lab counts');
			for (const kind of ['sounds', 'particles', 'decals'])
				for (const [name, n] of Object.entries(counts[kind] || {})) this.counts[kind][name] = (this.counts[kind][name] || 0) + n;
			this.worstGap = Math.max(this.worstGap, counts.worstGap || 0);
		},
		async begin(tour) {
			// the scenario takes the place of what the match began with in its first frames
			let mine = [], still = 0;
			await this.until(async () => {
				const o = await this.objects(0), same = o.length && o.map((v) => v.id).join() === mine.map((v) => v.id).join();
				mine = o; still = same ? still + 1 : 0;
				return still >= 8;
			}, 20000, 200);
			const center = mine.find((o) => o.template === this.army.center);
			const map = await this.lab('mapinfo');
			const middle = map.width ? [map.width / 2, map.height / 2] : options.middle.split(',').map(Number);
			const length = Math.hypot(middle[0] - center.x, middle[1] - center.y);
			this.origin = { sx: center.x, sy: center.y, fx: (middle[0] - center.x) / length, fy: (middle[1] - center.y) / length };
			this.center = center;
			// the same frame seen from the enemy's start
			const other = (map.startPositions || []).filter(Boolean).find((s) => Math.hypot(s[0] - center.x, s[1] - center.y) > 200);
			if (other) {
				const l = Math.hypot(middle[0] - other[0], middle[1] - other[1]);
				this.enemyOrigin = { sx: other[0], sy: other[1], fx: (middle[0] - other[0]) / l, fy: (middle[1] - other[1]) / l };
			}
			this.log(`starts ${JSON.stringify(map.startPositions)} of ${JSON.stringify(map.mapStarts)}, playable ${map.width} x ${map.height}`);
			if (options.reference) {
				for (const [slot, template, x, y] of setups[tour](this.army, this.enemy))
					await this.lab(`spawn ${slot} ${template} 1 ${this.place(x, y, slot ? this.enemyOrigin : this.origin).map(Math.round).join(' ')}`);
				await wait(1200);
			}
			// the first pictures of a match wait for the shaders: the tour begins when the game runs evenly
			await this.until(async () => {
				const from = (await this.lab('status')).frame;
				await wait(700);
				return (await this.lab('status')).frame - from >= 18;
			}, 15000, 50);
			this.log(`status ${JSON.stringify(await this.lab('status')).slice(0, 700)}`);
			await this.lab('lab clear');
			this.watchProgress().catch((e) => this.log(`the watch of the progress ended: ${e.message}`));
		},
		/// What is being made, a unit, an upgrade or a building, may stand still but never goes back.
		async watchProgress() {
			const had = new Map();
			for (this.watching = true; this.watching; await wait(40)) {
				const { frame, sites = [] } = await this.lab('lab sites');
				for (const [id, percent, seconds] of sites) {
					const before = had.get(id);
					// a finished one gives its place to the next of its kind, with a button on repeat
					if (before && before.seconds > 0 && (percent < before.percent - 0.001 || seconds > before.seconds)) {
						const o = (await this.objects()).find((v) => v.id === Number(id.split('-')[0]));
						this.fault(`progress of ${id} at ${o && o.template} goes back at ${frame}: ${before.percent} % ${before.seconds}s then ${percent} % ${seconds}s`);
					}
					had.set(id, { percent, seconds });
				}
			}
		},
		async end() {
			this.watching = false;
			await wait(100);
			await this.collect();
			findOddNumbers(this);
			const { results, faults, motion, counts, worstGap } = this;
			writeFileSync(`${out}/lab.json`, JSON.stringify({ results, faults, motion, counts, worstGap }, null, 1));
			writeFileSync(`${out}/trace.json`, JSON.stringify(this.trace));
		},
	};
	return game;
}

/// Texts that show a number: one that goes to and fro, a countdown that goes up, a text that blinks, and labels without
/// their words.
export function findOddNumbers(game) {
	const texts = new Map();
	for (const [ms, key, x, y, text] of game.trace) {
		if (!texts.has(key)) texts.set(key, []);
		texts.get(key).push({ ms, x, y, text });
	}
	const seen = new Map();
	const note = (kind, sample, detail) => {
		const id = `${kind} ${sample}`;
		if (!seen.has(id)) seen.set(id, { count: 0, detail });
		seen.get(id).count++;
	};
	const shape = (t) => t.replace(/[\d][\d,.: ]*/g, '#');
	const number = (t) => { const m = /(\d+):(\d\d)/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : Number((/[\d][\d,]*/.exec(t) || ['NaN'])[0].replace(/,/g, '')); };
	for (const events of texts.values()) {
		const at = `at ${events[0].x},${events[0].y}`;
		for (const e of events)
			if (e.text && /MISSING|^GUI:|^CONTROLBAR:|^OBJECT:|^TOOLTIP:|[A-Z]{3,}:[A-Z][A-Za-z]{3,}/.test(e.text)) note('words missing', e.text.slice(0, 60), at);
		for (let i = 2; i < events.length; i++) {
			const [a, b, c] = [events[i - 2], events[i - 1], events[i]];
			if (c.ms - a.ms > 700) continue;
			if (a.text && a.text === c.text && b.text === null) {
				// a text that a window's rebuild takes away for a moment is no blinking one; that goes and comes again and again
				const d = events[i + 1], e = events[i + 2];
				if (d && e && d.text === null && e.text === a.text && e.ms - a.ms < 1500) note('blinks', shape(a.text).slice(0, 40), `${at}, ${e.ms - a.ms} ms for two times`);
			}
			else if (a.text && b.text && c.text && shape(a.text) === shape(b.text) && shape(b.text) === shape(c.text) && /\d/.test(a.text)) {
				const [p, q, r] = [a, b, c].map((e) => number(e.text));
				if ((q - p) * (r - q) < 0) note('to and fro', shape(a.text).slice(0, 40), `${at}: ${a.text} | ${b.text} | ${c.text} in ${c.ms - a.ms} ms`);
			}
		}
	}
	for (const [id, { count, detail }] of seen) game.fault(`${id} (${count}), ${detail}`);
}
