// Entry point of the optimizer: picks an engine, chains the stages and builds the answer.
import { buildProblem, BuildError, DEFAULTS, ERGO_CAP, usefulErgo, gunPrice, wantsSecond } from './problem.js';
import { ParetoEngine, MAX_FLAGS, IMPOSSIBLE, E_UNIT, R_UNIT, eu, limitsOf, ru } from './pareto.js';
import { withMilp, milp } from './milp.js';
import { flatten, statsOf, MOA, moaScale } from './evaluate.js';
import { hasFrontOptic, frontReason, isRedDot } from './sight.js';
import { say } from './messages.js';

export function describe(problem, build) {
  const { data, weapon: w, weapon, opt, gun, warnings } = problem;
  // What already comes with the weapon is not paid, up to the quantity it brings.
  const spare = [...problem.included ?? []];
  const offer = (id) => { const i = spare.indexOf(id); if (i < 0) return problem.offer(id); spare.splice(i, 1); return { source: 'included', price: 0 }; };
  const slotName = (owner, sid) => (owner === weapon.id ? weapon : data.mods[owner]).slots.find((s) => s.id === sid).name;
  /** Which part categories fit in each place: the app shows them by name. */
  const accepts = (id) => Object.fromEntries((id === w.id ? weapon : data.mods[id]).slots.map((s) => [s.name, [...new Set(s.allowed.map((x) => data.mods[x]?.category).filter(Boolean))]]));
  const parts = flatten(build).slice(1).map((p) => {
    const m = data.mods[p.id];
    return {
      id: p.id, name: m.name, nameEs: m.nameEs, short: m.short, category: m.category, slot: slotName(p.parent, p.slotId), parent: p.parent, depth: p.depth, slots: m.slots.map((s) => s.name), accepts: accepts(p.id),
      ergo: m.ergo, recoil: m.recoil, weight: m.weight, tags: m.tags, capacity: m.capacity, load: m.load, check: m.check, jam: m.jam, zoom: m.zoom, accuracy: m.accuracy, moa: m.coi ? Number((m.coi * MOA).toFixed(2)) : undefined, functions: m.functions, laser: m.laser, offer: offer(p.id), wiki: m.wiki,
    };
  });
  const stats = statsOf(data, build);
  return {
    weapon: { id: w.id, name: w.name, nameEs: w.nameEs, short: w.short, ergo: w.ergo, recoilV: w.recoilV, recoilH: w.recoilH, category: w.category, caliber: w.caliber, fireRate: w.fireRate, slots: weapon.slots.map((s) => s.name), accepts: accepts(w.id) },
    mode: opt.mode, weight: opt.weight, warnings, build, parts,
    stats: { ...stats, usefulErgo: usefulErgo(stats.ergo, opt.ergoCap) },
    price: {
      weapon: gun, parts: parts.reduce((s, p) => s + (p.offer?.price ?? 0), 0),
      hasWeapon: opt.hasWeapon, total: parts.reduce((s, p) => s + (p.offer?.price ?? 0), opt.hasWeapon ? 0 : gun?.price ?? 0),
      unpriced: parts.filter((p) => !p.offer).map((p) => p.id),
    },
  };
}

// The extremes (max. ergo and min. recoil) do not depend on the mode or the weight: they are
// kept so that moving the balance control does not compute them again.
const extremesCache = new WeakMap();
function cachedExtremes(data, weaponId, opt) {
  if (!extremesCache.has(data)) extremesCache.set(data, new Map());
  const cache = extremesCache.get(data);
  const { mode, weight, ...rest } = opt;
  const key = JSON.stringify([weaponId, rest]);
  if (!cache.has(key)) {
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    cache.set(key, {});
  }
  return cache.get(key);
}

const infeasible = (problem) => {
  if (problem.opt.budget != null) return new BuildError('infeasible', say('overBudget'));
  const asked = [...problem.requirements.map((r) => r.label), ...problem.pinned.map((id) => problem.data.mods[id].name)];
  return new BuildError('infeasible', asked.length > 1 ? say('together', asked) : say('noBuild'));
};

