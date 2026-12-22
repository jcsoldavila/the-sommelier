// Usa la app como una persona, en el Edge o Chrome que ya está instalado.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createApp } from '../src/server.js';

let server, browser, page, dir, url;
const errors = [];
let missing = false;

before(async () => {
  for (const channel of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel }); break; } catch { /* probar el otro */ } }
  if (!browser) { missing = true; return; }
  dir = await mkdtemp(path.join(os.tmpdir(), 'armero-e2e-'));
  // Sin red: las imágenes no son parte de lo que se prueba.
  server = await createApp({ settingsFile: path.join(dir, 'settings.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://localhost:${server.address().port}`;
  page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  await page.context().route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { // 404 = imágenes simuladas.
    if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  page.setDefaultTimeout(6000);
  await page.goto(url);
  await settled();
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  if (dir) await rm(dir, { recursive: true, force: true });
});

const settled = async () => {
  await page.waitForTimeout(60);
  await page.waitForFunction(() => document.querySelector('#result').getAttribute('aria-busy') === 'false' && !document.querySelector('#message').textContent.startsWith('Cargando'), null, { timeout: 30_000 });
};
/** Abre el panel de opciones donde está el control, si hace falta, y devuelve el control. */
const need = async (selector) => {
  const id = await page.locator(selector).first().evaluate((e) => { const p = e.closest('[id^=panel-]'); return p?.hidden ? p.id.slice(6) : null; });
  if (id) await page.locator(`#o-${id}`).click();
  return page.locator(selector);
};
const press = async (selector) => { await (await need(selector)).click(); await settled(); };
const tab = async (view) => { await page.locator(`[data-view=${view}]`).click(); if (view === 'curve') await page.locator('#chart svg, #curveBox[hidden]').first().waitFor({ state: 'attached' }); };
const type = async (id, v) => { await (await need(id)).fill(v); await page.waitForTimeout(460); await settled(); }; // el campo espera a que se termine de escribir
const stat = async (i) => Number((await page.locator('#stats .big').nth(i).textContent()).replace(/[^\d,−-]/g, '').replace('−', '-').replace(',', '.'));
const pickMode = async (m) => { await page.locator(`[data-mode=${m}]`).click(); await settled(); };
const pickWeapon = async (text) => { await page.locator('#change').click(); await page.locator('#search').fill(text); await page.keyboard.press('Enter'); await settled(); };
const veto = async (row, how = 'here') => { await row.locator(`[data-do=${how}]`).click(); await settled(); };
const undo = async (which = 'first') => { await (await need('#picks button'))[which]().click(); await settled(); };
const it = (name, fn) => test(name, async (t) => { if (missing) return t.skip('no hay Edge ni Chrome instalado'); await fn(); });

it('arranca con una build calculada', async () => {
  assert.match(await page.title(), /^The Sommelier/);
  assert.match(await page.locator('#weaponName').textContent(), /Colt M4A1/);
  assert.ok(await page.locator('#parts li').count() > 5);
  assert.match(await page.locator('#parts').textContent(), /[3-9]0 balas/, 'por defecto pide el cargador de fábrica o más grande');
});

it('la curva ocupa todo el ancho y se calcula al abrir su pestaña', async () => {
  await tab('curve'); await page.locator('#chart svg').waitFor();
  assert.ok(await page.locator('#chart .dot').count() > 5);
  const [drawn, room] = await page.evaluate(() => [document.querySelector('#chart svg').viewBox.baseVal.width, document.querySelector('#chart').clientWidth]);
  assert.ok(Math.abs(drawn - room) <= 20, `dibujada a ${drawn} en ${room}`);
  await tab('list');
});

it('la ergo negativa se muestra como 0, con la suma real al lado', async () => {
  await pickMode('recoil');
  assert.equal(await stat(0), 0);
  assert.match(await page.locator('#stats').textContent(), /suma real −\d/);
  await pickMode('balanced');
});

it('elegir PvE recalcula con sus precios, y quien tenía Season elegido pasa a PvP', async () => {
  const total = () => page.locator('#stats').textContent();
  const pvp = await total();
  assert.deepEqual(await page.locator('[data-game]').allTextContents(), ['PvP', 'PvE']);
  await press('[data-game=pve]');
  assert.notEqual(await total(), pvp);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('armero:v1')); s.gameMode = 'pvp-season'; localStorage.setItem('armero:v1', JSON.stringify(s)); });
  await page.reload(); await settled();
  assert.equal(await page.locator('[data-game=regular]').getAttribute('aria-pressed'), 'true');
  assert.equal(await total(), pvp);
});

it('cambiar de arma y de objetivo', async () => {
  await pickWeapon('ak-74n');
  assert.match(await page.locator('#weaponName').textContent(), /AK-74N/);
  await pickMode('ergo');
  const ergo = [await stat(0), await stat(1)];
  await pickMode('recoil');
  const recoil = [await stat(0), await stat(1)];
  assert.ok(ergo[0] > recoil[0] && ergo[1] > recoil[1], `${ergo} / ${recoil}`);
  await pickMode('balanced');
  const mid = await stat(0);
  assert.ok(mid < ergo[0] && mid > recoil[0]);
});

it('el control de equilibrio mueve el resultado', async () => {
  const slide = async (v) => { await page.locator('#weight').fill(String(v)); await page.waitForTimeout(260); await settled(); return stat(0); };
  assert.ok(await slide(20) < await slide(80));
  await slide(50);
});

it('mejor recoil con un mínimo de ergo, y al revés', async () => {
  await pickMode('recoil');
  const free = [await stat(0), await stat(1)];
  assert.ok(free[0] < 50);
  await type('#minErgo', '50');
  const floor = [await stat(0), await stat(1)];
  assert.ok(floor[0] >= 50 && floor[1] >= free[1], `${free} / ${floor}`);
  // Está a la vista, debajo de los números, y se saca con la cruz.
  const box = async (s) => page.locator(s).boundingBox(), [nums, field] = [await box('#stats'), await box('#minErgo')];
  assert.ok(field.y >= nums.y + nums.height && field.y < 900, 'a la vista sin abrir nada');
  await page.locator('[data-clear=minErgo]').click(); await settled();
  assert.equal(await page.locator('#minErgo').inputValue(), '');
  assert.ok(!await page.locator('[data-clear=minErgo]').isVisible());
  await type('#minErgo', '50');
  await tab('curve'); await page.locator('#chart svg').waitFor();
  assert.match(await page.locator('#chart').textContent(), /Mínimo 50/);
  await tab('list');
  await type('#minErgo', '190');
  assert.match(await page.locator('#message').textContent(), /se acerca al límite.*llega como máximo a/);
  await type('#minErgo', '');
  await pickMode('ergo');
  await type('#maxRecoil', String(floor[1]));
  assert.ok(await stat(1) <= floor[1] && await stat(0) >= floor[0]);
  await type('#maxRecoil', '');
  // En equilibrado los dos valen a la vez.
  await pickMode('balanced');
  await type('#minErgo', '50');
  assert.ok(await stat(0) >= 50);
  await page.locator('[data-clear=minErgo]').click(); await settled();
  assert.equal(await page.locator('#minErgo').inputValue(), '');
});

