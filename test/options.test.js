// Each filter of the app is respected and does not break optimality.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon } from './helpers.js';
import { optimize, frontier } from '../src/core/optimizer.js';
import { bestOffer } from '../src/core/problem.js';
import { violations } from '../src/core/evaluate.js';
import { bestEffort, factoryResult, factoryPreset } from '../src/core/fallback.js';
import { parseRequest, InputError } from '../src/options.js';

const AK = weapon('Kalashnikov AK-74N').id, M4 = weapon('Colt M4A1').id, MP5 = weapon('HK MP5 9x19').id;
const run = async (id, o) => { const r = await optimize(data, id, o); assert.deepEqual(violations(data, r.build), []); return r; };
const UPPER = '55d355e64bdc2d962f8b4569'; // the receiver the M4A1 brings: without it, with traders at 1 there is none
const has = (r, tag) => r.parts.some((p) => p.tags.includes(tag));

test('the modes rank ergo and recoil correctly, and the weight goes through them', async () => {
  const [e, b, r] = [await run(AK, { mode: 'ergo' }), await run(AK, { mode: 'balanced' }), await run(AK, { mode: 'recoil' })];
  assert.ok(e.stats.usefulErgo >= b.stats.usefulErgo && b.stats.usefulErgo >= r.stats.usefulErgo);
  assert.ok(e.stats.recoilV >= b.stats.recoilV && b.stats.recoilV >= r.stats.recoilV);
  let last = -Infinity;
  for (const weight of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    const { stats } = await run(AK, { mode: 'balanced', weight });
    assert.ok(stats.usefulErgo >= last, `ergo went down with weight ${weight}`);
    last = stats.usefulErgo;
  }
});

test('the ergo cap can be turned off', async () => {
  const on = await run(AK, { mode: 'ergo' }), off = await run(AK, { mode: 'ergo', ergoCap: false });
  assert.equal(on.stats.usefulErgo, 100);
  assert.ok(off.stats.ergo >= on.stats.ergo);
  assert.ok(off.stats.recoilV >= on.stats.recoilV);
});

test('requirements: sight, suppressor, laser and magazine', async () => {
  assert.ok(has(await run(AK, { mode: 'ergo', optic: 'magnified' }), 'magnified'));
  assert.ok(has(await run(AK, { mode: 'ergo', suppressor: 'yes' }), 'suppressor'));
  assert.ok(!has(await run(AK, { mode: 'recoil', suppressor: 'no' }), 'suppressor'));
  assert.ok(has(await run(AK, { mode: 'ergo', tactical: 'any' }), 'tactical'));
  for (const capacity of [20, 30, 60]) {
    const r = await run(M4, { mode: 'ergo', capacity });
    assert.deepEqual([...new Set(r.parts.filter((p) => p.tags.includes('magazine')).map((p) => p.capacity))], [capacity]);
  }
});

test('requiring something never improves the optimum', async () => {
  const free = await run(AK, { mode: 'ergo', magazine: false, optic: 'none', ergoCap: false });
  for (const o of [{ optic: 'magnified' }, { suppressor: 'yes' }, { tactical: 'any' }, { budget: 150_000 }]) {
    assert.ok((await run(AK, { mode: 'ergo', ergoCap: false, ...o })).stats.ergo <= free.stats.ergo);
  }
});

test('budget: respected in all three modes, and it says so if it is not enough', async () => {
  for (const mode of ['ergo', 'recoil', 'balanced']) {
    const r = await run(MP5, { mode, budget: 130_000 });
    assert.ok(r.price.total <= 130_000, `${mode}: ${r.price.total}`);
    assert.equal(r.price.unpriced.length, 0);
  }
  await assert.rejects(optimize(data, MP5, { budget: 1000 }), { code: 'infeasible' });
});

test('availability: it only uses offers within reach', async () => {
  const levels = Object.fromEntries(data.traders.map((t) => [t.id, 2]));
  const r = await run(AK, { mode: 'recoil', availability: { flea: false, quests: false, traders: levels } });
  for (const p of r.parts.filter((x) => x.offer.source !== 'included')) {
    assert.equal(p.offer.source, 'trader');
    assert.ok(p.offer.level <= 2 && !p.offer.quest);
  }
  assert.ok(r.stats.recoilV >= (await run(AK, { mode: 'recoil' })).stats.recoilV);
  assert.equal((await run(M4, { pricedOnly: true })).price.unpriced.length, 0);
});

