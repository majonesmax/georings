// Minimal static server for dist/ (no dependencies).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/core.mjs';

const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT) || 4321;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// With API_URL set (e.g. http://127.0.0.1:8787 from `wrangler dev`), /api/* is passed through,
// so the pages talk to the API on their own origin, just as they will in production.
const API = process.env.API_URL;

http.createServer((req, res) => {
  if (API && req.url.startsWith('/api/')) {
    const up = http.request(API + req.url, { method: req.method, headers: { ...req.headers, host: new URL(API).host } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.writeHead(502, { 'content-type': 'application/json' }).end('{"ok":false,"errors":["The API isn\'t running (npm run api)."]}'));
    req.pipe(up);
    return;
  }
  let p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  let file = path.join(DIST, p);
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!p.endsWith('/')) { res.writeHead(301, { location: p + '/' }).end(); return; }
    file = path.join(file, 'index.html');
  }
  const status = fs.existsSync(file) ? 200 : 404;
  if (status === 404) file = path.join(DIST, '404.html');
  res.writeHead(status, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`georings → http://localhost:${PORT}`));
