import { drawChart } from './chart.js';
import { compare, snapshot } from './changes.js';
import { h } from './dom.js';
import { pathsOf, steps } from './bench.js';
import { iconsFor, typeName } from './icons.js';
import { ask, start } from './engine.js';
import { stored } from './stored.js';

const $ = (id) => document.getElementById(id);
const num = (n, d = 1) => n.toLocaleString('es-AR', { maximumFractionDigits: d });
const signed = (n, d = 1) => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n), d);
const rub = (n) => `${num(n, 0)} ₽`;
const photo = (id, size) => `https://assets.tarkov.dev/${id}-${size}.webp`;

const CATEGORY = {
  'Assault rifle': 'Fusil de asalto', 'Assault carbine': 'Carabina', SMG: 'Subfusil', Handgun: 'Pistola', Shotgun: 'Escopeta', 'Marksman rifle': 'Fusil de tirador',
  'Sniper rifle': 'Francotirador', 'S A W': 'Ametralladora ligera', 'L M G': 'Ametralladora', 'Grenade launcher': 'Lanzagranadas', 'Revolver Pistol': 'Revólver',
  'Revolver Shotgun': 'Escopeta revólver', 'Revolver Launcher': 'Lanzagranadas',
};
const SLOT = {
  pistol_grip: 'Empuñadura', pistolgrip: 'Empuñadura', magazine: 'Cargador', reciever: 'Receptor', stock: 'Culata', charge: 'Palanca de carga', barrel: 'Cañón',
  handguard: 'Guardamanos', mount: 'Montura', muzzle: 'Bocacha', scope: 'Mira', sight_rear: 'Mira trasera', sight_front: 'Mira delantera', tactical: 'Táctico',
  gas_block: 'Bloque de gases', launcher: 'Lanzagranadas', foregrip: 'Agarre', equipment: 'Accesorio', flashlight: 'Linterna', bipod: 'Bípode', nvg: 'Visor',
  trigger: 'Gatillo', hammer: 'Martillo', catch: 'Retén',
};
const slotName = (raw) => SLOT[raw.replace(/^mod_/, '').replace(/_?\d+$/, '').replace(/_(akms|axis)$/, '')] ?? raw.replace(/^mod_/, '').replaceAll('_', ' ');

const KEY = 'armero:v1'; // el nombre viejo de la app: cambiarlo borraría lo guardado
const state = {
  gameMode: 'regular', weapon: null, mode: 'balanced', weight: 50, minErgo: null, maxRecoil: null, maxMoa: null, optic: 'any', sightType: 'any', suppressor: 'any', capacity: 'factory', magazine: true, tactical: 'none',
  fleaPrice: '24h', budget: null, pricedOnly: false, limited: false, flea: true, levels: {}, loyalty: {}, quests: true, barters: false, ergoCap: true, mountsNeedScope: true, opticOnTop: true, secondSight: false, pinned: [],
  vetoes: {}, // vetos de una sola build, por arma; los de siempre están en `always`
  hasWeapon: {}, // armas que el usuario ya tiene: no se suman al precio
  owned: {}, // la build que el usuario ya armó, por arma
  view: 'list', // pestaña abierta: list, bench, curve o stats
  showEmpty: false, placed: {}, // vista de armado: piezas tildadas, por arma
  layout: 1,
};
try { Object.assign(state, JSON.parse(localStorage.getItem(KEY)) ?? {}); } catch { /* sin estado guardado */ }
// Antes cada límite valía sólo con el objetivo opuesto: el que estaba guardado sin usarse no tiene que aparecer de golpe.
if (state.layout < 2) { if (state.mode !== 'recoil') state.minErgo = null; if (state.mode !== 'ergo') state.maxRecoil = null; state.layout = 2; }
delete state.ergoOp; // hubo un selector de menos que, igual, etc.
// Versiones anteriores guardaban "30 o más" y "réflex".
if ('minCapacity' in state) { state.capacity = state.minCapacity === 'factory' ? 'factory' : state.minCapacity || null; delete state.minCapacity; }
if (typeof state.tactical === 'boolean') state.tactical = state.tactical ? 'any' : 'none';
if (state.optic === 'reflex') state.optic = 'zoom:1';

// Los niveles de comerciantes eran los mismos en los tres modos, y el que no se tocaba valía 1.
if (state.traders) {
  for (const mode of ['regular', 'pve']) state.loyalty[mode] = { ...state.traders };
}

// Antes los vetos eran una sola lista: quedan como vetos de la build que estaba abierta.
if (state.banned?.length && state.weapon) state.vetoes[state.weapon] ??= state.banned;
delete state.banned;

// Las builds marcadas antes no guardaban con qué objetivo se armaron.
for (const o of Object.values(state.owned)) if (o && !o.mode) Object.assign(o, { mode: state.mode, weight: state.weight / 100 });

let meta, last = null, sequence = 0, timer;
const db = () => meta.modes[state.gameMode];
const current = () => db().weapons.find((w) => w.id === state.weapon);

// Vetos para siempre e historial: cada uno en su lugar, así dos pestañas no se pisan.
const forever = stored('armero:always', []), past = stored('armero:history', []);
let always = []; // vetos para siempre
const here = () => state.vetoes[state.weapon] ?? [];
/** La pieza y sus otros colores: se vetan juntos. */
const colors = (id) => meta.variants[id] ?? [id];
const allVetoes = () => [...new Set([...always, ...here()])];

const limits = () => ({ minErgo: state.minErgo, maxRecoil: state.maxRecoil });
/** Con una build propia guardada, el arma también es tuya. */
const hasWeapon = () => Boolean(state.hasWeapon[state.weapon] || state.owned[state.weapon]);
const setHasWeapon = (on) => { state.hasWeapon[state.weapon] = on; changed(); };
/** Nivel con cada comerciante en este modo de juego; sin tocar, el máximo. */
const loyalty = (t) => state.loyalty[state.gameMode]?.[t.id] ?? t.maxLevel;

function options() {
  const { mode, optic, sightType, suppressor, magazine, tactical, fleaPrice, budget, pricedOnly, barters, ergoCap, mountsNeedScope, opticOnTop, secondSight, pinned } = state;
  return {
    mode, weight: state.weight / 100, ...limits(), maxMoa: state.maxMoa, optic, sightType, suppressor, capacity: magazine ? capacity() : null, magazine, tactical, fleaPrice, budget, hasWeapon: hasWeapon(), pricedOnly, barters, ergoCap, mountsNeedScope, opticOnTop, secondSight: secondSight && magnified(), banned: allVetoes(), pinned,
    availability: state.limited ? { flea: state.flea, level: state.levels[state.gameMode] ?? null, quests: state.quests, traders: Object.fromEntries(db().traders.map((t) => [t.id, loyalty(t)])) } : null,
  };
}

// Para los reportes: los últimos pedidos al motor y los errores de la página.
const log = { requests: [], errors: [] };
const note = (list, entry) => { list.push({ at: new Date().toISOString(), ...entry }); if (list.length > 12) list.shift(); };
addEventListener('error', (e) => note(log.errors, { text: e.message ?? 'no cargó un archivo', stack: e.error?.stack }));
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
  clearTimeout(remembering);
  const w = current();
  $('result').setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => { if (mine === sequence) $('busy').hidden = false; }, 700);
  try {
    const opts = options();
    // Con tu arma marcada se piden las dos: la que cambia lo menos posible y la mejor desde cero.
    const least = changesLeast() ? { ...opts, keep: state.owned[w.id].parts.map(({ id, parent, slot }) => ({ id, parent, slot })) } : null;
    const [full, near] = await Promise.all([api('optimize', opts), least && api('optimize', least)]);
    if (mine !== sequence) return;
    const build = near ?? full;
    last = { build, full: near && !near.fallback && !full.fallback ? full : null, opts, weapon: w, limits: limits() };
    const warnings = [build.fallback && fallbackText(build.fallback, w), gunWarning(build, w)].filter(Boolean);
    message(warnings.join(' ') || null, warnings.length > 0);
    $('build').hidden = false; // antes de dibujar: el gráfico mide su contenedor
    render();
    if (build.fallback?.kind !== 'factory') { last.locks = findLocks(last, near ? least : opts); remembering = setTimeout(remember, SEEN_AFTER, last); }
  } catch (e) {
    if (mine !== sequence) return;
    last = null;
    $('build').hidden = true;
    $('stats').replaceChildren();
    $('miniStats').replaceChildren();
    if (!e.code) { console.error(e); note(log.errors, { text: e.message, stack: e.stack }); } // falla de la propia página: que quede registrada
    message(e.code ? e.message : 'La build se calculó, pero hubo un error al mostrarla. Recargá la página.', true);
  } finally {
    clearTimeout(slow);
    if (mine === sequence) { $('result').setAttribute('aria-busy', 'false'); $('busy').hidden = true; }
  }
}

const fallbackText = ({ kind, reason, vetoes }, w) => vetoes?.length ? `No se puede armar la ${w.short} porque vetaste ${joined(vetoes.map((v) => v.name))}. Te la mostramos de fábrica; para armarla, ${vetoes.length > 1 ? 'quitá esos vetos' : 'quitá ese veto'} en "Más opciones".` : `${kind === 'factory' ? `Con estos filtros no se puede armar una build, así que te mostramos la ${w.short} de fábrica.` : 'Te mostramos la build que más se acerca al límite que pediste.'} ${
  reason.replace(/"(mod_\w+)"/g, (_, slot) => `"${slotName(slot)}"`)}`;

/** Si el arma no se puede comprar con lo marcado, lo dice; la build se arma igual. */
function gunWarning({ price: { weapon: gun, hasWeapon: mine }, fallback }, w) {
  if (mine || (gun && !gun.restricted)) return null;
  const anyway = fallback?.kind === 'factory' ? '' : ' La build te la armamos igual.';
  if (!gun) return `Ojo: la ${w.short} no se vende en ningún lado, ni comerciantes ni mercado.${anyway} El total no incluye el arma.`;
  const [price, from] = source({ ...gun, at: null }), where = gun.source === 'flea' ? `Está en el mercado${gun.minLevel > db().fleaMinLevel ? `, desde el nivel ${gun.minLevel},` : ''}` : gun.source === 'barter' ? `Sale por ${from},` : `La vende ${from}`;
  return `Ojo: con lo que marcaste en "Dónde comprás", la ${w.short} no se consigue.${anyway} ${where} a ${price}.`;
}

