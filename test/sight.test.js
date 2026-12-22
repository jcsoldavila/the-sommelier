// La mira va sobre el dustcover, y sobre el cañón o el guardamanos sólo como última opción.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize, possible, frontier } from '../src/core/optimizer.js';
import { hasFrontOptic, isRedDot } from '../src/core/sight.js';
import { violations } from '../src/core/evaluate.js';

test('en todas las armas la mira va arriba, salvo que sólo entre adelante', async () => {
  let checked = 0;
  const front = [];
  for (const w of data.weapons) {
    const r = await optimize(data, w.id, { mode: 'ergo' });
    assert.deepEqual(violations(data, r.build), [], w.name);
    if (hasFrontOptic(data, r.build)) { front.push(w.short); assert.match(r.warnings.at(-1), /sólo entra sobre el cañón o el guardamanos/); } else checked++;
  }
  assert.ok(checked > 140 && front.includes('PKM') && front.length < 15, `${checked} arriba; adelante: ${front}`);
});

test('la AS VAL MOD.4 no la lleva en el guardamanos, y sin la regla sí', async () => {
  const id = weapon('AS VAL MOD.4').id, o = { mode: 'ergo' };
  const top = await optimize(data, id, o), free = await optimize(data, id, { ...o, opticOnTop: false });
  assert.deepEqual([hasFrontOptic(data, top.build), hasFrontOptic(data, free.build)], [false, true]);
  assert.ok(top.warnings.every((t) => !/mira/.test(t)));
});

test('si con los filtros sólo queda adelante, va ahí y avisa', async () => {
  const w = weapon('AS VAL MOD.4'), o = { mode: 'ergo', optic: 'zoom:1' };
  // Sin nada que sostenga una mira arriba.
  const banned = w.slots.filter((s) => /mount|scope/.test(s.name)).flatMap((s) => s.allowed);
  const r = await optimize(data, w.id, { ...o, banned });
  assert.ok(hasFrontOptic(data, r.build));
  assert.match(r.warnings.at(-1), /Con lo que pediste no hay forma/);
  assert.ok(await possible(data, w.id, { ...o, banned }));
  assert.ok((await frontier(data, w.id, { ...o, banned }, 4)).points.length);
});

const TWO = { mode: 'recoil', optic: 'zoom:1-6', secondSight: true };
const optics = (r) => r.parts.filter((p) => data.mods[p.id].tags.includes('optic')).map((p) => data.mods[p.id]);

test('con segunda mira van una con aumento y un punto rojo, y la de aumento nunca de costado ni adelante sin avisar', async () => {
  let both = 0, side = 0;
  for (const w of data.weapons) {
    let r;
    try { r = await optimize(data, w.id, TWO); } catch (e) { assert.equal(e.code, 'infeasible', w.name); continue; }
    assert.deepEqual(violations(data, r.build), [], w.name);
    const list = optics(r), said = r.warnings.join(' ');
    assert.equal(list.filter((m) => m.zoom.join() === '1,6').length, 1, w.name);
    assert.equal(list.filter(isRedDot).length, /va sin él/.test(said) ? 0 : 1, `${w.name}: ${said}`);
    if (list.length < 2) continue;
    both++;
    assert.equal(hasFrontOptic(data, r.build, true), /sobre el cañón o el guardamanos/.test(said), w.name);
    const canted = r.parts.filter((p) => /MPR45/.test(p.name));
    side += canted.length > 0;
  }
  assert.ok(both > 90 && side >= 5, `${both} con las dos, ${side} de costado`);
});

test('la segunda mira sólo cuenta junto a una con aumento, y no mejora el resultado de la nada', async () => {
  const id = weapon('Colt M4A1').id;
  for (const optic of ['any', 'none', 'zoom:1']) assert.deepEqual((await optimize(data, id, { ...TWO, optic })).parts, (await optimize(data, id, { ...TWO, optic, secondSight: false })).parts, optic);
  const two = await optimize(data, id, TWO), one = await optimize(data, id, { ...TWO, secondSight: false });
  assert.deepEqual([optics(two).length, optics(one).length], [2, 1]);
  assert.ok(two.stats.recoilMod >= one.stats.recoilMod - 1e-9);
  assert.ok((await frontier(data, id, TWO, 4)).points.length);
});

test('un arma tuya con la mira adelante la conserva', async () => {
  const id = weapon('AS VAL MOD.4').id, mine = await optimize(data, id, { mode: 'ergo', opticOnTop: false });
  const keep = mine.parts.map(({ id, parent, slot }) => ({ id, parent, slot })), r = await optimize(data, id, { mode: 'ergo', keep });
  assert.deepEqual(r.parts.map((p) => p.id).sort(), keep.map((p) => p.id).sort());
  assert.equal(r.warnings.length, 0);
});
