// El resultado es el óptimo de verdad: fuerza bruta y un segundo algoritmo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data, weapon, enumerate, randomArsenal, rng } from './helpers.js';
import { hasFrontOptic } from '../src/core/sight.js';
import { optimize, solvePoint, bestMoa } from '../src/core/optimizer.js';
import { violations, statsOf, flatten } from '../src/core/evaluate.js';
import { bestOffer } from '../src/core/problem.js';

const MODES = ['ergo', 'recoil', 'balanced'];
const EPS = 1e-6;
const secondary = (s) => [s.moa, s.burn, s.heat, s.cooling, s.load, s.check, s.jam, s.weight];

/** Lo que documenta el plan sobre el lugar de la mira, escrito aparte del motor. */
function onTopRule(d, weaponId) {
  const w = d.weapons.find((x) => x.id === weaponId), places = new Map(); // pieza → lugares donde puede quedar
  const side = (id, before) => ({ Receiver: 'atrás', Handguard: 'adelante', Barrel: 'adelante', 'Gas block': 'adelante' }[d.mods[id].category] ?? before);
  (function walk(slots, before) { for (const s of slots) for (const id of s.allowed) { const at = side(id, before), seen = places.get(id) ?? places.set(id, new Set()).get(id); if (!seen.has(at)) { seen.add(at); walk(d.mods[id].slots, at); } } })(w.slots, 'atrás');
  const optic = (id) => d.mods[id].tags.includes('optic'), holds = (id) => optic(id) || d.mods[id].slots.some((s) => s.allowed.some(holds));
  const fine = (node, before) => Object.values(node.slots).every((c) => { const at = side(c.item, before); return !(at === 'adelante' && (optic(c.item) || (places.get(c.item).size > 1 && holds(c.item)))) && fine(c, at); });
  return (b) => fine(b, 'atrás');
}

/** Con segunda mira: lo que se acepta, de lo mejor a la última opción. La primera lista con alguna build es la que vale. */
function twoSightLevels(d, weaponId) {
  const w = d.weapons.find((x) => x.id === weaponId), mod = (id) => d.mods[id], places = new Map();
  const red = (id) => mod(id).zoom?.join() === '1', main = (id) => mod(id).zoom?.join() === '1,6';
  const zone = (id, before) => (mod(id).category === 'Receiver' ? 'atrás' : /offset/.test(mod(id).name) && mod(id).category === 'Mount' && mod(id).slots.some((s) => s.allowed.some((c) => mod(c).zoom)) ? 'costado' : mod(id).category === 'Handguard' || mod(id).category === 'Barrel' ? 'adelante' : before);
  (function walk(slots, before) { for (const s of slots) for (const id of s.allowed) { const at = zone(id, before), seen = places.get(id) ?? places.set(id, new Set()).get(id); if (!seen.has(at)) { seen.add(at); walk(mod(id).slots, at); } } })(w.slots, 'atrás');
  const placed = (redInFront) => (b) => {
    const wrong = (id, at) => (at === 'adelante' && (main(id) || (red(id) && !redInFront))) || (at === 'costado' && main(id));
    const leads = (id, at) => wrong(id, at) || mod(id).slots.some((s) => s.allowed.some((c) => leads(c, zone(c, at))));
    const fine = (node, before) => Object.values(node.slots).every((c) => { const at = zone(c.item, before); return !wrong(c.item, at) && !(at !== 'atrás' && places.get(c.item).size > 1 && leads(c.item, at)) && fine(c, at); });
    return fine(b, 'atrás');
  };
  const count = (b, f) => flatten(b).slice(1).filter((p) => f(p.id)).length, alone = onTopRule(d, weaponId);
  const both = (b) => count(b, main) === 1 && count(b, red) === 1, one = (b) => count(b, main) === 1 && count(b, red) === 0;
  return [(b) => both(b) && placed(false)(b), (b) => both(b) && placed(true)(b), (b) => one(b) && alone(b), both, one];
}

