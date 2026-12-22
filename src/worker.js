// Corre el optimizador fuera del hilo del servidor, para que la app no se trabe.
import { parentPort } from 'node:worker_threads';
import { loadData } from './core/load.js';
import { withPrices } from './core/prices.js';
import { frontier } from './core/optimizer.js';
import { bestEffort } from './core/fallback.js';
import { findLocks } from './core/locks.js';

// Sin build posible no hay curva: se responde vacía en vez de fallar.
const curve = (...args) => frontier(...args).catch((e) => { if (e.code !== 'infeasible') throw e; return { points: [] }; });

const datasets = new Map();
const dataset = (mode) => { if (!datasets.has(mode)) datasets.set(mode, loadData(mode)); return datasets.get(mode); };

parentPort.on('message', async ({ id, kind, weapon, gameMode, options, pieces }) => {
  try {
    const data = withPrices(await dataset(gameMode), options.fleaPrice);
    parentPort.postMessage({ id, result: await { frontier: curve, optimize: bestEffort, locks: findLocks }[kind](data, weapon, options, pieces) });
  } catch (e) {
    parentPort.postMessage({ id, error: { code: e.code ?? 'internal', message: e.name === 'BuildError' ? e.message : 'Error interno del optimizador.', detail: e.stack } });
  }
});
