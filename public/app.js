import { drawChart } from './chart.js';
import { compare, snapshot } from './changes.js';
import { h } from './dom.js';
import { pathsOf, steps } from './bench.js';
import { fitsIn, typeName } from './types.js';
import { ask, start } from './engine.js';
import { stored } from './stored.js';
import { linkTo, readLink } from './link.js';
import { words } from './core/messages.js';
import { t, lang, LANGS, firstLang, readPage, setLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const num = (n, d = 1) => n.toLocaleString(t.locale, { maximumFractionDigits: d });
const signed = (n, d = 1) => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n), d);
const rub = (n) => `${num(n, 0)} ₽`;
const photo = (id, size) => `https://assets.tarkov.dev/${id}-${size}.webp`;

const slotName = (raw) => t.slot[raw.replace(/^mod_/, '').replace(/_?\d+$/, '').replace(/_(akms|axis)$/, '')] ?? raw.replace(/^mod_/, '').replaceAll('_', ' ');

const KEY = 'armero:v1'; // the app's old name: changing it would erase what is saved
const state = {
  gameMode: 'regular', weapon: null, mode: 'balanced', weight: 50, minErgo: null, maxRecoil: null, maxMoa: null, optic: 'any', sightType: 'any', suppressor: 'any', capacity: 'factory', magazine: true, tactical: 'none',
  fleaPrice: '24h', budget: null, pricedOnly: false, limited: false, flea: true, levels: {}, loyalty: {}, quests: true, barters: false, ergoCap: true, mountsNeedScope: true, opticOnTop: true, secondSight: false, pinned: [],
  vetoes: {}, // bans for a single build, per weapon; the permanent ones are in `always`
  hasWeapon: {}, // weapons the user already owns: they are not added to the price
  owned: {}, // the build the user already assembled, per weapon
  view: 'list', // open tab: list, bench, curve or stats
  showEmpty: false, placed: {}, // assembly view: ticked parts, per weapon
  layout: 1,
  lang: null, // if not chosen, the browser's
};
try { Object.assign(state, JSON.parse(localStorage.getItem(KEY)) ?? {}); } catch { /* no saved state */ }
// Each limit used to apply only with the opposite goal: one that was saved but unused must not suddenly show up.
if (state.layout < 2) { if (state.mode !== 'recoil') state.minErgo = null; if (state.mode !== 'ergo') state.maxRecoil = null; state.layout = 2; }
readPage(document.body);
setLang(firstLang(state.lang));
delete state.ergoOp; // there used to be a selector of less than, equal, etc.
// Earlier versions stored "30 or more" and "reflex".
if ('minCapacity' in state) { state.capacity = state.minCapacity === 'factory' ? 'factory' : state.minCapacity || null; delete state.minCapacity; }
if (typeof state.tactical === 'boolean') state.tactical = state.tactical ? 'any' : 'none';
if (state.optic === 'reflex') state.optic = 'zoom:1';

// Trader levels used to be the same in all three modes, and an untouched one counted as 1.
if (state.traders) {
  for (const mode of ['regular', 'pve']) state.loyalty[mode] = { ...state.traders };
}

// Bans used to be a single list: they become bans of the build that was open.
if (state.banned?.length && state.weapon) state.vetoes[state.weapon] ??= state.banned;
delete state.banned;

// Builds marked earlier did not store the goal they were made for.
for (const o of Object.values(state.owned)) if (o && !o.mode) Object.assign(o, { mode: state.mode, weight: state.weight / 100 });

let meta, last = null, sequence = 0, timer;
const db = () => meta.modes[state.gameMode];
const current = () => db().weapons.find((w) => w.id === state.weapon);

// Permanent bans and saved builds: each in its own place, so two tabs do not overwrite each other.
const forever = stored('armero:always', []), past = stored('armero:history', []);
let always = []; // permanent bans
const here = () => state.vetoes[state.weapon] ?? [];
/** The part and its other colors: they are banned together. */
const colors = (id) => meta.variants[id] ?? [id];
const allVetoes = () => [...new Set([...always, ...here()])];

const limits = () => ({ minErgo: state.minErgo, maxRecoil: state.maxRecoil });
/** With a build of your own saved, the weapon is yours too. */
const hasWeapon = () => Boolean(state.hasWeapon[state.weapon] || state.owned[state.weapon]);
const setHasWeapon = (on) => { state.hasWeapon[state.weapon] = on; changed(); };
/** Level with each trader in this game mode; untouched, the maximum. */
const loyalty = (t) => state.loyalty[state.gameMode]?.[t.id] ?? t.maxLevel;

/** "Only parts with a price" changes something only without limits: with traders, flea market or budget, what is not sold is already left out. */
const priceMatters = () => !state.limited && !state.budget;
function options() {
  const { mode, optic, sightType, suppressor, magazine, tactical, fleaPrice, budget, pricedOnly, barters, ergoCap, mountsNeedScope, opticOnTop, secondSight, pinned } = state;
  return {
    mode, weight: state.weight / 100, ...limits(), maxMoa: state.maxMoa, optic, sightType, suppressor, capacity: magazine ? capacity() : null, magazine, tactical, fleaPrice, budget, hasWeapon: hasWeapon(), pricedOnly: pricedOnly && priceMatters(), barters, ergoCap, mountsNeedScope, opticOnTop, secondSight: secondSight && magnified(), banned: allVetoes(), pinned,
    availability: state.limited ? { flea: state.flea, level: state.levels[state.gameMode] ?? null, quests: state.quests, traders: Object.fromEntries(db().traders.map((t) => [t.id, loyalty(t)])) } : null,
  };
}

// For the reports: the last requests to the engine and the page errors.
const log = { requests: [], errors: [] };
const note = (list, entry) => { list.push({ at: new Date().toISOString(), ...entry }); if (list.length > 12) list.shift(); };
addEventListener('error', (e) => note(log.errors, { text: e.message ?? 'a file failed to load', stack: e.error?.stack }));
addEventListener('unhandledrejection', (e) => note(log.errors, { text: String(e.reason?.message ?? e.reason), stack: e.reason?.stack }));

async function api(kind, opts, extra) {
  const start = performance.now(), entry = { kind, options: opts };
  try { return await ask(kind, { weapon: state.weapon, gameMode: state.gameMode, options: opts, ...extra }); } catch (e) { entry.error = { code: e.code, message: e.message }; throw e; } finally { note(log.requests, { ...entry, ms: Math.round(performance.now() - start) }); }
}
function message(text, error = false) {
  $('message').hidden = !text;
  $('message').textContent = text ?? '';
  $('message').classList.toggle('error', error);
}

const keep = () => localStorage.setItem(KEY, JSON.stringify(state));
function changed(delay = 0) {
  fit();
  keep();
  sync();
  clearTimeout(timer);
  timer = setTimeout(solve, delay);
}

async function solve() {
  const mine = ++sequence;
  const w = current();
  $('result').setAttribute('aria-busy', 'true');
  if (state.opened && state.opened.key !== openedKey()) { delete state.opened; keep(); }
  const slow = setTimeout(() => { if (mine === sequence) $('busy').hidden = false; }, 700);
  try {
    const opts = options();
    // A saved build is shown as it was saved, unless the game changed and it can no longer be assembled.
    const opened = state.opened && await api('saved', opts, { pieces: state.opened.parts }).catch((e) => { if (e.code !== 'infeasible') throw e; return e; });
    if (mine !== sequence) return;
    if (opened instanceof Error) { delete state.opened; keep(); notice = () => told(opened.said); }
    // With your weapon marked both are requested: the one that changes the least and the best from scratch.
    const least = !state.opened && changesLeast() ? { ...opts, keep: state.owned[w.id].parts.map(({ id, parent, slot }) => ({ id, parent, slot })) } : null;
    const [full, near] = await Promise.all([state.opened ? opened : api('optimize', opts), least && api('optimize', least)]);
    if (mine !== sequence) return;
    const build = near ?? full;
    last = { build, full: near && !near.fallback && !full.fallback ? full : null, opts, weapon: w, limits: limits() };
    failure = null;
    banner();
    $('build').hidden = false; // before drawing: the chart measures its container
    render();
    if (build.fallback?.kind !== 'factory') last.locks = findLocks(last, near ? least : opts);
  } catch (e) {
    if (mine !== sequence) return;
    last = null;
    $('build').hidden = true;
    $('stats').replaceChildren();
    $('miniStats').replaceChildren();
    if (!e.code) { console.error(e); note(log.errors, { text: e.message, stack: e.stack }); } // a failure of the page itself: keep a record of it
    failure = e;
    banner();
  } finally {
    clearTimeout(slow);
    if (mine === sequence) { $('result').setAttribute('aria-busy', 'false'); $('busy').hidden = true; }
  }
}

let failure = null; // why there is no build on screen
/** The message at the top: what failed, or what to know about this build. */
function banner() {
  if (failure) return message(failure.said ? told(failure.said) : t.drawError, true);
  const { build, weapon: w } = last, warnings = [build.fallback && fallbackText(build.fallback, w), gunWarning(build, w)].filter(Boolean);
  message(warnings.join(' ') || null, warnings.length > 0);
}
/** What the engine says, in the chosen language and with the places by name. */
const told = (said) => words(said, lang).replace(/"(mod_\w+)"/g, (_, slot) => `"${slotName(slot)}"`);
const fallbackText = ({ kind, reason, vetoes }, w) => (vetoes?.length ? t.vetoedAway(w.short, joined(vetoes.map((v) => v.name)), vetoes.length > 1) : `${kind === 'factory' ? t.factoryShown(w.short) : t.closestShown} ${told(reason)}`);

/** If the weapon cannot be bought with what is ticked, it says so; the build is made anyway. */
function gunWarning({ price: { weapon: gun, hasWeapon: mine }, fallback }, w) {
  if (mine || (gun && !gun.restricted)) return null;
  const still = fallback?.kind === 'factory' ? '' : t.stillBuilt;
  if (!gun) return t.gunNowhere(w.short, still);
  const [price, from] = source({ ...gun, at: null });
  return t.gunBlocked(w.short, still, gun.source, from, gun.minLevel > db().fleaMinLevel ? gun.minLevel : null, price);
}

