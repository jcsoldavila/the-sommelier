// What the page needs to know up front: weapons, traders, sights and names. Built once, when the site is generated.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { GAME_MODES, loadData } from './core/load.js';
import { variantsOf } from './core/variants.js';
import { reachable } from './core/problem.js';
import { presetBuild } from './core/fallback.js';
import { statsOf } from './core/evaluate.js';

/** Factory MOA with the same formula as the builds (tarkov.dev does not subtract the corrections). */
const factoryMoa = (data, w, preset) => {
  const build = presetBuild(data, w, preset);
  return build && statsOf(data, build).moa;
};

const summary = (data, guide) => {
  // Sights and devices go once per mode; each weapon keeps the positions of its own.
  const catalog = (tag) => {
    const list = Object.values(data.mods).filter((m) => m.tags.includes(tag)).sort((a, b) => a.name.localeCompare(b.name));
    const index = new Map(list.map((m, i) => [m.id, i]));
    return { list, of: (fits) => fits.filter((m) => index.has(m.id)).map((m) => index.get(m.id)).sort((a, b) => a - b) };
  };
  const sights = catalog('optic'), tacticals = catalog('tactical');
  const shown = (m) => ({ id: m.id, name: m.name, short: m.short, ergo: m.ergo, weight: m.weight, offers: m.offers, barters: m.barters, flea: m.flea, fleaLevel: m.fleaLevel, fleaLast: m.fleaLast, fleaAt: m.fleaAt });
  return {
  fetchedAt: data.fetchedAt, checkedAt: Object.values(data.mods).reduce((max, m) => Math.max(max, m.fleaAt ?? 0), 0), traders: data.traders, fleaMinLevel: data.fleaMinLevel,
  // The character levels at which the flea market unlocks something we use.
  fleaLevels: [...new Set([data.fleaMinLevel, ...[data.mods, data.weapons, data.presets].flatMap((l) => Object.values(l)).filter((x) => x.flea != null).map((x) => x.fleaLevel)])].sort((a, b) => a - b),
  sights: sights.list.map((m) => ({ ...shown(m), zoom: m.zoom, type: m.sightType })),
  tacticals: tacticals.list.map((m) => ({ ...shown(m), functions: m.functions, laser: m.laser })),
  weapons: data.weapons.map((w) => {
    const fits = reachable(data, w);
    const preset = data.presets.find((p) => p.id === w.defaultPreset) ?? data.presets.find((p) => p.weapon === w.id && p.isDefault);
    return {
      id: w.id, name: w.name, nameEs: w.nameEs, short: w.short, category: w.category, moa: guide[w.id] ?? null, caliber: w.caliber, ammo: w.ammo?.short ?? null, ergo: w.ergo, recoilV: w.recoilV, recoilH: w.recoilH,
      capacities: [...new Set(fits.filter((m) => m.tags.includes('magazine')).map((m) => m.capacity))].sort((a, b) => a - b),
      sights: sights.of(fits), tacticals: tacticals.of(fits),
      // Capacity of the factory magazine: the one asked for by default.
      magazine: Math.max(0, ...Object.keys(preset?.parts ?? {}).filter((id) => data.mods[id].tags.includes('magazine')).map((id) => data.mods[id].capacity ?? 0)),
      image: preset?.id ?? w.id, preset: preset ? { ergo: preset.ergo, recoilV: preset.recoilV, recoilH: preset.recoilH, moa: factoryMoa(data, w, preset) } : null,
    };
  }),
  };
};

export async function buildMeta() {
  // Factory MOA and the best possible one for each weapon. Without the file the app still works, without the guide.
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
