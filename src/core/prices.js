// Which flea market price is used. tarkov.dev publishes two per part, and the time of the last check:
//   '24h'  -> `flea`: average of the last 24 h (if there were no offers, that of the last check)
//   'last' -> `fleaLast`: the lowest offer seen at the last check; it is not an average
export const FLEA_PRICES = ['24h', 'last'];

const views = new WeakMap();
/** The same data, with the chosen price in `flea`. */
export function withPrices(data, kind = '24h') {
  if (kind !== 'last') return data;
  if (!views.has(data)) {
    const last = (x) => ({ ...x, flea: x.fleaLast, ...(x.barters ? { barters: x.barters.map((b) => ({ ...b, price: b.priceLast })) } : {}) });
    views.set(data, { ...data, weapons: data.weapons.map(last), presets: data.presets.map(last), mods: Object.fromEntries(Object.entries(data.mods).map(([id, m]) => [id, last(m)])) });
  }
  return views.get(data);
}