/** Óptimo por enumeración completa, con las mismas definiciones que documenta el plan. */
function bruteForce(d, weaponId, { mode, weight = 0.5, budget = null, minErgo = null, maxRecoil = null, maxMoa = null, tags = [], optic = 'none', secondSight = false }) {
  // Con un arma de fábrica a la venta, se compra entera y lo que trae no se vuelve a pagar.
  const own = d.weapons.find((w) => w.id === weaponId), gun = d.presets.find((p) => p.weapon === weaponId && (p.isDefault || p.id === own.defaultPreset)), offered = (id) => bestOffer(d.mods[id], null)?.price ?? null;
  const cost = (b) => { const left = { ...gun?.parts }; return flatten(b).slice(1).map((p) => (left[p.id] > 0 ? (left[p.id]--, 0) : offered(p.id))); };
  const above = onTopRule(d, weaponId);
  let legal = enumerate(d, weaponId)?.filter((b) => violations(d, b).length === 0).map((b) => {
    const s = statsOf(d, b), prices = cost(b);
    return { b, onTop: above(b), e: Math.max(0, Math.min(s.ergo, 100)), raw: s.ergo, shown: Math.round(s.recoilV), r: s.recoilMod, optics: flatten(b).slice(1).filter((p) => d.mods[p.id].tags.includes('optic')).length, price: prices.reduce((x, y) => x + (y ?? 1e6), 0), missing: prices.filter((x) => x == null).length, s, unpriced: prices.includes(null), tags: new Set(flatten(b).slice(1).flatMap((p) => d.mods[p.id].tags)) };
  }).filter((b) => tags.every((t) => b.tags.has(t)) && (optic === 'none' || secondSight || b.optics <= 1) && (budget == null || (!b.unpriced && b.price + (gun?.offers[0].price ?? 0) <= budget)) &&
    (minErgo == null || b.raw >= minErgo) && (maxRecoil == null || b.shown <= maxRecoil) && (maxMoa == null || b.s.moa < maxMoa + 0.005));
  if (secondSight) legal = twoSightLevels(d, weaponId).map((ok) => legal?.filter((x) => ok(x.b)) ?? []).find((l) => l.length);
  if (!legal?.length) return null;
  // Con la mira arriba si se puede; si no hay ninguna build así, vale adelante.
  if (!secondSight && legal.some((b) => b.onTop)) legal = legal.filter((b) => b.onTop);
  const best = (list, ...keys) => keys.reduce((l, k) => { let m = Infinity; for (const b of l) m = Math.min(m, k(b)); return l.filter((b) => k(b) <= m + EPS); }, list)[0];
  const E = best(legal, (b) => -b.e, (b) => b.r), R = best(legal, (b) => b.r, (b) => -b.e);
  const dE = E.e - R.e, dR = E.r - R.r;
  let top = mode === 'ergo' ? E : R;
  if (mode === 'balanced') {
    const lE = (b) => (weight * (E.e - b.e)) / dE, lR = (b) => ((1 - weight) * (b.r - R.r)) / dR;
    top = dE <= EPS || dR <= EPS ? E : best(legal, (b) => Math.max(lE(b), lR(b)), (b) => lE(b) + lR(b));
  }
  return {
    ...top,
    // Pérdidas [la peor, la suma]: en equilibrado puede haber empates exactos entre builds distintas.
    loss: (b) => { const x = (weight * (E.e - b.e)) / dE, y = ((1 - weight) * (b.r - R.r)) / dR; return [Math.max(x, y), x + y]; },
    // Desempates, en orden: piezas sin precio, MOA, desgaste, calor, enfriamiento, cargador (carga, revisión, fallas), peso y precio.
    tieAt: (p) => { const b = best(legal.filter((x) => x.e >= p.e - EPS && x.r <= p.r + EPS), (x) => x.missing, (x) => Math.round(x.s.moa * 1000), (x) => x.s.burn, (x) => x.s.heat, (x) => -x.s.cooling, (x) => x.s.load, (x) => x.s.check, (x) => x.s.jam, (x) => x.s.weight, (x) => x.price); return [b.missing, ...secondary(b.s), b.price]; },
  };
}

