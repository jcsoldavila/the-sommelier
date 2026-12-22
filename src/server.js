// Server for using the app on this PC. It only serves files: the browser does the computing.
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { site, HEADERS, TYPES } from './site.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function createApp({ settingsFile = path.join(ROOT, 'settings.json') } = {}) {
  const files = await site();
  // Permanent bans used to live in this file; the page copies them once and then uses its own.
  files.set('/settings.json', async () => {
    const saved = JSON.parse((await readFile(settingsFile, 'utf8').catch(() => '{}')).replace(/^\uFEFF/, ''));
    return JSON.stringify({ banned: (saved.banned ?? []).map((p) => p.id) });
  });
  return http.createServer(async (req, res) => {
    const send = (status, type, content) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...HEADERS }); res.end(content); };
    // Only this machine is served, even if another website tries to point here.
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return send(403, TYPES['.txt'], 'Host no permitido.');
    if (req.method !== 'GET') return send(405, TYPES['.txt'], 'Method not allowed.');
    const { pathname } = new URL(req.url, 'http://localhost'), url = pathname === '/' ? '/index.html' : pathname;
    if (!files.has(url)) return send(404, TYPES['.txt'], 'No encontrado.');
    try { send(200, TYPES[path.extname(url)], await files.get(url)()); } catch (e) { console.error(e); send(500, TYPES['.txt'], 'Could not read the file.'); }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT) || 4173;
  const server = await createApp();
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try another one: $env:PORT=4200; npm start` : e);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`Listo: http://localhost:${port}`));
}