const pointStats = (problem, p) => {
  const mod = p.r * R_UNIT;
  return { ergo: Number((p.e * E_UNIT).toFixed(2)), recoilV: Number((problem.weapon.recoilV * (1 + mod)).toFixed(2)), recoilH: Number((problem.weapon.recoilH * (1 + mod)).toFixed(2)) };
};

/** Does it use more copies than the weapon brings of a part that cannot be obtained separately? The Pareto engine does not count them. */
const overuses = (problem, items) => problem.limited.size > 0 && [...items].some(([id, count]) => problem.limited.has(id) && count > problem.included.filter((x) => x === id).length);
class Overuse extends Error {}

/** The same operations as MilpEngine, on top of the Pareto engine. */
function paretoOps(problem) {
  const engine = new ParetoEngine(problem);
  const cap = problem.opt.ergoCap ? eu(ERGO_CAP) : Infinity;
  const useful = (p) => Math.max(0, Math.min(p.e, cap));
  const { minE, maxR } = limitsOf(problem);
  const run = (score) => {
    const p = engine.search((q) => {
      const miss = Math.max(0, minE - q.e) + Math.max(0, q.r - maxR);
      return miss > 0 ? [IMPOSSIBLE + miss, 0] : score(q);
    });
    if (p && overuses(problem, ParetoEngine.usage(p).items)) throw new Overuse(); // solved by the other engine, which does count them
    return p && { e: useful(p), r: p.r };
  };
  return {
    extremeErgo: () => run((p) => [-useful(p), p.r]),
    extremeRecoil: () => run((p) => [p.r, -useful(p)]),
    minRecoilFrom: (e) => run((p) => (useful(p) >= e ? [p.r, -useful(p)] : [IMPOSSIBLE + e - useful(p), 0])),
    balanced(E, R, weight) {
      const dE = E.e - R.e, dR = E.r - R.r;
      if (dE <= 0 || dR <= 0) return E; // nothing to give up
      return run((p) => {
        const a = (weight * (E.e - useful(p))) / dE, b = ((1 - weight) * (p.r - R.r)) / dR;
        return [Math.max(a, b), a + b];
      });
    },
  };
}

const marketCache = new WeakMap();
/**
 * Ergo, recoil and price at once is a job for the solver, and with every part it takes forever. Here we
 * find which parts can be in the winning build, to give it only those. The key is putting a value on each
 * rouble: with a fixed `rate`, "recoil + rate × price" is a single number per part and the Pareto engine solves it
 * right away. Adjusting `rate` until the build just fits gives a bound very close to the optimum.
 */
class Market {
  constructor(problem) {
    const { data: { mods }, weapon, offer } = problem;
    this.p = problem;
    this.ergo = (id) => eu((id === weapon.id ? weapon : mods[id]).ergo);
    this.recoil = (id) => (id === weapon.id ? 0 : ru(mods[id].recoil));
    // What comes with the weapon goes at 0 in all its copies, even if it brings only one: it is a bound, and still good for
    // discarding. What is really paid is told by `paid`.
    this.own = new Map(Object.entries(Object.groupBy(problem.included, (id) => id)).map(([id, list]) => [id, list.length]));
    this.price = (id) => (id === weapon.id || this.own.has(id) ? 0 : offer(id)?.price ?? 0);
    this.paid = (id, count) => (id === weapon.id ? 0 : (count <= (this.own.get(id) ?? 0) ? 0 : problem.limited.has(id) ? Infinity : (count - (this.own.get(id) ?? 0)) * (offer(id)?.price ?? 0)));
    this.engines = new Map();
  }

  static of(problem) { // what is prepared is the same even if the amount changes
    if (!marketCache.has(problem.byId)) marketCache.set(problem.byId, new Market(buildProblem(problem.data, problem.weapon.id, problem.opt))); // one of its own: `restrict` modifies the one it receives
    return marketCache.get(problem.byId);
  }

  /** goal 'recoil': cost = recoil, with an ergo floor. goal 'ergo': cost = −ergo, with a recoil ceiling. rate Infinity: price only. */
  engine(goal, rate) {
    const key = `${goal}|${rate}`;
    if (!this.engines.has(key)) {
      if (this.engines.size >= 60) this.engines.delete(this.engines.keys().next().value);
      const cost = goal === 'recoil' ? this.recoil : (id) => -this.ergo(id), axis = goal === 'recoil' ? this.ergo : (id) => -this.recoil(id);
      this.engines.set(key, new ParetoEngine(this.p, (id) => ({ e: axis(id), r: rate === Infinity ? this.price(id) : cost(id) + rate * this.price(id) })));
    }
    return this.engines.get(key);
  }