function render() {
  const { build, weapon: w } = last;
  $('weaponName').textContent = w.name;
  $('weaponMeta').textContent = [CATEGORY[w.category] ?? w.category, `${build.weapon.fireRate} disparos por minuto`].join(', ');
  const img = $('weaponImage');
  if (img.dataset.id !== w.image) { img.dataset.id = w.image; img.style.visibility = ''; img.src = photo(w.image, '512'); }

  const s = build.stats, f = w.preset;
  const stock = build.fallback?.kind === 'factory';
  const diff = (base, d = 0) => (stock ? 'de fábrica' : base == null ? '' : `de fábrica ${num(base, d)}`);
  const real = (n) => Math.max(0, n); // el juego trata la ergo negativa como 0
  const stat = (label, value, note) => h('div', {}, h('dt', {}, label), h('dd', {}, h('span', { className: 'big' }, value), h('small', {}, note)));
  const unpriced = build.price.unpriced.length;
  const price = stock && !build.price.weapon ? 'Sin precio' : rub(build.price.total);
  $('stats').replaceChildren(
    stat('Ergonomía', num(real(s.ergo)), s.ergo < 0 ? `suma real ${signed(s.ergo)}` : diff(f && real(f.ergo), 1)),
    stat('Recoil vertical', num(s.recoilV, 0), diff(f?.recoilV)),
    stat('Precisión', num(s.moa, 2), `MOA${current().ammo ? ` con ${current().ammo}` : ''}, ${stock || f?.moa == null ? 'menos es mejor' : diff(f.moa, 2)}`),
    stat('Precio', price, build.price.hasWeapon ? (stock ? 'ya tenés el arma' : `sólo las piezas${unpriced ? `, ${unpriced} sin precio` : ''}`) : stock ? 'arma completa' : unpriced ? `sin contar ${unpriced} sin precio` : 'arma y piezas'),
  );
  $('miniName').textContent = w.short;
  $('miniStats').replaceChildren(...[`${num(real(s.ergo))} ergo`, `${num(s.recoilV, 0)} recoil`, `${num(s.moa, 2)} MOA`, price].map((t) => h('span', {}, t)));
  const mag = build.parts.find((p) => p.capacity && p.load != null), times = (x) => `${signed(Math.round((x - 1) * 1000) / 10) || '0'}%`;
  $('allStats').replaceChildren(
    stat('Recoil horizontal', num(s.recoilH, 0), diff(f?.recoilH)),
    stat('Peso', `${num(s.weight, 2)} kg`, 'sin balas'),
    stat('Desgaste', `×${num(s.burn, 2)}`, 'menos es mejor'),
    stat('Calor', `×${num(s.heat, 2)}`, 'menos es mejor'),
    stat('Enfriamiento', `×${num(s.cooling, 2)}`, 'más es mejor'),
    ...(mag ? [stat('Tiempo de carga', times(mag.load), 'del cargador, menos es mejor'), stat('Tiempo de revisión', times(mag.check), 'del cargador, menos es mejor'), stat('Fallas', `${num(mag.jam * 100, 1)}%`, 'del cargador, menos es mejor')] : []));

  // Lo que se mira, en este orden, cuando dos builds dan la misma ergo y el mismo recoil.
  $('secondary').textContent = stock ? '' : 'Si dos builds dan la misma ergo y el mismo recoil, gana la de menor MOA. Después cuentan el desgaste, el calor, el enfriamiento, el cargador (carga, revisión y fallas), el peso y el precio.';
  const notes = [notice, ...build.warnings].filter(Boolean);
  if (state.ergoCap && s.ergo > 100) notes.push('La ergonomía pasa de 100; lo que sobra no se tuvo en cuenta para elegir la build.');
  const swaps = [build.price.hasWeapon ? null : build.price.weapon, ...build.parts.map((p) => p.offer)].filter((o) => o?.source === 'barter');
  if (swaps.length) notes.push(`${swaps.length === 1 ? 'Hay un trueque' : `Hay ${swaps.length} trueques`}: el precio es lo que cuestan las cosas que piden${swaps.some((o) => o.guess) ? '. Las que no se compran, como las monedas GP y las chapas, van a su valor base en el juego' : ''}.`);
  // Sin ofertas en las 24 h previas a la descarga, tarkov.dev repite lo del último chequeo.
  const old = [build.price.weapon, ...build.parts.map((p) => p.offer)].filter((o) => o?.at && Date.parse(db().fetchedAt) - o.at > 864e5).length;
  if (old) notes.push(`${old === 1 ? 'Un precio del mercado es' : `${old} precios del mercado son`} de hace más de un día: no hubo ofertas más nuevas al bajar los datos.`);
  $('notes').textContent = notes.join('\n');

  $('partsTitle').textContent = `Piezas (${build.parts.length})`;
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

/** El gráfico se calcula recién al abrir su pestaña. No depende del objetivo ni de los límites, así que se reusa al cambiarlos. */
let curves = { key: null, value: null };
async function drawCurve() {
  const mine = last, { build, weapon: w } = mine, opts = { ...mine.opts, mode: 'balanced', weight: 0.5, minErgo: null, maxRecoil: null }, key = JSON.stringify([w.id, state.gameMode, opts]);
  if (curves.key !== key) {
    const asked = curves = { key, value: null };
    api('frontier', opts).then((r) => { asked.value = r; }, (e) => { asked.value = { points: [], error: e.message }; }).then(() => { if (asked === curves && last && state.view === 'curve') drawCurve(); });
  }
  const curve = mine.curve = curves.value;
  $('curveBox').hidden = !curve?.points.length;
  $('curveNote').textContent = !curve ? 'Calculando el gráfico…' : curve.error ?? (curve.points.length ? 'Cada punto es la build con menos recoil para ese nivel de ergonomía, con lo que pediste. Más abajo y más a la derecha es mejor.' : 'Con estas opciones no hay builds para comparar.');
  if (!curve?.points.length) return;
  const s = build.stats, f = w.preset;
  drawChart($('chart'), { points: curve.points, current: { ergo: s.usefulErgo, recoilV: s.recoilV }, factory: f && { ...f, ergo: Math.max(0, f.ergo) }, ...mine.limits });
  $('chartTable').replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ...['Ergonomía', 'Recoil vertical', 'Recoil horizontal'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, ...curve.points.map((p) => h('tr', {}, h('td', {}, num(p.ergo)), h('td', {}, num(p.recoilV, 0)), h('td', {}, num(p.recoilH, 0)))))));
}

/** Las piezas en el orden en que se ponen, para ir copiándolas en el juego. */
function drawBench() {
  const { build, weapon: w } = last, { parts } = build;
  $('showEmpty').checked = state.showEmpty;

  const paths = pathsOf(parts), owned = state.owned[w.id], stock = build.fallback?.kind === 'factory';
  // Lo que ya está en tu arma, en el mismo lugar, no hay que ponerlo.
  const mine = new Set(stock ? paths : owned ? pathsOf(owned.parts) : []), placed = new Set(state.placed[w.id]);
  const done = (i) => mine.has(paths[i]) || placed.has(paths[i]);
  const plan = steps(build.weapon, parts, state.showEmpty), number = new Map(plan.order.map((i, n) => [i, n + 1]));
  const where = (t) => slotName(t.slot) + (t.of > 1 ? ` ${t.nth} de ${t.of}` : '');
  const next = plan.order.find((i) => !done(i)) ?? null, count = parts.filter((_, i) => done(i)).length;

  const tell = (t) => {
    const p = parts[t.index], [price, from] = source(p.offer);
    const label = done(t.index) ? (mine.has(paths[t.index]) ? 'Ya la tenés: ' : 'Puesta: ') : t.index === next ? 'Sigue: ' : '';
    $('benchText').replaceChildren(h('b', {}, `${label}${number.get(t.index)}. ${p.name}`),
      h('small', {}, `${where(t)} de ${t.owner < 0 ? w.short : parts[t.owner].name}. ${price}, ${from}. ${count} de ${parts.length} puestas.`));
  };
  const rest = () => {
    if (next !== null) return tell(plan.steps.flat().flatMap((g) => g.tiles).find((t) => t.index === next));
    $('benchText').replaceChildren(h('b', {}, stock ? 'Es el arma de fábrica: viene armada así.' : 'Están todas puestas.'), h('small', {}, stock || owned ? '' : 'Si la vas a seguir modificando, marcá "Ya tengo esta build".'));
  };

  const slotIcons = (t) => { const { names, files } = iconsFor(t.kind, t.accepts); return h('span', { className: 'icons', 'aria-hidden': 'true', title: names.length ? `Acá entra: ${names.join(', ')}` : '' }, ...files.map((f) => h('img', { src: `/slots/${f}.png`, alt: '' }))); };

  const nodes = new Map(), boxes = new Map();
  const tile = (t) => {
    const place = h('span', { className: 'where' }, where(t));
    if (t.index === null) return h('div', { className: 'tile none' }, slotIcons(t), h('span', { className: 'thumb' }, h('b', {}, 'VACÍO')), place);
    const p = parts[t.index], got = done(t.index);
    const node = h('button', { type: 'button', className: `tile${got ? ' done' : ''}${t.index === next ? ' next' : ''}`, 'aria-pressed': String(got), 'aria-label': `${number.get(t.index)}. ${p.name}, en ${where(t)}` },
      slotIcons(t), partImage(p, '512'), place, h('i', {}, got ? '✓' : number.get(t.index)));
    // Al pasar por una pieza se marcan la que la sostiene y las que van sobre ella.
    const point = (on) => { for (const n of [node, nodes.get(t.owner), boxes.get(t.index)]) n?.classList.toggle('hot', on); if (on) tell(t); else rest(); };
    for (const [e, on] of [['mouseenter', true], ['mouseleave', false], ['focus', true], ['blur', false]]) node.addEventListener(e, () => point(on));
    node.addEventListener('click', () => {
      if (mine.has(paths[t.index])) return;
      if (placed.has(paths[t.index])) placed.delete(paths[t.index]); else placed.add(paths[t.index]);
      state.placed[w.id] = [...placed];
      keep(); drawBench();
      document.querySelector(`#benchSteps [data-index="${t.index}"]`)?.focus({ preventScroll: true });
    });
    node.dataset.index = t.index;
    nodes.set(t.index, node);
    return node;
  };
  const group = ({ owner, tiles }) => {
    const box = h('div', { className: 'group' }, owner < 0 ? null : h('p', { title: parts[owner].name }, 'Sobre ', h('b', {}, `${number.get(owner)}. ${parts[owner].short}`)), h('div', { className: 'tiles' }, ...tiles.map(tile)));
    boxes.set(owner, box);
    return box;
  };
  $('benchSteps').replaceChildren(...plan.steps.map((groups, i) => h('li', {}, h('h4', {}, `Paso ${i + 1}`, h('small', {}, i ? `Van sobre piezas del paso ${i}` : 'Van directo en el arma')), h('div', { className: 'groups' }, ...groups.map(group)))));
  $('benchReset').hidden = ![...placed].some((x) => paths.includes(x));
  rest();
}

