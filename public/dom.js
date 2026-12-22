/** Creates an element: h('p', { className: 'x' }, 'text', other). */
export const h = (tag, props = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in n && !k.startsWith('aria')) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...children.filter((c) => c != null));
  return n;
};