function render() {
  drawSaved();
  drawOpened();
  const { build, weapon: w } = last;
  $('weaponName').textContent = w.name;
  $('weaponMeta').textContent = [t.category[w.category] ?? w.category, t.fireRate(build.weapon.fireRate)].join(', ');
  const img = $('weaponImage');
  if (img.dataset.id !== w.image) { img.dataset.id = w.image; img.style.visibility = ''; img.src = photo(w.image, '512'); }

  const s = build.stats, f = w.preset;
  const stock = build.fallback?.kind === 'factory';
  const diff = (base, d = 0) => (stock ? t.factory : base == null ? '' : t.factoryValue(num(base, d)));
  const real = (n) => Math.max(0, n); // the game treats negative ergo as 0
  const stat = (label, value, note) => h('div', {}, h('dt', {}, label), h('dd', {}, h('span', { className: 'big' }, value), h('small', {}, note)));
  const unpriced = build.price.unpriced.length;
  const price = stock && !build.price.weapon ? t.noPrice : rub(build.price.total);
  $('stats').replaceChildren(
    stat(t.ergonomics, num(real(s.ergo)), s.ergo < 0 ? t.trueSum(signed(s.ergo)) : diff(f && real(f.ergo), 1)),
    stat(t.recoilV, num(s.recoilV, 0), diff(f?.recoilV)),
    stat(t.accuracy, num(s.moa, 2), `${t.moaWith(current().ammo)}, ${stock || f?.moa == null ? t.less : diff(f.moa, 2)}`),
    stat(t.price, price, build.price.hasWeapon ? (stock ? t.haveGun : [t.onlyParts, unpriced && t.withoutPrice(unpriced)].filter(Boolean).join(', ')) : stock ? t.wholeGun : unpriced ? t.notCounting(unpriced) : t.gunAndParts),
  );
  $('miniName').textContent = w.short;
  $('miniStats').replaceChildren(...[`${num(real(s.ergo))} ergo`, `${num(s.recoilV, 0)} recoil`, `${num(s.moa, 2)} MOA`, price].map((text) => h('span', {}, text)));
  const mag = build.parts.find((p) => p.capacity && p.load != null), times = (x) => `${signed(Math.round((x - 1) * 1000) / 10) || '0'}%`;
  $('allStats').replaceChildren(
    stat(t.recoilH, num(s.recoilH, 0), diff(f?.recoilH)),
    stat(t.weight, `${num(s.weight, 2)} kg`, t.noAmmo),
    stat(t.wear, `×${num(s.burn, 2)}`, t.less),
    stat(t.heat, `×${num(s.heat, 2)}`, t.less),
    stat(t.cooling, `×${num(s.cooling, 2)}`, t.more),
    ...(mag ? [stat(t.loadTime, times(mag.load), t.magLess), stat(t.checkTime, times(mag.check), t.magLess), stat(t.jams, `${num(mag.jam * 100, 1)}%`, t.magLess)] : []));

  // What is looked at, in this order, when two builds give the same ergo and the same recoil.
  $('secondary').textContent = stock ? '' : t.tieBreak;
  const notes = [notice?.(), ...build.warnings.map(told)].filter(Boolean);
  if (state.ergoCap && s.ergo > 100) notes.push(t.overCap);
  const swaps = [build.price.hasWeapon ? null : build.price.weapon, ...build.parts.map((p) => p.offer)].filter((o) => o?.source === 'barter');
  if (swaps.length) notes.push(t.barterNote(swaps.length, swaps.some((o) => o.guess)));
  // With no offers in the 24 h before the download, tarkov.dev repeats those of the last check.
  const old = [build.price.weapon, ...build.parts.map((p) => p.offer)].filter((o) => o?.at && Date.parse(db().fetchedAt) - o.at > 864e5).length;
  if (old) notes.push(t.oldPrices(old));
  $('notes').textContent = notes.join('\n');

  $('partsTitle').textContent = t.partsTab(build.parts.length);
  const changes = changesFor(build), fresh = new Set(changes?.buy);
  drawChanges(build, changes);
  const mounts = mountsOf(build.parts);
  $('gun').replaceChildren(gunRow(build, w, stock));
  $('parts').replaceChildren(...build.parts.map((p, i) => part(p, mounts.get(i), stock, fresh.has(p))));
  markLocks();
  drawView();
}

const VIEWS = { list: 'listView', bench: 'bench', curve: 'curve', stats: 'statsView' };
function drawView() {
  if (!VIEWS[state.view]) state.view = 'list';
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  for (const [view, id] of Object.entries(VIEWS)) $(id).hidden = view !== state.view;
  if (state.view === 'bench') drawBench();
  if (state.view === 'curve') drawCurve();
}

/** The chart is computed only when its tab is opened. It does not depend on the goal or the limits, so it is reused when they change. */
let curves = { key: null, value: null };
async function drawCurve() {
  const mine = last, { build, weapon: w } = mine, opts = { ...mine.opts, mode: 'balanced', weight: 0.5, minErgo: null, maxRecoil: null }, key = JSON.stringify([w.id, state.gameMode, opts]);
  if (curves.key !== key) {
    const asked = curves = { key, value: null };
    api('frontier', opts).then((r) => { asked.value = r; }, (e) => { asked.value = { points: [], error: e }; }).then(() => { if (asked === curves && last && state.view === 'curve') drawCurve(); });
  }
  const curve = mine.curve = curves.value;
  $('curveBox').hidden = !curve?.points.length;
  $('curveNote').textContent = !curve ? t.curveBusy : curve.error ? told(curve.error.said ?? '') : curve.points.length ? t.curveNote : t.curveEmpty;
  if (!curve?.points.length) return;
  const s = build.stats, f = w.preset;
  drawChart($('chart'), { points: curve.points, current: { ergo: s.usefulErgo, recoilV: s.recoilV }, factory: f && { ...f, ergo: Math.max(0, f.ergo) }, ...mine.limits });
  $('chartTable').replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ...[t.ergonomics, t.recoilV, t.recoilH].map((text) => h('th', { scope: 'col' }, text)))),
    h('tbody', {}, ...curve.points.map((p) => h('tr', {}, h('td', {}, num(p.ergo)), h('td', {}, num(p.recoilV, 0)), h('td', {}, num(p.recoilH, 0)))))));
}

/** The parts in the order they are installed, to copy them in the game. */
function drawBench() {
  const { build, weapon: w } = last, { parts } = build;
  $('showEmpty').checked = state.showEmpty;

  const paths = pathsOf(parts), owned = state.owned[w.id], stock = build.fallback?.kind === 'factory';
  // What is already on your weapon, in the same place, does not have to be installed.
  const mine = new Set(stock ? paths : owned ? pathsOf(owned.parts) : []), placed = new Set(state.placed[w.id]);
  const done = (i) => mine.has(paths[i]) || placed.has(paths[i]);
  const plan = steps(build.weapon, parts, state.showEmpty), number = new Map(plan.order.map((i, n) => [i, n + 1]));
  const where = (at) => slotName(at.slot) + (at.of > 1 ? t.nth(at.nth, at.of) : '');
  const next = plan.order.find((i) => !done(i)) ?? null, count = parts.filter((_, i) => done(i)).length;

  const tell = (at) => {
    const p = parts[at.index], [price, from] = source(p.offer);
    const label = done(at.index) ? (mine.has(paths[at.index]) ? t.benchHave : t.benchDone) : at.index === next ? t.benchNext : '';
    $('benchText').replaceChildren(h('b', {}, `${label}${number.get(at.index)}. ${p.name}`),
      h('small', {}, t.benchDetail(where(at), at.owner < 0 ? w.short : parts[at.owner].name, price, from, count, parts.length)));
  };
  const rest = () => {
    if (next !== null) return tell(plan.steps.flat().flatMap((g) => g.tiles).find((at) => at.index === next));
    $('benchText').replaceChildren(h('b', {}, stock ? t.benchFactory : t.benchAll), h('small', {}, stock || owned ? '' : t.benchOwn));
  };

  const fits = (at) => { const names = fitsIn(at.kind, at.accepts); return names.length ? t.fits(names.join(', ')) : ''; };

  const nodes = new Map(), boxes = new Map();
  const tile = (at) => {
    const place = h('span', { className: 'where' }, where(at));
    if (at.index === null) return h('div', { className: 'tile none', title: fits(at) }, h('span', { className: 'thumb' }, h('b', {}, t.empty)), place);
    const p = parts[at.index], got = done(at.index);
    const node = h('button', { type: 'button', className: `tile${got ? ' done' : ''}${at.index === next ? ' next' : ''}`, title: fits(at), 'aria-pressed': String(got), 'aria-label': t.tileLabel(number.get(at.index), p.name, where(at)) },
      partImage(p, '512'), place, h('i', {}, got ? '✓' : number.get(at.index)));
    // Hovering a part highlights the one that holds it and the ones that go on it.
    const point = (on) => { for (const n of [node, nodes.get(at.owner), boxes.get(at.index)]) n?.classList.toggle('hot', on); if (on) tell(at); else rest(); };
    for (const [e, on] of [['mouseenter', true], ['mouseleave', false], ['focus', true], ['blur', false]]) node.addEventListener(e, () => point(on));
    node.addEventListener('click', () => {
      if (mine.has(paths[at.index])) return;
      if (placed.has(paths[at.index])) placed.delete(paths[at.index]); else placed.add(paths[at.index]);
      state.placed[w.id] = [...placed];
      keep(); drawBench();
      document.querySelector(`#benchSteps [data-index="${at.index}"]`)?.focus({ preventScroll: true });
    });
    node.dataset.index = at.index;
    nodes.set(at.index, node);
    return node;
  };
  const group = ({ owner, tiles }) => {
    const box = h('div', { className: 'group' }, owner < 0 ? null : h('p', { title: parts[owner].name }, t.on, h('b', {}, `${number.get(owner)}. ${parts[owner].short}`)), h('div', { className: 'tiles' }, ...tiles.map(tile)));
    boxes.set(owner, box);
    return box;
  };
  $('benchSteps').replaceChildren(...plan.steps.map((groups, i) => h('li', {}, h('h4', {}, t.step(i + 1), h('small', {}, i ? t.stepOnto(i) : t.stepGun)), h('div', { className: 'groups' }, ...groups.map(group)))));
  $('benchReset').hidden = ![...placed].some((x) => paths.includes(x));
  rest();
}

/** Everything needed to reproduce what is on screen. */
function pageState() {
  const seen = (id) => ($(id).closest('[hidden]') ? null : $(id).innerText.trim() || null);
  return {
    url: location.href, screen: { width: innerWidth, height: innerHeight, zoom: devicePixelRatio, scroll: Math.round(scrollY) }, browser: navigator.userAgent, dataFrom: db().fetchedAt,
    weapon: current()?.name, state, always, busy: $('result').getAttribute('aria-busy') === 'true',
    seen: Object.fromEntries(['message', 'changes', 'stats', 'strip', 'allStats', 'notes', 'functionsNote', 'benchText', 'parts'].map((id) => [id, seen(id)])),
    build: last?.build ?? null, whole: last?.full ?? null, curve: last?.curve?.points ?? null, ...log,
  };
}

