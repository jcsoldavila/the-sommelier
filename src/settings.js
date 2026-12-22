// Ajustes que valen para toda la app y se guardan en un archivo. Por ahora, las piezas vetadas siempre.
import path from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

/** `names`: nombre de cada pieza conocida; lo que no esté ahí se conserva en el archivo pero no se usa. */
export function openSettings(file, names) {
  let queue = Promise.resolve();
  // Se lee cada vez: así también valen los cambios hechos a mano en el archivo.
  const read = async () => {
    let text;
    try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { banned: [] }; throw e; }
    try {
      const value = JSON.parse(text.replace(/^\uFEFF/, ''));
      if (value && typeof value === 'object' && Array.isArray(value.banned ?? []) && (value.banned ?? []).every((p) => typeof p?.id === 'string')) return { ...value, banned: value.banned ?? [] };
    } catch { /* se avisa abajo */ }
    throw Object.assign(new Error(`${path.basename(file)} está mal escrito, así que no se usa ni se modifica. Corregilo o borralo.`), { code: 'settings' });
  };
  const known = ({ banned }) => ({ banned: [...new Set(banned.map((p) => p.id))].filter((id) => names[id]) });
  const save = async (add, remove) => {
    const now = await read(), had = new Set(now.banned.map((p) => p.id));
    const at = new Date().toISOString();
    const banned = [...now.banned.filter((p) => !remove.includes(p.id)), ...add.filter((id) => !had.has(id)).map((id) => ({ id, name: names[id], at }))];
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, `${JSON.stringify({ ...now, banned }, null, 2)}\n`);
    await rename(`${file}.tmp`, file);
    return known({ banned });
  };
  return {
    get: async () => { await queue; return known(await read()); },
    /** Suma y saca vetos, de a un pedido por vez: dos pestañas no se pisan. */
    veto: ({ add, remove }) => { const job = queue.then(() => save(add, remove)); queue = job.catch(() => {}); return job; },
  };
}
