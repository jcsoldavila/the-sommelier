// A shared link brings back exactly the same build, and a damaged one is told apart instead of failing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { linkTo, readLink } from '../public/link.js';
import { optimize } from '../src/core/optimizer.js';
import { savedResult } from '../src/core/saved.js';
import { data } from './helpers.js';

const gun = (name) => data.weapons.find((w) => w.name.includes(name)).id;

test('the link carries the whole build and stays short', async () => {
  for (const name of ['Colt M4A1', 'AK-74N', 'Glock 17', 'MCX-SPEAR', 'G36']) for (const gameMode of ['regular', 'pve']) {
    const r = await optimize(data, gun(name), { mode: 'recoil' }), link = linkTo({ gameMode, weapon: gun(name), parts: r.parts });
    assert.match(link, /^#b=1[\w.-]+\w$/, 'only characters chats leave alone');
    assert.ok(link.length < 1500, `${name}: ${link.length}`);
    const back = readLink(link);
    assert.deepEqual(back, { gameMode, weapon: gun(name), parts: r.parts.map(({ id, parent, slot }) => ({ id, parent, slot })) });
    assert.deepEqual(savedResult(data, back.weapon, { mode: 'recoil' }, back.parts).build, r.build, name);
  }
});

test('an address without a build is ignored, and a cut or altered one is reported', async () => {
  const r = await optimize(data, gun('Colt M4A1'), { mode: 'recoil' }), link = linkTo({ gameMode: 'regular', weapon: gun('Colt M4A1'), parts: r.parts });
  for (const none of ['', '#', '#other', '#stripTitle']) assert.equal(readLink(none), null);
  for (const bad of ['#b=', '#b=1', '#b=2' + link.slice(4), link.slice(0, 20), link.slice(0, link.lastIndexOf('.') + 9), link.replace('.', '..'), link.replace('#b=1p', '#b=1x'), `${link}<img>`, link + link.slice(link.indexOf('.')).repeat(9)]) assert.deepEqual(readLink(bad), { broken: true }, bad.slice(0, 40));
});
