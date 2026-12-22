// Both languages say the same: no key is missing and nothing is left untranslated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import en from '../public/lang/en.js';
import es, { page } from '../public/lang/es.js';
import { MESSAGES, say, words } from '../src/core/messages.js';
import { data } from './helpers.js';

/** "slot.barrel: string" for each text, to compare the shape. */
const shape = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? shape(v, `${at}${k}.`) : [`${at}${k}: ${typeof v}`])).sort();

test('English and Spanish have the same keys', () => {
  assert.deepEqual(shape(en), shape(es));
  assert.deepEqual(shape(MESSAGES.en), shape(MESSAGES.es));
});

test('no Spanish is left in the English texts', () => {
  const texts = (o) => Object.values(o).flatMap((v) => (v && typeof v === 'object' ? texts(v) : [String(v)]));
  for (const x of [...texts(en), ...texts(MESSAGES.en)]) assert.doesNotMatch(x, /[áéíóúñ¿¡]|\b(de|la|los|con|sin|para|una|pieza|arma)\b/i, x);
});

test('each fixed text of the page has its translation, and none is left over', async () => {
  const html = (await readFile(new URL('../public/index.html', import.meta.url), 'utf8')).split('<body>')[1], same = new Set(['The Sommelier', 'PvP', 'PvE', '✕', 'EN', 'ES', 'English', 'Español', 'No']);
  const fixed = new Set([...[...html.matchAll(/>([^<]+)</g)].map((m) => m[1].trim()), ...[...html.matchAll(/ (?:aria-label|placeholder|title)="([^"]+)"/g)].map((m) => m[1].replaceAll('&quot;', '"'))].filter((x) => x && !same.has(x)));
  assert.deepEqual([...fixed].filter((x) => !page[x]), [], 'not translated');
  assert.deepEqual(Object.keys(page).filter((x) => !fixed.has(x)), [], 'left over');
});

test('the page only asks for texts that exist', async () => {
  for (const f of (await readdir(new URL('../public', import.meta.url))).filter((x) => x.endsWith('.js'))) {
    const code = await readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');
    for (const [, key] of code.matchAll(/(?<![\w.$])t\.(\w+)/g)) assert.ok(key in en || ['id', 'maxLevel', 'includes'].includes(key), `${f}: t.${key}`);
  }
  // And every category of the game has a name.
  for (const w of data.weapons) assert.ok(en.category[w.category], w.category);
});

test('the engine writes in both languages, also what goes inside another message', () => {
  const m = say('noneFor', say('zoomed', 'night', '1-2.5'), say('unlock', 30, 15));
  assert.equal(words(m, 'en'), 'No part is available with these filters for: night vision 1x / 2.5x sight. It unlocks on the flea market at level 30, and you picked 15.');
  assert.equal(words(m, 'es'), 'Con estos filtros no hay ninguna pieza disponible para: mira de visión nocturna de 1x / 2,5x. En el mercado se desbloquea al nivel 30, y elegiste 15.');
  assert.equal(words(say('noneFor', 'PSO-1M2', null), 'en'), 'No part is available with these filters for: PSO-1M2.');
  assert.equal(words(say('moaLimit', 0.8), 'es').match(/0,8 MOA/)?.length, 1);
});