  /** The lowest cost build with that `rate`, among those that reach `floor`. */
  best(goal, rate, floor) {
    const point = this.engine(goal, rate).search((q) => (q.e < floor ? [IMPOSSIBLE + floor - q.e, 0] : [q.r, 0]));
    if (!point) return null;
    const out = { e: 0, r: 0, price: 0, paid: 0 };
    for (const [id, count] of ParetoEngine.usage(point).items) { out.e += count * this.ergo(id); out.r += count * this.recoil(id); out.price += count * this.price(id); out.paid += this.paid(id, count); }
    out.cost = goal === 'recoil' ? out.r : -out.e;
    return out;
  }

  /**
   * Bound on the lowest cost spending up to `money`: { rate, low, found }. No build goes below `low`, and `found`
   * is the best one found (with infinite recoil if none really fitted). null: there is none. `enough(low, found)` allows stopping early.
   */
  bound(goal, floor, money, enough = () => false) {
    const free = this.best(goal, 0, floor);
    if (!free) return null;
    if (free.paid <= money) return { rate: 0, low: free.cost, found: free };
    let over = free, under = this.best(goal, Infinity, floor);
    if (under.price > money) return null;
    let out = { rate: 0, low: free.cost, found: under.paid <= money ? under : { e: -Infinity, r: Infinity, cost: Infinity } };
    if (free.price <= money) return out;
    for (let i = 0; i < 12 && under.cost > over.cost && !enough(out.low, out.found); i++) {
      const rate = Number(((under.cost - over.cost) / (over.price - under.price)).toPrecision(8));
      const at = this.best(goal, rate, floor), low = at.cost + rate * (at.price - money);
      if (low > out.low) out = { ...out, rate, low };
      if (at.paid <= money && at.cost < out.found.cost) out = { ...out, found: at };
      if (at.cost + rate * at.price >= under.cost + rate * under.price - 1e-6) break; // there is nothing between the two
      if (at.price > money) over = at; else under = at;
    }
    return out;
  }

  /** Which parts, and in which slot, a build with ergo ≥ e, recoil ≤ r and price ≤ money can have. */
  within(e, r, money) {
    const sets = [];
    for (const [goal, floor, most] of [['recoil', e, r], ['ergo', -r, -e]]) {
      const b = this.bound(goal, floor, money);
      if (!b) return null;
      for (const [rate, limit] of b.rate ? [[b.rate, most + b.rate * money + 1e-6]] : [[0, most], [Infinity, money]]) if (limit < Infinity) sets.push(this.engine(goal, rate).usable(floor, limit));
    }
    if (!sets.length) sets.push(this.engine('recoil', Infinity).usable(e, money));
    const [first, ...rest] = sets;
    return first && new Map([...first].map(([slot, ids]) => [slot, new Set([...ids].filter((id) => rest.every((k) => k.get(slot).has(id))))]));
  }
}
const moneyFor = (problem) => problem.opt.budget - gunPrice(problem);

