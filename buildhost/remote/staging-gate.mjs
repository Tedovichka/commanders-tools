// The gate of the staging stand that Cloudflare shows at staging.commanders-online.net. The stand runs on the build
// host, outside the game node, so only those with the key get through: every request, the WebSockets included, needs
// the cookie that /__staging?key=<key> sets, the header X-Staging-Key, or ?stagingKey= in its URL. The rest get 403.
//   node staging-gate.mjs <listen port> <stand port> <key file>
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const [listenPort, standPort, keyFile] = process.argv.slice(2);
const KEY = readFileSync(keyFile, 'utf8').trim();
if (KEY.length < 20)
  throw new Error('the key is too short');
const COOKIE = 'commanders_staging';
const TOKEN = crypto.createHash('sha256').update('staging:' + KEY).digest('hex');

const same = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function allowed(req) {
  const url = new URL(req.url, 'http://stand');
  if (same(url.searchParams.get('stagingKey') ?? '', KEY) || same(req.headers['x-staging-key'] ?? '', KEY))
    return true;
  return (req.headers.cookie ?? '').split(';').some((c) => same(c.trim(), `${COOKIE}=${TOKEN}`));
}

const closed = (res) => {
  res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end('This is a closed test stand of Commanders Online.\n');
};

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/__staging')) {
    const key = new URL(req.url, 'http://stand').searchParams.get('key') ?? '';
    if (!same(key, KEY))
      return closed(res);
    res.writeHead(302, {
      location: '/app/', 'cache-control': 'no-store',
      'set-cookie': `${COOKIE}=${TOKEN}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
    });
    return res.end();
  }
  if (!allowed(req))
    return closed(res);
  const upstream = http.request({ host: '127.0.0.1', port: standPort, method: req.method, path: req.url, headers: req.headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.statusMessage, up.rawHeaders);
    up.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent)
      res.writeHead(502, { 'content-type': 'text/plain' });
    res.end('The stand does not answer.\n');
  });
  req.pipe(upstream);
});

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  if (!allowed(req))
    return socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  const up = net.connect(Number(standPort), '127.0.0.1', () => {
    let lines = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2)
      lines += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    up.write(lines + '\r\n');
    if (head?.length)
      up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('close', () => up.destroy());
});

server.listen(Number(listenPort), '127.0.0.1', () => console.log(`staging gate on 127.0.0.1:${listenPort} in front of :${standPort}`));
