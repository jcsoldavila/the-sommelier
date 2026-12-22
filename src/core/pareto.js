// Motor de stats: programación dinámica sobre fronteras de Pareto + branch & bound.
//
// Sin conflictos, lo mejor que puede dar una pieza depende sólo de sus slots, así que
// la frontera (ergo, recoil) de cada pieza se calcula de abajo hacia arriba y sirve
// para cualquier objetivo. Esa solución relajada es una cota de la real. Si trae un
// conflicto se abren dos ramas que cubren todos los casos: "sin la pieza a" y "sin
// ninguno de los enemigos de a". Se explora siempre la más prometedora, de modo que
// la primera solución sin conflictos es el óptimo demostrado.
import { BuildError } from './problem.js';

// Stats en enteros para comparar sin error de redondeo.
export const E_UNIT = 0.05;
export const R_UNIT = 0.0005;
export const eu = (v) => Math.round(v / E_UNIT);
export const ru = (v) => Math.round(v / R_UNIT);

/**
 * Piso de ergo y techo de recoil en unidades enteras. El juego muestra el recoil
 * redondeado, así que "hasta 50" acepta todo lo que se ve como 50.
 */
export function limitsOf({ weapon, opt }) {
  return {
    minE: opt.minErgo == null || opt.minErgo <= 0 ? -Infinity : Math.ceil(opt.minErgo / E_UNIT - 1e-6),
    maxR: opt.maxRecoil == null ? Infinity : Math.ceil(((opt.maxRecoil + 0.5) / weapon.recoilV - 1) / R_UNIT - 1e-6) - 1,
  };
}

/** Puntaje a partir del cual un punto no cumple los límites pedidos. */
export const IMPOSSIBLE = 1e9;

export const MAX_FLAGS = 5; // exigencias + piezas fijadas que admite este motor

const NONE = new Set();

function pareto(list) {
  if (list.length < 2) return list;
  list.sort((a, b) => b.e - a.e || a.r - b.r);
  const out = [];
  let best = Infinity;
  for (const p of list) if (p.r < best) { out.push(p); best = p.r; }
  return out;
}

/** Lo mismo con una tercera dimensión, `a`: lo que cada punto aporta para cumplir el techo de MOA. */
function paretoAim(list) {
  if (list.length < 2) return list;
  list.sort((x, y) => y.e - x.e || x.r - y.r || y.a - x.a);
  const out = [];
  let stair = []; // de los que ya entraron (con más ergo), los que ninguno supera en recoil y `a`
  for (const p of list) {
    if (stair.some((q) => q.r <= p.r && q.a >= p.a)) continue;
    out.push(p);
    stair = stair.filter((q) => q.r < p.r || q.a > p.a);
    stair.push(p);
  }
  return out;
}

export class ParetoEngine {
  /** `axes(id) → { e, r }` cambia qué se compara: `e` cuanto más mejor, `r` cuanto menos mejor. Sin eso, ergo y recoil. */
  constructor(problem, axes = null) {
    this.p = problem;
    this.front = problem.aim ? paretoAim : pareto;
    const { data, weapon, order, ownSlots, conflicts, slotBlocks } = problem;
    this.root = weapon.id;
    this.up = [...order].reverse(); // hijos antes que padres
    this.flags = [...problem.requirements.map((r) => new Set(r.items)), ...problem.pinned.map((id) => new Set([id]))];
    if (this.flags.length > MAX_FLAGS) throw new RangeError('demasiadas exigencias para este motor');
    // Exigencias que admiten una sola pieza: no se combinan dos ramas que ya la traen.
    this.once = problem.requirements.reduce((x, r, i) => (r.once ? x | (1 << i) : x), 0);
    this.full = (1 << this.flags.length) - 1;
    this.self = new Map(order.map((id) => {
      const m = id === weapon.id ? weapon : data.mods[id];
      return [id, { ...(axes?.(id) ?? { e: eu(m.ergo), r: id === weapon.id ? 0 : ru(m.recoil) }), a: problem.aim?.(id) ?? 0, m: this.flags.reduce((x, f, i) => (f.has(id) ? x | (1 << i) : x), 0) }];
    }));
    this.reach = new Map();
    for (const id of this.up) {
      const r = new Set([id]);
      for (const s of ownSlots(id)) for (const c of s.allowed) for (const x of this.reach.get(c)) r.add(x);
      this.reach.set(id, r);
    }
    this.enemies = new Map(order.map((id) => [id, new Set()]));
    for (const [a, b] of conflicts) { this.enemies.get(a).add(b); this.enemies.get(b).add(a); }
    this.blocks = new Map();
    for (const { item, slot } of slotBlocks) (this.blocks.get(item) ?? this.blocks.set(item, new Set()).get(item)).add(slot.id);
    this.table = new Map();
    for (const id of this.up) this.table.set(id, this.solveItem(id, this.table, NONE, NONE));
    this.nodes = 0;
  }