const partsText = () => page.locator('#parts').textContent();
it('los cargadores son los del arma, con la cantidad exacta', async () => {
  const listed = () => page.locator('#capacity button').allTextContents();
  assert.deepEqual(await listed(), ['Cualquiera', '10', '20', '30 (de fábrica)', '45', '60', '95']);
  await (await need('#capacity')).getByRole('button', { name: '45', exact: true }).click(); await settled();
  assert.match(await partsText(), /45 balas/);
  await pickWeapon('glock 17');
  assert.ok((await listed()).includes('17 (de fábrica)') && !(await listed()).includes('45'));
  assert.match(await page.locator('#notes').textContent(), /no admite cargadores de 45 balas/);
  await pickWeapon('ak-74n');
  assert.match(await partsText(), /30 balas/);
});

it('mira libre, sin aumento y por aumento', async () => {
  const kinds = { Libre: 'free', 'Sin aumento': 'flat', 'Con aumento': 'zoom' }, kind = (name) => page.locator(`[data-sight=${kinds[name]}]`);
  const pressed = () => page.locator('[data-sight][aria-pressed=true] b').textContent();
  await need('#zooms');
  assert.equal(await pressed(), 'Cualquiera');
  await kind('Sin aumento').click(); await settled();
  assert.match(await partsText(), /, 1x/);
  assert.ok(await page.locator('#zooms').isHidden());
  await kind('Con aumento').click(); await settled();
  const zooms = (await page.locator('#zooms button').allTextContents()).slice(1).map((t) => t.split(' / ').map((z) => parseFloat(z.replace(',', '.'))));
  const ones = zooms.filter((z) => z[0] === 1);
  assert.deepEqual(ones.slice(0, 4), [[1, 2], [1, 3], [1, 4], [1, 6]]);
  assert.deepEqual(ones.at(-1), [1, 3, 9], 'la de tres opciones cierra el grupo de 1x');
  assert.deepEqual(zooms.slice(0, ones.length), ones, 'los de 1x van primero');
  assert.ok(zooms.every((z, i) => !i || z[0] > zooms[i - 1][0] || (z[0] === zooms[i - 1][0] && z.length >= zooms[i - 1].length)), 'por primer número y, dentro de cada uno, por cantidad de opciones');
  await page.locator('#zooms').getByRole('button', { name: '1x / 4x', exact: true }).click(); await settled();
  assert.match(await partsText(), /Mira, 1x \/ 4x/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '1x / 4x', 'el foco no se pierde');
  await kind('Libre').click(); await settled();
  await page.locator('#noSight').check(); await settled();
  await page.locator('#noSight').uncheck(); await settled();
  assert.equal(await pressed(), 'Cualquiera');
});

it('tipo de mira en la barra y en el panel', async () => {
  await need('#sightTypes');
  const types = page.locator('#sightTypes'), panel = page.locator('#pickKinds');
  assert.deepEqual(await types.getByRole('button').allTextContents(), ['Todas', 'Normales', 'Térmicas', 'Nocturnas']);
  await types.getByRole('button', { name: 'Térmicas' }).click(); await settled();
  assert.match(await partsText(), /thermal/);
  await page.locator('[data-sight=pick]').click();
  assert.ok((await page.locator('#pickList .facts b').allTextContents()).every((t) => t.endsWith('térmica')));
  await panel.getByRole('button', { name: 'Nocturnas' }).click();
  assert.equal(await page.locator('#pickList li').count(), 2);
  await page.locator('#pickClose').click();
  // Con un aumento que no existe en ese tipo, queda cualquiera del tipo.
  await page.locator('[data-sight=zoom]').click(); await settled();
  await page.locator('#zooms').getByRole('button', { name: '2x / 8x', exact: true }).click(); await settled();
  await types.getByRole('button', { name: 'Nocturnas' }).click(); await settled();
  assert.match(await partsText(), /night vision/);
  assert.deepEqual(await page.locator('#zooms button').allTextContents(), ['Cualquiera', '3,5x']);
  await types.getByRole('button', { name: 'Todas' }).click(); await settled();
  await page.locator('[data-sight=free]').click(); await settled();
});

it('elegir una mira en el panel trae su montaje', async () => {
  const cards = page.locator('#pickList li');
  await (await need('[data-sight=pick]')).click();
  const all = await cards.count();
  assert.ok(all > 50);
  await page.locator('#pickGroups').getByRole('button', { name: '4x', exact: true }).click();
  const four = await cards.count();
  assert.ok(four > 3 && four < all);
  assert.ok((await page.locator('#pickList .facts b').allTextContents()).every((t) => t === '4x'));
  const rows = (await page.locator('#pickList .facts').allTextContents()).map((t) => /([−+]?[\d,]+) ergo([\d.]+) g/.exec(t)).map((m) => [Number(m[1].replace('−', '-').replace(',', '.')), Number(m[2].replaceAll('.', ''))]);
  assert.ok(rows.every(([e, g], i) => !i || e < rows[i - 1][0] || (e === rows[i - 1][0] && g >= rows[i - 1][1])), 'a igual ergo, primero la más liviana');
  await page.locator('#pickSort').selectOption('price');
  const prices = (await page.locator('#pickList .facts').allTextContents()).map((t) => /ergo[\d.]+ g([\d.]+) ₽/.exec(t)).filter(Boolean).map((m) => Number(m[1].replaceAll('.', '')));
  assert.ok(prices.length > 1 && prices.every((p, i) => !i || p >= prices[i - 1]), prices.join());
  await page.locator('#pickSearch').fill('zzzz');
  assert.match(await page.locator('#pickCount').textContent(), /Ninguna mira/);
  await page.keyboard.press('Escape'); // primero limpia la búsqueda, después cierra
  if (await page.locator('#pickDialog').isVisible()) await page.keyboard.press('Escape');
  assert.ok(await page.locator('#pickDialog').isHidden());
  assert.equal(await page.locator('[data-sight=free]').getAttribute('aria-pressed'), 'true', 'cancelar no cambia nada');

  await page.locator('[data-sight=pick]').click();
  await page.locator('#pickSearch').fill('TA02 4x32');
  await cards.first().getByRole('button').click(); await settled();
  assert.match(await partsText(), /TA02 4x32/);
  assert.match(await partsText(), /necesaria para la mira/);
  assert.match(await page.locator('#chosen').textContent(), /TA02 4x32/);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.locator('#chosen').getByRole('button', { name: 'Cambiar' }).click();
  assert.ok(await page.evaluate(() => { const d = document.querySelector('#pickDialog'), b = d.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && d.scrollWidth <= d.clientWidth; }), 'el panel entra en celular');
  await page.locator('#pickClose').click();
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.locator('[data-sight=free]').click(); await settled();
});

