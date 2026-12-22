// Qué tipos de pieza acepta cada lugar del arma, con los iconos originales del juego (public/slots, del manual de
// Tarkov que publica SPT). El juego usa uno solo para todas las miras y otro para todo lo que va en la boca del cañón.
// El de la mira de hierro no se consiguió: va sin icono, no se inventa.
const TYPES = {
  grip: ['empuñadura', 'pistolgrip'], magazine: ['cargador', 'magazine'], receiver: ['receptor', 'reciever'], stock: ['culata', 'stock'], charge: ['palanca de carga', 'charge'],
  barrel: ['cañón', 'barrel'], handguard: ['guardamanos', 'handguard'], mount: ['montura', 'mount'], foregrip: ['agarre', 'tactical'], muzzle: ['bocacha', 'muzzle'], silencer: ['silenciador', 'muzzle'],
  gas: ['bloque de gases', 'gasblock'], scope: ['mira con aumento', 'sight'], reflex: ['punto rojo', 'sight'], ironsight: ['mira de hierro', null], tactical: ['láser o linterna', 'lightlaser'],
  launcher: ['lanzagranadas', 'launcher'], bipod: ['bípode', 'bipod'], aux: ['accesorio', 'accessory'],
};

const BY_CATEGORY = {
  'Pistol grip': 'grip', Magazine: 'magazine', 'Cylinder Magazine': 'magazine', 'Spring Driven Cylinder': 'magazine', Receiver: 'receiver', Stock: 'stock', 'Charging handle': 'charge',
  Barrel: 'barrel', Handguard: 'handguard', Mount: 'mount', Foregrip: 'foregrip', Flashhider: 'muzzle', 'Comb. muzzle device': 'muzzle', Silencer: 'silencer', 'Gas block': 'gas',
  Scope: 'scope', 'Assault scope': 'scope', 'Special scope': 'scope', 'Reflex sight': 'reflex', 'Compact reflex sight': 'reflex', Ironsight: 'ironsight',
  'Comb. tact. device': 'tactical', Flashlight: 'tactical', UBGL: 'launcher', Bipod: 'bipod', 'Auxiliary Mod': 'aux',
};
const BY_SLOT = {
  pistol_grip: 'grip', pistolgrip: 'grip', magazine: 'magazine', reciever: 'receiver', stock: 'stock', charge: 'charge', barrel: 'barrel', handguard: 'handguard', mount: 'mount', foregrip: 'foregrip',
  muzzle: 'muzzle', gas_block: 'gas', scope: 'scope', sight_rear: 'ironsight', sight_front: 'ironsight', tactical: 'tactical', flashlight: 'tactical', launcher: 'launcher', bipod: 'bipod',
};

/** Qué es una pieza, por su categoría: "guardamanos", "silenciador"… */
export const typeName = (category) => TYPES[BY_CATEGORY[category]]?.[0] ?? '';

/** Lo que entra en un lugar: `names` para leer, `files` son sus iconos. Primero lo propio del lugar. */
export function iconsFor(kind, categories = []) {
  const own = BY_SLOT[kind], fits = [...new Set(categories.map((c) => BY_CATEGORY[c]))].filter(Boolean);
  const types = fits.length ? fits.sort((a, b) => (b === own) - (a === own)) : own ? [own] : [];
  return { names: types.map((t) => TYPES[t][0]), files: [...new Set(types.map((t) => TYPES[t][1]).filter(Boolean))] };
}