  byMask() { return Array.from({ length: this.full + 1 }, () => []); }

  slotOptions(slot, table, banned, closed) {
    const choices = this.byMask();
    if (!closed.has(slot.id)) {
      for (const c of slot.allowed) {
        if (!banned.has(c)) table.get(c)?.forEach((l, m) => { for (const p of l) choices[m].push(p); });
      }
    }
    return choices.map(this.front);
  }

  solveItem(id, table, banned, closed) {
    const own = this.self.get(id);
    let acc = this.byMask();
    acc[own.m].push({ e: own.e, r: own.r, a: own.a, id, slot: null, prev: null, child: null });
    for (const s of this.p.ownSlots(id)) {
      if (!s.allowed.length) continue;
      const options = this.slotOptions(s, table, banned, closed);
      const next = this.byMask();
      acc.forEach((l, m) => l.forEach((p) => {
        if (!s.required) next[m].push(p);
        options.forEach((o, k) => { if (m & k & this.once) return; for (const q of o) next[m | k].push({ e: p.e + q.e, r: p.r + q.r, a: p.a + q.a, id, slot: s, prev: p, child: q }); });
      }));
      acc = next.map(this.front);
    }
    return acc.some((l) => l.length) ? acc : null;
  }

  static usage(point) {
    const items = new Map(), slots = new Set();
    (function walk(p) {
      for (; p.prev; p = p.prev) { slots.add(p.slot.id); walk(p.child); }
      items.set(p.id, (items.get(p.id) ?? 0) + 1);
    })(point);
    return { items, slots };
  }

  /** Pieza conflictiva con más enemigos (ramifica mejor), o null si es armable. */
  conflicting(point) {
    const { items, slots } = ParetoEngine.usage(point);
    let pick = null, most = -1;
    for (const [a, count] of items) {
      const foes = this.enemies.get(a);
      if (count > 1 && a !== this.root && this.p.data.mods[a].conflicts.includes(a)) throw new RangeError('pieza repetida incompatible consigo misma');
      let clash = [...(this.blocks.get(a) ?? [])].some((s) => slots.has(s));
      for (const b of foes) if (items.has(b)) { clash = true; break; }
      if (clash && foes.size > most) { pick = a; most = foes.size; }
    }
    return pick;
  }

  /** Las dos ramas que cubren todos los casos: sin `bad`, o sin sus enemigos. */
  branches(node, bad) {
    return [[[bad], NONE], [[...this.enemies.get(bad)], this.blocks.get(bad) ?? NONE]].map(([ban, close]) => {
      const fresh = ban.filter((x) => !node.banned.has(x));
      const banned = new Set([...node.banned, ...fresh]);
      const closed = close.size ? new Set([...node.closed, ...close]) : node.closed;
      const table = new Map();
      for (const id of this.up) {
        const reach = this.reach.get(id);
        const touched = close.size > 0 || fresh.some((x) => reach.has(x));
        table.set(id, banned.has(id) ? null : touched ? this.solveItem(id, table, banned, closed) : node.table.get(id));
      }
      return { table, banned, closed };
    });
  }

