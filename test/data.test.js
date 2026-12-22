// Los datos descargados son coherentes y las fórmulas reproducen los presets del juego.
import test from 'node:test';
import assert from 'node:assert/strict';
import { data } from './helpers.js';
import { GAME_MODES, loadData } from '../src/core/load.js';
import { violations, MOA } from '../src/core/evaluate.js';
import { withPrices } from '../src/core/prices.js';

const byId = (id) => data.weapons.find((w) => w.id === id);

for (const mode of GAME_MODES) {
  test(`datos ${mode}: referencias válidas, stats numéricas y sin ciclos`, async () => {
    const d = await loadData(mode);
    assert.ok(d.weapons.length > 100 && Object.keys(d.mods).length > 1500);
    for (const x of [...d.weapons, ...Object.values(d.mods)]) {
      assert.ok(Number.isFinite(x.ergo), x.name);
      assert.ok(x.name && x.short && !x.name.endsWith(' Name'), `sin nombre: ${x.id}`);
      for (const s of x.slots) for (const c of s.allowed) assert.ok(d.mods[c], `${x.name} referencia ${c}`);
      if (x.tags?.includes('optic')) assert.ok(x.zoom.length && x.zoom.every((z) => z >= 1), `sin aumento: ${x.name}`);
      if (x.category === 'Special scope') assert.match(x.name, x.sightType === 'night' ? /night vision/i : /thermal/i);
      if (x.tags?.includes('tactical')) assert.ok(x.functions.length && x.functions.includes('laser') === Boolean(x.laser), `sin clasificar en tactical.js: ${x.name}`);
      assert.ok(x.offers.every((o) => o.price > 0 && o.level >= 1));
    }
    const state = new Map();
    const visit = (id) => {
      if (state.get(id) === 1) assert.fail(`ciclo en ${d.mods[id].name}`);
      if (state.has(id)) return;
      state.set(id, 1);
      d.mods[id].slots.forEach((s) => s.allowed.forEach(visit));
      state.set(id, 2);
    };
    Object.keys(d.mods).forEach(visit);
  });
}

test('cada precio del mercado dice cuándo se chequeó, y el último no es el promedio', async () => {
  for (const mode of GAME_MODES) {
    const d = await loadData(mode), sold = Object.values(d.mods).filter((m) => m.flea != null), fetched = Date.parse(d.fetchedAt);
    assert.ok(sold.length > 1000, mode);
    for (const m of sold) assert.ok(m.fleaLast > 0 && m.fleaAt > Date.UTC(2020, 0) && m.fleaAt <= fetched + 36e5, `${mode}: ${m.name}`);
    assert.ok(sold.filter((m) => m.fleaLast !== m.flea).length > 500, mode);
    const last = withPrices(d, 'last');
    assert.ok(sold.every((m) => last.mods[m.id].flea === m.fleaLast && d.mods[m.id] === m));
    assert.equal(withPrices(d, '24h'), d);
  }
});

test('cada cargador trae carga, revisión y fallas, y los grandes son más lentos', () => {
  const mags = Object.values(data.mods).filter((m) => m.tags.includes('magazine'));
  assert.ok(mags.every((m) => m.load > 0 && m.load < 2 && m.check > 0 && m.check < 2 && m.jam >= 0 && m.jam <= 1));
  assert.ok(Object.values(data.mods).every((m) => m.tags.includes('magazine') || m.load == null));
  // Fija el signo: menos de 1 es más rápido, así que los chicos tienen que promediar menos que los grandes.
  const mean = (list, key) => list.reduce((s, m) => s + m[key], 0) / list.length;
  for (const key of ['load', 'check']) assert.ok(mean(mags.filter((m) => m.capacity <= 20), key) < 1 && mean(mags.filter((m) => m.capacity > 45), key) > 1, key);
});

