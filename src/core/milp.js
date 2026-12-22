// Motor de programación lineal entera (HiGHS en WebAssembly). Resuelve lo que el
// motor de Pareto no cubre: desempates, presupuesto y muchas piezas fijadas.
// En los tests además audita al motor de Pareto, porque es un algoritmo distinto.
//
//   x[s,j]  cuántas copias de la pieza j van en el slot s
//   n[j]    copias instaladas de j (el arma tiene n = 1)
import loadHighs from 'highs';
import { BuildError, ERGO_CAP, kindOf, gunPrice } from './problem.js';
import { eu, ru, limitsOf } from './pareto.js';
import { moaScale } from './evaluate.js';

const NO_PRICE = 1000; // miles de RUB
const SLOW = 150; // ms: a partir de acá se deja de preprocesar

let runtime;
const highs = () => (runtime ??= loadHighs());

/** Con el solver ya cargado: `solve(problem, fn)` corre `fn` sobre ese problema. */
export async function milp() {
  const lib = await highs();
  return (problem, fn) => {
    const engine = new MilpEngine(lib, problem);
    try { return fn(engine); } finally { engine.dispose(); }
  };
}
export const withMilp = async (problem, fn) => (await milp())(problem, fn);

export class MilpEngine {
  constructor(lib, problem) {
    this.p = problem;
    const { data, weapon, items, slots, maxCount, cliques, slotBlocks, requirements, pinned, offer, opt } = problem;
    const inf = lib.infinity;
    const cols = { lower: [], upper: [], int: [] };
    const rows = [];
    const col = (lower, upper, integer) => { cols.lower.push(lower); cols.upper.push(upper); cols.int.push(integer ? 1 : 0); return cols.lower.length - 1; };
    const row = (lower, upper, terms) => rows.push({ lower, upper, terms });

    const n = new Map([[weapon.id, col(1, 1, false)]]);
    // Copias que no hay que pagar de cada pieza en juego: las del arma ya armada o las que trae la que se compra.
    const own = this.own = new Map();
    for (const id of opt.keep ? opt.keep.map((p) => p.id) : problem.included) if (maxCount.has(id)) own.set(id, (own.get(id) ?? 0) + 1);
    const most = (id) => Math.min(data.mods[id].conflicts.includes(id) ? 1 : maxCount.get(id), problem.obtainable(id) ? Infinity : own.get(id));
    for (const id of items) n.set(id, col(pinned.includes(id) ? 1 : 0, most(id), false));
    this.x = [];
    const incoming = new Map(items.map((id) => [id, []]));
    const slotVars = new Map();
    for (const s of slots) {
      const vars = s.allowed.map((id) => {
        const v = col(0, maxCount.get(s.owner), true);
        this.x.push({ slot: s, item: id, v });
        incoming.get(id).push(v);
        return v;
      });
      slotVars.set(s, vars);
      row(s.required ? 0 : -inf, 0, [...vars.map((v) => [v, 1]), [n.get(s.owner), -1]]);
    }
    for (const id of items) row(0, 0, [...incoming.get(id).map((v) => [v, 1]), [n.get(id), -1]]);

    // Se paga sólo lo nuevo: las copias puestas menos las que ya estaban.
    const kept = new Map([...own].map(([id, count]) => [id, col(0, count, false)]));
    for (const [id, v] of kept) row(-inf, 0, [[v, 1], [n.get(id), -1]]);
    const bought = (id, c) => (kept.has(id) ? [[n.get(id), c], [kept.get(id), -c]] : [[n.get(id), c]]);
    if (opt.keep) {
      // Perder una pieza que servía cuesta 2; ocupar un lugar que estaba libre, 1.
      this.kinds = Map.groupBy(opt.keep, (p) => kindOf(p.slot));
      this.change = [...kept.values()].map((v) => [v, -2]);
      for (const [kind, group] of Map.groupBy(slots, (s) => kindOf(s.name))) {
        const extra = col(0, inf, false);
        row(-inf, this.kinds.get(kind)?.length ?? 0, [...group.flatMap((s) => slotVars.get(s).map((v) => [v, 1])), [extra, -1]]);
        this.change.push([extra, 1]);
      }
      // Piezas que quedan exactamente donde estaban.
      this.still = [];
      for (const same of Map.groupBy(opt.keep, (p) => `${p.parent}|${p.slot}|${p.id}`).values()) {
        const x = this.x.find((c) => c.item === same[0].id && c.slot.owner === same[0].parent && c.slot.name === same[0].slot);
        if (!x) continue;
        const v = col(0, same.length, false);
        row(-inf, 0, [[v, 1], [x.v, -1]]);
        this.still.push([v, -1]);
      }
    }

    // Presencia binaria de las piezas con conflictos.
    const present = new Map();
    const y = (id) => {
      if (present.has(id)) return present.get(id);
      const ub = maxCount.get(id);
      const v = ub <= 1 ? n.get(id) : col(0, 1, true);
      if (ub > 1) row(-inf, 0, [[n.get(id), 1], [v, -ub]]);
      present.set(id, v);
      return v;
    };
    for (const c of cliques) row(-inf, 1, c.map((id) => [y(id), 1]));
    for (const { item, slot } of slotBlocks) {
      const ub = maxCount.get(slot.owner);
      row(-inf, ub, [...slotVars.get(slot).map((v) => [v, 1]), [y(item), ub]]);
    }
    for (const r of requirements) row(1, r.once ? 1 : inf, r.items.map((id) => [n.get(id), 1]));

    this.ergo = items.map((id) => [n.get(id), eu(data.mods[id].ergo)]).filter((t) => t[1]);
    this.recoil = items.map((id) => [n.get(id), ru(data.mods[id].recoil)]).filter((t) => t[1]);
    this.price = (id) => (offer(id)?.price ?? NO_PRICE * 1000) / 1000 + 0.001;
    this.cost = items.flatMap((id) => bought(id, this.price(id)));
    if (!opt.ignorePrice && !opt.onlyStats) {
      this.unpriced = items.filter((id) => !offer(id)).flatMap((id) => bought(id, 1));
      this.count = n;
      // MOA = caño × (1 - correcciones), o el del arma si no lleva caño. Es un producto, así que cada
      // caso tiene su dispersión ya corregida en z, que sólo se activa si es el que está puesto.
      const fixes = items.filter((id) => data.mods[id].accuracy).map((id) => [n.get(id), data.mods[id].accuracy, maxCount.get(id)]);
      const barrels = Map.groupBy(items.filter((id) => data.mods[id].coi), (id) => data.mods[id].coi);
      const ceiling = 1 + fixes.reduce((sum, [, a, times]) => sum + Math.max(0, -a) * times, 0);
      const scale = this.moaScale = moaScale(weapon);
      this.fixedMoa = barrels.size ? 0 : weapon.coi ?? 0; // sin caños sólo varían las correcciones
      this.moa = (this.fixedMoa ? fixes : []).map(([v, a]) => [v, -weapon.coi * scale * a]);
      for (const [coi, ids] of barrels) {
        const z = col(0, inf, false), k = coi * scale;
        // Un caño también puede traer su propia corrección: va todo en un solo coeficiente.
        const terms = new Map(fixes.map(([v, a]) => [v, k * a]));
        for (const id of ids) terms.set(n.get(id), (terms.get(n.get(id)) ?? 0) - k * ceiling);
        row(k - k * ceiling, inf, [[z, 1], ...terms]);
        this.moa.push([z, 1]);
      }
      if (barrels.size && weapon.coi) {
        const z = col(0, inf, false), k = weapon.coi * scale;
        const terms = new Map(fixes.map(([v, a]) => [v, k * a]));
        for (const id of [...barrels.values()].flat()) terms.set(n.get(id), (terms.get(n.get(id)) ?? 0) + k * ceiling);
        row(k, inf, [[z, 1], ...terms]);
        this.moa.push([z, 1]);
      }
    }
    if (opt.budget != null) row(-inf, (opt.budget - gunPrice(problem)) / 1000, items.filter(offer).flatMap((id) => bought(id, offer(id).price / 1000)));

    // e = ergonomía útil (en unidades): nunca menos de 0 y con tope opcional.
    this.base = eu(weapon.ergo);
    const { lo, hi } = ergoRange(problem);
    const top = Math.max(0, opt.ergoCap ? Math.min(hi, eu(ERGO_CAP)) : hi);
    this.e = col(0, top, false);
    const real = [[this.e, 1], ...this.ergo.map(([v, c]) => [v, -c])];
    if (lo < 0) {
      // z = 1: la suma real es negativa y la útil queda en 0.
      const z = col(0, 1, true);
      row(-inf, this.base, [...real, [z, lo]]);
      row(-inf, top, [[this.e, 1], [z, top]]);
    } else row(-inf, this.base, real);
    // Límites pedidos, sobre la ergo real (sin tope) y el recoil.
    const { minE, maxR } = limitsOf(problem);
    if (minE > -Infinity) row(minE - this.base - 0.5, inf, this.ergo);
    if (maxR < Infinity) row(-inf, maxR + 0.5, this.recoil);
    this.aim = problem.aim ? items.map((id) => [n.get(id), problem.aim(id)]).filter((t) => t[1]) : [];
    if (problem.aim) row(-problem.aim(weapon.id) - 0.5, inf, this.aim);
    // t = pérdida a minimizar en el modo equilibrado.
    this.t = col(0, inf, false);

    const starts = [0], indices = [], values = [];
    for (const r of rows) { for (const [v, c] of r.terms) { indices.push(v); values.push(c); } starts.push(indices.length); }
    this.numCols = cols.lower.length;
    this.baseRows = rows.length;
    this.lib = lib;
    const { integer, continuous } = lib.constants.variableType;
    this.model = lib.createModel({
      numCols: this.numCols, numRows: rows.length, colCost: new Float64Array(this.numCols),
      colLower: Float64Array.from(cols.lower), colUpper: Float64Array.from(cols.upper),
      rowLower: Float64Array.from(rows, (r) => r.lower), rowUpper: Float64Array.from(rows, (r) => r.upper),
      matrix: { format: 'csr', numRows: rows.length, numCols: this.numCols, starts: Int32Array.from(starts), indices: Int32Array.from(indices), values: Float64Array.from(values) },
      integrality: Int32Array.from(cols.int, (i) => (i ? integer : continuous)),
    });
    this.model.options.set({ output_flag: false, mip_rel_gap: 0, mip_abs_gap: 1e-6, time_limit: 60 });
    // Con un arma ya armada el problema queda casi decidido y el preproceso tarda más de lo que ahorra (12 s contra 1).
    // Sin ella conviene en los casos fáciles y no en los difíciles: se apaga si una etapa sale lenta (ver `minimize`).
    this.presolve = !opt.keep;
    if (!this.presolve) this.model.options.set({ presolve: 'off' });
    this.extra = 0;
    this.fixed = 0; // filas que `reset` no borra
  }

