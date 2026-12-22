// Turns "weapon + filters" into a concrete problem: which parts are in play,
// how much they cost and which restrictions must be met.
import { withVariants } from './variants.js';
import { dropDominated, conflictCliques } from './reduce.js';
import { moaScale } from './evaluate.js';
import { sightRule, isRedDot } from './sight.js';
import { say, words } from './messages.js';

/**
 * Which sight is asked for. `optic` can be 'none', 'any', 'magnified', 'zoom:1-4' (that
 * exact combination of zoom levels) or the id of a sight. Except in the first two, the
 * other sights are left out, unless the requested one can only be mounted on another.
 */
const isExactOptic = (optic) => !['none', 'any'].includes(optic);
/** `tactical` can be 'none', 'any', 'has:light-laser' (at least those functions), 'with:light-laser' (only those) or the id of a device. */
const functionsIn = (wanted) => wanted.slice(wanted.indexOf(':') + 1).split('-').filter(Boolean);
const fitsTactical = (m, wanted) => m.tags.includes('tactical') && (wanted === 'any' || (wanted.startsWith('has:') ? functionsIn(wanted).every((f) => m.functions?.includes(f)) : wanted.startsWith('with:') ? m.functions?.join('-') === wanted.slice(5) : m.id === wanted));
const fitsZoom = (m, optic) => (['none', 'any'].includes(optic) ? true : optic === 'magnified' ? m.tags.includes('magnified') : optic.startsWith('zoom:') ? m.zoom?.join('-') === optic.slice(5) : m.id === optic);
/** The type (thermal, night vision…) combines with the zoom; a sight chosen by id overrides the type. */
const fitsOptic = (m, { optic, sightType }) => fitsZoom(m, optic) && (sightType === 'any' || m.id === optic || m.sightType === sightType);
/** The second sight is asked for next to a magnified one. */
export const wantsSecond = (data, { secondSight, optic }) => Boolean(secondSight) && (optic === 'magnified' || Math.max(...(optic.startsWith('zoom:') ? optic.slice(5).split('-').map(Number) : data.mods[optic]?.zoom ?? [0])) > 1);

export const DEFAULTS = {
  mode: 'balanced',        // 'ergo' | 'recoil' | 'balanced'
  weight: 0.5,             // only in 'balanced': 0 = all recoil, 1 = all ergo
  mountsNeedScope: true,   // a mount for magnified sights is only used with one on it, not as the base of a red dot
  opticOnTop: true,        // the sight goes on the dust cover or receiver, not on the barrel or handguard (`optimize` loosens it if there is no other way)
  secondSight: false,      // besides a magnified sight, a red dot or holographic; that one can go in front if it is canted
  ergoCap: true,           // ergo above 100 does not count as an improvement
  minErgo: null,           // ergonomics floor
  maxRecoil: null,         // vertical recoil ceiling, as shown (rounded)
  maxMoa: null,            // MOA cap, as shown (two decimals)
  magazine: true,          // require a magazine
  capacity: null,          // exact rounds of the magazine
  optic: 'any',            // 'none' | 'any' | 'magnified' | 'zoom:1-4' | id of a sight
  sightType: 'any',        // 'any' | 'normal' | 'thermal' | 'night'
  suppressor: 'any',       // 'any' (does not matter) | 'yes' | 'no'
  tactical: 'none',        // laser or flashlight: 'none' | 'any' | 'has:light-laser' | 'with:light-laser' | id of a device
  budget: null,            // RUB, weapon included unless `hasWeapon`
  hasWeapon: false,        // you already own the weapon: its price is not added nor taken from the budget
  barters: false,          // also count barters, at what the requested items cost
  pricedOnly: false,       // only parts that can be bought with money
  availability: null,      // null = everything; or { flea, level (of the character, for the flea market; null = any), quests, traders: { [id]: level } }
  banned: [],
  pinned: [],
  keep: null,              // parts of an already assembled weapon, [{ id, parent, slot }]: it is changed as little as possible
};
/** Kind of place: "mod_tactical_001" and "mod_tactical_002" are the same. */
export const kindOf = (slotName) => slotName.replace(/_?\d+$/, '');
export const ERGO_CAP = 100;

