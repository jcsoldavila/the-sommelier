// Cuando los filtros no dejan armar nada, igual hay algo para mostrar: la build que
// más se acerca al límite pedido o, si ni eso, el arma tal como viene de fábrica.
import { optimize, describe, possible, bestMoa, noteSight } from './optimizer.js';
import { DEFAULTS, reachable, weaponOffer } from './problem.js';

export const factoryPreset = (data, weapon) => data.presets.find((p) => p.id === weapon.defaultPreset) ??
  data.presets.find((p) => p.weapon === weapon.id && p.isDefault) ?? null;

/** Cuelga las piezas del preset en los slots del arma. */
export function presetBuild(data, weapon, preset) {
  const left = { ...preset.parts };
  const open = (node, item) => item.slots.map((slot) => ({ node, slot }));
  const fill = (pending) => {
    if (Object.values(left).every((n) => n === 0)) return true;
    if (!pending.length) return false;
    const [{ node, slot }, ...rest] = pending;
    for (const id of slot.allowed) {
      if (!left[id]) continue;
      left[id]--;
      node.slots[slot.id] = { item: id, slots: {} };
      if (fill([...open(node.slots[slot.id], data.mods[id]), ...rest])) return true;
      delete node.slots[slot.id];
      left[id]++;
    }
    return fill(rest);
  };
  const build = { item: weapon.id, slots: {} };
  return fill(open(build, weapon)) ? build : null;
}

export function factoryResult(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  const weapon = data.weapons.find((w) => w.id === weaponId);
  const preset = weapon && factoryPreset(data, weapon);
  const build = preset && presetBuild(data, weapon, preset);
  if (!build) return null;
  // Se compra armada: las piezas ya vienen en el precio.
  const offered = weaponOffer(data, weapon, opt.availability, opt.barters), gun = offered?.preset === preset.id ? offered : weaponOffer({ ...data, presets: [preset] }, { ...weapon, offers: [], barters: [], flea: null }, null, opt.barters);
  if (gun && gun !== offered) gun.restricted = true;
  return describe({ data, weapon, opt, gun, warnings: [], offer: () => ({ source: 'included', price: 0 }) }, build);
}

/** Si lo que impide armarla son los vetos, un grupo mínimo de piezas que alcanza con dejar de vetar. */
async function blockingVetoes(data, weaponId, options) {
  const fits = new Set(reachable(data, data.weapons.find((w) => w.id === weaponId)).map((m) => m.id));
  const banned = (options.banned ?? []).filter((id) => fits.has(id));
  const works = (lifted) => possible(data, weaponId, { ...options, minErgo: null, maxRecoil: null, maxMoa: null, keep: null, secondSight: false, banned: banned.filter((id) => !lifted.includes(id)) });
  let lifted = banned;
  if (!lifted.length || !await works(lifted)) return [];
  // Vuelve a vetar de a grupos cada vez más chicos, mientras se siga pudiendo.
  for (let size = Math.ceil(lifted.length / 2); ; size = Math.ceil(size / 2)) {
    for (let i = 0; i < lifted.length;) {
      const fewer = lifted.toSpliced(i, size);
      if (fewer.length && await works(fewer)) lifted = fewer; else i += size;
    }
    if (size === 1) return lifted.map((id) => ({ id, name: data.mods[id].name }));
  }
}

/** Como `optimize`, pero si no hay build posible devuelve lo más cercano y el motivo en `fallback`. */
export async function bestEffort(data, weaponId, options = {}) {
  try { return await optimize(data, weaponId, options); } catch (error) {
    if (error.code !== 'infeasible') throw error;
    const reason = error.message;
    if (options.maxMoa != null) {
      // El techo de MOA no se alcanza ni sin los otros límites: la mejor build con el MOA más bajo posible.
      const free = { ...options, minErgo: null, maxRecoil: null, keep: null }, moa = await bestMoa(data, weaponId, free);
      if (moa > options.maxMoa) return { ...await optimize(data, weaponId, { ...free, maxMoa: moa }), fallback: { kind: 'closest', reason } };
    }
    if (options.minErgo != null || options.maxRecoil != null) {
      try {
        const mode = options.minErgo != null ? 'ergo' : 'recoil';
        const closest = await optimize(data, weaponId, { ...options, minErgo: null, maxRecoil: null, mode, ergoCap: false, keep: null, opticOnTop: false, secondSight: false }); // lo más cerca que llega el arma, con la mira donde sea
        return { ...noteSight(data, closest, options), fallback: { kind: 'closest', reason } };
      } catch (e) { if (e.code !== 'infeasible') throw e; }
    }
    const factory = factoryResult(data, weaponId, options);
    if (!factory) throw error;
    return { ...factory, fallback: { kind: 'factory', reason, vetoes: await blockingVetoes(data, weaponId, options) } };
  }
}
