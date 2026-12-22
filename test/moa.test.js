// La precisión contra lo que muestra el juego: la dispersión del caño reemplaza a la del arma.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data } from './helpers.js';
import { statsOf } from '../src/core/evaluate.js';
import { readFile } from 'node:fs/promises';
import { factoryResult, bestEffort } from '../src/core/fallback.js';
import { bestMoa } from '../src/core/optimizer.js';

const build = (item, ...parts) => ({ item, slots: Object.fromEntries(parts.map((p, i) => [`s${i}`, typeof p === 'string' ? { item: p, slots: {} } : p])) });

test('M4A1 del reporte: 1,39 en el juego', () => {
  const barrel = '63d3ce0446bd475bcb50f55f', stock = '5d44069ca4b9361ebd26fc37'; // Hanson 13.7" y PRS GEN3: las únicas con precisión
  assert.equal(statsOf(data, build('5447a9cd4bdc2dbd208b4567', barrel, stock)).moa.toFixed(2), '1.39');
});

test('SVDS del reporte: la munición por defecto (PS gzh) mejora la precisión', () => {
  // En el juego decía 1,04 con el arma al 97,9% de durabilidad; nueva da 1,03, igual que en su ficha.
  const w = data.weapons.find((x) => x.name.startsWith('SVDS'));
  assert.equal(w.ammo.name, '7.62x54mm R PS gzh');
  assert.equal(statsOf(data, build(w.id, '5c471cb32e221602b177afaa')).moa.toFixed(2), '1.03');
});

// MOA de fábrica de la wiki oficial, copiado de la ficha del juego.
const GAME = {
  'Colt M4A1': 1.82, 'Colt M16A1': 1.24, 'HK UMP': 5.5, 'IWI UZI 9x19': 4.4, 'MP-133': 21.31, 'MP-153': 10.31, 'MP-155': 17.88, 'Remington Model 870': 18.91,
  'Remington Model 700': 0.71, 'RPK-16': 1.65, 'PPSh-41': 7.22, 'TDI KRISS Vector Gen.2 .45': 6.88, 'TDI KRISS Vector Gen.2 9x19': 6.53, 'SIG MCX .300': 2.75, 'Benelli M3': 18.22,
  // Con munición por defecto que mejora o empeora la precisión.
  'SVDS': 1.03, 'FN P90': 3.75, 'Remington R11 RSASS': 0.82, 'ORSIS T-5000M': 0.66, 'Springfield Armory M1A': 1.52,
};
test('armas de fábrica: el MOA es el de la ficha del juego', () => {
  for (const [name, moa] of Object.entries(GAME)) {
    const w = data.weapons.find((x) => x.name.startsWith(name));
    assert.ok(w, `falta ${name}`);
    const got = factoryResult(data, w.id).stats.moa;
    assert.ok(Math.abs(got - moa) < 0.015, `${w.name}: ${got} contra ${moa}`);
  }
});

test('la guía de MOA está al día con los datos', async () => {
  const guide = JSON.parse(await readFile(new URL('../data/moa.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(guide).length, data.weapons.length);
  for (const w of data.weapons.filter((_, i) => i % 8 === 0)) assert.deepEqual(guide[w.id], { factory: factoryResult(data, w.id).stats.moa, best: await bestMoa(data, w.id) }, w.name);
});

test('con un MOA máximo la build lo cumple; si no llega, dice hasta dónde y muestra la más precisa', async () => {
  const m4 = data.weapons.find((w) => w.name.startsWith('Colt M4A1'));
  const free = await bestEffort(data, m4.id, { mode: 'recoil' }), tight = await bestEffort(data, m4.id, { mode: 'recoil', maxMoa: 0.9 });
  assert.ok(free.stats.moa > 0.905 && tight.stats.moa < 0.905 && tight.stats.recoilV >= free.stats.recoilV && !tight.fallback);
  const none = await bestEffort(data, m4.id, { mode: 'recoil', maxMoa: 0.3, minErgo: 60 });
  assert.equal(none.fallback.kind, 'closest');
  assert.match(none.fallback.reason, /lo más preciso que llega esta arma es 0,8 MOA/);
  assert.equal(none.stats.moa.toFixed(2), '0.80');
});

test('un arma sin caño aparte usa su propia dispersión', () => {
  const w = data.weapons.find((x) => x.name.includes('AK-74N'));
  assert.ok(Math.abs(statsOf(data, build(w.id)).moa - w.coi * 100 / 2.9089) < 1e-3);
});