/** Todo lo que hace falta para repetir lo que se está viendo. */
function pageState() {
  const seen = (id) => ($(id).closest('[hidden]') ? null : $(id).innerText.trim() || null);
  return {
    url: location.href, screen: { width: innerWidth, height: innerHeight, zoom: devicePixelRatio, scroll: Math.round(scrollY) }, browser: navigator.userAgent, dataFrom: db().fetchedAt,
    weapon: current()?.name, state, always, busy: $('result').getAttribute('aria-busy') === 'true',
    seen: Object.fromEntries(['message', 'changes', 'stats', 'strip', 'allStats', 'notes', 'functionsNote', 'benchText', 'parts'].map((id) => [id, seen(id)])),
    build: last?.build ?? null, whole: last?.full ?? null, curve: last?.curve?.points ?? null, ...log,
  };
}

/** Sin servidor no hay a dónde mandarlo: queda en un archivo para que lo pase quien lo escribió. */
function saveReport() {
  const text = $('reportText').value.trim(), say = (t, error = false) => { $('reportStatus').textContent = t; $('reportStatus').classList.toggle('error', error); };
  if (!text) { say('Escribí qué viste mal.', true); $('reportText').focus(); return; }
  const at = new Date().toISOString(), name = `sommelier-${at.slice(0, 19).replace(/[:T]/g, '-')}.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ at, message: text, page: pageState() }, null, 2)], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  say(`Se descargó como ${name}.`);
  $('reportText').value = '';
  $('reportClose').textContent = 'Cerrar';
}

// Historial: entra la build que quedó a la vista un rato, no cada paso intermedio al mover el control.
const SEEN_AFTER = 4000, HISTORY = 100;
let remembering;
const ASKED = ['gameMode', 'weapon', 'mode', 'weight', 'minErgo', 'maxRecoil', 'maxMoa', 'optic', 'sightType', 'suppressor', 'capacity', 'magazine', 'tactical', 'fleaPrice', 'budget', 'pricedOnly', 'limited', 'flea', 'quests', 'barters', 'ergoCap', 'mountsNeedScope', 'opticOnTop', 'secondSight', 'pinned'];
function remember(mine) {
  if (mine !== last) return;
  const { build, weapon: w } = mine, { stats: s } = build, key = JSON.stringify([w.id, state.gameMode, build.parts.map((p) => p.id).sort()]);
  const entry = { key, at: Date.now(), ergo: s.ergo, recoilV: s.recoilV, moa: s.moa, price: build.price.total, parts: build.parts.length, asked: structuredClone({ ...Object.fromEntries(ASKED.map((k) => [k, state[k]])), vetoes: here() }) };
  past.change((list) => [entry, ...list.filter((x) => x.key !== key)].slice(0, HISTORY)); // si no entra en el navegador, se pierde sólo el historial
  if ($('historyDialog').open) drawHistory();
}
function drawHistory() {
  const known = past.get().map((x) => ({ x, w: meta.modes[x.asked.gameMode]?.weapons.find((w) => w.id === x.asked.weapon) })).filter(({ w }) => w);
  $('historyEmpty').hidden = known.length > 0;
  $('historyClear').hidden = !known.length;
  $('historyList').replaceChildren(...known.map(({ x, w }) => h('li', {}, partImage({ id: w.image, short: w.short }, '512'),
    h('div', {}, h('strong', {}, w.name), h('span', {}, [`${num(Math.max(0, x.ergo))} ergo`, `${num(x.recoilV, 0)} recoil`, `${num(x.moa, 2)} MOA`, rub(x.price)].join(', ')), h('small', {}, `${x.asked.gameMode === 'pve' ? 'PvE' : 'PvP'}, ${x.parts} piezas, ${ago(x.at)}`)),
    h('button', { type: 'button', className: 'main', 'aria-label': `Abrir la ${w.short}`, onclick: () => reopen(x) }, 'Abrir'),
    h('button', { type: 'button', 'aria-label': `Quitar la ${w.short} del historial`, onclick: () => { past.change((l) => l.filter((y) => y.key !== x.key)); drawHistory(); } }, 'Quitar'))));
}
/** Vuelve a pedir lo mismo. Con precios nuevos puede salir otra build. */
function reopen({ asked: { vetoes, ...asked } }) {
  base = null;
  Object.assign(state, structuredClone(asked));
  state.vetoes[state.weapon] = [...vetoes];
  $('historyDialog').close();
  changed();
  scrollTo({ top: 0 });
}

/** "hace 3 h", "hace 6 días". */
function ago(time) {
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60_000)), hours = Math.round(minutes / 60), days = Math.round(hours / 24);
  return minutes < 1 ? 'recién' : minutes < 60 ? `hace ${minutes} min` : hours < 48 ? `hace ${hours} h` : `hace ${days} días`;
}

function source(offer) {
  if (!offer) return ['Sin precio', 'trueque, misión o en raid'];
  if (offer.source === 'included') return ['Incluida', 'viene con el arma'];
  if (offer.source === 'flea') return [rub(offer.price), `${['Mercado', offer.minLevel > db().fleaMinLevel ? `nivel ${offer.minLevel}` : null, offer.at ? ago(offer.at) : null].filter(Boolean).join(', ')}`];
  const t = db().traders.find((x) => x.id === offer.trader), who = `${t?.name ?? 'Comerciante'} ${offer.level}${offer.quest ? ', con misión' : ''}`;
  if (offer.source === 'barter') return [`≈ ${rub(offer.price)}`, `trueque con ${who}: ${offer.needs.map((n) => `${n.count}\u00a0×\u00a0${n.name}${n.level ? ` (nivel ${n.level} o más)` : ''}`).join(' + ')}`];
  return [rub(offer.price), who];
}

/** Una fila de la lista, con sus botones siempre a la vista. */
function row({ image, name, tags = [], detail, effects = [], cost, from, depth, actions = [] }) {
  const li = h('li', {}, partImage(image), h('div', { className: 'what' }, name, ...tags, h('small', {}, detail)), h('div', { className: 'fx' }, ...effects), h('div', { className: 'cost' }, cost, h('small', {}, from)),
    h('div', { className: 'actions' }, ...actions));
  li.style.setProperty('--depth', depth);
  return li;
}

// Chinche: que se quede. Cruz: afuera de esta build. Prohibido: nunca más.
const ACTION = { pinned: 'M9 3h6M10 3v6l-3 4v2h10v-2l-3-4V3M12 15v6', here: 'M6 6l12 12M18 6L6 18', always: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M5.7 5.7l12.6 12.6' };
let tips = 0;
/** Botón con dibujo; al pasar el mouse o llegar con el teclado, un cartel dice qué hace. */
function iconButton(kind, name, text, notes, props) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', ACTION[kind]);
  svg.append(path);
  const tip = h('span', { className: 'actionTip', role: 'tooltip', id: `tip-${++tips}` }, h('b', {}, text), ...notes.map((t) => h('span', {}, t)));
  return h('span', { className: 'action' }, h('button', { type: 'button', 'data-do': kind, 'aria-label': `${text}: ${name}`, 'aria-describedby': tip.id, ...props }, svg), tip);
}

/** El arma, primera en la lista por si hay que comprarla. */
function gunRow(build, w, stock) {
  const { weapon: offer, hasWeapon: mine } = build.price, [price, from] = source(offer), saved = Boolean(state.owned[w.id]);
  const where = offer ? `${from}${offer.restricted ? ', fuera de tus filtros' : ''}` : 'no se vende', used = build.parts.filter((p) => p.offer?.source === 'included').length;
  const detail = !offer?.built ? 'El arma sola, sin piezas' : stock ? 'El arma de fábrica, con todas sus piezas' : `El arma de fábrica, completa: trae ${offer.includes} piezas y esta build usa ${used || 'ninguna'}`;
  // Algunos comerciantes la venden pelada por mucho menos.
  const bare = offer?.bare && !mine && !stock ? `. ${source(offer.bare)[1]} la vende sin piezas a ${source(offer.bare)[0]}` : '';
  return row({ image: { id: offer?.built || stock ? w.image : w.id, short: w.short, name: w.name }, name: w.name, detail: !offer && !stock ? 'El arma' : detail + bare,
    cost: h('span', { className: mine ? 'good' : '' }, mine ? 'Ya la tenés' : price), from: mine ? (offer ? `no suma ${price}` : 'no se suma') : where, depth: 0,
    actions: [h('button', { type: 'button', id: 'gunMine', disabled: saved, title: saved ? 'Guardaste esta build como tuya' : 'Saca su precio del total y del presupuesto', 'aria-pressed': String(mine), onclick: () => setHasWeapon(!mine) }, 'Ya la tengo')] });
}

/** Montajes de los que cuelga una mira o un láser. `parts` viene en orden: cada pieza después de su dueña. */
function mountsOf(parts) {
  const holds = new Map();
  parts.forEach((p, i) => {
    const what = p.tags.includes('optic') ? 'la mira' : p.tags.includes('tactical') ? 'el láser o linterna' : null;
    if (!what) return;
    for (let j = i - 1, depth = p.depth; j >= 0; j--) if (parts[j].depth < depth) { depth = parts[j].depth; if (parts[j].category === 'Mount') holds.set(j, [...new Set([...(holds.get(j) ?? []), what])]); }
  });
  return holds;
}

/** "30 balas, tiempo de carga −5%, de revisión −10%, fallas 8%". Lo que es normal no se nombra. */
function magazineFacts(p) {
  const percent = (x) => Math.round((x - 1) * 1000) / 10, facts = [`${p.capacity} balas`];
  if (percent(p.load)) facts.push(`tiempo de carga ${signed(percent(p.load), 1)}%`);
  if (percent(p.check)) facts.push(`tiempo de revisión ${signed(percent(p.check), 1)}%`);
  if (p.jam) facts.push(`fallas ${num(p.jam * 100, 1)}%`);
  return facts.join(', ');
}

function part(p, holds, stock, fresh) {
  const [price, from] = source(p.offer);
  // Lo que no cambia nada no se muestra.
  const effect = (value, good, text) => (value ? h('div', { className: good ? 'good' : 'bad' }, text) : null);
  return row({ image: p, depth: Math.min(p.depth - 1, 4), cost: price, from, actions: stock ? [] : pieceActions(p),
    name: p.wiki?.startsWith('https://') ? h('a', { href: p.wiki, target: '_blank', rel: 'noreferrer', title: p.nameEs }, p.name) : p.name,
    tags: [fresh ? h('span', { className: 'new' }, 'nueva') : null],
    detail: slotName(p.slot) + (p.capacity ? `, ${p.load == null ? `${p.capacity} balas` : magazineFacts(p)}` : p.zoom ? `, ${zoomLabel(p.zoom)}` : p.functions?.length ? `, ${tacticalFacts(p).toLowerCase().replaceAll(' ir', ' IR')}` : holds ? `, necesaria para ${holds.join(' y ')}` : ''),
    effects: [effect(p.ergo, p.ergo > 0, `${signed(p.ergo, 2)} ergo`), effect(p.recoil, p.recoil < 0, `${signed(p.recoil * 100, 2)}% recoil`)] });
}

/** Lo que se puede hacer con una pieza. Si es la única opción, los de sacarla quedan apagados y dicen por qué. */
function pieceActions(p) {
  const lock = last.locked?.[p.id], others = colors(p.id).length - 1, pinned = state.pinned.includes(p.id);
  const also = others ? [`También saca la misma pieza en ${others > 1 ? `sus otros ${others} colores` : 'su otro color'}.`] : [];
  const out = (kind, text, note) => (lock ? iconButton(kind, p.name, 'No se puede sacar: es la única opción', [...whyOnly(lock), ...(others ? ['Sus otros colores no cuentan: se vetan todos juntos.'] : [])], { 'aria-disabled': 'true' })
    : iconButton(kind, p.name, text, [note, ...also], { onclick: () => veto(p.id, kind) }));
  return [iconButton('pinned', p.name, pinned ? 'Dejar de usarla siempre' : 'Usarla siempre', [pinned ? 'La build vuelve a elegir libremente.' : 'En esta arma, aunque cambies lo demás.'], { 'aria-pressed': String(pinned), onclick: () => toggle('pinned', p.id) }),
    out('here', 'No usarla en esta build', 'Las otras armas siguen igual.'), out('always', 'No usarla nunca', 'En todas las armas, y queda guardado.')];
}

// --- Qué cambiar respecto del arma que ya tenés ---
// `base` es la build de antes del primer veto o fijado. Vale mientras no cambien los demás
// filtros; si el usuario marcó "Ya tengo esta build", se compara siempre contra esa.
let base = null;
const filters = () => { const { banned, pinned, ...rest } = options(); return JSON.stringify([state.weapon, state.gameMode, rest]); };

/** Apenas se ve la build, averigua qué piezas son la única opción: esas no se pueden vetar. */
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

/** Cómo se llama en la app cada filtro que puede dejar una sola opción. */
const FILTER = {
  flea: () => 'el mercado (flea) está apagado',
  level: () => `tu nivel de personaje (${state.levels[state.gameMode]}) para el mercado`,
  traders: () => 'el nivel de tus comerciantes',
  quests: () => 'las ofertas que piden misión están apagadas',
  barters: () => 'los trueques no están incluidos',
  pricedOnly: () => '"Sólo piezas con precio" está marcado',
  budget: () => `el presupuesto de ${rub(state.budget)}`,
  minErgo: () => `el mínimo de ${num(state.minErgo)} de ergo`,
  maxRecoil: () => `el máximo de ${num(state.maxRecoil)} de recoil`,
  maxMoa: () => `el máximo de ${num(state.maxMoa, 2)} MOA`,
  banned: () => 'las otras piezas que vetaste',
  pinned: () => 'las piezas que fijaste',
  optic: () => (state.optic === 'magnified' ? 'mira con aumento' : state.optic.startsWith('zoom:') ? `mira de ${zoomLabel(state.optic.slice(5).split('-').map(Number))}` : `la mira ${db().sights.find((s) => s.id === state.optic)?.short ?? 'elegida'}`),
  sightType: () => `mira de tipo ${TYPES[state.sightType].toLowerCase()}`,
  sight: () => 'que lleve mira',
  second: () => 'el punto rojo como segunda mira',
  mountsNeedScope: () => 'que los montajes de mira con aumento lleven una',
  capacity: () => `cargador de ${capacity()} balas`,
  magazine: () => 'que tenga el cargador puesto',
  suppressor: () => (state.suppressor === 'yes' ? 'que lleve silenciador' : 'que no lleve silenciador'),
  tactical: () => (state.tactical === 'any' || state.tactical === 'has:' ? 'láser o linterna' : tacticalText(state.tactical)),
};
const joined = (list, last = 'y') => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${last} ${list.at(-1)}`);

