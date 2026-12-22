// Sights: by zoom, by type or a specific one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { violations } from '../src/core/evaluate.js';
import { reachable } from '../src/core/problem.js';

const AK = weapon('Kalashnikov AK-74N').id, M4 = weapon('Colt M4A1').id;
const run = async (id, o) => { const r = await optimize(data, id, o); assert.deepEqual(violations(data, r.build), []); return r; };

const optics = (r) => r.parts.filter((p) => p.tags.includes('optic'));
test('sight by zoom: it uses that exact combination and picks the best one', async () => {
  const sights = reachable(data, weapon('Colt M4A1')).filter((m) => m.tags.includes('optic'));
  for (const zoom of ['1', '4', '1-4', '1-6', '3-24']) {
    const best = await run(M4, { mode: 'ergo', optic: `zoom:${zoom}`, ergoCap: false });
    assert.ok(optics(best).length && optics(best).every((p) => p.zoom.join('-') === zoom), zoom);
    // No specific sight of that zoom beats it.
    for (const m of sights.filter((s) => s.zoom.join('-') === zoom)) {
      const one = await run(M4, { mode: 'ergo', optic: m.id, ergoCap: false });
      assert.ok(one.stats.ergo <= best.stats.ergo, `${m.name} beats the one chosen for ${zoom}`);
    }
  }
});

test('specific sight: it adds any mount needed by itself', async () => {
  const pso = Object.values(data.mods).find((m) => m.name.includes('PSO-1M2 4x24')), acog = Object.values(data.mods).find((m) => m.name.includes('TA02 4x32'));
  for (const mode of ['ergo', 'recoil', 'balanced']) {
    for (const [gun, sight] of [[AK, acog], [M4, acog], [AK, pso]]) {
      const r = await run(gun, { mode, optic: sight.id });
      assert.deepEqual(optics(r).map((p) => p.id), [sight.id]);
    }
  }
  const r = await run(AK, { mode: 'recoil', optic: acog.id });
  const holder = r.parts.find((p) => p.id === optics(r)[0].parent);
  assert.ok(holder && holder.id !== AK, 'the ACOG does not fit directly on the AK');
  await assert.rejects(optimize(data, M4, { optic: pso.id }), { code: 'infeasible', message: /PSO-1M2/ });
});

test('a single sight, unless another one is pinned by hand', async () => {
  const AK104 = weapon('Kalashnikov AK-104').id;
  for (const optic of ['any', 'magnified', 'zoom:1']) for (const mode of ['ergo', 'recoil', 'balanced']) {
    for (const id of [AK104, AK]) assert.equal(optics(await run(id, { mode, optic })).length, 1, `${optic} ${mode}`);
  }
  const dot = Object.values(data.mods).find((m) => m.name === 'Trijicon RMR reflex sight');
  const both = optics(await run(M4, { mode: 'ergo', optic: 'magnified', pinned: [dot.id] }));
  assert.ok(both.some((p) => p.id === dot.id) && both.some((p) => p.tags.includes('magnified')));
});

test('sight type: normal, thermal or night vision, combined with the zoom', async () => {
  for (const [sightType, optic] of [['normal', 'any'], ['thermal', 'any'], ['night', 'any'], ['thermal', 'magnified'], ['thermal', 'zoom:1'], ['night', 'zoom:3.5'], ['normal', 'zoom:3.5']]) {
    for (const mode of ['ergo', 'recoil']) {
      const [sight, ...more] = optics(await run(AK, { mode, sightType, optic }));
      assert.ok(sight && !more.length, `${sightType} ${optic}`);
      assert.equal(data.mods[sight.id].sightType, sightType);
      if (optic.startsWith('zoom:')) assert.equal(`zoom:${sight.zoom.join('-')}`, optic);
    }
  }
  // The sight chosen by name overrides the type, and without a required sight the type still filters.
  const acog = Object.values(data.mods).find((m) => m.name.includes('TA02 4x32'));
  assert.equal(optics(await run(AK, { optic: acog.id, sightType: 'night' }))[0].id, acog.id);
  assert.ok(optics(await run(AK, { mode: 'recoil', optic: 'none', sightType: 'normal' })).every((p) => data.mods[p.id].sightType === 'normal'));
  await assert.rejects(optimize(data, AK, { sightType: 'night', optic: 'zoom:4' }), { code: 'infeasible', message: /night vision 4x sight/ });
});

test('a sight mounted on another one also brings the one below', async () => {
  const rv = Object.values(data.mods).find((m) => m.name.includes('Hensoldt RV'));
  const r = await run(weapon('HK G36 5.56x45').id, { mode: 'recoil', optic: rv.id });
  assert.ok(optics(r).length === 2 && optics(r).some((p) => p.id === rv.id));
});
