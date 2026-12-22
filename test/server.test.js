// API HTTP completa, sin red: las imágenes salen de un servidor simulado.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { GAME_MODES, loadData } from '../src/core/load.js';
import { createApp } from '../src/server.js';
import { data, weapon } from './helpers.js';

let server, base, dir, downloads = 0;
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'armero-'));
  const fetchImage = async (url) => { downloads++; return url.includes('-512') ? new Response('no', { status: 404 }) : new Response(Buffer.from('RIFFxxxxWEBP')); };
  server = await createApp({ cacheDir: dir, reportDir: path.join(dir, 'reportes'), settingsFile: path.join(dir, 'ajustes', 'settings.json'), fetchImage, log: { error() {} } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => { server.close(r); server.closeAllConnections(); }); await rm(dir, { recursive: true, force: true }); });

const post = (p, body) => fetch(base + p, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
const id = weapon('HK MP5 9x19').id;

test('sirve la página y sus archivos', async () => {
  for (const [p, type] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/chart.js', 'text/javascript'], ['/style.css', 'text/css'], ['/favicon.svg', 'image/svg+xml']]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.ok(r.headers.get('content-type').startsWith(type), p);
  }
});

test('con "último precio" cobra la última oferta y dice de cuándo es', async () => {
  const d = await loadData('regular'), totals = [];
  for (const fleaPrice of ['24h', 'last']) {
    const b = await (await post('/api/optimize', { weapon: id, options: { mode: 'ergo', fleaPrice } })).json();
    for (const { offer, id: part } of b.parts.filter((p) => p.offer?.source === 'flea')) {
      assert.equal(offer.price, d.mods[part][fleaPrice === 'last' ? 'fleaLast' : 'flea']);
      assert.equal(offer.at, d.mods[part].fleaAt);
    }
    assert.ok(b.parts.some((p) => p.offer?.source === 'flea'));
    totals.push(b.price.total);
  }
  assert.notEqual(...totals);
  assert.equal((await post('/api/optimize', { weapon: id, options: { fleaPrice: '6h' } })).status, 400);
});

test('cada modo arma la build con sus propios precios', async () => {
  const totals = {};
  for (const gameMode of GAME_MODES) {
    const d = await loadData(gameMode);
    const b = await (await post('/api/optimize', { weapon: id, gameMode, options: { mode: 'ergo' } })).json();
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
  const m = await (await fetch(`${base}/api/meta`)).json();
  assert.equal(m.modes.regular.weapons.length, data.weapons.length);
  assert.ok(m.modes.pve.weapons.length > 100 && m.modes.regular.traders.length >= 5);
  assert.deepEqual(Object.keys(m.modes), ['regular', 'pve']);
  const m4 = m.modes.regular.weapons.find((w) => w.name.startsWith('Colt M4A1'));
  assert.deepEqual(m4.capacities, [10, 20, 30, 32, 40, 60, 100]);
  assert.ok(m4.tacticals.length > 15 && m4.tacticals.every((i) => m.modes.regular.tacticals[i].functions.length));
  assert.ok(m4.sights.length > 50 && m4.sights.every((i) => m.modes.regular.sights[i].zoom.length));
  assert.equal(m.modes.regular.weapons.find((w) => w.name.startsWith('Colt M4A1')).magazine, 30);
});

test('optimize y frontier responden', async () => {
  const r = await post('/api/optimize', { weapon: id, options: { mode: 'ergo' } });
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.ok(b.parts.length > 3 && b.stats.ergo > 50 && b.price.total > 0);
  const f = await (await post('/api/frontier', { weapon: id, gameMode: 'pve' })).json();
  assert.ok(f.points.length > 1);
});

test('atiende pedidos simultáneos', async () => {
  const some = data.weapons.filter((w) => w.category === 'SMG').slice(0, 8);
  const all = await Promise.all(some.map(async (w) => (await post('/api/optimize', { weapon: w.id })).json()));
  all.forEach((b, i) => assert.equal(b.weapon.id, some[i].id));
});

test('errores claros', async () => {
  assert.equal((await post('/api/optimize', '{mal')).status, 400);
  assert.equal((await post('/api/optimize', { weapon: 'x' })).status, 400);
  assert.equal((await post('/api/optimize', { weapon: 'a'.repeat(24) })).status, 404);
  const r = await post('/api/optimize', { weapon: id, options: { budget: 10 } });
  assert.equal(r.status, 200);
  const f = await r.json();
  assert.equal(f.fallback.kind, 'factory');
  assert.match(f.fallback.reason, /presupuesto/);
  assert.deepEqual((await (await post('/api/frontier', { weapon: id, options: { budget: 10 } })).json()).points, []);
  assert.equal((await fetch(`${base}/api/optimize`)).status, 405);
});

test('no expone archivos ajenos ni atiende otros hosts', async () => {
  for (const p of ['/package.json', '/../package.json', '/%2e%2e/package.json', '/data/regular.json', '/img/../../package.json']) assert.equal((await fetch(base + p)).status, 404, p);
  const status = await new Promise((done, fail) => http.get(`${base}/api/meta`, { headers: { Host: 'malo.example' } }, (r) => { r.resume(); done(r.statusCode); }).on('error', fail));
  assert.equal(status, 403);
});

test('las imágenes se bajan una vez y quedan en disco', async () => {
  const before = downloads;
  for (let i = 0; i < 3; i++) assert.equal((await fetch(`${base}/img/${id}-icon.webp`)).status, 200);
  assert.equal(downloads, before + 1);
  assert.equal((await fetch(`${base}/img/${id}-512.webp`)).status, 404);
  assert.equal((await fetch(`${base}/img/${'a'.repeat(24)}-icon.webp`)).status, 404);
});

test('dice qué piezas no se pueden vetar, y valida el pedido', async () => {
  const options = { mode: 'ergo' }, b = await (await post('/api/optimize', { weapon: id, options })).json(), pieces = [...new Set(b.parts.map((p) => p.id))];
  const r = await post('/api/locks', { weapon: id, options, pieces }), locks = await r.json();
  assert.equal(r.status, 200);
  assert.ok(Object.keys(locks).every((x) => pieces.includes(x)));
  for (const bad of [undefined, 'x', ['x'], [1]]) assert.equal((await post('/api/locks', { weapon: id, options, pieces: bad })).status, 400);
  assert.equal((await post('/api/locks', { weapon: id, options, pieces: ['0'.repeat(24)] })).status, 404);
});

test('los vetos para siempre se guardan en el archivo, sin pisarse ni romperlo', async () => {
  const file = path.join(dir, 'ajustes', 'settings.json'), url = `${base}/api/settings`;
  const get = async () => (await fetch(url)).json(), disk = async () => JSON.parse(await readFile(file, 'utf8'));
  const send = (body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
  const ids = Object.keys(data.mods).slice(0, 6);
  assert.deepEqual(await get(), { banned: [] }, 'sin archivo');
  for (const headers of [{ Origin: 'http://otra-web.com' }, { 'Content-Type': 'text/plain' }]) assert.equal((await send({ add: [ids[0]] }, headers)).status, 403);
  assert.equal((await post('/api/settings', { add: [ids[0]] })).status, 403, 'sin origen');
  for (const bad of [{ add: 'x' }, { add: ['../x'] }, { remove: [1] }]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send({ add: ['0'.repeat(24)] })).status, 404);
  assert.equal((await fetch(url, { method: 'DELETE' })).status, 405);
  // Muchos a la vez, como desde varias pestañas: no se pierde ninguno.
  await Promise.all(ids.map((x) => send({ add: [x] })));
  await send({ add: [ids[0]] });
  assert.deepEqual((await get()).banned.toSorted(), ids.toSorted());
  assert.equal((await disk()).banned.find((p) => p.id === ids[0]).name, data.mods[ids[0]].name);
  assert.deepEqual((await (await send({ remove: ids.slice(1) })).json()).banned, [ids[0]]);
  // Editado a mano: se conserva lo que no conoce.
  await writeFile(file, JSON.stringify({ otro: 1, banned: [{ id: ids[1] }, { id: 'f'.repeat(24), name: 'vieja' }] }));
  assert.deepEqual(await get(), { banned: [ids[1]] });
  await send({ add: [ids[2]] });
  assert.equal((await disk()).otro, 1);
  assert.equal((await disk()).banned.length, 3);
  // Roto: avisa y no lo toca.
  await writeFile(file, '{ "banned": [');
  assert.equal((await fetch(url)).status, 409);
  const res = await send({ add: [ids[3]] });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error.message, /settings\.json está mal escrito/);
  assert.equal(await readFile(file, 'utf8'), '{ "banned": [');
  assert.equal((await fetch(`${base}/settings.json`)).status, 404, 'no se sirve por la web');
});

test('los reportes se guardan completos, y sólo si vienen de la propia página', async () => {
  const send = (body, headers = {}) => fetch(`${base}/api/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
  const page = { state: { weapon: id }, extra: 'ñandú '.repeat(30_000) };
  for (const headers of [{ Origin: 'http://otra-web.com' }, { 'Content-Type': 'text/plain' }]) assert.equal((await send({ message: 'x', page }, headers)).status, 403);
  assert.equal((await post('/api/report', { message: 'x', page })).status, 403, 'sin origen');
  for (const bad of [{ page }, { message: '  ', page }, { message: 'x' }, { message: 'x', page: [] }, { message: 'a'.repeat(4001), page }, null]) assert.equal((await send(bad)).status, 400, JSON.stringify(bad)?.slice(0, 40));
  assert.equal((await fetch(`${base}/api/report`)).status, 405);
  const res = await send({ message: ' la ergo está mal ', page }), { file } = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(await readdir(path.join(dir, 'reportes')), [file]);
  const saved = JSON.parse(await readFile(path.join(dir, 'reportes', file), 'utf8'));
  assert.equal(saved.message, 'la ergo está mal');
  assert.deepEqual(saved.page, page);
  assert.equal((await fetch(`${base}/reports/debug/${file}`)).status, 404, 'no se sirven por la web');
});
