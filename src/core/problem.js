// Traduce "arma + filtros" a un problema concreto: qué piezas están en juego,
// cuánto cuestan y qué restricciones hay que cumplir.
import { withVariants } from './variants.js';
import { dropDominated, conflictCliques } from './reduce.js';
import { moaScale } from './evaluate.js';
import { sightRule, isRedDot } from './sight.js';

/**
 * Qué mira se pide. `optic` puede ser 'none', 'any', 'magnified', 'zoom:1-4' (esa
 * combinación exacta de aumentos) o el id de una mira. Salvo en los dos primeros, las
 * demás miras quedan afuera, salvo que la pedida sólo se pueda montar sobre otra.
 */
const isExactOptic = (optic) => !['none', 'any'].includes(optic);
/** `tactical` puede ser 'none', 'any', 'has:light-laser' (al menos esas funciones), 'with:light-laser' (sólo esas) o el id de un dispositivo. */
const functionsIn = (wanted) => wanted.slice(wanted.indexOf(':') + 1).split('-').filter(Boolean);
const fitsTactical = (m, wanted) => m.tags.includes('tactical') && (wanted === 'any' || (wanted.startsWith('has:') ? functionsIn(wanted).every((f) => m.functions?.includes(f)) : wanted.startsWith('with:') ? m.functions?.join('-') === wanted.slice(5) : m.id === wanted));
const FUNCTION_NAMES = { light: 'linterna', laser: 'láser', irLight: 'linterna infrarroja', irLaser: 'láser infrarrojo' };
const fitsZoom = (m, optic) => (['none', 'any'].includes(optic) ? true : optic === 'magnified' ? m.tags.includes('magnified') : optic.startsWith('zoom:') ? m.zoom?.join('-') === optic.slice(5) : m.id === optic);
/** El tipo (térmica, nocturna…) se combina con el aumento; una mira elegida por id manda sobre el tipo. */
const fitsOptic = (m, { optic, sightType }) => fitsZoom(m, optic) && (sightType === 'any' || m.id === optic || m.sightType === sightType);
/** La segunda mira se pide junto a una con aumento. */
export const wantsSecond = (data, { secondSight, optic }) => Boolean(secondSight) && (optic === 'magnified' || Math.max(...(optic.startsWith('zoom:') ? optic.slice(5).split('-').map(Number) : data.mods[optic]?.zoom ?? [0])) > 1);
const SIGHT_TYPES = { normal: ' normal', thermal: ' térmica', night: ' de visión nocturna' };

export const DEFAULTS = {
  mode: 'balanced',        // 'ergo' | 'recoil' | 'balanced'
  weight: 0.5,             // sólo en 'balanced': 0 = todo recoil, 1 = todo ergo
  mountsNeedScope: true,   // un montaje para miras con aumento sólo se usa con una puesta, no como base de un punto rojo
  opticOnTop: true,        // la mira va sobre el dustcover o receptor, no sobre el cañón ni el guardamanos (`optimize` lo afloja si no hay otra forma)
  secondSight: false,      // además de una mira con aumento, un punto rojo u holográfica; ése puede ir adelante si es de costado
  ergoCap: true,           // la ergo por encima de 100 no cuenta como mejora
  minErgo: null,           // piso de ergonomía
  maxRecoil: null,         // techo de recoil vertical, tal como se muestra (redondeado)
  maxMoa: null,            // techo de MOA, tal como se muestra (dos decimales)
  magazine: true,          // exigir cargador
  capacity: null,          // balas exactas del cargador
  optic: 'any',            // 'none' | 'any' | 'magnified' | 'zoom:1-4' | id de una mira
  sightType: 'any',        // 'any' | 'normal' | 'thermal' | 'night'
  suppressor: 'any',       // 'any' (indiferente) | 'yes' | 'no'
  tactical: 'none',        // láser o linterna: 'none' | 'any' | 'has:light-laser' | 'with:light-laser' | id de un dispositivo
  budget: null,            // RUB, arma incluida salvo con `hasWeapon`
  hasWeapon: false,        // ya tenés el arma: su precio no se suma ni sale del presupuesto
  barters: false,          // contar también los trueques, a lo que cuestan las cosas que piden
  pricedOnly: false,       // sólo piezas que se puedan comprar con dinero
  availability: null,      // null = todo; o { flea, level (de personaje, para el mercado; null = cualquiera), quests, traders: { [id]: nivel } }
  banned: [],
  pinned: [],
  keep: null,              // piezas de un arma ya armada, [{ id, parent, slot }]: se cambia lo menos posible
};
/** Tipo de lugar: "mod_tactical_001" y "mod_tactical_002" son lo mismo. */
export const kindOf = (slotName) => slotName.replace(/_?\d+$/, '');
export const ERGO_CAP = 100;

