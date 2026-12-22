// Curva ergonomía / recoil en SVG, sin dependencias.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
const fmt = (n) => n.toLocaleString('es-AR', { maximumFractionDigits: 1 });

function ticks(min, max, count) {
  const raw = (max - min) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Number(v.toFixed(6)));
  return out;
}

export function drawChart(root, { points, current, factory, minErgo, maxRecoil }) {
  root.replaceChildren();
  const W = Math.max(300, root.clientWidth), H = 400, m = { l: 48, r: 24, t: 26, b: 40 };
  const all = [...points, current, ...(factory ? [factory] : [])];
  const range = (key) => {
    const v = all.map((p) => p[key]), lo = Math.min(...v), hi = Math.max(...v), pad = Math.max((hi - lo) * 0.08, 2);
    return [lo - pad, hi + pad];
  };
  const [x0, x1] = range('ergo'), [y0, y1] = range('recoilV');
  const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Curva de compromiso con ${points.length} builds. La build actual tiene ${fmt(current.ergo)} de ergonomía y ${fmt(current.recoilV)} de recoil vertical.` });
  for (const t of ticks(y0, y1, 4)) {
    svg.append(el('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }), el('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end' }, fmt(t)));
  }
  for (const t of ticks(x0, x1, Math.min(8, Math.floor(W / 80)))) svg.append(el('text', { x: X(t), y: H - m.b + 18, 'text-anchor': 'middle' }, fmt(t)));
  svg.append(el('text', { x: 0, y: 12 }, 'Recoil vertical (menos es mejor)'), el('text', { x: W - m.r, y: H - 4, 'text-anchor': 'end' }, 'Ergonomía (más es mejor)'));
  const cross = el('line', { class: 'cross', y1: m.t, y2: H - m.b, visibility: 'hidden' });
  svg.append(cross);
  if (points.length > 1) svg.append(el('polyline', { class: 'curveLine', points: points.map((p) => `${X(p.ergo)},${Y(p.recoilV)}`).join(' ') }));
  for (const p of points) svg.append(el('circle', { class: 'dot', cx: X(p.ergo), cy: Y(p.recoilV), r: 4 }));

  const wide = (text) => text.length * 7.3, taken = points.map((p) => ({ x: X(p.ergo) - 4, y: Y(p.recoilV) - 4, w: 8, h: 8 }));
  const label = (p, text, cls, r, below) => {
    const right = X(p.ergo) > W * 0.7, y = Y(p.recoilV) + (below ? 20 : -9);
    taken.push({ x: X(p.ergo) + (right ? -11 - wide(text) : 11), y: y - 12, w: wide(text), h: 16 }, { x: X(p.ergo) - r, y: Y(p.recoilV) - r, w: 2 * r, h: 2 * r });
    svg.append(el('circle', { class: cls, cx: X(p.ergo), cy: Y(p.recoilV), r }),
      el('text', { class: 'label', x: X(p.ergo) + (right ? -11 : 11), y, 'text-anchor': right ? 'end' : 'start' }, text));
  };
  if (factory) label(factory, 'De fábrica', 'factory', 5, false);
  label(current, 'Tu build', 'you', 7, Y(current.recoilV) < H - m.b - 26);

  // Límite pedido, si cae dentro del gráfico. Su texto va en el primer lugar donde no pise nada.
  const free = (text, spots) => {
    const hits = ([x, y]) => (x < m.l || x + wide(text) > W - m.r ? 99 : taken.filter((t) => x < t.x + t.w && t.x < x + wide(text) && y - 12 < t.y + t.h && t.y < y + 4).length);
    const [x, y] = spots.reduce((a, b) => (hits(b) < hits(a) ? b : a));
    svg.append(el('text', { class: 'limitText', x, y }, text));
  };
  if (minErgo != null && minErgo > x0 && minErgo < x1) {
    const x = X(minErgo), text = `Mínimo ${fmt(minErgo)}`, sides = [x + 6, x - 6 - wide(text)];
    svg.append(el('line', { class: 'limitLine', x1: x, x2: x, y1: m.t, y2: H - m.b }));
    free(text, [H - m.b - 6, m.t + 10, (m.t + H - m.b) / 2].flatMap((y) => sides.map((s) => [s, y])));
  }
  if (maxRecoil != null && maxRecoil > y0 && maxRecoil < y1) {
    const y = Y(maxRecoil), text = `Hasta ${fmt(maxRecoil)}`;
    svg.append(el('line', { class: 'limitLine', x1: m.l, x2: W - m.r, y1: y, y2: y }));
    free(text, [m.l + 6, W - m.r - wide(text) - 2, W / 2].flatMap((x) => [[x, y - 6], [x, y + 16]]));
  }
  root.append(svg);

  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  root.append(tip);
  const targets = [...points.map((p) => ({ ...p, name: 'Mejor posible' })), { ...current, name: 'Tu build' }, ...(factory ? [{ ...factory, name: 'De fábrica' }] : [])];
  svg.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top;
    const near = targets.reduce((a, b) => (Math.hypot(X(b.ergo) - px, Y(b.recoilV) - py) < Math.hypot(X(a.ergo) - px, Y(a.recoilV) - py) ? b : a));
    const b = document.createElement('b');
    b.textContent = `${fmt(near.ergo)} ergo, ${fmt(near.recoilV)} recoil`;
    tip.replaceChildren(b, document.createElement('br'), near.name);
    tip.hidden = false;
    const x = X(near.ergo);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
    tip.style.left = `${Math.max(0, Math.min(W - tip.offsetWidth, x + 14 + tip.offsetWidth > W ? x - tip.offsetWidth - 14 : x + 14))}px`;
    tip.style.top = `${Math.max(0, Y(near.recoilV) - tip.offsetHeight - 14)}px`;
  });
  svg.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
}
