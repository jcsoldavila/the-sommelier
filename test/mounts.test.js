// Los montajes para miras con aumento se usan sólo con una puesta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon, enumerate, randomArsenal } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { forScope } from '../src/core/problem.js';
import { statsOf, violations } from '../src/core/evaluate.js';

/** Montajes para miras con aumento que quedaron sin mira. */
function misused(d, build) {
  const out = [];
  (function walk(node) {
    const owner = d.mods[node.item];
    if (owner) for (const s of owner.slots) if (forScope(d, owner, s) && !node.slots[s.id]) out.push(owner.id);
    Object.values(node.slots).forEach(walk);
  })(build);
  return out;
}
const attempt = (d, id, o) => optimize(d, id, o).catch((e) => { if (e.code !== 'infeasible') throw e; return null; });

test('reconoce anillas y bases, no rieles ni miras de hierro', () => {
  const is = (name) => { const m = Object.values(data.mods).find((x) => x.name === name); return m.slots.some((s) => forScope(data, m, s)); };
  for (const name of ['Geissele Super Precision 30mm ring scope mount', 'Nightforce Magmount 34mm ring scope mount', 'Trijicon TA51 sight mount']) assert.ok(is(name), name);
  for (const name of ['LaRue LT101 QD Tactical Picatinny Riser mount', 'SAG AK dovetail sidemount', 'AR-15 rear sight carry handle']) assert.ok(!is(name), name);
});

test('400 arsenales aleatorios: la mejor build entre las que respetan la regla', async () => {
  let changed = 0, checked = 0;
  for (let seed = 20_000; seed < 20_400; seed++) {
    const d = randomArsenal(seed);
    Object.values(d.mods).forEach((m, i) => { m.category = 'Mount'; if (m.tags.includes('optic')) Object.assign(m, { zoom: (seed + i) % 3 ? [4] : [1], sightType: 'normal' }); });
    const every = enumerate(d, 'w', 20_000);
    if (!every) continue;
    const legal = every.filter((b) => !violations(d, b).length), good = legal.filter((b) => !misused(d, b).length);
    for (const mode of ['ergo', 'recoil']) {
      const key = (b) => { const s = statsOf(d, b), e = Math.max(0, Math.min(s.ergo, 100)); return mode === 'ergo' ? [-e, s.recoilMod] : [s.recoilMod, -e]; };
      const best = (l) => l.map(key).sort((a, b) => (Math.abs(a[0] - b[0]) > 1e-6 ? a[0] - b[0] : a[1] - b[1]))[0];
      const got = await attempt(d, 'w', { mode, magazine: false, optic: 'none' });
      assert.equal(Boolean(got), good.length > 0, `semilla ${seed}`);
      if (!got) continue;
      assert.deepEqual(misused(d, got.build), [], `semilla ${seed}`);
      const want = best(good), mine = key(got.build);
      assert.ok(mine.every((x, i) => Math.abs(x - want[i]) < 1e-4), `semilla ${seed} ${mode}: [${mine}] contra [${want}]`);
      if (want.some((x, i) => Math.abs(x - best(legal)[i]) > 1e-6)) changed++;
      checked++;
    }
  }
  assert.ok(checked > 400 && changed > 15, `${checked} comparados, ${changed} con otra respuesta`);
});

test('en armas reales nunca queda un montaje sin su mira, y siempre hay build', async () => {
  let before = 0;
  for (const w of data.weapons.filter((_, i) => i % 8 === 0)) for (const optic of ['any', 'zoom:1']) {
    const free = await attempt(data, w.id, { mode: 'ergo', optic, mountsNeedScope: false }), b = await attempt(data, w.id, { mode: 'ergo', optic });
    assert.equal(Boolean(b), Boolean(free), w.name);
    if (!b) continue;
    before += misused(data, free.build).length;
    assert.deepEqual(misused(data, b.build), [], w.name);
    assert.ok(free.stats.usefulErgo >= b.stats.usefulErgo - 1e-6, w.name);
  }
  assert.ok(before > 0, 'sin la regla pasaba');
});

test('con mira con aumento los montajes se siguen usando, y fijar uno a mano vale igual', async () => {
  const id = weapon('Colt M4A1').id, rings = Object.values(data.mods).find((m) => m.name === 'Geissele Super Precision 30mm ring scope mount');
  const zoomed = await optimize(data, id, { mode: 'ergo', optic: 'zoom:1-6' });
  assert.deepEqual(misused(data, zoomed.build), []);
  const forced = await optimize(data, id, { mode: 'ergo', optic: 'zoom:1', pinned: [rings.id] });
  assert.ok(forced.parts.some((p) => p.id === rings.id));
});