/** The same operations as `paretoOps`, with a budget: `Market` sets the bounds and the solver finishes. */
function budgetOps(problem, solve) {
  const { data, weapon, opt } = problem, { minE, maxR } = limitsOf(problem), money = moneyFor(problem), market = Market.of(problem);
  const cap = opt.ergoCap ? eu(ERGO_CAP) : Infinity, useful = (e) => Math.max(0, Math.min(e, cap));
  const atLeast = (e) => Math.max(minE, e > 0 ? e : -Infinity);
  /** Solves among the builds with ergo ≥ e and recoil ≤ r. */
  const inside = (e, r, run) => {
    const keep = market.within(e, r, money);
    if (!keep) return null;
    const p = buildProblem(data, weapon.id, opt);
    p.restrict(keep);
    if (p.stuck || !p.requirements.every((q) => q.items.length) || !p.pinned.every((id) => p.inPlay.has(id))) return null;
    // The window comes from a bound: if there was really none inside, the solver can bring one from outside.
    const got = solve(p, run);
    return got && got.e >= useful(e) && got.r <= r + 1e-6 ? got : null;
  };
  const minRecoil = (e, run) => {
    const b = market.bound('recoil', e, money);
    return b && b.low <= maxR + 1e-6 ? inside(e, Math.min(maxR, b.found.r), run) : null;
  };
  return {
    extremeRecoil: () => minRecoil(minE, (m) => m.extremeRecoil()),
    minRecoilFrom: (e) => minRecoil(atLeast(e), (m) => m.minRecoilFrom(e)),
    extremeErgo() {
      const run = (m) => m.extremeErgo();
      if (maxR === Infinity) {
        // Without a recoil ceiling, the highest ergo comes straight from ergo and price.
        const top = market.engine('recoil', Infinity).search((q) => (q.r > money ? [IMPOSSIBLE + q.r - money, 0] : [-useful(q.e), 0]));
        if (!top) return null;
        const best = minRecoil(atLeast(useful(top.e)), run);
        if (best) return best; // null: that ergo counted extra copies of parts that come with the weapon
      }
      if (cap < Infinity) { const full = minRecoil(Math.max(minE, cap), run); if (full) return full; }
      const b = market.bound('ergo', -maxR, money);
      return b && inside(atLeast(useful(b.found.e)), maxR, run);
    },
    balanced(E, R, weight) {
      const dE = E.e - R.e, dR = E.r - R.r;
      if (dE <= 0 || dR <= 0) return E;
      const loss = (p) => Math.max((weight * (E.e - useful(p.e))) / dE, ((1 - weight) * (p.r - R.r)) / dR);
      const window = (t) => [atLeast(Math.floor(E.e - (t * dE) / weight - 1e-6)), Math.min(maxR, Math.ceil(R.r + (t * dR) / (1 - weight) + 1e-6))];
      // The loss shrinks while builds that improve it keep appearing; the last one found sets the limit.
      let low = 0, high = Math.min(loss(E), loss(R));
      for (let i = 0; i < 9 && high - low > 0.004; i++) {
        const t = (low + high) / 2, [e, r] = window(t);
        const b = market.bound('recoil', e, money, (least, found) => least > r || found.r <= r);
        if (b && b.found.r <= maxR && b.found.e >= minE) high = Math.min(high, loss(b.found));
        if (!b || b.found.r > r) low = t;
      }
      return inside(...window(high), (m) => m.balanced(E, R, weight));
    },
  };
}

const fitsPareto = (problem) => problem.requirements.length + problem.pinned.length <= MAX_FLAGS;

async function withStats(problem, fn, engine = 'auto') {
  if (engine === 'milp' || !fitsPareto(problem)) return withMilp(problem, fn);
  if (problem.opt.budget != null) return fn(budgetOps(problem, await milp()));
  try { return fn(paretoOps(problem)); } catch (e) { if (!(e instanceof Overuse)) throw e; return withMilp(problem, fn); }
}

function solveStats(ops, problem, known) {
  const { mode, weight } = problem.opt;
  if (mode !== 'recoil') known.E ??= ops.extremeErgo();
  if (mode !== 'ergo' && known.E !== null) known.R ??= ops.extremeRecoil();
  if (known.E === null || known.R === null) throw infeasible(problem);
  if (mode === 'ergo') return known.E;
  if (mode === 'recoil') return known.R;
  return weight >= 1 ? known.E : weight <= 0 ? known.R : ops.balanced(known.E, known.R, weight);
}

/**
 * What is given up about the sights when no build comes out, in order. With only one: letting it go in front. With a
 * second sight: letting that one go straight in front, then doing without it, and only at the end letting the main one go in front.
 */
const FRONT_OK = { opticOnTop: false }, ALONE = { secondSight: false };
const concessions = (data, opt, drop) => (!wantsSecond(data, opt) ? [{}, ...(opt.opticOnTop ? [FRONT_OK] : [])]
  : [{}, ...(opt.opticOnTop ? [{ opticOnTop: 'first' }] : []), ...(drop ? [ALONE] : []), ...(opt.opticOnTop ? [FRONT_OK, ...(drop ? [{ ...FRONT_OK, ...ALONE }] : [])] : [])]);
