// Corre el optimizador en un hilo aparte del navegador, para que la página no se trabe.
import { createRunner, errorOf } from './run.js';

const version = new URL(self.location.href).search; // cambia con los datos, así el navegador los puede guardar
const run = createRunner(async (mode) => {
  const res = await fetch(`./data/${mode}.json${version}`).catch(() => null);
  if (!res?.ok) throw Object.assign(new Error('No se pudieron bajar los datos del juego. Fijate tu conexión y probá de nuevo.'), { code: 'load' });
  return res.json();
});

self.onmessage = async ({ data: { id, kind, body } }) => {
  try { self.postMessage({ id, result: await run(kind, body) }); } catch (e) { self.postMessage({ id, error: errorOf(e) }); }
};
