// The app in English, in a real browser: no Spanish left on any screen, and switching language computes nothing again.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createApp } from '../src/server.js';

let server, browser, dir, url, missing = false;
const errors = [];
before(async () => {
  for (const channel of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel }); break; } catch { /* try the other one */ } }
  if (!browser) { missing = true; return; }
  dir = await mkdtemp(path.join(os.tmpdir(), 'sommelier-lang-'));
  server = await createApp({ settingsFile: path.join(dir, 'settings.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://localhost:${server.address().port}`;
});
after(async () => { await browser?.close(); if (server) { await new Promise((r) => { server.close(r); server.closeAllConnections(); }); await rm(dir, { recursive: true, force: true }); } });

const settled = async (page) => { await page.waitForTimeout(60); await page.waitForFunction(() => document.querySelector('#result').getAttribute('aria-busy') === 'false' && document.querySelector('#parts li'), null, { timeout: 20_000 }); };
async function open(locale, viewport = { width: 1360, height: 900 }) {
  const context = await browser.newContext({ locale, viewport }), page = await context.newPage();
  await context.route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url); await settled(page);
  return page;
}
/** What looks Spanish on the page, visible or not: texts, tooltips and labels. */
const spanish = (page) => page.evaluate(() => {
  const out = [], looks = (s) => /[áéíóúñ¿¡]|(^|[^\p{L}])(de|del|la|las|los|el|con|sin|para|una|pieza|piezas|arma|más|vetar|hace|nivel|balas|mira|cargador)(?![\p{L}])/iu.test(s.replace(/\p{Lu}{2,}/gu, '')); // LAS/TAC 2 and LA-5B are part names
  const walk = document.createTreeWalker(document.body, 4);
  while (walk.nextNode()) { const n = walk.currentNode; if (!n.parentElement.closest('script, [data-lang]') && looks(n.data)) out.push(n.data.trim()); }
  for (const e of document.querySelectorAll('[aria-label], [title], [placeholder], [aria-valuetext]')) if (!e.closest('[data-lang]')) for (const a of ['aria-label', 'title', 'placeholder', 'aria-valuetext']) if (looks(e.getAttribute(a) ?? '')) out.push(`${a}: ${e.getAttribute(a)}`);
  return [...new Set(out)];
});
const it = (name, fn) => test(name, async (t) => { if (missing) return t.skip('neither Edge nor Chrome is installed'); await fn(); });

it('with nothing chosen it follows the browser: Spanish if it asks for it, English for everyone else', async () => {
  for (const [locale, lang, title] of [['es-MX', 'es', '¿Qué te importa más?'], ['en-GB', 'en', 'What matters most to you?'], ['de-DE', 'en', 'What matters most to you?']]) {
    const page = await open(locale);
    assert.equal(await page.locator('html').getAttribute('lang'), lang, locale);
    assert.equal(await page.locator('#goalTitle').textContent(), title);
    assert.equal(await page.locator(`[data-lang=${lang}]`).getAttribute('aria-pressed'), 'true');
    await page.context().close();
  }
});

