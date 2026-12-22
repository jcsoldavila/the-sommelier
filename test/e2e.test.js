// Uses the app like a person, in the Edge or Chrome that is already installed.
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
  for (const channel of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel }); break; } catch { /* try the other one */ } }
  if (!browser) { missing = true; return; }
  dir = await mkdtemp(path.join(os.tmpdir(), 'sommelier-e2e-'));
  // No network: the pictures are not part of what is tested.
  server = await createApp({ settingsFile: path.join(dir, 'settings.json') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://localhost:${server.address().port}`;
  page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: 'en-US' });
  await page.context().route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { // 404 = simulated pictures.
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
  await page.waitForFunction(() => document.querySelector('#result').getAttribute('aria-busy') === 'false' && !document.querySelector('#message').textContent.startsWith('Loading'), null, { timeout: 30_000 });
};
/** Opens the options panel where the control is, if needed, and returns the control. */
const need = async (selector) => {
  const id = await page.locator(selector).first().evaluate((e) => { const p = e.closest('[id^=panel-]'); return p?.hidden ? p.id.slice(6) : null; });
  if (id) await page.locator(`#o-${id}`).click();
  return page.locator(selector);
};
const press = async (selector) => { await (await need(selector)).click(); await settled(); };
const tab = async (view) => { await page.locator(`[data-view=${view}]`).click(); if (view === 'curve') await page.locator('#chart svg, #curveBox[hidden]').first().waitFor({ state: 'attached' }); };
const type = async (id, v) => { await (await need(id)).fill(v); await page.waitForTimeout(460); await settled(); }; // the field waits until the typing is over
const stat = async (i) => Number((await page.locator('#stats .big').nth(i).textContent()).replace(/[^\d.−-]/g, '').replace('−', '-'));
const pickMode = async (m) => { await page.locator(`[data-mode=${m}]`).click(); await settled(); };
const pickWeapon = async (text) => { await page.locator('#change').click(); await page.locator('#search').fill(text); await page.keyboard.press('Enter'); await settled(); };
const veto = async (row, how = 'here') => { await row.locator(`[data-do=${how}]`).click(); await settled(); };
const undo = async (which = 'first') => { await (await need('#picks button'))[which]().click(); await settled(); };
const it = (name, fn) => test(name, async (t) => { if (missing) return t.skip('neither Edge nor Chrome is installed'); await fn(); });

it('starts with a calculated build', async () => {
  assert.match(await page.title(), /^The Sommelier/);
  assert.match(await page.locator('#weaponName').textContent(), /Colt M4A1/);
  assert.ok(await page.locator('#parts li').count() > 5);
  assert.match(await page.locator('#parts').textContent(), /[3-9]0 rounds/, 'by default it asks for the factory magazine or a larger one');
});

it('the curve takes the whole width and is calculated when its tab is opened', async () => {
  await tab('curve'); await page.locator('#chart svg').waitFor();
  assert.ok(await page.locator('#chart .dot').count() > 5);
  const [drawn, room] = await page.evaluate(() => [document.querySelector('#chart svg').viewBox.baseVal.width, document.querySelector('#chart').clientWidth]);
  assert.ok(Math.abs(drawn - room) <= 20, `drawn at ${drawn} in ${room}`);
  await tab('list');
});

it('negative ergo is shown as 0, with the actual sum next to it', async () => {
  await pickMode('recoil');
  assert.equal(await stat(0), 0);
  assert.match(await page.locator('#stats').textContent(), /actual sum −\d/);
  await pickMode('balanced');
});