  addRow(lower, upper, terms) {
    this.model.addRow(lower, upper, { indices: terms.map((t) => t[0]), values: terms.map((t) => t[1]) });
    this.extra++;
  }

  /** Borra las filas agregadas después de `keep`. */
  reset(keep = this.fixed) {
    if (this.extra > keep) {
      this.model.deleteRows({ kind: 'range', from: this.baseRows + keep, to: this.baseRows + this.extra - 1 });
      this.extra = keep;
    }
  }

  minimize(terms) {
    const cost = new Float64Array(this.numCols);
    for (const [v, c] of terms) cost[v] += c;
    this.model.changeColsCost({ kind: 'range', from: 0, to: this.numCols - 1 }, cost);
    const started = performance.now();
    this.model.run();
    if (this.presolve && this.p.opt.budget == null && performance.now() - started > SLOW) { this.presolve = false; this.model.options.set({ presolve: 'off' }); }
    const status = this.model.getModelStatus();
    const S = this.lib.constants.modelStatus;
    if (status === S.infeasible || status === S.unboundedOrInfeasible) return null;
    if (status !== S.optimal) throw new BuildError('solver', `El solver terminó sin probar el óptimo (estado ${status}).`);
    const val = this.model.getSolution().colValue;
    const chosen = this.x.filter(({ v }) => Math.round(val[v]) > 0).map((c) => ({ ...c, count: Math.round(val[c.v]) }));
    let e = this.base, r = 0;
    const cap = this.p.opt.ergoCap ? eu(ERGO_CAP) : Infinity;
    for (const { item, count } of chosen) { e += count * eu(this.p.data.mods[item].ergo); r += count * ru(this.p.data.mods[item].recoil); }
    return { chosen, e: Math.max(0, Math.min(e, cap)), r, build: toTree(this.p, chosen) };
  }

