// The engine as the page sees it: it splits requests between two threads, so the build and the curve are computed at the same time.
import { say } from './core/messages.js';

const THREADS = 2, REMEMBERED = 200;
const slots = Array.from({ length: THREADS }, () => ({ worker: null, job: null })), queue = [], cache = new Map();
let version = '';

function spawn(slot) {
  const worker = slot.worker = new Worker(new URL(`./worker.js?v=${version}`, import.meta.url), { type: 'module' });
  const finish = (settle) => { const { job } = slot; slot.job = null; if (job) settle(job); pump(); };
  worker.onmessage = ({ data: { result, error } }) => finish((job) => (error ? job.reject(Object.assign(new Error(error.message), { code: error.code, said: error.said, detail: error.detail })) : job.resolve(result)));
  // The thread crashed or failed to load: the next request opens another one.
  worker.onerror = () => { worker.terminate(); slot.worker = null; finish((job) => job.reject(Object.assign(new Error('worker'), { code: 'load', said: say('engine') }))); };
}
function pump() {
  for (const slot of slots) {
    if (slot.job || !queue.length) continue;
    slot.job = queue.shift();
    if (!slot.worker) spawn(slot);
    slot.worker.postMessage(slot.job.message);
  }
}

/** Opens the threads. `v` changes when the data changes. */
export function start(v) { version = v; for (const slot of slots) spawn(slot); }

/** Requests `optimize`, `frontier`, `locks` or `saved`. What was already computed is not repeated. */
export function ask(kind, body) {
  const key = JSON.stringify([kind, body]);
  if (!cache.has(key)) {
    if (cache.size >= REMEMBERED) cache.delete(cache.keys().next().value);
    const job = new Promise((resolve, reject) => { queue.push({ message: { kind, body }, resolve, reject }); });
    cache.set(key, job);
    job.catch((e) => { if (e.code !== 'infeasible') cache.delete(key); });
    pump();
  }
  return cache.get(key);
}