async function compare(d, id, opts, label) {
  const asked = { magazine: false, optic: 'none', ...opts };
  const reach = new Set();
  (function walk(slots) { slots.forEach((s) => s.allowed.forEach((c) => { if (!reach.has(c)) { reach.add(c); walk(d.mods[c].slots); } })); })(d.weapons.find((w) => w.id === id).slots);
  const has = (t) => [...reach].some((c) => d.mods[c].tags.includes(t));
  const tags = [asked.magazine && has('magazine') && 'magazine', asked.optic === 'any' && has('optic') && 'optic'].filter(Boolean);
  const expected = bruteForce(d, id, { ...asked, tags });
  let got = null;
  try { got = await optimize(d, id, asked); } catch (e) { if (e.code !== 'infeasible') throw e; }
  if (!expected) { assert.equal(got, null, `${label}: debía ser imposible`); return false; }
  assert.ok(got, `${label}: existe solución y no la encontró`);
  assert.deepEqual(violations(d, got.build), [], label);
  const price = got.parts.reduce((s, p) => s + (p.offer?.price ?? 1e6), 0);
  const mine = { e: got.stats.usefulErgo, r: got.stats.recoilMod };
  const same = Math.abs(mine.e - expected.e) < EPS && Math.abs(mine.r - expected.r) < EPS;
  const tie = asked.mode === 'balanced' && expected.loss(mine).every((v, i) => Math.abs(v - expected.loss(expected)[i]) < EPS);
  assert.ok(same || tie, `[${expected.loss(mine)}] vs [${expected.loss(expected)}] ${label}: esperado ${expected.e}/${expected.r}, obtenido ${got.stats.usefulErgo}/${got.stats.recoilMod}`);
  const tied = expected.tieAt(mine), out = [got.parts.filter((p) => !p.offer).length, ...secondary(got.stats), price];
  assert.ok(tied.every((x, i) => Math.abs(x - out[i]) < 1.5e-3), `${label}: desempate [${out}], esperado [${tied}]`);
  return true;
}

test('400 arsenales aleatorios × 3 modos: igual que la fuerza bruta (stats y desempates)', async () => {
  let solved = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const d = randomArsenal(seed);
    if (!enumerate(d, 'w', 20_000)) continue;
    const strict = seed % 2 === 0;
    for (const mode of MODES) if (await compare(d, 'w', { mode, weight: [0.5, 0.3, 0.8][seed % 3], magazine: strict, optic: strict ? 'any' : 'none' }, `semilla ${seed} ${mode}`)) solved++;
  }
  assert.ok(solved > 500, `sólo ${solved} casos con solución`);
});

test('150 arsenales aleatorios con presupuesto: igual que la fuerza bruta', async () => {
  let solved = 0;
  for (let seed = 1000; seed < 1150; seed++) {
    const d = randomArsenal(seed);
    if (!enumerate(d, 'w', 20_000)) continue;
    for (const mode of MODES) if (await compare(d, 'w', { mode, budget: 20_000 + (seed % 7) * 12_000 }, `semilla ${seed} ${mode}`)) solved++;
  }
  assert.ok(solved > 100, `sólo ${solved} casos con solución`);
});