  /** Lo mismo que `minimize`, con el preproceso al revés. */
  otherWay(terms) {
    const set = (on) => this.model.options.set({ presolve: on ? 'choose' : 'off' });
    set(!this.presolve);
    try { return this.minimize(terms); } finally { set(this.presolve); }
  }

  /** Copias nuevas de cada pieza elegida: las que no estaban en el arma. */
  sumBought(best, f) {
    const count = new Map();
    for (const c of best.chosen) count.set(c.item, (count.get(c.item) ?? 0) + c.count);
    return [...count].reduce((sum, [id, k]) => sum + Math.max(0, k - (this.own.get(id) ?? 0)) * f(id), 0);
  }

  /** Deja fijo el cambio más chico posible respecto del arma ya armada. */
  changeLeast() {
    this.reset(0);
    const best = this.minimize(this.change);
    if (!best) return null;
    const total = best.chosen.reduce((sum, c) => sum + c.count, 0), filled = new Map();
    for (const { slot, count } of best.chosen) filled.set(kindOf(slot.name), (filled.get(kindOf(slot.name)) ?? 0) + count);
    const extra = [...filled].reduce((sum, [kind, k]) => sum + Math.max(0, k - (this.kinds.get(kind)?.length ?? 0)), 0);
    const kept = total - this.sumBought(best, () => 1);
    this.addRow(-this.lib.infinity, extra - 2 * kept + 0.5, this.change);
    this.fixed = this.extra;
    return { ...best, extra, kept };
  }

