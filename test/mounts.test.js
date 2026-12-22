// Mounts for magnified sights are used only with one on them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon, enumerate, randomArsenal } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { forScope } from '../src/core/problem.js';
import { statsOf, violations } from '../src/core/evaluate.js';

/** Mounts for magnified sights left without a sight. */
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

test('recognizes rings and bases, not rails or iron sights', () => {
  const is = (name) => { const m = Object.values(data.mods).find((x) => x.name === name); return m.slots.some((s) => forScope(data, m, s)); };
  for (const name of ['Geissele Super Precision 30mm ring scope mount', 'Nightforce Magmount 34mm ring scope mount', 'Trijicon TA51 sight mount']) assert.ok(is(name), name);
  for (const name of ['LaRue LT101 QD Tactical Picatinny Riser mount', 'SAG AK dovetail sidemount', 'AR-15 rear sight carry handle']) assert.ok(!is(name), name);
});

test('400 random arsenals: the best build among those that follow the rule', async () => {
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
      assert.equal(Boolean(got), good.length > 0, `seed ${seed}`);
      if (!got) continue;
      assert.deepEqual(misused(d, got.build), [], `seed ${seed}`);
      const want = best(good), mine = key(got.build);
      assert.ok(mine.every((x, i) => Math.abs(x - want[i]) < 1e-4), `seed ${seed} ${mode}: [${mine}] against [${want}]`);
      if (want.some((x, i) => Math.abs(x - best(legal)[i]) > 1e-6)) changed++;
      checked++;
    }
  }
  assert.ok(checked > 400 && changed > 15, `${checked} compared, ${changed} with another answer`);
});

test('on real weapons no mount is ever left without its sight, and there is always a build', async () => {
  let before = 0;
  for (const w of data.weapons.filter((_, i) => i % 8 === 0)) for (const optic of ['any', 'zoom:1']) {
    const free = await attempt(data, w.id, { mode: 'ergo', optic, mountsNeedScope: false }), b = await attempt(data, w.id, { mode: 'ergo', optic });
    assert.equal(Boolean(b), Boolean(free), w.name);
    if (!b) continue;
    before += misused(data, free.build).length;
    assert.deepEqual(misused(data, b.build), [], w.name);
    assert.ok(free.stats.usefulErgo >= b.stats.usefulErgo - 1e-6, w.name);
  }
  assert.ok(before > 0, 'without the rule it happened');
});

test('with a magnified sight the mounts are still used, and pinning one by hand still counts', async () => {
  const id = weapon('Colt M4A1').id, rings = Object.values(data.mods).find((m) => m.name === 'Geissele Super Precision 30mm ring scope mount');
  const zoomed = await optimize(data, id, { mode: 'ergo', optic: 'zoom:1-6' });
  assert.deepEqual(misused(data, zoomed.build), []);
  const forced = await optimize(data, id, { mode: 'ergo', optic: 'zoom:1', pinned: [rings.id] });
  assert.ok(forced.parts.some((p) => p.id === rings.id));
});
