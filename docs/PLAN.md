# Plan and model

## Problem

Given a weapon, choose which attachment goes in each slot (and in the slots those attachments open) to
optimize **ergonomics**, **recoil** or a **balance** of the two, following the game's rules. The M4A1 has
588 reachable parts, about 5,500 slot→part combinations and more than 1,300 conflicts: trying them all by
hand is impossible, and a greedy algorithm gets it wrong, because sometimes a worse part that opens better
slots is the right one.

## Formulas

- `ergo = base_ergo + Σ part_ergo`
- `recoil = base_recoil × (1 + Σ part_modifier)` (the same for vertical and horizontal)

The tests check them against the presets the API publishes.

- Useful ergo: a negative sum counts as 0, because the game client puts that floor on it.

- Each game mode (PvP, PvE) has its own data file, and the build is calculated with the chosen mode's file.
- The weapon is bought from the factory, whole (`weaponOffer`): its market price on its own is not something
  you can buy. If it isn't sold, another assembled version is used, and failing that, the bare weapon. The
  parts it brings are not paid for, up to the number it brings, and can be used even if they can't be bought
  separately. If the filters leave no way to buy the weapon, the build is made anyway and the page says so.

- Sight: any, an exact combination of zooms, or a specific one. With the last two, every other sight is left
  out unless the requested one can only be mounted on another. The mount comes out of the optimum. It
  combines with the type: normal, thermal or night vision.
- Flea market price: the 24 h average or the last lowest offer (`src/core/prices.js`), always with the time
  it was checked. 12 h and 6 h would come from the history (`/{mode}/prices/{id}`), one request per part.
- Laser and flashlight: any, by function (the ticked ones and, if wanted, nothing else) or a specific model.
  The functions are not in the API: they are entered by hand in `src/core/tactical.js`, from the wiki.
- Magazine: an exact capacity, among those the weapon takes.

- If the filters leave nothing to build, the page shows the build closest to the requested limit or, if
  there is none, the factory weapon, always with the reason.

## Rules

1. Each slot takes only its allowed parts, and one at most.
2. The required slots of each installed part must be filled.
3. Two parts in conflict can't be together (the conflict holds even if only one of them declares it).
4. Some parts block specific slots.

## Engines

The graph of parts has no cycles (the tests check it), so every solution can really be assembled. Both
engines are exact: they give the **proven optimum**.

**Stats: Pareto + branch & bound** (`pareto.js`). Without conflicts, the best a part can give depends only
on its slots, so its (ergo, recoil) frontier is calculated from the bottom up. That gives a bound; if the
solution has a conflict, two branches are opened ("without part a" / "without a's enemies") and the most
promising one is followed.

**Price and budget: integer linear programming** (`milp.js`, HiGHS in WebAssembly).
`x[s,j]` = copies of part `j` in slot `s`; `n[j] = Σ x[s,j]`;
`Σ_j x[s,j] ≤ n[owner of s]` (`=` if it is required); at most one part per group of incompatible ones.

With a budget there are three things at once (ergo, recoil and price), and HiGHS alone took up to 27 s on
the M4. `Market` (`optimizer.js`) puts a value on each rouble: "recoil + value × price" is a single number
per part, which the Pareto engine solves quickly and which gives a bound on the optimum. HiGHS receives only
the parts that can still reach it.

Before the problem goes to HiGHS, the Pareto engine discards the parts that can no longer appear in any
build with the optimal stats (`usable`).

The first version used only HiGHS and never finished with the M4. Discarding dominated parts, grouping
conflicts and moving the stats to the Pareto engine brought the median down to under 0.1 s.

### Goals

| Mode | 1st | 2nd (tie-break) | 3rd |
|---|---|---|---|
| Ergo | max. useful ergo | min. recoil | tie-breaks |
| Recoil | min. recoil | max. useful ergo | tie-breaks |
| Balanced | min. the worse of the two losses | min. sum of losses | tie-breaks |

MOA = barrel dispersion × (1 − corrections), with the accuracy of the default ammo (÷ (1 + a) if it improves
it, × (1 − a) if it worsens it); the weapon's own dispersion only counts if it has no separate barrel.
tarkov.dev publishes the sum of the two, but the game's sheet does not (`test/moa.test.js`).

