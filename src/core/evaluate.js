// Stats and legality of an assembled build, reading only the game data.
// Shares nothing with the solver on purpose: it is the referee of the tests.

/** build = { item, slots: { [slotId]: build } } with the weapon at the root. */
export function flatten(build) {
  const out = [];
  (function walk(node, parent, slotId, depth) {
    out.push({ id: node.item, parent, slotId, depth });
    for (const [sid, child] of Object.entries(node.slots ?? {})) walk(child, node.item, sid, depth + 1);
  })(build, null, null, 0);
  return out;
}

/**
 * From dispersion (centerOfImpact) to MOA. The barrel's replaces the weapon's, which only counts if it has
 * no separate barrel. tarkov.dev publishes the sum of both, but the game does not: see test/moa.test.js.
 */
export const MOA = 100 / 2.9089;
/** The same for the whole weapon: the game counts the ammo the weapon has by default (PS gzh improves the SVDS by 10%). */
export const moaScale = ({ ammo }) => { const a = ammo?.accuracy ?? 0; return MOA * (a > 0 ? 1 / (1 + a) : 1 - a); };

export function statsOf(data, build) {
  const weapon = data.weapons.find((w) => w.id === build.item);
  let ergo = weapon.ergo, recoil = 0, weight = weapon.weight, barrel = 0, accuracy = 0, burn = 1, heat = 1, cooling = 1, load = 0, check = 0, jam = 0;
  for (const p of flatten(build).slice(1)) {
    const m = data.mods[p.id];
    ergo += m.ergo; recoil += m.recoil; weight += m.weight; barrel += m.coi ?? 0; accuracy += m.accuracy ?? 0;
    burn *= m.burn ?? 1; heat *= m.heat ?? 1; cooling *= m.cooling ?? 1;
    load += m.load ?? 0; check += m.check ?? 0; jam += m.jam ?? 0; // magazines only; 0 = no magazine
  }
  const r = (n, d) => Number(n.toFixed(d));
  return {
    ergo: r(ergo, 3), recoilMod: r(recoil, 5), weight: r(weight, 3), moa: r((barrel || (weapon.coi ?? 0)) * (1 - accuracy) * moaScale(weapon), 4), burn: r(burn, 4), heat: r(heat, 4), cooling: r(cooling, 4),
    load: r(load, 4), check: r(check, 4), jam: r(jam, 4),
    recoilV: r(weapon.recoilV * (1 + recoil), 2), recoilH: r(weapon.recoilH * (1 + recoil), 2),
  };
}

/** List of broken rules; empty if the build can be assembled in the game. */
export function violations(data, build) {
  const errors = [];
  const weapon = data.weapons.find((w) => w.id === build.item);
  if (!weapon) return ['unknown weapon'];
  const parts = flatten(build);
  const nameOf = (id) => (id === weapon.id ? weapon : data.mods[id])?.name ?? id;
  (function walk(node, def) {
    const filled = node.slots ?? {};
    for (const sid of Object.keys(filled)) if (!def.slots.some((s) => s.id === sid)) errors.push(`${def.name} has no slot ${sid}`);
    for (const s of def.slots) {
      const child = filled[s.id];
      if (!child) { if (s.required) errors.push(`required part missing in ${def.name} / ${s.name}`); continue; }
      if (!s.allowed.includes(child.item)) errors.push(`${nameOf(child.item)} does not fit in ${def.name} / ${s.name}`);
      if (data.mods[child.item]) walk(child, data.mods[child.item]);
    }
  })(build, weapon);
  const usedSlots = new Set(parts.map((p) => p.slotId));
  parts.forEach((a, i) => {
    const def = i === 0 ? weapon : data.mods[a.id];
    parts.forEach((b, j) => { if (i !== j && def.conflicts.includes(b.id)) errors.push(`${nameOf(a.id)} conflicts with ${nameOf(b.id)}`); });
    for (const sid of def.blocksSlots ?? []) if (usedSlots.has(sid)) errors.push(`${nameOf(a.id)} blocks a slot in use`);
  });
  return errors;
}