test('flea market: with your level it only uses what you have unlocked', async () => {
  const traders = Object.fromEntries(data.traders.map((t) => [t.id, 1])), levels = new Set();
  let last = -Infinity;
  for (const level of [10, 15, 20, 25, 30, 35, 40, null]) {
    const r = await optimize(data, M4, { mode: 'ergo', ergoCap: false, pricedOnly: true, optic: 'none', availability: { flea: true, level, quests: false, traders } }).catch((e) => { if (e.code !== 'infeasible') throw e; });
    if (!r) continue;
    for (const p of r.parts.filter((x) => x.offer.source === 'flea')) {
      assert.equal(p.offer.minLevel, data.mods[p.id].fleaLevel);
      assert.ok(p.offer.minLevel >= data.fleaMinLevel && p.offer.minLevel <= (level ?? 79), `${p.name}: it asks for ${p.offer.minLevel} and the level is ${level}`);
      levels.add(p.offer.minLevel);
    }
    assert.ok(level !== 10 || r.parts.every((p) => p.offer.source !== 'flea'), 'nothing before the flea market opens');
    assert.ok(r.stats.ergo >= last - 1e-6, 'a higher level is never worse');
    last = r.stats.ergo;
  }
  await assert.rejects(optimize(data, M4, { capacity: 40, optic: 'none', availability: { flea: true, level: 15, quests: true, traders } }), /40-round magazine\. It unlocks on the flea market at level (2\d|3\d|40), and you picked 15/);
  assert.ok(levels.size > 1, 'it uses parts from different levels');
  assert.ok(Object.values(data.mods).some((m) => m.fleaLevel === 40) && Object.values(data.mods).every((m) => (m.flea == null) || m.fleaLevel <= 79));
});

test('ergo floor: the lowest possible recoil from there', async () => {
  for (const id of [AK, M4]) {
    const free = await run(id, { mode: 'recoil' });
    let last = free.stats.recoilV;
    for (const minErgo of [30, 50, 80]) {
      const r = await run(id, { mode: 'recoil', minErgo });
      assert.ok(r.stats.ergo >= minErgo, `${r.stats.ergo} < ${minErgo}`);
      assert.ok(r.stats.recoilV >= last, 'asking for more ergo cannot lower the recoil');
      last = r.stats.recoilV;
      // Round trip: with that recoil as the ceiling, the best ergo cannot be lower.
      const back = await run(id, { mode: 'ergo', maxRecoil: Math.round(r.stats.recoilV) });
      assert.ok(back.stats.usefulErgo >= r.stats.usefulErgo && Math.round(back.stats.recoilV) <= Math.round(r.stats.recoilV));
    }
  }
});

test('a limit that is already met changes nothing', async () => {
  const a = await run(AK, { mode: 'recoil' }), b = await run(AK, { mode: 'recoil', minErgo: 5 });
  assert.deepEqual([b.stats.ergo, b.stats.recoilV], [a.stats.ergo, a.stats.recoilV]);
});

test('an unreachable limit says how far the weapon gets', async () => {
  const top = await run(MP5, { mode: 'ergo', ergoCap: false }), low = await run(MP5, { mode: 'recoil' });
  await assert.rejects(optimize(data, MP5, { mode: 'recoil', minErgo: 150 }), (e) => e.code === 'infeasible' && e.message.includes(`reaches ${top.stats.ergo.toLocaleString('en-US')} ergo at most`));
  await assert.rejects(optimize(data, MP5, { mode: 'ergo', maxRecoil: 5 }), (e) => e.code === 'infeasible' && e.message.includes(`gets is ${Math.round(low.stats.recoilV)}.`));
});

test('banning and pinning parts', async () => {
  const base = await run(AK, { mode: 'recoil' });
  const stock = base.parts.find((p) => p.category === 'Stock' || p.recoil < -0.05);
  const without = await run(AK, { mode: 'recoil', banned: [stock.id] });
  assert.ok(!without.parts.some((p) => p.id === stock.id));
  assert.ok(without.stats.recoilV >= base.stats.recoilV);
  const pins = without.parts.filter((p) => !base.parts.some((q) => q.id === p.id)).map((p) => p.id).slice(0, 1);
  assert.ok((await run(AK, { mode: 'recoil', pinned: pins })).parts.some((p) => p.id === pins[0]));
  // With many pinned parts the other engine comes in; the result is still the same.
  const many = await run(MP5, { mode: 'recoil' });
  const again = await run(MP5, { mode: 'recoil', pinned: many.parts.map((p) => p.id) });
  assert.deepEqual([again.stats.ergo, again.stats.recoilV], [many.stats.ergo, many.stats.recoilV]);
  await assert.rejects(optimize(data, AK, { pinned: [stock.id], banned: [stock.id] }), { code: 'infeasible' });
});

