// What the engine has to say. It travels as data, { id, args }, and the page writes it in the chosen language.
// An argument can itself be another message, or a list of them.
export const say = (id, ...args) => ({ id, args });

const number = (locale) => (n, digits = 1) => n.toLocaleString(locale, { maximumFractionDigits: digits });
const en = number('en-US'), es = number('es-AR');
const zoomIn = (format) => (key) => key.split('-').map((z) => `${format(Number(z), 2)}x`).join(' / ');
const zoomEn = zoomIn(en), zoomEs = zoomIn(es);
const TYPE = { en: { normal: 'normal ', thermal: 'thermal ', night: 'night vision ' }, es: { normal: ' normal', thermal: ' térmica', night: ' de visión nocturna' } };
const FUNCTION = { en: { light: 'flashlight', laser: 'laser', irLight: 'IR flashlight', irLaser: 'IR laser' }, es: { light: 'linterna', laser: 'láser', irLight: 'linterna infrarroja', irLaser: 'láser infrarrojo' } };

export const MESSAGES = {
  en: {
    noWeapon: () => 'That weapon does not exist.',
    noPart: () => 'That part does not exist.',
    pickWeapon: () => 'No weapon was selected.',
    badRequest: () => 'Invalid request.',
    badValue: (name) => `Invalid value for ${name}.`,
    internal: () => 'Internal optimizer error.',
    load: () => 'Could not download the game data. Check your connection and try again.',
    engine: () => 'Could not start the optimizer. Check your connection and reload the page.',
    unproven: (status) => `The solver finished without proving the optimum (status ${status}).`,
    tieBreak: () => 'Could not rebuild the optimal build while breaking a tie.',
    nodes: () => 'The search hit its size limit without proving the optimum.',

    slotStuck: (slot, unlock, tips) => `The weapon must have a part in "${slot}" and none is available with your filters.${unlock ?? ''}${tips.length ? ` Try this: ${tips.join('; ')}.` : ''}`,
    savedGone: () => 'This build can no longer be assembled: the game changed one of its parts.',
    unlock: (from, level) => ` It unlocks on the flea market at level ${from}, and you picked ${level}.`,
    tipTraders: () => 'raise your trader levels or allow the flea market',
    tipLevel: () => 'check your character level',
    tipPriced: () => 'untick "Only parts with a price"',
    tipBudget: () => 'remove the budget',
    tipVetoes: () => 'unban a part',
    noneFor: (what, unlock) => `No part is available with these filters for: ${what}.${unlock ?? ''}`,
    noRoom: (what) => `With this weapon and these filters there is no room for: ${what}.`,
    unsupported: (what) => `This weapon does not support this, so it was ignored: ${what}.`,
    cannotUse: (what) => `This can't be used with this weapon and these filters: ${what}.`,
    pinnedBlocked: (name) => `The pinned part "${name}" can't be used with these filters.`,
    overBudget: () => 'No build meets all of that within that budget.',
    together: (asked) => `These don't all fit on the weapon together: ${asked.join('; ')}. Try removing one of them.`,
    noBuild: () => 'No build meets all those requirements at once.',
    moaLimit: (moa) => `With these filters, the most accurate this weapon gets is ${en(moa, 2)} MOA. Raise the limit or loosen a filter.`,
    ergoLimit: (ergo) => `With these filters, this weapon reaches ${en(ergo)} ergo at most. Lower the minimum or loosen a filter.`,
    recoilLimit: (recoil) => `With these filters, the lowest vertical recoil this weapon gets is ${en(recoil)}. Raise the limit or loosen a filter.`,

    magazine: (rounds) => (rounds == null ? 'magazine' : `${rounds}-round magazine`),
    sight: (type) => `${TYPE.en[type] ?? ''}sight`,
    magnified: (type) => `${TYPE.en[type] ?? ''}magnified sight`,
    zoomed: (type, zoom) => `${TYPE.en[type] ?? ''}${zoomEn(zoom)} sight`,
    chosenSight: () => 'the chosen sight',
    secondSight: () => 'red dot or holographic as a second sight',
    suppressor: () => 'suppressor',
    anyTactical: () => 'laser or flashlight',
    tactical: (functions, only) => `device with ${functions.map((f) => FUNCTION.en[f]).join(' + ')}${only ? ' and nothing else' : ''}`,
    chosenTactical: () => 'the chosen laser',

    noRedDot: () => 'With what you asked for there is no room for the red dot next to the magnified sight, so the build goes without it.',
    redDotFront: () => "The red dot doesn't fit canted or next to the other sight, so it sits upright on the barrel or handguard.",
    sightFront: () => 'With what you asked for the sight can\'t go on the dust cover, so it sits on the barrel or handguard.',
    sightFrontOnly: () => 'On this weapon the sight only fits on the barrel or handguard.',
  },
  es: {
    noWeapon: () => 'No existe esa arma.',
    noPart: () => 'No existe esa pieza.',
    pickWeapon: () => 'Falta elegir un arma.',
    badRequest: () => 'Pedido inválido.',
    badValue: (name) => `Valor inválido para ${name}.`,
    internal: () => 'Error interno del optimizador.',
    load: () => 'No se pudieron bajar los datos del juego. Fijate tu conexión y probá de nuevo.',
    engine: () => 'No se pudo abrir el motor. Fijate tu conexión y recargá la página.',
    unproven: (status) => `El solver terminó sin probar el óptimo (estado ${status}).`,
    tieBreak: () => 'No se pudo reconstruir la build óptima al desempatar.',
    nodes: () => 'La búsqueda superó el límite de nodos sin probar el óptimo.',

    slotStuck: (slot, unlock, tips) => `El arma necesita sí o sí una pieza en "${slot}" y con tus filtros no se consigue ninguna.${unlock ?? ''}${tips.length ? ` Probá con esto: ${tips.join('; ')}.` : ''}`,
    savedGone: () => 'Esta build ya no se puede armar: el juego cambió alguna de sus piezas.',
    unlock: (from, level) => ` En el mercado se desbloquea al nivel ${from}, y elegiste ${level}.`,
    tipTraders: () => 'subí el nivel de tus comerciantes o habilitá el mercado',
    tipLevel: () => 'revisá tu nivel de personaje',
    tipPriced: () => 'destildá "Sólo piezas con precio"',
    tipBudget: () => 'sacá el presupuesto',
    tipVetoes: () => 'quitá alguna pieza vetada',
    noneFor: (what, unlock) => `Con estos filtros no hay ninguna pieza disponible para: ${what}.${unlock ?? ''}`,
    noRoom: (what) => `Con esta arma y estos filtros no hay lugar para: ${what}.`,
    unsupported: (what) => `Esta arma no admite ${what}; se ignora esa exigencia.`,
    cannotUse: (what) => `Con esta arma y estos filtros no se puede usar: ${what}.`,
    pinnedBlocked: (name) => `La pieza fijada "${name}" no se puede usar con estos filtros.`,
    overBudget: () => 'No hay ninguna build que cumpla todo eso con ese presupuesto.',
    together: (asked) => `Esto no entra todo junto en el arma: ${asked.join('; ')}. Probá sacando alguna de esas cosas.`,
    noBuild: () => 'No hay ninguna build que cumpla todas esas exigencias a la vez.',
    moaLimit: (moa) => `Con estos filtros, lo más preciso que llega esta arma es ${es(moa, 2)} MOA. Subí el límite o aflojá algún filtro.`,
    ergoLimit: (ergo) => `Con estos filtros, esta arma llega como máximo a ${es(ergo)} de ergo. Bajá el mínimo o aflojá algún filtro.`,
    recoilLimit: (recoil) => `Con estos filtros, lo más bajo que llega esta arma es ${es(recoil)} de recoil vertical. Subí el límite o aflojá algún filtro.`,

    magazine: (rounds) => (rounds == null ? 'cargador' : `cargador de ${rounds} balas`),
    sight: (type) => (TYPE.es[type] ? `mira${TYPE.es[type]}` : 'mira óptica'),
    magnified: (type) => `mira${TYPE.es[type] ?? ''} con aumento`,
    zoomed: (type, zoom) => `mira${TYPE.es[type] ?? ''} de ${zoomEs(zoom)}`,
    chosenSight: () => 'mira elegida',
    secondSight: () => 'punto rojo u holográfica como segunda mira',
    suppressor: () => 'silenciador',
    anyTactical: () => 'láser o linterna',
    tactical: (functions, only) => `dispositivo con ${functions.map((f) => FUNCTION.es[f]).join(' + ')}${only ? ', sin otras funciones' : ''}`,
    chosenTactical: () => 'láser elegido',

    noRedDot: () => 'Con lo que pediste no hay lugar para el punto rojo junto a la mira con aumento, así que la build va sin él.',
    redDotFront: () => 'El punto rojo no entra de costado ni junto a la otra mira, así que va derecho sobre el cañón o el guardamanos.',
    sightFront: () => 'Con lo que pediste no hay forma de llevar la mira sobre el dustcover, así que va sobre el cañón o el guardamanos.',
    sightFrontOnly: () => 'En esta arma la mira sólo entra sobre el cañón o el guardamanos.',
  },
};

/** Writes a message. What is already text (the name of a part) stays as is. */
export function words(m, lang = 'en') {
  if (Array.isArray(m)) return m.map((x) => words(x, lang));
  return m?.id ? MESSAGES[lang][m.id](...m.args.map((a) => words(a, lang))) : m;
}
