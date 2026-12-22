// Laser and flashlight: by function or a specific model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { violations } from '../src/core/evaluate.js';
import { reachable } from '../src/core/problem.js';

const AK = weapon('Kalashnikov AK-74N').id, M4 = weapon('Colt M4A1').id;
const run = async (id, o) => { const r = await optimize(data, id, o); assert.deepEqual(violations(data, r.build), []); return r; };

const tacticals = (r) => r.parts.filter((p) => p.tags.includes('tactical'));
test('laser and flashlight: by exact function it picks the best one, and a specific model brings its mount', async () => {
  const own = reachable(data, weapon('Kalashnikov AK-74N')).filter((m) => m.tags.includes('tactical'));
  const sets = [...new Set(own.map((m) => m.functions.join('-')))];
  assert.equal(sets.length, 7);
  for (const set of sets) {
    const best = await run(AK, { mode: 'ergo', tactical: `with:${set}`, ergoCap: false });
    assert.ok(tacticals(best).some((p) => p.functions.join('-') === set), set);
    for (const m of own.filter((x) => x.functions.join('-') === set)) {
      const one = await run(AK, { mode: 'ergo', tactical: m.id, ergoCap: false });
      assert.ok(tacticals(one).some((p) => p.id === m.id), m.name);
      assert.ok(one.stats.ergo <= best.stats.ergo, `${m.name} beats the one chosen for ${set}`);
    }
  }
  const all = await run(M4, { mode: 'recoil', optic: 'zoom:1-4', suppressor: 'yes', capacity: 30, tactical: 'with:light-laser-irLight-irLaser' });
  assert.equal(tacticals(all).length, 1);
  assert.ok(tacticals(all)[0].name.includes('DBAL-PL'));
  // "At least those functions": the best among all that have them, even if they bring more.
  for (const want of [['light'], ['laser', 'irLaser'], ['light', 'irLight'], []]) {
    const some = await run(AK, { mode: 'ergo', tactical: `has:${want.join('-')}`, ergoCap: false });
    assert.ok(tacticals(some).some((p) => want.every((f) => p.functions.includes(f))), want.join());
    for (const set of sets.filter((s) => want.every((f) => s.split('-').includes(f)))) assert.ok((await run(AK, { mode: 'ergo', tactical: `with:${set}`, ergoCap: false })).stats.ergo <= some.stats.ergo, `${set} supera a ${want}`);
  }
  await assert.rejects(optimize(data, M4, { tactical: 'with:laser-irLaser' }), { code: 'infeasible', message: /laser \+ IR laser/ });
});

test('if the sight and the laser compete for the same mount, it explains it', async () => {
  const id = weapon('MTs-255-12').id, tactical = 'with:laser-irLight-irLaser';
  for (const engine of ['auto', 'milp']) await assert.rejects(optimize(data, id, { tactical, engine }), { code: 'infeasible', message: /don't all fit.*sight; device with laser/ });
  assert.equal(tacticals(await run(id, { tactical, optic: 'none' })).length, 1);
});
