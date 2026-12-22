// Parts that cannot be banned: against brute force and on real weapons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon, enumerate, randomArsenal } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { findLocks } from '../src/core/locks.js';
import { bestOffer } from '../src/core/problem.js';
import { flatten, violations, statsOf } from '../src/core/evaluate.js';

const works = async (d, id, o) => optimize(d, id, o).then(() => true, (e) => { if (e.code !== 'infeasible') throw e; return false; });

test('250 random arsenals: without the part there is no build left, and loosening that filter there is', async () => {
  let locked = 0, free = 0, why = { access: 0, wanted: 0, together: 0, none: 0 };
  for (let seed = 9000; seed < 9250; seed++) {
    const d = randomArsenal(seed);
    d.traders = [{ id: 't', maxLevel: 4 }];
    const every = enumerate(d, 'w', 20_000);
    if (!every) continue;
    const legal = every.filter((b) => !violations(d, b).length).map((b) => ({ ids: flatten(b).slice(1).map((p) => p.id), ergo: statsOf(d, b).ergo }));
    const level = 2 + (seed % 2), minErgo = seed % 5 === 0 ? 70 : null;
    const base = { mode: 'ergo', optic: 'none', magazine: seed % 3 === 0, minErgo, availability: { flea: false, quests: true, traders: { t: level } } };
    /** Builds left with each filter set or loosened. */
    const left = (ban, { traders = level, magazine = base.magazine, min = minErgo } = {}) => legal.filter((b) => !b.ids.includes(ban) && (min == null || b.ergo >= min) &&
      (!magazine || !legal.some((x) => x.ids.some((i) => d.mods[i].tags.includes('magazine'))) || b.ids.some((i) => d.mods[i].tags.includes('magazine'))) &&
      b.ids.every((i) => bestOffer(d.mods[i], { flea: false, quests: true, traders: { t: traders } }))).length > 0;
    let own;
    try { own = await optimize(d, 'w', base); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
    const pieces = own.parts.map((p) => p.id), locks = await findLocks(d, 'w', base, pieces);
    for (const id of new Set(pieces)) {
      const label = `seed ${seed} part ${id}`;
      assert.equal(Boolean(locks[id]), !left(id), label);
      if (!locks[id]) { free++; continue; }
      locked++;
      const { access, wanted, together } = locks[id];
      const expected = [left(id, { traders: 4 }) && 'traders', minErgo != null && left(id, { min: null }) && 'minErgo'].filter(Boolean);
      assert.deepEqual(access.map((a) => a.id), expected, `${label}: disponibilidad`);
      assert.equal(wanted.includes('magazine'), base.magazine && left(id, { magazine: false }), `${label}: magazine`);
      why[access.length ? 'access' : together.length ? 'together' : wanted.length ? 'wanted' : 'none']++;
      if (!access.length && !wanted.length && !together.length) assert.ok(!left(id, { traders: 4, magazine: false, min: null }), `${label}: there was another one`);
    }
  }
  assert.ok(locked > 30 && free > 200 && why.access > 5 && why.none > 5, JSON.stringify({ locked, free, ...why }));
});

test('the only 1x / 6x sight without the flea market: the flea market or barters unlock it, with an example that can be bought', async () => {
  const M4 = weapon('Colt M4A1').id, traders = Object.fromEntries(data.traders.map((t) => [t.id, t.maxLevel]));
  const o = { mode: 'recoil', optic: 'zoom:1-6', availability: { flea: false, quests: true, traders } };
  const b = await optimize(data, M4, o), sight = b.parts.find((p) => p.zoom?.join('-') === '1-6');
  const lock = (await findLocks(data, M4, o, b.parts.map((p) => p.id)))[sight.id];
  assert.deepEqual(lock.access.map((a) => a.id), ['flea', 'barters']);
  assert.deepEqual([lock.wanted, lock.together], [['optic'], []]);
  const other = data.mods[lock.access[0].example.id];
  assert.ok(other.id !== sight.id && other.zoom.join('-') === '1-6' && lock.access[0].example.offer.source === 'flea');
  assert.equal(await works(data, M4, { ...o, banned: [sight.id] }), false);
  assert.equal(await works(data, M4, { ...o, banned: [sight.id], availability: { ...o.availability, flea: true } }), true);
  assert.equal(await works(data, M4, { ...o, banned: [sight.id], barters: true }), true);
});

test('without filters, on real weapons: what is locked cannot be removed and the rest can', async () => {
  let locked = 0, free = 0;
  for (const w of data.weapons.filter((_, i) => i % 9 === 0)) {
    let b; try { b = await optimize(data, w.id, { mode: 'ergo' }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
    const pieces = [...new Set(b.parts.map((p) => p.id))], locks = await findLocks(data, w.id, { mode: 'ergo' }, pieces);
    for (const id of pieces) { assert.equal(await works(data, w.id, { mode: 'ergo', banned: [id] }), !locks[id], `${w.name}: ${data.mods[id].name}`); if (locks[id]) locked++; else free++; }
  }
  assert.ok(locked > 5 && free > 80, `${locked} locked, ${free} not`);
});
