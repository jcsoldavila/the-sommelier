// The list of changes leads exactly from one build to the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { compare, snapshot } from '../public/changes.js';

const p = (id, slot, parent = 'weapon') => ({ id, name: id, slot, parent, depth: 1 });

test('swapped, added, removed and moved parts', () => {
  const before = [p('barrel A', 'barrel'), p('brake', 'muzzle', 'barrel A'), p('grip', 'foregrip'), p('sight', 'scope')];
  const after = [p('barrel B', 'barrel'), p('brake', 'muzzle', 'barrel B'), p('mount', 'mount'), p('sight', 'scope', 'mount')];
  const c = compare(before, after);
  assert.deepEqual(c.swaps.map((s) => [s.out.id, s.in.id]), [['barrel A', 'barrel B']]);
  assert.deepEqual(c.removed.map((x) => x.id), ['grip']);
  assert.deepEqual(c.added.map((x) => x.id), ['mount']);
  assert.deepEqual(c.moved.map((x) => x.part.id), ['brake', 'sight']);
  assert.deepEqual(c.buy.map((x) => x.id), ['barrel B', 'mount']);
  const none = compare(before, before);
  assert.equal(none.swaps.length + none.removed.length + none.added.length + none.moved.length, 0);
});

test('after banning each part of a real build, applying the changes gives the new build', async () => {
  const ids = (list) => list.map((x) => x.id).sort();
  let collateral = 0;
  for (const name of ['Colt M4A1', 'Kalashnikov AK-74N', 'HK MP5 9x19']) {
    const w = weapon(name), before = await optimize(data, w.id, { mode: 'recoil' });
    for (const part of before.parts) {
      let after;
      try { after = await optimize(data, w.id, { mode: 'recoil', banned: [part.id] }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
      const c = compare(snapshot(before).parts, after.parts);
      assert.ok([...c.swaps.map((s) => s.out), ...c.removed].some((x) => x.id === part.id), `${name}: does not remove ${part.name}`);
      const left = ids(before.parts);
      for (const x of [...c.swaps.map((s) => s.out), ...c.removed]) left.splice(left.indexOf(x.id), 1);
      assert.deepEqual([...left, ...ids(c.buy)].sort(), ids(after.parts), `${name} without ${part.name}`);
      if (c.buy.length > 1) collateral++;
    }
  }
  assert.ok(collateral > 0, 'no case changed another part as a consequence');
});
