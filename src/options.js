// Valida lo que llega por HTTP antes de pasárselo al optimizador.
import { FLEA_PRICES } from './core/prices.js';
import { GAME_MODES } from './core/load.js';
const ID = /^[0-9a-f]{24}$/;
const OPTIC = /^(none|any|magnified|zoom:\d+(\.\d+)?(-\d+(\.\d+)?){0,5}|[0-9a-f]{24})$/;
const TACTICAL = /^(none|any|has:|(with|has):(light|laser|irLight|irLaser)(-(laser|irLight|irLaser)){0,3}|[0-9a-f]{24})$/;
export class InputError extends Error {}

const oneOf = (v, list, name) => { if (!list.includes(v)) throw new InputError(`Valor inválido para ${name}.`); return v; };
const matching = (v, pattern, name) => { if (typeof v !== 'string' || !pattern.test(v)) throw new InputError(`Valor inválido para ${name}.`); return v; };
const number = (v, min, max, name) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new InputError(`Valor inválido para ${name}.`); return v; };
const flag = (v, name) => { if (typeof v !== 'boolean') throw new InputError(`Valor inválido para ${name}.`); return v; };
const ids = (v, max, name) => { if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && ID.test(x))) throw new InputError(`Valor inválido para ${name}.`); return [...new Set(v)].sort(); };

/** Las piezas de un arma ya armada y dónde va cada una. */
const places = (v) => {
  if (!Array.isArray(v) || v.length > 80 || !v.every((p) => p && ID.test(p.id) && ID.test(p.parent) && typeof p.slot === 'string' && /^mod_\w{1,40}$/.test(p.slot))) throw new InputError('Valor inválido para la build que ya tenés.');
  return v.map(({ id, parent, slot }) => ({ id, parent, slot }));
};

export function parseRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InputError('Pedido inválido.');
  const { weapon, gameMode = 'regular', options: o = {} } = body;
  if (typeof weapon !== 'string' || !ID.test(weapon)) throw new InputError('Falta elegir un arma.');
  if (!o || typeof o !== 'object') throw new InputError('Opciones inválidas.');
  const out = {
    mode: oneOf(o.mode ?? 'balanced', ['ergo', 'recoil', 'balanced'], 'modo'),
    weight: number(o.weight ?? 0.5, 0, 1, 'peso'),
    mountsNeedScope: flag(o.mountsNeedScope ?? true, 'montajes de mira'),
    opticOnTop: flag(o.opticOnTop ?? true, 'lugar de la mira'),
    secondSight: flag(o.secondSight ?? false, 'segunda mira'),
    ergoCap: flag(o.ergoCap ?? true, 'tope de ergo'),
    minErgo: o.minErgo == null ? null : number(o.minErgo, -200, 300, 'ergo mínima'),
    maxRecoil: o.maxRecoil == null ? null : number(o.maxRecoil, 0, 10_000, 'recoil máximo'),
    maxMoa: o.maxMoa == null ? null : number(o.maxMoa, 0, 1000, 'MOA máximo'),
    magazine: flag(o.magazine ?? true, 'cargador'),
    capacity: o.capacity == null ? null : number(o.capacity, 1, 1000, 'capacidad'),
    optic: matching(o.optic ?? 'any', OPTIC, 'mira'),
    sightType: oneOf(o.sightType ?? 'any', ['any', 'normal', 'thermal', 'night'], 'tipo de mira'),
    suppressor: oneOf(o.suppressor ?? 'any', ['any', 'yes', 'no'], 'silenciador'),
    tactical: matching(o.tactical ?? 'none', TACTICAL, 'láser o linterna'),
    budget: o.budget == null ? null : number(o.budget, 0, 1e9, 'presupuesto'),
    hasWeapon: flag(o.hasWeapon ?? false, 'arma propia'),
    barters: flag(o.barters ?? false, 'trueques'),
    banned: ids(o.banned ?? [], 3000, 'piezas vetadas'),
    pinned: ids(o.pinned ?? [], 30, 'piezas fijadas'),
    pricedOnly: flag(o.pricedOnly ?? false, 'piezas con precio'),
    fleaPrice: oneOf(o.fleaPrice ?? '24h', FLEA_PRICES, 'precio del mercado'),
    keep: o.keep == null ? null : places(o.keep),
    availability: null,
  };
  if (o.availability != null) {
    const a = o.availability;
    const traders = {};
    for (const [id, level] of Object.entries(a.traders ?? {})) {
      if (!ID.test(id)) throw new InputError('Comerciante inválido.');
      traders[id] = number(level, 0, 4, 'nivel de comerciante');
    }
    out.availability = { flea: flag(a.flea ?? true, 'mercado'), level: a.level == null ? null : number(a.level, 1, 79, 'nivel de personaje'), quests: flag(a.quests ?? true, 'misiones'), traders };
  }
  return { weapon, gameMode: oneOf(gameMode, GAME_MODES, 'modo de juego'), options: out };
}

/** Vetos para siempre que se suman y se sacan. */
export function parseVetoes(body) {
  const { add = [], remove = [] } = body ?? {};
  return { add: ids(add, 3000, 'vetos'), remove: ids(remove, 3000, 'vetos') };
}

/** Qué piezas de una build no se pueden vetar: el pedido de siempre más las piezas. */
export function parseLocks(body) {
  const request = parseRequest(body);
  return { ...request, pieces: ids(body.pieces, 80, 'piezas') };
}
