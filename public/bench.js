// Orden de armado: primero lo que va directo en el arma, después lo que va sobre esas piezas, y así.

export const kindOf = (slot) => slot.replace(/^mod_/, '').replace(/_?\d+$/, '').replace(/_(akms|axis)$/, '');

/** Camino desde el arma hasta cada pieza: distingue dos piezas iguales. `parts` viene con cada pieza después de su dueña. */
export function pathsOf(parts) {
  const at = [''];
  return parts.map((p) => (at[p.depth] = `${at[p.depth - 1]}/${p.slot}:${p.id}`));
}

/**
 * Reparte las piezas en pasos. Cada paso tiene grupos, uno por pieza dueña (`owner`: su índice, o -1 si es el arma),
 * y cada grupo sus lugares; `index` es la pieza puesta, o null si el lugar queda vacío.
 * nth/of: cuál de los lugares del mismo tipo es, cuando la dueña tiene varios.
 * `order` son los índices de las piezas en el orden en que se ponen.
 */
export function steps(weapon, parts, showEmpty = false) {
  const children = new Map([[-1, new Map()]]), stack = [-1], out = [], order = [];
  parts.forEach((p, i) => { children.set(i, new Map()); children.get(stack[p.depth - 1]).set(p.slot, i); stack[p.depth] = i; });
  for (let owners = [-1]; owners.length;) {
    const groups = [], next = [];
    for (const owner of owners) {
      const { slots, accepts = {} } = owner < 0 ? weapon : parts[owner], tiles = [];
      for (const slot of slots) {
        const index = children.get(owner).get(slot) ?? null, same = slots.filter((s) => kindOf(s) === kindOf(slot));
        if (index === null && !showEmpty) continue;
        tiles.push({ index, slot, owner, kind: kindOf(slot), accepts: accepts[slot] ?? [], nth: same.indexOf(slot) + 1, of: same.length });
        if (index !== null) next.push(index);
      }
      if (tiles.length) groups.push({ owner, tiles });
    }
    if (groups.length) out.push(groups);
    order.push(...next);
    owners = next;
  }
  return { steps: out, order };
}