/** Ergo that counts: the game treats any negative sum as 0. */
export const usefulErgo = (ergo, capped) => Math.max(0, capped ? Math.min(ergo, ERGO_CAP) : ergo);

export class BuildError extends Error {
  constructor(code, said) { super(words(said)); this.name = 'BuildError'; this.code = code; this.said = said; }
}

/** Cheapest offer within reach with the given availability, or null. */
export function bestOffer(item, availability, barters = false) {
  let best = null;
  for (const [source, list] of [['trader', item.offers], ['barter', (barters && item.barters) || []]]) for (const o of list) {
    if (availability) {
      if ((availability.traders?.[o.trader] ?? 0) < o.level) continue;
      if (o.quest && !availability.quests) continue;
    }
    if (!best || o.price < best.price) best = { source, ...o };
  }
  if (item.flea != null && (!availability || (availability.flea && (availability.level ?? Infinity) >= (item.fleaLevel ?? 0))) && (!best || item.flea < best.price)) {
    best = { source: 'flea', price: item.flea, at: item.fleaAt, minLevel: item.fleaLevel };
  }
  return best;
}

/** What must be paid for the weapon itself. An already assembled one (`keep`) does not have to be bought either. */
export const gunPrice = ({ opt, gun }) => (opt.hasWeapon || opt.keep ? 0 : gun?.price ?? 0);

/**
 * Which weapon has to be bought. The factory one, whole, even if parts are left over: the market price of the bare weapon is
 * almost never something you can buy that way. If it is not sold, another assembled version; and as a last resort, the bare weapon.
 * `restricted`: it cannot be obtained with that availability. `bare`: a trader sells it without parts for less.
 */
export function weaponOffer(data, weapon, availability, barters = false) {
  const isFactory = (p) => (data.presets.some((q) => q.id === weapon.defaultPreset) ? p.id === weapon.defaultPreset : p.isDefault);
  const own = data.presets.filter((p) => p.weapon === weapon.id), groups = [own.filter(isFactory), own.filter((p) => !isFactory(p)), [weapon]];
  const pick = (av) => {
    for (const group of groups) {
      const [found] = group.map((x) => ({ x, o: bestOffer(x, av, barters) })).filter(({ o }) => o).sort((a, b) => a.o.price - b.o.price);
      if (found) return { ...found.o, ...(found.x === weapon ? {} : { built: true, preset: found.x.id, name: found.x.name, includes: Object.values(found.x.parts).reduce((a, b) => a + b, 0) }) };
    }
    return null;
  };
  const allowed = pick(availability), gun = allowed ?? (availability ? pick(null) : null);
  if (!gun) return null;
  const alone = gun.built && bestOffer({ ...weapon, flea: null }, availability, barters);
  return { ...gun, restricted: !allowed, ...(alone && alone.price < gun.price ? { bare: alone } : {}) };
}

/** The parts that already come with the weapon (with repeats): they are not paid again, and can be used even if not sold separately. */
export function includedIn(data, weapon, opt, gun) {
  if (opt.keep || (gun && !gun.preset)) return [];
  const whole = data.presets.find((p) => p.id === (gun?.preset ?? weapon.defaultPreset));
  return Object.entries(whole?.parts ?? {}).flatMap(([id, count]) => Array(count).fill(id));
}

/** Is it the sight's place on a mount that only accepts magnified sights (rings, bases)? */
export const forScope = (data, owner, slot) => {
  if (owner.category !== 'Mount') return false;
  const fits = slot.allowed.map((id) => data.mods[id]).filter(Boolean);
  return fits.length > 0 && fits.every((m) => m.tags.includes('optic') && m.zoom && Math.max(...m.zoom) > 1);
};

// Filtering and discarding parts is what takes the longest, and it does not depend on the goal or the limits:
// it is kept so that moving the slider does not repeat it.
const preparedCache = new WeakMap();
const MAX_PREPARED = 24;