it('láser y linterna: por función, modelo puntual y ninguno', async () => {
  const kind = (k) => page.locator(`[data-tactical=${k}]`);
  await need('[data-tactical=none]');
  assert.equal(await kind('none').getAttribute('aria-pressed'), 'true');
  await kind('with').click(); await settled();
  const box = (f) => page.locator(`[data-function=${f}]`), only = page.locator('#onlyThose'), note = () => page.locator('#functionsNote').textContent();
  assert.match(await note(), /Sin marcar nada, vale cualquiera/);
  await box('laser').check(); await box('irLaser').check(); await settled();
  assert.match(await note(), /Siempre viene también con linterna IR/);
  assert.ok(await only.isDisabled(), 'láser + láser IR solos no existe');
  assert.match(await partsText(), /láser \w+ \+ linterna IR \+ láser IR/);
  await box('irLaser').uncheck(); await box('light').check(); await settled();
  await only.check(); await settled();
  assert.match(await partsText(), /, linterna \+ láser rojo/);
  // Un arma sin el DBAL-PL no puede tener las cuatro: la que falta se desactiva y dice por qué.
  const { w, own } = await page.evaluate(async () => {
    const m = (await (await fetch('/meta.json')).json()).modes.regular;
    const own = (x) => x.tacticals.map((i) => m.tacticals[i].functions);
    const w = m.weapons.find((x) => own(x).some((f) => f.includes('light') && f.includes('laser')) && !own(x).some((f) => f.length === 4));
    return { w: w?.name, own: w && own(w) };
  });
  if (w) {
    const before = await page.locator('#weaponName').textContent();
    await pickWeapon(w);
    await only.uncheck(); await settled();
    assert.ok(!own.some((f) => ['light', 'laser', 'irLaser'].every((x) => f.includes(x))) && await box('irLaser').isDisabled(), w);
    assert.match(await note(), /No existe con eso y además .*láser IR/);
    await pickWeapon(before);
    await only.check(); await settled();
  }
  await kind('pick').click();
  assert.match(await page.locator('#pickTitle').textContent(), /láser o linterna/);
  assert.ok((await page.locator('#pickList .facts b').allTextContents()).every((t) => t === 'Linterna + láser rojo'), 'arranca filtrado por la función pedida');
  await page.locator('#pickGroups').getByRole('button', { name: 'Todas las funciones' }).click();
  await page.locator('#pickSearch').fill('perst');
  await page.locator('#pickList button').first().click(); await settled();
  assert.match(await page.locator('#chosenTactical').textContent(), /Perst-3/);
  assert.match(await partsText(), /Perst-3.*láser rojo \+ linterna IR \+ láser IR/);
  await (await need('[data-sight=pick]')).click(); // el panel de miras sigue siendo el de miras
  assert.match(await page.locator('#pickTitle').textContent(), /Elegir mira/);
  await page.locator('#pickClose').click();
  await press('[data-tactical=none]');
  assert.ok(await page.locator('#chosenTactical').isHidden());
});

it('precio del mercado: promedio o último, con sus fechas', async () => {
  const flea = (k) => page.locator(`[data-flea="${k}"]`), total = () => stat(3), note = () => page.locator('#priceNote').textContent();
  await need('[data-flea="24h"]');
  assert.equal(await flea('24h').getAttribute('aria-pressed'), 'true');
  assert.match(await note(), /24 horas.*Último chequeo: .*hace.*Precios actualizados: .*(hace|recién)/);
  assert.match(await partsText(), /Mercado, (hace \d+ (min|h|días)|recién)/);
  await pickWeapon('Colt M4A1'); // la AK-74N puede llevar sólo piezas que valen lo mismo de las dos formas
  const before = await total();
  await flea('last').click(); await settled();
  assert.match(await note(), /oferta más baja/);
  assert.notEqual(await total(), before);
  await flea('24h').click(); await settled();
  assert.equal(await total(), before);
  await pickWeapon('AK-74N');
});

it('vetar una pieza la saca, y se puede deshacer', async () => {
  const name = await page.locator('#parts li .what a').first().textContent();
  await veto(page.locator('#parts li').first());
  await settled();
  assert.ok(!(await page.locator('#parts .what a').allTextContents()).includes(name));
  await undo();
  assert.ok((await page.locator('#parts .what a').allTextContents()).includes(name));
});

it('fijar una pieza la mantiene al cambiar de objetivo', async () => {
  const name = await page.locator('#parts li .what a').first().textContent();
  await page.locator('#parts li').first().locator('[data-do=pinned]').click();
  await settled();
  assert.equal(await page.locator('#parts [data-do=pinned][aria-pressed=true]').count(), 1);
  await pickMode('recoil');
  assert.ok((await page.locator('#parts .what a').allTextContents()).includes(name));
  await undo();
});

it('vetar una pieza dice qué sacar, qué poner y qué cambia de rebote', async () => {
  const names = async () => (await page.locator('#parts li').evaluateAll((l) => l.map((x) => x.querySelector('.what').firstChild.textContent))).sort();
  const box = page.locator('#changes');
  if (await box.isVisible()) await box.getByRole('button', { name: 'Listo, ya la cambié' }).click(); // soltar la pieza del test anterior también cuenta
  assert.ok(await box.isHidden());
  const before = await names(), gone = before.find((n) => /barrel/i.test(n));
  await veto(page.locator('#parts li', { hasText: gone }));
  const lines = (await box.locator('li .out, li .in').allTextContents()), text = await box.textContent();
  assert.ok(lines[0].startsWith(`Sacá ${gone}`) && lines[0].includes('la vetaste'), lines[0]);
  assert.match(text, /Comprar lo nuevo: [\d.]+/);
  // Aplicar los cambios a la lista vieja da la nueva.
  const after = await names(), left = [...before];
  for (const l of lines.filter((x) => x.startsWith('Sacá'))) left.splice(left.findIndex((n) => l.startsWith(`Sacá ${n} `)), 1);
  const added = after.filter((n) => lines.some((l) => l.startsWith(`Poné ${n} `) || l.startsWith(`Agregá ${n} `)));
  assert.deepEqual([...left, ...added].sort(), after);
  assert.equal(await page.locator('#parts .new').count(), added.length);
  await box.getByRole('button', { name: 'Listo, ya la cambié' }).click();
  assert.ok(await box.isHidden());
  await undo();
});

