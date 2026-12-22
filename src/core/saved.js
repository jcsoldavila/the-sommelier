// A saved build, just as it was saved: the same parts at current prices, without looking for a better one.
import { DEFAULTS, BuildError, bestOffer, includedIn, weaponOffer } from './problem.js';
import { describe, noteSight } from './optimizer.js';
import { flatten, violations } from './evaluate.js';
import { say } from './messages.js';

/** `parts` comes in build order, [{ id, parent, slot }]: each part hangs from the last `parent` left open. */
export function savedResult(data, weaponId, options, parts) {
  const opt = { ...DEFAULTS, ...options }, weapon = data.weapons.find((w) => w.id === weaponId);
  const build = { item: weapon.id, slots: {} }, path = [build];
  for (const { id, parent, slot } of parts) {
    const at = path.findLastIndex((n) => n.item === parent), place = (at > 0 ? data.mods[parent] : at === 0 && weapon)?.slots?.find((s) => s.name === slot);
    if (!place || !data.mods[id]) throw new BuildError('infeasible', say('savedGone'));
    const node = { item: id, slots: {} };
    path[at].slots[place.id] = node;
    path.splice(at + 1, Infinity, node);
  }
  // The game may have changed since it was saved.
  if (flatten(build).length !== parts.length + 1 || violations(data, build).length) throw new BuildError('infeasible', say('savedGone'));
  const gun = weaponOffer(data, weapon, opt.availability, opt.barters);
  return noteSight(data, describe({ data, weapon, opt, gun, warnings: [], included: includedIn(data, weapon, opt, gun), offer: (id) => bestOffer(data.mods[id], opt.availability, opt.barters) }, build), opt);
}
