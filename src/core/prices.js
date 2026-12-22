// Qué precio del mercado se usa. tarkov.dev publica dos por pieza, y la hora del último chequeo:
//   '24h'  -> `flea`: promedio de las últimas 24 h (si no hubo ofertas, el del último chequeo)
//   'last' -> `fleaLast`: la oferta más baja que vio en el último chequeo; no es un promedio
export const FLEA_PRICES = ['24h', 'last'];

const views = new WeakMap();
/** Los mismos datos, con el precio elegido en `flea`. */
export function withPrices(data, kind = '24h') {
  if (kind !== 'last') return data;
  if (!views.has(data)) {
    const last = (x) => ({ ...x, flea: x.fleaLast, ...(x.barters ? { barters: x.barters.map((b) => ({ ...b, price: b.priceLast })) } : {}) });
    views.set(data, { ...data, weapons: data.weapons.map(last), presets: data.presets.map(last), mods: Object.fromEntries(Object.entries(data.mods).map(([id, m]) => [id, last(m)])) });
  }
  return views.get(data);
}
