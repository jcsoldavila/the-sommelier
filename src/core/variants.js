// The same part in other colors: the name is the same without what goes in parentheses. The attributes
// are not compared because they sometimes change a little between colors (the MDR handguard gives 17 ergo
// in black and 15 in FDE) and for whoever bans it, it is still the same part.
const cache = new WeakMap();

// Parentheses that are not a color: they change the mount or the system.
const NOT_A_COLOR = /^(dovetail|di|gp)$/i;
const baseName = (name) => name.replace(/\s*\(([^)]*)\)/g, (all, text) => (NOT_A_COLOR.test(text) ? all : '')).trim();

/** Map from each part that comes in several colors to all its ids, its own included. */
export function variantsOf(data) {
  if (!cache.has(data)) {
    const groups = Map.groupBy(Object.values(data.mods), (m) => JSON.stringify([baseName(m.name), m.category, m.capacity]));
    cache.set(data, new Map([...groups.values()].filter((g) => g.length > 1).flatMap((g) => { const ids = g.map((m) => m.id); return ids.map((id) => [id, ids]); })));
  }
  return cache.get(data);
}

/** The requested ids plus those of their other colors. */
export const withVariants = (data, ids) => [...new Set(ids.flatMap((id) => variantsOf(data).get(id) ?? [id]))];
