// Piezas que no se pueden vetar porque son la única opción, y qué filtro las deja así.
import { possible } from './optimizer.js';
import { withVariants } from './variants.js';
import { buildProblem, DEFAULTS } from './problem.js';

/** Filtros que limitan qué se puede conseguir. Cada uno: si está puesto y cómo queda aflojado. */
const ACCESS = {
  flea: (o) => o.availability && !o.availability.flea && { availability: { ...o.availability, flea: true } },
  level: (o) => o.availability?.flea && o.availability.level != null && { availability: { ...o.availability, level: null } },
  traders: (o, data) => o.availability && data.traders.some((t) => (o.availability.traders?.[t.id] ?? 0) < t.maxLevel) && { availability: { ...o.availability, traders: Object.fromEntries(data.traders.map((t) => [t.id, t.maxLevel])) } },
  quests: (o) => o.availability && !o.availability.quests && { availability: { ...o.availability, quests: true } },
  barters: (o) => !o.barters && (o.availability || o.pricedOnly || o.budget != null) && { barters: true },
  pricedOnly: (o) => o.pricedOnly && { pricedOnly: false },
  budget: (o) => o.budget != null && { budget: null },
  minErgo: (o) => o.minErgo != null && { minErgo: null },
  maxRecoil: (o) => o.maxRecoil != null && { maxRecoil: null },
  maxMoa: (o) => o.maxMoa != null && { maxMoa: null },
  banned: (o) => o.banned.length > 1 && { banned: o.banned.slice(-1) }, // la última es la que se está probando
  pinned: (o) => o.pinned.length > 0 && { pinned: [] },
};
/** Filtros que dicen qué tiene que llevar el arma. */
const WANTED = {
  optic: (o) => !['any', 'none'].includes(o.optic) && { optic: 'any' },
  sightType: (o) => o.sightType !== 'any' && { sightType: 'any' },
  sight: (o) => o.optic !== 'none' && { optic: 'none', sightType: 'any' },
  second: (o) => o.secondSight && { secondSight: false },
  mountsNeedScope: (o) => o.mountsNeedScope && { mountsNeedScope: false },
  capacity: (o) => o.capacity != null && { capacity: null },
  magazine: (o) => o.magazine && { magazine: false, capacity: null },
  suppressor: (o) => o.suppressor !== 'any' && { suppressor: 'any' },
  tactical: (o) => o.tactical !== 'none' && { tactical: 'none' },
};
const ROLES = ['magazine', 'optic', 'suppressor', 'tactical'];

/**
 * Las piezas de `pieces` que no se pueden vetar porque sin ellas no queda ninguna build, y por qué:
 * { [id]: { access, wanted, together } }
 *   access  filtros de disponibilidad que, aflojando uno solo, dejan otra opción, con un ejemplo
 *   wanted  exigencias que, cambiando una sola, dejan otra opción
 *   together  si ninguno alcanza solo, los que hay que aflojar a la vez
 * Las tres listas vacías: en el juego no hay con qué reemplazarla.
 */
export async function findLocks(data, weaponId, options, pieces) {
  let opt = { ...DEFAULTS, ...options };
  if ((opt.minErgo != null || opt.maxRecoil != null || opt.maxMoa != null) && !await possible(data, weaponId, opt)) opt = { ...opt, minErgo: null, maxRecoil: null, maxMoa: null }; // ya no se cumplía: no es culpa de ninguna pieza
  if (opt.secondSight && !await possible(data, weaponId, opt)) opt = { ...opt, secondSight: false }; // la segunda mira no entraba: la build va sin ella
  // Vetar una pieza fijada también la suelta.
  const without = (o, ids) => ({ ...o, pinned: o.pinned.filter((id) => !withVariants(data, ids).includes(id)), banned: [...o.banned, ...ids] });
  // Se vetan muchas juntas: si igual queda una build, ninguna es única. Si no, se parte el grupo.
  const locked = [];
  const search = async (ids) => {
    if (!ids.length || await possible(data, weaponId, without(opt, ids))) return;
    if (ids.length === 1) { locked.push(ids[0]); return; }
    const half = ids.length >> 1;
    await search(ids.slice(0, half));
    await search(ids.slice(half));
  };
  await search([...new Set(pieces)]);
  const out = {};
  for (const id of locked) out[id] = await explain(data, weaponId, without(opt, [id]), id);
  return out;
}

/** Por qué no hay build con `opt`, que ya trae vetada la pieza. */
async function explain(data, weaponId, opt, piece) {
  const open = (o) => possible(data, weaponId, o);
  const active = (group) => Object.keys(group).filter((id) => group[id](opt, data));
  const relax = (ids) => ids.reduce((o, id) => ({ ...o, ...({ ...ACCESS, ...WANTED })[id](o, data) }), opt);
  const single = async (group) => { const out = []; for (const id of active(group)) if (await open(relax([id]))) out.push(id); return out; };

  const access = [];
  for (const id of await single(ACCESS)) access.push({ id, example: await example(data, weaponId, relax([id]), piece) });
  let wanted = await single(WANTED);
  // "Sin mira" y "sin cargador" son lo último: sólo si no alcanza con aflojar cuál se pide.
  if (wanted.some((id) => id === 'optic' || id === 'sightType')) wanted = wanted.filter((id) => id !== 'sight');
  if (wanted.includes('capacity')) wanted = wanted.filter((id) => id !== 'magazine');

  let together = [];
  if (!access.length) for (const pool of [active(ACCESS), wanted.length ? [] : [...active(ACCESS), ...active(WANTED)]]) {
    if (together.length || pool.length < 2 || !await open(relax(pool))) continue;
    together = pool;
    for (const id of pool) { const rest = together.filter((x) => x !== id); if (await open(relax(rest))) together = rest; }
  }
  return { access, wanted, together };
}

/** Con el filtro aflojado, la pieza más barata que cumple la función de la vetada. */
async function example(data, weaponId, opt, piece) {
  const { tags, category } = data.mods[piece], role = ROLES.find((t) => tags.includes(t));
  const problem = buildProblem(data, weaponId, { ...opt, reduce: false, opticOnTop: false, secondSight: false });
  // Si es algo pedido (tal aumento, silenciador…), sirven sólo las que cumplen el pedido.
  const asked = problem.requirements.find((r) => r.tag === role)?.items;
  const price = (id) => problem.offer(id)?.price ?? Infinity;
  const options = (asked ?? problem.items.filter((id) => (role ? data.mods[id].tags.includes(role) : data.mods[id].category === category)))
    .filter((id) => !opt.pinned.includes(id)).sort((a, b) => price(a) - price(b) || a.localeCompare(b));
  for (const id of options.slice(0, 15)) {
    if (await possible(data, weaponId, { ...opt, pinned: [...opt.pinned, id] })) return { id, name: data.mods[id].name, offer: problem.offer(id) };
  }
  return null;
}
