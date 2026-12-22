// Every file of the site, wherever it lives. Used by the local server and scripts/build.js, so they are always the same ones.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME_MODES } from './core/modes.js';
import { buildMeta } from './meta.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };
/** Nothing from outside, except the tarkov.dev pictures. The solver is WebAssembly and needs its own permission. */
export const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https://assets.tarkov.dev; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
};
const ONLY_NODE = new Set(['load.js', 'normalize.js']);

/** Map from address to a function that brings the content. Read on every request: after editing a file, reloading is enough. */
export async function site() {
  const files = new Map(), add = (url, file, change) => files.set(url, async () => { const bytes = await readFile(path.join(ROOT, file)); return change ? change(bytes.toString('utf8')) : bytes; });
  for (const f of await readdir(path.join(ROOT, 'public'), { recursive: true, withFileTypes: true })) if (f.isFile()) { const rel = path.relative(path.join(ROOT, 'public'), path.join(f.parentPath, f.name)).replaceAll('\\', '/'); add(`/${rel}`, `public/${rel}`); }
  for (const f of ['engine.js', 'worker.js', 'run.js', 'options.js']) add(`/${f}`, `src/${f}`);
  // In Node the solver is imported by name; in the browser, by file.
  for (const f of await readdir(path.join(ROOT, 'src', 'core'))) if (!ONLY_NODE.has(f)) add(`/core/${f}`, `src/core/${f}`, (code) => code.replace("from 'highs'", "from '../highs.mjs'"));
  for (const f of ['highs.mjs', 'highs.wasm']) add(`/${f}`, `node_modules/highs/build/${f}`);
  add('/highs-LICENSE.txt', 'node_modules/highs/LICENSE');
  for (const mode of GAME_MODES) add(`/data/${mode}.json`, `data/${mode}.json`);
  let meta;
  files.set('/meta.json', async () => (meta ??= JSON.stringify(await buildMeta())));
  return files;
}
