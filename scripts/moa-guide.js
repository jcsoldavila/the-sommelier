// Computes the MOA of each weapon: the factory one and the lowest it reaches with the best parts, without
// any filter. It is the reference the app shows next to the MOA filter.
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
console.log(`MOA guide: ${Object.keys(guide).length} weapons`);