/** Ergo que cuenta: el juego trata cualquier suma negativa como 0. */
export const usefulErgo = (ergo, capped) => Math.max(0, capped ? Math.min(ergo, ERGO_CAP) : ergo);

export class BuildError extends Error {
  constructor(code, message) { super(message); this.name = 'BuildError'; this.code = code; }
}

/** Oferta más barata accesible con la disponibilidad dada, o null. */
export function bestOffer(item, availability, barters = false) {
  let best = null;
  for (const [source, list] of [['trader', item.offers], ['barter', (barters && item.barters) || []]]) for (const o of list) {
    if (availability) {
      if ((availability.traders?.[o.trader] ?? 0) < o.level) continue;
      if (o.quest && !availability.quests) continue;
    }
    if (!best || o.price < best.price) best = { source, ...o };
  }
  if (item.flea != null && (!availability || (availability.flea && (availability.level ?? Infinity) >= (item.fleaLevel ?? 0))) && (!best || item.flea < best.price)) {
    best = { source: 'flea', price: item.flea, at: item.fleaAt, minLevel: item.fleaLevel };
  }
  return best;
}

/** Lo que hay que pagar por el arma en sí. Con una ya armada (`keep`) tampoco hay que comprarla. */
export const gunPrice = ({ opt, gun }) => (opt.hasWeapon || opt.keep ? 0 : gun?.price ?? 0);

/**
 * Qué arma hay que comprar. La de fábrica, entera, aunque sobren piezas: el precio de mercado del arma sola casi
 * nunca es algo que se pueda comprar así. Si no se vende, otra versión armada; y como último recurso, el arma sola.
 * `restricted`: con esa disponibilidad no se consigue. `bare`: un comerciante la vende sin piezas por menos.
 */
export function weaponOffer(data, weapon, availability, barters = false) {
  const isFactory = (p) => (data.presets.some((q) => q.id === weapon.defaultPreset) ? p.id === weapon.defaultPreset : p.isDefault);
  const own = data.presets.filter((p) => p.weapon === weapon.id), groups = [own.filter(isFactory), own.filter((p) => !isFactory(p)), [weapon]];
  const pick = (av) => {
    for (const group of groups) {
      const [found] = group.map((x) => ({ x, o: bestOffer(x, av, barters) })).filter(({ o }) => o).sort((a, b) => a.o.price - b.o.price);
      if (found) return { ...found.o, ...(found.x === weapon ? {} : { built: true, preset: found.x.id, name: found.x.name, includes: Object.values(found.x.parts).reduce((a, b) => a + b, 0) }) };
    }
    return null;
  };
  const allowed = pick(availability), gun = allowed ?? (availability ? pick(null) : null);
  if (!gun) return null;
  const alone = gun.built && bestOffer({ ...weapon, flea: null }, availability, barters);
  return { ...gun, restricted: !allowed, ...(alone && alone.price < gun.price ? { bare: alone } : {}) };
}

/** Las piezas que ya vienen con el arma (con repetidas): no se vuelven a pagar, y se pueden usar aunque no se vendan sueltas. */
function includedIn(data, weapon, opt, gun) {
  if (opt.keep || (gun && !gun.preset)) return [];
  const whole = data.presets.find((p) => p.id === (gun?.preset ?? weapon.defaultPreset));
  return Object.entries(whole?.parts ?? {}).flatMap(([id, count]) => Array(count).fill(id));
}

/** ¿Es el lugar de la mira en un montaje que sólo acepta miras con aumento (anillas, bases)? */
export const forScope = (data, owner, slot) => {
  if (owner.category !== 'Mount') return false;
  const fits = slot.allowed.map((id) => data.mods[id]).filter(Boolean);
  return fits.length > 0 && fits.every((m) => m.tags.includes('optic') && m.zoom && Math.max(...m.zoom) > 1);
};

// Filtrar y descartar piezas es lo que más tarda, y no depende del objetivo ni de los límites:
// se guarda para que mover la barra no lo repita.
const preparedCache = new WeakMap();
const MAX_PREPARED = 24;

