// Validates what the page asks for before handing it to the optimizer.
import { FLEA_PRICES } from './core/prices.js';
import { GAME_MODES } from './core/modes.js';
import { say, words } from './core/messages.js';
const ID = /^[0-9a-f]{24}$/;
const OPTIC = /^(none|any|magnified|zoom:\d+(\.\d+)?(-\d+(\.\d+)?){0,5}|[0-9a-f]{24})$/;
const TACTICAL = /^(none|any|has:|(with|has):(light|laser|irLight|irLaser)(-(laser|irLight|irLaser)){0,3}|[0-9a-f]{24})$/;
export class InputError extends Error { constructor(said) { super(words(said)); this.code = 'input'; this.said = said; } }

const oneOf = (v, list, name) => { if (!list.includes(v)) throw new InputError(say('badValue', name)); return v; };
const matching = (v, pattern, name) => { if (typeof v !== 'string' || !pattern.test(v)) throw new InputError(say('badValue', name)); return v; };
const number = (v, min, max, name) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new InputError(say('badValue', name)); return v; };
const flag = (v, name) => { if (typeof v !== 'boolean') throw new InputError(say('badValue', name)); return v; };
const ids = (v, max, name) => { if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && ID.test(x))) throw new InputError(say('badValue', name)); return [...new Set(v)].sort(); };

/** The parts of an already assembled weapon and where each one goes. */
const places = (v) => {
  if (!Array.isArray(v) || v.length > 80 || !v.every((p) => p && ID.test(p.id) && ID.test(p.parent) && typeof p.slot === 'string' && /^mod_\w{1,40}$/.test(p.slot))) throw new InputError(say('badValue', 'keep'));
  return v.map(({ id, parent, slot }) => ({ id, parent, slot }));
};

export function parseRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InputError(say('badRequest'));
  const { weapon, gameMode = 'regular', options: o = {} } = body;
  if (typeof weapon !== 'string' || !ID.test(weapon)) throw new InputError(say('pickWeapon'));
  if (!o || typeof o !== 'object') throw new InputError(say('badValue', 'options'));
  const out = {
    mode: oneOf(o.mode ?? 'balanced', ['ergo', 'recoil', 'balanced'], 'mode'),
    weight: number(o.weight ?? 0.5, 0, 1, 'weight'),
    mountsNeedScope: flag(o.mountsNeedScope ?? true, 'mountsNeedScope'),
    opticOnTop: flag(o.opticOnTop ?? true, 'opticOnTop'),
    secondSight: flag(o.secondSight ?? false, 'secondSight'),
    ergoCap: flag(o.ergoCap ?? true, 'ergoCap'),
    minErgo: o.minErgo == null ? null : number(o.minErgo, -200, 300, 'minErgo'),
    maxRecoil: o.maxRecoil == null ? null : number(o.maxRecoil, 0, 10_000, 'maxRecoil'),
    maxMoa: o.maxMoa == null ? null : number(o.maxMoa, 0, 1000, 'maxMoa'),
    magazine: flag(o.magazine ?? true, 'magazine'),
    capacity: o.capacity == null ? null : number(o.capacity, 1, 1000, 'capacity'),
    optic: matching(o.optic ?? 'any', OPTIC, 'optic'),
    sightType: oneOf(o.sightType ?? 'any', ['any', 'normal', 'thermal', 'night'], 'sightType'),
    suppressor: oneOf(o.suppressor ?? 'any', ['any', 'yes', 'no'], 'suppressor'),
    tactical: matching(o.tactical ?? 'none', TACTICAL, 'tactical'),
    budget: o.budget == null ? null : number(o.budget, 0, 1e9, 'budget'),
    hasWeapon: flag(o.hasWeapon ?? false, 'hasWeapon'),
    barters: flag(o.barters ?? false, 'barters'),
    banned: ids(o.banned ?? [], 3000, 'banned'),
    pinned: ids(o.pinned ?? [], 30, 'pinned'),
    pricedOnly: flag(o.pricedOnly ?? false, 'pricedOnly'),
    fleaPrice: oneOf(o.fleaPrice ?? '24h', FLEA_PRICES, 'fleaPrice'),
    keep: o.keep == null ? null : places(o.keep),
    availability: null,
  };
  if (o.availability != null) {
    const a = o.availability;
    const traders = {};
    for (const [id, level] of Object.entries(a.traders ?? {})) {
      if (!ID.test(id)) throw new InputError(say('badValue', 'traders'));
      traders[id] = number(level, 0, 4, 'traders');
    }
    out.availability = { flea: flag(a.flea ?? true, 'flea'), level: a.level == null ? null : number(a.level, 1, 79, 'level'), quests: flag(a.quests ?? true, 'quests'), traders };
  }
  return { weapon, gameMode: oneOf(gameMode, GAME_MODES, 'gameMode'), options: out };
}

/** A saved build: the usual request plus its parts. */
export const parseSaved = (body) => ({ ...parseRequest(body), pieces: places(body.pieces) });

/** Which parts of a build cannot be banned: the usual request plus the parts. */
export function parseLocks(body) {
  const request = parseRequest(body);
  return { ...request, pieces: ids(body.pieces, 80, 'pieces') };
}
