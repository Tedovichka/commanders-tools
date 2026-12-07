// The network of one player for the QA of the matches: a TCP proxy between his page and the lobby, so that all of it,
// the page, its SignalR and the tunnel of the game, goes through here, and a cut can be made as a real network makes
// it. The page is opened at http://127.0.0.1:<listen port>/app/.
//   node net-proxy.mjs <listen port> <lobby port> <control file>
// While the control file holds "stall", nothing goes through, in either direction, and the connections stay open
// (a Wi-Fi drop); while it holds "drop", every connection is cut and new ones are refused (a change of network).
// Without the file, everything goes through.
import net from 'node:net';
import { existsSync, readFileSync } from 'node:fs';

const [listenPort, lobbyPort, control] = process.argv.slice(2);
if (!listenPort || !lobbyPort || !control) {
	console.error('node net-proxy.mjs <listen port> <lobby port> <control file>');
	process.exit(2);
}
const pairs = new Set();
let mode = 'open';
const log = (text) => console.log(`[${new Date().toISOString().slice(11, 23)}] ${text}`);

function readMode() {
	if (!existsSync(control))
		return 'open';
	const text = readFileSync(control, 'utf8').trim();
	return text === 'drop' ? 'drop' : 'stall';
}

setInterval(() => {
	const next = readMode();
	if (next === mode)
		return;
	log(`${mode} -> ${next}, ${pairs.size} connections`);
	mode = next;
	for (const pair of pairs) {
		if (mode === 'drop') {
			pair.client.destroy();
			pair.server.destroy();
		} else if (mode === 'stall') {
			pair.client.pause();
			pair.server.pause();
		} else {
			pair.client.resume();
			pair.server.resume();
		}
	}
}, 100);

net.createServer((client) => {
	if (mode === 'drop') {
		client.destroy();
		return;
	}
	const server = net.connect(Number(lobbyPort), '127.0.0.1');
	const pair = { client, server };
	pairs.add(pair);
	client.pipe(server);
	server.pipe(client);
	if (mode === 'stall') {
		client.pause();
		server.pause();
	}
	const close = () => {
		pairs.delete(pair);
		client.destroy();
		server.destroy();
	};
	client.on('error', close);
	server.on('error', close);
	client.on('close', close);
	server.on('close', close);
}).listen(Number(listenPort), '127.0.0.1', () => log(`proxy 127.0.0.1:${listenPort} -> 127.0.0.1:${lobbyPort}`));
