// Runs the optimizer in a browser thread of its own, so the page does not freeze.
import { createRunner, errorOf } from './run.js';
import { say } from './core/messages.js';

const version = new URL(self.location.href).search; // changes with the data, so the browser can cache them
const run = createRunner(async (mode) => {
  const res = await fetch(`./data/${mode}.json${version}`).catch(() => null);
  if (!res?.ok) throw Object.assign(new Error('load'), { code: 'load', said: say('load') });
  return res.json();
});

self.onmessage = async ({ data: { id, kind, body } }) => {
  try { self.postMessage({ id, result: await run(kind, body) }); } catch (e) { self.postMessage({ id, error: errorOf(e) }); }
};