/** Por qué una pieza no se puede vetar, en una o dos frases. */
function whyOnly({ access, wanted, together }) {
  const name = (id) => FILTER[id](), out = [];
  if (access.length) {
    out.push(`${access.length > 1 ? 'Los filtros que la dejan sola' : 'El filtro que la deja sola'}: ${joined(access.map((a) => name(a.id)))}.`);
    const shown = access.find((a) => a.example);
    if (shown) { const [price, from] = source(shown.example.offer); out.push(`${access.length > 1 ? `Cambiando ${shown === access[0] ? 'el primero' : 'uno'}` : 'Si lo cambiás'}, podrías usar ${shown.example.name} (${price}, ${from}).`); }
  } else if (together.length) out.push(`Para tener otra opción hay que cambiar varios filtros a la vez: ${joined(together.map(name))}.`);
  else if (wanted.length) out.push('En el juego no hay otra pieza que sirva para lo que pedís en esta arma.');
  else out.push('Esta arma la necesita y en el juego no existe otra que la reemplace.');
  if (wanted.length) out.push(`${access.length || together.length ? 'También habría otras' : 'Habría otras'} si dejás de pedir ${joined(wanted.map(name), 'o')}.`);
  return out;
}

/** ¿El objetivo sigue siendo el de la build que ya tenés? Si no, lo que se busca es otra arma. */
const sameGoal = () => { const o = state.owned[state.weapon]; return Boolean(o) && o.mode === state.mode && (o.mode !== 'balanced' || o.weight === state.weight / 100); };
const changesLeast = () => sameGoal() && !state.owned[state.weapon].whole;

/** Qué se ganaría rehaciendo el arma entera, o null si no mejora nada. */
function gain(build, c) {
  const { full } = last;
  if (!full) return null;
  const ergo = full.stats.usefulErgo - build.stats.usefulErgo, recoil = Math.round(full.stats.recoilV) - Math.round(build.stats.recoilV);
  if (Math.abs(ergo) < 0.05 && !recoil) return null;
  const { buy } = compare(c.from.parts, full.parts), more = buy.length - c.buy.length;
  return `Si la rehacés entera: ${delta(ergo, recoil)}, ${more > 0 ? `con ${more} ${more === 1 ? 'pieza nueva' : 'piezas nuevas'} más` : 'con las mismas piezas nuevas'} y ${rub(spend(buy))} de compra en total.`;
}
/** "+11 ergo y el mismo recoil vertical". */
const delta = (ergo, recoil) => `${Math.abs(ergo) < 0.05 ? 'la misma ergo' : `${signed(ergo)} ergo`} y ${Math.round(recoil) ? `${signed(recoil, 0)} recoil vertical` : 'el mismo recoil vertical'}`;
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
  const where = (p) => `${slotName(p.slot)} de ${names.get(p.parent) ?? 'el arma'}`.replace(' de el ', ' del ');
  const own = (it) => { state.owned[state.weapon] = it; base = null; changed(); };
  const rebuild = (whole) => { state.owned[state.weapon].whole = whole; changed(); };
  const better = c.owned ? gain(build, c) : null;
  const other = better ? [h('p', { className: 'better' }, better, ' ', h('button', { type: 'button', onclick: () => rebuild(true) }, 'Ver la build entera'))] : [];
  const forget = h('button', { type: 'button', onclick: () => own(undefined) }, 'Olvidar mi build');
  if (!total) { box.replaceChildren(h('h3', { id: 'changesTitle' }, 'Es la build que ya tenés'), h('p', {}, 'Si vetás una pieza o cambiás un filtro, te digo qué cambiarle tocando lo menos posible.'), ...other, h('div', { className: 'tools' }, forget)); return; }
  const line = (verb, name, note) => h('span', { className: verb === 'Sacá' ? 'out' : 'in' }, h('b', {}, verb), ` ${name} `, note ? h('small', {}, note) : null);
  const gone = allVetoes().flatMap(colors), vetoed = (id) => gone.includes(id);
  // Primero lo que pidió el usuario; después, lo que cambió de rebote.
  const swap = ({ out, in: p }) => h('li', {}, line('Sacá', out.name, vetoed(out.id) ? 'la vetaste' : null), line('Poné', p.name, `${where(p)}, ${source(p.offer).join(', ')}`));
  const items = [
    ...c.swaps.map((s) => [vetoed(s.out.id) || state.pinned.includes(s.in.id), swap(s)]),
    ...c.removed.map((p) => [vetoed(p.id), h('li', {}, line('Sacá', p.name, `${where(p)}${vetoed(p.id) ? ', la vetaste' : ', no lleva reemplazo'}`))]),
    ...c.added.map((p) => [state.pinned.includes(p.id), h('li', {}, line('Agregá', p.name, `${where(p)}, ${source(p.offer).join(', ')}`))]),
    ...c.moved.map(({ part: p }) => [false, h('li', {}, line('Mové', p.name, `ahora va en ${where(p)}`))]),
  ];
  const asked = items.filter(([mine]) => mine).map(([, li]) => li), rest = items.filter(([mine]) => !mine).map(([, li]) => li);
  const s = build.stats, was = c.from.stats, unpriced = c.buy.filter((p) => !p.offer).length;
  const cost = spend(c.buy), whole = c.owned && !changesLeast();
  box.replaceChildren(
    h('h3', { id: 'changesTitle' }, `Qué cambiarle a ${c.owned ? 'tu arma' : 'la build anterior'}`),
    whole ? h('p', { className: 'also' }, sameGoal() ? 'Esta es la mejor build posible, aunque haya que cambiar más piezas.' : 'Cambiaste el objetivo, así que esta es la mejor build completa para el nuevo.') : '',
    ...(asked.length ? [h('ul', {}, ...asked)] : []),
    ...(asked.length && rest.length ? [h('p', { className: 'also' }, rest.length === 1 ? 'Por ese cambio, también:' : c.moved.length === rest.length ? `Por ese cambio, hay que mover otras ${rest.length} piezas:` : `Por ese cambio, también cambian otras ${rest.length} piezas:`)] : []),
    ...(rest.length ? [h('ul', {}, ...rest)] : []),
    h('p', { className: 'sum' }, `Contra ${c.owned ? 'la que tenés' : 'la anterior'}: ${delta(s.usefulErgo - was.ergo, Math.round(s.recoilV) - Math.round(was.recoilV))}. ${
      c.buy.length ? `Comprar lo nuevo: ${rub(cost)}${unpriced ? `, sin contar ${unpriced} sin precio` : ''}.` : 'No hay que comprar nada.'}`),
    ...other,
    h('div', { className: 'tools' },
      h('button', { type: 'button', onclick: () => { if (c.owned) own(snapshot(build)); else { base = null; render(); } } }, 'Listo, ya la cambié'),
      whole && sameGoal() ? h('button', { type: 'button', onclick: () => rebuild(false) }, 'Cambiar lo menos posible') : null,
      c.owned ? forget : h('button', { type: 'button', title: 'Marca la build de antes como la tuya y busca el cambio más chico', onclick: () => { const { filters: _, ...mine } = c.from; own(mine); } }, 'Ya tengo armada la anterior')));
}

