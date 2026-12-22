// Stats engine: dynamic programming over Pareto frontiers + branch & bound.
//
// Without conflicts, the best a part can give depends only on its slots, so the
// (ergo, recoil) frontier of each part is computed bottom-up and works for any
// objective. That relaxed solution is a bound of the real one. If it brings a
// conflict, two branches that cover every case are opened: "without part a" and "without
// any of a's enemies". The most promising one is always explored first, so
// the first solution without conflicts is the proven optimum.
import { BuildError } from './problem.js';
import { say } from './messages.js';

// Stats as integers, to compare without rounding errors.
export const E_UNIT = 0.05;
export const R_UNIT = 0.0005;
export const eu = (v) => Math.round(v / E_UNIT);
export const ru = (v) => Math.round(v / R_UNIT);

/**
 * Ergo floor and recoil ceiling in integer units. The game shows recoil
 * rounded, so "up to 50" accepts everything that reads as 50.
 */
export function limitsOf({ weapon, opt }) {
  return {
    minE: opt.minErgo == null || opt.minErgo <= 0 ? -Infinity : Math.ceil(opt.minErgo / E_UNIT - 1e-6),
    maxR: opt.maxRecoil == null ? Infinity : Math.ceil(((opt.maxRecoil + 0.5) / weapon.recoilV - 1) / R_UNIT - 1e-6) - 1,
  };
}

/** Score from which a point does not meet the requested limits. */
export const IMPOSSIBLE = 1e9;

export const MAX_FLAGS = 5; // requirements + pinned parts this engine admits

const NONE = new Set();

function pareto(list) {
  if (list.length < 2) return list;
  list.sort((a, b) => b.e - a.e || a.r - b.r);
  const out = [];
  let best = Infinity;
  for (const p of list) if (p.r < best) { out.push(p); best = p.r; }
  return out;
}

/** The same with a third dimension, `a`: what each point contributes to meeting the MOA cap. */
function paretoAim(list) {
  if (list.length < 2) return list;
  list.sort((x, y) => y.e - x.e || x.r - y.r || y.a - x.a);
  const out = [];
  let stair = []; // of those already in (with more ergo), the ones none beats in recoil and `a`
  for (const p of list) {
    if (stair.some((q) => q.r <= p.r && q.a >= p.a)) continue;
    out.push(p);
    stair = stair.filter((q) => q.r < p.r || q.a > p.a);
    stair.push(p);
  }
  return out;
}

export class ParetoEngine {
  /** `axes(id) → { e, r }` changes what is compared: `e` the higher the better, `r` the lower the better. Without it, ergo and recoil. */
  constructor(problem, axes = null) {
    this.p = problem;
    this.front = problem.aim ? paretoAim : pareto;
    const { data, weapon, order, ownSlots, conflicts, slotBlocks } = problem;
    this.root = weapon.id;
    this.up = [...order].reverse(); // children before parents
    this.flags = [...problem.requirements.map((r) => new Set(r.items)), ...problem.pinned.map((id) => new Set([id]))];
    if (this.flags.length > MAX_FLAGS) throw new RangeError('too many requirements for this engine');
    // Requirements that admit a single part: two branches that already bring it are not combined.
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

  /** Conflicting part with the most enemies (it branches better), or null if it can be assembled. */
  conflicting(point) {
    const { items, slots } = ParetoEngine.usage(point);
    let pick = null, most = -1;
    for (const [a, count] of items) {
      const foes = this.enemies.get(a);
      if (count > 1 && a !== this.root && this.p.data.mods[a].conflicts.includes(a)) throw new RangeError('repeated part that conflicts with itself');
      let clash = [...(this.blocks.get(a) ?? [])].some((s) => slots.has(s));
      for (const b of foes) if (items.has(b)) { clash = true; break; }
      if (clash && foes.size > most) { pick = a; most = foes.size; }
    }
    return pick;
  }

  /** The two branches that cover every case: without `bad`, or without its enemies. */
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
   * Minimizes `score(point) → [primary, secondary]`. For the bound to hold, the
   * score cannot improve when ergo drops or recoil rises.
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
      if (node.s[0] >= IMPOSSIBLE) return null; // not even the best bound meets the limits
      const bad = this.conflicting(node.p);
      if (bad === null) return node.p;
      if (++this.nodes > maxNodes) throw new BuildError('solver', say('nodes'));
      for (const child of this.branches(node, bad)) {
        const r = relax(child.table);
        if (r) queue.push({ ...child, ...r });
      }
    }
    return null;
  }

  /**
   * Which parts can appear, and in which slot, in some build with ergo ≥ e and
   * recoil ≤ r. It branches on conflicts and discards the branches that do not reach those
   * stats; what is left is the union of the live branches. On reaching the node limit
   * the pending ones are accepted whole, so it never discards too much.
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

  /** The same within a branch, combining the frontier of each part with that of the rest of the weapon. */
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