  atLeastErgo(units) { this.addRow(units - 0.5, this.lib.infinity, [[this.e, 1]]); }
  atMostRecoil(units) { this.addRow(-this.lib.infinity, units + 0.5, this.recoil); }
  // Con la ergo topada, `e` puede ser menor que la real; el objetivo la empuja al máximo.
  maxErgo() { return this.minimize([[this.e, -1]]); }
  minRecoil() { return this.minimize(this.recoil); }

  /**
   * Entre las builds con esas stats o mejores desempata, en orden: menos piezas que no se
   * puedan comprar, menor MOA, desgaste, calor, más enfriamiento, cargador más rápido de cargar
   * y de revisar y con menos fallas, menor peso y menor precio.
   */
  tieBreak(point) {
    this.reset();
    this.atLeastErgo(point.e);
    this.atMostRecoil(point.r);
    const { data: { mods }, items, weapon } = this.p, inf = this.lib.infinity;
    const solve = (terms) => {
      // Siempre hay solución: la del paso anterior. Si dice que no, es un error numérico y se prueba de otra forma.
      const best = this.minimize(terms) ?? this.otherWay(terms);
      if (!best) throw new BuildError('solver', 'No se pudo reconstruir la build óptima al desempatar.');
      return best;
    };
    const total = (best, f) => best.chosen.reduce((sum, { item, count }) => sum + count * f(item), 0);
    const missing = (id) => (this.p.offer(id) ? 0 : 1);
    // Los multiplicadores se comparan por logaritmo: así el producto pasa a ser una suma.
    const log = (key, sign) => (id) => sign * 1000 * Math.log(mods[id][key] ?? 1);
    const linear = (f, slack) => ({ terms: items.map((id) => [this.count.get(id), f(id)]).filter((t) => t[1]), value: (best) => total(best, f), slack });
    const steps = [
      { terms: this.moa, slack: 1e-4, value: (best) => ((total(best, (id) => mods[id].coi ?? 0) || (weapon.coi ?? 0)) * (1 - total(best, (id) => mods[id].accuracy ?? 0)) - this.fixedMoa) * this.moaScale },
      linear(log('burn', 1), 1e-3), linear(log('heat', 1), 1e-3), linear(log('cooling', -1), 1e-3),
      ...['load', 'check', 'jam', 'weight'].map((key) => linear((id) => Math.round((mods[id][key] ?? 0) * 1000), 0.5)),
    ].filter((step) => step.terms.length);
    steps.forEach(({ terms, value, slack }, i) => {
      const first = i === 0 && this.unpriced.length > 0;
      const best = solve(first ? [...terms, ...this.unpriced.map(([v, c]) => [v, c * 1e5])] : terms);
      if (first) this.addRow(-inf, this.sumBought(best, missing) + 0.5, this.unpriced);
      this.addRow(-inf, value(best) + slack, terms);
    });
    const best = solve(this.cost);
    if (!this.still?.length) return best;
    // Y si todavía empatan, que cada pieza quede donde estaba.
    this.addRow(-inf, this.sumBought(best, this.price) + 5e-4, this.cost);
    return solve(this.still);
  }

