// Parts that cannot be banned because they are the only option, and which filter leaves them that way.
import { possible } from './optimizer.js';
import { withVariants } from './variants.js';
import { buildProblem, DEFAULTS } from './problem.js';

/** Filters that limit what can be obtained. Each one: whether it is set and what it looks like loosened. */
const ACCESS = {
  flea: (o) => o.availability && !o.availability.flea && { availability: { ...o.availability, flea: true } },
  level: (o) => o.availability?.flea && o.availability.level != null && { availability: { ...o.availability, level: null } },
  traders: (o, data) => o.availability && data.traders.some((t) => (o.availability.traders?.[t.id] ?? 0) < t.maxLevel) && { availability: { ...o.availability, traders: Object.fromEntries(data.traders.map((t) => [t.id, t.maxLevel])) } },
  quests: (o) => o.availability && !o.availability.quests && { availability: { ...o.availability, quests: true } },
  barters: (o) => !o.barters && (o.availability || o.pricedOnly || o.budget != null) && { barters: true },
  pricedOnly: (o) => o.pricedOnly && { pricedOnly: false },
  budget: (o) => o.budget != null && { budget: null },
  minErgo: (o) => o.minErgo != null && { minErgo: null },
  maxRecoil: (o) => o.maxRecoil != null && { maxRecoil: null },
  maxMoa: (o) => o.maxMoa != null && { maxMoa: null },
  banned: (o) => o.banned.length > 1 && { banned: o.banned.slice(-1) }, // the last one is the one being tried
  pinned: (o) => o.pinned.length > 0 && { pinned: [] },
};
/** Filters that say what the weapon must have. */
const WANTED = {
  optic: (o) => !['any', 'none'].includes(o.optic) && { optic: 'any' },
  sightType: (o) => o.sightType !== 'any' && { sightType: 'any' },
  sight: (o) => o.optic !== 'none' && { optic: 'none', sightType: 'any' },
  second: (o) => o.secondSight && { secondSight: false },
  mountsNeedScope: (o) => o.mountsNeedScope && { mountsNeedScope: false },
  capacity: (o) => o.capacity != null && { capacity: null },
  magazine: (o) => o.magazine && { magazine: false, capacity: null },
  suppressor: (o) => o.suppressor !== 'any' && { suppressor: 'any' },
  tactical: (o) => o.tactical !== 'none' && { tactical: 'none' },
};
const ROLES = ['magazine', 'optic', 'suppressor', 'tactical'];

/**
 * The parts of `pieces` that cannot be banned because without them no build is left, and why:
 * { [id]: { access, wanted, together } }
 *   access  availability filters that, loosening just one, leave another option, with an example
 *   wanted  requirements that, changing just one, leave another option
 *   together  if none is enough alone, the ones to loosen at the same time
 * All three lists empty: the game has nothing to replace it with.
 */
export async function findLocks(data, weaponId, options, pieces) {
  let opt = { ...DEFAULTS, ...options };
  if ((opt.minErgo != null || opt.maxRecoil != null || opt.maxMoa != null) && !await possible(data, weaponId, opt)) opt = { ...opt, minErgo: null, maxRecoil: null, maxMoa: null }; // it was already unmet: no part is to blame
  if (opt.secondSight && !await possible(data, weaponId, opt)) opt = { ...opt, secondSight: false }; // the second sight did not fit: the build goes without it
  // Banning a pinned part also unpins it.
  const without = (o, ids) => ({ ...o, pinned: o.pinned.filter((id) => !withVariants(data, ids).includes(id)), banned: [...o.banned, ...ids] });
  // Many are banned together: if a build is still left, none is unique. Otherwise the group is split.
  const locked = [];
  const search = async (ids) => {
    if (!ids.length || await possible(data, weaponId, without(opt, ids))) return;
    if (ids.length === 1) { locked.push(ids[0]); return; }
    const half = ids.length >> 1;
    await search(ids.slice(0, half));
    await search(ids.slice(half));
  };
  await search([...new Set(pieces)]);
  const out = {};
  for (const id of locked) out[id] = await explain(data, weaponId, without(opt, [id]), id);
  return out;
}

/** Why there is no build with `opt`, which already bans the part. */
async function explain(data, weaponId, opt, piece) {
  const open = (o) => possible(data, weaponId, o);
  const active = (group) => Object.keys(group).filter((id) => group[id](opt, data));
  const relax = (ids) => ids.reduce((o, id) => ({ ...o, ...({ ...ACCESS, ...WANTED })[id](o, data) }), opt);
  const single = async (group) => { const out = []; for (const id of active(group)) if (await open(relax([id]))) out.push(id); return out; };

  const access = [];
  for (const id of await single(ACCESS)) access.push({ id, example: await example(data, weaponId, relax([id]), piece) });
  let wanted = await single(WANTED);
  // "No sight" and "no magazine" come last: only if loosening which one is asked for is not enough.
  if (wanted.some((id) => id === 'optic' || id === 'sightType')) wanted = wanted.filter((id) => id !== 'sight');
  if (wanted.includes('capacity')) wanted = wanted.filter((id) => id !== 'magazine');

  let together = [];
  if (!access.length) for (const pool of [active(ACCESS), wanted.length ? [] : [...active(ACCESS), ...active(WANTED)]]) {
    if (together.length || pool.length < 2 || !await open(relax(pool))) continue;
    together = pool;
    for (const id of pool) { const rest = together.filter((x) => x !== id); if (await open(relax(rest))) together = rest; }
  }
  return { access, wanted, together };
}

/** With the filter loosened, the cheapest part that does the job of the banned one. */
async function example(data, weaponId, opt, piece) {
  const { tags, category } = data.mods[piece], role = ROLES.find((t) => tags.includes(t));
  const problem = buildProblem(data, weaponId, { ...opt, reduce: false, opticOnTop: false, secondSight: false });
  // If it is something requested (a zoom level, a suppressor…), only those that meet the request will do.
  const asked = problem.requirements.find((r) => r.tag === role)?.items;
  const price = (id) => problem.offer(id)?.price ?? Infinity;
  const options = (asked ?? problem.items.filter((id) => (role ? data.mods[id].tags.includes(role) : data.mods[id].category === category)))
    .filter((id) => !opt.pinned.includes(id)).sort((a, b) => price(a) - price(b) || a.localeCompare(b));
  for (const id of options.slice(0, 15)) {
    if (await possible(data, weaponId, { ...opt, pinned: [...opt.pinned, id] })) return { id, name: data.mods[id].name, offer: problem.offer(id) };
  }
  return null;
}