/** Without a server there is nowhere to send it: it goes to a file for whoever wrote it to pass on. */
function saveReport() {
  const text = $('reportText').value.trim(), say = (line, error = false) => { $('reportStatus').textContent = line; $('reportStatus').classList.toggle('error', error); };
  if (!text) { say(t.reportEmpty, true); $('reportText').focus(); return; }
  const at = new Date().toISOString(), name = `sommelier-${at.slice(0, 19).replace(/[:T]/g, '-')}.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ at, message: text, page: pageState() }, null, 2)], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  say(t.reportSaved(name));
  $('reportText').value = '';
  $('reportClose').textContent = t.close;
}

// Builds saved with the button: the parts are kept, to open that very one, and what was requested.
const ASKED = ['gameMode', 'weapon', 'mode', 'weight', 'minErgo', 'maxRecoil', 'maxMoa', 'optic', 'sightType', 'suppressor', 'capacity', 'magazine', 'tactical', 'fleaPrice', 'budget', 'pricedOnly', 'limited', 'flea', 'quests', 'barters', 'ergoCap', 'mountsNeedScope', 'opticOnTop', 'secondSight', 'pinned'];
let savedNow = null; // the one just saved: a note below says how long it stays
const savedKey = ({ build, weapon: w }) => JSON.stringify([w.id, state.gameMode, build.parts.map((p) => p.id).sort()]);
const savedWeapon = (x) => meta.modes[x.asked.gameMode]?.weapons.find((w) => w.id === x.asked.weapon);
const savedList = () => past.get().filter(savedWeapon);
function toggleSaved() {
  const key = savedKey(last), { build } = last, { stats: s } = build, was = past.get().some((x) => x.key === key);
  const entry = { key, at: Date.now(), ergo: s.ergo, recoilV: s.recoilV, moa: s.moa, price: build.price.total, parts: build.parts.length, pieces: build.parts.map(({ id, parent, slot }) => ({ id, parent, slot })), asked: structuredClone({ ...Object.fromEntries(ASKED.map((k) => [k, state[k]])), vetoes: here() }) };
  const kept = past.change((list) => [...(was ? [] : [entry]), ...list.filter((x) => x.key !== key)]);
  savedNow = was ? null : { key, kept };
  drawSaved();
}
/** The button, its note and how many there are. */
function drawSaved() {
  const n = savedList().length;
  $('savedCount').textContent = n ? t.savedCount(n) : '';
  if (!last) return;
  const key = savedKey(last), on = past.get().some((x) => x.key === key), just = on && savedNow?.key === key;
  $('save').hidden = last.build.fallback?.kind === 'factory';
  $('save').textContent = on ? t.saved : t.save;
  $('save').title = on ? t.unsave : '';
  $('share').hidden = $('save').hidden;
  $('share').title = t.shareNote;
  $('save').setAttribute('aria-pressed', String(on));
  $('savedNote').hidden = !just;
  $('savedNote').textContent = just ? (savedNow.kept ? t.savedNote : t.savedFailed) : '';
  $('savedNote').classList.toggle('error', just && !savedNow.kept);
}
function drawHistory() {
  const known = savedList();
  $('historyEmpty').hidden = known.length > 0;
  $('historyClear').hidden = !known.length;
  $('historyClear').classList.remove('sure');
  $('historyClear').textContent = t.clearAll;
  $('historyList').replaceChildren(...known.map((x) => { const w = savedWeapon(x); return h('li', {}, partImage({ id: w.image, short: w.short }, '512'),
    h('div', {}, h('strong', {}, w.name), h('span', {}, [`${num(Math.max(0, x.ergo))} ergo`, `${num(x.recoilV, 0)} recoil`, `${num(x.moa, 2)} MOA`, rub(x.price)].join(', ')), h('small', {}, [t.historyFacts(x.asked.gameMode === 'pve' ? 'PvE' : 'PvP', x.parts, ago(x.at)), !x.pieces && t.savedOnItsOwn].filter(Boolean).join(', '))),
    h('button', { type: 'button', className: 'main', 'aria-label': t.openGun(w.short), onclick: () => reopen(x) }, t.open),
    h('button', { type: 'button', 'aria-label': t.removeGun(w.short), onclick: () => { past.change((l) => l.filter((y) => y.key !== x.key)); drawHistory(); drawSaved(); } }, t.remove)); }));
}
/** What was requested when a saved one was opened: if it changes, the best one is searched again. What only affects the price does not count. */
const openedKey = () => { const { hasWeapon: _, fleaPrice: __, ...rest } = options(); return JSON.stringify([state.weapon, state.gameMode, rest]); };
/** Goes back to what was requested, with the same parts. The ones that used to save themselves do not have them: they are computed again. */
function reopen({ at, pieces, asked: { vetoes, ...asked } }) {
  base = null;
  Object.assign(state, structuredClone(asked));
  state.vetoes[state.weapon] = [...vetoes];
  fit();
  delete state.opened;
  if (pieces) state.opened = { at, parts: pieces, key: openedKey() };
  $('historyDialog').close();
  changed();
  scrollTo({ top: 0 });
}
/** Opens the build in the address, if there is one, and cleans the address. Filters, bans and prices stay the visitor's. */
function openLink() {
  const link = readLink(location.hash);
  if (!link) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const known = !link.broken && meta.modes[link.gameMode]?.weapons.some((w) => w.id === link.weapon);
  if (known) {
    base = null;
    if (link.weapon !== state.weapon) state.pinned = [];
    Object.assign(state, { gameMode: link.gameMode, weapon: link.weapon });
    fit();
    state.opened = { shared: true, parts: link.parts, key: openedKey() };
  }
  changed();
  if (!known) notice = () => t.brokenLink;
  return true;
}
/** Says that this is a saved or shared build, and offers to look for the best one now. */
function drawOpened() {
  $('opened').hidden = !state.opened;
  if (!state.opened) return;
  const { shared, at } = state.opened;
  $('opened').replaceChildren(h('h3', { id: 'openedTitle' }, shared ? t.sharedTitle : t.openedTitle(moment(at))), h('p', {}, shared ? t.sharedNote : t.openedNote), h('div', { className: 'tools' }, h('button', { type: 'button', onclick: async () => {
    const parts = savedKey(last);
    base = { filters: filters(), ...snapshot(last.build) };
    delete state.opened;
    keep();
    await solve();
    if (last && savedKey(last) === parts) { notice = () => (shared ? t.stillBestShared : t.stillBest); render(); }
  } }, shared ? t.sharedBest : t.openedBest)));
}

/** "3 h ago", "6 days ago". */
function ago(time) {
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000)), hours = Math.round(minutes / 60), days = Math.round(hours / 24);
  return minutes < 1 ? t.now : minutes < 60 ? t.minutes(minutes) : hours < 48 ? t.hours(hours) : t.days(days);
}

function source(offer) {
  if (!offer) return [t.noPrice, t.noOffer];
  if (offer.source === 'included') return [t.included, t.withGun];
  if (offer.source === 'flea') return [rub(offer.price), [t.market, offer.minLevel > db().fleaMinLevel ? t.level(offer.minLevel) : null, offer.at ? ago(offer.at) : null].filter(Boolean).join(', ')];
  const who = `${db().traders.find((x) => x.id === offer.trader)?.name ?? t.trader} ${offer.level}${offer.quest ? t.withQuest : ''}`;
  if (offer.source === 'barter') return [`≈ ${rub(offer.price)}`, t.barterWith(who, offer.needs.map((n) => `${n.count}\u00a0×\u00a0${n.name}${n.level ? t.orHigher(n.level) : ''}`).join(' + '))];
  return [rub(offer.price), who];
}

/** A row of the list, with its buttons always in view. */
function row({ image, name, tags = [], detail, effects = [], cost, from, depth, actions = [] }) {
  const li = h('li', {}, partImage(image), h('div', { className: 'what' }, name, ...tags, h('small', {}, detail)), h('div', { className: 'fx' }, ...effects), h('div', { className: 'cost' }, cost, h('small', {}, from)),
    h('div', { className: 'actions' }, ...actions));
  li.style.setProperty('--depth', depth);
  return li;
}

// Pin: it stays. Cross: out of this build. Forbidden: never again.
const ACTION = { pinned: 'M9 3h6M10 3v6l-3 4v2h10v-2l-3-4V3M12 15v6', here: 'M6 6l12 12M18 6L6 18', always: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M5.7 5.7l12.6 12.6' };
let tips = 0;
/** Button with an icon; on hover or keyboard focus, a tooltip says what it does. */
function iconButton(kind, name, text, notes, props) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', ACTION[kind]);
  svg.append(path);
  const tip = h('span', { className: 'actionTip', role: 'tooltip', id: `tip-${++tips}` }, h('b', {}, text), ...notes.map((line) => h('span', {}, line)));
  return h('span', { className: 'action' }, h('button', { type: 'button', 'data-do': kind, 'aria-label': `${text}: ${name}`, 'aria-describedby': tip.id, ...props }, svg), tip);
}

/** The weapon, first in the list in case it has to be bought. */
function gunRow(build, w, stock) {
  const { weapon: offer, hasWeapon: mine } = build.price, [price, from] = source(offer), saved = Boolean(state.owned[w.id]);
  const where = offer ? `${from}${offer.restricted ? t.outOfFilters : ''}` : t.notSold, used = build.parts.filter((p) => p.offer?.source === 'included').length;
  const detail = !offer?.built ? t.bareGun : stock ? t.factoryGun : t.fullGun(offer.includes, used);
  // Some traders sell it stripped for much less.
  const bare = offer?.bare && !mine && !stock ? t.soldBare(source(offer.bare)[1], source(offer.bare)[0]) : '';
  return row({ image: { id: offer?.built || stock ? w.image : w.id, short: w.short, name: w.name }, name: w.name, detail: !offer && !stock ? t.gun : detail + bare,
    cost: h('span', { className: mine ? 'good' : '' }, mine ? t.owned : price), from: mine ? (offer ? t.notAdded(price) : t.noAdd) : where, depth: 0,
    actions: [h('button', { type: 'button', id: 'gunMine', disabled: saved, title: saved ? t.savedBuild : t.skipGun, 'aria-pressed': String(mine), onclick: () => setHasWeapon(!mine) }, t.ownGun)] });
}

/** Mounts that hold a sight or a laser. `parts` comes in order: each part after its owner. */
function mountsOf(parts) {
  const holds = new Map();
  parts.forEach((p, i) => {
    const what = p.tags.includes('optic') ? 'optic' : p.tags.includes('tactical') ? 'tactical' : null;
    if (!what) return;
    for (let j = i - 1, depth = p.depth; j >= 0; j--) if (parts[j].depth < depth) { depth = parts[j].depth; if (parts[j].category === 'Mount') holds.set(j, [...new Set([...(holds.get(j) ?? []), what])]); }
  });
  return holds;
}

/** "30 rounds, load time −5%, check time −10%, malfunctions 8%". What is normal is not mentioned. */
function magazineFacts(p) {
  const percent = (x) => Math.round((x - 1) * 1000) / 10, facts = [t.rounds(p.capacity)];
  if (percent(p.load)) facts.push(t.loadFact(signed(percent(p.load), 1)));
  if (percent(p.check)) facts.push(t.checkFact(signed(percent(p.check), 1)));
  if (p.jam) facts.push(t.jamFact(num(p.jam * 100, 1)));
  return facts.join(', ');
}

function part(p, holds, stock, fresh) {
  const [price, from] = source(p.offer);
  // What changes nothing is not shown.
  const effect = (value, good, text) => (value ? h('div', { className: good ? 'good' : 'bad' }, text) : null);
  return row({ image: p, depth: Math.min(p.depth - 1, 4), cost: price, from, actions: stock ? [] : pieceActions(p),
    name: p.wiki?.startsWith('https://') ? h('a', { href: p.wiki, target: '_blank', rel: 'noreferrer', title: lang === 'es' ? p.nameEs : '' }, p.name) : p.name,
    tags: [fresh ? h('span', { className: 'new' }, t.fresh) : null],
    detail: [slotName(p.slot), p.capacity ? (p.load == null ? t.rounds(p.capacity) : magazineFacts(p)) : p.zoom ? zoomLabel(p.zoom) : p.functions?.length ? functionText(p) : holds ? t.neededFor(joined(holds.map((what) => t.holds[what]))) : null].filter(Boolean).join(', '),
    effects: [effect(p.ergo, p.ergo > 0, `${signed(p.ergo, 2)} ergo`), effect(p.recoil, p.recoil < 0, `${signed(p.recoil * 100, 2)}% recoil`)] });
}

/** What can be done with a part. If it is the only option, the buttons that remove it are off and say why. */
function pieceActions(p) {
  const lock = last.locked?.[p.id], others = colors(p.id).length - 1, pinned = state.pinned.includes(p.id);
  const also = others ? [t.alsoColors(others)] : [];
  const out = (kind, text, note) => (lock ? iconButton(kind, p.name, t.onlyOption, [...whyOnly(lock), ...(others ? [t.colorsTogether] : [])], { 'aria-disabled': 'true' })
    : iconButton(kind, p.name, text, [note, ...also], { onclick: () => veto(p.id, kind) }));
  return [iconButton('pinned', p.name, pinned ? t.unpin : t.pin, [pinned ? t.unpinNote : t.pinNote], { 'aria-pressed': String(pinned), onclick: () => toggle('pinned', p.id) }),
    out('here', t.banHere, t.banHereNote), out('always', t.banAlways, t.banAlwaysNote)];
}

// --- What to change on the weapon you already have ---
// `base` is the build before the first ban or pin. It holds while the other filters
// do not change; if the user ticked "I own this build", it is always compared with that one.
let base = null;
const filters = () => { const { banned, pinned, ...rest } = options(); return JSON.stringify([state.weapon, state.gameMode, rest]); };

/** As soon as the build is on screen, finds out which parts are the only option: those cannot be banned. */
async function findLocks(mine, opts) {
  const locks = await api('locks', opts, { pieces: [...new Set(mine.build.parts.map((p) => p.id))] }).catch(() => ({}));
  if (mine !== last) return locks;
  mine.locked = locks;
  markLocks();
  return locks;
}
function markLocks() {
  last.build.parts.forEach((p, i) => {
    const box = last.locked?.[p.id] && $('parts').children[i]?.querySelector('.actions');
    if (!box) return;
    const focused = box.contains(document.activeElement) && document.activeElement.dataset.do;
    box.replaceChildren(...pieceActions(p));
    if (focused) box.querySelector(`[data-do=${focused}]`).focus();
  });
}

/** What the app calls each filter that can leave a single option. */
const FILTER = {
  level: (f) => f.level(fleaStep() ?? state.levels[state.gameMode]),
  budget: (f) => f.budget(rub(state.budget)),
  minErgo: (f) => f.minErgo(num(state.minErgo)),
  maxRecoil: (f) => f.maxRecoil(num(state.maxRecoil)),
  maxMoa: (f) => f.maxMoa(num(state.maxMoa, 2)),
  optic: (f) => (state.optic === 'magnified' ? f.magnified : state.optic.startsWith('zoom:') ? f.zoom(zoomLabel(state.optic.slice(5).split('-').map(Number))) : f.sightNamed(db().sights.find((s) => s.id === state.optic)?.short)),
  sightType: (f) => f.sightType(t.sightTypes[state.sightType].toLowerCase()),
  capacity: (f) => f.capacity(capacity()),
  suppressor: (f) => (state.suppressor === 'yes' ? f.suppressed : f.unsuppressed),
  tactical: (f) => (state.tactical === 'any' || state.tactical === 'has:' ? f.tactical : tacticalText(state.tactical)),
};
const joined = (list, last = t.and) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${last} ${list.at(-1)}`);