/** El problema a resolver: qué piezas pueden ir en cada slot del arma, y qué se le exige. */
export function buildProblem(data, weaponId, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  if (!preparedCache.has(data)) preparedCache.set(data, new Map());
  const cache = preparedCache.get(data);
  const { mode, weight, minErgo, maxRecoil, ergoCap, engine, budget, hasWeapon, ...filters } = opt;
  const key = JSON.stringify([weaponId, budget != null, filters]);
  const prepared = cache.get(key) ?? prepare(data, weaponId, opt);
  cache.delete(key); // vuelve a entrar al final: se va primero lo que hace más que no se usa
  cache.set(key, prepared);
  if (cache.size > MAX_PREPARED) cache.delete(cache.keys().next().value);
  return prepared(opt);
}

/** Devuelve una función que arma el problema con otro objetivo u otros límites, sin repetir los filtros. */
function prepare(data, weaponId, opt) {
  const weapon = data.weapons.find((w) => w.id === weaponId);
  if (!weapon) throw new BuildError('unknown_weapon', 'No existe esa arma.');

  const pinned = new Set(opt.pinned);
  // Vetar una pieza la veta en todos sus colores, salvo el que esté fijado a mano.
  const banned = new Set([...opt.banned, ...withVariants(data, opt.banned).filter((id) => !pinned.has(id))]);
  const offerCache = new Map();
  const offer = (id) => {
    if (!offerCache.has(id)) offerCache.set(id, bestOffer(data.mods[id], opt.availability, opt.barters));
    return offerCache.get(id);
  };
  const isOptic = (m) => m.tags.includes('optic');
  const exact = isExactOptic(opt.optic) || opt.sightType !== 'any';
  // Algunas miras van montadas sobre otra (el punto rojo de la G36 sobre su óptica).
  const stacked = exact && !walk(data, weapon, (m) => !isOptic(m) || fitsOptic(m, opt)).some((m) => isOptic(m));
  const isSecond = wantsSecond(data, opt) ? (m) => isRedDot(m) && !fitsOptic(m, opt) : null;
  const needs = [opt.magazine && 'magazine', opt.optic !== 'none' && 'optic', isSecond && 'second',
    opt.suppressor === 'yes' && 'suppressor', opt.tactical !== 'none' && 'tactical'].filter(Boolean);
  const meets = (id, need) => (need === 'tactical' ? fitsTactical(data.mods[id], opt.tactical) : need === 'second' ? isSecond(data.mods[id]) : need === 'optic' && exact ? isOptic(data.mods[id]) && fitsOptic(data.mods[id], opt) : data.mods[id].tags.includes(need));
  // Una sola mira por arma: si no, algunas builds llevarían dos por un punto de ergo.
  // Fijar a mano una segunda (por ejemplo, un punto rojo lateral) levanta la regla.
  const byHand = opt.pinned.filter((id) => data.mods[id] && isOptic(data.mods[id]));
  const extra = byHand.filter((id) => isSecond?.(data.mods[id])), main = byHand.filter((id) => !extra.includes(id));
  const single = opt.optic !== 'none' && !stacked && main.every((id) => !exact || fitsOptic(data.mods[id], opt)) && main.length < 2;
  // Lo que ya tenés no hay que conseguirlo: vale aunque hoy no se venda.
  const owned = new Set((opt.keep ?? []).map((p) => p.id));
  const gun = weaponOffer(data, weapon, opt.availability, opt.barters), included = includedIn(data, weapon, opt, gun);
  const obtainable = (id) => !(opt.availability || opt.pricedOnly || opt.budget != null) || Boolean(offer(id));
  // Las que no se consiguen sueltas: sólo hay las que trae el arma.
  const limited = new Set(included.filter((id) => !obtainable(id)));
  const allowed = (id) => {
    const m = data.mods[id];
    if (!m || banned.has(id)) return false;
    if (m.conflicts.includes(weapon.id) || weapon.conflicts.includes(id)) return false;
    if (!obtainable(id) && !owned.has(id) && !limited.has(id)) return false;
    if (opt.suppressor === 'no' && m.tags.includes('suppressor')) return false;
    if (opt.capacity != null && m.tags.includes('magazine') && m.capacity !== opt.capacity) return false;
    if (exact && !stacked && isOptic(m) && !fitsOptic(m, opt) && !isSecond?.(m) && !pinned.has(id)) return false;
    return true;
  };

  // Recorrido con memo: una pieza sirve si está permitida y todos sus slots
  // obligatorios se pueden llenar con piezas que también sirven.
  const viable = new Map(), misplaced = opt.opticOnTop ? sightRule(data, weapon, opt.opticOnTop, isSecond) : () => false;
  const slotsById = new Map();
  const prune = (owner) => owner.slots.map((s) => {
    const key = `${owner.id}/${s.id}`;
    const slot = { key, id: s.id, name: s.name, owner: owner.id, required: s.required || (opt.mountsNeedScope && !pinned.has(owner.id) && forScope(data, owner, s)), allowed: s.allowed.filter((id) => isViable(id) && !misplaced(owner.id, id)) };
    slotsById.set(key, slot);
    return slot;
  });
  function isViable(id) {
    if (viable.has(id)) return viable.get(id);
    let ok = allowed(id);
    if (ok) ok = prune(data.mods[id]).every((s) => !s.required || s.allowed.length > 0);
    viable.set(id, ok);
    return ok;
  }
  /** Si lo que falta está en el mercado pero pide más nivel, desde cuál se consigue. */
  const unlocks = (ids) => {
    const { flea, level } = opt.availability ?? {};
    if (!flea || level == null) return '';
    const from = Math.min(...ids.filter((id) => !banned.has(id) && data.mods[id]?.flea != null).map((id) => data.mods[id].fleaLevel));
    return from > level && from < Infinity ? ` En el mercado se desbloquea al nivel ${from}, y el tuyo es ${level}.` : '';
  };
  const rootSlots = prune(weapon);
  const stuck = rootSlots.find((s) => s.required && !s.allowed.length);
  if (stuck) {
    const why = [opt.availability && 'subí el nivel de tus comerciantes o habilitá el mercado', opt.availability?.flea && opt.availability.level != null && 'revisá tu nivel de personaje', opt.pricedOnly && 'destildá "Sólo piezas con precio"',
      opt.budget != null && 'sacá el presupuesto', opt.banned.length && 'quitá alguna pieza vetada'].filter(Boolean);
    throw new BuildError('infeasible', `El arma necesita sí o sí una pieza en "${stuck.name}" y con tus filtros no se consigue ninguna.${unlocks(weapon.slots.find((s) => s.id === stuck.id).allowed)}${why.length ? ` Probá con esto: ${why.join('; ')}.` : ''}`);
  }

  // `original` conserva la lista sin reducir, para comparar slots equivalentes.
  for (const s of slotsById.values()) s.original = s.allowed;

  // Orden topológico (padres antes que hijos) y slots realmente alcanzables.
  const slotsIn = (byId) => {
    const own = new Map();
    return (id) => {
      if (!own.has(id)) own.set(id, (id === weapon.id ? weapon : data.mods[id]).slots.map((s) => byId.get(`${id}/${s.id}`)));
      return own.get(id);
    };
  };
  const topological = (ownSlots) => {
    const order = [];
    const seen = new Set();
    (function visit(id) {
      seen.add(id);
      for (const s of ownSlots(id)) for (const c of s.allowed) if (!seen.has(c)) visit(c);
      order.push(id);
    })(weapon.id);
    return order.reverse();
  };
  const aim = opt.maxMoa == null ? null : aimFor(data, weapon, opt.maxMoa);
  /** Saca lo que sobra de esos slots (los modifica) y deduce todo lo demás. */
  const reduce = (byId) => {
    const ownSlots = slotsIn(byId);
    let order = topological(ownSlots);
    // Al sacar piezas desaparecen conflictos, y eso deja sacar otras: se repite.
    for (let before = Infinity; opt.reduce !== false && order.length < before;) {
      before = order.length;
      const all = order.flatMap(ownSlots);
      const kept = dropDominated({
        mods: data.mods, slots: all, slotsOf: ownSlots, pinned: new Set([...pinned, ...owned, ...(opt.ignorePrice ? limited : included)]), kindOf: (s) => (opt.keep ? kindOf(s.name) : ''), inPlay: new Set(order.slice(1)),
        priceOf: (id) => (limited.has(id) ? Infinity : opt.ignorePrice ? 0 : offer(id)?.price ?? Infinity), // Lo que sólo desempata no importa cuando se buscan ergo y recoil.
        secondary: (id) => { const m = data.mods[id]; return opt.ignorePrice || opt.onlyStats ? [] : [m.coi ?? 0, m.coi ? 1 : 0, m.coi ? 0 : 1, -(m.accuracy ?? 0), m.burn ?? 1, m.heat ?? 1, -(m.cooling ?? 1), m.load ?? 0, m.check ?? 0, m.jam ?? 0, m.weight]; }, // todas: menos es mejor (con y sin caño no se comparan)
        needsMet: (id) => needs.filter((n) => meets(id, n)), takesTurn: (id) => (single || isSecond) && isOptic(data.mods[id]), aim,
      });
      all.forEach((s, i) => { s.allowed = kept[i]; });
      order = topological(ownSlots);
    }
    return { byId, ownSlots, ...derive(order, ownSlots) };
  };

  /** Todo lo que se deduce de las opciones que quedan en cada slot. */
  const derive = (order, ownSlots) => {
    const items = order.filter((id) => id !== weapon.id);
    const inPlay = new Set(items);
    const slots = order.flatMap(ownSlots).filter((s) => s.allowed.length);

    // Máximo de copias de cada pieza que pueden convivir: en cada slot va una sola
    // opción, así que se toma el máximo entre opciones y se suma entre slots.
    // Cuanto más ajustada la cota, más rápido prueba el óptimo el solver.
    const index = new Map(order.map((id, i) => [id, i]));
    const copies = new Map();
    for (let i = order.length - 1; i >= 0; i--) {
      const total = new Uint16Array(order.length);
      for (const s of ownSlots(order[i])) {
        const best = new Uint16Array(order.length);
        for (const c of s.allowed) {
          const sub = copies.get(c);
          for (let k = i + 1; k < sub.length; k++) if (sub[k] > best[k]) best[k] = sub[k];
        }
        for (let k = i + 1; k < best.length; k++) total[k] += best[k];
      }
      total[i] = 1;
      copies.set(order[i], total);
    }
    const maxCount = new Map(order.map((id) => [id, copies.get(weapon.id)[index.get(id)]]));

    const conflicts = [];
    const known = new Set();
    for (const a of items) {
      for (const b of data.mods[a].conflicts) {
        if (a === b || !inPlay.has(b)) continue;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (!known.has(key)) { known.add(key); conflicts.push(a < b ? [a, b] : [b, a]); }
      }
    }
    const cliques = conflictCliques({ order, slotsOf: ownSlots, conflicts });
    const slotBlocks = []; // la pieza `item` anula el slot `slot`
    for (const a of items) {
      for (const sid of data.mods[a].blocksSlots) for (const s of slots) if (s.id === sid) slotBlocks.push({ item: a, slot: s });
    }
    return { order, items, inPlay, slots, maxCount, conflicts, cliques, slotBlocks };
  };
  const candidates = topological(slotsIn(slotsById)).length - 1;
  const d = reduce(slotsById);

  // Exigencias "al menos una pieza de este tipo". Si el arma no la admite ni
  // siquiera sin filtros (una mira en un arma sin rieles) se avisa y se sigue.
  const warnings = [];
  const requirements = [];
  const ask = (tag, label) => {
    const options = d.items.filter((id) => meets(id, tag));
    if (options.length) requirements.push({ tag, label, items: options, once: tag === 'optic' ? single : tag === 'second' && extra.length < 2 });
    else if (tag === 'optic' && opt.optic === 'magnified' ? reachable(data, weapon).some((m) => fitsOptic(m, opt)) : reachable(data, weapon).some((m) => m.tags.includes(tag))) throw new BuildError('infeasible', `Con estos filtros no hay ninguna pieza disponible para: ${label}.${unlocks(reachable(data, weapon).map((m) => m.id).filter((id) => meets(id, tag)))}`);
    else if (tag === 'second') throw new BuildError('infeasible', `Con esta arma y estos filtros no hay lugar para: ${label}.`);
    else warnings.push(`Esta arma no admite ${label}; se ignora esa exigencia.`);
  };
  if (opt.magazine) ask('magazine', opt.capacity == null ? 'cargador' : `cargador de ${opt.capacity} balas`);
  const type = SIGHT_TYPES[opt.sightType] ?? '';
  if (opt.optic === 'any') ask('optic', type ? `mira${type}` : 'mira óptica');
  else if (opt.optic === 'magnified') ask('optic', `mira${type} con aumento`);
  else if (opt.optic !== 'none') {
    const zoom = opt.optic.startsWith('zoom:');
    const name = zoom ? `mira${type} de ${opt.optic.slice(5).split('-').map((z) => `${z.replace('.', ',')}x`).join(' / ')}` : data.mods[opt.optic]?.name ?? 'mira elegida';
    if (!d.items.some((id) => meets(id, 'optic'))) throw new BuildError('infeasible', `Con esta arma y estos filtros no se puede usar: ${name}.`);
    ask('optic', name);
  }
  if (isSecond) ask('second', 'punto rojo u holográfica como segunda mira');
  if (opt.suppressor === 'yes') ask('suppressor', 'silenciador');
  if (opt.tactical !== 'none') {
    ask('tactical', ['any', 'has:'].includes(opt.tactical) ? 'láser o linterna' : /^(has|with):/.test(opt.tactical)
      ? `dispositivo con ${functionsIn(opt.tactical).map((f) => FUNCTION_NAMES[f]).join(' + ')}${opt.tactical.startsWith('with:') ? ', sin otras funciones' : ''}` : data.mods[opt.tactical]?.name ?? 'láser elegido');
  }
  for (const id of pinned) {
    if (!d.inPlay.has(id)) throw new BuildError('infeasible', `La pieza fijada "${data.mods[id]?.name ?? id}" no se puede usar con estos filtros.`);
  }

  return (current) => {
    const problem = {
      data, weapon, opt: current, candidates, requirements, pinned: [...pinned], obtainable, offer, gun, included, limited, warnings, aim, ...d,
      /** Deja en cada slot sólo las piezas indicadas. Trabaja sobre una copia: lo preparado se vuelve a usar. */
      restrict(keep) {
        // De las hojas al arma: sin nada para un lugar obligatorio, la pieza que lo tiene tampoco sirve.
        const copy = new Map(problem.byId), unusable = new Set();
        for (const owner of [...problem.order].reverse()) for (const s of problem.ownSlots(owner)) {
          const allowed = s.allowed.filter((c) => !unusable.has(c) && (!keep.has(s) || keep.get(s).has(c)));
          copy.set(s.key, { ...s, allowed });
          if (s.required && !allowed.length) unusable.add(owner);
        }
        problem.stuck = unusable.has(weapon.id); // no queda ninguna build
        const less = reduce(copy);
        Object.assign(problem, less, { requirements: requirements.map((r) => ({ ...r, items: r.items.filter((id) => less.inPlay.has(id)) })) });
      },
    };
    return problem;
  };
}

