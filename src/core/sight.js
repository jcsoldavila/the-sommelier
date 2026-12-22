// Dónde va cada mira: atrás, sobre el arma (dustcover, receptor, montaje lateral); adelante, sobre el cañón, el
// guardamanos o el bloque de gases; o de costado, en un montaje a 45° para un punto rojo que acompaña a otra mira.

const FRONT = new Set(['Barrel', 'Handguard', 'Gas block', 'Silencer', 'Flashhider', 'Comb. muzzle device', 'Foregrip', 'UBGL', 'Bipod']);
const isOptic = (part) => part.tags.includes('optic');
/** Punto rojo u holográfica: sin aumento, ni térmica ni nocturna. */
export const isRedDot = (part) => isOptic(part) && Boolean(part.zoom) && Math.max(...part.zoom) <= 1 && part.sightType === 'normal';
const isCanted = (data, part) => part.category === 'Mount' && /MPR45|canted|offset/i.test(part.name) && part.slots.some((s) => s.allowed.some((id) => data.mods[id] && isOptic(data.mods[id])));

/** Dónde queda una pieza según dónde está su dueña. El costado sólo cuenta cuando se pidió una segunda mira. */
function zoneOf(data, part, before, second) {
  if (part.category === 'Receiver') return 'back'; // un receptor o dustcover vuelve a estar sobre el arma
  if (second && isCanted(data, part)) return 'side';
  return FRONT.has(part.category) ? 'front' : before;
}

/** Las miras que quedaron adelante en una build. */
export function frontOptics(data, build, second = false) {
  const out = [];
  (function look(node, before) {
    for (const child of Object.values(node.slots ?? {})) {
      const part = data.mods[child.item], zone = zoneOf(data, part, before, second);
      if (zone === 'front' && isOptic(part)) out.push(part);
      look(child, zone);
    }
  })(build, 'back');
  return out;
}
export const hasFrontOptic = (data, build, second) => frontOptics(data, build, second).length > 0;

const cache = new WeakMap();
/** En qué lugares del arma puede quedar cada pieza. */
function zonesOf(data, weapon, second) {
  if (!cache.has(data)) cache.set(data, new Map());
  const known = cache.get(data), key = `${weapon.id}|${second}`;
  if (!known.has(key)) {
    const zones = new Map();
    const visit = (slots, before) => {
      for (const s of slots) for (const id of s.allowed) {
        const part = data.mods[id];
        if (!part) continue;
        const zone = zoneOf(data, part, before, second);
        if (!zones.has(id)) zones.set(id, new Set());
        if (!zones.get(id).has(zone)) { zones.get(id).add(zone); visit(part.slots, zone); }
      }
    };
    visit(weapon.slots, 'back');
    known.set(key, zones);
  }
  return known.get(key);
}

/**
 * Devuelve `rejects(owner, id)`: esa pieza no va en los lugares de `owner` porque dejaría una mira donde no corresponde.
 *   onTop true     ninguna mira adelante
 *   onTop 'first'  adelante sólo puede ir la segunda
 * De costado va únicamente la segunda. `isSecond(part)`: cuál es la segunda; null si se pidió una sola.
 */
export function sightRule(data, weapon, onTop, isSecond = null) {
  const zones = zonesOf(data, weapon, Boolean(isSecond));
  const wrong = (part, zone) => isOptic(part) && (zone === 'front' ? onTop === true || !isSecond?.(part) : zone === 'side' && !isSecond?.(part));
  const memo = new Map();
  /** ¿Se le puede terminar colgando una mira que en ese lugar no va? */
  const leads = (id, zone) => {
    const key = `${zone}|${id}`;
    if (!memo.has(key)) {
      memo.set(key, false);
      const part = data.mods[id];
      memo.set(key, wrong(part, zone) || part.slots.some((s) => s.allowed.some((c) => data.mods[c] && leads(c, zoneOf(data, data.mods[c], zone, Boolean(isSecond))))));
    }
    return memo.get(key);
  };
  return (owner, id) => {
    const at = zones.get(owner), before = at?.size === 1 ? [...at][0] : 'back'; // las que van en varios lugares ya se filtraron al ponerlas
    const zone = zoneOf(data, data.mods[id], before, Boolean(isSecond));
    // Un montaje que entra adelante y atrás y puede llevar una mira se deja sólo atrás: así cada uno tiene un único lugar.
    return wrong(data.mods[id], zone) || (zone !== 'back' && zones.get(id)?.size > 1 && leads(id, zone));
  };
}

/** Por qué una mira terminó adelante, para avisarlo. */
export function frontReason(data, weapon, build, second) {
  const front = frontOptics(data, build, second);
  if (second && front.every(isRedDot)) return 'El punto rojo no entra de costado ni junto a la otra mira, así que va derecho sobre el cañón o el guardamanos.';
  return [...zonesOf(data, weapon, false)].some(([id, zones]) => zones.has('back') && isOptic(data.mods[id]))
    ? 'Con lo que pediste no hay forma de llevar la mira sobre el dustcover, así que va sobre el cañón o el guardamanos.'
    : 'En esta arma la mira sólo entra sobre el cañón o el guardamanos.';
}
