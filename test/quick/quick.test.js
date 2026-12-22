// Quick test for everyday use: it detects that something broke, it does not prove the builds are the optimal ones (`npm test` does that).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createApp } from '../../src/server.js';
import { data, enumerate, randomArsenal } from '../helpers.js';
import { optimize } from '../../src/core/optimizer.js';
import { statsOf, violations } from '../../src/core/evaluate.js';

test('engine: 60 small arsenals against brute force', async () => {
  let checked = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const d = randomArsenal(seed), all = enumerate(d, 'w', 5000)?.filter((b) => !violations(d, b).length);
    if (!all?.length) continue;
    const ergo = (b) => Math.max(0, Math.min(100, statsOf(d, b).ergo)), recoil = (b) => statsOf(d, b).recoilMod;
    const free = { magazine: false, optic: 'none' };
    const e = await optimize(d, 'w', { mode: 'ergo', ...free }), r = await optimize(d, 'w', { mode: 'recoil', ...free });
    assert.ok(Math.abs(ergo(e.build) - Math.max(...all.map(ergo))) < 1e-4, `seed ${seed}: ergo`);
    assert.ok(Math.abs(recoil(r.build) - Math.min(...all.map(recoil))) < 1e-4, `seed ${seed}: recoil`);
    checked++;
  }
  assert.ok(checked > 30, `only ${checked} compared`);
});

test('engine: real weapons, legal builds with the stats it reports', async () => {
  for (const [i, w] of data.weapons.filter((_, n) => n % 12 === 0).entries()) {
    const b = await optimize(data, w.id, { mode: ['ergo', 'recoil', 'balanced'][i % 3] }).catch((e) => { if (e.code !== 'infeasible') throw e; });
    if (!b) continue;
    assert.deepEqual(violations(data, b.build), [], w.name);
    assert.ok(Math.abs(statsOf(data, b.build).ergo - b.stats.ergo) < 1e-6, w.name);
  }
});

test('the app: loads, switches weapon and mode, shows both views and bans', async (t) => {
  let browser;
  for (const channel of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel }); break; } catch { /* try the other one */ } }
  if (!browser) return t.skip('neither Edge nor Chrome is installed');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sommelier-quick-')), errors = [];
  const server = await createApp({ settingsFile: path.join(dir, 'settings.json') });
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: 'en-US' });
    page.setDefaultTimeout(8000);
    await page.route('https://assets.tarkov.dev/**', (r) => r.fulfill({ status: 404 }));
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
    const settled = async () => { await page.waitForTimeout(60); await page.waitForFunction(() => document.querySelector('#result').getAttribute('aria-busy') === 'false' && document.querySelector('#parts li')); };
    await page.goto(`http://localhost:${server.address().port}`); await settled();
    await page.locator('#change').click(); await page.locator('#search').fill('ak-74n'); await page.keyboard.press('Enter'); await settled();
    assert.match(await page.locator('#weaponName').textContent(), /AK-74N/);
    await page.locator('[data-mode=recoil]').click(); await settled();
    const total = await page.locator('#parts li').count();
    await page.locator('[data-view=bench]').click();
    assert.equal(await page.locator('#benchSteps button.tile').count(), total);
    await page.locator('[data-view=list]').click();
    const row = page.locator('#parts li:has([data-do=here]:not([aria-disabled=true]))').first(), name = await row.locator('.what a').textContent();
    await row.locator('[data-do=here]').click(); await settled();
    assert.ok(!(await page.locator('#parts .what a').allTextContents()).includes(name), 'the banned one leaves');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    await rm(dir, { recursive: true, force: true });
  }
});
