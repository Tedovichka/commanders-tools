// lab lines from the options: do="line|line|wait 500|shot name", the answers go to the log
export default async function ({ page, snapshot, log, wait, options }) {
	const lab = (line) => page.evaluate((l) => window.commandersLab(l), line);
	for (const step of options.do.split('|')) {
		const line = step.trim();
		if (line.startsWith('wait ')) await wait(Number(line.slice(5)));
		else if (line.startsWith('shot ')) await snapshot(line.slice(5));
		else log(`> ${line}\n${JSON.stringify(await lab(line)).slice(0, Number(options.width || 3000))}`);
	}
}
