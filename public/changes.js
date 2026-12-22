// What has to change to go from one assembled build to another.

/** What must be kept of a build to compare it later, with the goal it had. */
export const snapshot = (build) => ({
  mode: build.mode, weight: build.weight,
  parts: build.parts.map(({ id, name, slot, parent, depth }) => ({ id, name, slot, parent, depth })),
  stats: { ergo: build.stats.usefulErgo, recoilV: build.stats.recoilV },
});

/** A part did not change if it is still the same one, in the same place of the same part. */
const place = (p) => `${p.parent}|${p.slot}|${p.id}`;

/** Takes out of `list` and returns the first one that satisfies the test. */
const take = (list, test) => { const i = list.findIndex(test); return i < 0 ? null : list.splice(i, 1)[0]; };

/**
 * swaps: [{ out, in }] one part for another in the same place; removed and added: the ones that
 * leave or arrive without a replacement; moved: [{ part, from }] the same parts in another place.
 */
export function compare(before, after) {
  const out = [...before], fresh = after.filter((p) => !take(out, (q) => place(q) === place(p)));
  const moved = [], swaps = [], added = [];
  let rest = fresh.filter((p) => { const from = take(out, (q) => q.id === p.id); if (from) moved.push({ part: p, from }); return !from; });
  // First those of the exact same place are paired; then, those of the same kind of place
  // even if the part that holds them changed too.
  for (const same of [(p, q) => p.parent === q.parent && p.slot === q.slot, (p, q) => p.slot === q.slot]) {
    rest = rest.filter((p) => { const old = take(out, (q) => same(p, q)); if (old) swaps.push({ out: old, in: p }); return !old; });
  }
  added.push(...rest);
  return { swaps, removed: out, added, moved, buy: [...swaps.map((s) => s.in), ...added] };
}