// tarkov.dev suma la dispersión del arma y la del caño. El juego no (ver moa.test.js), pero sirve
// para saber que leemos bien los dos datos.
test('la dispersión de armas y caños es la que usa tarkov.dev', () => {
  let checked = 0;
  for (const p of data.presets) {
    const w = data.weapons.find((x) => x.id === p.weapon), coi = Object.entries(p.parts).reduce((s, [id, n]) => s + (data.mods[id].coi ?? 0) * n, w.coi ?? 0);
    assert.ok(Math.abs(coi * MOA - p.moa) <= Math.max(0.03, p.moa * 0.003), `${p.name}: ${coi * MOA} contra ${p.moa}`);
    checked++;
  }
  assert.ok(checked > 300);
  // El motor supone un solo caño por arma: ninguno lleva otro colgado.
  const inside = (m, seen = new Set()) => { for (const s of m.slots) for (const id of s.allowed) if (!seen.has(id)) { seen.add(id); inside(data.mods[id], seen); } return seen; };
  for (const m of Object.values(data.mods).filter((x) => x.coi)) assert.ok([...inside(m)].every((id) => !data.mods[id].coi), m.name);
});

test('los modos comparten armas y stats, pero no precios', async () => {
  for (const mode of GAME_MODES.slice(1)) {
    const d = await loadData(mode);
    const price = (x) => JSON.stringify([x.flea, x.offers]);
    let different = 0;
    for (const m of Object.values(d.mods)) {
      const base = data.mods[m.id];
      if (!base) continue;
      if (price(m) !== price(base)) different++;
    }
    assert.ok(different > 500, `${mode}: sólo ${different} precios distintos`);
  }
});

test('la función de cada láser o linterna no contradice su nombre', () => {
  for (const m of Object.values(data.mods).filter((x) => x.tags.includes('tactical'))) {
    if (/flashlight|Scout Light/i.test(m.name)) assert.ok(m.functions.includes('light'), m.name);
    if (/laser/i.test(m.name)) assert.ok(m.functions.includes('laser') || m.functions.includes('irLaser'), m.name);
    if (/\bIR\b/.test(m.name)) assert.ok(m.functions.includes('irLight'), m.name);
  }
});

test('las stats caen justo en la grilla entera del motor', () => {
  for (const m of [...Object.values(data.mods), ...data.weapons]) {
    assert.ok(Math.abs(m.ergo / 0.05 - Math.round(m.ergo / 0.05)) < 1e-6, `ergo ${m.ergo} de ${m.name}`);
    if (m.recoil !== undefined) assert.ok(Math.abs(m.recoil / 0.0005 - Math.round(m.recoil / 0.0005)) < 1e-6, `recoil ${m.recoil} de ${m.name}`);
  }
});

test('la fórmula reproduce la ergo y el recoil de los presets', () => {
  let exact = 0;
  const off = [];
  for (const p of data.presets) {
    const w = byId(p.weapon);
    const calc = (times) => {
      let e = w.ergo, r = 0;
      for (const [id, n] of Object.entries(p.parts)) { e += data.mods[id].ergo * times(n); r += data.mods[id].recoil * times(n); }
      return Math.abs(e - p.ergo) <= 0.051 && Math.abs(w.recoilV * (1 + r) - p.recoilV) <= 0.51 && Math.abs(w.recoilH * (1 + r) - p.recoilH) <= 0.51;
    };
    if (calc((n) => n)) exact++;
    // La API cuenta una sola vez las piezas repetidas; en el juego suman todas.
    else if (!(Object.values(p.parts).some((n) => n > 1) && calc(() => 1))) off.push(p.name);
  }
  assert.deepEqual(off, [], 'presets que la fórmula no explica');
  assert.ok(exact / data.presets.length > 0.9, `${exact} de ${data.presets.length}`);
});

test('las reglas de armado aceptan los presets oficiales', () => {
  const failed = [];
  for (const p of data.presets) {
    const w = byId(p.weapon);
    const left = { ...p.parts };
    // Busca una forma de colgar todas las piezas del preset respetando los slots.
    const fill = (nodes) => {
      if (Object.values(left).every((n) => n === 0)) return true;
      if (!nodes.length) return false;
      const [{ node, slot }, ...rest] = nodes;
      for (const id of slot.allowed) {
        if (!left[id]) continue;
        left[id]--;
        node.slots[slot.id] = { item: id, slots: {} };
        if (fill([...data.mods[id].slots.map((s) => ({ node: node.slots[slot.id], slot: s })), ...rest])) return true;
        delete node.slots[slot.id];
        left[id]++;
      }
      return fill(rest);
    };
    const build = { item: w.id, slots: {} };
    if (!fill(w.slots.map((slot) => ({ node: build, slot }))) || violations(data, build).some((v) => !v.startsWith('falta'))) failed.push([p.name, violations(data, build)]);
  }
  assert.deepEqual(failed, []);
});
