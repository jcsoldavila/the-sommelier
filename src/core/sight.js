// Where each sight goes: back, on top of the weapon (dust cover, receiver, side mount); front, on the barrel, the
// handguard or the gas block; or canted, on a 45° mount for a red dot that accompanies another sight.

import { say } from './messages.js';

const FRONT = new Set(['Barrel', 'Handguard', 'Gas block', 'Silencer', 'Flashhider', 'Comb. muzzle device', 'Foregrip', 'UBGL', 'Bipod']);
const isOptic = (part) => part.tags.includes('optic');
/** Red dot or holographic: no magnification, and neither thermal nor night vision. */
export const isRedDot = (part) => isOptic(part) && Boolean(part.zoom) && Math.max(...part.zoom) <= 1 && part.sightType === 'normal';
const isCanted = (data, part) => part.category === 'Mount' && /MPR45|canted|offset/i.test(part.name) && part.slots.some((s) => s.allowed.some((id) => data.mods[id] && isOptic(data.mods[id])));

/** Where a part ends up depending on where its owner is. Canted only counts when a second sight was requested. */
function zoneOf(data, part, before, second) {
  if (part.category === 'Receiver') return 'back'; // a receiver or dust cover is on top of the weapon again
  if (second && isCanted(data, part)) return 'side';
  return FRONT.has(part.category) ? 'front' : before;
}

/** The sights that ended up in front in a build. */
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
/** In which places of the weapon each part can end up. */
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
 * Returns `rejects(owner, id)`: that part does not go in `owner`'s places because it would leave a sight where it does not belong.
 *   onTop true     no sight in front
 *   onTop 'first'  only the second one can go in front
 * Only the second one goes canted. `isSecond(part)`: which one is the second; null if only one was requested.
 */
export function sightRule(data, weapon, onTop, isSecond = null) {
  const zones = zonesOf(data, weapon, Boolean(isSecond));
  const wrong = (part, zone) => isOptic(part) && (zone === 'front' ? onTop === true || !isSecond?.(part) : zone === 'side' && !isSecond?.(part));
  const memo = new Map();
  /** Could it end up holding a sight that does not belong in that place? */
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
    const at = zones.get(owner), before = at?.size === 1 ? [...at][0] : 'back'; // those that go in several places were already filtered when placed
    const zone = zoneOf(data, data.mods[id], before, Boolean(isSecond));
    // A mount that fits front and back and can hold a sight is left only at the back: that way each one has a single place.
    return wrong(data.mods[id], zone) || (zone !== 'back' && zones.get(id)?.size > 1 && leads(id, zone));
  };
}

/** Why a sight ended up in front, to report it. */
export function frontReason(data, weapon, build, second) {
  const front = frontOptics(data, build, second);
  if (second && front.every(isRedDot)) return say('redDotFront');
  return [...zonesOf(data, weapon, false)].some(([id, zones]) => zones.has('back') && isOptic(data.mods[id]))
    ? say('sightFront') : say('sightFrontOnly');
}