it('in English no Spanish is left on any screen', async () => {
  const page = await open('en-US'), check = async (where) => { await settled(page); assert.deepEqual(await spanish(page), [], where); };
  const press = async (s) => { await page.locator(s).first().click(); await settled(page); };
  const panel = async (id, ...steps) => { await press(`#o-${id}`); for (const s of steps) { await press(s); await check(`${id}: ${s}`); } await press(`#panel-${id} .foot .main`); };
  await check('on opening');
  assert.match(await page.locator('#stats').textContent(), /Ergonomics.*factory \d.*Vertical recoil.*Accuracy.*MOA with .*Price.*(weapon and parts|without a price)/);
  assert.match(await page.locator('#stats').textContent(), /\d,\d{3} ₽/, 'numbers in the English format');
  for (const v of ['bench', 'curve', 'stats']) { await press(`[data-view=${v}]`); if (v === 'bench') await page.locator('#showEmpty').check(); if (v === 'curve') await page.locator('#chart svg').waitFor(); await check(v); }
  await press('[data-view=list]');
  await panel('money', '[data-flea=last]');
  await panel('shop', '[data-access=traders]', '#barters', '[data-access=market]', '[data-access=any]');
  await panel('sight', '[data-sight=zoom]', '#secondSight', '[data-sight=flat]');
  await panel('tactical', '[data-tactical=with]', '[data-function=light]', '[data-tactical=any]');
  await panel('suppressor', '[data-suppressor=yes]');
  await panel('magazine', '#capacity button');
  // The part pickers.
  for (const [id, kind] of [['sight', 'sight'], ['tactical', 'tactical']]) {
    await press(`#o-${id}`); await page.locator(`[data-${kind}=pick]`).click();
    await check(`${id} picker`);
    await page.locator('#pickSearch').fill('zzzz'); await check('empty picker');
    await page.locator('#pickClose').click(); await press(`#panel-${id} .foot .main`);
  }
  // Banning, pinning and marking the build as owned.
  await press('#parts [data-do=here]:not([aria-disabled])'); await check('with a ban');
  assert.match(await page.locator('#changes').textContent(), /What to change on the previous build.*you banned it.*Install/);
  await press('#parts [data-do=pinned]'); await check('with a pinned part');
  await press('#own'); await check('owned build');
  await press('[data-mode=recoil]'); await check('another goal');
  // Asking for the impossible: the engine writes the reason.
  await page.locator('#minErgo').fill('250'); await page.waitForTimeout(460); await check('impossible minimum');
  assert.match(await page.locator('#message').textContent(), /closest to the limit you set\. With these filters, this weapon reaches .* ergo at most/);
  await page.locator('#minErgo').fill(''); await page.waitForTimeout(460); await settled(page);
  // Other weapons: not sold, without a sight, grenade launchers; and the search understands both languages.
  for (const w of ['RPDN', 'shotgun', 'escopeta', 'MP-18', 'M32A1', 'SV-98']) {
    await page.locator('#change').click(); await page.locator('#search').fill(w); await check(`search ${w}`);
    assert.ok(await page.locator('#weapons [role=option]').count(), w);
    await page.keyboard.press('Enter'); await settled(page); await page.waitForTimeout(300); await check(w);
  }
  await page.locator('#change').click(); await page.locator('#search').fill('zzzz'); await check('no such weapon');
  await page.locator('#finderClose').click();
  await press('#save'); await check('just saved'); await page.locator('#historyOpen').click(); await page.locator('#historyClear').click(); await check('saved builds');
  await page.locator('#historyList .main').first().click(); await check('a saved one, open'); await press('#opened button'); await check('the best one now'); await page.locator('#historyOpen').click(); await page.locator('#historyClose').click();
  await page.locator('#reportOpen').click(); await page.locator('#reportSave').click(); await check('report'); await page.locator('#reportClose').click();
  await page.context().close();
});

it('limits and only options are explained in English', async () => {
  const page = await open('en-US');
  await page.evaluate(async () => {
    const m = (await (await fetch('/meta.json')).json()).modes.regular, s = JSON.parse(localStorage.getItem('armero:v1'));
    Object.assign(s, { weapon: m.weapons.find((w) => w.name.startsWith('Colt M4A1')).id, mode: 'recoil', optic: 'zoom:1-6', limited: true, flea: false, loyalty: {} });
    localStorage.setItem('armero:v1', JSON.stringify(s));
  });
  await page.reload(); await settled(page);
  const tip = page.locator('#parts li .actionTip', { hasText: "the only option" }).first();
  await tip.waitFor({ state: 'attached', timeout: 20_000 });
  assert.deepEqual(await spanish(page), []);
  await page.context().close();
});

it('switching language is instant, recalculates nothing, and is remembered', async () => {
  const page = await open('en-US');
  await page.locator('[data-view=bench]').click();
  await page.locator('#o-sight').click();
  const parts = () => page.locator('#parts .what a').allTextContents(), before = await parts();
  // If it requested another build, the page would be marked busy.
  await page.evaluate(() => { window.busy = 0; new MutationObserver(() => { window.busy++; }).observe(document.querySelector('#result'), { attributes: true, attributeFilter: ['aria-busy'] }); });
  await page.locator('[data-lang=es]').click();
  assert.equal(await page.title(), 'The Sommelier · Builds óptimas de Tarkov');
  assert.match(await page.locator('#stats').textContent(), /Ergonomía.*de fábrica.*\d\.\d{3} ₽/);
  assert.match(await page.locator('#panel-sight').textContent(), /¿Qué mira querés\?.*Volver a como venía.*Listo/s);
  assert.match(await page.locator('#benchSteps').textContent(), /Paso 1.*Empuñadura/);
  assert.match(await page.locator('#footer').textContent(), /Datos de tarkov\.dev, del .*proyecto de fans/);
  assert.equal(await page.evaluate(() => window.busy), 0);
  assert.deepEqual(await parts(), before);
  await page.reload(); await settled(page);
  assert.equal(await page.locator('html').getAttribute('lang'), 'es', 'remembered');
  await page.locator('[data-lang=en]').click();
  assert.deepEqual(await spanish(page), [], 'back in English nothing is left');
  await page.context().close();
});

