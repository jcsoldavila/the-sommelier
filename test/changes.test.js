// La lista de cambios lleva exactamente de una build a la otra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { compare, snapshot } from '../public/changes.js';

const p = (id, slot, parent = 'arma') => ({ id, name: id, slot, parent, depth: 1 });

test('reemplazos, agregados, sacados y movidos', () => {
  const before = [p('caño A', 'barrel'), p('bocacha', 'muzzle', 'caño A'), p('grip', 'foregrip'), p('mira', 'scope')];
  const after = [p('caño B', 'barrel'), p('bocacha', 'muzzle', 'caño B'), p('montaje', 'mount'), p('mira', 'scope', 'montaje')];
  const c = compare(before, after);
  assert.deepEqual(c.swaps.map((s) => [s.out.id, s.in.id]), [['caño A', 'caño B']]);
  assert.deepEqual(c.removed.map((x) => x.id), ['grip']);
  assert.deepEqual(c.added.map((x) => x.id), ['montaje']);
  assert.deepEqual(c.moved.map((x) => x.part.id), ['bocacha', 'mira']);
  assert.deepEqual(c.buy.map((x) => x.id), ['caño B', 'montaje']);
  const none = compare(before, before);
  assert.equal(none.swaps.length + none.removed.length + none.added.length + none.moved.length, 0);
});

test('al vetar cada pieza de una build real, aplicar los cambios da la build nueva', async () => {
  const ids = (list) => list.map((x) => x.id).sort();
  let collateral = 0;
  for (const name of ['Colt M4A1', 'Kalashnikov AK-74N', 'HK MP5 9x19']) {
    const w = weapon(name), before = await optimize(data, w.id, { mode: 'recoil' });
    for (const part of before.parts) {
      let after;
      try { after = await optimize(data, w.id, { mode: 'recoil', banned: [part.id] }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
      const c = compare(snapshot(before).parts, after.parts);
      assert.ok([...c.swaps.map((s) => s.out), ...c.removed].some((x) => x.id === part.id), `${name}: falta sacar ${part.name}`);
      const left = ids(before.parts);
      for (const x of [...c.swaps.map((s) => s.out), ...c.removed]) left.splice(left.indexOf(x.id), 1);
      assert.deepEqual([...left, ...ids(c.buy)].sort(), ids(after.parts), `${name} sin ${part.name}`);
      if (c.buy.length > 1) collateral++;
    }
  }
  assert.ok(collateral > 0, 'ningún caso cambió otra pieza de rebote');
});
