// Dos reducciones que achican el problema sin cambiar el óptimo.

/**
 * Saca de cada slot las piezas dominadas: `j` sobra si en el mismo slot hay una `k`
 * que se puede usar exactamente igual que `j` y no es peor en nada (ergo, recoil,
 * precio, stats secundarias, techo de MOA, exigencias, conflictos).
 */
export function dropDominated({ mods, slots, slotsOf, priceOf, secondary, kindOf, pinned, needsMet, takesTurn, aim, inPlay }) {
  // Cada pieza tiene un número, y cada lista de piezas es una huella: un bit por pieza.
  // Así "¿esta lista está incluida en la otra?" se resuelve de a 32 piezas por vez.
  const ids = new Map();
  const number = (id) => { if (!ids.has(id)) ids.set(id, ids.size); return ids.get(id); };
  for (const id of inPlay) number(id);
  for (const s of slots) for (const id of s.original) number(id);
  const N = ids.size, W = (N + 31) >> 5;
  const mark = (bits, i) => { bits[i >> 5] |= 1 << (i & 31); };
  const within = (small, big) => { for (let w = 0; w < W; w++) if (small[w] & ~big[w]) return false; return true; };
  const prints = new Map();
  const print = (list) => {
    if (!prints.has(list)) { const bits = new Int32Array(W); for (const id of list) mark(bits, number(id)); prints.set(list, bits); }
    return prints.get(list);
  };

  const foes = Array.from({ length: N }, () => new Int32Array(W));
  for (const a of inPlay) for (const b of mods[a].conflicts) {
    if (!inPlay.has(b)) continue;
    mark(foes[number(a)], number(b));
    mark(foes[number(b)], number(a));
  }

  const info = new Array(N);
  const get = (id, n) => (info[n] ??= {
    ergo: mods[id].ergo, recoil: mods[id].recoil, price: priceOf(id), secondary: secondary(id),
    tags: needsMet(id), takesTurn: takesTurn(id), aim: aim?.(id) ?? 0, foes: foes[n], blocks: mods[id].blocksSlots,
    slots: slotsOf(id).map((s) => ({ required: s.required, fits: print(s.original), kind: kindOf(s) })),
  });

  const covers = (k, j) => {
    if (k.ergo < j.ergo || k.recoil > j.recoil || k.price > j.price || j.secondary.some((x, i) => k.secondary[i] > x)) return false;
    if (k.takesTurn && !j.takesTurn) return false; // ocuparía el lugar de la única mira
    if (k.aim < j.aim || !within(k.foes, j.foes)) return false;
    if (!j.tags.every((t) => k.tags.includes(t)) || !k.blocks.every((b) => j.blocks.includes(b))) return false;
    // Todo lo que se colgaba de `j` tiene que poder colgarse de `k`.
    const free = [...k.slots];
    for (const s of j.slots) {
      const i = free.findIndex((f) => (s.required || !f.required) && f.kind === s.kind && within(s.fits, f.fits));
      if (i < 0) return false;
      free.splice(i, 1);
    }
    return free.every((f) => !f.required);
  };

  const blockedIds = new Set([...inPlay].flatMap((id) => mods[id].blocksSlots));
  const keep = new Uint8Array(N);
  for (const id of inPlay) if (pinned.has(id) || slotsOf(id).some((s) => blockedIds.has(s.id))) keep[number(id)] = 1;
  const cache = new Uint8Array(N * N); // 0: sin comparar, 1: no le gana, 2: le gana
  const beats = (k, j, kn, jn) => {
    const at = kn * N + jn;
    if (!cache[at]) {
      const a = get(k, kn), b = get(j, jn);
      // Si son idénticas sobrevive una sola (la de menor id).
      cache[at] = covers(a, b) && (k < j || !covers(b, a)) ? 2 : 1;
    }
    return cache[at] === 2;
  };
  return slots.map((s) => {
    const numbers = s.allowed.map(number);
    return s.allowed.filter((j, y) => keep[numbers[y]] || !s.allowed.some((k, x) => x !== y && !keep[numbers[x]] && beats(k, j, numbers[x], numbers[y])));
  });
}

/**
 * Agrupa los conflictos en conjuntos donde a lo sumo puede haber una pieza, sumando
 * las que nunca conviven porque compiten por el mismo lugar. Una restricción por
 * grupo es mucho más fuerte que una por par.
 */
export function conflictCliques({ order, slotsOf, conflicts }) {
  const ix = new Map(order.map((id, i) => [id, i]));
  const N = order.length, W = Math.ceil(N / 32);
  const set = (bits, i) => { bits[i >> 5] |= 1 << (i & 31); };
  const has = (bits, i) => (bits[i >> 5] >>> (i & 31)) & 1;
  const orInto = (a, b) => { for (let w = 0; w < W; w++) a[w] |= b[w]; };

  // reach[i]: la pieza y todo lo que puede colgar de ella.
  const reach = new Array(N);
  const together = Array.from({ length: N }, () => new Uint32Array(W));
  for (let i = N - 1; i >= 0; i--) {
    reach[i] = new Uint32Array(W);
    set(reach[i], i);
    const perSlot = slotsOf(order[i]).map((s) => {
      const r = new Uint32Array(W);
      for (const c of s.allowed) orInto(r, reach[ix.get(c)]);
      return r;
    });
    for (const r of perSlot) orInto(reach[i], r);
    orInto(together[i], reach[i]);
    for (let j = 0; j < N; j++) if (has(reach[i], j)) set(together[j], i);
    perSlot.forEach((a, s) => perSlot.forEach((b, t) => {
      if (s !== t) for (let j = 0; j < N; j++) if (has(a, j)) orInto(together[j], b);
    }));
  }
  const clash = Array.from({ length: N }, () => new Uint32Array(W));
  for (const [a, b] of conflicts) { set(clash[ix.get(a)], ix.get(b)); set(clash[ix.get(b)], ix.get(a)); }
  const exclusive = (a, b) => has(clash[a], b) || !has(together[a], b);

  // Conflictos entre piezas que igual nunca coinciden no hacen falta.
  const open = new Set(conflicts.map(([a, b]) => [ix.get(a), ix.get(b)].sort((x, y) => x - y)).filter(([a, b]) => has(together[a], b)).map(([a, b]) => a * N + b));
  const involved = [...new Set([...open].flatMap((k) => [Math.floor(k / N), k % N]))];
  const isOpen = (a, b) => open.has(Math.min(a, b) * N + Math.max(a, b));
  const cliques = [];
  while (open.size) {
    const first = open.values().next().value;
    const group = [Math.floor(first / N), first % N];
    let pool = involved.filter((c) => !group.includes(c) && group.every((g) => exclusive(g, c)));
    while (pool.length) {
      let best = pool[0], score = -1;
      for (const c of pool) {
        const s = group.reduce((n, g) => n + (isOpen(g, c) ? 1 : 0), 0);
        if (s > score) { best = c; score = s; }
      }
      group.push(best);
      pool = pool.filter((c) => c !== best && exclusive(best, c));
    }
    for (const a of group) for (const b of group) if (a < b) open.delete(a * N + b);
    cliques.push(group.map((i) => order[i]));
  }
  return cliques;
}
