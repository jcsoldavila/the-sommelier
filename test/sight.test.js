// The sight goes on the dust cover, and on the barrel or handguard only as a last resort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize, possible, frontier } from '../src/core/optimizer.js';
import { hasFrontOptic, isRedDot } from '../src/core/sight.js';
import { violations } from '../src/core/evaluate.js';
import { words } from '../src/core/messages.js';

test('on every weapon the sight goes on top, unless it only fits in front', async () => {
  let checked = 0;
  const front = [];
  for (const w of data.weapons) {
    const r = await optimize(data, w.id, { mode: 'ergo' });
    assert.deepEqual(violations(data, r.build), [], w.name);
    if (hasFrontOptic(data, r.build)) { front.push(w.short); assert.match(words(r.warnings.at(-1)), /only fits on the barrel or handguard/); } else checked++;
  }
  assert.ok(checked > 140 && front.includes('PKM') && front.length < 15, `${checked} on top; in front: ${front}`);
});

test('the AS VAL MOD.4 does not carry it on the handguard, and without the rule it does', async () => {
  const id = weapon('AS VAL MOD.4').id, o = { mode: 'ergo' };
  const top = await optimize(data, id, o), free = await optimize(data, id, { ...o, opticOnTop: false });
  assert.deepEqual([hasFrontOptic(data, top.build), hasFrontOptic(data, free.build)], [false, true]);
  assert.ok(words(top.warnings).every((t) => !/sight/.test(t)));
});

test('if the filters leave only the front, it goes there and says so', async () => {
  const w = weapon('AS VAL MOD.4'), o = { mode: 'ergo', optic: 'zoom:1' };
  // With nothing to hold a sight on top.
  const banned = w.slots.filter((s) => /mount|scope/.test(s.name)).flatMap((s) => s.allowed);
  const r = await optimize(data, w.id, { ...o, banned });
  assert.ok(hasFrontOptic(data, r.build));
  assert.match(words(r.warnings.at(-1)), /With what you asked for the sight can't go/);
  assert.ok(await possible(data, w.id, { ...o, banned }));
  assert.ok((await frontier(data, w.id, { ...o, banned }, 4)).points.length);
});

const TWO = { mode: 'recoil', optic: 'zoom:1-6', secondSight: true };
const optics = (r) => r.parts.filter((p) => data.mods[p.id].tags.includes('optic')).map((p) => data.mods[p.id]);

test('with a second sight there is a magnified one and a red dot, and the magnified one is never canted or in front without saying so', async () => {
  let both = 0, side = 0;
  for (const w of data.weapons) {
    let r;
    try { r = await optimize(data, w.id, TWO); } catch (e) { assert.equal(e.code, 'infeasible', w.name); continue; }
    assert.deepEqual(violations(data, r.build), [], w.name);
    const list = optics(r), said = words(r.warnings).join(' ');
    assert.equal(list.filter((m) => m.zoom.join() === '1,6').length, 1, w.name);
    assert.equal(list.filter(isRedDot).length, /goes without it/.test(said) ? 0 : 1, `${w.name}: ${said}`);
    if (list.length < 2) continue;
    both++;
    assert.equal(hasFrontOptic(data, r.build, true), /on the barrel or handguard/.test(said), w.name);
    const canted = r.parts.filter((p) => /MPR45/.test(p.name));
    side += canted.length > 0;
  }
  assert.ok(both > 90 && side >= 5, `${both} with both, ${side} canted`);
});

test('the second sight only counts next to a magnified one, and does not improve the result out of nowhere', async () => {
  const id = weapon('Colt M4A1').id;
  for (const optic of ['any', 'none', 'zoom:1']) assert.deepEqual((await optimize(data, id, { ...TWO, optic })).parts, (await optimize(data, id, { ...TWO, optic, secondSight: false })).parts, optic);
  const two = await optimize(data, id, TWO), one = await optimize(data, id, { ...TWO, secondSight: false });
  assert.deepEqual([optics(two).length, optics(one).length], [2, 1]);
  assert.ok(two.stats.recoilMod >= one.stats.recoilMod - 1e-9);
  assert.ok((await frontier(data, id, TWO, 4)).points.length);
});

test('a weapon of yours with the sight in front keeps it there', async () => {
  const id = weapon('AS VAL MOD.4').id, mine = await optimize(data, id, { mode: 'ergo', opticOnTop: false });
  const keep = mine.parts.map(({ id, parent, slot }) => ({ id, parent, slot })), r = await optimize(data, id, { mode: 'ergo', keep });
  assert.deepEqual(r.parts.map((p) => p.id).sort(), keep.map((p) => p.id).sort());
  assert.equal(r.warnings.length, 0);
});
