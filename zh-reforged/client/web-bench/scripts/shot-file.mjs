// waits for the picture that -screenshot writes, whatever number it gets, and keeps it as sshot001.bmp
import { writeFileSync } from 'node:fs';
export default async function ({ page, log, wait, out, options }) {
	const read = (n) => page.evaluate(async (path) => { const b = await window.commanders.readEngineFile(path); if (!b) return null; let t = ''; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(t); }, `/user/sshot${String(n).padStart(3, '0')}.bmp`).catch(() => null);
	let next = 1;
	while (await read(next)) next++;
	log(`the next picture is number ${next}`);
	for (let i = 0; i < Number(options.wait || 120); i++) {
		await wait(1000);
		const data = await read(next);
		if (data) { writeFileSync(`${out}/sshot001.bmp`, Buffer.from(data, 'base64')); log('sshot001.bmp kept'); return; }
	}
	log('no picture');
}