/** Why a part cannot be banned, in one or two sentences. */
function whyOnly({ access, wanted, together }) {
  const name = (id) => FILTER[id]?.(t.filter) ?? t.filter[id], out = [];
  if (access.length) {
    out.push(t.whyFilters(joined(access.map((a) => name(a.id))), access.length > 1));
    const shown = access.find((a) => a.example);
    if (shown) { const [price, from] = source(shown.example.offer); out.push(t.whyExample(access.length < 2 ? 'only' : shown === access[0] ? 'first' : 'one', shown.example.name, price, from)); }
  } else if (together.length) out.push(t.whyTogether(joined(together.map(name))));
  else out.push(wanted.length ? t.whyNothing : t.whyNeeded);
  if (wanted.length) out.push(t.whyWanted(joined(wanted.map(name), t.or), access.length + together.length > 0));
  return out;
}

/** Is the goal still that of the build you already have? If not, what you want is another weapon. */
const sameGoal = () => { const o = state.owned[state.weapon]; return Boolean(o) && o.mode === state.mode && (o.mode !== 'balanced' || o.weight === state.weight / 100); };
const changesLeast = () => sameGoal() && !state.owned[state.weapon].whole;

/** What would be gained by redoing the whole weapon, or null if nothing improves. */
function gain(build, c) {
  const { full } = last;
  if (!full) return null;
  const ergo = full.stats.usefulErgo - build.stats.usefulErgo, recoil = Math.round(full.stats.recoilV) - Math.round(build.stats.recoilV);
  if (Math.abs(ergo) < 0.05 && !recoil) return null;
  const { buy } = compare(c.from.parts, full.parts), more = buy.length - c.buy.length;
  return t.rebuild(delta(ergo, recoil), more, rub(spend(buy)));
}
/** "+11 ergo and the same vertical recoil". */
const delta = (ergo, recoil) => t.delta(Math.abs(ergo) < 0.05 ? null : signed(ergo), Math.round(recoil) ? signed(recoil, 0) : null);
const spend = (parts) => parts.reduce((sum, p) => sum + (p.offer?.price ?? 0), 0);

function changesFor(build) {
  if (build.fallback?.kind === 'factory') return null;
  if (base && base.filters !== filters()) base = null;
  const owned = state.owned[state.weapon], from = owned ?? base;
  return from && { ...compare(from.parts, build.parts), from, owned: Boolean(owned) };
}

function drawChanges(build, c) {
  const box = $('changes'), total = c ? c.swaps.length + c.removed.length + c.added.length + c.moved.length : 0;
  box.hidden = !c || (!total && !c.owned);
  $('own').hidden = build.fallback?.kind === 'factory' || Boolean(c?.owned && !total);
  if (box.hidden) return;
  const names = new Map([...c.from.parts, ...build.parts].map((p) => [p.id, p.name]));
  const where = (p) => t.placeOn(slotName(p.slot), names.get(p.parent));
  const own = (it) => { state.owned[state.weapon] = it; base = null; changed(); };
  const rebuild = (whole) => { state.owned[state.weapon].whole = whole; changed(); };
  const better = c.owned ? gain(build, c) : null;
  const other = better ? [h('p', { className: 'better' }, better, ' ', h('button', { type: 'button', onclick: () => rebuild(true) }, t.seeWhole))] : [];
  const forget = h('button', { type: 'button', onclick: () => own(undefined) }, t.forget);
  if (!total) { box.replaceChildren(h('h3', { id: 'changesTitle' }, t.sameBuild), h('p', {}, t.sameBuildNote), ...other, h('div', { className: 'tools' }, forget)); return; }
  const line = (verb, name, note) => h('span', { className: verb === 'out' ? 'out' : 'in' }, h('b', {}, t.verb[verb]), ` ${name} `, note ? h('small', {}, note) : null);
  const gone = allVetoes().flatMap(colors), vetoed = (id) => gone.includes(id);
  // First what the user asked for; then, what changed as a consequence.
  const swap = ({ out, in: p }) => h('li', {}, line('out', out.name, vetoed(out.id) ? t.youBanned : null), line('in', p.name, `${where(p)}, ${source(p.offer).join(', ')}`));
  const items = [
    ...c.swaps.map((s) => [vetoed(s.out.id) || state.pinned.includes(s.in.id), swap(s)]),
    ...c.removed.map((p) => [vetoed(p.id), h('li', {}, line('out', p.name, `${where(p)}, ${vetoed(p.id) ? t.youBanned : t.noReplacement}`))]),
    ...c.added.map((p) => [state.pinned.includes(p.id), h('li', {}, line('add', p.name, `${where(p)}, ${source(p.offer).join(', ')}`))]),
    ...c.moved.map(({ part: p }) => [false, h('li', {}, line('move', p.name, t.nowOn(where(p))))]),
  ];
  const asked = items.filter(([mine]) => mine).map(([, li]) => li), rest = items.filter(([mine]) => !mine).map(([, li]) => li);
  const s = build.stats, was = c.from.stats, unpriced = c.buy.filter((p) => !p.offer).length;
  const cost = spend(c.buy), whole = c.owned && !changesLeast() && !state.opened;
  box.replaceChildren(
    h('h3', { id: 'changesTitle' }, t.changesTitle(c.owned)),
    whole ? h('p', { className: 'also' }, sameGoal() ? t.wholeSame : t.wholeOther) : '',
    ...(asked.length ? [h('ul', {}, ...asked)] : []),
    ...(asked.length && rest.length ? [h('p', { className: 'also' }, rest.length === 1 ? t.alsoOne : (c.moved.length === rest.length ? t.alsoMove : t.alsoMany)(rest.length))] : []),
    ...(rest.length ? [h('ul', {}, ...rest)] : []),
    h('p', { className: 'sum' }, `${t.against(c.owned, delta(s.usefulErgo - was.ergo, Math.round(s.recoilV) - Math.round(was.recoilV)))} ${c.buy.length ? t.buyNew(rub(cost), unpriced) : t.buyNothing}`),
    ...other,
    h('div', { className: 'tools' },
      h('button', { type: 'button', onclick: () => { if (c.owned) own(snapshot(build)); else { base = null; render(); } } }, t.changedIt),
      whole && sameGoal() ? h('button', { type: 'button', onclick: () => rebuild(false) }, t.changeLeast) : null,
      c.owned ? forget : h('button', { type: 'button', title: t.hadPreviousNote, onclick: () => { const { filters: _, ...mine } = c.from; own(mine); } }, t.hadPrevious)));
}

/** If it is still finding out whether the part is the only option, it waits for the answer. */
async function veto(id, list) {
  const mine = last;
  if (!mine.locked) { $('result').setAttribute('aria-busy', 'true'); await mine.locks; if (mine !== last) return; $('result').setAttribute('aria-busy', 'false'); }
  if (!mine.locked?.[id]) toggle(list, id);
}

