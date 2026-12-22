// El motor visto desde la página: reparte los pedidos entre dos hilos, así la build y la curva se calculan a la vez.
const THREADS = 2, REMEMBERED = 200;
const slots = Array.from({ length: THREADS }, () => ({ worker: null, job: null })), queue = [], cache = new Map();
let version = '';

function spawn(slot) {
  const worker = slot.worker = new Worker(new URL(`./worker.js?v=${version}`, import.meta.url), { type: 'module' });
  const finish = (settle) => { const { job } = slot; slot.job = null; if (job) settle(job); pump(); };
  worker.onmessage = ({ data: { result, error } }) => finish((job) => (error ? job.reject(Object.assign(new Error(error.message), { code: error.code, detail: error.detail })) : job.resolve(result)));
  // El hilo se cayó o no cargó: el próximo pedido abre otro.
  worker.onerror = () => { worker.terminate(); slot.worker = null; finish((job) => job.reject(Object.assign(new Error('No se pudo abrir el motor. Fijate tu conexión y recargá la página.'), { code: 'load' }))); };
}
function pump() {
  for (const slot of slots) {
    if (slot.job || !queue.length) continue;
    slot.job = queue.shift();
    if (!slot.worker) spawn(slot);
    slot.worker.postMessage(slot.job.message);
  }
}

/** Abre los hilos. `v` cambia cuando cambian los datos. */
export function start(v) { version = v; for (const slot of slots) spawn(slot); }

/** Pide `optimize`, `frontier` o `locks`. Lo ya calculado no se repite. */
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
