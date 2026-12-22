// Servidor para usar la app en esta PC. Sólo entrega archivos: los cálculos los hace el navegador.
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { site, HEADERS, TYPES } from './site.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function createApp({ settingsFile = path.join(ROOT, 'settings.json') } = {}) {
  const files = await site();
  // Antes los vetos permanentes vivían en este archivo; la página los copia una sola vez y después usa los suyos.
  files.set('/settings.json', async () => {
    const saved = JSON.parse((await readFile(settingsFile, 'utf8').catch(() => '{}')).replace(/^\uFEFF/, ''));
    return JSON.stringify({ banned: (saved.banned ?? []).map((p) => p.id) });
  });
  return http.createServer(async (req, res) => {
    const send = (status, type, content) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...HEADERS }); res.end(content); };
    // Sólo se atiende a esta máquina, aunque otra web intente apuntar acá.
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return send(403, TYPES['.txt'], 'Host no permitido.');
    if (req.method !== 'GET') return send(405, TYPES['.txt'], 'Método no permitido.');
    const { pathname } = new URL(req.url, 'http://localhost'), url = pathname === '/' ? '/index.html' : pathname;
    if (!files.has(url)) return send(404, TYPES['.txt'], 'No encontrado.');
    try { send(200, TYPES[path.extname(url)], await files.get(url)()); } catch (e) { console.error(e); send(500, TYPES['.txt'], 'No se pudo leer el archivo.'); }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT) || 4173;
  const server = await createApp();
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `El puerto ${port} está ocupado. Probá con otro: $env:PORT=4200; npm start` : e);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`Listo: http://localhost:${port}`));
}
