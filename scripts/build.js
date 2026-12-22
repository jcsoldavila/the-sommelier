// Genera el sitio completo en dist/, listo para subir a cualquier hosting de archivos.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { site, HEADERS } from '../src/site.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
await rm(OUT, { recursive: true, force: true });
const files = await site();
let total = 0;
for (const [url, read] of files) {
  const file = path.join(OUT, url), content = await read();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  total += Buffer.byteLength(content);
}
// Formato de Cloudflare. Los datos llevan su versión en la dirección, así que se pueden guardar para siempre.
await writeFile(path.join(OUT, '_headers'), `/*\n${Object.entries(HEADERS).map(([k, v]) => `  ${k}: ${v}\n`).join('')}\n/data/*\n  Cache-Control: public, max-age=31536000, immutable\n`);
console.log(`dist/: ${files.size + 1} archivos, ${(total / 1e6).toFixed(1)} MB`);