test('if a required part is missing, it says which filter to loosen', async () => {
  const traders = Object.fromEntries(data.traders.map((t) => [t.id, 1]));
  await assert.rejects(optimize(data, M4, { pricedOnly: true, banned: [UPPER], availability: { flea: false, quests: true, traders } }), { code: 'infeasible', message: /mod_reciever.*trader levels.*Only parts with a price/ });
});

test('every weapon can be shown as it comes from the factory, with the stats of its preset', () => {
  for (const w of data.weapons) {
    const r = factoryResult(data, w.id), p = factoryPreset(data, w);
    assert.ok(r, w.name);
    assert.equal(r.parts.length, Object.values(p.parts).reduce((a, b) => a + b, 0), w.name);
    assert.deepEqual(violations(data, r.build).filter((v) => !v.startsWith('required part missing')), [], w.name);
    if (Object.values(p.parts).every((n) => n === 1)) assert.ok(Math.abs(r.stats.ergo - p.ergo) < 0.06 && Math.abs(r.stats.recoilV - p.recoilV) <= 0.51, w.name);
  }
});

test('if the bans block the weapon, it says which ones are enough to remove', async () => {
  const w = data.weapons.find((x) => x.short === 'AXMC'), chassis = Object.values(data.mods).find((m) => m.name === 'AI AXMC .338 LM chassis').id;
  const others = Object.values(data.mods).filter((m) => m.tags.includes('optic')).slice(0, 40).map((m) => m.id);
  const stuck = await bestEffort(data, w.id, { mode: 'ergo', banned: [...others, chassis] });
  assert.deepEqual([stuck.fallback.kind, stuck.fallback.vetoes.map((v) => v.id)], ['factory', [chassis]]);
  // If something else is in the way, it does not blame them.
  const traders = Object.fromEntries(data.traders.map((t) => [t.id, 1]));
  const o = { mode: 'recoil', pricedOnly: true, optic: 'zoom:1-6', availability: { flea: false, quests: true, traders } };
  assert.deepEqual((await bestEffort(data, M4, { ...o, banned: others })).fallback.vetoes, []);
});

test('with no possible build it returns the closest one and the reason', async () => {
  const traders = Object.fromEntries(data.traders.map((t) => [t.id, 1]));
  const stuck = await bestEffort(data, M4, { mode: 'recoil', minErgo: 60, pricedOnly: true, banned: [UPPER], availability: { flea: false, quests: true, traders } });
  assert.equal(stuck.fallback.kind, 'factory');
  assert.ok(stuck.price.weapon.restricted && stuck.price.total === stuck.price.weapon.price);
  const top = await run(MP5, { mode: 'ergo', ergoCap: false });
  const close = await bestEffort(data, MP5, { mode: 'recoil', minErgo: 190 });
  assert.equal(close.fallback.kind, 'closest');
  assert.equal(close.stats.ergo, top.stats.ergo);
  assert.equal((await bestEffort(data, MP5, {})).fallback, undefined);
  await assert.rejects(bestEffort(data, 'x', {}), { code: 'unknown_weapon' });
});

test('the curve is monotonic and contains the extremes', async () => {
  const { points } = await frontier(data, AK, {});
  for (let i = 1; i < points.length; i++) assert.ok(points[i].ergo > points[i - 1].ergo && points[i].recoilV > points[i - 1].recoilV);
  const e = await run(AK, { mode: 'ergo' }), r = await run(AK, { mode: 'recoil' });
  assert.equal(points.at(-1).ergo, e.stats.usefulErgo);
  assert.equal(points[0].recoilV, r.stats.recoilV);
});

test('the input validation rejects garbage', () => {
  const ok = { weapon: AK };
  assert.equal(parseRequest(ok).options.mode, 'balanced');
  for (const bad of [null, [], {}, { weapon: '../x' }, { ...ok, gameMode: 'x' }, { ...ok, options: { mode: 'x' } }, { ...ok, options: { weight: 2 } }, { ...ok, options: { weight: '1' } },
    { ...ok, options: { budget: -1 } }, { ...ok, options: { minErgo: '50' } }, { ...ok, options: { maxRecoil: -1 } }, { ...ok, options: { banned: ['a'] } }, { ...ok, options: { magazine: 'yes' } }, { ...ok, options: { optic: 'reflex' } }, { ...ok, options: { optic: 'zoom:' } }, { ...ok, options: { optic: 4 } }, { ...ok, options: { sightType: 'x' } }, { ...ok, options: { tactical: true } }, { ...ok, options: { keep: 'x' } }, { ...ok, options: { keep: [{ id: 'x', parent: 'y', slot: 'z' }] } }, { ...ok, options: { tactical: 'with:x' } }, { ...ok, options: { capacity: 0 } }, { ...ok, options: { availability: { traders: { x: 1 } } } }]) {
    assert.throws(() => parseRequest(bad), InputError, JSON.stringify(bad));
  }
});