it('choosing PvE recalculates with its prices, and whoever had Season chosen goes to PvP', async () => {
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

it('switching weapon and goal', async () => {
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

it('the balance control moves the result', async () => {
  const slide = async (v) => { await page.locator('#weight').fill(String(v)); await page.waitForTimeout(260); await settled(); return stat(0); };
  assert.ok(await slide(20) < await slide(80));
  await slide(50);
});

it('best recoil with a minimum ergo, and the other way around', async () => {
  await pickMode('recoil');
  const free = [await stat(0), await stat(1)];
  assert.ok(free[0] < 50);
  await type('#minErgo', '50');
  const floor = [await stat(0), await stat(1)];
  assert.ok(floor[0] >= 50 && floor[1] >= free[1], `${free} / ${floor}`);
  // It is in view, below the numbers, and is cleared with the cross.
  const box = async (s) => page.locator(s).boundingBox(), [nums, field] = [await box('#stats'), await box('#minErgo')];
  assert.ok(field.y >= nums.y + nums.height && field.y < 900, 'in view without opening anything');
  await page.locator('[data-clear=minErgo]').click(); await settled();
  assert.equal(await page.locator('#minErgo').inputValue(), '');
  assert.ok(!await page.locator('[data-clear=minErgo]').isVisible());
  await type('#minErgo', '50');
  await tab('curve'); await page.locator('#chart svg').waitFor();
  assert.match(await page.locator('#chart').textContent(), /Minimum 50/);
  await tab('list');
  await type('#minErgo', '190');
  assert.match(await page.locator('#message').textContent(), /closest to the limit.*reaches [\d.]+ ergo at most/);
  await type('#minErgo', '');
  await pickMode('ergo');
  await type('#maxRecoil', String(floor[1]));
  assert.ok(await stat(1) <= floor[1] && await stat(0) >= floor[0]);
  await type('#maxRecoil', '');
  // In balanced mode both apply at once.
  await pickMode('balanced');
  await type('#minErgo', '50');
  assert.ok(await stat(0) >= 50);
  await page.locator('[data-clear=minErgo]').click(); await settled();
  assert.equal(await page.locator('#minErgo').inputValue(), '');
});

const partsText = () => page.locator('#parts').textContent();
it('the magazines are the weapon\'s own, with the exact count', async () => {
  const listed = () => page.locator('#capacity button').allTextContents();
  assert.deepEqual(await listed(), ['Any', '10', '20', '30 (factory)', '45', '60', '95']);
  await (await need('#capacity')).getByRole('button', { name: '45', exact: true }).click(); await settled();
  assert.match(await partsText(), /45 rounds/);
  await pickWeapon('glock 17');
  assert.ok((await listed()).includes('17 (factory)') && !(await listed()).includes('45'));
  assert.match(await page.locator('#notes').textContent(), /doesn't support 45-round magazines/);
  await pickWeapon('ak-74n');
  assert.match(await partsText(), /30 rounds/);
});

it('any sight, no magnification and by zoom', async () => {
  const kind = (k) => page.locator(`[data-sight=${k}]`);
  const pressed = () => page.locator('[data-sight][aria-pressed=true] b').textContent();
  await need('#zooms');
  assert.equal(await pressed(), 'Any');
  await kind('flat').click(); await settled();
  assert.match(await partsText(), /, 1x/);
  assert.ok(await page.locator('#zooms').isHidden());
  await kind('zoom').click(); await settled();
  const zooms = (await page.locator('#zooms button').allTextContents()).slice(1).map((t) => t.split(' / ').map((z) => parseFloat(z)));
  const ones = zooms.filter((z) => z[0] === 1);
  assert.deepEqual(ones.slice(0, 4), [[1, 2], [1, 3], [1, 4], [1, 6]]);
  assert.deepEqual(ones.at(-1), [1, 3, 9], 'the one with three options closes the 1x group');
  assert.deepEqual(zooms.slice(0, ones.length), ones, 'the 1x ones go first');
  assert.ok(zooms.every((z, i) => !i || z[0] > zooms[i - 1][0] || (z[0] === zooms[i - 1][0] && z.length >= zooms[i - 1].length)), 'by first number and, within each one, by number of options');
  await page.locator('#zooms').getByRole('button', { name: '1x / 4x', exact: true }).click(); await settled();
  assert.match(await partsText(), /Sight, 1x \/ 4x/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '1x / 4x', 'the focus is not lost');
  await kind('free').click(); await settled();
  await page.locator('#noSight').check(); await settled();
  await page.locator('#noSight').uncheck(); await settled();
  assert.equal(await pressed(), 'Any');
});

it('sight type in the bar and in the panel', async () => {
  await need('#sightTypes');
  const types = page.locator('#sightTypes'), panel = page.locator('#pickKinds');
  assert.deepEqual(await types.getByRole('button').allTextContents(), ['All', 'Regular', 'Thermal', 'Night vision']);
  await types.getByRole('button', { name: 'Thermal' }).click(); await settled();
  assert.match(await partsText(), /thermal/);
  await page.locator('[data-sight=pick]').click();
  assert.ok((await page.locator('#pickList .facts b').allTextContents()).every((t) => t.endsWith('thermal')));
  await panel.getByRole('button', { name: 'Night vision' }).click();
  assert.equal(await page.locator('#pickList li').count(), 2);
  await page.locator('#pickClose').click();
  // With a zoom that does not exist in that type, any of the type will do.
  await page.locator('[data-sight=zoom]').click(); await settled();
  await page.locator('#zooms').getByRole('button', { name: '2x / 8x', exact: true }).click(); await settled();
  await types.getByRole('button', { name: 'Night vision' }).click(); await settled();
  assert.match(await partsText(), /night vision/);
  assert.deepEqual(await page.locator('#zooms button').allTextContents(), ['Any', '3.5x']);
  await types.getByRole('button', { name: 'All' }).click(); await settled();
  await page.locator('[data-sight=free]').click(); await settled();
});

it('choosing a sight in the panel brings its mount', async () => {
  const cards = page.locator('#pickList li');
  await (await need('[data-sight=pick]')).click();
  const all = await cards.count();
  assert.ok(all > 50);
  await page.locator('#pickGroups').getByRole('button', { name: '4x', exact: true }).click();
  const four = await cards.count();
  assert.ok(four > 3 && four < all);
  assert.ok((await page.locator('#pickList .facts b').allTextContents()).every((t) => t === '4x'));
  const rows = (await page.locator('#pickList .facts').allTextContents()).map((t) => /([−+]?[\d.]+) ergo([\d,]+) g/.exec(t)).map((m) => [Number(m[1].replace('−', '-')), Number(m[2].replaceAll(',', ''))]);
  assert.ok(rows.every(([e, g], i) => !i || e < rows[i - 1][0] || (e === rows[i - 1][0] && g >= rows[i - 1][1])), 'with the same ergo, the lightest one first');
  await page.locator('#pickSort').selectOption('price');
  const prices = (await page.locator('#pickList .facts').allTextContents()).map((t) => /ergo[\d,]+ g([\d,]+) ₽/.exec(t)).filter(Boolean).map((m) => Number(m[1].replaceAll(',', '')));
  assert.ok(prices.length > 1 && prices.every((p, i) => !i || p >= prices[i - 1]), prices.join());
  await page.locator('#pickSearch').fill('zzzz');
  assert.match(await page.locator('#pickCount').textContent(), /No sight matches/);
  await page.keyboard.press('Escape'); // first it clears the search, then it closes
  if (await page.locator('#pickDialog').isVisible()) await page.keyboard.press('Escape');
  assert.ok(await page.locator('#pickDialog').isHidden());
  assert.equal(await page.locator('[data-sight=free]').getAttribute('aria-pressed'), 'true', 'cancelling changes nothing');

  await page.locator('[data-sight=pick]').click();
  await page.locator('#pickSearch').fill('TA02 4x32');
  await cards.first().getByRole('button').click(); await settled();
  assert.match(await partsText(), /TA02 4x32/);
  assert.match(await partsText(), /needed for the sight/);
  assert.match(await page.locator('#chosen').textContent(), /TA02 4x32/);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.locator('#chosen').getByRole('button', { name: 'Change' }).click();
  assert.ok(await page.evaluate(() => { const d = document.querySelector('#pickDialog'), b = d.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && d.scrollWidth <= d.clientWidth; }), 'the panel fits on a phone');
  await page.locator('#pickClose').click();
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.locator('[data-sight=free]').click(); await settled();
});

it('laser and flashlight: by function, a specific model and none', async () => {
  const kind = (k) => page.locator(`[data-tactical=${k}]`);
  await need('[data-tactical=none]');
  assert.equal(await kind('none').getAttribute('aria-pressed'), 'true');
  await kind('with').click(); await settled();
  const box = (f) => page.locator(`[data-function=${f}]`), only = page.locator('#onlyThose'), note = () => page.locator('#functionsNote').textContent();
  assert.match(await note(), /With nothing ticked, any will do/);
  await box('laser').check(); await box('irLaser').check(); await settled();
  assert.match(await note(), /It always comes with IR flashlight too/);
  assert.ok(await only.isDisabled(), 'laser + IR laser alone does not exist');
  assert.match(await partsText(), /\w+ laser \+ IR flashlight \+ IR laser/);
  await box('irLaser').uncheck(); await box('light').check(); await settled();
  await only.check(); await settled();
  assert.match(await partsText(), /, flashlight \+ red laser/);
  // A weapon without the DBAL-PL cannot have all four: the missing one gets disabled and says why.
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
    assert.match(await note(), /None has that plus .*IR laser/);
    await pickWeapon(before);
    await only.check(); await settled();
  }
  await kind('pick').click();
  assert.match(await page.locator('#pickTitle').textContent(), /laser or flashlight/);
  assert.ok((await page.locator('#pickList .facts b').allTextContents()).every((t) => t === 'Flashlight + red laser'), 'it starts filtered by the requested function');
  await page.locator('#pickGroups').getByRole('button', { name: 'Any function' }).click();
  await page.locator('#pickSearch').fill('perst');
  await page.locator('#pickList button').first().click(); await settled();
  assert.match(await page.locator('#chosenTactical').textContent(), /Perst-3/);
  assert.match(await partsText(), /Perst-3.*red laser \+ IR flashlight \+ IR laser/);
  await (await need('[data-sight=pick]')).click(); // the sights dialog is still the sights one
  assert.match(await page.locator('#pickTitle').textContent(), /Choose a sight/);
  await page.locator('#pickClose').click();
  await press('[data-tactical=none]');
  assert.ok(await page.locator('#chosenTactical').isHidden());
});

it('flea market price: average or last, with its dates', async () => {
  const flea = (k) => page.locator(`[data-flea="${k}"]`), total = () => stat(3), note = () => page.locator('#priceNote').textContent();
  await need('[data-flea="24h"]');
  assert.equal(await flea('24h').getAttribute('aria-pressed'), 'true');
  assert.match(await note(), /24 hours.*Last check: .*ago.*Prices updated: .*(ago|just now)/);
  assert.match(await partsText(), /Flea market, (\d+ (min|h|days) ago|just now)/);
  await pickWeapon('Colt M4A1'); // the AK-74N can have only parts that cost the same both ways
  const before = await total();
  await flea('last').click(); await settled();
  assert.match(await note(), /lowest offer/);
  assert.notEqual(await total(), before);
  await flea('24h').click(); await settled();
  assert.equal(await total(), before);
  await pickWeapon('AK-74N');
});

it('banning a part removes it, and it can be undone', async () => {
  const name = await page.locator('#parts li .what a').first().textContent();
  await veto(page.locator('#parts li').first());
  await settled();
  assert.ok(!(await page.locator('#parts .what a').allTextContents()).includes(name));
  await undo();
  assert.ok((await page.locator('#parts .what a').allTextContents()).includes(name));
});

it('pinning a part keeps it when the goal changes', async () => {
  const name = await page.locator('#parts li .what a').first().textContent();
  await page.locator('#parts li').first().locator('[data-do=pinned]').click();
  await settled();
  assert.equal(await page.locator('#parts [data-do=pinned][aria-pressed=true]').count(), 1);
  await pickMode('recoil');
  assert.ok((await page.locator('#parts .what a').allTextContents()).includes(name));
  await undo();
});

it('banning a part says what to remove, what to install and what else changes because of it', async () => {
  const names = async () => (await page.locator('#parts li').evaluateAll((l) => l.map((x) => x.querySelector('.what').firstChild.textContent))).sort();
  const box = page.locator('#changes');
  if (await box.isVisible()) await box.getByRole('button', { name: 'Done, I changed it' }).click(); // releasing the part from the previous test counts too
  assert.ok(await box.isHidden());
  const before = await names(), gone = before.find((n) => /barrel/i.test(n));
  await veto(page.locator('#parts li', { hasText: gone }));
  const lines = (await box.locator('li .out, li .in').allTextContents()), text = await box.textContent();
  assert.ok(lines[0].startsWith(`Remove ${gone}`) && lines[0].includes('you banned it'), lines[0]);
  assert.match(text, /Buying the new parts: [\d,]+/);
  // Applying the changes to the old list gives the new one.
  const after = await names(), left = [...before];
  for (const l of lines.filter((x) => x.startsWith('Remove'))) left.splice(left.findIndex((n) => l.startsWith(`Remove ${n} `)), 1);
  const added = after.filter((n) => lines.some((l) => l.startsWith(`Install ${n} `) || l.startsWith(`Add ${n} `)));
  assert.deepEqual([...left, ...added].sort(), after);
  assert.equal(await page.locator('#parts .new').count(), added.length);
  await box.getByRole('button', { name: 'Done, I changed it' }).click();
  assert.ok(await box.isHidden());
  await undo();
});

it('the magazine shows how long it takes and how often it malfunctions', async () => {
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1'); await settled();
  assert.match(await page.locator('#parts li', { hasText: /\d+ rounds/ }).first().textContent(), /30 rounds, load time −5%, check time −10%, malfunctions 8%/);
  await tab('stats');
  assert.match(await page.locator('#allStats').textContent(), /Horizontal recoil.*Load time−5%.*Malfunctions8%/);
  assert.match(await page.locator('#secondary').textContent(), /the magazine \(load, check and malfunctions\)/);
  await tab('list');
  await pickWeapon(before);
});

it('each thumbnail carries the short name of the game', async () => {
  const short = await page.evaluate(async () => (await (await fetch('/meta.json')).json()).names);
  const shown = await page.locator('#parts .thumb').evaluateAll((l) => l.map((t) => [t.querySelector('img')?.getAttribute('src').match(/[0-9a-f]{24}/)?.[0], t.querySelector('b').textContent]));
  assert.ok(shown.length > 3 && shown.every(([id, text]) => text && (!id || short[id] === text)), JSON.stringify(shown));
  assert.ok(await page.locator('#parts .thumb b').evaluateAll((l) => l.every((b) => b.scrollHeight <= b.clientHeight + 1)), 'no name is cut off');
});

it('reporting a problem downloads the message with the filters and the build in view', async () => {
  const status = () => page.locator('#reportStatus').textContent();
  await page.locator('#reportOpen').click();
  await page.locator('#reportSave').click();
  assert.match(await status(), /Tell us what looked wrong/);
  await page.locator('#reportText').fill('This is wrong');
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#reportSave').click()]), r = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.ok((await status()).includes(file.suggestedFilename()));
  assert.equal(r.message, 'This is wrong');
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('armero:v1')));
  assert.equal(r.page.state.weapon, state.weapon);
  assert.equal(r.page.weapon, await page.locator('#weaponName').textContent());
  assert.equal(r.page.build.parts.length, await page.locator('#parts li').count());
  assert.ok(r.page.requests.some((q) => q.kind === 'optimize') && r.page.seen.stats.includes('Ergonomics'));
  await page.locator('#reportClose').click();
});

it('maximum MOA: optional, with the figure of the weapon and the guide by type', async () => {
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1'); await pickMode('recoil');
  const moa = async () => Number((await page.locator('#stats').textContent()).match(/([\d.]+)MOA/)[1]);
  assert.equal(await page.locator('#maxMoa').inputValue(), '', 'no limit by default');
  const free = await moa();
  assert.match(await page.locator('#moaNote').textContent(), /1\.82 from the factory and down to 0\.8 with the best parts/);
  await type('#maxMoa', '0.9');
  assert.ok(free > 0.9 && await moa() <= 0.9);
  await type('#maxMoa', '0.3');
  assert.match(await page.locator('#message').textContent(), /the most accurate this weapon gets is 0\.8 MOA/);
  await (await need('#moaGuide summary')).click();
  assert.equal(await page.locator('#moaTable tbody tr').count(), 8);
  assert.match(await page.locator('#moaTable .mine').textContent(), /Assault rifle/);
  await page.locator('#moaGuide summary').click();
  await type('#maxMoa', '');
  assert.equal(await moa(), free);
  await pickMode('balanced'); await pickWeapon(before);
});

it('on the chart the requested limit does not overlap the other labels', async () => {
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1');
  await pickMode('recoil');
  await tab('curve'); await page.locator('#chart svg').waitFor();
  for (const min of ['50', '55', '60', '70']) {
    await type('#minErgo', min);
    const boxes = await page.locator('#chart text.label, #chart text.limitText').evaluateAll((l) => l.map((t) => { const b = t.getBBox(); return [b.x, b.y, b.width, b.height, t.textContent]; }));
    assert.equal(boxes.length, 3, min);
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a[0] >= b[0] + b[2] || b[0] >= a[0] + a[2] || a[1] >= b[1] + b[3] || b[1] >= a[1] + a[3], `${min}: ${a[4]} overlaps ${b[4]}`);
  }
  await type('#minErgo', '');
  await tab('list');
  await pickMode('balanced');
  await pickWeapon(before);
});

it('the assembly view can be ticked off and remembers it', async () => {
  const before = await page.locator('#weaponName').textContent(), tiles = page.locator('#benchSteps button.tile'), text = () => page.locator('#benchText').textContent();
  await pickWeapon('Colt M4A1'); await settled();
  const total = await page.locator('#parts li').count();
  await page.locator('[data-view=bench]').click();
  assert.ok(await page.locator('#parts').isHidden());
  assert.equal(await tiles.count(), total);
  assert.match(await text(), new RegExp(`^Next: 1\\. .*0 of ${total} installed`));
  await page.locator('.tile.next').click();
  await page.locator('.tile.next').click();
  assert.equal(await page.locator('.tile.done').count(), 2);
  await page.mouse.move(0, 0);
  await page.reload(); await settled();
  assert.equal(await page.locator('.tile.done').count(), 2, 'remembered after reloading');
  assert.match(await text(), new RegExp(`^Next: 3\\. .*2 of ${total} installed`));
  await tiles.last().hover();
  assert.doesNotMatch(await text(), /^Next/);
  await page.locator('#showEmpty').check();
  assert.ok(await page.locator('.tile.none').count() > 0);
  assert.ok(await page.locator('.tile').evaluateAll((l) => l.every((x) => x.title.startsWith('Fits here: ') && x.querySelector('.where').textContent)), 'each place says its name and what fits');
  assert.equal(await page.locator('.tile .thumb').evaluateAll((l) => l.filter((x) => { const i = x.querySelector('img'), a = x.getBoundingClientRect(), b = i?.getBoundingClientRect(); return i && (b.bottom > a.bottom || b.top < a.top || b.right > a.right); }).length), 0, 'pictures cut off');
  assert.match(await page.locator('#benchSteps li').first().textContent(), /Step 1.*straight on the weapon/);
  assert.equal(await page.locator('#benchSteps li').first().locator('.group > p').count(), 0);
  assert.equal(await page.locator('#benchSteps li').nth(1).locator('.group:not(:has(> p))').count(), 0, 'from step 2 on it says which part it goes on');
  assert.deepEqual(await page.locator('.tile .where').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent)), [], 'place names cut off');
  await page.locator('#showEmpty').uncheck();
  await page.locator('#benchReset').click();
  assert.equal(await page.locator('.tile.done').count(), 0);
  // With the build marked as owned everything is already installed; after banning a part only the new one is missing.
  await page.locator('#own').click(); await settled();
  assert.match(await text(), /Everything is installed/);
  await page.locator('[data-view=list]').click();
  await veto(page.locator('#parts li', { hasText: /inch barrel/ }).first());
  await page.locator('[data-view=bench]').click();
  const left = total - await page.locator('.tile.done').count();
  assert.ok(left > 0 && left < total, `${left} of ${total}`);
  await page.locator('#changes').getByRole('button', { name: 'Forget my build' }).click(); await settled();
  await undo();
  await page.locator('[data-view=list]').click();
  await pickWeapon(before);
});