it('el cargador muestra cuánto tarda y cuánto falla', async () => {
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1'); await settled();
  assert.match(await page.locator('#parts li', { hasText: /\d+ balas/ }).first().textContent(), /30 balas, tiempo de carga −5%, tiempo de revisión −10%, fallas 8%/);
  await tab('stats');
  assert.match(await page.locator('#allStats').textContent(), /Recoil horizontal.*Tiempo de carga−5%.*Fallas8%/);
  assert.match(await page.locator('#secondary').textContent(), /el cargador \(carga, revisión y fallas\)/);
  await tab('list');
  await pickWeapon(before);
});

it('cada miniatura lleva el nombre corto del juego', async () => {
  const short = await page.evaluate(async () => (await (await fetch('/meta.json')).json()).names);
  const shown = await page.locator('#parts .thumb').evaluateAll((l) => l.map((t) => [t.querySelector('img')?.getAttribute('src').match(/[0-9a-f]{24}/)?.[0], t.querySelector('b').textContent]));
  assert.ok(shown.length > 3 && shown.every(([id, text]) => text && (!id || short[id] === text)), JSON.stringify(shown));
  assert.ok(await page.locator('#parts .thumb b').evaluateAll((l) => l.every((b) => b.scrollHeight <= b.clientHeight + 1)), 'ningún nombre queda cortado');
});

it('avisar un problema descarga el mensaje con los filtros y la build que se ve', async () => {
  const status = () => page.locator('#reportStatus').textContent();
  await page.locator('#reportOpen').click();
  await page.locator('#reportSave').click();
  assert.match(await status(), /Escribí qué viste mal/);
  await page.locator('#reportText').fill('Esto está mal');
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#reportSave').click()]), r = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.ok((await status()).includes(file.suggestedFilename()));
  assert.equal(r.message, 'Esto está mal');
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('armero:v1')));
  assert.equal(r.page.state.weapon, state.weapon);
  assert.equal(r.page.weapon, await page.locator('#weaponName').textContent());
  assert.equal(r.page.build.parts.length, await page.locator('#parts li').count());
  assert.ok(r.page.requests.some((q) => q.kind === 'optimize') && r.page.seen.stats.includes('Ergonomía'));
  await page.locator('#reportClose').click();
});

it('MOA máximo: opcional, con el dato del arma y la guía por tipo', async () => {
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1'); await pickMode('recoil');
  const moa = async () => Number((await page.locator('#stats').textContent()).match(/([\d,]+)MOA/)[1].replace(',', '.'));
  assert.equal(await page.locator('#maxMoa').inputValue(), '', 'por defecto no limita');
  const free = await moa();
  assert.match(await page.locator('#moaNote').textContent(), /1,82 de fábrica y hasta 0,8 con las mejores piezas/);
  await type('#maxMoa', '0,9');
  assert.ok(free > 0.9 && await moa() <= 0.9);
  await type('#maxMoa', '0,3');
  assert.match(await page.locator('#message').textContent(), /lo más preciso que llega esta arma es 0,8 MOA/);
  await (await need('#moaGuide summary')).click();
  assert.equal(await page.locator('#moaTable tbody tr').count(), 8);
  assert.match(await page.locator('#moaTable .mine').textContent(), /Fusil de asalto/);
  await page.locator('#moaGuide summary').click();
  await type('#maxMoa', '');
  assert.equal(await moa(), free);
  await pickMode('balanced'); await pickWeapon(before);
});

it('en el gráfico el límite pedido no pisa las otras etiquetas', async () => {
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1');
  await pickMode('recoil');
  await tab('curve'); await page.locator('#chart svg').waitFor();
  for (const min of ['50', '55', '60', '70']) {
    await type('#minErgo', min);
    const boxes = await page.locator('#chart text.label, #chart text.limitText').evaluateAll((l) => l.map((t) => { const b = t.getBBox(); return [b.x, b.y, b.width, b.height, t.textContent]; }));
    assert.equal(boxes.length, 3, min);
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a[0] >= b[0] + b[2] || b[0] >= a[0] + a[2] || a[1] >= b[1] + b[3] || b[1] >= a[1] + a[3], `${min}: ${a[4]} pisa ${b[4]}`);
  }
  await type('#minErgo', '');
  await tab('list');
  await pickMode('balanced');
  await pickWeapon(before);
});

it('la vista de armado se puede ir tildando y se acuerda', async () => {
  const before = await page.locator('#weaponName').textContent(), tiles = page.locator('#benchSteps button.tile'), text = () => page.locator('#benchText').textContent();
  await pickWeapon('Colt M4A1'); await settled();
  const total = await page.locator('#parts li').count();
  await page.locator('[data-view=bench]').click();
  assert.ok(await page.locator('#parts').isHidden());
  assert.equal(await tiles.count(), total);
  assert.match(await text(), new RegExp(`^Sigue: 1\\. .*0 de ${total} puestas`));
  await page.locator('.tile.next').click();
  await page.locator('.tile.next').click();
  assert.equal(await page.locator('.tile.done').count(), 2);
  await page.mouse.move(0, 0);
  await page.reload(); await settled();
  assert.equal(await page.locator('.tile.done').count(), 2, 'se acuerda al recargar');
  assert.match(await text(), new RegExp(`^Sigue: 3\\. .*2 de ${total} puestas`));
  await tiles.last().hover();
  assert.doesNotMatch(await text(), /^Sigue/);
  await page.locator('#showEmpty').check();
  assert.ok(await page.locator('.tile.none').count() > 0);
  await page.waitForFunction(() => [...document.querySelectorAll('.tile .icons img')].every((i) => i.complete));
  assert.deepEqual(await page.locator('.tile .icons').evaluateAll((l) => [l.filter((x) => x.scrollWidth > x.clientWidth || [...x.children].some((i) => !i.naturalWidth)).length, l.some((x) => x.children.length)]), [0, true], 'los iconos cargan y entran');
  assert.equal(await page.locator('.tile .thumb').evaluateAll((l) => l.filter((x) => { const i = x.querySelector('img'), a = x.getBoundingClientRect(), b = i?.getBoundingClientRect(); return i && (b.bottom > a.bottom || b.top < a.top || b.right > a.right); }).length), 0, 'dibujos cortados');
  assert.match(await page.locator('#benchSteps li').first().textContent(), /Paso 1.*directo en el arma/);
  assert.equal(await page.locator('#benchSteps li').first().locator('.group > p').count(), 0);
  assert.equal(await page.locator('#benchSteps li').nth(1).locator('.group:not(:has(> p))').count(), 0, 'desde el paso 2 dice sobre qué pieza va');
  assert.deepEqual(await page.locator('.tile .where').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent)), [], 'nombres de lugar cortados');
  await page.locator('#showEmpty').uncheck();
  await page.locator('#benchReset').click();
  assert.equal(await page.locator('.tile.done').count(), 0);
  // Con la build marcada como propia ya está todo puesto; al vetar una pieza falta sólo lo nuevo.
  await page.locator('#own').click(); await settled();
  assert.match(await text(), /Están todas puestas/);
  await page.locator('[data-view=list]').click();
  await veto(page.locator('#parts li', { hasText: /inch barrel/ }).first());
  await page.locator('[data-view=bench]').click();
  const left = total - await page.locator('.tile.done').count();
  assert.ok(left > 0 && left < total, `${left} de ${total}`);
  await page.locator('#changes').getByRole('button', { name: 'Olvidar mi build' }).click(); await settled();
  await undo();
  await page.locator('[data-view=list]').click();
  await pickWeapon(before);
});