  extremeErgo() {
    this.reset();
    const a = this.maxErgo();
    if (!a) return null;
    this.atLeastErgo(a.e);
    return this.minRecoil() ?? a;
  }

  extremeRecoil() {
    this.reset();
    const a = this.minRecoil();
    if (!a) return null;
    this.atMostRecoil(a.r);
    return this.maxErgo() ?? a;
  }

  minRecoilFrom(e) {
    this.reset();
    this.atLeastErgo(e);
    return this.minRecoil();
  }

  balanced(E, R, weight) {
    const dE = E.e - R.e, dR = E.r - R.r;
    if (dE <= 0 || dR <= 0) return E; // no hay nada que resignar
    const wE = weight, wR = 1 - weight;
    this.reset();
    // t ≥ peso × fracción resignada de cada stat (escala 0..1000)
    this.addRow((1000 * wE * E.e) / dE, this.lib.infinity, [[this.t, 1], [this.e, (1000 * wE) / dE]]);
    this.addRow((-1000 * wR * R.r) / dR, this.lib.infinity, [[this.t, 1], ...this.recoil.map(([v, c]) => [v, (-1000 * wR * c) / dR])]);
    const a = this.minimize([[this.t, 1]]);
    const worst = Math.max((wE * (E.e - a.e)) / dE, (wR * (a.r - R.r)) / dR) * 1000;
    this.addRow(-this.lib.infinity, worst + 1e-4, [[this.t, 1]]);
    return this.minimize([[this.e, (-1000 * wE) / dE], ...this.recoil.map(([v, c]) => [v, (1000 * wR * c) / dR])]) ?? a;
  }

  dispose() { this.model.dispose(); }
}

/** Menor y mayor ergo que podría sumar el arma, sin mirar conflictos. */
function ergoRange({ data, weapon, order, ownSlots }) {
  const range = new Map();
  for (const id of [...order].reverse()) {
    let lo = eu((id === weapon.id ? weapon : data.mods[id]).ergo), hi = lo;
    for (const s of ownSlots(id)) {
      if (!s.allowed.length) continue;
      const options = s.allowed.map((c) => range.get(c));
      const min = Math.min(...options.map((o) => o.lo)), max = Math.max(...options.map((o) => o.hi));
      lo += s.required ? min : Math.min(0, min);
      hi += s.required ? max : Math.max(0, max);
    }
    range.set(id, { lo, hi });
  }
  return range.get(weapon.id);
}

/** Reparte las cantidades elegidas en un árbol arma → slot → pieza. */
function toTree(problem, chosen) {
  const pool = new Map();
  for (const { slot, item, count } of chosen) {
    if (!pool.has(slot.owner)) pool.set(slot.owner, new Map());
    const bySlot = pool.get(slot.owner);
    if (!bySlot.has(slot.id)) bySlot.set(slot.id, []);
    for (let i = 0; i < count; i++) bySlot.get(slot.id).push(item);
  }
  const make = (id) => {
    const node = { item: id, slots: {} };
    for (const [sid, list] of pool.get(id) ?? []) if (list.length) node.slots[sid] = make(list.pop());
    return node;
  };
  return make(problem.weapon.id);
}