/** Solves with `fn(options)` giving up as little as possible. */
async function conceding(data, options, fn, drop = true) {
  const opt = { ...DEFAULTS, ...options };
  let error;
  for (const less of concessions(data, opt, drop)) {
    try { return await fn({ ...opt, ...less }); } catch (e) { if (e.code !== 'infeasible') throw e; error = e; }
  }
  throw error;
}

/** Only the stats stage: the optimal point (useful ergo, recoil), without assembling the build. */
export const solvePoint = (data, weaponId, options = {}) => conceding(data, options, (opt) => pointOf(data, weaponId, opt));
async function pointOf(data, weaponId, options) {
  const opt = { ...DEFAULTS, ...options };
  // Without a budget the price has no influence and the problem is smaller. With one, what only breaks ties does not matter either.
  const problem = buildProblem(data, weaponId, { ...opt, ignorePrice: opt.budget == null, onlyStats: opt.budget != null });
  const known = cachedExtremes(data, weaponId, opt);
  const point = await withStats(problem, (ops) => solveStats(ops, problem, known), opt.engine);
  return { point, known, stats: pointStats(problem, point) };
}

/** The lowest MOA the weapon reaches with those filters (two decimals, as shown), or null if there is no build. */
export async function bestMoa(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options, ...FRONT_OK, ...ALONE }; // what the weapon can do: the sight in front is the last option, but it is an option
  const weapon = data.weapons.find((w) => w.id === weaponId);
  // It looks for the one that clears a cap by the widest margin, and that result becomes the next cap.
  for (let best = null, maxMoa = 1000; ; maxMoa = Number((best - 0.01).toFixed(2))) {
    if (best !== null && maxMoa < 0) return best;
    let items = null;
    try {
      const problem = buildProblem(data, weaponId, { ...opt, maxMoa, ignorePrice: opt.budget == null });
      if (opt.budget == null && fitsPareto(problem)) {
        const p = new ParetoEngine(problem).search((q) => [-q.a, 0]);
        items = p && [...ParetoEngine.usage(p).items].filter(([id]) => id !== weaponId);
      }
      if (items ? overuses(problem, items) : opt.budget != null || !fitsPareto(problem)) items = (await withMilp(problem, (m) => m.minimize(m.aim.map(([v, a]) => [v, -a]))))?.chosen.map((c) => [c.item, c.count]);
    } catch (e) { if (e.code !== 'infeasible') throw e; }
    if (!items) return best;
    const sum = (key) => items.reduce((s, [id, k]) => s + k * (data.mods[id][key] ?? 0), 0);
    best = Number(((sum('coi') || (weapon.coi ?? 0)) * (1 - sum('accuracy')) * moaScale(weapon)).toFixed(2));
  }
}

/** Is there at least one build that meets everything? */
export async function possible(data, weaponId, options = {}) {
  try {
    return await conceding(data, options, async (opt) => {
      const problem = buildProblem(data, weaponId, { ...opt, ignorePrice: opt.budget == null });
      if (!await withStats(problem, (ops) => ops.extremeErgo())) throw infeasible(problem);
      return true;
    }, false);
  } catch (e) { if (e.code !== 'infeasible') throw e; return false; }
}

/** Of all the builds with those stats or better, the one that wins the tie-breaks (see `tieBreak`). */
async function finalBuild(problem, point) {
  if (fitsPareto(problem)) {
    const e = point.e > 0 ? point.e : -Infinity;
    problem.restrict(problem.opt.budget != null ? Market.of(problem).within(e, point.r, moneyFor(problem)) : new ParetoEngine(problem).usable(e, point.r));
  }
  return withMilp(problem, (m) => m.tieBreak(point).build);
}

/**
 * The problem reduced to what can take part in the smallest change. A change that costs L
 * (2 per lost part, 1 per extra place) brings at most V + L new parts, with V the ones that
 * can no longer be used. So everything that needs more than that to reach the weapon is left out.
 */
