// Calcula el MOA de cada arma: el de fábrica y el menor que alcanza con las mejores piezas, sin
// ningún filtro. Es la referencia que muestra la app al lado del filtro de MOA.
import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadData } from '../src/core/load.js';
import { bestMoa } from '../src/core/optimizer.js';
import { factoryResult } from '../src/core/fallback.js';

const data = await loadData('regular'), guide = {};
for (const w of data.weapons) {
  const best = await bestMoa(data, w.id);
  if (best) guide[w.id] = { factory: factoryResult(data, w.id)?.stats.moa || null, best };
}
const file = fileURLToPath(new URL('../data/moa.json', import.meta.url));
await writeFile(`${file}.tmp`, JSON.stringify(guide));
await rename(`${file}.tmp`, file);
console.log(`Guía de MOA: ${Object.keys(guide).length} armas`);
