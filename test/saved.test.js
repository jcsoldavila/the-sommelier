// Opening a saved build gives exactly the same one: parts, places, stats and price.
import test from 'node:test';
import assert from 'node:assert/strict';
import { optimize } from '../src/core/optimizer.js';
import { savedResult } from '../src/core/saved.js';
import { data } from './helpers.js';

const traders = Object.fromEntries(data.traders.map((t) => [t.id, 3])), gun = (name) => data.weapons.find((w) => w.name.includes(name)).id;
const pieces = (r) => r.parts.map(({ id, parent, slot }) => ({ id, parent, slot }));

test('saving and opening returns the same build, whatever was requested', async () => {
  const asked = [{ mode: 'recoil' }, { mode: 'ergo', barters: true, hasWeapon: true }, { mode: 'recoil', budget: 300_000 }, { mode: 'recoil', optic: 'magnified', secondSight: true, availability: { flea: true, level: 25, quests: false, traders } }];
  for (const w of ['Colt M4A1', 'AK-74N', 'Glock 17', 'MCX', 'G36']) for (const o of asked) {
    const r = await optimize(data, gun(w), o).catch((e) => { if (e.code !== 'infeasible') throw e; });
    if (!r) continue;
    const back = savedResult(data, gun(w), o, pieces(r));
    for (const k of ['build', 'parts', 'stats', 'price', 'weapon']) assert.deepEqual(back[k], r[k], `${w} ${JSON.stringify(o)}: ${k}`);
  }
});

test('if a part no longer exists, does not fit or a required one is missing, it says so', async () => {
  const parts = pieces(await optimize(data, gun('Colt M4A1'), { mode: 'recoil' }));
  const broken = [parts.with(0, { ...parts[0], id: 'f'.repeat(24) }), parts.with(0, { ...parts[0], slot: 'mod_nothing' }), parts.with(0, { ...parts[0], id: parts[1].id }), [], [...parts, parts[0]], [{ ...parts[0], parent: 'e'.repeat(24) }, ...parts.slice(1)]];
  for (const list of broken) assert.throws(() => savedResult(data, gun('Colt M4A1'), {}, list), (e) => e.said?.id === 'savedGone');
});
