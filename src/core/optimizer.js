// Punto de entrada del optimizador: elige motor, encadena etapas y arma la respuesta.
import { buildProblem, BuildError, DEFAULTS, ERGO_CAP, usefulErgo, gunPrice, wantsSecond } from './problem.js';
import { ParetoEngine, MAX_FLAGS, IMPOSSIBLE, E_UNIT, R_UNIT, eu, limitsOf, ru } from './pareto.js';
import { withMilp, milp } from './milp.js';
import { flatten, statsOf, MOA, moaScale } from './evaluate.js';
import { hasFrontOptic, frontReason, isRedDot } from './sight.js';

export function describe(problem, build) {
  const { data, weapon: w, weapon, opt, gun, warnings } = problem;
  // Lo que ya viene con el arma no se paga, hasta la cantidad que trae.
  const spare = [...problem.included ?? []];
  const offer = (id) => { const i = spare.indexOf(id); if (i < 0) return problem.offer(id); spare.splice(i, 1); return { source: 'included', price: 0 }; };
  const slotName = (owner, sid) => (owner === weapon.id ? weapon : data.mods[owner]).slots.find((s) => s.id === sid).name;
  /** Qué categorías de pieza entran en cada lugar: la app lo muestra con iconos. */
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

// Los extremos (máx. ergo y mín. recoil) no dependen del modo ni del peso: se
// guardan para que mover el control de equilibrio no los recalcule.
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
  if (problem.opt.budget != null) return new BuildError('infeasible', 'No hay ninguna build que cumpla todo eso con ese presupuesto.');
  const asked = [...problem.requirements.map((r) => r.label), ...problem.pinned.map((id) => problem.data.mods[id].name)];
  return new BuildError('infeasible', asked.length > 1 ? `Esto no entra todo junto en el arma: ${asked.join('; ')}. Probá sacando alguna de esas cosas.` : 'No hay ninguna build que cumpla todas esas exigencias a la vez.');
};

const pointStats = (problem, p) => {
  const mod = p.r * R_UNIT;
  return { ergo: Number((p.e * E_UNIT).toFixed(2)), recoilV: Number((problem.weapon.recoilV * (1 + mod)).toFixed(2)), recoilH: Number((problem.weapon.recoilH * (1 + mod)).toFixed(2)) };
};

/** ¿Usa más copias de las que trae el arma, de una pieza que no se consigue suelta? El motor de Pareto no las cuenta. */
const overuses = (problem, items) => problem.limited.size > 0 && [...items].some(([id, count]) => problem.limited.has(id) && count > problem.included.filter((x) => x === id).length);
class Overuse extends Error {}

/** Mismas operaciones que MilpEngine, sobre el motor de Pareto. */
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
    if (p && overuses(problem, ParetoEngine.usage(p).items)) throw new Overuse(); // lo resuelve el otro motor, que sí las cuenta
    return p && { e: useful(p), r: p.r };
  };
  return {
    extremeErgo: () => run((p) => [-useful(p), p.r]),
    extremeRecoil: () => run((p) => [p.r, -useful(p)]),
    minRecoilFrom: (e) => run((p) => (useful(p) >= e ? [p.r, -useful(p)] : [IMPOSSIBLE + e - useful(p), 0])),
    balanced(E, R, weight) {
      const dE = E.e - R.e, dR = E.r - R.r;
      if (dE <= 0 || dR <= 0) return E; // no hay nada que resignar
      return run((p) => {
        const a = (weight * (E.e - useful(p))) / dE, b = ((1 - weight) * (p.r - R.r)) / dR;
        return [Math.max(a, b), a + b];
      });
    },
  };
}

const marketCache = new WeakMap();
/**
 * Ergo, recoil y precio a la vez es trabajo para el solver, y con todas las piezas tarda muchísimo. Acá se
 * busca qué piezas pueden estar en la build ganadora, para darle sólo ésas. La clave es ponerle un valor a cada
 * rublo: con `rate` fijo, "recoil + rate × precio" es un solo número por pieza y el motor de Pareto lo resuelve
 * enseguida. Ajustando `rate` hasta que la build entre justo, eso da una cota muy cercana al óptimo.
 */