/**
 * El techo de MOA como suma. MOA = dispersión × (1 − precisión), y la dispersión es la del caño o, si no
 * lleva, la del arma. Para cumplir el techo, cada dispersión necesita cierta precisión (en centésimas).
 * El arma arranca debiendo la suya; un caño cancela esa deuda y pone la propia; el resto suma su precisión.
 * La build cumple si el total no queda por debajo de 0.
 */
function aimFor(data, weapon, maxMoa) {
  const needs = (coi) => (coi ? Math.ceil(100 * (1 - (maxMoa + 0.00499) / (coi * moaScale(weapon))) - 1e-6) : -1e6); // sin dispersión no hay nada que cumplir
  const own = needs(weapon.coi);
  return (id) => {
    if (id === weapon.id) return -own;
    const { coi, accuracy = 0 } = data.mods[id];
    return Math.round(accuracy * 100) + (coi ? own - needs(coi) : 0);
  };
}

/** Piezas a las que se llega desde el arma pasando sólo por las que cumplen `ok`. */
function walk(data, weapon, ok = () => true) {
  const banned = new Set(weapon.conflicts);
  const seen = new Set();
  const stack = weapon.slots.flatMap((s) => s.allowed);
  while (stack.length) {
    const id = stack.pop();
    const m = data.mods[id];
    if (seen.has(id) || banned.has(id) || m.conflicts.includes(weapon.id) || !ok(m)) continue;
    seen.add(id);
    stack.push(...m.slots.flatMap((s) => s.allowed));
  }
  return [...seen].map((id) => data.mods[id]);
}

const reachCache = new WeakMap();
/** Piezas que se le pueden llegar a montar al arma, sin mirar filtros. */
export function reachable(data, weapon) {
  if (!reachCache.has(weapon)) reachCache.set(weapon, walk(data, weapon));
  return reachCache.get(weapon);
}
