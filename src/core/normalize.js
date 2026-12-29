// Converts the raw answer from json.tarkov.dev to the app's compact format.

import { functionsOf } from './tactical.js';

export const CAT = {
  stock: '55818a594bdc2db9688b456a',
  magazine: '5448bc234bdc2d3c308b4569',
  silencer: '550aa4cd4bdc2dd8348b456c',
  ironsight: '55818ac54bdc2d5b648b456e',
  reflex: '55818ad54bdc2ddc698b4569',
  compactReflex: '55818acf4bdc2dde698b456b',
  assaultScope: '55818add4bdc2d5b648b456f',
  scope: '55818ae44bdc2dde698b456c',
  specialScope: '55818aeb4bdc2ddc698b456a',
  tactical: '55818b164bdc2ddc698b456c',
  flashlight: '55818b084bdc2d5b648b4571',
};
const OPTICS = [CAT.reflex, CAT.compactReflex, CAT.assaultScope, CAT.scope, CAT.specialScope];
const STAT_TYPES = new Set(['ItemPropertiesWeaponMod', 'ItemPropertiesScope', 'ItemPropertiesBarrel', 'ItemPropertiesMagazine']);

// Avoids dragging floating point noise along (-0.14300000000000002).
const round = (n, d = 5) => Number((n ?? 0).toFixed(d));

/** Zoom levels of a sight, from lowest to highest and without repeats: [1, 4]. */
const zoomOf = (p) => [...new Set((p.zoomLevels ?? []).flat())].sort((a, b) => a - b);

/** 'normal', 'thermal' or 'night'. The API puts the last two in one category: the name tells them apart. */
const sightTypeOf = (it, name) => (it.categories[0] !== CAT.specialScope ? 'normal' : /night vision/i.test(name) ? 'night' : 'thermal');

function tagsOf(item) {
  const cat = item.categories[0];
  const p = item.properties;
  const tags = [];
  if (p.propertiesType === 'ItemPropertiesMagazine') tags.push('magazine');
  if (item.types.includes('suppressor') || cat === CAT.silencer) tags.push('suppressor');
  if (cat === CAT.tactical || cat === CAT.flashlight) tags.push('tactical');
  if (OPTICS.includes(cat)) {
    tags.push('optic');
    if (cat === CAT.reflex || cat === CAT.compactReflex) tags.push('reflex');
    if (Math.max(0, ...zoomOf(p)) >= 2) tags.push('magnified');
  }
  return tags;
}

/** Highest level a character can have. */
const MAX_LEVEL = 79;