/** Si todavía se está averiguando si la pieza es la única opción, espera la respuesta. */
async function veto(id, list) {
  const mine = last;
  if (!mine.locked) { $('result').setAttribute('aria-busy', 'true'); await mine.locks; if (mine !== last) return; $('result').setAttribute('aria-busy', 'false'); }
  if (!mine.locked?.[id]) toggle(list, id);
}

let settingsNote = null;
/** Suma o saca vetos para siempre. Parte de lo guardado, por si otra pestaña cambió algo. */
function saveAlways({ add = [], remove = [] }) {
  const saved = forever.change((list) => [...new Set([...list, ...add])].filter((id) => !remove.includes(id)));
  settingsNote = saved ? null : 'El navegador no dejó guardar el veto: vale hasta que cierres la página.';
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

// Tipos de arma de la guía de MOA. Los lanzagranadas quedan afuera: ahí el MOA no se elige.
const MOA_TYPES = [
  ['Sniper', ['Sniper rifle']], ['Fusil de tirador', ['Marksman rifle']], ['Ametralladora', ['S A W', 'L M G']], ['Fusil de asalto', ['Assault rifle']], ['Carabina', ['Assault carbine']],
  ['Subfusil', ['SMG']], ['Pistola y revólver', ['Handgun', 'Revolver Pistol']], ['Escopeta', ['Shotgun', 'Revolver Shotgun']],
];
/** La precisión de esta arma y la guía por tipo, para saber qué número pedir. */
function syncMoa() {
  const w = current(), typical = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  $('moaNote').hidden = !w.moa;
  if (w.moa) {
    const { factory, best } = w.moa, same = factory != null && num(factory, 2) === num(best, 2);
    $('moaNote').textContent = same ? `Esta arma da ${num(best, 2)} de fábrica y ninguna pieza lo mejora.` : `Esta arma da ${factory == null ? '' : `${num(factory, 2)} de fábrica y `}hasta ${num(best, 2)} con las mejores piezas, sin contar tus filtros.`;
  }
  const rows = MOA_TYPES.map(([name, kinds]) => { const all = db().weapons.filter((x) => x.moa && kinds.includes(x.category)); return { name, all, mine: kinds.includes(w.category) }; }).filter((r) => r.all.length);
  $('moaGuide').hidden = !rows.length;
  $('moaTable').replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ...['Tipo', 'De fábrica', 'Buscá'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, ...rows.map(({ name, all, mine }) =>
    h('tr', { className: mine ? 'mine' : '' }, h('th', { scope: 'row' }, name), h('td', {}, num(typical(all.flatMap((x) => x.moa.factory ?? [])), 1)), h('td', {}, `${num(typical(all.map((x) => x.moa.best)), 1)} o menos`))))));
}

/** La botonera de arriba: qué se puede comprar. */
function syncAccess() {
  const access = !state.limited ? 'any' : state.flea ? 'market' : 'traders', pressed = (b, on) => b.setAttribute('aria-pressed', String(on));
  document.querySelectorAll('[data-access]').forEach((b) => pressed(b, b.dataset.access === access));
  $('accessMore').hidden = $('questsRow').hidden = !state.limited;
  $('barters').checked = state.barters;
  if (!state.limited) return;
  const set = (list, level) => { const mine = (state.loyalty[state.gameMode] ??= {}); for (const t of list) mine[t.id] = Math.min(level, t.maxLevel); changed(); };
  const traders = db().traders.filter((t) => state.barters || !t.barterOnly), most = Math.max(...traders.map((t) => t.maxLevel));
  const group = (name, list, max) => h('div', { className: 'trader', role: 'group', 'aria-label': name }, h('span', {}, name), h('div', { className: 'levels' }, ...Array.from({ length: max + 1 }, (_, i) =>
    h('button', { type: 'button', 'aria-label': i ? `${name}, nivel ${i}` : `${name}, sin comprarle`, 'aria-pressed': String(list.every((t) => loyalty(t) === Math.min(i, t.maxLevel))), onclick: () => set(list, i) }, i ? String(i) : 'No'))));
  const focused = $('traders').contains(document.activeElement) && document.activeElement.ariaLabel;
  $('traders').replaceChildren(group('Todos', traders, most), ...traders.map((t) => group(t.name, [t], t.maxLevel)));
  if (focused) [...$('traders').querySelectorAll('button')].find((b) => b.ariaLabel === focused)?.focus();
  const level = state.levels[state.gameMode] ?? null, opens = db().fleaMinLevel;
  $('levelRow').hidden = !state.flea;
  pressed($('wholeMarket'), level === null);
  if (document.activeElement !== $('level')) $('level').value = level ?? '';
  $('levelNote').textContent = level === null ? 'Cuenta todo lo que se vende ahí. Con tu nivel, dejamos afuera lo que tengas bloqueado.' : level < opens ? `El mercado se abre al nivel ${opens}: por ahora no usamos nada de ahí.` : 'Dejamos afuera lo que en el mercado pide más nivel.';
  $('quests').checked = state.quests;
}