it('with "I own this build" a ban changes as little as possible, and the full rebuild can be seen', async () => {
  const box = page.locator('#changes'), fresh = () => page.locator('#parts .new').count();
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1');
  await pickMode('recoil');
  await page.locator('#own').click(); await settled();
  assert.match(await box.textContent(), /This is the build you already own/);
  await veto(page.locator('#parts li', { hasText: /inch barrel/ }).first());
  assert.match(await box.textContent(), /What to change on your weapon.*If you rebuild it from scratch: /);
  const few = await fresh();
  await box.getByRole('button', { name: 'See the full rebuild' }).click(); await settled();
  const many = await fresh();
  assert.ok(few >= 1 && few < many, `${few} against ${many}`);
  await page.reload(); await settled();
  assert.equal(await fresh(), many, 'remembered after reloading');
  await box.getByRole('button', { name: 'Change as little as possible' }).click(); await settled();
  assert.equal(await fresh(), few);
  await box.getByRole('button', { name: 'Done, I changed it' }).click(); await settled();
  assert.match(await box.textContent(), /This is the build you already own/);
  await pickMode('ergo');
  assert.match(await box.textContent(), /You changed the goal/);
  await box.getByRole('button', { name: 'Forget my build' }).click(); await settled();
  assert.ok(await box.isHidden());
  await undo();
  await pickMode('balanced');
  await pickWeapon(before);
});

