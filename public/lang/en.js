// The texts the page writes by itself, in English. The fixed ones are in index.html, also in English.
// es.js has exactly the same keys, plus the translation of the fixed ones.
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default {
  locale: 'en-US',
  title: 'The Sommelier · Optimal Tarkov builds',
  and: 'and', or: 'or',
  category: {
    'Assault rifle': 'Assault rifle', 'Assault carbine': 'Assault carbine', SMG: 'Submachine gun', Handgun: 'Handgun', Shotgun: 'Shotgun', 'Marksman rifle': 'Marksman rifle',
    'Sniper rifle': 'Sniper rifle', 'S A W': 'Light machine gun', 'L M G': 'Machine gun', 'Grenade launcher': 'Grenade launcher', 'Revolver Pistol': 'Revolver',
    'Revolver Shotgun': 'Revolver shotgun', 'Revolver Launcher': 'Grenade launcher',
  },
  slot: {
    pistol_grip: 'Pistol grip', pistolgrip: 'Pistol grip', magazine: 'Magazine', reciever: 'Receiver', stock: 'Stock', charge: 'Charging handle', barrel: 'Barrel',
    handguard: 'Handguard', mount: 'Mount', muzzle: 'Muzzle', scope: 'Sight', sight_rear: 'Rear sight', sight_front: 'Front sight', tactical: 'Tactical',
    gas_block: 'Gas block', launcher: 'Launcher', foregrip: 'Foregrip', equipment: 'Accessory', flashlight: 'Flashlight', bipod: 'Bipod', nvg: 'Night vision',
    trigger: 'Trigger', hammer: 'Hammer', catch: 'Catch',
  },
  partType: {
    grip: 'pistol grip', magazine: 'magazine', receiver: 'receiver', stock: 'stock', charge: 'charging handle', barrel: 'barrel', handguard: 'handguard', mount: 'mount', foregrip: 'foregrip',
    muzzle: 'muzzle device', silencer: 'suppressor', gas: 'gas block', scope: 'magnified sight', reflex: 'red dot', ironsight: 'iron sight', tactical: 'laser or flashlight',
    launcher: 'grenade launcher', bipod: 'bipod', aux: 'accessory',
  },
  part: 'part',

  loadError: 'Could not load the weapons. Check your connection and reload the page.',
  drawError: 'The build was calculated, but something failed while showing it. Reload the page.',

  // Banner
  vetoedAway: (gun, parts, many) => `The ${gun} can't be built because you banned ${parts}. Here it is as it comes from the factory; to build it, unban ${many ? 'those parts' : 'that part'} under "More options".`,
  factoryShown: (gun) => `No build is possible with these filters, so here is the factory ${gun}.`,
  closestShown: 'Here is the build that gets closest to the limit you set.',
  stillBuilt: ' We built it anyway.',
  gunNowhere: (gun, still) => `Heads up: the ${gun} isn't sold anywhere, neither by traders nor on the flea market.${still} The total doesn't include the weapon.`,
  gunBlocked: (gun, still, kind, from, level, price) => `Heads up: with what you picked under "Where you buy", you can't get the ${gun}.${still} ${kind === 'flea' ? `It's on the flea market${level ? ` from level ${level}` : ''}` : kind === 'barter' ? `It's available as a ${from}` : `${from} sells it`} for ${price}.`,

  // Stats
  fireRate: (n) => `${n} rounds per minute`,
  factory: 'factory', factoryValue: (v) => `factory ${v}`,
  noPrice: 'No price',
  ergonomics: 'Ergonomics', recoilV: 'Vertical recoil', recoilH: 'Horizontal recoil', accuracy: 'Accuracy', price: 'Price',
  trueSum: (v) => `actual sum ${v}`,
  moaWith: (ammo) => `MOA${ammo ? ` with ${ammo}` : ''}`,
  less: 'lower is better', more: 'higher is better', magLess: 'magazine, lower is better',
  haveGun: 'you already own the weapon', onlyParts: 'parts only', withoutPrice: (n) => `${n} without a price`, wholeGun: 'complete weapon', notCounting: (n) => `not counting ${n} without a price`, gunAndParts: 'weapon and parts',
  weight: 'Weight', noAmmo: 'without ammo', wear: 'Durability burn', heat: 'Heat', cooling: 'Cooling', loadTime: 'Load time', checkTime: 'Check time', jams: 'Malfunctions',
  tieBreak: 'If two builds have the same ergo and the same recoil, the one with less MOA wins. After that come durability burn, heat, cooling, the magazine (load, check and malfunctions), weight and price.',
  overCap: 'Ergonomics goes over 100; the excess was not counted when choosing the build.',
  barterNote: (n, guess) => `${n === 1 ? 'There is one barter' : `There are ${n} barters`}: the price is what the requested items cost${guess ? '. Items that can\'t be bought, like GP coins and dogtags, use their base in-game value' : ''}.`,
  oldPrices: (n) => `${n === 1 ? 'One flea market price is' : `${n} flea market prices are`} more than a day old: there were no newer offers when the data was downloaded.`,
  partsTab: (n) => `Parts (${n})`,

  // Chart
  curveBusy: 'Calculating the chart…',
  curveNote: 'Each point is the build with the least recoil for that level of ergonomics, given what you asked for. Lower and further right is better.',
  curveEmpty: 'There are no builds to compare with these options.',
  chartLabel: (n, ergo, recoil) => `Trade-off curve with ${n} builds. The current build has ${ergo} ergonomics and ${recoil} vertical recoil.`,
  axisRecoil: 'Vertical recoil (lower is better)', axisErgo: 'Ergonomics (higher is better)',
  fromFactory: 'Factory', yourBuild: 'Your build', bestPossible: 'Best possible',
  minLine: (v) => `Minimum ${v}`, maxLine: (v) => `Up to ${v}`,

  // Assembly order
  nth: (n, of) => ` ${n} of ${of}`,
  benchHave: 'You have it: ', benchDone: 'Installed: ', benchNext: 'Next: ',
  benchDetail: (slot, owner, price, from, done, total) => `${slot} on ${owner}. ${price}, ${from}. ${done} of ${total} installed.`,
  benchFactory: 'This is the factory weapon: it comes assembled like this.', benchAll: 'Everything is installed.', benchOwn: 'If you plan to keep modding it, tick "I own this build".',
  fits: (names) => `Fits here: ${names}`, empty: 'EMPTY', tileLabel: (n, part, slot) => `${n}. ${part}, on ${slot}`,
  on: 'On ', step: (n) => `Step ${n}`, stepOnto: (n) => `These go on parts from step ${n}`, stepGun: 'These go straight on the weapon',

  // Report
  reportEmpty: 'Tell us what looked wrong.', reportSaved: (name) => `Downloaded as ${name}.`, close: 'Close', cancel: 'Cancel',

  // Saved builds
  save: 'Save build', saved: 'Saved', unsave: 'Click to remove it from your saved builds',
  savedNote: "Saved in this browser until you delete it or clear the browser's data. It opens with these same parts.", savedFailed: "The browser didn't let us save it: it's lost when you close this page.",
  savedCount: (n) => ` (${n})`, savedOnItsOwn: 'saved on its own, recalculated when opened', clearAll: 'Delete all', clearSure: (n) => `Delete ${n === 1 ? 'the saved build' : `all ${n} saved builds`}? Click again to confirm`,
  openedTitle: (when) => `The build you saved on ${when}`, openedNote: 'These are the same parts, with current prices. If you change an option, we look for the best build again.', openedBest: 'Look for the best one now', stillBest: 'The build you saved is still the best one for these options.',
  historyFacts: (mode, parts, when) => `${mode}, ${parts} parts, ${when}`,
  open: 'Open', openGun: (gun) => `Open the ${gun}`, remove: 'Remove', removeGun: (gun) => `Remove the ${gun} from your saved builds`,

  // Prices
  now: 'just now', minutes: (n) => `${n} min ago`, hours: (n) => `${n} h ago`, days: (n) => `${n} days ago`,
  noOffer: 'barter, quest or found in raid', included: 'Included', withGun: 'comes with the weapon', market: 'Flea market', level: (n) => `level ${n}`,
  trader: 'Trader', withQuest: ', needs a quest', barterWith: (who, what) => `barter with ${who}: ${what}`, orHigher: (n) => ` (level ${n} or higher)`,

  // Parts list
  outOfFilters: ', outside your filters', notSold: 'not sold', bareGun: 'The weapon alone, without parts', factoryGun: 'The factory weapon, with all its parts',
  fullGun: (all, used) => `The complete factory weapon: it comes with ${all} parts and this build uses ${used || 'none'}`,
  soldBare: (who, price) => `. ${who} sells it without parts for ${price}`,
  gun: 'The weapon', owned: 'You own it', notAdded: (price) => `${price} not added`, noAdd: 'not added',
  savedBuild: 'You saved this build as yours', skipGun: 'Takes its price out of the total and the budget', ownGun: 'I own it',
  holds: { optic: 'the sight', tactical: 'the laser or flashlight' }, neededFor: (what) => `needed for ${what}`,
  rounds: (n) => `${n} rounds`, loadFact: (v) => `load time ${v}%`, checkFact: (v) => `check time ${v}%`, jamFact: (v) => `malfunctions ${v}%`,
  fresh: 'new',
  alsoColors: (n) => `It also removes the same part in ${n > 1 ? `its ${n} other colors` : 'its other color'}.`,
  onlyOption: "It can't be removed: it's the only option", colorsTogether: "Its other colors don't count: they are all banned together.",
  unpin: 'Stop always using it', pin: 'Always use it', unpinNote: 'The build is free to choose again.', pinNote: 'On this weapon, even if you change everything else.',
  banHere: "Don't use it in this build", banHereNote: 'Your other weapons stay the same.', banAlways: 'Never use it', banAlwaysNote: 'On every weapon, and it stays saved.',

  // Why a part can't be banned
  filter: {
    flea: 'the flea market is off', level: (n) => `your character level (${n}+) for the flea market`, traders: 'your trader levels', quests: 'offers that need a quest are off',
    barters: 'barters are not included', pricedOnly: '"Only parts with a price" is ticked', budget: (v) => `the ${v} budget`, minErgo: (v) => `the ${v} ergo minimum`, maxRecoil: (v) => `the ${v} recoil maximum`,
    maxMoa: (v) => `the ${v} MOA maximum`, banned: 'the other parts you banned', pinned: 'the parts you pinned', magnified: 'a magnified sight', zoom: (z) => `a ${z} sight`, sightNamed: (name) => `the ${name ?? 'chosen'} sight`,
    sightType: (type) => `a ${type} sight`, sight: 'a sight', second: 'the red dot as a second sight', mountsNeedScope: 'that magnified sight mounts carry one',
    capacity: (n) => `a ${n}-round magazine`, magazine: 'an attached magazine', suppressed: 'a suppressor', unsuppressed: 'no suppressor', tactical: 'a laser or flashlight',
  },
  whyFilters: (names, many) => `${many ? 'The filters that leave it as the only one' : 'The filter that leaves it as the only one'}: ${names}.`,
  whyExample: (which, name, price, from) => `${{ only: 'If you change it', first: 'By changing the first one', one: 'By changing one of them' }[which]}, you could use ${name} (${price}, ${from}).`,
  whyTogether: (names) => `To have another option you need to change several filters at once: ${names}.`,
  whyNothing: 'No other part in the game does what you ask for on this weapon.', whyNeeded: 'This weapon needs it and no other part in the game can replace it.',
  whyWanted: (names, also) => `There would ${also ? 'also ' : ''}be others if you stopped asking for ${names}.`,

  // What to change
  rebuild: (delta, more, cost) => `If you rebuild it from scratch: ${delta}, ${more > 0 ? `with ${count(more, 'more new part', 'more new parts')}` : 'with the same number of new parts'} and ${cost} to spend in total.`,
  delta: (ergo, recoil) => `${ergo ? `${ergo} ergo` : 'the same ergo'} and ${recoil ? `${recoil} vertical recoil` : 'the same vertical recoil'}`,
  placeOn: (slot, owner) => `${slot} on ${owner ?? 'the weapon'}`,
  seeWhole: 'See the full rebuild', forget: 'Forget my build', sameBuild: 'This is the build you already own', sameBuildNote: "If you ban a part or change a filter, you'll see what to swap while touching as little as possible.",
  verb: { out: 'Remove', in: 'Install', add: 'Add', move: 'Move' },
  youBanned: 'you banned it', noReplacement: 'no replacement needed', nowOn: (where) => `now goes here: ${where}`,
  changesTitle: (owned) => `What to change on ${owned ? 'your weapon' : 'the previous build'}`,
  wholeSame: 'This is the best possible build, even if it means changing more parts.', wholeOther: 'You changed the goal, so this is the best complete build for the new one.',
  alsoOne: 'Because of that change, also:', alsoMove: (n) => `Because of that change, ${n} other parts have to move:`, alsoMany: (n) => `Because of that change, ${n} other parts change too:`,
  against: (owned, delta) => `Compared to ${owned ? 'the one you own' : 'the previous one'}: ${delta}.`, buyNew: (cost, unpriced) => `Buying the new parts: ${cost}${unpriced ? `, not counting ${unpriced} without a price` : ''}.`, buyNothing: 'Nothing to buy.',
  changedIt: 'Done, I changed it', changeLeast: 'Change as little as possible', hadPrevious: 'I already built the previous one', hadPreviousNote: 'Marks the earlier build as yours and looks for the smallest change',
  vetoUnsaved: 'The browser did not let us save the ban: it lasts until you close the page.',

  // MOA
  moaType: { sniper: 'Sniper rifle', marksman: 'Marksman rifle', machine: 'Machine gun', assault: 'Assault rifle', carbine: 'Assault carbine', smg: 'Submachine gun', pistol: 'Handgun and revolver', shotgun: 'Shotgun' },
  moaSame: (best) => `This weapon has ${best} from the factory and no part improves it.`,
  moaRange: (factory, best) => `This weapon has ${factory ? `${factory} from the factory and ` : ''}down to ${best} with the best parts, ignoring your filters.`,
  moaHead: ['Type', 'Factory', 'Aim for'], orLess: (v) => `${v} or less`,

  // Where you buy
  allTraders: 'All', traderLevel: (name, n) => `${name}, level ${n}`, traderNone: (name) => `${name}, don't buy there`, none: 'No',
  levelPick: (level, step) => `Pick the highest one you've reached: at level ${level}, that's ${step}+.`, levelLow: (n) => `Below ${n} the flea market is closed: use "Traders only".`,

  // Controls
  any: 'Any', factorySize: ' (factory)', noMags: "This weapon doesn't use magazines.",
  mode: { recoil: 'Less recoil', ergo: 'More ergo', balanced: 'Balanced' }, mixLong: (e, r) => `${e}% ergonomics, ${r}% recoil`, mix: (e, r) => `${e}% ergo, ${r}% recoil`,
  noLimit: 'No limit', inColors: (n) => `in all ${n} colors`,
  picks: { pinned: 'Pinned in the build', here: 'Banned in this build only', always: 'Always banned, on every weapon' }, removePart: (name) => `Remove ${name}`,
  strip: { shop: 'Where you buy', money: 'Budget and prices', sight: 'Sight', tactical: 'Laser and flashlight', suppressor: 'Suppressor', magazine: 'Magazine', limits: 'Accuracy', more: 'More options' },
  reset: 'Reset', done: 'Done',
  anywhere: 'Anywhere', tradersOnly: 'Traders only', tradersMarket: 'Traders and flea market', atLevel: (n) => `, level ${n}+`, plusBarters: ' + barters',
  upTo: (v) => `Up to ${v}`, haveWeapon: 'I own the weapon', pricedOnly: 'priced parts only', lastPrice: 'last price',
  noSightOk: 'Can go without a sight', flat: 'No magnification', magnified: 'Magnified', chosen: 'Chosen', plusRedDot: ' + red dot', plainType: { any: '', normal: ', regular', thermal: ', thermal', night: ', night vision' },
  notNeeded: 'Not needed', nothingElse: ', nothing else', suppressorIs: { any: "Don't care", yes: 'Suppressed', no: 'Unsuppressed' }, moaOrLess: (v) => `${v} MOA or less`,
  pinnedCount: (n) => count(n, 'pinned part', 'pinned parts'), bannedCount: (n) => count(n, 'banned part', 'banned parts'), uncapped: 'uncapped ergo', asIs: 'As they come',

  // Search
  noWeapons: 'No weapon matches that search.', allWeapons: (n) => `See all ${n} weapons`,
  sightTypes: { any: 'All', normal: 'Regular', thermal: 'Thermal', night: 'Night vision' }, sightTypeName: { thermal: 'thermal', night: 'night vision' },
  zoomSight: (z) => `${z} sight`, thatSight: 'that sight', change: 'Change',
  function: { light: 'flashlight', laser: 'laser', irLight: 'IR flashlight', irLaser: 'IR laser' }, laserColor: { red: 'red laser', green: 'green laser', blue: 'blue laser' },
  onlyFunction: (name) => `Only ${name}`, unclassified: 'unclassified function', deviceWith: (what) => `a device with ${what}`, thatDevice: 'that device',
  functionsHint: 'Tick what it must have. With nothing ticked, any will do.', devices: (n) => `${count(n, 'device', 'devices')} for this weapon.`,
  alwaysWith: (names) => `It always comes with ${names} too.`, noneAlone: 'None has only that.', noneBoth: (names) => `None has that plus ${names.join(' or ')}.`,
  sightPicker: { title: (gun) => `Choose a sight for the ${gun}`, placeholder: 'Search by name: ACOG, EOTech, PSO…', count: (n) => count(n, 'sight', 'sights'), empty: 'No sight matches. Try another name or magnification.', all: 'Any magnification', sort: 'Magnification' },
  tacticalPicker: { title: (gun) => `Choose a laser or flashlight for the ${gun}`, placeholder: 'Search by name: PEQ-15, Perst-3, SureFire…', count: (n) => count(n, 'device', 'devices'), empty: 'No device matches. Try another name or function.', all: 'Any function', sort: 'Function' },
  bestErgo: 'Best ergo', cheapest: 'Cheapest', mountAdded: 'Any mount it needs is added automatically.', unavailable: 'Not available with your filters',

  // When switching weapons
  lostMag: (n) => `${n}-round magazines, so it's back to the factory one`, lostType: (type) => `${type} sights, so all are allowed`, lostSight: (name) => `${name}, so any sight goes`,
  lostTactical: (name, any) => `${name}, so ${any ? 'any device goes' : 'it has no laser or flashlight'}`, notAccepted: (lost) => `This weapon doesn't support ${lost.join('; nor ')}.`,

  share: 'Copy link', shareNote: 'Whoever opens it sees these same parts. Your filters, bans and levels are not included.', linkCopied: 'Link copied',
  sharedTitle: 'A build someone shared', sharedNote: 'These are the parts in the link. The prices and filters are yours. If you change an option, we look for the best build.', sharedBest: 'Look for the best one with my filters', stillBestShared: 'The shared build is already the best one with your filters.', brokenLink: 'That link is incomplete or damaged, so we opened your last build.',
  copy: 'Copy list', copied: 'List copied', notCopied: "Couldn't copy", copyHead: (gun, ergo, recoil, price) => `${gun}: ${ergo} ergo, ${recoil} vertical recoil, ${price}`, copyOwned: 'you own it',
  priceLast: 'The lowest offer tarkov.dev saw the last time it checked each part.', priceAverage: 'Average of the offers from the last 24 hours.', checked: (when, ago) => `Last check: ${when} (${ago})`, updated: (when, ago) => `Prices updated: ${when} (${ago})`,
  dataFrom: 'Data from ', footer: (date) => `, ${date}. The Sommelier is a fan project: it is not official and is not affiliated with Battlestate Games.`,
};