/** The problem to solve: which parts can go in each slot of the weapon, and what is required of it. */
export function buildProblem(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  if (!preparedCache.has(data)) preparedCache.set(data, new Map());
  const cache = preparedCache.get(data);
  const { mode, weight, minErgo, maxRecoil, ergoCap, engine, budget, hasWeapon, ...filters } = opt;
  const key = JSON.stringify([weaponId, budget != null, filters]);
  const prepared = cache.get(key) ?? prepare(data, weaponId, opt);
  cache.delete(key); // goes back in at the end: the one unused for the longest leaves first
  cache.set(key, prepared);
  if (cache.size > MAX_PREPARED) cache.delete(cache.keys().next().value);
  return prepared(opt);
}

/** Returns a function that builds the problem with another goal or other limits, without repeating the filters. */
function prepare(data, weaponId, opt) {
  const weapon = data.weapons.find((w) => w.id === weaponId);
  if (!weapon) throw new BuildError('unknown_weapon', say('noWeapon'));

  const pinned = new Set(opt.pinned);
  // Banning a part bans it in all its colors, except the one pinned by hand.
  const banned = new Set([...opt.banned, ...withVariants(data, opt.banned).filter((id) => !pinned.has(id))]);
  const offerCache = new Map();
  const offer = (id) => {
    if (!offerCache.has(id)) offerCache.set(id, bestOffer(data.mods[id], opt.availability, opt.barters));
    return offerCache.get(id);
  };
  const isOptic = (m) => m.tags.includes('optic');
  const exact = isExactOptic(opt.optic) || opt.sightType !== 'any';
  // Some sights are mounted on another one (the G36 red dot on top of its scope).
  const stacked = exact && !walk(data, weapon, (m) => !isOptic(m) || fitsOptic(m, opt)).some((m) => isOptic(m));
  const isSecond = wantsSecond(data, opt) ? (m) => isRedDot(m) && !fitsOptic(m, opt) : null;
  const needs = [opt.magazine && 'magazine', opt.optic !== 'none' && 'optic', isSecond && 'second',
    opt.suppressor === 'yes' && 'suppressor', opt.tactical !== 'none' && 'tactical'].filter(Boolean);
  const meets = (id, need) => (need === 'tactical' ? fitsTactical(data.mods[id], opt.tactical) : need === 'second' ? isSecond(data.mods[id]) : need === 'optic' && exact ? isOptic(data.mods[id]) && fitsOptic(data.mods[id], opt) : data.mods[id].tags.includes(need));
  // Only one sight per weapon: otherwise some builds would carry two for one point of ergo.
  // Pinning a second one by hand (for example, a side red dot) lifts the rule.
  const byHand = opt.pinned.filter((id) => data.mods[id] && isOptic(data.mods[id]));
  const extra = byHand.filter((id) => isSecond?.(data.mods[id])), main = byHand.filter((id) => !extra.includes(id));
  const single = opt.optic !== 'none' && !stacked && main.every((id) => !exact || fitsOptic(data.mods[id], opt)) && main.length < 2;
  // What you already own does not have to be obtained: it is valid even if it is not sold today.
  const owned = new Set((opt.keep ?? []).map((p) => p.id));
  const gun = weaponOffer(data, weapon, opt.availability, opt.barters), included = includedIn(data, weapon, opt, gun);
  const obtainable = (id) => !(opt.availability || opt.pricedOnly || opt.budget != null) || Boolean(offer(id));
  // Those that cannot be obtained separately: there are only the ones the weapon brings.
  const limited = new Set(included.filter((id) => !obtainable(id)));
  const allowed = (id) => {
    const m = data.mods[id];
    if (!m || banned.has(id)) return false;
    if (m.conflicts.includes(weapon.id) || weapon.conflicts.includes(id)) return false;
    if (!obtainable(id) && !owned.has(id) && !limited.has(id)) return false;
    if (opt.suppressor === 'no' && m.tags.includes('suppressor')) return false;
    if (opt.capacity != null && m.tags.includes('magazine') && m.capacity !== opt.capacity) return false;
    if (exact && !stacked && isOptic(m) && !fitsOptic(m, opt) && !isSecond?.(m) && !pinned.has(id)) return false;
    return true;
  };

  // Memoized walk: a part is usable if it is allowed and all its required
  // slots can be filled with parts that are usable too.
  const viable = new Map(), misplaced = opt.opticOnTop ? sightRule(data, weapon, opt.opticOnTop, isSecond) : () => false;
  const slotsById = new Map();
  const prune = (owner) => owner.slots.map((s) => {
    const key = `${owner.id}/${s.id}`;
    const slot = { key, id: s.id, name: s.name, owner: owner.id, required: s.required || (opt.mountsNeedScope && !pinned.has(owner.id) && forScope(data, owner, s)), allowed: s.allowed.filter((id) => isViable(id) && !misplaced(owner.id, id)) };
    slotsById.set(key, slot);
    return slot;
  });
  function isViable(id) {
    if (viable.has(id)) return viable.get(id);
    let ok = allowed(id);
    if (ok) ok = prune(data.mods[id]).every((s) => !s.required || s.allowed.length > 0);
    viable.set(id, ok);
    return ok;
  }
  /** If what is missing is on the flea market but needs a higher level, from which one it can be obtained. */
  const unlocks = (ids) => {
    const { flea, level } = opt.availability ?? {};
    if (!flea || level == null) return null;
    const from = Math.min(...ids.filter((id) => !banned.has(id) && data.mods[id]?.flea != null).map((id) => data.mods[id].fleaLevel));
    return from > level && from < Infinity ? say('unlock', from, level) : null;
  };
  const rootSlots = prune(weapon);
  const stuck = rootSlots.find((s) => s.required && !s.allowed.length);
  if (stuck) {
    const tips = [opt.availability && 'tipTraders', opt.availability?.flea && opt.availability.level != null && 'tipLevel', opt.pricedOnly && 'tipPriced', opt.budget != null && 'tipBudget', opt.banned.length && 'tipVetoes'].filter(Boolean);
    throw new BuildError('infeasible', say('slotStuck', stuck.name, unlocks(weapon.slots.find((s) => s.id === stuck.id).allowed), tips.map((id) => say(id))));
  }

  // `original` keeps the list unreduced, to compare equivalent slots.
  for (const s of slotsById.values()) s.original = s.allowed;

  // Topological order (parents before children) and slots that can really be reached.
  const slotsIn = (byId) => {
    const own = new Map();
    return (id) => {
      if (!own.has(id)) own.set(id, (id === weapon.id ? weapon : data.mods[id]).slots.map((s) => byId.get(`${id}/${s.id}`)));
      return own.get(id);
    };
  };
  const topological = (ownSlots) => {
    const order = [];
    const seen = new Set();
    (function visit(id) {
      seen.add(id);
      for (const s of ownSlots(id)) for (const c of s.allowed) if (!seen.has(c)) visit(c);
      order.push(id);
    })(weapon.id);
    return order.reverse();
  };
  const aim = opt.maxMoa == null ? null : aimFor(data, weapon, opt.maxMoa);
  /** Removes what is superfluous in those slots (it modifies them) and derives everything else. */
  const reduce = (byId) => {
    const ownSlots = slotsIn(byId);
    let order = topological(ownSlots);
    // Removing parts makes conflicts disappear, and that allows removing others: it is repeated.
    for (let before = Infinity; opt.reduce !== false && order.length < before;) {
      before = order.length;
      const all = order.flatMap(ownSlots);
      const kept = dropDominated({
        mods: data.mods, slots: all, slotsOf: ownSlots, pinned: new Set([...pinned, ...owned, ...(opt.ignorePrice ? limited : included)]), kindOf: (s) => (opt.keep ? kindOf(s.name) : ''), inPlay: new Set(order.slice(1)),
        priceOf: (id) => (limited.has(id) ? Infinity : opt.ignorePrice ? 0 : offer(id)?.price ?? Infinity), // What only breaks ties does not matter when looking for ergo and recoil.
        secondary: (id) => { const m = data.mods[id]; return opt.ignorePrice || opt.onlyStats ? [] : [m.coi ?? 0, m.coi ? 1 : 0, m.coi ? 0 : 1, -(m.accuracy ?? 0), m.burn ?? 1, m.heat ?? 1, -(m.cooling ?? 1), m.load ?? 0, m.check ?? 0, m.jam ?? 0, m.weight]; }, // all of them: less is better (with and without a barrel are not compared)
        needsMet: (id) => needs.filter((n) => meets(id, n)), takesTurn: (id) => (single || isSecond) && isOptic(data.mods[id]), aim,
      });
      all.forEach((s, i) => { s.allowed = kept[i]; });
      order = topological(ownSlots);
    }
    return { byId, ownSlots, ...derive(order, ownSlots) };
  };

  /** Everything derived from the options left in each slot. */
  const derive = (order, ownSlots) => {
    const items = order.filter((id) => id !== weapon.id);
    const inPlay = new Set(items);
    const slots = order.flatMap(ownSlots).filter((s) => s.allowed.length);

    // Maximum copies of each part that can coexist: each slot takes a single
    // option, so the maximum is taken among options and the sum among slots.
    // The tighter the bound, the faster the solver proves the optimum.
    const index = new Map(order.map((id, i) => [id, i]));
    const copies = new Map();
    for (let i = order.length - 1; i >= 0; i--) {
      const total = new Uint16Array(order.length);
      for (const s of ownSlots(order[i])) {
        const best = new Uint16Array(order.length);
        for (const c of s.allowed) {
          const sub = copies.get(c);
          for (let k = i + 1; k < sub.length; k++) if (sub[k] > best[k]) best[k] = sub[k];
        }
        for (let k = i + 1; k < best.length; k++) total[k] += best[k];
      }
      total[i] = 1;
      copies.set(order[i], total);
    }
    const maxCount = new Map(order.map((id) => [id, copies.get(weapon.id)[index.get(id)]]));

    const conflicts = [];
    const known = new Set();
    for (const a of items) {
      for (const b of data.mods[a].conflicts) {
        if (a === b || !inPlay.has(b)) continue;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (!known.has(key)) { known.add(key); conflicts.push(a < b ? [a, b] : [b, a]); }
      }
    }
    const cliques = conflictCliques({ order, slotsOf: ownSlots, conflicts });
    const slotBlocks = []; // part `item` disables slot `slot`
    for (const a of items) {
      for (const sid of data.mods[a].blocksSlots) for (const s of slots) if (s.id === sid) slotBlocks.push({ item: a, slot: s });
    }
    return { order, items, inPlay, slots, maxCount, conflicts, cliques, slotBlocks };
  };
  const candidates = topological(slotsIn(slotsById)).length - 1;
  const d = reduce(slotsById);

  // "At least one part of this type" requirements. If the weapon does not admit it even
  // without filters (a sight on a weapon without rails) it is reported and we go on.
  const warnings = [];
  const requirements = [];
  const ask = (tag, label) => {
    const options = d.items.filter((id) => meets(id, tag));
    if (options.length) requirements.push({ tag, label, items: options, once: tag === 'optic' ? single : tag === 'second' && extra.length < 2 });
    else if (tag === 'optic' && opt.optic === 'magnified' ? reachable(data, weapon).some((m) => fitsOptic(m, opt)) : reachable(data, weapon).some((m) => m.tags.includes(tag))) throw new BuildError('infeasible', say('noneFor', label, unlocks(reachable(data, weapon).map((m) => m.id).filter((id) => meets(id, tag)))));
    else if (tag === 'second') throw new BuildError('infeasible', say('noRoom', label));
    else warnings.push(say('unsupported', label));
  };
  if (opt.magazine) ask('magazine', say('magazine', opt.capacity));
  if (opt.optic === 'any') ask('optic', say('sight', opt.sightType));
  else if (opt.optic === 'magnified') ask('optic', say('magnified', opt.sightType));
  else if (opt.optic !== 'none') {
    const zoom = opt.optic.startsWith('zoom:');
    const name = zoom ? say('zoomed', opt.sightType, opt.optic.slice(5)) : data.mods[opt.optic]?.name ?? say('chosenSight');
    if (!d.items.some((id) => meets(id, 'optic'))) throw new BuildError('infeasible', say('cannotUse', name));
    ask('optic', name);
  }
  if (isSecond) ask('second', say('secondSight'));
  if (opt.suppressor === 'yes') ask('suppressor', say('suppressor'));
  if (opt.tactical !== 'none') {
    ask('tactical', ['any', 'has:'].includes(opt.tactical) ? say('anyTactical') : /^(has|with):/.test(opt.tactical)
      ? say('tactical', functionsIn(opt.tactical), opt.tactical.startsWith('with:')) : data.mods[opt.tactical]?.name ?? say('chosenTactical'));
  }
  for (const id of pinned) {
    if (!d.inPlay.has(id)) throw new BuildError('infeasible', say('pinnedBlocked', data.mods[id]?.name ?? id));
  }

  return (current) => {
    const problem = {
      data, weapon, opt: current, candidates, requirements, pinned: [...pinned], obtainable, offer, gun, included, limited, warnings, aim, ...d,
      /** Leaves in each slot only the given parts. It works on a copy: what is prepared is used again. */
      restrict(keep) {
        // From the leaves to the weapon: with nothing for a required place, the part that has it is useless too.
        const copy = new Map(problem.byId), unusable = new Set();
        for (const owner of [...problem.order].reverse()) for (const s of problem.ownSlots(owner)) {
          const allowed = s.allowed.filter((c) => !unusable.has(c) && (!keep.has(s) || keep.get(s).has(c)));
          copy.set(s.key, { ...s, allowed });
          if (s.required && !allowed.length) unusable.add(owner);
        }
        problem.stuck = unusable.has(weapon.id); // no build is left
        const less = reduce(copy);
        Object.assign(problem, less, { requirements: requirements.map((r) => ({ ...r, items: r.items.filter((id) => less.inPlay.has(id)) })) });
      },
    };
    return problem;
  };
}