export function normalize({ items: raw, en, es, traders: rawTraders, tradersEn, barters: rawBarters = [] }) {
  const I = raw.items;
  const tr = (dict, key) => dict[key] ?? en[key] ?? key;
  const catName = (id) => tr(en, raw.itemCategories?.[id]?.name ?? id);
  const fleaMinLevel = raw.fleaMarket?.minPlayerLevel ?? 15;

  const offersOf = (it) => it.buyFromTrader.map((o) => ({
    trader: o.trader, level: o.minTraderLevel ?? 1, price: Math.max(1, Math.round(o.priceRUB)), quest: Boolean(o.taskUnlock),
  })).sort((a, b) => a.price - b.price);
  // Flea market prices and when they were checked (see prices.js).
  const fleaOf = (it) => {
    // From which character level it can be bought; 99 means that in practice it is not sold.
    const level = Math.max(it.minLevelForFlea ?? 0, fleaMinLevel);
    const sold = !it.types.includes('noFlea') && level <= MAX_LEVEL, price = (n) => (sold && n ? Math.round(n) : null);
    const flea = price(it.avg24hPrice || it.lastLowPrice);
    return { flea, fleaLevel: sold ? level : null, fleaLast: price(it.lastLowPrice), fleaAt: flea && it.lastScan ? Date.parse(it.lastScan) : null };
  };
  // Barters. Their price is what the requested items cost: the cheapest between the flea market and the traders.
  // Those that cannot be bought (GP coins, dog tags) go at their base value in the game, flagged with `guess`.
  const unit = (id, field) => Math.min(...[fleaOf(I[id])[field], offersOf(I[id])[0]?.price].filter(Boolean));
  const bartersByItem = Map.groupBy(Object.values(rawBarters).filter((b) => b.requiredItems.length && b.requiredItems.every((r) => I[r.item])), (b) => b.offeredItem.item);
  const bartersOf = (it) => {
    const list = (bartersByItem.get(it.id) ?? []).map((b) => {
      const needs = b.requiredItems.map((r) => ({ id: r.item, name: tr(en, I[r.item].name), count: Math.ceil(r.count), ...(r.attributes?.minLevel ? { level: r.attributes.minLevel } : {}) }));
      const worth = (field) => Math.max(1, Math.round(needs.reduce((s, n) => { const u = unit(n.id, field); return s + n.count * (u < Infinity ? u : I[n.id].basePrice * (n.level ?? 1)); }, 0) / (b.offeredItem.count || 1)));
      return { trader: b.trader, level: b.minTraderLevel ?? 1, quest: Boolean(b.taskUnlock), price: worth('flea'), priceLast: worth('fleaLast'), needs, ...(needs.some((n) => unit(n.id, 'flea') === Infinity) ? { guess: true } : {}) };
    }).sort((a, b) => a.price - b.price);
    return list.length ? { barters: list } : {};
  };
  // The camora_* slots are the chambers of the cylinder: they hold ammo, not attachments.
  const slotsOf = (it) => (it.properties.slots ?? [])
    .filter((s) => !s.nameId.startsWith('camora'))
    .map((s) => ({
      id: s.id, name: s.nameId, required: Boolean(s.required),
      allowed: [...new Set(s.filters.allowedItems)].filter((id) => STAT_TYPES.has(I[id]?.properties?.propertiesType)),
    }));
  const common = (it) => ({
    id: it.id, name: tr(en, it.name), nameEs: tr(es, it.name), short: tr(en, it.shortName),
    category: catName(it.categories[0]), weight: round(it.weight, 3),
    offers: offersOf(it), ...bartersOf(it), ...fleaOf(it), wiki: it.wikiLink ?? null,
  });

  // The ammo the game uses to compute the weapon's accuracy.
  const ammoOf = (id) => I[id] && { ammo: { name: tr(en, I[id].name), short: tr(en, I[id].shortName), accuracy: I[id].properties?.accuracyModifier ?? 0 } };
  const weapons = [];
  const reachable = new Set();
  for (const it of Object.values(I)) {
    const p = it.properties;
    if (p?.propertiesType !== 'ItemPropertiesWeapon') continue;
    const slots = slotsOf(it);
    if (!slots.some((s) => s.allowed.length)) continue; // flares, rocket launchers, etc.
    weapons.push({
      ...common(it), ergo: p.ergonomics, recoilV: p.recoilVertical, recoilH: p.recoilHorizontal,
      caliber: (p.caliber ?? '').replace(/^Caliber/, ''), fireRate: p.fireRate, coi: p.centerOfImpact || null, ...(ammoOf(p.defaultAmmo) ?? {}), slots,
      conflicts: it.conflictingItems, defaultPreset: p.defaultPreset ?? null,
    });
    const stack = slots.flatMap((s) => s.allowed);
    while (stack.length) {
      const id = stack.pop();
      if (reachable.has(id)) continue;
      reachable.add(id);
      stack.push(...slotsOf(I[id]).flatMap((s) => s.allowed));
    }
  }
  weapons.sort((a, b) => a.name.localeCompare(b.name));

  const mods = {};
  const weaponIds = new Set(weapons.map((w) => w.id));
  for (const id of reachable) {
    const it = I[id];
    const p = it.properties;
    mods[id] = {
      ...common(it), ergo: round(p.ergonomics), recoil: round(p.recoilModifier),
      // Accuracy: barrels add dispersion and other parts correct it by a percentage.
      ...(p.centerOfImpact ? { coi: p.centerOfImpact } : {}), ...(p.accuracyModifier ? { accuracy: p.accuracyModifier } : {}),
      // Multipliers: 1 is neutral and is not stored.
      ...Object.fromEntries([['burn', p.durabilityBurnFactor], ['heat', p.heatFactor], ['cooling', p.coolingFactor]].filter(([, x]) => x && x !== 1)),
      // Magazines: time to load or unload rounds and to check (1 is normal, less is faster) and malfunction chance.
      ...(p.loadModifier != null ? { load: round(1 + p.loadModifier), check: round(1 + p.ammoCheckModifier), jam: round(p.malfunctionChance ?? 0) } : {}),
      tags: tagsOf(it), ...(tagsOf(it).includes('tactical') ? functionsOf(it.id) : {}), ...(OPTICS.includes(it.categories[0]) ? { zoom: zoomOf(p), sightType: sightTypeOf(it, tr(en, it.name)) } : {}), capacity: p.capacity ?? null, slots: slotsOf(it),
      conflicts: it.conflictingItems.filter((c) => reachable.has(c) || weaponIds.has(c)),
      blocksSlots: it.conflictingSlotIds ?? [],
    };
  }

  const presets = [];
  for (const it of Object.values(I)) {
    const p = it.properties;
    if (p?.propertiesType !== 'ItemPropertiesPreset' || !weaponIds.has(p.baseItem) || !p.recoilVertical) continue;
    const parts = {};
    for (const c of it.containsItems) if (mods[c.item]) parts[c.item] = (parts[c.item] ?? 0) + c.count;
    // tarkov.dev's FAMAS G2 DP preset includes a bipod that conflicts with its bottom mount.
    if (it.id === '70726573657400000000000b' &&
        parts['6ae9b395b78a889b6a09e4fa'] && parts['6aea19c4ecdbc7c6c109bce2'] &&
        mods['6ae9b395b78a889b6a09e4fa'].conflicts.includes('6aea19c4ecdbc7c6c109bce2')) continue;
    presets.push({
      id: it.id, name: tr(en, it.name), weapon: p.baseItem, isDefault: Boolean(p.default), parts,
      ergo: p.ergonomics, recoilV: p.recoilVertical, recoilH: p.recoilHorizontal, moa: p.moa,
      offers: offersOf(it), ...bartersOf(it), ...fleaOf(it),
    });
  }

  const used = new Set(Object.values(mods).flatMap((m) => m.offers.map((o) => o.trader)));
  const swaps = new Set([...Object.values(mods), ...weapons, ...presets].flatMap((m) => (m.barters ?? []).map((b) => b.trader)));
  const traders = Object.values(rawTraders).filter((t) => used.has(t.id) || swaps.has(t.id))
    .map((t) => ({ id: t.id, name: tradersEn[t.name] ?? t.normalizedName, maxLevel: t.levels.length, ...(used.has(t.id) ? {} : { barterOnly: true }) }));
  return { fleaMinLevel, traders, weapons, mods, presets };
}