test('300 arsenales con el arma de fábrica entera: lo que trae no se paga dos veces, en los dos motores', async () => {
  let solved = 0, impossible = 0, used = 0, repeated = 0;
  for (let seed = 7000; seed < 7300; seed++) {
    const d = randomArsenal(seed), all = enumerate(d, 'w', 8000)?.filter((b) => !violations(d, b).length);
    if (!all?.length) continue;
    const parts = {};
    for (const p of flatten(all[(seed * 7919) % all.length]).slice(1)) parts[p.id] = (parts[p.id] ?? 0) + 1;
    d.presets = [{ id: 'p', name: 'p', weapon: 'w', isDefault: true, parts, offers: [{ trader: 't', level: 1, price: 15_000, quest: false }], flea: null }];
    const budget = [null, 30_000, 45_000, 60_000, 90_000][seed % 5], minErgo = seed % 3 ? null : 60, maxRecoil = seed % 4 ? null : 70;
    for (const mode of MODES) for (const engine of ['auto', 'milp']) {
      if (await compare(d, 'w', { mode, engine, budget, minErgo, maxRecoil }, `semilla ${seed} ${mode} ${engine}`)) solved++; else { impossible++; continue; }
      const got = await optimize(d, 'w', { mode, engine, budget, minErgo, maxRecoil, magazine: false, optic: 'none' }), free = got.parts.filter((p) => p.offer?.source === 'included');
      used += free.length > 0;
      repeated += got.parts.some((p) => parts[p.id] && got.parts.filter((q) => q.id === p.id).length > parts[p.id]);
    }
  }
  assert.ok(solved > 500 && impossible > 20 && used > 200 && repeated > 5, `${solved} resueltos, ${impossible} imposibles, ${used} con piezas incluidas, ${repeated} con más copias de las que trae`);
});

test('la mira va arriba y adelante sólo si no hay otra: igual que probar todas las combinaciones', async () => {
  let moved = 0, last = 0;
  for (let seed = 9000; seed < 9260; seed++) {
    const d = randomArsenal(seed), rand = rng(seed + 5e6);
    for (const m of Object.values(d.mods)) if (!m.coi) { m.category = ['Handguard', 'Handguard', 'Receiver', 'Mount', 'Mount', 'Mount'][Math.floor(rand() * 6)]; if (rand() < 0.4) m.tags = ['optic']; }
    if (!enumerate(d, 'w', 6000)) continue;
    const o = { optic: 'any', budget: [null, null, 70_000][seed % 3], minErgo: seed % 4 ? null : 60, engine: seed % 2 ? 'milp' : 'auto' };
    for (const mode of MODES) if (await compare(d, 'w', { ...o, mode }, `semilla ${seed} ${mode}`)) {
      const a = await optimize(d, 'w', { ...o, mode, magazine: false }), b = await optimize(d, 'w', { ...o, mode, magazine: false, opticOnTop: false });
      if (hasFrontOptic(d, a.build)) { last++; assert.match(a.warnings.at(-1), /la mira/); } else if (hasFrontOptic(d, b.build)) moved++;
    }
  }
  assert.ok(moved > 40 && last > 20, `${moved} cambiaron de lugar, ${last} sólo podían adelante`);
});

test('segunda mira: qué punto rojo y dónde, igual que probar todas las combinaciones', async () => {
  const seen = { junto: 0, costado: 0, derecho: 0, sin: 0, imposible: 0 };
  for (let seed = 11_000; seed < 11_500; seed++) {
    const d = randomArsenal(seed), rand = rng(seed + 6e6);
    for (const m of Object.values(d.mods)) if (!m.coi) {
      m.tags = m.tags.filter((t) => t !== 'optic');
      // En una de cada tres casi todo cuelga del guardamanos: es donde el punto rojo termina derecho adelante.
      m.category = (seed % 3 === 1 ? ['Handguard', 'Handguard', 'Handguard', 'Handguard', 'Handguard', 'Mount'] : ['Handguard', 'Handguard', 'Receiver', 'Mount', 'Mount', 'Mount'])[Math.floor(rand() * 6)];
      if (m.category === 'Mount' && rand() < 0.5) m.name = `offset ${m.id}`;
      if (rand() < 0.55) { const red = rand() < 0.5; Object.assign(m, { category: 'Reflex sight', name: m.id, tags: red ? ['optic'] : ['optic', 'magnified'], zoom: red ? [1] : [1, 6], sightType: 'normal' }); if (red) m.slots = []; }
    }
    if (!enumerate(d, 'w', 6000)) continue;
    const o = { optic: 'zoom:1-6', secondSight: true, mountsNeedScope: false, budget: [null, null, 70_000][seed % 3], minErgo: seed % 4 ? null : 55, engine: seed % 2 ? 'milp' : 'auto' };
    for (const mode of MODES) {
      if (!await compare(d, 'w', { ...o, mode }, `semilla ${seed} ${mode}`)) { seen.imposible++; continue; }
      const r = await optimize(d, 'w', { ...o, mode, magazine: false }), said = r.warnings.join(' '), red = r.parts.some((p) => d.mods[p.id].zoom?.length === 1);
      assert.equal(/va sin él/.test(said), !red, `semilla ${seed}: ${said}`);
      seen[!red ? 'sin' : /derecho sobre/.test(said) ? 'derecho' : r.parts.some((p) => /offset/.test(d.mods[p.id].name) && r.parts.some((q) => q.parent === p.id && d.mods[q.id].zoom?.length === 1)) ? 'costado' : 'junto']++;
    }
  }
  assert.ok(Object.values(seen).every((n) => n >= 10), JSON.stringify(seen));
});

