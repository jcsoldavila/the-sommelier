// Servidor local: sirve la web, la API y un caché en disco de las imágenes.
import http from 'node:http';
import path from 'node:path';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GAME_MODES, loadData } from './core/load.js';
import { variantsOf } from './core/variants.js';
import { reachable } from './core/problem.js';
import { parseRequest, parseLocks, parseVetoes, InputError } from './options.js';
import { openSettings } from './settings.js';
import { presetBuild } from './core/fallback.js';
import { statsOf } from './core/evaluate.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const STATIC = new Set(['/index.html', '/app.js', '/chart.js', '/changes.js', '/bench.js', '/icons.js', '/dom.js', '/style.css', '/favicon.svg',
  ...['accessory', 'barrel', 'bipod', 'charge', 'gasblock', 'handguard', 'launcher', 'lightlaser', 'magazine', 'mount', 'muzzle', 'pistolgrip', 'reciever', 'sight', 'stock', 'tactical'].map((name) => `/slots/${name}.png`)]);

/** Dos hilos: así la build y la curva se calculan a la vez. */
class Pool {
  constructor(size = 2) { this.queue = []; this.next = 1; this.slots = Array.from({ length: size }, () => this.spawn()); }
  spawn() {
    const slot = { worker: new Worker(new URL('./worker.js', import.meta.url)), job: null };
    slot.worker.on('message', ({ result, error }) => {
      const { resolve, reject } = slot.job;
      slot.job = null;
      if (error) reject(Object.assign(new Error(error.message), { code: error.code, detail: error.detail })); else resolve(result);
      this.pump();
    });
    slot.worker.on('error', (e) => {
      slot.job?.reject(e);
      if (!this.closed) { this.slots[this.slots.indexOf(slot)] = this.spawn(); this.pump(); }
    });
    return slot;
  }
  run(message) { return new Promise((resolve, reject) => { this.queue.push({ message: { id: this.next++, ...message }, resolve, reject }); this.pump(); }); }
  pump() {
    for (const slot of this.slots) if (!slot.job && this.queue.length) { slot.job = this.queue.shift(); slot.worker.postMessage(slot.job.message); }
  }
  close() { this.closed = true; return Promise.all(this.slots.map((s) => s.worker.terminate())); }
}

/** El MOA de fábrica con la misma cuenta que las builds (tarkov.dev no resta las correcciones). */
const factoryMoa = (data, w, preset) => {
  const build = presetBuild(data, w, preset);
  return build && statsOf(data, build).moa;
};

const summary = (data, guide) => {
  // Miras y dispositivos van una vez por modo; cada arma guarda las posiciones de los suyos.
  const catalog = (tag) => {
    const list = Object.values(data.mods).filter((m) => m.tags.includes(tag)).sort((a, b) => a.name.localeCompare(b.name));
    const index = new Map(list.map((m, i) => [m.id, i]));
    return { list, of: (fits) => fits.filter((m) => index.has(m.id)).map((m) => index.get(m.id)).sort((a, b) => a - b) };
  };
  const sights = catalog('optic'), tacticals = catalog('tactical');
  const shown = (m) => ({ id: m.id, name: m.name, short: m.short, ergo: m.ergo, weight: m.weight, offers: m.offers, barters: m.barters, flea: m.flea, fleaLevel: m.fleaLevel, fleaLast: m.fleaLast, fleaAt: m.fleaAt });
  return {
  fetchedAt: data.fetchedAt, checkedAt: Object.values(data.mods).reduce((max, m) => Math.max(max, m.fleaAt ?? 0), 0), traders: data.traders, fleaMinLevel: data.fleaMinLevel,
  sights: sights.list.map((m) => ({ ...shown(m), zoom: m.zoom, type: m.sightType })),
  tacticals: tacticals.list.map((m) => ({ ...shown(m), functions: m.functions, laser: m.laser })),
  weapons: data.weapons.map((w) => {
    const fits = reachable(data, w);
    const preset = data.presets.find((p) => p.id === w.defaultPreset) ?? data.presets.find((p) => p.weapon === w.id && p.isDefault);
    return {
      id: w.id, name: w.name, nameEs: w.nameEs, short: w.short, category: w.category, moa: guide[w.id] ?? null, caliber: w.caliber, ammo: w.ammo?.short ?? null, ergo: w.ergo, recoilV: w.recoilV, recoilH: w.recoilH,
      capacities: [...new Set(fits.filter((m) => m.tags.includes('magazine')).map((m) => m.capacity))].sort((a, b) => a - b),
      sights: sights.of(fits), tacticals: tacticals.of(fits),
      // Capacidad del cargador de fábrica: es la que se pide por defecto.
      magazine: Math.max(0, ...Object.keys(preset?.parts ?? {}).filter((id) => data.mods[id].tags.includes('magazine')).map((id) => data.mods[id].capacity ?? 0)),
      image: preset?.id ?? w.id, preset: preset ? { ergo: preset.ergo, recoilV: preset.recoilV, recoilH: preset.recoilH, moa: factoryMoa(data, w, preset) } : null,
    };
  }),
  };
};

