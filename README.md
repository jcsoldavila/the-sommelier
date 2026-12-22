# The Sommelier: optimal builds for Escape from Tarkov

A web app that finds the best possible build for each weapon, considering every attachment it can take:
maximum ergonomics, minimum recoil, or a balance between the two. It also takes limits: "the least recoil
with at least 50 ergo" or "the most ergo with up to 50 recoil". You can ask for a maximum MOA too, with a
guide to which number to aim for. Under "Where you buy" you choose: anywhere, only your traders (with your
level with each one), or the flea market as well, up to your character level. You can include barters, and
mark that you already own the weapon so it doesn't count towards the total or the budget.

## Using it

It needs Node 22 or newer.

```powershell
npm install
npm start
```

Open <http://localhost:4173>. To use another port: `$env:PORT=4200; npm start`.

The browser does all the calculations. The local server only hands out files, the same ones
`npm run build` leaves in `dist/` to upload to a host. There is no database. The pictures of the parts
come from tarkov.dev.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Runs the app on this computer |
| `npm run build` | Generates the whole site in `dist/` |
| `npm run test:quick` | Quick test (about 6 seconds), for everyday use |
| `npm test` | Runs every test |
| `npm run simulate` | Simulates every weapon × 3 modes and leaves the report in `reports/` |
| `npm run update-data` | Downloads new stats and prices from tarkov.dev for PvP and PvE (run it after each patch) |

## The page

The whole page has a single scroll. At the top are the weapon, the goal and the result; below them, eight
buttons that say what is chosen and open their panel; then the parts, the assembly order, the chart and the
rest of the stats, in tabs. Each part has three buttons: always use it, don't use it in this build, and
never use it.

When you ban a part you choose whether that holds only for this build or for every weapon. Bans, and the
builds you save with "Save build", are kept in the browser (`localStorage`): they are not shared between
browsers and are lost if you clear the site's data. If there was a `settings.json` from the earlier version,
the local app copies those bans the first time and doesn't use the file again.

"Copy link" puts the whole build in the address itself (`public/link.js`), so nothing is stored anywhere.
Whoever opens it sees the same parts, with their own filters and current prices.

"Report a problem" downloads a file with your message, the filters and the build you are looking at. It
isn't sent anywhere.

## Languages

The app is in English and Spanish. The first time it follows the browser (Spanish if it asks for it, English
for everyone else), and it can be changed at the top right. The fixed texts are in English in
`public/index.html`; the ones the page writes, in `public/lang/en.js` and `es.js`; the engine's messages, in
`src/core/messages.js`. If a translation is missing, `test/lang.test.js` fails. Everything else in the
repository is in English.

## Publishing it

`.github/workflows/publish.yml` downloads the prices, runs the quick test, generates the site and publishes
it on Cloudflare every 6 hours and on every change to `main`. It stays off until the repository has the
`CLOUDFLARE_ACCOUNT_ID` variable and the `CLOUDFLARE_API_TOKEN` secret. If something fails, the previous
version stays online.

The versions that take part are pinned: the actions by commit, and the publishing tool in `deploy/`, with its
own lock file. To update it: `npm install --prefix deploy --save-exact -D wrangler@<version>`.

## How it is built

- `src/core/problem.js`: weapon + filters → problem to solve
- `src/core/reduce.js`: discards parts that are never worth using
- `src/core/pareto.js`: main engine (dynamic programming + branch & bound)
- `src/core/milp.js`: price and budget (HiGHS); in the tests it audits the main engine
- `src/core/evaluate.js`: the game's stats and rules, independent of the engines
- `src/worker.js`, `src/run.js`: the engine, in two browser threads; `src/engine.js` hands them the requests
- `src/site.js`: which files make up the site; used by `src/server.js` (local) and `scripts/build.js` (publishing)
- `src/meta.js`: puts together the list of weapons, sights and names the page downloads when it opens
- `public/`: the interface (`public/stored.js` keeps bans and builds; `public/link.js` writes and reads shared links; `public/bench.js` splits the parts into steps for "Assembly order"; `public/types.js` names the part types)

The mathematical model is in [docs/PLAN.md](docs/PLAN.md).

## Known limits

- **The 100 ergo cap**: it is assumed that going over 100 adds nothing. No official source confirms it,
  which is why it can be turned off in the app.
- **Price**: it adds the whole factory weapon, the way it is bought in the game, plus the parts it doesn't
  bring. The ones that come with it are not charged again. What you would earn by selling the leftovers is
  not subtracted. Barters count only if you include them.
- **Recoil**: it is the number the game shows. It doesn't include skills or ammo.
