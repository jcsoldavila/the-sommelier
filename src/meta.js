// Lo que la página necesita saber de entrada: armas, comerciantes, miras y nombres. Se arma una vez, al generar el sitio.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { GAME_MODES, loadData } from './core/load.js';
import { variantsOf } from './core/variants.js';
import { reachable } from './core/problem.js';
import { presetBuild } from './core/fallback.js';
import { statsOf } from './core/evaluate.js';

/** El MOA de fábrica con la misma cuenta que las builds (tarkov.dev no resta las correcciones). */
const factoryMoa = (data, w, preset) => {
  const build = presetBuild(data, w, preset);
  return build && statsOf(data, build).moa;
};

const summary = (data, guide) => {
  // Miras y dispositivos van una vez por modo; cada arma guarda las posiciones de los suyos.
  const catalog = (tag) => {
    const list = Object.values(data.mods).filter((m) => m.tags.includes(tag)).sort((a, b) => a.name.localeCompare(b.name));
    const index = new Map(list.map((m, i) => [m.id, i]));
    return { list, of: (fits) => fits.filter((m) => index.has(m.id)).map((m) => index.get(m.id)).sort((a, b) => a - b) };
  };
  const sights = catalog('optic'), tacticals = catalog('tactical');
  const shown = (m) => ({ id: m.id, name: m.name, short: m.short, ergo: m.ergo, weight: m.weight, offers: m.offers, barters: m.barters, flea: m.flea, fleaLevel: m.fleaLevel, fleaLast: m.fleaLast, fleaAt: m.fleaAt });
  return {
  fetchedAt: data.fetchedAt, checkedAt: Object.values(data.mods).reduce((max, m) => Math.max(max, m.fleaAt ?? 0), 0), traders: data.traders, fleaMinLevel: data.fleaMinLevel,
  sights: sights.list.map((m) => ({ ...shown(m), zoom: m.zoom, type: m.sightType })),
  tacticals: tacticals.list.map((m) => ({ ...shown(m), functions: m.functions, laser: m.laser })),
  weapons: data.weapons.map((w) => {
    const fits = reachable(data, w);
    const preset = data.presets.find((p) => p.id === w.defaultPreset) ?? data.presets.find((p) => p.weapon === w.id && p.isDefault);
    return {
      id: w.id, name: w.name, nameEs: w.nameEs, short: w.short, category: w.category, moa: guide[w.id] ?? null, caliber: w.caliber, ammo: w.ammo?.short ?? null, ergo: w.ergo, recoilV: w.recoilV, recoilH: w.recoilH,
      capacities: [...new Set(fits.filter((m) => m.tags.includes('magazine')).map((m) => m.capacity))].sort((a, b) => a - b),
      sights: sights.of(fits), tacticals: tacticals.of(fits),
      // Capacidad del cargador de fábrica: es la que se pide por defecto.
      magazine: Math.max(0, ...Object.keys(preset?.parts ?? {}).filter((id) => data.mods[id].tags.includes('magazine')).map((id) => data.mods[id].capacity ?? 0)),
      image: preset?.id ?? w.id, preset: preset ? { ergo: preset.ergo, recoilV: preset.recoilV, recoilH: preset.recoilH, moa: factoryMoa(data, w, preset) } : null,
    };
  }),
  };
};

export async function buildMeta() {
  // MOA de fábrica y el mejor posible de cada arma. Sin el archivo la app anda igual, sin la guía.
  const guide = await readFile(new URL('../data/moa.json', import.meta.url), 'utf8').then(JSON.parse, () => ({}));
  const modes = {}, names = {}, fullNames = {}, kinds = {}, variants = {}, hash = createHash('sha256');
  for (const mode of GAME_MODES) {
    const data = await loadData(mode);
    hash.update(JSON.stringify(data));
    modes[mode] = summary(data, guide);
    Object.assign(variants, Object.fromEntries(variantsOf(data)));
    for (const m of Object.values(data.mods)) { names[m.id] = m.short; fullNames[m.id] = m.name; kinds[m.id] = m.category; }
  }
  return { version: hash.digest('hex').slice(0, 12), modes, names, fullNames, kinds, variants };
}
