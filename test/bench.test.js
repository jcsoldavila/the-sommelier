// The assembly order tells the truth: each part once, in its place and always after the one that holds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data } from './helpers.js';
import { optimize } from '../src/core/optimizer.js';
import { pathsOf, steps, kindOf } from '../public/bench.js';
import { fitsIn } from '../public/types.js';

test('on every weapon: the right parts, owners and steps', async () => {
  let builds = 0, empties = 0, several = 0, deepest = 0;
  for (const [n, w] of data.weapons.entries()) {
    let b;
    try { b = await optimize(data, w.id, { mode: ['ergo', 'recoil', 'balanced'][n % 3], tactical: n % 2 ? 'any' : 'none' }); } catch (e) { if (e.code !== 'infeasible') throw e; continue; }
    builds++;
    const def = (id) => (id === w.id ? w : data.mods[id]), spots = w.slots.length + b.parts.reduce((s, p) => s + def(p.id).slots.length, 0);
    assert.equal(new Set(pathsOf(b.parts)).size, b.parts.length, w.name);
    for (const showEmpty of [true, false]) {
      const plan = steps(b.weapon, b.parts, showEmpty), tiles = plan.steps.flat().flatMap((g) => g.tiles), used = tiles.filter((t) => t.index !== null);
      assert.deepEqual(used.map((t) => t.index), plan.order, `${w.name}: the numbering follows the order they are seen in`);
      assert.deepEqual([...plan.order].sort((x, y) => x - y), b.parts.map((_, i) => i), `${w.name}: each part once`);
      assert.equal(tiles.length, showEmpty ? spots : b.parts.length, `${w.name}: lugares`);
      for (const [level, groups] of plan.steps.entries()) for (const g of groups) for (const t of g.tiles) {
        const owner = g.owner < 0 ? w.id : b.parts[g.owner].id, slot = def(owner).slots.find((s) => s.name === t.slot);
        assert.ok(slot, `${w.name}: ${owner} no tiene ${t.slot}`);
        assert.ok(g.owner < 0 ? level === 0 : b.parts[g.owner].depth === level, `${w.name}: the owner goes in the previous step`);
        if (t.index !== null) {
          const p = b.parts[t.index];
          assert.deepEqual([p.parent, p.slot, p.depth], [owner, t.slot, level + 1], w.name);
          assert.ok(slot.allowed.includes(p.id));
          assert.ok(t.accepts.includes(p.category), `${w.name}: ${t.slot} acepta ${p.category}`);
        }
        assert.ok(t.nth >= 1 && t.nth <= t.of);
        if (t.of > 1) several++;
      }
      empties += tiles.length - used.length;
      deepest = Math.max(deepest, plan.steps.length);
    }
  }
  assert.ok(builds > 150 && empties > 300 && several > 50 && deepest >= 4, `${builds} builds, ${empties} empty, ${several} repeated, ${deepest} steps`);
});

test('each place says which part types fit, its own first', () => {
  for (const o of [...data.weapons, ...Object.values(data.mods)]) for (const s of o.slots) {
    const categories = [...new Set(s.allowed.map((id) => data.mods[id]?.category).filter(Boolean))], names = fitsIn(kindOf(s.name), categories);
    if (categories.length) assert.ok(names.length && names.every(Boolean), `${o.name} ${s.name}`);
    for (const c of categories) assert.equal(fitsIn('', [c]).length, 1, c);
  }
  assert.deepEqual(fitsIn('foregrip', ['Mount', 'Foregrip']), ['foregrip', 'mount']);
});
