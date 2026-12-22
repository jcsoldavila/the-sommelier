// Con un arma ya armada se cambia lo menos posible: contra la fuerza bruta y en armas reales.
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

/** Piezas de una build enumerada, con el lugar por nombre, como las guarda la app. */
const partsOf = (d, build) => flatten(build).slice(1).map((p) => ({ id: p.id, parent: p.parent, slot: (p.parent === build.item ? d.weapons[0] : d.mods[p.parent]).slots.find((s) => s.id === p.slotId).name }));

/** Cuánto cambia: 2 por pieza perdida que se podía conservar, 1 por lugar que antes no se usaba. */
function change(keep, parts, banned) {
  const lost = excess(countBy(keep.filter((p) => !banned.includes(p.id)), (p) => p.id), countBy(parts, (p) => p.id));
  return 2 * lost + excess(countBy(parts, (p) => kindOf(p.slot)), countBy(keep, (p) => kindOf(p.slot)));
}

test('300 arsenales aleatorios: el cambio es el más chico y, entre esos, el mejor', async () => {
  let checked = 0, impossible = 0, bought = 0;
  for (let seed = 5000; seed < 5300; seed++) {
    const d = randomArsenal(seed);
    // Nombres de lugar variados, para que "mismo tipo de lugar" signifique algo.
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
      const label = `semilla ${seed} ${mode}`;
      if (!options.length) { assert.equal(got, null, label); impossible++; continue; }
      assert.ok(got, `${label}: había solución`);
      assert.deepEqual(violations(d, got.build), [], label);
      const least = Math.min(...options.map((b) => change(keep, b.parts, banned)));
      assert.equal(change(keep, got.parts, banned), least, `${label}: cambio`);
      const useful = (s) => Math.max(0, Math.min(s.ergo, 100)), key = (s) => (mode === 'ergo' ? [-useful(s), s.recoilMod] : [s.recoilMod, -useful(s)]);
      const best = options.filter((b) => change(keep, b.parts, banned) === least).map((b) => key(b.s)).sort((a, b) => (Math.abs(a[0] - b[0]) > EPS ? a[0] - b[0] : a[1] - b[1]))[0];
      assert.ok(key(got.stats).every((x, i) => Math.abs(x - best[i]) < 1e-4), `${label}: stats [${key(got.stats)}], esperado [${best}]`);
      bought += compare(keep, got.parts).buy.length;
      checked++;
    }
  }
  assert.ok(checked > 200 && impossible > 0 && bought > 50, `${checked} comparados, ${impossible} imposibles, ${bought} piezas nuevas`);
});

const M4 = weapon('Colt M4A1').id;

test('sin cambios pedidos devuelve la misma build, cada pieza en su lugar', async () => {
  for (const name of ['Colt M4A1', 'Kalashnikov AK-74N', 'HK MP5 9x19', 'Springfield Armory M1A']) for (const mode of ['ergo', 'recoil', 'balanced']) {
    const id = weapon(name).id, keep = snapshot(await optimize(data, id, { mode })).parts, c = compare(keep, (await optimize(data, id, { mode, keep })).parts);
    assert.deepEqual([c.swaps, c.removed, c.added, c.moved].map((x) => x.length), [0, 0, 0, 0], `${name} ${mode}`);
  }
});

test('vetar piezas de una M4 y una M1A toca menos que rehacerla', async () => {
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
    assert.ok(few < many, `${name}: ${few} contra ${many}`);
  }
});

test('lo que ya tenés vale aunque no se venda, y el presupuesto cuenta sólo lo nuevo', async () => {
  const keep = snapshot(await optimize(data, M4, { mode: 'recoil' })).parts;
  assert.ok(keep.some((p) => !data.mods[p.id].offers.length && data.mods[p.id].flea == null), 'hay una pieza que no se vende');
  const same = await optimize(data, M4, { mode: 'recoil', keep, pricedOnly: true });
  assert.equal(compare(keep, same.parts).buy.length, 0);
  const banned = [keep.find((p) => p.slot === 'mod_barrel').id];
  for (const budget of [60_000, 200_000]) {
    const b = await optimize(data, M4, { mode: 'recoil', keep, banned, budget }), { buy } = compare(keep, b.parts);
    assert.ok(buy.length > 0 && buy.every((p) => p.offer));
    assert.ok(buy.reduce((s, p) => s + p.offer.price, 0) <= budget);
  }
});

test('un filtro nuevo también cambia lo mínimo', async () => {
  const keep = snapshot(await optimize(data, M4, { mode: 'recoil', suppressor: 'no' })).parts;
  const b = await optimize(data, M4, { mode: 'recoil', keep, suppressor: 'yes' });
  assert.ok(b.parts.some((p) => p.tags.includes('suppressor')));
  assert.ok(compare(keep, b.parts).buy.length <= 2);
});