it('if you banned without marking your build, you can mark it later', async () => {
  const box = page.locator('#changes'), fresh = () => page.locator('#parts .new').count();
  const before = await page.locator('#weaponName').textContent();
  await pickWeapon('Colt M4A1');
  await pickMode('recoil');
  await veto(page.locator('#parts li', { hasText: /inch barrel/ }).first());
  const many = await fresh();
  await box.getByRole('button', { name: 'I already built the previous one' }).click(); await settled();
  assert.match(await box.textContent(), /What to change on your weapon/);
  assert.ok(await fresh() < many);
  await box.getByRole('button', { name: 'Forget my build' }).click(); await settled();
  await undo();
  await pickMode('balanced');
  await pickWeapon(before);
});

it('an impossible budget shows the factory weapon and the reason, and removing it fixes it', async () => {
  await (await need('#budget')).fill('500');
  await page.waitForTimeout(560);
  await settled();
  assert.match(await page.locator('#message').textContent(), /budget/);
  assert.match(await page.locator('#message').textContent(), /factory/);
  assert.ok(await page.locator('#build').isVisible());
  await tab('curve');
  await page.locator('#curveNote', { hasText: /no builds/ }).waitFor();
  await tab('list');
  assert.match(await partsText(), /comes with the weapon/);
  await page.locator('#budget').fill('');
  await page.waitForTimeout(560);
  await settled();
  assert.ok(await page.locator('#message').isHidden());
});