test('when you own the weapon, its price is neither added nor taken from the budget', async () => {
  const bought = await run(MP5, { mode: 'recoil' }), mine = await run(MP5, { mode: 'recoil', hasWeapon: true });
  const gun = bought.price.weapon.price;
  assert.ok(gun > 0);
  assert.equal(mine.price.total, bought.price.total - gun);
  assert.deepEqual(mine.parts.map((p) => p.id), bought.parts.map((p) => p.id), 'without a budget the build is the same');
  for (const mode of ['ergo', 'recoil', 'balanced']) {
    const a = await run(MP5, { mode, budget: 90_000 + gun }), b = await run(MP5, { mode, budget: 90_000, hasWeapon: true });
    assert.deepEqual(b.stats, a.stats, mode);
    assert.ok(b.price.total <= 90_000);
    assert.equal(b.price.total, a.price.total - gun);
  }
});

test('the whole factory weapon is bought, and if it cannot be the build is made anyway', async () => {
  const nl = data.weapons.find((w) => w.short === 'NL545 DI'), factory = data.presets.find((p) => p.id === nl.defaultPreset);
  const got = await run(nl.id, { mode: 'balanced' }), gun = got.price.weapon;
  assert.deepEqual([gun.built, gun.preset, gun.price, gun.includes], [true, factory.id, bestOffer(factory, null).price, Object.values(factory.parts).reduce((a, b) => a + b, 0)]);
  // What it already brings is not charged again.
  for (const p of got.parts) if (p.offer?.source === 'included') assert.ok(factory.parts[p.id] && p.offer.price === 0);
  assert.equal(got.price.total, gun.price + got.parts.reduce((s, p) => s + (p.offer?.price ?? 0), 0));
  // Level 2 traders only: the weapon needs level 3, but the build comes out anyway and says where it is sold.
  const traders = Object.fromEntries(data.traders.map((t) => [t.id, 2]));
  for (const mode of ['ergo', 'recoil', 'balanced']) {
    const locked = await run(nl.id, { mode, optic: 'none', availability: { flea: false, quests: true, traders } });
    assert.ok(locked.parts.length > 2 && locked.price.weapon.restricted && locked.price.weapon.preset === factory.id);
  }
  // The one a trader sells without parts is mentioned, but the whole one is what counts.
  const m4 = (await run(M4, { mode: 'recoil' })).price.weapon;
  assert.ok(m4.built && m4.bare.source === 'trader' && m4.bare.price < m4.price);
  // With no price anywhere it does not get stuck either.
  const none = data.weapons.find((w) => w.short === 'RPDN');
  const free = await run(none.id, { mode: 'recoil' });
  assert.ok(free.price.weapon === null && free.parts.length > 0);
});

test('barters only count when requested, and respect trader, level and quest', () => {
  const swap = { trader: 'm', level: 3, quest: true, price: 50, priceLast: 60, needs: [{ id: 'x', name: 'Tornillos', count: 2 }] };
  const item = { offers: [{ trader: 'm', level: 1, price: 80, quest: false }], barters: [swap], flea: null };
  const access = (level, quests) => ({ flea: true, quests, traders: { m: level } });
  assert.equal(bestOffer(item, null).source, 'trader');
  assert.deepEqual(bestOffer(item, null, true), { source: 'barter', ...swap });
  assert.equal(bestOffer(item, access(2, true), true).source, 'trader');
  assert.equal(bestOffer(item, access(3, false), true).source, 'trader');
  assert.equal(bestOffer(item, access(3, true), true).source, 'barter');
  assert.equal(bestOffer({ ...item, offers: [], barters: [swap] }, null), null);
});

test('including barters never makes a build with a budget worse', async () => {
  let used = 0;
  for (const name of ['Colt M4A1', 'MP5', 'AKM']) {
    const o = { mode: 'recoil', budget: 300_000, availability: { flea: false, quests: true, traders: Object.fromEntries(data.traders.map((t) => [t.id, t.maxLevel])) } };
    const id = weapon(name).id, without = await optimize(data, id, o), withThem = await optimize(data, id, { ...o, barters: true });
    assert.ok(withThem.stats.recoilV <= without.stats.recoilV + 1e-9, name);
    assert.ok(withThem.price.total <= 300_000);
    assert.ok(without.parts.every((p) => p.offer.source !== 'barter'));
    used += withThem.parts.filter((p) => p.offer.source === 'barter' && p.offer.needs.length).length;
  }
  assert.ok(used > 0, 'some build makes use of a barter');
});
