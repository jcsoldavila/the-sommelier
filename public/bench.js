// Assembly order: first what goes directly on the weapon, then what goes on those parts, and so on.

export const kindOf = (slot) => slot.replace(/^mod_/, '').replace(/_?\d+$/, '').replace(/_(akms|axis)$/, '');

/** Path from the weapon to each part: it tells two equal parts apart. `parts` comes with each part after its owner. */
export function pathsOf(parts) {
  const at = [''];
  return parts.map((p) => (at[p.depth] = `${at[p.depth - 1]}/${p.slot}:${p.id}`));
}

/**
 * Splits the parts into steps. Each step has groups, one per owner part (`owner`: its index, or -1 if it is the weapon),
 * and each group its places; `index` is the installed part, or null if the place stays empty.
 * nth/of: which of the places of the same kind it is, when the owner has several.
 * `order` holds the indices of the parts in the order they are installed.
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