it('the weapon is on the list and, if you already own it, it is taken off the total', async () => {
  const total = async () => Number((await page.locator('#stats .big').nth(3).textContent()).replace(/\D/g, '')), row = page.locator('#gun li');
  assert.match(await row.textContent(), /AK-74N/);
  const before = await total(), gun = Number((await row.locator('.cost').evaluate((c) => c.firstChild.textContent)).replace(/\D/g, ''));
  assert.ok(gun > 0);
  await row.getByRole('button', { name: 'I own it' }).click(); await settled();
  assert.equal(await total(), before - gun);
  assert.match(await row.textContent(), /You own it/);
  assert.ok(await page.locator('#hasWeapon').isChecked(), 'it is the same option as the one in the budget');
  await (await need('#hasWeapon')).uncheck(); await settled();
  assert.equal(await total(), before);
});

it('barters are included on request and say what to hand over', async () => {
  const text = async () => `${await page.locator('#gun').textContent()} ${await partsText()}`;
  await pickWeapon('Colt M4A1');
  await access('traders');
  assert.doesNotMatch(await text(), /barter/);
  assert.equal(await page.locator('#traders').getByRole('group', { name: 'Ref' }).count(), 0);
  await (await need('#barters')).check(); await settled();
  assert.match(await text(), /≈ [\d,]+ ₽barter with \w+ \d.*?: \d+\s×\s/);
  assert.match(await page.locator('#notes').textContent(), /barter/);
  assert.equal(await page.locator('#traders').getByRole('group', { name: 'Ref' }).count(), 1);
  await page.locator('#barters').uncheck(); await settled();
  await access('any');
  await pickWeapon('AK-74N');
});

const access = (kind) => press(`[data-access=${kind}]`);

it('where you buy limits it to traders and flea market', async () => {
  assert.equal(await page.locator('[data-access=any]').getAttribute('aria-pressed'), 'true', 'it starts without a filter');
  assert.ok(await page.locator('#accessMore').isHidden());
  await access('traders');
  assert.match(await page.locator('#o-shop').textContent(), /Traders only/);
  assert.ok(await page.locator('#levelRow').isHidden());
  await page.getByRole('button', { name: 'All, level 1' }).click(); await settled();
  const sources = async () => page.locator('#parts .cost small').allTextContents();
  assert.ok((await sources()).length && (await sources()).every((s) => / 1(,|$)|comes with the weapon/.test(s)), (await sources()).join('; '));
  await page.getByRole('button', { name: 'Mechanic, level 3' }).click(); await settled();
  assert.ok((await sources()).every((s) => /Mechanic [123]| 1(,|$)|comes with the weapon/.test(s)), (await sources()).join('; '));
  assert.equal(await page.locator('#traders [aria-pressed=true]').count(), 5, 'one per trader; "All" no longer matches');
  await page.reload(); await settled();
  await need('#traders');
  assert.equal(await page.getByRole('button', { name: 'Mechanic, level 3' }).getAttribute('aria-pressed'), 'true');
  await need('#traders');
  await page.getByRole('button', { name: 'All, level 4' }).click(); await settled();
  await access('any');
});

