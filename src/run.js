// Solves a request from the page: validates it, finds the data and calls the engine. It does not depend on where it runs.
import { parseRequest, parseLocks, parseSaved, InputError } from './options.js';
import { withPrices } from './core/prices.js';
import { frontier } from './core/optimizer.js';
import { bestEffort } from './core/fallback.js';
import { findLocks } from './core/locks.js';
import { savedResult } from './core/saved.js';
import { say, words } from './core/messages.js';

// With no possible build there is no curve: it answers with an empty one instead of failing.
const curve = (...args) => frontier(...args).catch((e) => { if (e.code !== 'infeasible') throw e; return { points: [] }; });
const KINDS = { optimize: bestEffort, frontier: curve, locks: findLocks, saved: savedResult };
const PARSERS = { locks: parseLocks, saved: parseSaved };

/** `load(mode)` brings the data of a game mode. It is requested once, unless it fails. */
export function createRunner(load) {
  const datasets = new Map();
  const dataset = (mode) => {
    if (!datasets.has(mode)) { const job = Promise.resolve(load(mode)); datasets.set(mode, job); job.catch(() => datasets.delete(mode)); }
    return datasets.get(mode);
  };
  return async (kind, body) => {
    const { weapon, gameMode, options, pieces } = (PARSERS[kind] ?? parseRequest)(body);
    const data = withPrices(await dataset(gameMode), options.fleaPrice);
    if (!data.weapons.some((w) => w.id === weapon)) throw new InputError(say('noWeapon'));
    if (kind === 'locks' && pieces.some((id) => !data.mods[id])) throw new InputError(say('noPart'));
    return KINDS[kind](data, weapon, options, pieces);
  };
}

/** What the page is told about an error. `said` is for display; anything not written to be read goes only in the detail. */
export function errorOf(e) {
  const said = e.said ?? say('internal');
  return { code: e.code ?? 'internal', said, message: words(said), detail: e.stack };
}