it('con "Ya tengo esta build" un veto cambia lo mínimo, y se puede ver la entera', async () => {
  const box = page.locator('#changes'), fresh = () => page.locator('#parts .new').count();
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1');
  await pickMode('recoil');
  await page.locator('#own').click(); await settled();
  assert.match(await box.textContent(), /Es la build que ya tenés/);
  await veto(page.locator('#parts li', { hasText: /inch barrel/ }).first());
  assert.match(await box.textContent(), /Qué cambiarle a tu arma.*Si la rehacés entera: /);
  const few = await fresh();
  await box.getByRole('button', { name: 'Ver la build entera' }).click(); await settled();
  const many = await fresh();
  assert.ok(few >= 1 && few < many, `${few} contra ${many}`);
  await page.reload(); await settled();
  assert.equal(await fresh(), many, 'se acuerda al recargar');
  await box.getByRole('button', { name: 'Cambiar lo menos posible' }).click(); await settled();
  assert.equal(await fresh(), few);
  await box.getByRole('button', { name: 'Listo, ya la cambié' }).click(); await settled();
  assert.match(await box.textContent(), /Es la build que ya tenés/);
  await pickMode('ergo');
  assert.match(await box.textContent(), /Cambiaste el objetivo/);
  await box.getByRole('button', { name: 'Olvidar mi build' }).click(); await settled();
  assert.ok(await box.isHidden());
  await undo();
  await pickMode('balanced');
  await pickWeapon(before);
});

it('si vetaste sin marcar tu build, la podés marcar después', async () => {
  const box = page.locator('#changes'), fresh = () => page.locator('#parts .new').count();
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1');
  await pickMode('recoil');
  await veto(page.locator('#parts li', { hasText: /inch barrel/ }).first());
  const many = await fresh();
  await box.getByRole('button', { name: 'Ya tengo armada la anterior' }).click(); await settled();
  assert.match(await box.textContent(), /Qué cambiarle a tu arma/);
  assert.ok(await fresh() < many);
  await box.getByRole('button', { name: 'Olvidar mi build' }).click(); await settled();
  await undo();
  await pickMode('balanced');
  await pickWeapon(before);
});

it('un presupuesto imposible muestra el arma de fábrica y el motivo, y sacarlo lo arregla', async () => {
  await (await need('#budget')).fill('500');
  await page.waitForTimeout(560);
  await settled();
  assert.match(await page.locator('#message').textContent(), /presupuesto/);
  assert.match(await page.locator('#message').textContent(), /de fábrica/);
  assert.ok(await page.locator('#build').isVisible());
  await tab('curve');
  await page.locator('#curveNote', { hasText: /no hay builds/ }).waitFor();
  await tab('list');
  assert.match(await partsText(), /viene con el arma/);
  await page.locator('#budget').fill('');
  await page.waitForTimeout(560);
  await settled();
  assert.ok(await page.locator('#message').isHidden());
});

it('el arma está en la lista y, si ya la tenés, se descuenta del total', async () => {
  const total = async () => Number((await page.locator('#stats .big').nth(3).textContent()).replace(/\D/g, '')), row = page.locator('#gun li');
  assert.match(await row.textContent(), /AK-74N/);
  const before = await total(), gun = Number((await row.locator('.cost').evaluate((c) => c.firstChild.textContent)).replace(/\D/g, ''));
  assert.ok(gun > 0);
  await row.getByRole('button', { name: 'Ya la tengo' }).click(); await settled();
  assert.equal(await total(), before - gun);
  assert.match(await row.textContent(), /Ya la tenés/);
  assert.ok(await page.locator('#hasWeapon').isChecked(), 'es la misma opción que la del presupuesto');
  await (await need('#hasWeapon')).uncheck(); await settled();
  assert.equal(await total(), before);
});

it('los trueques se incluyen a pedido y dicen qué entregar', async () => {
  const text = async () => `${await page.locator('#gun').textContent()} ${await partsText()}`;
  await pickWeapon('Colt M4A1');
  await access('traders');
  assert.doesNotMatch(await text(), /trueque/);
  assert.equal(await page.locator('#traders').getByRole('group', { name: 'Ref' }).count(), 0);
  await (await need('#barters')).check(); await settled();
  assert.match(await text(), /≈ [\d.]+ ₽trueque con \w+ \d.*?: \d+\s×\s/);
  assert.match(await page.locator('#notes').textContent(), /trueque/);
  assert.equal(await page.locator('#traders').getByRole('group', { name: 'Ref' }).count(), 1);
  await page.locator('#barters').uncheck(); await settled();
  await access('any');
  await pickWeapon('AK-74N');
});

const access = (kind) => press(`[data-access=${kind}]`);

