// Resuelve un pedido de la página: lo valida, busca los datos y llama al motor. No depende de dónde corra.
import { parseRequest, parseLocks, InputError } from './options.js';
import { withPrices } from './core/prices.js';
import { frontier } from './core/optimizer.js';
import { bestEffort } from './core/fallback.js';
import { findLocks } from './core/locks.js';

// Sin build posible no hay curva: se responde vacía en vez de fallar.
const curve = (...args) => frontier(...args).catch((e) => { if (e.code !== 'infeasible') throw e; return { points: [] }; });
const KINDS = { optimize: bestEffort, frontier: curve, locks: findLocks };

/** `load(modo)` trae los datos de un modo de juego. Se piden una vez, salvo que fallen. */
export function createRunner(load) {
  const datasets = new Map();
  const dataset = (mode) => {
    if (!datasets.has(mode)) { const job = Promise.resolve(load(mode)); datasets.set(mode, job); job.catch(() => datasets.delete(mode)); }
    return datasets.get(mode);
  };
  return async (kind, body) => {
    const { weapon, gameMode, options, pieces } = (kind === 'locks' ? parseLocks : parseRequest)(body);
    const data = withPrices(await dataset(gameMode), options.fleaPrice);
    if (!data.weapons.some((w) => w.id === weapon)) throw new InputError('No existe esa arma.');
    if (pieces?.some((id) => !data.mods[id])) throw new InputError('No existe esa pieza.');
    return KINDS[kind](data, weapon, options, pieces);
  };
}

/** Lo que se le cuenta a la página de un error: el mensaje sólo si está escrito para leerse. */
export const errorOf = (e) => ({ code: e.code ?? 'internal', message: e.name === 'BuildError' || e instanceof InputError || e.code === 'load' ? e.message : 'Error interno del optimizador.', detail: e.stack });
