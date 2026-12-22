/** Un valor guardado en este navegador. Se vuelve a leer antes de cada cambio, por si otra pestaña lo tocó. */
export function stored(key, empty) {
  let here = empty, stuck = false; // si el navegador no deja guardar, vale mientras la página esté abierta
  const get = () => { if (stuck) return here; try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : here; } catch { return here; } };
  return {
    get,
    exists: () => { try { return localStorage.getItem(key) !== null; } catch { return false; } },
    /** Guarda `fn(lo que había)`. Devuelve false si no se pudo guardar. */
    change(fn) { here = fn(get()); try { localStorage.setItem(key, JSON.stringify(here)); stuck = false; } catch { stuck = true; } return !stuck; },
    /** Avisa cuando lo cambia otra pestaña. */
    onOther(fn) { addEventListener('storage', (e) => { if (e.key === key) fn(); }); },
  };
}