Tie-breaks, in order: fewer parts that aren't sold, lower MOA, lower durability burn, less heat, more
cooling, a magazine that is faster to load and unload, faster to check and with fewer malfunctions, lower
weight and lower price. Weight goes almost last because it almost never ties exactly: any earlier, it would
leave the others with nothing to decide.

*Loss* = what fraction is given up between the best and the worst possible extreme of that stat, for that
weapon and those filters. The ergo/recoil weight can be adjusted.

### A weapon that is already assembled (`keep`)

With "I own this build" the smallest change is looked for first, and only then ergo or recoil:

1. Cost of the change: 2 for each lost part that could have been kept and 1 for each place that was not used
   before. What was banned adds nothing: it is replaced only if the replacement improves the build.
2. The chosen goal, the tie-breaks and, at the end, that each part stays where it was.

What is already owned counts even if it isn't sold, and the budget covers only what is new. If the goal
changes (mode or balance), the best complete build is looked for, because that is already another weapon.

### Parts that can't be banned (`locks.js`)

After showing the build, the engine finds out which parts are the only option. Many are banned at once: if a
build is still left, none of them is the only one; if not, the group is split. For each one, the filters are
loosened one at a time to note which ones leave another option (the availability ones, with an example). If
none is enough by itself, a minimal group is looked for; if not even that works, the game has no other.

### Bans

- For one build: in the browser, per weapon.
- Always: in the browser, in `armero:always` (`public/stored.js`). Another open tab finds out about the change.

Banning a part also bans its other colors (`src/core/variants.js`): the same name without what goes in
parentheses, even if some attribute changes a little between colors.

If the bans leave a weapon with no possible build, `fallback.vetoes` has a minimal group that is enough to
remove.

### Magnified sight mounts

`mountsNeedScope` (on by default): if a mount's sight slot only takes magnified sights (rings, bases), that
slot becomes required. That way the mount isn't used as a base for a red dot. Pinning the mount by hand
lifts the rule for that mount.

### Where the sight goes

`opticOnTop` (on by default): the sight goes on top of the weapon (dust cover, receiver, side mount) and not
on what hangs from the barrel, the handguard or the gas block (`src/core/sight.js`). Sight mounts that also
fit further back aren't placed there either. If nothing can be built that way with what was requested, it is
solved again without the rule and the page says so. A weapon that is already assembled with the sight in
front keeps it there.

`secondSight` (off) adds a red dot or holographic to a magnified sight. The engine chooses which one and
where. The magnified one always goes on top; the red dot, next to it or canted on a 45° mount (which can
hang from the handguard). If it doesn't fit like that, this is given up in order, saying so each time: red
dot upright in front, build without a red dot and, only as a last resort, the magnified sight in front.

### Limits

- `minErgo`: ergonomics floor. With the recoil mode it gives "the least recoil with at least X ergo".
- `maxMoa`: MOA ceiling (optional). MOA = dispersion × (1 − accuracy), with the barrel's dispersion or,
  without a separate barrel, the weapon's. For a fixed ceiling that amounts to a sum: each dispersion needs
  so many hundredths of accuracy, and each part contributes its own (`aimFor`). It goes in as the third
  dimension of the frontier and as a row of the MILP. `bestMoa` gives the lowest possible MOA;
  `data/moa.json` stores it for every weapon (`update-data` rebuilds it).
- `availability.level`: character level. It leaves out what the flea market asks a higher level for
  (`minLevelForFlea`).
- `hasWeapon`: you already own the weapon, with its factory parts; its price is neither added nor taken from
  the budget.
- `barters`: counts barters, at the cheapest price of the items they ask for. Those that can't be bought (GP
  coins, dogtags) go at their base in-game value, and the offer is marked with `guess`. Ref only shows up
  with this option.
- `maxRecoil`: vertical recoil ceiling. With the ergo mode it gives "the most ergo with up to X recoil". It
  is compared against the rounded number the game shows.

## Verification

1. **Formula**: against the factory presets.
2. **Legality**: an independent validator that shares no code with the solver.
3. **Optimality**: both engines must reach the same value on every weapon, and match brute force on small
   weapons and on arsenals made up at random.
4. **Simulation**: every weapon × every mode.
5. **App**: tests of the site's files, the engine's requests and the page in a real browser.