export async function createApp({ cacheDir = path.join(ROOT, 'cache'), reportDir = path.join(ROOT, 'reports', 'debug'), settingsFile = path.join(ROOT, 'settings.json'), fetchImage = fetch, log = console } = {}) {
  const meta = {};
  // MOA de fábrica y el mejor posible de cada arma. Sin el archivo la app anda igual, sin la guía.
  const guide = await readFile(path.join(ROOT, 'data', 'moa.json'), 'utf8').then(JSON.parse, () => ({}));
  const imageIds = new Set(), names = {}, fullNames = {}, kinds = {}, variants = {};
  for (const mode of GAME_MODES) {
    const data = await loadData(mode);
    meta[mode] = summary(data, guide);
    for (const x of [...data.weapons, ...data.presets, ...Object.values(data.mods)]) imageIds.add(x.id);
    Object.assign(variants, Object.fromEntries(variantsOf(data)));
    for (const m of Object.values(data.mods)) { names[m.id] = m.short; fullNames[m.id] = m.name; kinds[m.id] = m.category; }
  }
  const settings = openSettings(settingsFile, fullNames);
  const pool = new Pool();
  const cache = new Map();

  const compute = (kind, request) => {
    const key = JSON.stringify([kind, request]);
    if (!cache.has(key)) {
      if (cache.size >= 500) cache.delete(cache.keys().next().value);
      const job = pool.run({ kind, ...request });
      cache.set(key, job);
      job.catch((e) => { if (e.code !== 'infeasible') cache.delete(key); });
    }
    return cache.get(key);
  };

  async function image(id, kind) {
    const file = path.join(cacheDir, `${id}-${kind}.webp`);
    try { return await readFile(file); } catch { /* todavía no está en disco */ }
    const res = await fetchImage(`https://assets.tarkov.dev/${id}-${kind}.webp`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.toString('latin1', 0, 4) !== 'RIFF') return null; // no es un webp
    await mkdir(cacheDir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    await writeFile(tmp, bytes);
    await rename(tmp, file).catch(() => {});
    return bytes;
  }

  /** Guarda en disco lo que mandó el botón "Avisar un problema". Devuelve el nombre del archivo. */
  async function report({ message, page }) {
    if (typeof message !== 'string' || !message.trim() || message.length > 4000) throw new InputError('Escribí qué viste mal (hasta 4000 caracteres).');
    if (!page || typeof page !== 'object' || Array.isArray(page)) throw new InputError('Falta el estado de la página.');
    const at = new Date().toISOString(), name = `${at.replace(/[:.]/g, '-')}.json`, file = path.join(reportDir, name);
    await mkdir(reportDir, { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify({ at, message: message.trim(), page }, null, 2));
    await rename(`${file}.tmp`, file);
    return name;
  }

  const body = async (req, limit = 100_000) => {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > limit) throw new InputError('Pedido demasiado grande.'); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new InputError('El pedido no es JSON válido.'); }
  };

  /** Lo que escribe en disco se acepta sólo desde esta misma página, no desde otra web abierta en el navegador. */
  const ours = (req) => req.headers.origin === `http://${req.headers.host}` && /^application\/json\b/.test(req.headers['content-type'] ?? '');

  const server = http.createServer(async (req, res) => {
    const send = (status, type, content, extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'", ...extra });
      res.end(content);
    };
    const json = (status, value) => send(status, 'application/json; charset=utf-8', JSON.stringify(value), { 'Cache-Control': 'no-store' });
    try {
      // Sólo se atiende a esta máquina, aunque otra web intente apuntar acá.
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return json(403, { error: { message: 'Host no permitido.' } });
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/meta' && req.method === 'GET') return json(200, { modes: meta, names, fullNames, kinds, variants });
      if (['/api/optimize', '/api/frontier', '/api/locks'].includes(pathname)) {
        if (req.method !== 'POST') return json(405, { error: { message: 'Usá POST.' } });
        const request = (pathname === '/api/locks' ? parseLocks : parseRequest)(await body(req));
        if (!meta[request.gameMode].weapons.some((w) => w.id === request.weapon)) return json(404, { error: { message: 'No existe esa arma.' } });
        if (request.pieces?.some((id) => !names[id])) return json(404, { error: { message: 'No existe esa pieza.' } });
        return json(200, await compute(pathname.slice(5), request));
      }
      if (pathname === '/api/report') {
        if (req.method !== 'POST') return json(405, { error: { message: 'Usá POST.' } });
        if (!ours(req)) return json(403, { error: { message: 'Origen no permitido.' } });
        return json(200, { file: await report(await body(req, 2_000_000) ?? {}) });
      }
      if (pathname === '/api/settings') {
        if (req.method === 'GET') return json(200, await settings.get());
        if (req.method !== 'POST') return json(405, { error: { message: 'Usá GET o POST.' } });
        if (!ours(req)) return json(403, { error: { message: 'Origen no permitido.' } });
        const change = parseVetoes(await body(req));
        if (change.add.some((id) => !names[id])) return json(404, { error: { message: 'No existe esa pieza.' } });
        return json(200, await settings.veto(change));
      }
      if (req.method !== 'GET') return json(405, { error: { message: 'Método no permitido.' } });
      const img = pathname.match(/^\/img\/([0-9a-f]{24})-(icon|512)\.webp$/);
      if (img) {
        const bytes = imageIds.has(img[1]) ? await image(img[1], img[2]).catch(() => null) : null;
        return bytes ? send(200, 'image/webp', bytes, { 'Cache-Control': 'max-age=604800' }) : send(404, 'text/plain', 'sin imagen');
      }
      const file = pathname === '/' ? '/index.html' : pathname;
      if (!STATIC.has(file)) return json(404, { error: { message: 'No encontrado.' } });
      send(200, TYPES[path.extname(file)], await readFile(path.join(ROOT, 'public', file)), { 'Cache-Control': 'no-cache' });
    } catch (e) {
      if (e instanceof InputError) return json(400, { error: { code: 'input', message: e.message } });
      if (e.code === 'infeasible') return json(422, { error: { code: e.code, message: e.message } });
      if (e.code === 'settings') return json(409, { error: { code: e.code, message: e.message } });
      log.error(e.detail ?? e);
      json(500, { error: { code: 'internal', message: e.message || 'Error interno.' } });
    }
  });
  server.on('close', () => pool.close());
  return server;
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
