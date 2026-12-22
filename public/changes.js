// Qué hay que cambiar para pasar de una build armada a otra.

/** Lo que hace falta guardar de una build para compararla después, con el objetivo que tenía. */
export const snapshot = (build) => ({
  mode: build.mode, weight: build.weight,
  parts: build.parts.map(({ id, name, slot, parent, depth }) => ({ id, name, slot, parent, depth })),
  stats: { ergo: build.stats.usefulErgo, recoilV: build.stats.recoilV },
});

/** Una pieza no cambió si sigue siendo la misma, en el mismo lugar de la misma pieza. */
const place = (p) => `${p.parent}|${p.slot}|${p.id}`;

/** Saca de `list` y devuelve el primero que cumple. */
const take = (list, test) => { const i = list.findIndex(test); return i < 0 ? null : list.splice(i, 1)[0]; };

/**
 * swaps: [{ out, in }] una pieza por otra en el mismo lugar; removed y added: las que se
 * van o llegan sin reemplazo; moved: [{ part, from }] las mismas piezas en otro lugar.
 */
export function compare(before, after) {
  const out = [...before], fresh = after.filter((p) => !take(out, (q) => place(q) === place(p)));
  const moved = [], swaps = [], added = [];
  let rest = fresh.filter((p) => { const from = take(out, (q) => q.id === p.id); if (from) moved.push({ part: p, from }); return !from; });
  // Primero se emparejan las del mismo lugar exacto; después, las del mismo tipo de lugar
  // aunque también haya cambiado la pieza que las sostiene.
  for (const same of [(p, q) => p.parent === q.parent && p.slot === q.slot, (p, q) => p.slot === q.slot]) {
    rest = rest.filter((p) => { const old = take(out, (q) => same(p, q)); if (old) swaps.push({ out: old, in: p }); return !old; });
  }
  added.push(...rest);
  return { swaps, removed: out, added, moved, buy: [...swaps.map((s) => s.in), ...added] };
}
