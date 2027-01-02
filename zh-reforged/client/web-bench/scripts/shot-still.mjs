// keeps sshot001 to sshot003 of the throwaway still test
import { writeFileSync } from 'node:fs';
export default async function ({ page, log, wait, out, options }) {
	const read = (n) => page.evaluate(async (path) => { const b = await window.commanders.readEngineFile(path); if (!b) return null; let t = ''; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(t); }, `/user/sshot00${n}.bmp`).catch(() => null);
	const kept = {};
	for (let i = 0; i < Number(options.wait || 120) * 2 && Object.keys(kept).length < 3; i++) {
		await wait(500);
		for (const n of [1, 2, 3]) if (!kept[n]) { const d = await read(n); if (d) { kept[n] = 1; writeFileSync(`${out}/sshot00${n}.bmp`, Buffer.from(d, 'base64')); log(`sshot00${n} kept`); } }
	}
}