it('dónde comprás limita a comerciantes y mercado', async () => {
  assert.equal(await page.locator('[data-access=any]').getAttribute('aria-pressed'), 'true', 'arranca sin filtro');
  assert.ok(await page.locator('#accessMore').isHidden());
  await access('traders');
  assert.match(await page.locator('#o-shop').textContent(), /Sólo comerciantes/);
  assert.ok(await page.locator('#levelRow').isHidden());
  await page.getByRole('button', { name: 'Todos, nivel 1' }).click(); await settled();
  const sources = async () => page.locator('#parts .cost small').allTextContents();
  assert.ok((await sources()).length && (await sources()).every((s) => / 1(,|$)|viene con el arma/.test(s)), (await sources()).join('; '));
  await page.getByRole('button', { name: 'Mechanic, nivel 3' }).click(); await settled();
  assert.ok((await sources()).every((s) => /Mechanic [123]| 1(,|$)|viene con el arma/.test(s)), (await sources()).join('; '));
  assert.equal(await page.locator('#traders [aria-pressed=true]').count(), 5, 'uno por comerciante; "Todos" ya no coincide');
  await page.reload(); await settled();
  await need('#traders');
  assert.equal(await page.getByRole('button', { name: 'Mechanic, nivel 3' }).getAttribute('aria-pressed'), 'true');
  await need('#traders');
  await page.getByRole('button', { name: 'Todos, nivel 4' }).click(); await settled();
  await access('any');
});

it('la única opción no se puede vetar, y el botón explica qué filtro la deja sola', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1'));
  const load = async (change) => {
    await page.evaluate(async ([json, change]) => {
      const m = (await (await fetch('/meta.json')).json()).modes.regular, s = JSON.parse(json);
      Object.assign(s, { gameMode: 'regular', weapon: m.weapons.find((w) => w.name.startsWith('Colt M4A1')).id, mode: 'recoil', minErgo: null, vetoes: {}, pinned: [], owned: {}, optic: 'zoom:1-6', sightType: 'any', limited: true, flea: false, quests: true, traders: Object.fromEntries(m.traders.map((t) => [t.id, t.maxLevel])) }, change);
      localStorage.setItem('armero:v1', JSON.stringify(s));
    }, [saved, change]);
    await page.reload(); await settled();
  };
  await load({});
  const row = page.locator('#parts li', { hasText: '1x / 6x' }), button = row.locator('[data-do=here]'), tip = row.locator('.action:nth-child(2) .actionTip');
  await row.locator('[data-do=here][aria-disabled=true]').waitFor();
  assert.equal(await tip.evaluate((t) => getComputedStyle(t).visibility), 'hidden');
  await button.hover();
  await page.waitForTimeout(200);
  assert.equal(await tip.evaluate((t) => getComputedStyle(t).visibility), 'visible');
  assert.match(await tip.textContent(), /es la única opción.*el mercado \(flea\) está apagado.*podrías usar .*dejás de pedir mira de 1x \/ 6x/);
  const box = await tip.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 1360, 'el cartel entra en la pantalla');
  const name = await row.locator('.what a').textContent();
  await button.click({ force: true }); await settled();
  assert.ok((await page.locator('#parts .what a').allTextContents()).includes(name), 'no se vetó');
  assert.equal(await page.locator('#picks li').count(), 0);
  assert.ok(await page.locator('#parts [data-do=here]:not([aria-disabled])').count() > 5, 'las demás se pueden vetar');
  // Prendido el mercado hay otra, y se puede vetar.
  await load({ flea: true });
  await veto(row);
  assert.equal(await page.locator('#picks li').count(), 1);
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('vetar siempre vale en todas las armas y queda guardado aparte; vetar en la build, no', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1'));
  const kept = () => page.evaluate(async () => { const { fullNames } = await (await fetch('/meta.json')).json(); return JSON.parse(localStorage.getItem('armero:always')).map((id) => fullNames[id]); });
  const names = () => page.locator('#parts .what a').allTextContents(), first = (i) => page.locator('#parts li:not(:has([aria-disabled=true]))').nth(i);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('armero:v1')); Object.assign(s, { gameMode: 'regular', mode: 'ergo', maxRecoil: null, vetoes: {}, pinned: [], owned: {}, optic: 'any', sightType: 'any', limited: false }); localStorage.setItem('armero:v1', JSON.stringify(s)); });
  await page.reload(); await settled();
  await pickWeapon('M4A1');
  // Los tres botones están a la vista y cada uno dice qué hace al pasar el mouse.
  assert.equal(await first(0).locator('.action button').count(), 3);
  await first(0).locator('[data-do=always]').hover();
  await page.waitForTimeout(200);
  assert.deepEqual(await first(0).locator('.actionTip').evaluateAll((l) => l.map((t) => getComputedStyle(t).visibility)), ['hidden', 'hidden', 'visible']);
  assert.match(await first(0).locator('.actionTip').last().textContent(), /No usarla nunca.*En todas las armas/);
  const [one, two] = await names();
  await veto(page.locator('#parts li', { hasText: one }).first());
  await veto(page.locator('#parts li', { hasText: two }).first(), 'always');
  await page.waitForFunction(() => document.querySelector('#picks [data-list=always] li'));
  await page.waitForTimeout(200);
  assert.deepEqual(await kept(), [two]);
  assert.ok(!(await names()).some((n) => n === one || n === two));
  // Cada vetada se reconoce por su miniatura y dice qué tipo de pieza es.
  const rows = await page.locator('#picks li').evaluateAll((l) => l.map((x) => [x.querySelectorAll('.thumb').length, x.querySelector(':scope > span:not(.thumb)').firstChild.textContent, x.querySelector('small').textContent]));
  assert.deepEqual(rows.map((r) => r[1]), [one, two]);
  assert.ok(rows.every(([thumbs, , kind]) => thumbs === 1 && /^[A-ZÁÉÍÓÚ][a-záéíóú ]+/.test(kind)), JSON.stringify(rows));
  // En otra arma sigue sólo el de siempre; al volver y al recargar están los dos.
  await pickWeapon('M16A2');
  assert.deepEqual(await page.locator('#picks h4').allTextContents(), ['Vetadas siempre, en todas las armas (1)']);
  assert.ok(!(await names()).includes(two));
  await pickWeapon('M4A1');
  await page.reload(); await settled();
  assert.deepEqual(await page.locator('#picks h4').allTextContents(), ['Vetadas sólo en esta build (1)', 'Vetadas siempre, en todas las armas (1)']);
  assert.ok(!(await names()).some((n) => n === one || n === two));
  // Quitar los dos los devuelve, también de lo guardado.
  await undo();
  await undo();
  await page.waitForTimeout(200);
  assert.deepEqual(await kept(), []);
  assert.deepEqual((await names()).slice(0, 2), [one, two]);
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('trae una sola vez los vetos del archivo viejo, y otra pestaña se entera de los cambios', async () => {
  const mods = await page.evaluate(async () => Object.keys((await (await fetch('/meta.json')).json()).names)), [a, b] = [mods[0], mods[40]];
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ banned: [{ id: a }, { id: 'f'.repeat(24) }] }));
  const context = await browser.newContext(), one = await context.newPage(), kept = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('armero:always')));
  await context.route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
  try {
    const open = async (p) => { await p.goto(url); await p.locator('#parts li').first().waitFor({ state: 'attached', timeout: 20_000 }); };
    await open(one);
    assert.deepEqual(await kept(one), [a], 'sólo las piezas que existen');
    const two = await context.newPage();
    await open(two);
    await one.evaluate((ids) => localStorage.setItem('armero:always', JSON.stringify(ids)), [a, b]);
    await two.waitForFunction(() => document.querySelectorAll('#picks [data-list=always] li').length === 2);
    await one.evaluate(() => localStorage.setItem('armero:always', '[]'));
    await one.reload(); await one.locator('#parts li').first().waitFor({ state: 'attached', timeout: 20_000 });
    assert.deepEqual(await kept(one), [], 'no los vuelve a traer');
  } finally { await context.close(); }
});