  /**
   * Minimiza `score(punto) → [primario, secundario]`. Para que la cota valga, el
   * puntaje no puede mejorar cuando baja la ergo o sube el recoil.
   */
  search(score, maxNodes = 50_000) {
    const less = (a, b) => a[0] < b[0] - 1e-9 || (a[0] < b[0] + 1e-9 && a[1] < b[1] - 1e-9);
    const relax = (table) => {
      let best = null;
      for (const p of table.get(this.root)?.[this.full] ?? []) { if (p.a < 0) continue; const s = score(p); if (!best || less(s, best.s)) best = { p, s }; }
      return best;
    };
    this.nodes = 0;
    const first = relax(this.table);
    const queue = first ? [{ table: this.table, banned: NONE, closed: NONE, ...first }] : [];
    while (queue.length) {
      let k = 0;
      for (let i = 1; i < queue.length; i++) if (less(queue[i].s, queue[k].s)) k = i;
      const [node] = queue.splice(k, 1);
      if (node.s[0] >= IMPOSSIBLE) return null; // ni la mejor cota cumple los límites
      const bad = this.conflicting(node.p);
      if (bad === null) return node.p;
      if (++this.nodes > maxNodes) throw new BuildError('solver', 'La búsqueda superó el límite de nodos sin probar el óptimo.');
      for (const child of this.branches(node, bad)) {
        const r = relax(child.table);
        if (r) queue.push({ ...child, ...r });
      }
    }
    return null;
  }

  /**
   * Qué piezas pueden aparecer, y en qué slot, en alguna build con ergo ≥ e y
   * recoil ≤ r. Ramifica por conflictos y descarta las ramas que no llegan a esas
   * stats; lo que queda es la unión de las ramas vivas. Al llegar al límite de nodos
   * las pendientes se aceptan enteras, así que nunca descarta de más.
   */
  usable(e, r, maxNodes = 150) {
    const keep = new Map(this.p.slots.map((s) => [s, new Set()]));
    const pending = [{ table: this.table, banned: NONE, closed: NONE }];
    for (let nodes = 0; pending.length; nodes++) {
      const node = pending.pop();
      const good = (node.table.get(this.root)?.[this.full] ?? []).filter((p) => p.a >= 0 && p.e >= e && p.r <= r);
      if (!good.length) continue;
      const bad = nodes < maxNodes ? this.conflicting(good[0]) : null;
      if (bad !== null) pending.push(...this.branches(node, bad));
      else for (const [s, ids] of this.usableIn(node, e, r)) for (const id of ids) keep.get(s).add(id);
    }
    return keep;
  }

  /** Lo mismo dentro de una rama, combinando la frontera de cada pieza con la del resto del arma. */
  usableIn({ table, closed }, e, r) {
    const flat = (masks) => this.front((masks ?? []).flat());
    const sum = (A, B) => this.front(A.flatMap((a) => B.map((b) => ({ e: a.e + b.e, r: a.r + b.r, a: a.a + b.a }))));
    const inside = new Map(this.up.map((id) => [id, flat(table.get(id))]));
    const outside = new Map(this.up.map((id) => [id, []]));
    outside.set(this.root, [{ e: 0, r: 0, a: 0 }]);
    const keep = new Map();
    for (const id of this.p.order) {
      const slots = this.p.ownSlots(id).filter((s) => s.allowed.length && !closed.has(s.id));
      const around = this.front(outside.get(id));
      if (!around.length) continue;
      const own = this.self.get(id);
      const base = around.map((p) => ({ e: p.e + own.e, r: p.r + own.r, a: p.a + own.a }));
      const options = slots.map((s) => {
        const o = s.allowed.flatMap((c) => inside.get(c));
        return this.front(s.required ? o : [...o, { e: 0, r: 0, a: 0 }]);
      });
      const suffix = new Array(slots.length + 1);
      suffix[slots.length] = [{ e: 0, r: 0, a: 0 }];
      for (let i = slots.length - 1; i >= 0; i--) suffix[i] = sum(options[i], suffix[i + 1]);
      let prefix = base;
      slots.forEach((s, i) => {
        const rest = sum(prefix, suffix[i + 1]);
        const ok = new Set(s.allowed.filter((c) => inside.get(c).some((q) => rest.some((p) => p.a + q.a >= 0 && p.e + q.e >= e && p.r + q.r <= r))));
        keep.set(s, ok);
        for (const c of ok) outside.get(c).push(...rest);
        prefix = sum(prefix, options[i]);
      });
    }
    return keep;
  }
}
