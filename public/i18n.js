// The language of the page. `t` holds the texts of the chosen language; the fixed ones are written in English in index.html
// and are translated by their text, so there is no need to mark them one by one.
import en from './lang/en.js';
import es, { page as spanish } from './lang/es.js';

export const LANGS = { en, es };
const PAGES = { en: {}, es: spanish }, ATTRIBUTES = ['aria-label', 'placeholder', 'title'];
export let lang = 'en', t = en;

let fixed = [];
/** Notes down the fixed texts. It must be called before the page writes anything. */
export function readPage(root) {
  const walk = root.ownerDocument.createTreeWalker(root, 4 /* text only */);
  while (walk.nextNode()) { const node = walk.currentNode, text = node.data.trim(); if (text) fixed.push([text, (v) => { node.data = node.data.replace(node.data.trim(), () => v); }]); }
  for (const name of ATTRIBUTES) for (const el of root.querySelectorAll(`[${name}]`)) fixed.push([el.getAttribute(name), (v) => el.setAttribute(name, v)]);
}
export const fixedTexts = () => fixed.map(([text]) => text);

export function setLang(code) {
  lang = LANGS[code] ? code : 'en';
  t = LANGS[lang];
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title = t.title;
  for (const [text, write] of fixed) write(PAGES[lang][text] ?? text);
}
/** What was chosen before; if nothing, the browser's: Spanish if it asks for it, English for everyone else. */
export const firstLang = (saved) => (LANGS[saved] ? saved : /^es\b/i.test(navigator.languages?.[0] ?? navigator.language ?? '') ? 'es' : 'en');