it('historial: guarda la build que se quedó mirando, la vuelve a abrir y se puede borrar', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1')), rows = page.locator('#historyList li');
  const wait = (n) => page.waitForFunction((n) => JSON.parse(localStorage.getItem('armero:history') ?? '[]').length === n, n, { timeout: 9000 });
  await page.evaluate(() => { localStorage.setItem('armero:history', '[]'); const s = JSON.parse(localStorage.getItem('armero:v1')); Object.assign(s, { gameMode: 'regular', mode: 'balanced', weight: 50, minErgo: null, maxRecoil: null, vetoes: {}, pinned: [], owned: {}, optic: 'any' }); localStorage.setItem('armero:v1', JSON.stringify(s)); });
  await page.reload(); await settled();
  await page.locator('#historyOpen').click();
  assert.ok(await page.locator('#historyEmpty').isVisible());
  await page.locator('#historyClose').click();
  await pickWeapon('M4A1'); await type('#minErgo', '60');
  await wait(1);
  const name = await page.locator('#weaponName').textContent(), shown = [await stat(0), await stat(1), await page.locator('#parts li').count()];
  await pickMode('ergo'); await pickMode('recoil'); // de paso: no llegan a quedar a la vista
  await pickWeapon('AK-74N'); await type('#minErgo', '');
  await wait(2);
  await page.locator('#historyOpen').click();
  assert.equal(await rows.count(), 2, 'la última arriba');
  assert.match(await rows.nth(0).textContent(), /AK-74N/);
  assert.match(await rows.nth(1).textContent(), /M4A1.*\d ergo, \d+ recoil, .* MOA, .*₽.*PvP, \d+ piezas, /);
  await rows.nth(1).locator('button', { hasText: 'Abrir' }).click(); await settled();
  assert.equal(await page.locator('#weaponName').textContent(), name);
  assert.equal(await page.locator('#minErgo').inputValue(), '60');
  assert.deepEqual([await stat(0), await stat(1), await page.locator('#parts li').count()], shown);
  await page.locator('#historyOpen').click();
  await rows.nth(0).locator('button', { hasText: 'Quitar' }).click();
  assert.equal(await rows.count(), 1);
  await page.locator('#historyClear').click();
  assert.ok(await page.locator('#historyEmpty').isVisible());
  await page.locator('#historyClose').click();
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('el arma va entera en la lista, y si no se consigue avisa pero arma la build igual', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1')), gun = page.locator('#gun li');
  const load = async (more) => { await page.evaluate((x) => { const s = JSON.parse(localStorage.getItem('armero:v1')); Object.assign(s, { gameMode: 'regular', mode: 'recoil', minErgo: null, maxRecoil: null, maxMoa: null, budget: null, vetoes: {}, pinned: [], owned: {}, hasWeapon: {}, optic: 'none', limited: false }, x); localStorage.setItem('armero:v1', JSON.stringify(s)); }, more); await page.reload(); await settled(); };
  await load({});
  await pickWeapon('NL545 DI');
  assert.match(await gun.textContent(), /El arma de fábrica, completa: trae \d+ piezas y esta build usa (\d+|ninguna)/);
  assert.ok(await page.locator('#message').isHidden());
  const levels = await page.evaluate(async () => Object.fromEntries((await (await fetch('/meta.json')).json()).modes.regular.traders.map((t) => [t.id, 2])));
  await load({ limited: true, flea: false, quests: true, loyalty: { regular: levels, pve: levels } });
  assert.match(await page.locator('#message').textContent(), /la NL545 DI no se consigue\. La build te la armamos igual\. (La vende|Está en|Sale por) .+ a [\d.]+/);
  assert.match(await gun.textContent(), /fuera de tus filtros/);
  assert.ok(await page.locator('#parts li').count() > 2);
  // Si ya la tenés no hay nada que avisar.
  await page.locator('#gunMine').click(); await settled();
  assert.ok(await page.locator('#message').isHidden());
  await load({});
  await pickWeapon('RPDN');
  assert.match(await page.locator('#message').textContent(), /no se vende en ningún lado.*La build te la armamos igual/);
  await pickWeapon('M4A1');
  assert.match(await gun.textContent(), /la vende sin piezas a/);
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('vetar un color veta también los otros, con un solo renglón para deshacerlo', async () => {
  const row = page.locator('#parts li', { hasText: 'PMAG 30 GEN M3' }).first(), mags = async () => (await page.locator('#parts .what a').allTextContents()).filter((n) => /GEN M3 STANAG 30/.test(n));
  await pickWeapon('M4A1'); await pickMode('ergo');
  if (!(await mags()).length) assert.fail('la M4A1 ya no usa este cargador: elegir otra pieza con colores');
  const before = await mags();
  assert.match(await row.locator('.actionTip').nth(1).textContent(), /También saca la misma pieza en su/);
  await veto(row);
  assert.deepEqual(await mags(), []);
  assert.match(await page.locator('#picks [data-list=here]').textContent(), /en sus \d colores/);
  await undo();
  assert.deepEqual(await mags(), before);
  await pickWeapon('AK-74N');
});

it('suma un punto rojo a la mira con aumento y lo recuerda', async () => {
  await pickWeapon('M4A1'); await pickMode('recoil');
  await need('[data-sight=zoom]');
  assert.ok(!await page.locator('#secondSightRow').isVisible(), 'sólo se ofrece junto a una con aumento');
  await page.locator('[data-sight=zoom]').click(); await settled();
  await page.locator('#zooms button', { hasText: /^1x \/ 6x$/ }).click(); await settled();
  const reds = async () => (await page.locator('#parts .what a').allTextContents()).filter((n) => /reflex sight|holographic/i.test(n)).length;
  assert.equal(await reds(), 0);
  await page.locator('#secondSight').check(); await settled();
  assert.equal(await reds(), 1);
  assert.match(await page.locator('#o-sight').textContent(), /\+ punto rojo/);
  await page.reload(); await settled();
  assert.equal(await reds(), 1);
  await need('[data-sight=free]');
  await page.locator('[data-sight=free]').click(); await settled();
  assert.doesNotMatch(await page.locator('#o-sight').textContent(), /punto rojo/);
  await page.locator('[data-sight=zoom]').click(); await settled();
  await page.locator('#secondSight').uncheck(); await settled();
  await page.locator('[data-sight=free]').click(); await settled();
  await pickWeapon('AK-74N');
});

it('no usa montajes de mira con aumento para un punto rojo, salvo que se destilde', async () => {
  await pickWeapon('SA58'); await pickMode('ergo');
  const box = page.locator('#mountsNeedScope'), rings = async () => (await page.locator('#parts .what a').allTextContents()).filter((n) => /ring scope mount/.test(n)).length;
  assert.ok(await box.isChecked(), 'viene prendida');
  assert.equal(await rings(), 0);
  // Las anillas entran en el guardamanos, así que también se saca la preferencia por el dustcover.
  await need('#opticOnTop');
  assert.ok(await page.locator('#opticOnTop').isChecked(), 'la mira arriba viene prendida');
  await page.locator('#opticOnTop').uncheck(); await settled();
  assert.equal(await rings(), 0);
  await box.uncheck(); await settled();
  assert.ok(await rings() > 0, 'sin la regla la SA58 usa unas anillas');
  await page.reload(); await settled();
  assert.ok(!await box.isChecked(), 'se recuerda');
  await need('#mountsNeedScope');
  assert.ok(!await page.locator('#opticOnTop').isChecked(), 'se recuerda');
  await box.check(); await settled();
  assert.equal(await rings(), 0);
  await page.locator('#opticOnTop').check(); await settled();
  // En la PKM la mira sólo entra adelante: la pone ahí y lo dice.
  await pickWeapon('PKM');
  assert.match(await page.locator('#notes').textContent(), /la mira sólo entra sobre el cañón o el guardamanos/);
  await pickWeapon('AK-74N');
});

it('el mercado pide tu nivel de personaje, y cada modo de juego tiene el suyo', async () => {
  await access('market');
  const note = () => page.locator('#levelNote').textContent(), market = async () => (await page.locator('#parts').textContent()).match(/Mercado/g)?.length ?? 0;
  assert.match(await note(), /Cuenta todo lo que se vende/);
  await type('#level', '12');
  assert.match(await note(), /se abre al nivel 15/);
  assert.equal(await market(), 0);
  await type('#level', '20');
  assert.doesNotMatch(await page.locator('#parts').textContent(), /nivel (2[1-9]|[34]\d)/);
  await press('[data-game=pve]');
  assert.equal(await page.locator('#level').inputValue(), '');
  await press('[data-game=regular]');
  assert.equal(await page.locator('#level').inputValue(), '20');
  await page.locator('#wholeMarket').click(); await settled();
  assert.equal(await page.locator('#level').inputValue(), '');
  await access('any');
});

it('búsqueda sin resultados y recarga con el estado guardado', async () => {
  await page.locator('#change').click();
  assert.equal(await page.locator('#weapons [role=option]').count(), 12);
  await page.locator('#allWeapons').click();
  assert.ok(await page.locator('#weapons [role=option]').count() > 100, 'se pueden ver todas');
  await page.locator('#search').fill('zzzz');
  assert.match(await page.locator('#weapons').textContent(), /Ningún arma/);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#finder').isHidden());
  await page.reload();
  await settled();
  assert.match(await page.locator('#weaponName').textContent(), /AK-74N/);
});

const OPTIONS = ['shop', 'money', 'sight', 'tactical', 'suppressor', 'magazine', 'limits', 'more'];
it('la rueda mueve siempre la página: ninguna parte tiene scroll propio', async () => {
  const inner = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1 && !e.closest('dialog, textarea')).map((e) => e.id || e.className));
  await access('market');
  for (const view of ['list', 'bench', 'curve', 'stats']) { await tab(view); assert.deepEqual(await inner(), [], view); }
  await tab('list');
  for (const o of OPTIONS) {
    if (await page.locator(`#o-${o}`).getAttribute('aria-expanded') !== 'true') await page.locator(`#o-${o}`).click();
    assert.deepEqual(await inner(), [], o);
    assert.equal(await page.locator('.panel:visible').count(), 1, 'un panel por vez');
  }
  // Con el mouse sobre el panel abierto, la rueda baja la página.
  await page.locator('#panel-more').hover();
  const from = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 400); await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => scrollY) > from);
  await page.locator('#panel-more').getByRole('button', { name: 'Listo' }).click();
  assert.equal(await page.locator('.panel:visible').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'o-more', 'el foco vuelve al botón');
  await access('any');
  await press('#panel-shop .main');
});