it('the only option cannot be banned, and the button explains which filter leaves it alone', async () => {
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
  assert.match(await tip.textContent(), /the only option.*the flea market is off.*you could use .*if you stopped asking for a 1x \/ 6x sight/);
  const box = await tip.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 1360, 'the tooltip fits on the screen');
  const name = await row.locator('.what a').textContent();
  await button.click({ force: true }); await settled();
  assert.ok((await page.locator('#parts .what a').allTextContents()).includes(name), 'it was not banned');
  assert.equal(await page.locator('#picks li').count(), 0);
  assert.ok(await page.locator('#parts [data-do=here]:not([aria-disabled])').count() > 5, 'the others can be banned');
  // With the flea market on there is another one, and it can be banned.
  await load({ flea: true });
  await veto(row);
  assert.equal(await page.locator('#picks li').count(), 1);
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('a permanent ban holds on every weapon and is stored apart; a ban in the build does not', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1'));
  const kept = () => page.evaluate(async () => { const { fullNames } = await (await fetch('/meta.json')).json(); return JSON.parse(localStorage.getItem('armero:always')).map((id) => fullNames[id]); });
  const names = () => page.locator('#parts .what a').allTextContents(), first = (i) => page.locator('#parts li:not(:has([aria-disabled=true]))').nth(i);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('armero:v1')); Object.assign(s, { gameMode: 'regular', mode: 'ergo', maxRecoil: null, vetoes: {}, pinned: [], owned: {}, optic: 'any', sightType: 'any', limited: false }); localStorage.setItem('armero:v1', JSON.stringify(s)); });
  await page.reload(); await settled();
  await pickWeapon('M4A1');
  // The three buttons are in view and each one says what it does on hover.
  assert.equal(await first(0).locator('.action button').count(), 3);
  await first(0).locator('[data-do=always]').hover();
  await page.waitForTimeout(200);
  assert.deepEqual(await first(0).locator('.actionTip').evaluateAll((l) => l.map((t) => getComputedStyle(t).visibility)), ['hidden', 'hidden', 'visible']);
  assert.match(await first(0).locator('.actionTip').last().textContent(), /Never use it.*On every weapon/);
  const [one, two] = await names();
  await veto(page.locator('#parts li', { hasText: one }).first());
  await veto(page.locator('#parts li', { hasText: two }).first(), 'always');
  await page.waitForFunction(() => document.querySelector('#picks [data-list=always] li'));
  await page.waitForTimeout(200);
  assert.deepEqual(await kept(), [two]);
  assert.ok(!(await names()).some((n) => n === one || n === two));
  // Each banned part can be recognized by its thumbnail and says what type of part it is.
  const rows = await page.locator('#picks li').evaluateAll((l) => l.map((x) => [x.querySelectorAll('.thumb').length, x.querySelector(':scope > span:not(.thumb)').firstChild.textContent, x.querySelector('small').textContent]));
  assert.deepEqual(rows.map((r) => r[1]), [one, two]);
  assert.ok(rows.every(([thumbs, , kind]) => thumbs === 1 && /^[A-Z][a-z ]+/.test(kind)), JSON.stringify(rows));
  // On another weapon only the permanent one stays; on coming back and on reloading both are there.
  await pickWeapon('M16A2');
  assert.deepEqual(await page.locator('#picks h4').allTextContents(), ['Always banned, on every weapon (1)']);
  assert.ok(!(await names()).includes(two));
  await pickWeapon('M4A1');
  await page.reload(); await settled();
  assert.deepEqual(await page.locator('#picks h4').allTextContents(), ['Banned in this build only (1)', 'Always banned, on every weapon (1)']);
  assert.ok(!(await names()).some((n) => n === one || n === two));
  // Removing both brings them back, also from what is stored.
  await undo();
  await undo();
  await page.waitForTimeout(200);
  assert.deepEqual(await kept(), []);
  assert.deepEqual((await names()).slice(0, 2), [one, two]);
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('it brings over the bans of the old file only once, and another tab finds out about the changes', async () => {
  const mods = await page.evaluate(async () => Object.keys((await (await fetch('/meta.json')).json()).names)), [a, b] = [mods[0], mods[40]];
  await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ banned: [{ id: a }, { id: 'f'.repeat(24) }] }));
  const context = await browser.newContext({ locale: 'en-US' }), one = await context.newPage(), kept = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('armero:always')));
  await context.route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
  try {
    const open = async (p) => { await p.goto(url); await p.locator('#parts li').first().waitFor({ state: 'attached', timeout: 20_000 }); };
    await open(one);
    assert.deepEqual(await kept(one), [a], 'only the parts that exist');
    const two = await context.newPage();
    await open(two);
    await one.evaluate((ids) => localStorage.setItem('armero:always', JSON.stringify(ids)), [a, b]);
    await two.waitForFunction(() => document.querySelectorAll('#picks [data-list=always] li').length === 2);
    await one.evaluate(() => localStorage.setItem('armero:always', '[]'));
    await one.reload(); await one.locator('#parts li').first().waitFor({ state: 'attached', timeout: 20_000 });
    assert.deepEqual(await kept(one), [], 'it does not bring them again');
  } finally { await context.close(); }
});

