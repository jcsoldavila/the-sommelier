// El sitio y los pedidos de la página al motor, sin navegador (con navegador: e2e.test.js).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { GAME_MODES, loadData } from '../src/core/load.js';
import { createApp } from '../src/server.js';
import { createRunner, errorOf } from '../src/run.js';
import { site } from '../src/site.js';
import { data, weapon } from './helpers.js';

let server, base, dir;
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'armero-'));
  server = await createApp({ settingsFile: path.join(dir, 'settings.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => { server.close(r); server.closeAllConnections(); }); await rm(dir, { recursive: true, force: true }); });

const run = createRunner(loadData), code = (kind, body) => run(kind, body).then(() => 'ok', (e) => errorOf(e).code);
const id = weapon('HK MP5 9x19').id;

test('sirve la página y sus archivos', async () => {
  for (const [p, type] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/chart.js', 'text/javascript'], ['/style.css', 'text/css'], ['/favicon.svg', 'image/svg+xml'], ['/worker.js', 'text/javascript'], ['/core/milp.js', 'text/javascript'], ['/highs.wasm', 'application/wasm'], ['/data/pve.json', 'application/json']]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.ok(r.headers.get('content-type').startsWith(type), p);
  }
});

test('con "último precio" cobra la última oferta y dice de cuándo es', async () => {
  const d = await loadData('regular'), totals = [];
  for (const fleaPrice of ['24h', 'last']) {
    const b = await run('optimize', { weapon: id, options: { mode: 'ergo', fleaPrice } });
    for (const { offer, id: part } of b.parts.filter((p) => p.offer?.source === 'flea')) {
      assert.equal(offer.price, d.mods[part][fleaPrice === 'last' ? 'fleaLast' : 'flea']);
      assert.equal(offer.at, d.mods[part].fleaAt);
    }
    assert.ok(b.parts.some((p) => p.offer?.source === 'flea'));
    totals.push(b.price.total);
  }
  assert.notEqual(...totals);
  assert.equal(await code('optimize', { weapon: id, options: { fleaPrice: '6h' } }), 'input');
});

test('cada modo arma la build con sus propios precios', async () => {
  const totals = {};
  for (const gameMode of GAME_MODES) {
    const d = await loadData(gameMode);
    const b = await run('optimize', { weapon: id, gameMode, options: { mode: 'ergo' } });
    assert.ok(b.parts.length > 3, gameMode);
    for (const p of b.parts.filter((x) => x.offer?.source !== 'included')) {
      const m = d.mods[p.id];
      const prices = [m.flea, ...m.offers.map((o) => o.price)].filter((x) => x != null);
      assert.equal(p.offer?.price ?? null, prices.length ? Math.min(...prices) : null, `${gameMode}: ${m.name}`);
    }
    totals[gameMode] = b.price.total;
  }
  assert.equal(new Set(Object.values(totals)).size, GAME_MODES.length, JSON.stringify(totals));
});

test('meta trae las armas de todos los modos', async () => {
  const m = await (await fetch(`${base}/meta.json`)).json();
  assert.equal(m.modes.regular.weapons.length, data.weapons.length);
  assert.ok(m.modes.pve.weapons.length > 100 && m.modes.regular.traders.length >= 5);
  assert.deepEqual(Object.keys(m.modes), ['regular', 'pve']);
  const m4 = m.modes.regular.weapons.find((w) => w.name.startsWith('Colt M4A1'));
  assert.deepEqual(m4.capacities, [10, 20, 30, 32, 40, 60, 100]);
  assert.ok(m4.tacticals.length > 15 && m4.tacticals.every((i) => m.modes.regular.tacticals[i].functions.length));
  assert.ok(m4.sights.length > 50 && m4.sights.every((i) => m.modes.regular.sights[i].zoom.length));
  assert.equal(m.modes.regular.weapons.find((w) => w.name.startsWith('Colt M4A1')).magazine, 30);
});

test('build y curva', async () => {
  const b = await run('optimize', { weapon: id, options: { mode: 'ergo' } });
  assert.ok(b.parts.length > 3 && b.stats.ergo > 50 && b.price.total > 0);
  assert.ok((await run('frontier', { weapon: id, gameMode: 'pve' })).points.length > 1);
});

test('errores claros', async () => {
  for (const bad of [null, [], { weapon: 'x' }, { weapon: 'a'.repeat(24) }]) assert.equal(await code('optimize', bad), 'input');
  const f = await run('optimize', { weapon: id, options: { budget: 10 } });
  assert.equal(f.fallback.kind, 'factory');
  assert.match(f.fallback.reason, /presupuesto/);
  assert.deepEqual((await run('frontier', { weapon: id, options: { budget: 10 } })).points, []);
  assert.equal(errorOf(new Error('ruta interna')).message, 'Error interno del optimizador.');
  // Si los datos no bajaron, el próximo pedido vuelve a intentar.
  let tries = 0;
  const shaky = createRunner(async (mode) => { if (!tries++) throw Object.assign(new Error('sin red'), { code: 'load' }); return loadData(mode); });
  assert.equal(await shaky('optimize', { weapon: id }).catch((e) => e.code), 'load');
  assert.ok((await shaky('optimize', { weapon: id })).parts.length);
});

test('sólo entrega el sitio, sólo a esta máquina y sin poder salir a otros lados', async () => {
  for (const p of ['/package.json', '/../package.json', '/%2e%2e/package.json', '/src/server.js', '/core/load.js', '/data/moa.json', '/reports/debug']) assert.equal((await fetch(base + p)).status, 404, p);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  const status = await new Promise((done, fail) => http.get(`${base}/meta.json`, { headers: { Host: 'malo.example' } }, (r) => { r.resume(); done(r.statusCode); }).on('error', fail));
  assert.equal(status, 403);
  assert.match((await fetch(base)).headers.get('content-security-policy'), /default-src 'self'.*img-src 'self' https:\/\/assets\.tarkov\.dev;/);
});

test('lo que se publica no usa nada de Node ni incluye archivos personales', async () => {
  const files = await site();
  assert.ok(![...files.keys()].some((f) => /settings|report|cache/.test(f)));
  for (const [url, read] of files) {
    if (!url.endsWith('.js')) continue;
    const text = String(await read());
    for (const [, from] of text.matchAll(/^(?:import|export) .*?from '([^']+)'/gm)) assert.ok(files.has(path.posix.join(path.posix.dirname(url), from)), `${url} importa ${from}`);
    assert.ok(!/\bprocess\.|node:/.test(text), url);
  }
});

test('los vetos del archivo viejo se pueden traer', async () => {
  const get = async () => (await fetch(`${base}/settings.json`)).json();
  assert.deepEqual(await get(), { banned: [] }, 'sin archivo');
  await writeFile(path.join(dir, 'settings.json'), '\uFEFF' + JSON.stringify({ banned: [{ id: 'x', name: 'algo', at: 'hoy' }] }));
  assert.deepEqual(await get(), { banned: ['x'] });
});

test('dice qué piezas no se pueden vetar, y valida el pedido', async () => {
  const options = { mode: 'ergo' }, b = await run('optimize', { weapon: id, options }), pieces = [...new Set(b.parts.map((p) => p.id))];
  assert.ok(Object.keys(await run('locks', { weapon: id, options, pieces })).every((x) => pieces.includes(x)));
  for (const bad of [undefined, 'x', ['x'], [1], ['0'.repeat(24)]]) assert.equal(await code('locks', { weapon: id, options, pieces: bad }), 'input');
});