it('al bajar, una barra fija muestra el resultado y vuelve a las opciones', async () => {
  const shown = () => page.locator('#mini').evaluate((m) => m.classList.contains('on'));
  await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(250);
  assert.ok(!await shown());
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(400);
  assert.ok(await shown());
  assert.match(await page.locator('#miniStats').textContent(), /ergo.*recoil.*MOA.*₽/);
  await page.locator('#toOptions').click(); await page.waitForTimeout(900);
  assert.ok(!await shown() && await page.locator('#o-shop').evaluate((b) => b.getBoundingClientRect().top >= 0));
});

it('no se desborda en celular', async () => {
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await access('market');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(150);
  for (const view of ['bench', 'curve', 'stats', 'list']) { await tab(view); assert.ok(await wide() <= 0, view); }
  for (const o of OPTIONS) { if (await page.locator(`#o-${o}`).getAttribute('aria-expanded') !== 'true') await page.locator(`#o-${o}`).click(); assert.ok(await wide() <= 0, o); }
  for (const k of ['pinned', 'here', 'always']) {
    await page.locator(`#parts [data-do=${k}]`).first().hover(); await page.waitForTimeout(150);
    const b = await page.locator('#parts li').first().locator(`[data-do=${k}] + .actionTip`).boundingBox();
    assert.ok(b.x >= 0 && b.x + b.width <= 375, `el cartel de ${k} entra`);
  }
  await page.setViewportSize({ width: 1360, height: 900 });
});

it('sin errores de JavaScript en toda la sesión', async () => assert.deepEqual(errors, []));
