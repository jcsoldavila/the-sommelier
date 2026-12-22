// Simulates every weapon in the three modes, validates each build and audits it with the
// second algorithm. Usage: npm run simulate   (leaves the report in reports/)
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadData } from '../src/core/load.js';
import { optimize, solvePoint } from '../src/core/optimizer.js';
import { violations } from '../src/core/evaluate.js';
import { words } from '../src/core/messages.js';

const MODES = ['ergo', 'recoil', 'balanced'];

if (!isMainThread) {
  const data = await loadData('regular');
  parentPort.on('message', async (id) => {
    const w = data.weapons.find((x) => x.id === id);
    const out = { name: w.name, base: { ergo: w.ergo, recoilV: w.recoilV }, modes: {} };
    const preset = data.presets.find((p) => p.id === w.defaultPreset);
    if (preset) out.preset = { ergo: preset.ergo, recoilV: preset.recoilV };
    for (const mode of MODES) {
      try {
        const r = await optimize(data, id, { mode });
        const mine = await solvePoint(data, id, { mode });
        const other = await solvePoint(data, id, { mode, engine: 'milp' });
        // In balanced mode two different builds can tie: the loss is compared.
        const loss = (s) => {
          if (mode === 'ergo') return [-s.point.e, s.point.r];
          if (mode === 'recoil') return [s.point.r, -s.point.e];
          const { E, R } = mine.known, dE = E.e - R.e || 1, dR = E.r - R.r || 1;
          const a = (E.e - s.point.e) / dE, b = (s.point.r - R.r) / dR;
          return [Math.max(a, b), a + b];
        };
        const [a, b] = [loss(mine), loss(other)];
        out.modes[mode] = {
          ergo: r.stats.ergo, recoilV: r.stats.recoilV, recoilH: r.stats.recoilH, price: r.price.total, parts: r.parts.length, ms: r.meta.ms, warnings: words(r.warnings),
          illegal: violations(data, r.build), agrees: a.every((v, i) => Math.abs(v - b[i]) < 1e-6),
        };
      } catch (e) { out.modes[mode] = { error: e.message }; }
    }
    parentPort.postMessage(out);
  });
  parentPort.postMessage('ready');
} else {
  const started = Date.now();
  const data = await loadData('regular');
  // The most complex ones first, so none is left alone at the end.
  const size = (w) => w.slots.reduce((n, s) => n + s.allowed.reduce((m, id) => m + 1 + data.mods[id].slots.length, 0), 0);
  const queue = [...data.weapons].sort((a, b) => size(b) - size(a)).map((w) => w.id);
  const results = [];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2))) }, () => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url));
    worker.on('error', fail);
    worker.on('message', (m) => {
      if (m !== 'ready') { results.push(m); if (results.length % 40 === 0) console.log(`${results.length}/${data.weapons.length}`); }
      const next = queue.shift();
      if (next) worker.postMessage(next); else worker.terminate().then(done);
    });
  })));
  results.sort((a, b) => a.name.localeCompare(b.name));

  const runs = results.flatMap((r) => MODES.map((mode) => ({ name: r.name, mode, ...r.modes[mode] })));
  const problems = runs.filter((r) => r.error || r.illegal.length || !r.agrees);
  // Consistency: no mode can beat another at its own specialty, nor a preset beat the optimal build.
  const inconsistent = results.filter((r) => {
    const { ergo: e, recoil: c, balanced: b } = r.modes;
    if (e.error || c.error || b.error) return false;
    const cap = (x) => Math.max(0, Math.min(x, 100));
    return cap(e.ergo) + 1e-6 < Math.max(cap(c.ergo), cap(b.ergo)) || c.recoilV - 1e-6 > Math.min(e.recoilV, b.recoilV);
  });
  const ms = runs.filter((r) => r.ms).map((r) => r.ms).sort((a, b) => a - b);
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))];
  const summary = {
    date: new Date().toISOString(), data: data.fetchedAt, weapons: results.length, simulations: runs.length,
    illegal: runs.filter((r) => r.illegal?.length).length, disagreements: runs.filter((r) => r.agrees === false).length,
    errors: runs.filter((r) => r.error).length, inconsistent: inconsistent.length,
    time_ms: { median: q(0.5), p90: q(0.9), max: ms.at(-1) }, duration_s: Math.round((Date.now() - started) / 1000),
  };
  await mkdir('reports', { recursive: true });
  await writeFile('reports/simulation.json', JSON.stringify({ summary, results }, null, 1));
  const f = (x) => (x.error ? 'error' : `${Math.max(0, x.ergo)} / ${Math.round(x.recoilV)}`);
  await writeFile('reports/SIMULATION.md', [
    '# Full simulation', '',
    ...Object.entries(summary).map(([k, v]) => `- **${k}**: ${typeof v === 'object' ? JSON.stringify(v) : v}`), '',
    'Each cell is `ergonomics / vertical recoil` (a negative sum is shown as 0, the way the game treats it). Required: a magazine and a sight when the weapon takes them.', '',
    '| Weapon | Factory | Max. ergo | Balanced | Min. recoil |', '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.name} | ${r.preset ? `${r.preset.ergo} / ${r.preset.recoilV}` : '-'} | ${f(r.modes.ergo)} | ${f(r.modes.balanced)} | ${f(r.modes.recoil)} |`), '',
  ].join('\n'));
  console.log(summary);
  problems.slice(0, 15).forEach((p) => console.log('PROBLEM', p.name, p.mode, p.error ?? '', p.illegal ?? '', p.agrees));
  inconsistent.forEach((r) => console.log('INCONSISTENT', r.name));
  process.exitCode = problems.length || inconsistent.length ? 1 : 0;
}