test('200 arsenales aleatorios con piso de ergo o techo de recoil: igual que la fuerza bruta', async () => {
  let solved = 0, impossible = 0;
  for (let seed = 2000; seed < 2200; seed++) {
    const d = randomArsenal(seed);
    if (!enumerate(d, 'w', 20_000)) continue;
    const minErgo = 50 + (seed % 9) * 7, maxRecoil = 40 + (seed % 7) * 9, budget = seed % 5 ? null : 60_000;
    for (const o of [{ mode: 'recoil', minErgo }, { mode: 'ergo', maxRecoil }, { mode: 'recoil', minErgo, engine: 'milp' }, { mode: 'ergo', maxRecoil, engine: 'milp' }, { mode: 'balanced', minErgo, maxRecoil }]) {
      if (await compare(d, 'w', { ...o, budget }, `semilla ${seed} ${JSON.stringify(o)}`)) solved++; else impossible++;
    }
  }
  assert.ok(solved > 300 && impossible > 30, `${solved} con solución, ${impossible} imposibles`);
});

test('200 arsenales con techo de MOA: igual que la fuerza bruta, en los dos motores', async () => {
  let solved = 0, impossible = 0;
  for (let seed = 5000; seed < 5200; seed++) {
    const d = randomArsenal(seed);
    d.weapons[0].ammo = { accuracy: [0, 0.1, -0.13][Math.floor(seed / 6) % 3] };
    if (!enumerate(d, 'w', 20_000)) continue;
    const maxMoa = [0.4, 0.6, 0.68, 0.75, 0.85, 1.7][seed % 6], budget = seed % 7 ? null : 60_000;
    for (const mode of MODES) for (const engine of ['auto', 'milp']) if (await compare(d, 'w', { mode, engine, maxMoa, budget, minErgo: seed % 4 ? null : 60 }, `semilla ${seed} ${mode} ${engine} MOA ${maxMoa}`)) solved++; else impossible++;
    // El menor MOA que informa es el que da probar todas, y con ese techo todavía hay build.
    const all = enumerate(d, 'w').filter((b) => !violations(d, b).length).map((b) => statsOf(d, b).moa);
    const best = await bestMoa(d, 'w', { magazine: false, optic: 'none' });
    if (!all.length) assert.equal(best, null); else assert.ok(Math.abs(best - Math.min(...all)) < 0.0051, `semilla ${seed}: ${best} contra ${Math.min(...all)}`);
  }
  assert.ok(solved > 500 && impossible > 50, `${solved} con solución, ${impossible} imposibles`);
});

test('200 arsenales con ergo cerca de 0: negativo y cero valen lo mismo, en los dos motores', async () => {
  let solved = 0, negative = 0;
  for (let seed = 3000; seed < 3200; seed++) {
    const d = randomArsenal(seed, (seed % 5) * 3 - 4);
    if (!enumerate(d, 'w', 20_000)) continue;
    for (const mode of MODES) for (const engine of ['auto', 'milp']) if (await compare(d, 'w', { mode, engine }, `semilla ${seed} ${mode} ${engine}`)) solved++;
    try { if ((await optimize(d, 'w', { mode: 'recoil', magazine: false, optic: 'none' })).stats.ergo < 0) negative++; } catch (e) { if (e.code !== 'infeasible') throw e; }
  }
  assert.ok(solved > 500 && negative > 20, `${solved} resueltos, ${negative} con suma negativa`);
});