async function nearby(data, weaponId, opt) {
  // First it tries with few; if the smallest change does not fit in that, it is widened.
  for (let most = null; ;) {
    const problem = buildProblem(data, weaponId, opt);
    const inPlay = opt.keep.filter((p) => problem.inPlay.has(p.id)), gone = opt.keep.length - inPlay.length;
    const owned = new Set(inPlay.map((p) => p.id));
    /** Leaves only what can be reached by adding up to `limit` parts; tells whether it reaches the pinned ones. */
    const narrow = (limit) => {
      const fresh = new Map([[weaponId, 0]]);
      const steps = (s, id) => (fresh.get(s.owner) ?? Infinity) + (owned.has(id) ? 0 : 1);
      for (const owner of problem.order) for (const s of problem.ownSlots(owner)) for (const id of s.allowed) fresh.set(id, Math.min(fresh.get(id) ?? Infinity, steps(s, id)));
      if (!problem.pinned.every((id) => fresh.get(id) <= limit)) return false;
      // From the leaves to the weapon: with nothing for a required place, the part that has it is useless too.
      const close = new Map(), unusable = new Set();
      for (const owner of [...problem.order].reverse()) for (const s of problem.ownSlots(owner)) {
        close.set(s, new Set(s.allowed.filter((id) => steps(s, id) <= limit && !unusable.has(id))));
        if (s.required && !close.get(s).size) unusable.add(owner);
      }
      if ([weaponId, ...problem.pinned].some((id) => unusable.has(id))) return false;
      problem.restrict(close);
      return true;
    };
    const limit = most ?? gone + 2;
    if (limit < Infinity && !narrow(limit)) { most = Infinity; continue; }
    const least = await withMilp(problem, (m) => m.changeLeast());
    if (!least && limit === Infinity) throw infeasible(problem);
    const needed = least ? gone + 2 * (inPlay.length - least.kept) + least.extra : Infinity;
    if (needed > limit) { most = needed; continue; }
    if (needed < limit) narrow(needed);
    return problem;
  }
}

/** For an already assembled weapon: the smallest change that meets the filters and, among those, the best. */
async function leastChange(data, weaponId, opt) {
  const { mode, weight } = opt;
  const goal = mode !== 'balanced' ? mode : weight >= 1 ? 'ergo' : weight <= 0 ? 'recoil' : mode;
  // In balanced mode what is given up is weighed against everything the weapon can do, as always.
  const known = goal === 'balanced' ? await solvePoint(data, weaponId, { ...opt, keep: null, budget: null }).then((s) => s.known, (e) => { if (e.code !== 'infeasible') throw e; return null; }) : null;
  const problem = await nearby(data, weaponId, opt);
  const build = await withMilp(problem, (m) => {
    m.changeLeast();
    const E = goal === 'recoil' ? null : m.extremeErgo();
    if (goal === 'ergo') return m.tieBreak(E).build;
    const R = m.extremeRecoil();
    if (goal === 'recoil') return m.tieBreak(R).build;
    if (E.e <= R.e || E.r <= R.r) return m.tieBreak(E).build;
    const [top, low] = known && known.E.e > known.R.e && known.E.r > known.R.r ? [known.E, known.R] : [E, R];
    return m.tieBreak(m.balanced(top, low, weight)).build;
  });
  return { problem, result: describe(problem, build), extremes: null };
}

/** If a limit is out of reach, it says how far the weapon goes with those filters. */
async function explainLimits(data, weaponId, opt, error) {
  if (error.code !== 'infeasible' || (opt.minErgo == null && opt.maxRecoil == null && opt.maxMoa == null)) return error;
  const free = { ...opt, minErgo: null, maxRecoil: null, ergoCap: false, keep: null, ...FRONT_OK, ...ALONE };
  const best = async (mode) => (await solvePoint(data, weaponId, { ...free, mode })).stats;
  try {
    if (opt.maxMoa != null) {
      const moa = await bestMoa(data, weaponId, free);
      if (moa > opt.maxMoa) return new BuildError('infeasible', say('moaLimit', moa));
    }
    if (opt.minErgo != null) {
      const { ergo } = await best('ergo');
      if (ergo < opt.minErgo) return new BuildError('infeasible', say('ergoLimit', ergo));
    }
    if (opt.maxRecoil != null) {
      const recoil = Math.round((await best('recoil')).recoilV);
      if (recoil > opt.maxRecoil) return new BuildError('infeasible', say('recoilLimit', recoil));
    }
  } catch (e) { return e; } // there is no build even without limits: that reason stands
  return error;
}

