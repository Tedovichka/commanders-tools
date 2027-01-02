// A lobby with another engine: every request goes on to the lobby, but the files of the engine with threads come from a folder.
//   node engine-proxy.mjs <port> <lobby port> <folder>
import http from 'node:http';
import net from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
const [port, target, folder] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]];
const host = (h) => ({ ...h, host: `127.0.0.1:${target}`, ...(h.origin ? { origin: `http://127.0.0.1:${target}` } : {}) });
const server = http.createServer((req, res) => {
	const own = req.url.match(/\/engine\/[^/]+\/(commanders-mt\.(?:js|wasm))(?:\.br|\.gz)?(?:\?|$)/)?.[1];
	const headers = host(req.headers);
	if (own)
		delete headers['accept-encoding'], delete headers.range, delete headers['if-none-match'], delete headers['if-modified-since'];
	const out = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers }, (answer) => {
		if (own && existsSync(`${folder}/${own}`)) {
			answer.resume();
			const body = readFileSync(`${folder}/${own}`);
			const h = { ...answer.headers, 'content-length': body.length, 'cache-control': 'no-store' };
			for (const name of ['content-encoding', 'etag', 'transfer-encoding', 'last-modified', 'accept-ranges']) delete h[name];
			console.log('own', own, answer.statusCode, body.length);
			res.writeHead(200, h);
			res.end(req.method === 'HEAD' ? undefined : body);
			return;
		}
		res.writeHead(answer.statusCode, answer.headers);
		answer.pipe(res);
	});
	out.on('error', () => res.destroy());
	req.pipe(out);
});
server.on('upgrade', (req, socket, head) => {
	const up = net.connect(target, '127.0.0.1', () => {
		up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(host(req.headers)).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
		if (head.length) up.write(head);
		up.pipe(socket); socket.pipe(up);
	});
	up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy());
});
server.listen(port, '127.0.0.1', () => console.log('ready'));