test('armas reales chicas: igual que probar todas las combinaciones', async () => {
  const small = data.weapons.filter((w) => enumerate(data, w.id, 40_000));
  assert.ok(small.length >= 10, `sólo ${small.length} armas enumerables`);
  for (const w of small) for (const mode of MODES) await compare(data, w.id, { mode, magazine: true, optic: 'any' }, `${w.name} ${mode}`);
});

test('dos algoritmos distintos coinciden en armas complejas', async () => {
  for (const name of ['HK MP5 9x19', 'FN SCAR-H 7.62x51 assault rifle', 'SIG MPX', 'Mosin 7.62x54R bolt-action rifle (Sniper)', 'Kalashnikov AK-74N']) {
    const w = weapon(name);
    for (const mode of MODES) {
      const a = await solvePoint(data, w.id, { mode }), b = await solvePoint(data, w.id, { mode, engine: 'milp' });
      assert.deepEqual([a.point.e, a.point.r], [b.point.e, b.point.r], `${name} ${mode}`);
    }
  }
});

test('descartar piezas dominadas no cambia el óptimo', async () => {
  for (const name of ['Colt M4A1', 'HK 416A5', 'Kalashnikov AKM ', 'SIG MCX .300', 'Remington Model 870']) {
    const w = weapon(name);
    for (const mode of MODES) {
      const a = await solvePoint(data, w.id, { mode }), b = await solvePoint(data, w.id, { mode, reduce: false });
      assert.deepEqual([a.point.e, a.point.r], [b.point.e, b.point.r], `${name} ${mode}`);
    }
  }
});

test('entre cargadores que dan las mismas stats elige el más rápido de cargar', async () => {
  let compared = 0;
  for (const name of ['Colt M4A1', 'Kalashnikov AK-74N', 'Kalashnikov AKM 7.62', 'HK MP5 9x19', 'FN SCAR-L']) {
    const w = weapon(name), b = await optimize(data, w.id, { mode: 'ergo', capacity: 30 });
    const mine = b.parts.find((p) => p.slot === 'mod_magazine'), slot = w.slots.find((s) => s.name === 'mod_magazine');
    for (const m of slot.allowed.map((id) => data.mods[id])) {
      if (m.capacity !== 30 || m.ergo !== mine.ergo || m.recoil !== mine.recoil || !bestOffer(m, null) || m.conflicts.length) continue;
      const gap = [mine.load - m.load, mine.check - m.check, mine.jam - m.jam].find((x) => Math.abs(x) > EPS) ?? 0;
      assert.ok(gap <= 0, `${name}: ${m.name} es mejor que ${mine.name}`);
      compared++;
    }
  }
  assert.ok(compared > 10, `${compared} comparados`);
});

test('lo guardado entre cálculos no cambia el resultado: da igual que con datos recién cargados', async () => {
  const { id } = weapon('AK-74N');
  const cases = [{ mode: 'recoil' }, { mode: 'balanced', weight: 0.3 }, { mode: 'recoil', minErgo: 60 }, { mode: 'balanced', weight: 0.7, suppressor: 'yes' }, { mode: 'ergo', maxRecoil: 55 }, { mode: 'balanced', weight: 0.3 }, { mode: 'recoil', budget: 200_000, optic: 'none', suppressor: 'no' }];
  for (const o of cases) {
    const reused = await optimize(data, id, o), fresh = await optimize({ ...data }, id, o); // lo guardado va por objeto de datos
    assert.deepEqual([reused.stats, reused.build, reused.price], [fresh.stats, fresh.build, fresh.price], JSON.stringify(o));
  }
});