export async function optimize(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  // If your weapon already has the sight in front, moving it is not changing as little as possible.
  if (opt.keep && opt.opticOnTop && keepsFrontOptic(data, weaponId, opt)) opt.opticOnTop = false;
  try { return noteSight(data, await conceding(data, opt, (o) => optimizeWithin(data, weaponId, o)), opt); } catch (e) { throw await explainLimits(data, weaponId, opt, e); }
}

/** If something requested about the sights had to be given up, it says so. */
export function noteSight(data, result, options) {
  const opt = { ...DEFAULTS, ...options }, second = wantsSecond(data, opt), notes = [];
  const without = second && !result.parts.some((p) => isRedDot(data.mods[p.id]));
  if (without) notes.push(say('noRedDot'));
  if (opt.opticOnTop && hasFrontOptic(data, result.build, second && !without)) notes.push(frontReason(data, data.weapons.find((w) => w.id === result.weapon.id), result.build, second && !without));
  return notes.length ? { ...result, warnings: [...result.warnings, ...notes] } : result;
}

function keepsFrontOptic(data, weaponId, opt) {
  const { keep } = opt, make = (id, seen) => ({ item: id, slots: seen.has(id) ? {} : Object.fromEntries(keep.filter((p) => p.parent === id && data.mods[p.id]).map((p, i) => [i, make(p.id, new Set([...seen, id]))])) });
  return hasFrontOptic(data, make(weaponId, new Set()), wantsSecond(data, opt));
}

async function optimizeWithin(data, weaponId, options) {
  const started = performance.now();
  const opt = { ...DEFAULTS, ...options };
  const solve = async (o) => {
    const { point, known } = await pointOf(data, weaponId, o);
    const problem = buildProblem(data, weaponId, o);
    const result = describe(problem, await finalBuild(problem, point));
    const extremes = o.mode === 'balanced' ? { ergo: pointStats(problem, known.E), recoil: pointStats(problem, known.R) } : null;
    return { problem, result, extremes };
  };

  let out;
  if (opt.keep) out = await leastChange(data, weaponId, opt);
  else if (opt.budget != null && opt.mode !== 'balanced') {
    // If the best build without a limit already fits the budget, it is the answer. It only competes with priced
    // parts, like the problem with a budget. (In balanced mode the extremes change with it.)
    const free = await solve({ ...opt, budget: null, pricedOnly: true });
    out = free.result.price.total <= opt.budget ? free : await solve(opt);
  } else out = await solve(opt);

  const { problem, result, extremes } = out;
  return {
    ...result, extremes,
    meta: { ms: Math.round(performance.now() - started), candidates: problem.candidates },
  };
}

/** Trade-off curve: the lowest possible recoil for each level of ergonomics. */
export const frontier = (data, weaponId, options = {}, steps = 16) => conceding(data, options, (opt) => curve(data, weaponId, opt, steps));

async function curve(data, weaponId, options, steps) {
  const started = performance.now();
  const opt = { ...DEFAULTS, ...options };
  const problem = buildProblem(data, weaponId, { ...opt, ignorePrice: opt.budget == null });
  const known = cachedExtremes(data, weaponId, opt);
  return withStats(problem, (ops) => {
    known.E ??= ops.extremeErgo();
    if (!known.E) throw infeasible(problem);
    known.R ??= ops.extremeRecoil();
    const { E, R } = known;
    const points = [E, R];
    for (let i = 1; i < steps; i++) points.push(ops.minRecoilFrom(Math.ceil(R.e + ((E.e - R.e) * i) / steps)));
    const clean = points.filter((p) => !points.some((q) => q.e >= p.e && q.r <= p.r && (q.e > p.e || q.r < p.r)));
    const unique = [...new Map(clean.map((p) => [`${p.e}|${p.r}`, p])).values()].sort((a, b) => a.e - b.e);
    return { points: unique.map((p) => pointStats(problem, p)), meta: { ms: Math.round(performance.now() - started) } };
  });
}
