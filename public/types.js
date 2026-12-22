// What type of part each one is and which types fit in each place of the weapon. The names are in lang/.
import { t } from './i18n.js';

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

/** What a part is, by its category: "handguard", "suppressor"… */
export const typeName = (category) => t.partType[BY_CATEGORY[category]] ?? '';

/** The part types that fit in a place, to read. First the place's own. */
export function fitsIn(kind, categories = []) {
  const own = BY_SLOT[kind], fits = [...new Set(categories.map((c) => BY_CATEGORY[c]))].filter(Boolean);
  return (fits.length ? fits.sort((a, b) => (b === own) - (a === own)) : own ? [own] : []).map((type) => t.partType[type]);
}
