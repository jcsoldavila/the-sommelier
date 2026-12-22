// Vetar una pieza la veta en todos sus colores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { variantsOf } from '../src/core/variants.js';
import { optimize } from '../src/core/optimizer.js';
import { findLocks } from '../src/core/locks.js';

const named = (name) => Object.values(data.mods).find((m) => m.name === name) ?? assert.fail(`falta ${name}`);
const group = (name) => (variantsOf(data).get(named(name).id) ?? []).map((id) => data.mods[id].name).sort();

test('junta los colores de la misma pieza y nada más', () => {
  const moe = ['Black', 'FDE', 'Foliage Green', 'Olive Drab', 'Stealth Grey'].map((c) => `AR-15 Magpul MOE Carbine stock (${c})`);
  assert.deepEqual(group(moe[1]), moe);
  // Sin color en el nombre también cuenta.
  assert.deepEqual(group('Stark SE-5 Express Forward foregrip'), ['Stark SE-5 Express Forward foregrip', 'Stark SE-5 Express Forward foregrip (FDE)']);
  // Aunque los datos cambien un poco entre colores.
  assert.deepEqual(group('MDR BLK LBL ALX Bipod 16 handguard (Black)'), ['Black', 'FDE'].map((c) => `MDR BLK LBL ALX Bipod 16 handguard (${c})`));
  // Otro montaje u otro sistema es otra pieza.
  for (const name of ['OKP-7 reflex sight (Dovetail)', 'NL545 (DI) 5.45x39 upper receiver']) assert.deepEqual(group(name), [], name);
  // Si un parche trae paréntesis que no son colores, esto lo va a mostrar: hoy sólo una pieza cambia sus stats principales.
  const uneven = new Set();
  for (const [id, ids] of variantsOf(data)) {
    assert.ok(ids.includes(id) && ids.length > 1);
    if (ids.some((x) => ['ergo', 'recoil'].some((k) => data.mods[x][k] !== data.mods[id][k]))) uneven.add(data.mods[id].name.replace(/ \(.*/, ''));
  }
  assert.deepEqual([...uneven], ['MDR BLK LBL ALX Bipod 16 handguard']);
});

test('una build sin la pieza vetada tampoco la trae en otro color', async () => {
  let seen = 0;
  for (const name of ['Colt M4A1', 'Kalashnikov AK-74N', 'HK MP5 9x19']) for (const mode of ['ergo', 'recoil']) {
    const id = weapon(name).id, all = variantsOf(data);
    for (const p of (await optimize(data, id, { mode })).parts.filter((x) => all.has(x.id))) {
      let b; try { b = await optimize(data, id, { mode, banned: [p.id] }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
      assert.ok(!b.parts.some((x) => all.get(p.id).includes(x.id)), `${name} ${mode}: ${p.name}`);
      seen++;
    }
  }
  assert.ok(seen > 5, `${seen}`);
});

test('si se fijó un color a mano, vetar otro no lo saca', async () => {
  const M4 = weapon('Colt M4A1').id, [fde, black] = ['FDE', 'Black'].map((c) => named(`AR-15 Magpul MOE Carbine stock (${c})`).id);
  const b = await optimize(data, M4, { mode: 'ergo', banned: [fde], pinned: [black] });
  assert.ok(b.parts.some((p) => p.id === black) && !b.parts.some((p) => p.id === fde));
});

test('una pieza que sólo se puede cambiar por otro color es la única opción', async () => {
  let found = 0;
  for (const w of data.weapons.filter((_, i) => i % 6 === 0)) {
    let b; try { b = await optimize(data, w.id, { mode: 'ergo' }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
    const pieces = b.parts.map((p) => p.id).filter((id) => variantsOf(data).has(id)), locks = await findLocks(data, w.id, { mode: 'ergo' }, pieces);
    for (const id of new Set(pieces)) {
      const free = await optimize(data, w.id, { mode: 'ergo', banned: variantsOf(data).get(id) }).then(() => true, () => false);
      assert.equal(Boolean(locks[id]), !free, `${w.name}: ${data.mods[id].name}`);
      found++;
    }
  }
  assert.ok(found > 10, `${found}`);
});