class Market {
  constructor(problem) {
    const { data: { mods }, weapon, offer } = problem;
    this.p = problem;
    this.ergo = (id) => eu((id === weapon.id ? weapon : mods[id]).ergo);
    this.recoil = (id) => (id === weapon.id ? 0 : ru(mods[id].recoil));
    // Lo que viene con el arma va a 0 en todas sus copias, aunque traiga una sola: es una cota, y sirve igual para
    // descartar. Lo que se paga de verdad lo dice `paid`.
    this.own = new Map(Object.entries(Object.groupBy(problem.included, (id) => id)).map(([id, list]) => [id, list.length]));
    this.price = (id) => (id === weapon.id || this.own.has(id) ? 0 : offer(id)?.price ?? 0);
    this.paid = (id, count) => (id === weapon.id ? 0 : (count <= (this.own.get(id) ?? 0) ? 0 : problem.limited.has(id) ? Infinity : (count - (this.own.get(id) ?? 0)) * (offer(id)?.price ?? 0)));
    this.engines = new Map();
  }

  static of(problem) { // lo preparado es el mismo aunque cambie el monto
    if (!marketCache.has(problem.byId)) marketCache.set(problem.byId, new Market(buildProblem(problem.data, problem.weapon.id, problem.opt))); // uno propio: `restrict` modifica el que recibe
    return marketCache.get(problem.byId);
  }

  /** goal 'recoil': costo = recoil, con piso de ergo. goal 'ergo': costo = −ergo, con techo de recoil. rate Infinity: sólo el precio. */
  engine(goal, rate) {
    const key = `${goal}|${rate}`;
    if (!this.engines.has(key)) {
      if (this.engines.size >= 60) this.engines.delete(this.engines.keys().next().value);
      const cost = goal === 'recoil' ? this.recoil : (id) => -this.ergo(id), axis = goal === 'recoil' ? this.ergo : (id) => -this.recoil(id);
      this.engines.set(key, new ParetoEngine(this.p, (id) => ({ e: axis(id), r: rate === Infinity ? this.price(id) : cost(id) + rate * this.price(id) })));
    }
    return this.engines.get(key);
  }

  /** La build de menor costo con ese `rate`, entre las que llegan a `floor`. */
  best(goal, rate, floor) {
    const point = this.engine(goal, rate).search((q) => (q.e < floor ? [IMPOSSIBLE + floor - q.e, 0] : [q.r, 0]));
    if (!point) return null;
    const out = { e: 0, r: 0, price: 0, paid: 0 };
    for (const [id, count] of ParetoEngine.usage(point).items) { out.e += count * this.ergo(id); out.r += count * this.recoil(id); out.price += count * this.price(id); out.paid += this.paid(id, count); }
    out.cost = goal === 'recoil' ? out.r : -out.e;
    return out;
  }