let unsaved = false; // the browser did not let the bans be saved
/** Adds or removes permanent bans. It starts from what is saved, in case another tab changed something. */
function saveAlways({ add = [], remove = [] }) {
  unsaved = !forever.change((list) => [...new Set([...list, ...add])].filter((id) => !remove.includes(id)));
  always = forever.get();
}

function toggle(list, id) {
  if (!base && last && last.build.fallback?.kind !== 'factory') base = { filters: filters(), ...snapshot(last.build) };
  const all = colors(id), without = (l) => l.filter((x) => !all.includes(x)), has = (l) => l.some((x) => all.includes(x));
  if (list === 'pinned') state.pinned = state.pinned.includes(id) ? state.pinned.filter((x) => x !== id) : [...state.pinned, id];
  else {
    state.pinned = without(state.pinned);
    state.vetoes[state.weapon] = list === 'here' && !has(here()) ? [...here(), id] : without(here());
    if (list === 'always') saveAlways(has(always) ? { remove: all } : { add: [id] });
  }
  changed();
}

// Weapon types of the MOA guide. Grenade launchers are left out: MOA is not a choice there.
const MOA_TYPES = [
  ['sniper', ['Sniper rifle']], ['marksman', ['Marksman rifle']], ['machine', ['S A W', 'L M G']], ['assault', ['Assault rifle']], ['carbine', ['Assault carbine']],
  ['smg', ['SMG']], ['pistol', ['Handgun', 'Revolver Pistol']], ['shotgun', ['Shotgun', 'Revolver Shotgun']],
];
/** The accuracy of this weapon and the guide by type, to know which number to ask for. */
function syncMoa() {
  const w = current(), typical = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  $('moaNote').hidden = !w.moa;
  if (w.moa) {
    const { factory, best } = w.moa, same = factory != null && num(factory, 2) === num(best, 2);
    $('moaNote').textContent = same ? t.moaSame(num(best, 2)) : t.moaRange(factory == null ? null : num(factory, 2), num(best, 2));
  }
  const rows = MOA_TYPES.map(([name, kinds]) => { const all = db().weapons.filter((x) => x.moa && kinds.includes(x.category)); return { name: t.moaType[name], all, mine: kinds.includes(w.category) }; }).filter((r) => r.all.length);
  $('moaGuide').hidden = !rows.length;
  $('moaTable').replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ...t.moaHead.map((text) => h('th', { scope: 'col' }, text)))), h('tbody', {}, ...rows.map(({ name, all, mine }) =>
    h('tr', { className: mine ? 'mine' : '' }, h('th', { scope: 'row' }, name), h('td', {}, num(typical(all.flatMap((x) => x.moa.factory ?? [])), 1)), h('td', {}, t.orLess(num(typical(all.map((x) => x.moa.best)), 1))))))));
}

/** The flea market step your level reaches: if not chosen, the last one, which already has everything. Before the first there is none. */
const fleaStep = () => db().fleaLevels.findLast((n) => n <= (state.levels[state.gameMode] ?? Infinity)) ?? null;
/** The buttons at the top: what can be bought. */
function syncAccess() {
  const access = !state.limited ? 'any' : state.flea ? 'market' : 'traders', pressed = (b, on) => b.setAttribute('aria-pressed', String(on));
  document.querySelectorAll('[data-access]').forEach((b) => pressed(b, b.dataset.access === access));
  $('accessMore').hidden = $('questsRow').hidden = !state.limited;
  $('barters').checked = state.barters;
  $('pricedRow').hidden = state.limited;
  $('pricedOnly').disabled = $('pricedNote').hidden = Boolean(state.budget);
  $('pricedByBudget').hidden = !state.budget;
  $('pricedOnly').checked = state.pricedOnly || Boolean(state.budget);
  if (!state.limited) return;
  const set = (list, level) => { const mine = (state.loyalty[state.gameMode] ??= {}); for (const x of list) mine[x.id] = Math.min(level, x.maxLevel); changed(); };
  const traders = db().traders.filter((x) => state.barters || !x.barterOnly), most = Math.max(...traders.map((x) => x.maxLevel));
  const group = (name, list, max) => h('div', { className: 'trader', role: 'group', 'aria-label': name }, h('span', {}, name), h('div', { className: 'levels' }, ...Array.from({ length: max + 1 }, (_, i) =>
    h('button', { type: 'button', 'aria-label': i ? t.traderLevel(name, i) : t.traderNone(name), 'aria-pressed': String(list.every((x) => loyalty(x) === Math.min(i, x.maxLevel))), onclick: () => set(list, i) }, i ? String(i) : t.none))));
  const focused = $('traders').contains(document.activeElement) && document.activeElement.ariaLabel;
  $('traders').replaceChildren(group(t.allTraders, traders, most), ...traders.map((x) => group(x.name, [x], x.maxLevel)));
  if (focused) [...$('traders').querySelectorAll('button')].find((b) => b.ariaLabel === focused)?.focus();
  $('levelRow').hidden = !state.flea;
  const steps = db().fleaLevels, step = fleaStep();
  redraw($('level'), steps.map((n) => chip(`${n}+`, n === step, () => { state.levels[state.gameMode] = n; changed(); })));
  // The example comes from the widest gap between two steps: that is where the doubt is.
  const gap = (i) => steps[i + 1] - steps[i], widest = steps.slice(0, -1).reduce((best, _, i) => (gap(i) > gap(best) ? i : best), 0);
  $('levelNote').textContent = [gap(widest) > 1 && t.levelPick(steps[widest] + (gap(widest) >> 1), steps[widest]), t.levelLow(steps[0])].filter(Boolean).join(' ');
  $('quests').checked = state.quests;
}