it('"only parts with a price" is shown only where it changes something', async () => {
  const page = await open('en-US'), row = page.locator('#pricedRow'), box = page.locator('#pricedOnly'), price = () => page.locator('#stats').textContent(), value = (id) => page.locator(`#o-${id}`).textContent();
  await page.locator('#o-shop').click();
  assert.match(await price(), /without a price/);
  await box.check(); await settled(page);
  assert.doesNotMatch(await price(), /without a price/);
  assert.match(await value('shop'), /Anywhere, priced parts only/);
  // With traders or flea market it is superfluous, and on coming back it is as it was.
  for (const a of ['traders', 'market']) { await page.locator(`[data-access=${a}]`).click(); await settled(page); assert.ok(await row.isHidden(), a); assert.doesNotMatch(await price() + await value('shop'), /without a price|priced parts/); }
  await page.locator('[data-access=any]').click(); await settled(page);
  assert.ok(await row.isVisible() && await box.isChecked());
  await box.uncheck(); await settled(page);
  // With a budget it is already included: ticked, fixed and explained.
  await page.locator('#o-money').click(); await page.locator('#budgets button').last().click(); await settled(page);
  assert.doesNotMatch(await price(), /without a price/);
  await page.locator('#o-shop').click();
  assert.ok(await box.isChecked() && await box.isDisabled() && await page.locator('#pricedByBudget').isVisible() && await page.locator('#pricedNote').isHidden());
  await page.locator('#o-money').click(); await page.locator('#budgets button').first().click(); await settled(page);
  assert.ok(!await box.isChecked() && !await box.isDisabled(), 'without a budget it goes back to what was chosen');
  await page.context().close();
});

it('a shared link opens the same build with the visitor\'s own filters', async () => {
  const page = await open('en-US'), parts = (p) => p.locator('#parts .what a').allTextContents(), settings = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('armero:v1')));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('[data-mode=recoil]').click(); await page.locator('#parts [data-do=here]:not([aria-disabled])').first().click(); await settled(page);
  await page.locator('#share').click();
  await page.locator('#share', { hasText: 'Link copied' }).waitFor({ timeout: 1500 });
  const link = await page.evaluate(() => navigator.clipboard.readText()), sent = await parts(page);
  assert.ok(link.startsWith(`${url}/#b=1p`) && link.length < 1500, link);

  // Someone else, in Spanish, on PvE and with their own limits.
  const other = await open('es-AR');
  await other.locator('[data-game=pve]').click(); await other.locator('#minErgo').fill('20'); await other.waitForTimeout(460); await settled(other);
  const mine = await settings(other);
  await other.goto(link); await settled(other); // same page, new #: no reload
  assert.deepEqual(await parts(other), sent);
  assert.match(await other.locator('#opened').textContent(), /Una build que te compartieron.*Buscar la mejor con mis filtros/);
  const now = await settings(other);
  assert.deepEqual({ ...now, opened: 0, gameMode: 0, weapon: 0 }, { ...mine, opened: 0, gameMode: 0, weapon: 0 }, 'their filters do not change');
  assert.equal(now.gameMode, 'regular');
  assert.equal(await other.evaluate(() => location.hash), '', 'the address is clean again');
  await other.reload(); await settled(other);
  assert.deepEqual(await parts(other), sent, 'still there after a reload');
  await other.locator('#opened button').click(); await settled(other);
  assert.ok(await other.locator('#opened').isHidden());
  assert.notDeepEqual(await parts(other), sent);
  await other.context().close();

  // First visit through a link, and a link that was cut.
  const context = await browser.newContext({ locale: 'en-US' }), fresh = await context.newPage();
  await context.route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
  fresh.on('pageerror', (e) => errors.push(e.message));
  await fresh.goto(link); await settled(fresh);
  assert.deepEqual(await parts(fresh), sent);
  assert.match(await fresh.locator('#opened').textContent(), /A build someone shared/);
  assert.deepEqual(await spanish(fresh), []);
  await fresh.goto(link.slice(0, -30)); await settled(fresh);
  assert.match(await fresh.locator('#notes').textContent(), /incomplete or damaged/);
  assert.deepEqual(await parts(fresh), sent, 'keeps what was there');
  await context.close(); await page.context().close();
});

it('the selector fits on a phone, in both languages', async () => {
  const page = await open('en-US', { width: 375, height: 812 });
  for (const l of ['en', 'es']) {
    await page.locator(`[data-lang=${l}]`).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${l}: no overflow`);
    const box = await page.locator('#lang').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 375, l);
    // On the same row as the menu, even with many saved builds.
    await page.evaluate(() => { document.querySelector('#savedCount').textContent = ' (88)'; });
    const [menu, sel] = [await page.locator('.menu').boundingBox(), await page.locator('#lang').boundingBox()];
    assert.ok(sel.y < menu.y + menu.height && menu.y < sel.y + sel.height && menu.x >= 0, `${l}: the selector does not wrap`);
  }
  await page.context().close();
  assert.deepEqual(errors, []);
});