  /**
   * Cota del menor costo gastando hasta `money`: { rate, low, found }. Ninguna build baja de `low`, y `found`
   * es la mejor que se encontró (de recoil infinito si ninguna entró de verdad). null: no hay ninguna. `enough(low, found)` permite cortar antes.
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
      if (at.cost + rate * at.price >= under.cost + rate * under.price - 1e-6) break; // no hay nada entre las dos
      if (at.price > money) over = at; else under = at;
    }
    return out;
  }

  /** Qué piezas, y en qué slot, puede tener una build con ergo ≥ e, recoil ≤ r y precio ≤ money. */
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

/** Las mismas operaciones que `paretoOps`, con presupuesto: se acota con `Market` y termina el solver. */
function budgetOps(problem, solve) {
  const { data, weapon, opt } = problem, { minE, maxR } = limitsOf(problem), money = moneyFor(problem), market = Market.of(problem);
  const cap = opt.ergoCap ? eu(ERGO_CAP) : Infinity, useful = (e) => Math.max(0, Math.min(e, cap));
  const atLeast = (e) => Math.max(minE, e > 0 ? e : -Infinity);
  /** Resuelve entre las builds con ergo ≥ e y recoil ≤ r. */
  const inside = (e, r, run) => {
    const keep = market.within(e, r, money);
    if (!keep) return null;
    const p = buildProblem(data, weapon.id, opt);
    p.restrict(keep);
    if (p.stuck || !p.requirements.every((q) => q.items.length) || !p.pinned.every((id) => p.inPlay.has(id))) return null;
    // La ventana sale de una cota: si adentro no había ninguna de verdad, el solver puede traer una de afuera.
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
        // Sin techo de recoil, la mayor ergo sale directo de ergo y precio.
        const top = market.engine('recoil', Infinity).search((q) => (q.r > money ? [IMPOSSIBLE + q.r - money, 0] : [-useful(q.e), 0]));
        if (!top) return null;
        const best = minRecoil(atLeast(useful(top.e)), run);
        if (best) return best; // null: esa ergo contaba de más piezas que vienen con el arma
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
      // Se achica la pérdida mientras aparezcan builds que la mejoren; la última encontrada pone el límite.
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
 * Lo que se resigna sobre las miras cuando no sale ninguna build, en orden. Con una sola: que vaya adelante. Con
 * segunda mira: que ésa vaya derecha adelante, después no llevarla, y sólo al final que la principal vaya adelante.
 */
const FRONT_OK = { opticOnTop: false }, ALONE = { secondSight: false };
const concessions = (data, opt, drop) => (!wantsSecond(data, opt) ? [{}, ...(opt.opticOnTop ? [FRONT_OK] : [])]
  : [{}, ...(opt.opticOnTop ? [{ opticOnTop: 'first' }] : []), ...(drop ? [ALONE] : []), ...(opt.opticOnTop ? [FRONT_OK, ...(drop ? [{ ...FRONT_OK, ...ALONE }] : [])] : [])]);
/** Resuelve con `fn(opciones)` resignando lo menos posible. */
async function conceding(data, options, fn, drop = true) {
  const opt = { ...DEFAULTS, ...options };
  let error;
  for (const less of concessions(data, opt, drop)) {
    try { return await fn({ ...opt, ...less }); } catch (e) { if (e.code !== 'infeasible') throw e; error = e; }
  }
  throw error;
}

/** Sólo la etapa de stats: el punto óptimo (ergo útil, recoil), sin armar la build. */
export const solvePoint = (data, weaponId, options = {}) => conceding(data, options, (opt) => pointOf(data, weaponId, opt));
async function pointOf(data, weaponId, options) {
  const opt = { ...DEFAULTS, ...options };
  // Sin presupuesto el precio no influye y el problema es más chico. Con él, tampoco importa lo que sólo desempata.
  const problem = buildProblem(data, weaponId, { ...opt, ignorePrice: opt.budget == null, onlyStats: opt.budget != null });
  const known = cachedExtremes(data, weaponId, opt);
  const point = await withStats(problem, (ops) => solveStats(ops, problem, known), opt.engine);
  return { point, known, stats: pointStats(problem, point) };
}

/** El menor MOA que alcanza el arma con esos filtros (dos decimales, como se muestra), o null si no hay build. */
export async function bestMoa(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options, ...FRONT_OK, ...ALONE }; // lo que da el arma: la mira adelante es la última opción, pero es una opción
  const weapon = data.weapons.find((w) => w.id === weaponId);
  // Se busca la que más sobrada cumple un techo, y ese resultado pasa a ser el techo siguiente.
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

/** ¿Hay al menos una build que cumpla todo? */
export async function possible(data, weaponId, options = {}) {
  try {
    return await conceding(data, options, async (opt) => {
      const problem = buildProblem(data, weaponId, { ...opt, ignorePrice: opt.budget == null });
      if (!await withStats(problem, (ops) => ops.extremeErgo())) throw infeasible(problem);
      return true;
    }, false);
  } catch (e) { if (e.code !== 'infeasible') throw e; return false; }
}

/** De todas las builds con esas stats o mejores, la que gana los desempates (ver `tieBreak`). */
async function finalBuild(problem, point) {
  if (fitsPareto(problem)) {
    const e = point.e > 0 ? point.e : -Infinity;
    problem.restrict(problem.opt.budget != null ? Market.of(problem).within(e, point.r, moneyFor(problem)) : new ParetoEngine(problem).usable(e, point.r));
  }
  return withMilp(problem, (m) => m.tieBreak(point).build);
}

/**
 * El problema reducido a lo que puede entrar en el cambio más chico. Un cambio que cuesta L
 * (2 por pieza perdida, 1 por lugar extra) lleva a lo sumo V + L piezas nuevas, con V las que
 * ya no se pueden usar. Entonces sobra todo lo que necesite más que eso para llegar al arma.
 */
async function nearby(data, weaponId, opt) {
  // Primero se prueba con pocas; si el cambio más chico no entra en eso, se amplía.
  for (let most = null; ;) {
    const problem = buildProblem(data, weaponId, opt);
    const inPlay = opt.keep.filter((p) => problem.inPlay.has(p.id)), gone = opt.keep.length - inPlay.length;
    const owned = new Set(inPlay.map((p) => p.id));
    /** Deja sólo lo que se alcanza agregando hasta `limit` piezas; dice si alcanza a las fijadas. */
    const narrow = (limit) => {
      const fresh = new Map([[weaponId, 0]]);
      const steps = (s, id) => (fresh.get(s.owner) ?? Infinity) + (owned.has(id) ? 0 : 1);
      for (const owner of problem.order) for (const s of problem.ownSlots(owner)) for (const id of s.allowed) fresh.set(id, Math.min(fresh.get(id) ?? Infinity, steps(s, id)));
      if (!problem.pinned.every((id) => fresh.get(id) <= limit)) return false;
      // De las hojas al arma: sin nada para un lugar obligatorio, la pieza que lo tiene tampoco sirve.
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

/** Para un arma ya armada: el cambio más chico que cumple los filtros y, entre esos, el mejor. */
async function leastChange(data, weaponId, opt) {
  const { mode, weight } = opt;
  const goal = mode !== 'balanced' ? mode : weight >= 1 ? 'ergo' : weight <= 0 ? 'recoil' : mode;
  // En equilibrado se pesa lo resignado contra todo lo que da el arma, igual que siempre.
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

/** Si un límite es inalcanzable, dice hasta dónde llega el arma con esos filtros. */
async function explainLimits(data, weaponId, opt, error) {
  if (error.code !== 'infeasible' || (opt.minErgo == null && opt.maxRecoil == null && opt.maxMoa == null)) return error;
  const free = { ...opt, minErgo: null, maxRecoil: null, ergoCap: false, keep: null, ...FRONT_OK, ...ALONE };
  const best = async (mode) => (await solvePoint(data, weaponId, { ...free, mode })).stats;
  const es = (n, digits = 1) => n.toLocaleString('es-AR', { maximumFractionDigits: digits });
  try {
    if (opt.maxMoa != null) {
      const moa = await bestMoa(data, weaponId, free);
      if (moa > opt.maxMoa) return new BuildError('infeasible', `Con estos filtros, lo más preciso que llega esta arma es ${es(moa, 2)} MOA. Subí el límite o aflojá algún filtro.`);
    }
    if (opt.minErgo != null) {
      const { ergo } = await best('ergo');
      if (ergo < opt.minErgo) return new BuildError('infeasible', `Con estos filtros, esta arma llega como máximo a ${es(ergo)} de ergo. Bajá el mínimo o aflojá algún filtro.`);
    }
    if (opt.maxRecoil != null) {
      const recoil = Math.round((await best('recoil')).recoilV);
      if (recoil > opt.maxRecoil) return new BuildError('infeasible', `Con estos filtros, lo más bajo que llega esta arma es ${es(recoil)} de recoil vertical. Subí el límite o aflojá algún filtro.`);
    }
  } catch (e) { return e; } // ni siquiera sin límites hay build: vale ese motivo
  return error;
}

export async function optimize(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  // Si tu arma ya lleva la mira adelante, moverla no es cambiar lo menos posible.
  if (opt.keep && opt.opticOnTop && keepsFrontOptic(data, weaponId, opt)) opt.opticOnTop = false;
  try { return noteSight(data, await conceding(data, opt, (o) => optimizeWithin(data, weaponId, o)), opt); } catch (e) { throw await explainLimits(data, weaponId, opt, e); }
}

/** Si hubo que resignar algo de lo pedido sobre las miras, lo dice. */
export function noteSight(data, result, options) {
  const opt = { ...DEFAULTS, ...options }, second = wantsSecond(data, opt), notes = [];
  const without = second && !result.parts.some((p) => isRedDot(data.mods[p.id]));
  if (without) notes.push('Con lo que pediste no hay lugar para el punto rojo junto a la mira con aumento, así que la build va sin él.');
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
    // Si la mejor build sin límite ya entra en el presupuesto, es la respuesta. Sólo compite con piezas
    // con precio, igual que el problema con presupuesto. (En equilibrado los extremos cambian con él.)
    const free = await solve({ ...opt, budget: null, pricedOnly: true });
    out = free.result.price.total <= opt.budget ? free : await solve(opt);
  } else out = await solve(opt);

  const { problem, result, extremes } = out;
  return {
    ...result, extremes,
    meta: { ms: Math.round(performance.now() - started), candidates: problem.candidates },
  };
}

/** Curva de compromiso: el menor recoil posible para cada nivel de ergonomía. */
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