/** Takes the state to the controls. */
function sync() {
  const press = (key, value) => document.querySelectorAll(`[data-${key}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[key] === value)));
  press('game', state.gameMode); press('suppressor', state.suppressor); press('flea', state.fleaPrice); press('mode', state.mode); press('lang', lang);
  const w = current(), standard = w.capacities.includes(w.magazine) ? w.magazine : null;
  const size = (c) => () => { state.capacity = c === w.magazine ? 'factory' : c; state.magazine = true; changed(); };
  redraw($('capacity'), w.capacities.length ? [chip(t.any, state.magazine && capacity() === null, size(null)), ...w.capacities.map((c) => chip(`${c}${c === standard ? t.factorySize : ''}`, state.magazine && capacity() === c, size(c)))] : [t.noMags]);
  priceNote();
  syncSight();
  syncTactical();
  for (const id of ['magazine', 'ergoCap', 'mountsNeedScope', 'opticOnTop', 'secondSight']) $(id).checked = state[id];
  $('weight').value = goal();
  $('weight').setAttribute('aria-valuetext', state.mode === 'balanced' ? t.mixLong(state.weight, 100 - state.weight) : t.mode[state.mode]);
  document.querySelector('[data-mode=balanced]').textContent = state.mode === 'balanced' && state.weight !== 50 ? t.mix(state.weight, 100 - state.weight) : t.mode.balanced;
  document.querySelectorAll('[data-clear]').forEach((b) => { b.hidden = state[b.dataset.clear] == null; b.previousElementSibling.classList.toggle('set', !b.hidden); });
  for (const id of ['minErgo', 'maxRecoil', 'maxMoa']) if (document.activeElement !== $(id)) $(id).value = state[id] == null ? '' : state[id].toLocaleString(t.locale, { maximumFractionDigits: id === 'maxMoa' ? 2 : 1, useGrouping: false });
  syncMoa();
  $('hasWeapon').checked = hasWeapon();
  $('hasWeapon').disabled = Boolean(state.owned[state.weapon]);
  if (document.activeElement !== $('budget')) $('budget').value = state.budget ? num(state.budget, 0) : '';
  $('budgets').replaceChildren(...[null, 150_000, 250_000, 400_000, 600_000].map((n) => chip(n ? rub(n) : t.noLimit, state.budget === n, () => { state.budget = n; changed(); })));

  syncAccess();
  // One row per part, even if several of its colors are banned.
  const once = (l) => l.filter((id, i) => l.findIndex((x) => colors(x).includes(id)) === i), tones = (id) => (colors(id).length > 1 ? t.inColors(colors(id).length) : '');
  const groups = [['pinned', t.picks.pinned, state.pinned], ['here', t.picks.here, once(here())], ['always', t.picks.always, once(always.toReversed())]].filter(([, , ids]) => ids.length);
  $('picks').hidden = !groups.length && !unsaved;
  $('picks').replaceChildren(...groups.map(([list, title, ids]) => h('section', { 'data-list': list }, h('h4', {}, `${title} (${ids.length})`), h('ul', {}, ...ids.map((id) =>
    h('li', {}, partImage({ id, short: meta.names[id] ?? '' }), h('span', {}, meta.fullNames[id] ?? id, h('small', {}, [capital(typeName(meta.kinds[id]) || t.part), list !== 'pinned' && tones(id)].filter(Boolean).join(', '))), h('button', { type: 'button', 'aria-label': t.removePart(meta.names[id] ?? id), onclick: () => toggle(list, id) }, t.remove)))))), unsaved ? h('p', { className: 'error', role: 'alert' }, t.vetoUnsaved) : '');
  drawStrip(groups.reduce((sum, [, , ids]) => sum + ids.length, 0));
}

/** Where the "What matters most to you?" control sits: 0 is recoil only and 100 is ergo only. */
const goal = () => ({ recoil: 0, ergo: 100 }[state.mode] ?? state.weight);

// --- The eight options: each button says what is chosen and opens its panel ---
const STRIP = [
  { id: 'shop', changed: () => state.limited || state.barters || (state.pricedOnly && priceMatters()),
    value: () => `${!state.limited ? t.anywhere + (state.pricedOnly && priceMatters() ? `, ${t.pricedOnly}` : '') : state.flea ? `${t.tradersMarket}${fleaStep() ? t.atLevel(fleaStep()) : ''}` : t.tradersOnly}${state.barters ? t.plusBarters : ''}`,
    reset: () => Object.assign(state, { limited: false, flea: true, quests: true, barters: false, pricedOnly: false }) }, // the levels stay on record
  { id: 'money', changed: () => state.budget || hasWeapon() || state.fleaPrice !== '24h',
    value: () => [state.budget ? t.upTo(rub(state.budget)) : t.noLimit, hasWeapon() && t.haveWeapon, state.fleaPrice === 'last' && t.lastPrice].filter(Boolean).join(', '),
    reset: () => { Object.assign(state, { budget: null, fleaPrice: '24h' }); state.hasWeapon[state.weapon] = false; } },
  { id: 'sight', changed: () => state.optic !== 'any' || state.sightType !== 'any' || !state.mountsNeedScope || !state.opticOnTop,
    value: () => ({ free: () => (state.optic === 'none' ? t.noSightOk : t.any), flat: () => t.flat, zoom: () => (state.optic === 'magnified' ? t.magnified : zoomLabel(state.optic.slice(5).split('-').map(Number))), pick: () => chosenSight()?.short ?? t.chosen })[sightKind()]() + (sightKind() === 'pick' ? '' : t.plainType[state.sightType] ?? '') + (state.secondSight && magnified() ? t.plusRedDot : ''),
    reset: () => Object.assign(state, { optic: 'any', sightType: 'any', mountsNeedScope: true, opticOnTop: true, secondSight: false }) },
  { id: 'tactical', changed: () => state.tactical !== 'none',
    value: () => ({ none: () => t.notNeeded, any: () => t.any, with: () => (marked(state.tactical).length ? capital(functionNames(marked(state.tactical)).join(' + ')) + (state.tactical.startsWith('with:') ? t.nothingElse : '') : t.any), pick: () => chosenTactical()?.short ?? t.chosen })[tacticalKind()](),
    reset: () => { state.tactical = 'none'; } },
  { id: 'suppressor', changed: () => state.suppressor !== 'any', value: () => t.suppressorIs[state.suppressor], reset: () => { state.suppressor = 'any'; } },
  { id: 'magazine', changed: () => state.capacity !== 'factory' || !state.magazine, value: () => (!state.magazine ? t.notNeeded : capacity() ? t.rounds(capacity()) : t.any), reset: () => Object.assign(state, { capacity: 'factory', magazine: true }) },
  { id: 'limits', changed: () => state.maxMoa != null,
    value: () => (state.maxMoa == null ? t.noLimit : t.moaOrLess(num(state.maxMoa, 2))),
    reset: () => Object.assign(state, { maxMoa: null }) },
  { id: 'more', changed: (picks) => !state.ergoCap || picks > 0,
    value: (picks) => [state.pinned.length > 0 && t.pinnedCount(state.pinned.length), picks > state.pinned.length && t.bannedCount(picks - state.pinned.length), !state.ergoCap && t.uncapped].filter(Boolean).join(', ') || t.asIs },
];
let panel = null;
const panelOf = (id) => document.querySelector(`[data-panel=${id}]`);
function drawStrip(picks) {
  for (const o of STRIP) {
    const b = $(`o-${o.id}`);
    b.classList.toggle('set', Boolean(o.changed(picks)));
    b.setAttribute('aria-expanded', String(panel === o.id));
    b.firstChild.textContent = t.strip[o.id];
    b.lastChild.textContent = capital(o.value(picks));
    const [back, ready] = panelOf(o.id).lastChild.children;
    if (o.reset) back.textContent = t.reset;
    ready.textContent = t.done;
  }
}
const calm = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
function openPanel(id) {
  const was = panel;
  panel = id;
  for (const o of STRIP) { panelOf(o.id).hidden = o.id !== id; $(`o-${o.id}`).setAttribute('aria-expanded', String(o.id === id)); }
  if (!id) { $(`o-${was}`)?.focus({ preventScroll: true }); $('strip').scrollIntoView({ block: 'nearest' }); return; }
  // If the panel does not fit on the screen, the page scrolls just enough to see it, keeping the options in view.
  const room = Math.min(panelOf(id).getBoundingClientRect().bottom - innerHeight + 24, $('stripTitle').getBoundingClientRect().top - 24);
  if (room > 0) scrollBy({ top: room, behavior: calm() });
}
function buildStrip() {
  $('strip').replaceChildren(...STRIP.map((o) => h('button', { type: 'button', id: `o-${o.id}`, 'aria-controls': `panel-${o.id}`, onclick: () => openPanel(panel === o.id ? null : o.id) }, h('small', {}), h('b', {}))));
  for (const o of STRIP) {
    panelOf(o.id).id = `panel-${o.id}`;
    panelOf(o.id).append(h('div', { className: 'foot' }, o.reset ? h('button', { type: 'button', className: 'reset', onclick: () => { o.reset(); if (o.id === 'limits' || o.id === 'money') document.activeElement.blur(); changed(); } }) : h('span'), h('button', { type: 'button', className: 'main', onclick: () => openPanel(null) })));
  }
}

// --- Weapon finder ---
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[-.\s×]/g, (c) => (c === '×' ? 'x' : ''));
const matches = (query, ...text) => { const all = text.map(plain); return query.trim().split(/\s+/).map(plain).filter(Boolean).every((x) => all.some((t) => t.includes(x))); };

function findWeapons(query) {
  const found = db().weapons.filter((w) => matches(query, w.name, w.nameEs, w.short, w.caliber, ...Object.values(LANGS).map((l) => l.category[w.category] ?? '')));
  // First the ones that match by short name ("M4" before "M45").
  const q = plain(query);
  const rank = (w) => (plain(w.short) === q ? 0 : plain(w.short).startsWith(q) ? 1 : 2);
  if (q) found.sort((a, b) => rank(a) - rank(b));
  return found;
}
const FEW = 12;
let finder = { rows: [], active: 0, all: false };
function openFinder(on) {
  $('finder').hidden = !on;
  $('change').setAttribute('aria-expanded', String(on));
  if (!on) { $('change').focus({ preventScroll: true }); return; }
  $('search').value = '';
  finder.all = false;
  drawFinder();
  $('search').focus();
}
function drawFinder() {
  const found = findWeapons($('search').value), kind = (w) => t.category[w.category] ?? w.category;
  if (finder.all && !$('search').value.trim()) found.sort((a, b) => kind(a).localeCompare(kind(b)) || a.short.localeCompare(b.short));
  const rows = finder.all ? found : found.slice(0, FEW);
  finder.rows = rows;
  $('weapons').replaceChildren(...(rows.length ? rows.map((w, i) => {
    const img = h('img', { src: photo(w.image, '512'), alt: '', loading: 'lazy' });
    img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
    return h('li', { id: `weapon-${i}`, role: 'option', title: w.name, onclick: () => choose(w) }, img, w.short, h('small', {}, kind(w)));
  }) : [h('li', { className: 'none' }, t.noWeapons)]));
  $('allWeapons').hidden = found.length <= rows.length;
  $('allWeapons').textContent = t.allWeapons(found.length);
  markWeapon(0);
}
function markWeapon(i) {
  if (!finder.rows.length) { $('search').removeAttribute('aria-activedescendant'); return; }
  finder.active = (i + finder.rows.length) % finder.rows.length;
  $('weapons').querySelectorAll('[role=option]').forEach((li, n) => li.setAttribute('aria-selected', String(n === finder.active)));
  $('search').setAttribute('aria-activedescendant', `weapon-${finder.active}`);
}
function listenFinder() {
  $('change').addEventListener('click', () => openFinder($('finder').hidden));
  $('finderClose').addEventListener('click', () => openFinder(false));
  $('allWeapons').addEventListener('click', () => { finder.all = true; drawFinder(); $('search').focus({ preventScroll: true }); });
  $('search').addEventListener('input', () => { finder.all = false; drawFinder(); });
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); markWeapon(finder.active + (e.key === 'ArrowDown' ? 1 : -1)); $(`weapon-${finder.active}`)?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (finder.rows[finder.active]) choose(finder.rows[finder.active]); }
    else if (e.key === 'Escape') { e.preventDefault(); openFinder(false); }
  });
}

// --- Sights: any, no magnification, by zoom or a specific one, only those that fit the weapon ---
const FLAT = 'zoom:1';
const zoomLabel = (zoom) => zoom.map((z) => `${num(z, 2)}x`).join(' / ');
const zoomKey = (s) => s.zoom.join('-');
const sights = () => current().sights.map((i) => db().sights[i]);
/** Compares number by number; if one list is the start of the other, the short one goes first. */
const inOrder = (a, b) => { const i = a.findIndex((x, k) => x !== b[k]); return i < 0 ? a.length - b.length : b[i] === undefined ? 1 : a[i] - b[i]; };
const byZoom = (a, b) => a.zoom[0] - b.zoom[0] || a.zoom.length - b.zoom.length || inOrder(a.zoom, b.zoom); // 1x, 1x / 4x, 1x / 6x, 1x / 3x / 9x, 2x, 2x / 8x…
const zoomsOf = (list) => [...new Map([...list].sort(byZoom).map((s) => [zoomKey(s), s.zoom]))];
const TYPES = ['any', 'normal', 'thermal', 'night'];
const typesOf = (list) => TYPES.filter((type) => type === 'any' || list.some((s) => s.type === type));
const ofType = (list, type) => (type === 'any' ? list : list.filter((s) => s.type === type));
/** Does any of these sights satisfy the button or the zoom requested? */
const anyFits = (list, optic) => (optic === 'magnified' ? list.some((s) => s.zoom.at(-1) >= 2) : ['any', 'none'].includes(optic) || list.some((s) => s.id === optic || `zoom:${zoomKey(s)}` === optic));
const facts = (s) => [zoomLabel(s.zoom), t.sightTypeName[s.type]].filter(Boolean).join(', ');
const chosenSight = () => db().sights.find((s) => s.id === state.optic);
const sightText = (optic) => (optic.startsWith('zoom:') ? t.zoomSight(zoomLabel(optic.slice(5).split('-').map(Number))) : db().sights.find((s) => s.id === optic)?.name ?? t.thatSight);
/** Which of the four buttons matches what is chosen. */
const sightKind = () => (['any', 'none'].includes(state.optic) ? 'free' : state.optic === FLAT ? 'flat' : state.optic === 'magnified' || state.optic.startsWith('zoom:') ? 'zoom' : 'pick');
/** The second sight is offered only next to a magnified one. */
const magnified = () => sightKind() === 'zoom' || (sightKind() === 'pick' && Math.max(...(chosenSight()?.zoom ?? [1])) > 1);
const setSight = (optic) => { state.optic = optic; changed(); };
const setType = (type) => {
  state.sightType = type;
  // If there are no sights of that type with the requested zoom, any of the type will do.
  const list = ofType(sights(), type);
  if (!anyFits(list, state.optic)) state.optic = sightKind() === 'zoom' && anyFits(list, 'magnified') ? 'magnified' : 'any';
  changed();
};
/** Rebuilds a row of buttons without the keyboard losing its place. */
function redraw(row, chips) {
  const focused = row.contains(document.activeElement);
  row.replaceChildren(...chips);
  if (focused) row.querySelector('[aria-pressed=true]')?.focus();
}
const chip = (text, on, onclick) => h('button', { type: 'button', 'aria-pressed': String(on), onclick }, text);

function syncSight() {
  const kind = sightKind(), types = typesOf(sights()), all = kind === 'pick' ? sights() : ofType(sights(), state.sightType), zooms = zoomsOf(all).filter(([key]) => key !== '1');
  const enabled = { free: true, flat: all.some((s) => zoomKey(s) === '1'), zoom: zooms.length > 0, pick: all.length > 0 };
  document.querySelectorAll('[data-sight]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.sight === kind)); b.disabled = !enabled[b.dataset.sight]; });
  $('noSightRow').hidden = kind !== 'free';
  $('secondSightRow').hidden = !magnified();
  $('noSight').checked = state.optic === 'none';
  $('sightTypesRow').hidden = kind === 'pick' || types.length < 3; // with a single type there is nothing to choose
  redraw($('sightTypes'), types.map((type) => chip(t.sightTypes[type], state.sightType === type, () => setType(type))));
  $('zoomsRow').hidden = kind !== 'zoom';
  if (kind === 'zoom') {
    redraw($('zooms'), [chip(t.any, state.optic === 'magnified', () => setSight('magnified')),
      ...zooms.map(([key, zoom]) => chip(zoomLabel(zoom), state.optic === `zoom:${key}`, () => setSight(`zoom:${key}`)))]);
  }
  const s = kind === 'pick' ? chosenSight() : null;
  $('chosen').hidden = !s;
  if (s) $('chosen').replaceChildren(partImage(s), h('div', {}, s.name, h('small', {}, facts(s))), h('button', { type: 'button', onclick: () => openPicker(sightPicker) }, t.change));
}

// --- Laser and flashlight: any, by function or a specific model ---
const FUNCTIONS = ['light', 'laser', 'irLight', 'irLaser'];
const functionNames = (list) => list.map((f) => t.function[f]);
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const tacticals = () => current().tacticals.map((i) => db().tacticals[i]);
const chosenTactical = () => db().tacticals.find((x) => x.id === state.tactical);
const functionKey = (s) => s.functions.join('-');
const functionRank = (s) => s.functions.map((f) => FUNCTIONS.indexOf(f));
const byFunction = (a, b) => a.functions.length - b.functions.length || inOrder(functionRank(a), functionRank(b));
const functionLabel = (list) => (list.length === 1 ? t.onlyFunction(t.function[list[0]]) : capital(functionNames(list).join(' + ')));
const functionsIn = (list) => [...new Map(list.filter((s) => s.functions.length).sort(byFunction).map((s) => [functionKey(s), s.functions]))];
const functionText = ({ functions, laser }) => (functions.length ? functions.map((f) => (f === 'laser' && laser ? t.laserColor[laser] : t.function[f])).join(' + ') : t.unclassified);
const tacticalFacts = (s) => capital(functionText(s));
const tacticalKind = () => (['none', 'any'].includes(state.tactical) ? state.tactical : /^(with|has):/.test(state.tactical) ? 'with' : 'pick');
/** Ticked functions. 'has:' asks for at least those; 'with:', those and nothing else. */
const marked = (wanted) => wanted.slice(wanted.indexOf(':') + 1).split('-').filter(Boolean);
const withAll = (list, functions) => list.filter((s) => functions.every((f) => s.functions.includes(f)));
const exactly = (list, functions) => list.some((s) => functionKey(s) === functions.join('-'));
const tacticalFits = (list, wanted) => ['none', 'any'].includes(wanted) || (wanted.startsWith('has:') && withAll(list, marked(wanted)).length > 0) || list.some((s) => s.id === wanted || `with:${functionKey(s)}` === wanted);
const tacticalText = (wanted) => (/^(with|has):/.test(wanted) ? t.deviceWith(functionNames(marked(wanted)).join(' + ')) : db().tacticals.find((x) => x.id === wanted)?.name ?? t.thatDevice);
const setTactical = (wanted) => { state.tactical = wanted; changed(); };

/** The checkboxes: a function that no device of the weapon has together with what is ticked gets disabled. */
function syncFunctions(all) {
  const want = marked(state.tactical), fits = withAll(all, want), only = state.tactical.startsWith('with:');
  const blocked = FUNCTIONS.filter((f) => !want.includes(f) && !withAll(all, [...want, f]).length);
  document.querySelectorAll('[data-function]').forEach((box) => { box.checked = want.includes(box.dataset.function); box.disabled = blocked.includes(box.dataset.function); });
  const alone = want.length > 0 && exactly(all, want);
  $('onlyThose').checked = only;
  $('onlyThose').disabled = !alone;
  const count = only ? fits.filter((s) => s.functions.length === want.length).length : fits.length;
  const always = FUNCTIONS.filter((f) => !want.includes(f) && fits.every((s) => s.functions.includes(f)));
  $('functionsNote').textContent = !want.length ? t.functionsHint : [
    t.devices(count),
    alone ? '' : always.length ? t.alwaysWith(joined(functionNames(always)), always.length > 1) : t.noneAlone,
    blocked.length ? t.noneBoth(functionNames(blocked)) : ''].filter(Boolean).join(' ');
}
function markFunctions() {
  const want = FUNCTIONS.filter((f) => document.querySelector(`[data-function=${f}]`).checked);
  // "No other functions" only stays if such a device exists.
  setTactical(`${$('onlyThose').checked && exactly(tacticals(), want) ? 'with' : 'has'}:${want.join('-')}`);
}

function syncTactical() {
  const kind = tacticalKind(), all = tacticals();
  document.querySelectorAll('[data-tactical]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.tactical === kind)); b.disabled = b.dataset.tactical !== 'none' && !all.length; });
  $('functions').hidden = kind !== 'with';
  if (kind === 'with') syncFunctions(all);
  const s = kind === 'pick' ? chosenTactical() : null;
  $('chosenTactical').hidden = !s;
  if (s) $('chosenTactical').replaceChildren(partImage(s), h('div', {}, s.name, h('small', {}, tacticalFacts(s))), h('button', { type: 'button', onclick: () => openPicker(tacticalPicker) }, t.change));
}

function partImage(s, size = 'icon') {
  const img = h('img', { src: photo(s.id, size), alt: '', loading: 'lazy' });
  // If the large image is missing, the small one will do.
  img.addEventListener('error', () => { if (size === 'icon') img.remove(); else { size = 'icon'; img.src = photo(s.id, 'icon'); } });
  // The short name goes on top, like in the game's inventory.
  return h('span', { className: 'thumb' }, img, h('b', { 'aria-hidden': 'true', title: s.short }, s.short));
}

/** Cheapest offer of a part with the ticked traders (the same as in the engine). */
function partOffer(s) {
  const a = options().availability;
  const open = (o) => !a || ((a.traders[o.trader] ?? 0) >= o.level && (a.quests || !o.quest));
  const offers = s.offers.filter(open).map((o) => ({ source: 'trader', ...o }));
  if (state.barters) offers.push(...(s.barters ?? []).filter(open).map((o) => ({ source: 'barter', ...o, price: state.fleaPrice === 'last' ? o.priceLast : o.price })));
  const flea = state.fleaPrice === 'last' ? s.fleaLast : s.flea;
  if (flea != null && (!a || (a.flea && (a.level ?? Infinity) >= (s.fleaLevel ?? 0)))) offers.push({ source: 'flea', price: flea, at: s.fleaAt, minLevel: s.fleaLevel });
  return offers.sort((x, y) => x.price - y.price)[0] ?? null;
}

// --- Dialog to choose a specific part. Each catalog says what it lists, how it groups it and what choosing does ---
const sightPicker = {
  text: () => t.sightPicker,
  list: sights, types: () => typesOf(sights()), selected: () => state.optic, choose: setSight,
  groupOf: zoomKey, groups: (list) => zoomsOf(list).map(([key, zoom]) => [key, zoomLabel(zoom)]), facts, sort: byZoom,
  // If a zoom or a type was already requested, it starts filtered by it.
  start: () => ({ group: state.optic.startsWith('zoom:') ? state.optic.slice(5) : null, type: sightKind() === 'pick' ? 'any' : state.sightType }),
};
const tacticalPicker = {
  text: () => t.tacticalPicker,
  list: tacticals, types: () => [], selected: () => state.tactical, choose: setTactical,
  groupOf: functionKey, groups: (list) => functionsIn(list).map(([key, l]) => [key, functionLabel(l)]), facts: tacticalFacts, sort: byFunction,
  start: () => ({ group: state.tactical.startsWith('with:') ? state.tactical.slice(5) : null, type: 'any' }),
};
let picker = null, filter = { group: null, type: 'any' };
function openPicker(catalog) {
  picker = catalog;
  filter = picker.start();
  const text = picker.text();
  $('pickTitle').textContent = text.title(current().short);
  $('pickSearch').value = '';
  $('pickSearch').placeholder = text.placeholder;
  $('pickSort').replaceChildren(...[['ergo', t.bestErgo], ['price', t.cheapest], ['group', text.sort]].map(([value, label]) => h('option', { value }, label)));
  drawPicker();
  $('pickDialog').showModal();
  $('pickDialog').scrollTop = 0;
}
function drawPicker() {
  const types = picker.types(), all = ofType(picker.list(), filter.type), query = $('pickSearch').value, sort = $('pickSort').value;
  const groups = picker.groups(all);
  if (!groups.some(([key]) => key === filter.group)) filter.group = null; // that group does not exist in the chosen type
  const only = (change) => () => { Object.assign(filter, change); drawPicker(); };
  $('pickKinds').hidden = types.length < 3;
  redraw($('pickKinds'), types.map((type) => chip(t.sightTypes[type], filter.type === type, only({ type }))));
  redraw($('pickGroups'), [chip(picker.text().all, filter.group === null, only({ group: null })), ...groups.map(([key, text]) => chip(text, filter.group === key, only({ group: key })))]);
  const mustBuy = state.limited || state.pricedOnly || state.budget != null;
  const rows = all.filter((s) => (filter.group === null || picker.groupOf(s) === filter.group) && matches(query, s.name, s.short, picker.facts(s))).map((s) => ({ s, offer: partOffer(s) }));
  const price = (x) => x.offer?.price ?? Infinity;
  const cheaper = (a, b) => (price(a) === price(b) ? 0 : price(a) - price(b));
  rows.sort((a, b) => (sort === 'price' ? cheaper(a, b) : sort === 'group' ? picker.sort(a.s, b.s) : 0) || b.s.ergo - a.s.ergo || a.s.weight - b.s.weight || cheaper(a, b) || a.s.name.localeCompare(b.s.name));
  $('pickCount').textContent = rows.length ? `${picker.text().count(rows.length)}. ${t.mountAdded}` : picker.text().empty;
  $('pickList').replaceChildren(...rows.map(({ s, offer }) => {
    const [cost, from] = source(offer), blocked = !offer && mustBuy;
    return h('li', {}, h('button', { type: 'button', disabled: blocked, 'aria-pressed': String(s.id === picker.selected()), onclick: () => { $('pickDialog').close(); picker.choose(s.id); } },
      partImage(s), h('span', { className: 'name' }, s.name),
      h('span', { className: 'facts' }, h('b', {}, picker.facts(s)), h('span', {}, `${signed(s.ergo, 2)} ergo`), h('span', {}, `${num(s.weight * 1000, 0)} g`), h('span', {}, blocked ? t.unavailable : cost), blocked ? null : h('small', {}, from))));
  }));
}

/** If the new weapon does not admit the requested sight or magazine, it goes back to the general option and says so. */
let notice = null;
function fit() {
  const w = current(), lost = [];
  if (state.capacity !== 'factory' && state.capacity !== null && !w.capacities.includes(state.capacity)) { const was = state.capacity; lost.push(() => t.lostMag(was)); state.capacity = 'factory'; }
  if (state.sightType !== 'any' && !typesOf(sights()).includes(state.sightType)) { const was = state.sightType; lost.push(() => t.lostType(t.sightTypes[was].toLowerCase())); state.sightType = 'any'; }
  // A sight chosen by name does not depend on the type.
  if (!anyFits(sightKind() === 'pick' ? sights() : ofType(sights(), state.sightType), state.optic) && state.optic !== 'magnified') { const was = state.optic; lost.push(() => t.lostSight(sightText(was))); state.optic = 'any'; }
  if (!tacticalFits(tacticals(), state.tactical)) { const was = state.tactical, any = tacticals().length > 0; lost.push(() => t.lostTactical(tacticalText(was), any)); state.tactical = any ? 'any' : 'none'; }
  notice = lost.length ? () => t.notAccepted(lost.map((f) => f())) : null; // written when shown, in the language of that moment
}
const capacity = () => (state.capacity === 'factory' ? (current().capacities.includes(current().magazine) ? current().magazine : null) : state.capacity);

function choose(w) {
  // Pinned parts belong to another weapon. The bans of each build are remembered.
  if (w.id !== state.weapon) state.pinned = [];
  state.weapon = w.id;
  openFinder(false);
  changed();
}

function listen() {
  buildStrip();
  listenFinder();
  const sightActions = { free: () => setSight('any'), flat: () => setSight(FLAT), zoom: () => { if (sightKind() !== 'zoom') setSight('magnified'); }, pick: () => openPicker(sightPicker) };
  const tacticalActions = { none: () => setTactical('none'), any: () => setTactical('any'), pick: () => openPicker(tacticalPicker),
    with: () => { if (tacticalKind() !== 'with') setTactical('has:'); } };
  document.querySelectorAll('[data-function], #onlyThose').forEach((b) => b.addEventListener('change', markFunctions));
  document.querySelectorAll('[data-flea]').forEach((b) => b.addEventListener('click', () => { state.fleaPrice = b.dataset.flea; changed(); }));
  document.querySelectorAll('[data-tactical]').forEach((b) => b.addEventListener('click', tacticalActions[b.dataset.tactical]));
  document.querySelectorAll('[data-sight]').forEach((b) => b.addEventListener('click', sightActions[b.dataset.sight]));
  $('noSight').addEventListener('change', () => setSight($('noSight').checked ? 'none' : 'any'));
  $('reportOpen').addEventListener('click', () => { $('reportStatus').textContent = ''; $('reportClose').textContent = t.cancel; $('reportDialog').showModal(); $('reportText').focus(); });
  $('reportClose').addEventListener('click', () => $('reportDialog').close());
  document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => useLang(b.dataset.lang)));
  $('save').addEventListener('click', toggleSaved);
  past.onOther(() => { drawSaved(); if ($('historyDialog').open) drawHistory(); });
  $('historyOpen').addEventListener('click', () => { drawHistory(); $('historyDialog').showModal(); });
  $('historyClose').addEventListener('click', () => $('historyDialog').close());
  // Deleting them all asks for confirmation on the same button.
  $('historyClear').addEventListener('click', () => {
    if (!$('historyClear').classList.contains('sure')) { $('historyClear').classList.add('sure'); $('historyClear').textContent = t.clearSure(savedList().length); return; }
    past.change(() => []); savedNow = null; drawHistory(); drawSaved(); $('historyClose').focus();
  });
  $('historyClear').addEventListener('blur', () => { $('historyClear').classList.remove('sure'); $('historyClear').textContent = t.clearAll; });
  $('reportSave').addEventListener('click', saveReport);
  $('pickClose').addEventListener('click', () => $('pickDialog').close());
  $('pickDialog').addEventListener('click', (e) => { if (e.target === $('pickDialog')) $('pickDialog').close(); }); // click outside
  $('pickSearch').addEventListener('input', drawPicker);
  $('pickSort').addEventListener('change', drawPicker);
  $('controls').addEventListener('submit', (e) => e.preventDefault());
  const aim = (value, delay) => { state.mode = value === 0 ? 'recoil' : value === 100 ? 'ergo' : 'balanced'; if (state.mode === 'balanced') state.weight = value; changed(delay); };
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => aim({ recoil: 0, balanced: 50, ergo: 100 }[b.dataset.mode], 0)));
  $('weight').addEventListener('input', () => aim(Number($('weight').value), 200));
  document.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => { state[b.dataset.clear] = null; b.previousElementSibling.focus(); b.previousElementSibling.value = ''; changed(); }));
  for (const id of ['minErgo', 'maxRecoil', 'maxMoa']) {
    $(id).addEventListener('input', () => {
      const n = parseFloat($(id).value.replace(',', '.').replace(/[^\d.]/g, ''));
      state[id] = Number.isFinite(n) ? Math.min(n, { minErgo: 300, maxRecoil: 10_000, maxMoa: 1000 }[id]) : null;
      changed(400);
    });
    $(id).addEventListener('blur', sync);
  }
  document.querySelectorAll('[data-game]').forEach((b) => b.addEventListener('click', () => { state.gameMode = b.dataset.game; footer(); changed(); }));
  document.querySelectorAll('[data-suppressor]').forEach((b) => b.addEventListener('click', () => { state.suppressor = b.dataset.suppressor; changed(); }));
  for (const id of ['magazine', 'pricedOnly', 'ergoCap', 'mountsNeedScope', 'opticOnTop', 'secondSight']) $(id).addEventListener('change', () => { state[id] = $(id).checked; changed(); });
  document.querySelectorAll('[data-access]').forEach((b) => b.addEventListener('click', () => { state.limited = b.dataset.access !== 'any'; if (state.limited) state.flea = b.dataset.access === 'market'; changed(); }));
  $('hasWeapon').addEventListener('change', () => setHasWeapon($('hasWeapon').checked));
  $('barters').addEventListener('change', () => { state.barters = $('barters').checked; changed(); });
  $('quests').addEventListener('change', () => { state.quests = $('quests').checked; changed(); });
  $('budget').addEventListener('input', () => { state.budget = Number($('budget').value.replace(/\D/g, '').slice(0, 9)) || null; changed(500); });
  $('budget').addEventListener('blur', sync);
  $('weaponImage').addEventListener('error', () => { $('weaponImage').style.visibility = 'hidden'; });
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { state.view = b.dataset.view; keep(); if (last) drawView(); }));
  $('showEmpty').addEventListener('change', () => { state.showEmpty = $('showEmpty').checked; keep(); drawBench(); });
  $('benchReset').addEventListener('click', () => { delete state.placed[state.weapon]; keep(); drawBench(); });
  $('own').addEventListener('click', () => { state.owned[state.weapon] = snapshot(last.build); base = null; changed(); });
  $('share').addEventListener('click', async () => {
    const link = location.origin + location.pathname + linkTo({ gameMode: state.gameMode, weapon: last.weapon.id, parts: last.build.parts });
    try { await navigator.clipboard.writeText(link); $('share').textContent = t.linkCopied; } catch { $('share').textContent = t.notCopied; }
    setTimeout(() => { $('share').textContent = t.share; }, 1800);
  });
  addEventListener('hashchange', openLink);
  $('copy').addEventListener('click', async () => {
    const { build, weapon } = last;
    const text = [t.copyHead(weapon.name, num(Math.max(0, build.stats.ergo)), num(build.stats.recoilV, 0), rub(build.price.total)),
      `${weapon.name} (${build.price.hasWeapon ? t.copyOwned : source(build.price.weapon).join(', ')})`,
      ...build.parts.map((p) => `${'  '.repeat(p.depth)}${p.name} (${source(p.offer).join(', ')})`)].join('\n');
    try { await navigator.clipboard.writeText(text); $('copy').textContent = t.copied; } catch { $('copy').textContent = t.notCopied; }
    setTimeout(() => { $('copy').textContent = t.copy; }, 1800);
  });
  // On scrolling down, the result and the options stay at hand in a bar.
  new IntersectionObserver(([e]) => { const on = !e.isIntersecting && e.boundingClientRect.bottom < 0; $('mini').classList.toggle('on', on); $('mini').inert = !on; $('mini').ariaHidden = String(!on); }).observe($('strip'));
  $('toOptions').addEventListener('click', () => $('stripTitle').scrollIntoView({ block: 'start', behavior: calm() }));
  let width = innerWidth;
  addEventListener('resize', () => { if (last && innerWidth !== width) { width = innerWidth; drawView(); } });
}

/** Switches language without computing anything again: it rewrites what is on screen. */
function useLang(code) {
  state.lang = code;
  setLang(code);
  keep();
  $('copy').textContent = t.copy;
  $('share').textContent = t.share;
  footer();
  sync();
  if (!$('finder').hidden) drawFinder();
  drawSaved();
  if (last) render();
  if (last || failure) banner();
}

const moment = (time) => new Date(time).toLocaleString(t.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** What the chosen price is, when tarkov.dev checked it and when it was downloaded. */
function priceNote() {
  const { checkedAt, fetchedAt } = db(), fetched = Date.parse(fetchedAt);
  $('priceNote').replaceChildren(
    state.fleaPrice === 'last' ? t.priceLast : t.priceAverage,
    h('span', {}, t.checked(moment(checkedAt), ago(checkedAt))),
    h('span', {}, t.updated(moment(fetched), ago(fetched))));
}

function footer() {
  const date = new Date(db().fetchedAt).toLocaleDateString(t.locale, { dateStyle: 'long' });
  $('footer').replaceChildren(t.dataFrom, h('a', { href: 'https://tarkov.dev', target: '_blank', rel: 'noreferrer' }, 'tarkov.dev'), t.footer(date));
}

try {
  const res = await fetch('./meta.json');
  if (!res.ok) throw new Error(`meta.json: ${res.status}`);
  meta = await res.json();
  start(meta.version);
  // The PC version kept these bans in a file: they are brought over only once.
  if (!forever.exists() && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    const old = await fetch('./settings.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (old) forever.change(() => old.banned.filter((id) => meta.names[id]));
  }
  always = forever.get();
  forever.onOther(() => { always = forever.get(); changed(); });
  if (!meta.modes[state.gameMode]) state.gameMode = 'regular';
  if (!current()) { state.weapon = db().weapons.find((w) => w.name.startsWith('Colt M4A1')).id; state.pinned = []; }
  if (state.traders) {
    if (state.limited) for (const [mode, { traders }] of Object.entries(meta.modes)) for (const t of traders) state.loyalty[mode][t.id] ??= 1;
    delete state.traders;
  }
  $('setup').hidden = false;
  listen();
  footer();
  drawSaved();
  if (!openLink()) changed();
} catch (e) {
  console.error(e);
  message(t.loadError, true);
}
