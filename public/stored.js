/** A value stored in this browser. It is read again before each change, in case another tab touched it. */
export function stored(key, empty) {
  let here = empty, stuck = false; // if the browser does not allow storing, it holds while the page is open
  const get = () => { if (stuck) return here; try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : here; } catch { return here; } };
  return {
    get,
    exists: () => { try { return localStorage.getItem(key) !== null; } catch { return false; } },
    /** Stores `fn(what was there)`. Returns false if it could not be stored. */
    change(fn) { here = fn(get()); try { localStorage.setItem(key, JSON.stringify(here)); stuck = false; } catch { stuck = true; } return !stuck; },
    /** Notifies when another tab changes it. */
    onOther(fn) { addEventListener('storage', (e) => { if (e.key === key) fn(); }); },
  };
}
