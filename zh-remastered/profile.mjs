// CPU profiles of the engine's worker: attach(page) -> { start(), stop(name) }, a summary of self time by function
import { writeFileSync } from 'node:fs';
export async function attach(page, log) {
	const cdp = await page.context().newCDPSession(page);
	let session = null, next = 1; const waiting = new Map();
	cdp.on('Target.attachedToTarget', (e) => { if (e.targetInfo.type === 'worker' && !session && /engine-worker/.test(e.targetInfo.url)) session = e.sessionId; });
	cdp.on('Target.receivedMessageFromTarget', (e) => { const m = JSON.parse(e.message); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
	await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
	for (let i = 0; i < 50 && !session; i++) await new Promise((f) => setTimeout(f, 100));
	if (!session) throw new Error('no engine worker');
	const send = (method, params = {}) => new Promise((resolve) => { const id = next++; waiting.set(id, resolve); cdp.send('Target.sendMessageToTarget', { sessionId: session, message: JSON.stringify({ id, method, params }) }); });
	await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 500 });
	return {
		start: () => send('Profiler.start'),
		async stop(file, top = 45) {
			const profile = (await send('Profiler.stop')).result.profile;
			writeFileSync(file, JSON.stringify(profile));
			const byId = new Map(profile.nodes.map((n) => [n.id, n])); const self = new Map(), total = new Map(); const parent = new Map();
			for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
			let sum = 0;
			profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i]; sum += dt; const name = (n) => n.callFrame.functionName || '(anonymous ' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber + ')';
				self.set(name(byId.get(id)), (self.get(name(byId.get(id))) || 0) + dt); const seen = new Set(); for (let at = id; at; at = parent.get(at)) { const f = name(byId.get(at)); if (!seen.has(f)) { seen.add(f); total.set(f, (total.get(f) || 0) + dt); } } });
			const list = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([f, t]) => `${(t / 1000).toFixed(0).padStart(7)} ms ${(t * 100 / sum).toFixed(1).padStart(5)}% ${f.slice(0, 150)}`).join('\n');
			const text = `${(sum / 1000).toFixed(0)} ms\nself\n${list(self, top)}\ntotal\n${list(total, top * 2)}\n`;
			writeFileSync(file.replace(/\.cpuprofile$/, '.txt'), text); log('profile ' + file); return text;
		},
	};
}
