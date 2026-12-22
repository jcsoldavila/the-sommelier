import { loadData } from '../src/core/load.js';
export const data = await loadData('regular');
export const weapon = (text) => {
  const w = data.weapons.find((x) => x.name.includes(text));
  if (!w) throw new Error(`No such weapon: ${text}`);
  return w;
};

/** Deterministic generator, so a random failure can be repeated. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Enumerates ALL the builds of a weapon, without any optimization. null if there are too many. */
export function enumerate(d, weaponId, limit = 300_000) {
  const w = d.weapons.find((x) => x.id === weaponId);
  const memo = new Map();
  const count = (id) => {
    if (!memo.has(id)) memo.set(id, (id === weaponId ? w : d.mods[id]).slots.reduce((n, s) => n * ((s.required ? 0 : 1) + s.allowed.reduce((m, c) => m + count(c), 0)), 1));
    return memo.get(id);
  };
  if (count(weaponId) > limit) return null;
  const all = (id) => {
    let acc = [{}];
    for (const s of (id === weaponId ? w : d.mods[id]).slots) {
      const options = s.allowed.flatMap(all);
      acc = acc.flatMap((p) => [...(s.required ? [] : [p]), ...options.map((o) => ({ ...p, [s.id]: o }))]);
    }
    return acc.map((slots) => ({ item: id, slots }));
  };
  return all(weaponId);
}

/** Made-up weapon with nested slots, conflicts, blocks and repeated parts. */
export function randomArsenal(seed, baseErgo = null) {
  const rand = rng(seed), int = (n) => Math.floor(rand() * n), pick = (l) => l[int(l.length)];
  const more = rng(seed + 1e6), twist = (n) => Math.floor(more() * n);
  const mods = {}, ids = [];
  const factors = () => Object.fromEntries(['burn', 'heat', 'cooling'].filter(() => rand() < 0.35).map((k) => [k, 0.8 + int(5) / 10]));
  const slotList = (n, pool, prefix) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}s${i}`, name: 'mod', required: rand() < 0.3, allowed: [...new Set(Array.from({ length: 1 + int(3) }, () => pick(pool)))] }));
  for (let i = 0; i < 10; i++) {
    const id = `m${i}`;
    mods[id] = {
      id, name: id, nameEs: id, short: id, category: '', weight: (1 + int(4)) / 10, ...(rand() < 0.3 ? { accuracy: int(12) / 100 - 0.05 } : {}), ...factors(), ergo: int(41) / 2 - 8, recoil: -int(60) / 200 + 0.05,
      load: 0, check: 0, jam: 0,
      tags: rand() < 0.3 ? ['magazine'] : rand() < 0.3 ? ['optic'] : [], capacity: 30,
      slots: ids.length && rand() < 0.5 ? slotList(1 + int(2), ids, id) : [],
      conflicts: ids.filter(() => rand() < 0.18), blocksSlots: [],
      offers: rand() < 0.85 ? [{ trader: 't', level: 1 + int(4), price: 1000 * (1 + int(50)), quest: false }] : [], flea: null, wiki: null,
    };
    // With another generator, so the arsenals already being tested do not change.
    if (mods[id].tags.includes('magazine')) Object.assign(mods[id], { load: 0.7 + twist(5) / 10, check: 0.6 + twist(6) / 10, jam: twist(6) / 100 });
    ids.push(id);
  }
  const slots = slotList(3 + int(2), ids, 'w');
  // Three barrels that compete for the same place, sometimes with the same main stats.
  const barrels = ['b0', 'b1', 'b2'], same = rand() < 0.5;
  for (const id of barrels) mods[id] = { id, name: id, nameEs: id, short: id, category: 'Barrel', weight: (1 + int(4)) / 10, coi: (4 + int(3)) / 200, ...(rand() < 0.4 ? { accuracy: int(12) / 100 - 0.05 } : {}), ...factors(), ergo: same ? -2 : -int(5), recoil: same ? -0.03 : -int(8) / 100, tags: [], capacity: null, slots: [], conflicts: [], blocksSlots: [], offers: rand() < 0.85 ? [{ trader: 't', level: 1, price: 1000 * (1 + int(50)), quest: false }] : [], flea: null, wiki: null };
  slots.push({ id: 'wb', name: 'mod_barrel', required: rand() < 0.5, allowed: barrels });
  if (rand() < 0.4) mods[pick(ids)].blocksSlots = [pick(slots).id];
  const own = twist(2) ? 0.05 : 0.012; // worse or better than the barrels
  return { traders: [], presets: [], mods, weapons: [{ id: 'w', name: 'w', nameEs: 'w', short: 'w', category: '', weight: 1, coi: rand() < 0.5 ? own : null, ergo: baseErgo ?? 50 + int(45), recoilV: 100, recoilH: 200, slots, conflicts: [], offers: [], flea: null }] };
}