it('saved builds: only with the button, they open exactly as they were and can be deleted', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1')), rows = page.locator('#historyList li'), save = page.locator('#save');
  const count = () => page.evaluate(() => JSON.parse(localStorage.getItem('armero:history') ?? '[]').length), pieces = () => page.locator('#parts .what a').allTextContents();
  await page.evaluate(() => { localStorage.setItem('armero:history', '[]'); const s = JSON.parse(localStorage.getItem('armero:v1')); Object.assign(s, { gameMode: 'regular', mode: 'balanced', weight: 50, minErgo: null, maxRecoil: null, vetoes: {}, pinned: [], owned: {}, optic: 'any' }); localStorage.setItem('armero:v1', JSON.stringify(s)); });
  await page.reload(); await settled();
  await page.locator('#historyOpen').click();
  assert.ok(await page.locator('#historyEmpty').isVisible());
  assert.match(await page.locator('#historyDialog').textContent(), /no expiry date.*clear this browser's data.*another device.*private window.*Safari.*7 days/s);
  await page.locator('#historyClose').click();
  await pickWeapon('M4A1'); await type('#minErgo', '60');
  await page.waitForTimeout(4500);
  assert.equal(await count(), 0, 'looking at it does not save it');
  await save.click();
  assert.equal(await count(), 1);
  assert.equal(await save.textContent(), 'Saved');
  assert.match(await page.locator('#savedNote').textContent(), /Saved in this browser until you delete it/);
  assert.equal(await page.locator('#historyOpen').textContent(), 'Saved (1)');
  const shown = [await stat(0), await stat(1), await stat(3), await pieces()];
  await save.click(); assert.equal(await count(), 0, 'another click removes it');
  await save.click();
  await pickMode('ergo');
  assert.equal(await save.textContent(), 'Save build', 'it is another build');
  await pickWeapon('AK-74N'); await type('#minErgo', ''); await save.click();
  await page.locator('#historyOpen').click();
  assert.match((await rows.allTextContents()).join('|'), /^.*AK-74N.*\|.*M4A1.*\d ergo, \d+ recoil, .* MOA, .*₽.*PvP, \d+ parts, /);
  await rows.nth(1).locator('button', { hasText: 'Open' }).click(); await settled();
  assert.equal(await page.locator('#minErgo').inputValue(), '60');
  assert.deepEqual([await stat(0), await stat(1), await stat(3), await pieces()], shown);
  assert.match(await page.locator('#opened').textContent(), /The build you saved on /);
  // Look for the best one now: with the same data it is the same, and it says so.
  await page.locator('#opened button').click(); await settled();
  assert.ok(await page.locator('#opened').isHidden());
  assert.match(await page.locator('#notes').textContent(), /is still the best one/);
  assert.deepEqual(await pieces(), shown[3]);

  // A saved one that is no longer the best opens just the same, even after reloading; changing an option searches again.
  await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('armero:history')), m4 = l.find((x) => x.asked.minErgo === 60); m4.asked.mode = 'recoil'; localStorage.setItem('armero:history', JSON.stringify(l)); });
  await page.locator('#historyOpen').click(); await rows.nth(1).locator('button', { hasText: 'Open' }).click(); await settled();
  assert.deepEqual(await pieces(), shown[3]);
  await page.reload(); await settled();
  assert.deepEqual(await pieces(), shown[3], 'still there after reloading');
  await page.locator('#opened button').click(); await settled();
  assert.notDeepEqual(await pieces(), shown[3]);
  assert.ok(await page.locator('#changes').isVisible(), 'it says what changes against the saved one');
  await page.locator('#historyOpen').click(); await rows.nth(1).locator('button', { hasText: 'Open' }).click(); await settled();
  await type('#minErgo', '61');
  assert.ok(await page.locator('#opened').isHidden());

  // If the game changed a part it says so and computes another. The ones that used to save themselves have no parts: they are computed again.
  await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('armero:history')); l[1].pieces[0].id = 'f'.repeat(24); delete l[0].pieces; localStorage.setItem('armero:history', JSON.stringify(l)); });
  await page.locator('#historyOpen').click();
  assert.match(await rows.nth(0).textContent(), /saved on its own/);
  await rows.nth(1).locator('button', { hasText: 'Open' }).click(); await settled();
  assert.match(await page.locator('#notes').textContent(), /can no longer be assembled/);
  assert.ok((await pieces()).length > 5 && await page.locator('#opened').isHidden());
  await page.locator('#historyOpen').click(); await rows.nth(0).locator('button', { hasText: 'Open' }).click(); await settled();
  assert.match(await page.locator('#weaponName').textContent(), /AK-74N/);
  await page.locator('#historyOpen').click();
  await rows.nth(0).locator('button', { hasText: 'Remove' }).click();
  assert.equal(await rows.count(), 1);
  await page.locator('#historyClear').click();
  assert.equal(await count(), 1, 'it asks for confirmation');
  assert.match(await page.locator('#historyClear').textContent(), /Click again/);
  await page.locator('#historyClear').click();
  assert.ok(await count() === 0 && await page.locator('#historyEmpty').isVisible());
  await page.locator('#historyClose').click();
  assert.equal(await page.locator('#historyOpen').textContent(), 'Saved');
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('the weapon is on the list as a whole, and if it cannot be bought it says so but makes the build anyway', async () => {
  const saved = await page.evaluate(() => localStorage.getItem('armero:v1')), gun = page.locator('#gun li');
  const load = async (more) => { await page.evaluate((x) => { const s = JSON.parse(localStorage.getItem('armero:v1')); Object.assign(s, { gameMode: 'regular', mode: 'recoil', minErgo: null, maxRecoil: null, maxMoa: null, budget: null, vetoes: {}, pinned: [], owned: {}, hasWeapon: {}, optic: 'none', limited: false }, x); localStorage.setItem('armero:v1', JSON.stringify(s)); }, more); await page.reload(); await settled(); };
  await load({});
  await pickWeapon('NL545 DI');
  assert.match(await gun.textContent(), /The complete factory weapon: it comes with \d+ parts and this build uses (\d+|none)/);
  assert.ok(await page.locator('#message').isHidden());
  const levels = await page.evaluate(async () => Object.fromEntries((await (await fetch('/meta.json')).json()).modes.regular.traders.map((t) => [t.id, 2])));
  await load({ limited: true, flea: false, quests: true, loyalty: { regular: levels, pve: levels } });
  assert.match(await page.locator('#message').textContent(), /you can't get the NL545 DI\. We built it anyway\. (.+ sells it|It's on the flea market.*|It's available as a .+) for [\d,]+/);
  assert.match(await gun.textContent(), /outside your filters/);
  assert.ok(await page.locator('#parts li').count() > 2);
  // If you already own it there is nothing to report.
  await page.locator('#gunMine').click(); await settled();
  assert.ok(await page.locator('#message').isHidden());
  await load({});
  await pickWeapon('RPDN');
  assert.match(await page.locator('#message').textContent(), /isn't sold anywhere.*We built it anyway/);
  await pickWeapon('M4A1');
  assert.match(await gun.textContent(), /sells it without parts for/);
  await page.evaluate((json) => localStorage.setItem('armero:v1', json), saved);
  await page.reload(); await settled();
});

it('banning a color also bans the others, with a single row to undo it', async () => {
  const row = page.locator('#parts li', { hasText: 'PMAG 30 GEN M3' }).first(), mags = async () => (await page.locator('#parts .what a').allTextContents()).filter((n) => /GEN M3 STANAG 30/.test(n));
  await pickWeapon('M4A1'); await pickMode('ergo');
  if (!(await mags()).length) assert.fail('the M4A1 no longer uses this magazine: pick another part with colors');
  const before = await mags();
  assert.match(await row.locator('.actionTip').nth(1).textContent(), /It also removes the same part in its/);
  await veto(row);
  assert.deepEqual(await mags(), []);
  assert.match(await page.locator('#picks [data-list=here]').textContent(), /in all \d colors/);
  await undo();
  assert.deepEqual(await mags(), before);
  await pickWeapon('AK-74N');
});

it('adds a red dot to the magnified sight and remembers it', async () => {
  await pickWeapon('M4A1'); await pickMode('recoil');
  await need('[data-sight=zoom]');
  assert.ok(!await page.locator('#secondSightRow').isVisible(), 'only offered next to a magnified one');
  await page.locator('[data-sight=zoom]').click(); await settled();
  await page.locator('#zooms button', { hasText: /^1x \/ 6x$/ }).click(); await settled();
  const reds = async () => (await page.locator('#parts .what a').allTextContents()).filter((n) => /reflex sight|holographic/i.test(n)).length;
  assert.equal(await reds(), 0);
  await page.locator('#secondSight').check(); await settled();
  assert.equal(await reds(), 1);
  assert.match(await page.locator('#o-sight').textContent(), /\+ red dot/);
  await page.reload(); await settled();
  assert.equal(await reds(), 1);
  await need('[data-sight=free]');
  await page.locator('[data-sight=free]').click(); await settled();
  assert.doesNotMatch(await page.locator('#o-sight').textContent(), /red dot/);
  await page.locator('[data-sight=zoom]').click(); await settled();
  await page.locator('#secondSight').uncheck(); await settled();
  await page.locator('[data-sight=free]').click(); await settled();
  await pickWeapon('AK-74N');
});

it('does not use magnified sight mounts for a red dot, unless it is unticked', async () => {
  await pickWeapon('SA58'); await pickMode('ergo');
  const box = page.locator('#mountsNeedScope'), rings = async () => (await page.locator('#parts .what a').allTextContents()).filter((n) => /ring scope mount/.test(n)).length;
  assert.ok(await box.isChecked(), 'on by default');
  assert.equal(await rings(), 0);
  // The rings fit on the handguard, so the preference for the dust cover is removed too.
  await need('#opticOnTop');
  assert.ok(await page.locator('#opticOnTop').isChecked(), 'the sight on top is on by default');
  await page.locator('#opticOnTop').uncheck(); await settled();
  assert.equal(await rings(), 0);
  await box.uncheck(); await settled();
  assert.ok(await rings() > 0, 'without the rule the SA58 uses rings');
  await page.reload(); await settled();
  assert.ok(!await box.isChecked(), 'remembered');
  await need('#mountsNeedScope');
  assert.ok(!await page.locator('#opticOnTop').isChecked(), 'remembered');
  await box.check(); await settled();
  assert.equal(await rings(), 0);
  await page.locator('#opticOnTop').check(); await settled();
  // On the PKM the sight only fits in front: it puts it there and says so.
  await pickWeapon('PKM');
  assert.match(await page.locator('#notes').textContent(), /the sight only fits on the barrel or handguard/);
  await pickWeapon('AK-74N');
});

it('the flea market asks for your character level, and each game mode has its own', async () => {
  await access('market');
  // The buttons are the levels at which something unlocks, not one more.
  const steps = await page.evaluate(async () => (await (await fetch('/meta.json')).json()).modes.regular.fleaLevels), names = steps.map((n) => `${n}+`);
  assert.deepEqual(await page.locator('#level button').allTextContents(), names);
  assert.ok(steps.length > 2 && steps[0] === 15);
  const chosen = () => page.locator('#level [aria-pressed=true]').allTextContents(), pick = async (n) => { await page.locator('#level button', { hasText: `${n}+` }).click(); await settled(); };
  assert.deepEqual(await chosen(), [names.at(-1)], 'with nothing chosen, the whole flea market');
  assert.match(await page.locator('#levelNote').textContent(), /at level 30, that's 25\+\. Below 15 the flea market is closed/);
  await pick(20);
  assert.doesNotMatch(await page.locator('#parts').textContent(), /level (2[1-9]|[34]\d)/);
  assert.match(await page.locator('#o-shop').textContent(), /Traders and flea market, level 20\+/);
  await press('[data-game=pve]');
  assert.deepEqual(await chosen(), [names.at(-1)]);
  await press('[data-game=regular]');
  assert.deepEqual(await chosen(), ['20+']);
  // What was typed by hand before the buttons existed falls on its step; below 15 there is still no flea market.
  const old = async (n) => { await page.evaluate((x) => { const s = JSON.parse(localStorage.getItem('armero:v1')); s.levels.regular = x; localStorage.setItem('armero:v1', JSON.stringify(s)); }, n); await page.reload(); await settled(); if (await page.locator('#panel-shop').isHidden()) await page.locator('#o-shop').click(); };
  await old(33);
  assert.deepEqual(await chosen(), ['25+']);
  await old(12);
  assert.deepEqual(await chosen(), []);
  assert.doesNotMatch(await page.locator('#parts').textContent(), /Flea market/);
  await pick(steps.at(-1));
  await access('any');
});

it('search without results and reload with the saved state', async () => {
  await page.locator('#change').click();
  assert.equal(await page.locator('#weapons [role=option]').count(), 12);
  await page.locator('#allWeapons').click();
  assert.ok(await page.locator('#weapons [role=option]').count() > 100, 'they can all be seen');
  await page.locator('#search').fill('zzzz');
  assert.match(await page.locator('#weapons').textContent(), /No weapon matches/);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#finder').isHidden());
  await page.reload();
  await settled();
  assert.match(await page.locator('#weaponName').textContent(), /AK-74N/);
});

const OPTIONS = ['shop', 'money', 'sight', 'tactical', 'suppressor', 'magazine', 'limits', 'more'];
it('the wheel always moves the page: no part has its own scroll', async () => {
  const inner = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1 && !e.closest('dialog, textarea')).map((e) => e.id || e.className));
  await access('market');
  for (const view of ['list', 'bench', 'curve', 'stats']) { await tab(view); assert.deepEqual(await inner(), [], view); }
  await tab('list');
  for (const o of OPTIONS) {
    if (await page.locator(`#o-${o}`).getAttribute('aria-expanded') !== 'true') await page.locator(`#o-${o}`).click();
    assert.deepEqual(await inner(), [], o);
    assert.equal(await page.locator('.panel:visible').count(), 1, 'one panel at a time');
  }
  // With the mouse over the open panel, the wheel scrolls the page.
  await page.locator('#panel-more').hover();
  const from = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 400); await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => scrollY) > from);
  await page.locator('#panel-more').getByRole('button', { name: 'Done' }).click();
  assert.equal(await page.locator('.panel:visible').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'o-more', 'the focus goes back to the button');
  await access('any');
  await press('#panel-shop .main');
});