/**
 * The MOA cap as a sum. MOA = dispersion × (1 − accuracy), and the dispersion is the barrel's or, if there is
 * none, the weapon's. To meet the cap, each dispersion needs a certain accuracy (in hundredths).
 * The weapon starts out owing its own; a barrel cancels that debt and brings its own; the rest add their accuracy.
 * The build complies if the total does not end up below 0.
 */
function aimFor(data, weapon, maxMoa) {
  const needs = (coi) => (coi ? Math.ceil(100 * (1 - (maxMoa + 0.00499) / (coi * moaScale(weapon))) - 1e-6) : -1e6); // without dispersion there is nothing to meet
  const own = needs(weapon.coi);
  return (id) => {
    if (id === weapon.id) return -own;
    const { coi, accuracy = 0 } = data.mods[id];
    return Math.round(accuracy * 100) + (coi ? own - needs(coi) : 0);
  };
}

/** Parts reachable from the weapon going only through those that satisfy `ok`. */
function walk(data, weapon, ok = () => true) {
  const banned = new Set(weapon.conflicts);
  const seen = new Set();
  const stack = weapon.slots.flatMap((s) => s.allowed);
  while (stack.length) {
    const id = stack.pop();
    const m = data.mods[id];
    if (seen.has(id) || banned.has(id) || m.conflicts.includes(weapon.id) || !ok(m)) continue;
    seen.add(id);
    stack.push(...m.slots.flatMap((s) => s.allowed));
  }
  return [...seen].map((id) => data.mods[id]);
}

const reachCache = new WeakMap();
/** Parts that could end up mounted on the weapon, ignoring filters. */
export function reachable(data, weapon) {
  if (!reachCache.has(weapon)) reachCache.set(weapon, walk(data, weapon));
  return reachCache.get(weapon);
}