/** Lleva el estado a los controles. */
function sync() {
  const press = (key, value) => document.querySelectorAll(`[data-${key}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[key] === value)));
  press('game', state.gameMode); press('suppressor', state.suppressor); press('flea', state.fleaPrice); press('mode', state.mode);
  const w = current(), standard = w.capacities.includes(w.magazine) ? w.magazine : null;
  const size = (c) => () => { state.capacity = c === w.magazine ? 'factory' : c; state.magazine = true; changed(); };
  redraw($('capacity'), w.capacities.length ? [chip('Cualquiera', state.magazine && capacity() === null, size(null)), ...w.capacities.map((c) => chip(`${c}${c === standard ? ' (de fábrica)' : ''}`, state.magazine && capacity() === c, size(c)))] : ['Esta arma no usa cargadores.']);
  priceNote();
  syncSight();
  syncTactical();
  for (const id of ['magazine', 'pricedOnly', 'ergoCap', 'mountsNeedScope', 'opticOnTop', 'secondSight']) $(id).checked = state[id];
  $('weight').value = goal();
  $('weight').setAttribute('aria-valuetext', { recoil: 'Menos recoil', ergo: 'Más ergonomía' }[state.mode] ?? `${state.weight}% ergonomía, ${100 - state.weight}% recoil`);
  document.querySelector('[data-mode=balanced]').textContent = state.mode === 'balanced' && state.weight !== 50 ? `${state.weight}% ergo, ${100 - state.weight}% recoil` : 'Equilibrado';
  document.querySelectorAll('[data-clear]').forEach((b) => { b.hidden = state[b.dataset.clear] == null; b.previousElementSibling.classList.toggle('set', !b.hidden); });
  for (const id of ['minErgo', 'maxRecoil', 'maxMoa']) if (document.activeElement !== $(id)) $(id).value = state[id] == null ? '' : num(state[id], id === 'maxMoa' ? 2 : 1);
  syncMoa();
  $('hasWeapon').checked = hasWeapon();
  $('hasWeapon').disabled = Boolean(state.owned[state.weapon]);
  if (document.activeElement !== $('budget')) $('budget').value = state.budget ? num(state.budget, 0) : '';
  $('budgets').replaceChildren(...[null, 150_000, 250_000, 400_000, 600_000].map((n) => chip(n ? rub(n) : 'Sin límite', state.budget === n, () => { state.budget = n; changed(); })));

  syncAccess();
  // Un renglón por pieza, aunque estén vetados varios de sus colores.
  const once = (l) => l.filter((id, i) => l.findIndex((x) => colors(x).includes(id)) === i), tones = (id) => (colors(id).length > 1 ? `en sus ${colors(id).length} colores` : '');
  const groups = [['pinned', 'Fijadas en la build', state.pinned], ['here', 'Vetadas sólo en esta build', once(here())], ['always', 'Vetadas siempre, en todas las armas', once(always.toReversed())]].filter(([, , ids]) => ids.length);
  $('picks').hidden = !groups.length && !settingsNote;
  $('picks').replaceChildren(...groups.map(([list, title, ids]) => h('section', { 'data-list': list }, h('h4', {}, `${title} (${ids.length})`), h('ul', {}, ...ids.map((id) =>
    h('li', {}, partImage({ id, short: meta.names[id] ?? '' }), h('span', {}, meta.fullNames[id] ?? id, h('small', {}, [capital(typeName(meta.kinds[id]) || 'pieza'), list !== 'pinned' && tones(id)].filter(Boolean).join(', '))), h('button', { type: 'button', 'aria-label': `Quitar ${meta.names[id] ?? id}`, onclick: () => toggle(list, id) }, 'Quitar')))))), settingsNote ? h('p', { className: 'error', role: 'alert' }, settingsNote) : '');
  drawStrip(groups.reduce((sum, [, , ids]) => sum + ids.length, 0));
}

/** Dónde queda el control de "¿Qué te importa más?": 0 es sólo recoil y 100 es sólo ergo. */
const goal = () => ({ recoil: 0, ergo: 100 }[state.mode] ?? state.weight);

// --- Las ocho opciones: cada botón dice lo que está elegido y abre su panel ---
const PLAIN = { any: '', normal: ', normal', thermal: ', térmica', night: ', nocturna' };
const STRIP = [
  { id: 'shop', label: 'Dónde comprás', changed: () => state.limited || state.barters,
    value: () => `${!state.limited ? 'En cualquier lado' : state.flea ? `Comerciantes y mercado${state.levels[state.gameMode] ? `, nivel ${state.levels[state.gameMode]}` : ''}` : 'Sólo comerciantes'}${state.barters ? ' + trueques' : ''}`,
    reset: () => Object.assign(state, { limited: false, flea: true, quests: true, barters: false }) }, // los niveles quedan anotados
  { id: 'money', label: 'Presupuesto y precios', changed: () => state.budget || hasWeapon() || state.pricedOnly || state.fleaPrice !== '24h',
    value: () => [state.budget ? `Hasta ${rub(state.budget)}` : 'Sin límite', hasWeapon() && 'ya tengo el arma', state.pricedOnly && 'sólo con precio', state.fleaPrice === 'last' && 'último precio'].filter(Boolean).join(', '),
    reset: () => { Object.assign(state, { budget: null, pricedOnly: false, fleaPrice: '24h' }); state.hasWeapon[state.weapon] = false; } },
  { id: 'sight', label: 'Mira', changed: () => state.optic !== 'any' || state.sightType !== 'any' || !state.mountsNeedScope || !state.opticOnTop,
    value: () => ({ free: () => (state.optic === 'none' ? 'Puede ir sin mira' : 'Cualquiera'), flat: () => 'Sin aumento', zoom: () => (state.optic === 'magnified' ? 'Con aumento' : zoomLabel(state.optic.slice(5).split('-').map(Number))), pick: () => chosenSight()?.short ?? 'Elegida' })[sightKind()]() + (sightKind() === 'pick' ? '' : PLAIN[state.sightType] ?? '') + (state.secondSight && magnified() ? ' + punto rojo' : ''),
    reset: () => Object.assign(state, { optic: 'any', sightType: 'any', mountsNeedScope: true, opticOnTop: true, secondSight: false }) },
  { id: 'tactical', label: 'Láser y linterna', changed: () => state.tactical !== 'none',
    value: () => ({ none: () => 'No hace falta', any: () => 'Cualquiera', with: () => (marked(state.tactical).length ? capital(marked(state.tactical).map((f) => FUNCTION[f]).join(' + ')) + (state.tactical.startsWith('with:') ? ', nada más' : '') : 'Cualquiera'), pick: () => db().tacticals.find((t) => t.id === state.tactical)?.short ?? 'Elegido' })[tacticalKind()](),
    reset: () => { state.tactical = 'none'; } },
  { id: 'suppressor', label: 'Silenciador', changed: () => state.suppressor !== 'any', value: () => ({ any: 'Me da igual', yes: 'Con silenciador', no: 'Sin silenciador' })[state.suppressor], reset: () => { state.suppressor = 'any'; } },
  { id: 'magazine', label: 'Cargador', changed: () => state.capacity !== 'factory' || !state.magazine, value: () => (!state.magazine ? 'No hace falta' : capacity() ? `${capacity()} balas` : 'Cualquiera'), reset: () => Object.assign(state, { capacity: 'factory', magazine: true }) },
  { id: 'limits', label: 'Precisión', changed: () => state.maxMoa != null,
    value: () => (state.maxMoa == null ? 'Sin límite' : `${num(state.maxMoa, 2)} MOA o menos`),
    reset: () => Object.assign(state, { maxMoa: null }) },
  { id: 'more', label: 'Más opciones', changed: (picks) => !state.ergoCap || picks > 0,
    value: (picks) => [state.pinned.length > 0 && `${state.pinned.length} ${state.pinned.length === 1 ? 'pieza fijada' : 'piezas fijadas'}`, picks > state.pinned.length && `${picks - state.pinned.length} ${picks - state.pinned.length === 1 ? 'pieza vetada' : 'piezas vetadas'}`, !state.ergoCap && 'ergo sin tope'].filter(Boolean).join(', ') || 'Como vienen' },
];
let panel = null;
const panelOf = (id) => document.querySelector(`[data-panel=${id}]`);
function drawStrip(picks) {
  for (const o of STRIP) {
    const b = $(`o-${o.id}`);
    b.classList.toggle('set', Boolean(o.changed(picks)));
    b.setAttribute('aria-expanded', String(panel === o.id));
    b.lastChild.textContent = capital(o.value(picks));
  }
}
const calm = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
function openPanel(id) {
  const was = panel;
  panel = id;
  for (const o of STRIP) { panelOf(o.id).hidden = o.id !== id; $(`o-${o.id}`).setAttribute('aria-expanded', String(o.id === id)); }
  if (!id) { $(`o-${was}`)?.focus({ preventScroll: true }); $('strip').scrollIntoView({ block: 'nearest' }); return; }
  // Si el panel no entra en la pantalla, la página baja lo justo para verlo, sin perder de vista las opciones.
  const room = Math.min(panelOf(id).getBoundingClientRect().bottom - innerHeight + 24, $('stripTitle').getBoundingClientRect().top - 24);
  if (room > 0) scrollBy({ top: room, behavior: calm() });
}
function buildStrip() {
  $('strip').replaceChildren(...STRIP.map((o) => h('button', { type: 'button', id: `o-${o.id}`, 'aria-controls': `panel-${o.id}`, onclick: () => openPanel(panel === o.id ? null : o.id) }, h('small', {}, o.label), h('b', {}))));
  for (const o of STRIP) {
    panelOf(o.id).id = `panel-${o.id}`;
    panelOf(o.id).append(h('div', { className: 'foot' }, o.reset ? h('button', { type: 'button', className: 'reset', onclick: () => { o.reset(); if (o.id === 'limits' || o.id === 'money') document.activeElement.blur(); changed(); } }, 'Volver a como venía') : h('span'), h('button', { type: 'button', className: 'main', onclick: () => openPanel(null) }, 'Listo')));
  }
}

// --- Buscador de armas ---
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[-.\s×]/g, (c) => (c === '×' ? 'x' : ''));
const matches = (query, ...text) => { const all = text.map(plain); return query.trim().split(/\s+/).map(plain).filter(Boolean).every((x) => all.some((t) => t.includes(x))); };

function findWeapons(query) {
  const found = db().weapons.filter((w) => matches(query, w.name, w.nameEs, w.short, w.caliber, CATEGORY[w.category] ?? ''));
  // Primero las que coinciden por el nombre corto ("M4" antes que "M45").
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
  const found = findWeapons($('search').value), kind = (w) => CATEGORY[w.category] ?? w.category;
  if (finder.all && !$('search').value.trim()) found.sort((a, b) => kind(a).localeCompare(kind(b)) || a.short.localeCompare(b.short));
  const rows = finder.all ? found : found.slice(0, FEW);
  finder.rows = rows;
  $('weapons').replaceChildren(...(rows.length ? rows.map((w, i) => {
    const img = h('img', { src: photo(w.image, '512'), alt: '', loading: 'lazy' });
    img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
    return h('li', { id: `weapon-${i}`, role: 'option', title: w.name, onclick: () => choose(w) }, img, w.short, h('small', {}, kind(w)));
  }) : [h('li', { className: 'none' }, 'Ningún arma coincide con esa búsqueda.')]));
  $('allWeapons').hidden = found.length <= rows.length;
  $('allWeapons').textContent = `Ver las ${found.length} armas`;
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

// --- Miras: libre, sin aumento, por aumento o una puntual, sólo las que entran en el arma ---
const FLAT = 'zoom:1';
const zoomLabel = (zoom) => zoom.map((z) => `${num(z, 2)}x`).join(' / ');
const zoomKey = (s) => s.zoom.join('-');
const sights = () => current().sights.map((i) => db().sights[i]);
/** Compara número a número; si una lista es el comienzo de la otra, va primero la corta. */
const inOrder = (a, b) => { const i = a.findIndex((x, k) => x !== b[k]); return i < 0 ? a.length - b.length : b[i] === undefined ? 1 : a[i] - b[i]; };
const byZoom = (a, b) => a.zoom[0] - b.zoom[0] || a.zoom.length - b.zoom.length || inOrder(a.zoom, b.zoom); // 1x, 1x / 4x, 1x / 6x, 1x / 3x / 9x, 2x, 2x / 8x…
const zoomsOf = (list) => [...new Map([...list].sort(byZoom).map((s) => [zoomKey(s), s.zoom]))];
const TYPES = { any: 'Todas', normal: 'Normales', thermal: 'Térmicas', night: 'Nocturnas' };
const TYPE_NAME = { thermal: 'térmica', night: 'nocturna' };
const typesOf = (list) => Object.keys(TYPES).filter((t) => t === 'any' || list.some((s) => s.type === t));
const ofType = (list, type) => (type === 'any' ? list : list.filter((s) => s.type === type));
/** ¿Alguna de estas miras cumple con el botón o el aumento pedido? */
const anyFits = (list, optic) => (optic === 'magnified' ? list.some((s) => s.zoom.at(-1) >= 2) : ['any', 'none'].includes(optic) || list.some((s) => s.id === optic || `zoom:${zoomKey(s)}` === optic));
const facts = (s) => [zoomLabel(s.zoom), TYPE_NAME[s.type]].filter(Boolean).join(', ');
const chosenSight = () => db().sights.find((s) => s.id === state.optic);
const sightText = (optic) => (optic.startsWith('zoom:') ? `mira de ${zoomLabel(optic.slice(5).split('-').map(Number))}` : db().sights.find((s) => s.id === optic)?.name ?? 'esa mira');
/** Cuál de los cuatro botones corresponde a lo elegido. */
const sightKind = () => (['any', 'none'].includes(state.optic) ? 'free' : state.optic === FLAT ? 'flat' : state.optic === 'magnified' || state.optic.startsWith('zoom:') ? 'zoom' : 'pick');
/** La segunda mira se ofrece sólo junto a una con aumento. */
const magnified = () => sightKind() === 'zoom' || (sightKind() === 'pick' && Math.max(...(chosenSight()?.zoom ?? [1])) > 1);
const setSight = (optic) => { state.optic = optic; changed(); };
const setType = (type) => {
  state.sightType = type;
  // Si no hay miras de ese tipo con el aumento pedido, se queda con cualquiera del tipo.
  const list = ofType(sights(), type);
  if (!anyFits(list, state.optic)) state.optic = sightKind() === 'zoom' && anyFits(list, 'magnified') ? 'magnified' : 'any';
  changed();
};
/** Rehace una fila de botones sin que el teclado pierda el lugar. */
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
  $('sightTypesRow').hidden = kind === 'pick' || types.length < 3; // con un solo tipo no hay nada que elegir
  redraw($('sightTypes'), types.map((t) => chip(TYPES[t], state.sightType === t, () => setType(t))));
  $('zoomsRow').hidden = kind !== 'zoom';
  if (kind === 'zoom') {
    redraw($('zooms'), [chip('Cualquiera', state.optic === 'magnified', () => setSight('magnified')),
      ...zooms.map(([key, zoom]) => chip(zoomLabel(zoom), state.optic === `zoom:${key}`, () => setSight(`zoom:${key}`)))]);
  }
  const s = kind === 'pick' ? chosenSight() : null;
  $('chosen').hidden = !s;
  if (s) $('chosen').replaceChildren(partImage(s), h('div', {}, s.name, h('small', {}, facts(s))), h('button', { type: 'button', onclick: () => openPicker(sightPicker) }, 'Cambiar'));
}

// --- Láser y linterna: cualquiera, por función o un modelo puntual ---
const FUNCTION = { light: 'linterna', laser: 'láser', irLight: 'linterna IR', irLaser: 'láser IR' };
const COLOR = { red: 'rojo', green: 'verde', blue: 'azul' };
const capital = (t) => t[0].toUpperCase() + t.slice(1);
const tacticals = () => current().tacticals.map((i) => db().tacticals[i]);
const functionKey = (t) => t.functions.join('-');
const functionRank = (t) => t.functions.map((f) => Object.keys(FUNCTION).indexOf(f));
const byFunction = (a, b) => a.functions.length - b.functions.length || inOrder(functionRank(a), functionRank(b));
const functionLabel = (list) => (list.length === 1 ? `Sólo ${FUNCTION[list[0]]}` : capital(list.map((f) => FUNCTION[f]).join(' + ')));
const functionsIn = (list) => [...new Map(list.filter((t) => t.functions.length).sort(byFunction).map((t) => [functionKey(t), t.functions]))];
const tacticalFacts = ({ functions, laser }) => (functions.length ? capital(functions.map((f) => (f === 'laser' && laser ? `láser ${COLOR[laser]}` : FUNCTION[f])).join(' + ')) : 'Función sin clasificar');
const tacticalKind = () => (['none', 'any'].includes(state.tactical) ? state.tactical : /^(with|has):/.test(state.tactical) ? 'with' : 'pick');
/** Funciones marcadas. 'has:' pide al menos esas; 'with:', esas y ninguna más. */
const marked = (wanted) => wanted.slice(wanted.indexOf(':') + 1).split('-').filter(Boolean);
const withAll = (list, functions) => list.filter((t) => functions.every((f) => t.functions.includes(f)));
const exactly = (list, functions) => list.some((t) => functionKey(t) === functions.join('-'));
const tacticalFits = (list, wanted) => ['none', 'any'].includes(wanted) || (wanted.startsWith('has:') && withAll(list, marked(wanted)).length > 0) || list.some((t) => t.id === wanted || `with:${functionKey(t)}` === wanted);
const tacticalText = (wanted) => (/^(with|has):/.test(wanted) ? `un dispositivo con ${marked(wanted).map((f) => FUNCTION[f]).join(' + ')}` : db().tacticals.find((t) => t.id === wanted)?.name ?? 'ese dispositivo');
const setTactical = (wanted) => { state.tactical = wanted; changed(); };

const listed = (functions) => functions.map((f) => FUNCTION[f]).join(' ni ');
/** Las casillas: se desactiva la función que ningún dispositivo del arma tiene junto con lo marcado. */
function syncFunctions(all) {
  const want = marked(state.tactical), fits = withAll(all, want), only = state.tactical.startsWith('with:');
  const blocked = Object.keys(FUNCTION).filter((f) => !want.includes(f) && !withAll(all, [...want, f]).length);
  document.querySelectorAll('[data-function]').forEach((box) => { box.checked = want.includes(box.dataset.function); box.disabled = blocked.includes(box.dataset.function); });
  const alone = want.length > 0 && exactly(all, want);
  $('onlyThose').checked = only;
  $('onlyThose').disabled = !alone;
  const count = only ? fits.filter((t) => t.functions.length === want.length).length : fits.length;
  const always = Object.keys(FUNCTION).filter((f) => !want.includes(f) && fits.every((t) => t.functions.includes(f)));
  $('functionsNote').textContent = !want.length ? 'Marcá lo que tiene que tener. Sin marcar nada, vale cualquiera.' : [
    `${count} ${count === 1 ? 'dispositivo' : 'dispositivos'} para esta arma.`,
    alone ? '' : always.length ? `Siempre ${always.length === 1 ? 'viene' : 'vienen'} también con ${always.map((f) => FUNCTION[f]).join(' y ')}.` : 'Ninguno trae sólo eso.',
    blocked.length ? `No existe con eso y además ${listed(blocked)}.` : ''].filter(Boolean).join(' ');
}
function markFunctions() {
  const want = Object.keys(FUNCTION).filter((f) => document.querySelector(`[data-function=${f}]`).checked);
  // "Sin otras funciones" sólo se mantiene si existe un dispositivo así.
  setTactical(`${$('onlyThose').checked && exactly(tacticals(), want) ? 'with' : 'has'}:${want.join('-')}`);
}

function syncTactical() {
  const kind = tacticalKind(), all = tacticals();
  document.querySelectorAll('[data-tactical]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.tactical === kind)); b.disabled = b.dataset.tactical !== 'none' && !all.length; });
  $('functions').hidden = kind !== 'with';
  if (kind === 'with') syncFunctions(all);
  const t = kind === 'pick' ? db().tacticals.find((x) => x.id === state.tactical) : null;
  $('chosenTactical').hidden = !t;
  if (t) $('chosenTactical').replaceChildren(partImage(t), h('div', {}, t.name, h('small', {}, tacticalFacts(t))), h('button', { type: 'button', onclick: () => openPicker(tacticalPicker) }, 'Cambiar'));
}

function partImage(s, size = 'icon') {
  const img = h('img', { src: photo(s.id, size), alt: '', loading: 'lazy' });
  // Si no está la imagen grande sirve la chica.
  img.addEventListener('error', () => { if (size === 'icon') img.remove(); else { size = 'icon'; img.src = photo(s.id, 'icon'); } });
  // El nombre corto va encima, como en el inventario del juego.
  return h('span', { className: 'thumb' }, img, h('b', { 'aria-hidden': 'true', title: s.short }, s.short));
}

/** Oferta más barata de una pieza con los comerciantes marcados (igual que en el motor). */
function partOffer(s) {
  const a = options().availability;
  const open = (o) => !a || ((a.traders[o.trader] ?? 0) >= o.level && (a.quests || !o.quest));
  const offers = s.offers.filter(open).map((o) => ({ source: 'trader', ...o }));
  if (state.barters) offers.push(...(s.barters ?? []).filter(open).map((o) => ({ source: 'barter', ...o, price: state.fleaPrice === 'last' ? o.priceLast : o.price })));
  const flea = state.fleaPrice === 'last' ? s.fleaLast : s.flea;
  if (flea != null && (!a || (a.flea && (a.level ?? Infinity) >= (s.fleaLevel ?? 0)))) offers.push({ source: 'flea', price: flea, at: s.fleaAt, minLevel: s.fleaLevel });
  return offers.sort((x, y) => x.price - y.price)[0] ?? null;
}

// --- Panel para elegir una pieza puntual. Cada catálogo dice qué lista, cómo la agrupa y qué hace al elegir ---
const sightPicker = {
  title: 'Elegir mira', placeholder: 'Buscar por nombre: ACOG, EOTech, PSO…', count: ['mira', 'miras'], empty: 'Ninguna mira coincide. Probá con otro nombre o aumento.',
  list: sights, types: () => typesOf(sights()), selected: () => state.optic, choose: setSight,
  all: 'Todo aumento', groupOf: zoomKey, groups: (list) => zoomsOf(list).map(([key, zoom]) => [key, zoomLabel(zoom)]), facts, sort: ['Aumento', byZoom],
  // Si ya había pedido un aumento o un tipo, arranca filtrado por eso.
  start: () => ({ group: state.optic.startsWith('zoom:') ? state.optic.slice(5) : null, type: sightKind() === 'pick' ? 'any' : state.sightType }),
};
const tacticalPicker = {
  title: 'Elegir láser o linterna', placeholder: 'Buscar por nombre: PEQ-15, Perst-3, SureFire…', count: ['dispositivo', 'dispositivos'], empty: 'Ningún dispositivo coincide. Probá con otro nombre o función.',
  list: tacticals, types: () => [], selected: () => state.tactical, choose: setTactical,
  all: 'Todas las funciones', groupOf: functionKey, groups: (list) => functionsIn(list).map(([key, l]) => [key, functionLabel(l)]), facts: tacticalFacts, sort: ['Función', byFunction],
  start: () => ({ group: state.tactical.startsWith('with:') ? state.tactical.slice(5) : null, type: 'any' }),
};
let picker = null, filter = { group: null, type: 'any' };
function openPicker(catalog) {
  picker = catalog;
  filter = picker.start();
  $('pickTitle').textContent = `${picker.title} para ${current().short}`;
  $('pickSearch').value = '';
  $('pickSearch').placeholder = picker.placeholder;
  $('pickSort').replaceChildren(...[['ergo', 'Mejor ergo'], ['price', 'Más barata'], ['group', picker.sort[0]]].map(([value, text]) => h('option', { value }, text)));
  drawPicker();
  $('pickDialog').showModal();
  $('pickDialog').scrollTop = 0;
}
function drawPicker() {
  const types = picker.types(), all = ofType(picker.list(), filter.type), query = $('pickSearch').value, sort = $('pickSort').value;
  const groups = picker.groups(all);
  if (!groups.some(([key]) => key === filter.group)) filter.group = null; // ese grupo no existe en el tipo elegido
  const only = (change) => () => { Object.assign(filter, change); drawPicker(); };
  $('pickKinds').hidden = types.length < 3;
  redraw($('pickKinds'), types.map((t) => chip(TYPES[t], filter.type === t, only({ type: t }))));
  redraw($('pickGroups'), [chip(picker.all, filter.group === null, only({ group: null })), ...groups.map(([key, text]) => chip(text, filter.group === key, only({ group: key })))]);
  const mustBuy = state.limited || state.pricedOnly || state.budget != null;
  const rows = all.filter((s) => (filter.group === null || picker.groupOf(s) === filter.group) && matches(query, s.name, s.short, picker.facts(s))).map((s) => ({ s, offer: partOffer(s) }));
  const price = (x) => x.offer?.price ?? Infinity;
  const cheaper = (a, b) => (price(a) === price(b) ? 0 : price(a) - price(b));
  rows.sort((a, b) => (sort === 'price' ? cheaper(a, b) : sort === 'group' ? picker.sort[1](a.s, b.s) : 0) || b.s.ergo - a.s.ergo || a.s.weight - b.s.weight || cheaper(a, b) || a.s.name.localeCompare(b.s.name));
  $('pickCount').textContent = rows.length ? `${rows.length} ${picker.count[rows.length === 1 ? 0 : 1]}. El montaje que haga falta se agrega solo.` : picker.empty;
  $('pickList').replaceChildren(...rows.map(({ s, offer }) => {
    const [cost, from] = source(offer), blocked = !offer && mustBuy;
    return h('li', {}, h('button', { type: 'button', disabled: blocked, 'aria-pressed': String(s.id === picker.selected()), onclick: () => { $('pickDialog').close(); picker.choose(s.id); } },
      partImage(s), h('span', { className: 'name' }, s.name),
      h('span', { className: 'facts' }, h('b', {}, picker.facts(s)), h('span', {}, `${signed(s.ergo, 2)} ergo`), h('span', {}, `${num(s.weight * 1000, 0)} g`), h('span', {}, blocked ? 'No se consigue con tus filtros' : cost), blocked ? null : h('small', {}, from))));
  }));
}

/** Si el arma nueva no admite la mira o el cargador pedidos, vuelve a lo general y lo avisa. */
let notice = null;
function fit() {
  const w = current(), lost = [];
  if (state.capacity !== 'factory' && state.capacity !== null && !w.capacities.includes(state.capacity)) { lost.push(`cargadores de ${state.capacity} balas: quedó el de fábrica`); state.capacity = 'factory'; }
  if (state.sightType !== 'any' && !typesOf(sights()).includes(state.sightType)) { lost.push(`miras ${TYPES[state.sightType].toLowerCase()}: quedaron todas`); state.sightType = 'any'; }
  // Una mira elegida por nombre no depende del tipo.
  if (!anyFits(sightKind() === 'pick' ? sights() : ofType(sights(), state.sightType), state.optic) && state.optic !== 'magnified') { lost.push(`${sightText(state.optic)}: quedó libre`); state.optic = 'any'; }
  if (!tacticalFits(tacticals(), state.tactical)) { lost.push(`${tacticalText(state.tactical)}: ${tacticals().length ? 'quedó cualquiera' : 'quedó sin láser ni linterna'}`); state.tactical = tacticals().length ? 'any' : 'none'; }
  notice = lost.length ? `Esta arma no admite ${lost.join('; ni ')}.` : null;
}
const capacity = () => (state.capacity === 'factory' ? (current().capacities.includes(current().magazine) ? current().magazine : null) : state.capacity);

function choose(w) {
  // Las piezas fijadas son de otra arma. Los vetos de cada build se recuerdan.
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
  $('reportOpen').addEventListener('click', () => { $('reportStatus').textContent = ''; $('reportClose').textContent = 'Cancelar'; $('reportDialog').showModal(); $('reportText').focus(); });
  $('reportClose').addEventListener('click', () => $('reportDialog').close());
  $('historyOpen').addEventListener('click', () => { drawHistory(); $('historyDialog').showModal(); });
  $('historyClose').addEventListener('click', () => $('historyDialog').close());
  $('historyClear').addEventListener('click', () => { past.change(() => []); drawHistory(); $('historyClose').focus(); });
  $('reportSave').addEventListener('click', saveReport);
  $('pickClose').addEventListener('click', () => $('pickDialog').close());
  $('pickDialog').addEventListener('click', (e) => { if (e.target === $('pickDialog')) $('pickDialog').close(); }); // clic afuera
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
  document.querySelectorAll('[data-game]').forEach((b) => b.addEventListener('click', () => { state.gameMode = b.dataset.game; $('level').value = state.levels[state.gameMode] ?? ''; footer(); changed(); }));
  document.querySelectorAll('[data-suppressor]').forEach((b) => b.addEventListener('click', () => { state.suppressor = b.dataset.suppressor; changed(); }));
  for (const id of ['magazine', 'pricedOnly', 'ergoCap', 'mountsNeedScope', 'opticOnTop', 'secondSight']) $(id).addEventListener('change', () => { state[id] = $(id).checked; changed(); });
  document.querySelectorAll('[data-access]').forEach((b) => b.addEventListener('click', () => { state.limited = b.dataset.access !== 'any'; if (state.limited) state.flea = b.dataset.access === 'market'; changed(); }));
  $('level').addEventListener('input', () => { const n = parseInt($('level').value, 10); state.levels[state.gameMode] = n >= 1 ? Math.min(n, 79) : null; changed(450); });
  $('wholeMarket').addEventListener('click', () => { state.levels[state.gameMode] = null; $('level').value = ''; changed(); });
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
  $('copy').addEventListener('click', async () => {
    const { build, weapon } = last;
    const text = [`${weapon.name}: ${num(Math.max(0, build.stats.ergo))} ergo, ${num(build.stats.recoilV, 0)} recoil vertical, ${rub(build.price.total)}`,
      `${weapon.name} (${build.price.hasWeapon ? 'ya la tenés' : source(build.price.weapon).join(', ')})`,
      ...build.parts.map((p) => `${'  '.repeat(p.depth)}${p.name} (${source(p.offer).join(', ')})`)].join('\n');
    try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Lista copiada'; } catch { $('copy').textContent = 'No se pudo copiar'; }
    setTimeout(() => { $('copy').textContent = 'Copiar lista'; }, 1800);
  });
  // Al bajar, el resultado y las opciones quedan a mano en una barra.
  new IntersectionObserver(([e]) => { const on = !e.isIntersecting && e.boundingClientRect.bottom < 0; $('mini').classList.toggle('on', on); $('mini').inert = !on; $('mini').ariaHidden = String(!on); }).observe($('strip'));
  $('toOptions').addEventListener('click', () => $('stripTitle').scrollIntoView({ block: 'start', behavior: calm() }));
  let width = innerWidth;
  addEventListener('resize', () => { if (last && innerWidth !== width) { width = innerWidth; drawView(); } });
}

const moment = (t) => new Date(t).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Qué es el precio elegido, cuándo lo chequeó tarkov.dev y cuándo se bajó. */
function priceNote() {
  const { checkedAt, fetchedAt } = db(), fetched = Date.parse(fetchedAt);
  $('priceNote').replaceChildren(
    state.fleaPrice === 'last' ? 'La oferta más baja que vio tarkov.dev la última vez que miró cada pieza.' : 'Promedio de las ofertas de las últimas 24 horas.',
    h('span', {}, `Último chequeo: ${moment(checkedAt)} (${ago(checkedAt)})`),
    h('span', {}, `Precios actualizados: ${moment(fetched)} (${ago(fetched)})`));
}

function footer() {
  const date = new Date(db().fetchedAt).toLocaleString('es-AR', { dateStyle: 'long' });
  $('footer').replaceChildren(`Datos de `, h('a', { href: 'https://tarkov.dev', target: '_blank', rel: 'noreferrer' }, 'tarkov.dev'), `, del ${date}. The Sommelier es un proyecto de fans: no es oficial ni tiene relación con Battlestate Games.`);
}

try {
  const res = await fetch('./meta.json');
  if (!res.ok) throw new Error(`meta.json: ${res.status}`);
  meta = await res.json();
  start(meta.version);
  // La versión para PC guardaba estos vetos en un archivo: se traen una sola vez.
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
  changed();
} catch (e) {
  console.error(e);
  message('No se pudieron cargar las armas. Fijate tu conexión y recargá la página.', true);
}
