// With an already assembled weapon as little as possible is changed: against brute force and on real weapons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon, enumerate, randomArsenal } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { kindOf } from '../src/core/problem.js';
import { flatten, violations, statsOf } from '../src/core/evaluate.js';
import { compare, snapshot } from '../public/changes.js';

const EPS = 1e-6;
const countBy = (list, f) => list.reduce((m, x) => m.set(f(x), (m.get(f(x)) ?? 0) + 1), new Map());
const excess = (a, b) => [...a].reduce((sum, [k, n]) => sum + Math.max(0, n - (b.get(k) ?? 0)), 0);

/** Parts of an enumerated build, with the place by name, as the app stores them. */
const partsOf = (d, build) => flatten(build).slice(1).map((p) => ({ id: p.id, parent: p.parent, slot: (p.parent === build.item ? d.weapons[0] : d.mods[p.parent]).slots.find((s) => s.id === p.slotId).name }));

/** How much changes: 2 per lost part that could have been kept, 1 per place that was not used before. */
function change(keep, parts, banned) {
  const lost = excess(countBy(keep.filter((p) => !banned.includes(p.id)), (p) => p.id), countBy(parts, (p) => p.id));
  return 2 * lost + excess(countBy(parts, (p) => kindOf(p.slot)), countBy(keep, (p) => kindOf(p.slot)));
}

test('300 random arsenals: the change is the smallest one and, among those, the best', async () => {
  let checked = 0, impossible = 0, bought = 0;
  for (let seed = 5000; seed < 5300; seed++) {
    const d = randomArsenal(seed);
    // Varied place names, so "same kind of place" means something.
    let k = 0;
    for (const o of [...d.weapons, ...Object.values(d.mods)]) for (const s of o.slots) if (s.name === 'mod') s.name = `mod_${'abc'[k++ % 3]}_00${k}`;
    const every = enumerate(d, 'w', 20_000);
    if (!every) continue;
    const legal = every.filter((b) => !violations(d, b).length).map((b) => ({ parts: partsOf(d, b), s: statsOf(d, b) }));
    const base = { magazine: false, optic: 'none' };
    for (const mode of ['ergo', 'recoil']) {
      let own;
      try { own = await optimize(d, 'w', { ...base, mode }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
      const keep = snapshot(own).parts;
      if (!keep.length) continue;
      const banned = [keep[seed % keep.length].id];
      const options = legal.filter((b) => !b.parts.some((p) => banned.includes(p.id)));
      let got = null;
      try { got = await optimize(d, 'w', { ...base, mode, keep, banned }); } catch (e) { if (e.code !== 'infeasible') throw e; }
      const label = `seed ${seed} ${mode}`;
      if (!options.length) { assert.equal(got, null, label); impossible++; continue; }
      assert.ok(got, `${label}: there was a solution`);
      assert.deepEqual(violations(d, got.build), [], label);
      const least = Math.min(...options.map((b) => change(keep, b.parts, banned)));
      assert.equal(change(keep, got.parts, banned), least, `${label}: change`);
      const useful = (s) => Math.max(0, Math.min(s.ergo, 100)), key = (s) => (mode === 'ergo' ? [-useful(s), s.recoilMod] : [s.recoilMod, -useful(s)]);
      const best = options.filter((b) => change(keep, b.parts, banned) === least).map((b) => key(b.s)).sort((a, b) => (Math.abs(a[0] - b[0]) > EPS ? a[0] - b[0] : a[1] - b[1]))[0];
      assert.ok(key(got.stats).every((x, i) => Math.abs(x - best[i]) < 1e-4), `${label}: stats [${key(got.stats)}], expected [${best}]`);
      bought += compare(keep, got.parts).buy.length;
      checked++;
    }
  }
  assert.ok(checked > 200 && impossible > 0 && bought > 50, `${checked} compared, ${impossible} impossible, ${bought} new parts`);
});

const M4 = weapon('Colt M4A1').id;

test('with no changes requested it returns the same build, each part in its place', async () => {
  for (const name of ['Colt M4A1', 'Kalashnikov AK-74N', 'HK MP5 9x19', 'Springfield Armory M1A']) for (const mode of ['ergo', 'recoil', 'balanced']) {
    const id = weapon(name).id, keep = snapshot(await optimize(data, id, { mode })).parts, c = compare(keep, (await optimize(data, id, { mode, keep })).parts);
    assert.deepEqual([c.swaps, c.removed, c.added, c.moved].map((x) => x.length), [0, 0, 0, 0], `${name} ${mode}`);
  }
});

test('banning parts of an M4 and an M1A touches less than redoing it', async () => {
  for (const name of ['Colt M4A1', 'Springfield Armory M1A']) {
    const id = weapon(name).id, keep = snapshot(await optimize(data, id, { mode: 'ergo' })).parts;
    let few = 0, many = 0;
    for (const p of keep) {
      const o = { mode: 'ergo', banned: [p.id] };
      let full; try { full = await optimize(data, id, o); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
      const near = await optimize(data, id, { ...o, keep });
      assert.deepEqual(violations(data, near.build), [], p.name);
      assert.ok(near.stats.usefulErgo <= full.stats.usefulErgo + EPS, p.name);
      few += compare(keep, near.parts).buy.length; many += compare(keep, full.parts).buy.length;
    }
    assert.ok(few < many, `${name}: ${few} against ${many}`);
  }
});

test('what you already have counts even if it is not sold, and the budget covers only the new parts', async () => {
  const keep = snapshot(await optimize(data, M4, { mode: 'recoil' })).parts;
  assert.ok(keep.some((p) => !data.mods[p.id].offers.length && data.mods[p.id].flea == null), 'there is a part that is not sold');
  const same = await optimize(data, M4, { mode: 'recoil', keep, pricedOnly: true });
  assert.equal(compare(keep, same.parts).buy.length, 0);
  const banned = [keep.find((p) => p.slot === 'mod_barrel').id];
  for (const budget of [60_000, 200_000]) {
    const b = await optimize(data, M4, { mode: 'recoil', keep, banned, budget }), { buy } = compare(keep, b.parts);
    assert.ok(buy.length > 0 && buy.every((p) => p.offer));
    assert.ok(buy.reduce((s, p) => s + p.offer.price, 0) <= budget);
  }
});

test('a new filter also changes as little as possible', async () => {
  const keep = snapshot(await optimize(data, M4, { mode: 'recoil', suppressor: 'no' })).parts;
  const b = await optimize(data, M4, { mode: 'recoil', keep, suppressor: 'yes' });
  assert.ok(b.parts.some((p) => p.tags.includes('suppressor')));
  assert.ok(compare(keep, b.parts).buy.length <= 2);
});
