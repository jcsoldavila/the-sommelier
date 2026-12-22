// Downloads the data from json.tarkov.dev and reduces it to what the optimizer uses.
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalize } from '../src/core/normalize.js';
import { GAME_MODES } from '../src/core/load.js';

const API = 'https://json.tarkov.dev';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');

async function get(p) {
  const res = await fetch(`${API}/${p}`, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
  return res.json();
}

await mkdir(OUT, { recursive: true });
for (const mode of GAME_MODES) {
  const [items, en, es, traders, tradersEn, barters] = await Promise.all(
    ['items', 'items_en', 'items_es', 'traders', 'traders_en', 'barters'].map((p) => get(`${mode}/${p}`)));
  const data = normalize({ items: items.data, en: en.data, es: es.data, traders: traders.data, tradersEn: tradersEn.data, barters: barters.data });
  data.mode = mode;
  data.fetchedAt = new Date().toISOString();
  if (data.weapons.length < 50 || Object.keys(data.mods).length < 500) {
    throw new Error(`Suspiciously little data for ${mode}: the current one is kept`);
  }
  // Atomic write: if something fails, the previous version stays.
  const file = path.join(OUT, `${mode}.json`);
  await writeFile(`${file}.tmp`, JSON.stringify(data));
  await rename(`${file}.tmp`, file);
  const unknown = Object.values(data.mods).filter((m) => m.tags.includes('tactical') && !m.functions.length);
  if (unknown.length) console.warn(`${mode}: not classified in src/core/tactical.js: ${unknown.map((m) => `${m.id} ${m.name}`).join(', ')}`);
  console.log(`${mode}: ${data.weapons.length} weapons, ${Object.keys(data.mods).length} parts, ${data.presets.length} presets`);
}
await import('./moa-guide.js'); // uses the data just saved
