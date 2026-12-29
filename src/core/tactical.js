// What each laser or flashlight does. The API does not publish it: it comes from the "Tactical combo
// devices" table of the official wiki, checked against the in-game descriptions.
// https://escapefromtarkov.fandom.com/wiki/Weapon_mods

/** Possible functions, in the order they are named. IR = infrared, only visible with night vision. */
export const FUNCTIONS = ['light', 'laser', 'irLight', 'irLaser'];

const LIGHT = ['light'], LIGHT_LASER = ['light', 'laser'], IR = ['irLight', 'irLaser'], LASER_IR = ['laser', 'irLight', 'irLaser'];
const DEVICES = {
  '689c887cd18a3665b8045743': [LIGHT], // SureFire M600
  '646f62fee779812413011ab7': [LIGHT], // Zenit 2D
  '5b3a337e5acfc4704b4a19a0': [LIGHT], // Zenit Klesch-2U
  '57d17c5e2459775a5c57d17d': [LIGHT], // Ultrafire WF-501B
  '59d790f486f77403cb06aec6': [LIGHT], // Armytek Predator Pro
  '5a7b483fe899ef0016170d15': [LIGHT], // SureFire XC1
  '5b07dd285acfc4001754240d': [LIGHT], // Steiner TAC 2
  '6b168a635358b04f6e0bd0ee': [LIGHT], // SureFire M570
  '6b168ec12bffe1c4f90ed5a1': [LIGHT], // Insight M3X (Black)
  '6b1754fa829cee5aa8069b86': [LIGHT], // Insight M3X (FDE)
  '626becf9582c3e319310b837': [['light', 'irLight']], // Insight WMX200
  '6272379924e29f06af4d5ecb': [LIGHT_LASER, 'red'], // Olight Baldr Pro (Tan)
  '6272370ee4013c5d7e31f418': [LIGHT_LASER, 'red'], // Olight Baldr Pro
  '560d657b4bdc2da74d8b4572': [LIGHT_LASER, 'red'], // Zenit Klesch-2P
  '56def37dd2720bec348b456a': [LIGHT_LASER, 'red'], // SureFire X400
  '5a800961159bd4315e3a1657': [LIGHT_LASER, 'red'], // Glock GTL 21
  '5cc9c20cd7f00c001336c65d': [['laser'], 'blue'], // NcSTAR
  '5c079ed60db834001a66b372': [['laser'], 'red'], // TT DLP
  '5a5f1ce64f39f90b401987bc': [IR], // Zenit Klesch-2IKS
  '5d10b49bd7ad1a1a560708b0': [IR], // AN/PEQ-2
  '644a3df63b0b6f03e101e065': [LASER_IR, 'green'], // MAWL-C1+
  '57fd23e32459772d0805bcf1': [LASER_IR, 'green'], // Holosun LS321
  '6a186ccfbe0d66d438005e4e': [LASER_IR, 'red'], // NGAL
  '68bedc0365e7dcf94f0cb0fc': [LASER_IR, 'red'], // AN/PEQ-15 (Black)
  '544909bb4bdc2d6f028b4577': [LASER_IR, 'red'], // AN/PEQ-15
  '5c5952732e2216398b5abda2': [LASER_IR, 'red'], // Zenit Perst-3
  '61605d88ffa6e502ac5e7eeb': [LASER_IR, 'red'], // RAPTAR ES
  '5c06595c0db834001a66af6c': [LASER_IR, 'red'], // LA-5B/PEQ
  '5d2369418abbc306c62e0c80': [FUNCTIONS, 'green'], // Steiner DBAL-PL
};

/** Functions and laser color. A new, unclassified device can only be chosen by name. */
export const functionsOf = (id) => ({ functions: DEVICES[id]?.[0] ?? [], laser: DEVICES[id]?.[1] ?? null });