it('on scrolling down, a fixed bar shows the result and goes back to the options', async () => {
  const shown = () => page.locator('#mini').evaluate((m) => m.classList.contains('on'));
  await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(250);
  assert.ok(!await shown());
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(400);
  assert.ok(await shown());
  assert.match(await page.locator('#miniStats').textContent(), /ergo.*recoil.*MOA.*₽/);
  await page.locator('#toOptions').click(); await page.waitForTimeout(900);
  assert.ok(!await shown() && await page.locator('#o-shop').evaluate((b) => b.getBoundingClientRect().top >= 0));
});

it('does not overflow on a phone', async () => {
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await access('market');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(150);
  for (const view of ['bench', 'curve', 'stats', 'list']) { await tab(view); assert.ok(await wide() <= 0, view); }
  for (const o of OPTIONS) { if (await page.locator(`#o-${o}`).getAttribute('aria-expanded') !== 'true') await page.locator(`#o-${o}`).click(); assert.ok(await wide() <= 0, o); }
  for (const k of ['pinned', 'here', 'always']) {
    await page.locator(`#parts [data-do=${k}]`).first().hover(); await page.waitForTimeout(150);
    const b = await page.locator('#parts li').first().locator(`[data-do=${k}] + .actionTip`).boundingBox();
    assert.ok(b.x >= 0 && b.x + b.width <= 375, `the ${k} tooltip fits`);
  }
  await page.setViewportSize({ width: 1360, height: 900 });
});

it('no JavaScript errors in the whole session', async () => assert.deepEqual(errors, []));
