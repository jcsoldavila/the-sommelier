// La misma pieza en otros colores: el nombre es igual sin lo que va entre paréntesis. No se comparan
// los atributos porque a veces cambian un poco entre colores (el guardamanos de la MDR da 17 de ergo
// en negro y 15 en FDE) y para el que veta sigue siendo la misma pieza.
const cache = new WeakMap();

// Paréntesis que no son un color: cambian el montaje o el sistema.
const NOT_A_COLOR = /^(dovetail|di|gp)$/i;
const baseName = (name) => name.replace(/\s*\(([^)]*)\)/g, (all, text) => (NOT_A_COLOR.test(text) ? all : '')).trim();

/** Map de cada pieza que viene en varios colores a todos sus ids, incluido el propio. */
export function variantsOf(data) {
  if (!cache.has(data)) {
    const groups = Map.groupBy(Object.values(data.mods), (m) => JSON.stringify([baseName(m.name), m.category, m.capacity]));
    cache.set(data, new Map([...groups.values()].filter((g) => g.length > 1).flatMap((g) => { const ids = g.map((m) => m.id); return ids.map((id) => [id, ids]); })));
  }
  return cache.get(data);
}

/** Los ids pedidos más los de sus otros colores. */
export const withVariants = (data, ids) => [...new Set(ids.flatMap((id) => variantsOf(data).get(id) ?? [id]))];
