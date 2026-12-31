# georings

A webring for the little worlds people build about the places they live (flight trackers over a home airport, train sims of a commute, walks through a neighborhood), filed like an old web directory and drawn as a transit map.

- **The directory is the backbone.** Yahoo/DMOZ-style trees (`Top › Regional › North America › … › Los Angeles › Westchester`, `Top › Topics › Aviation › Spotting`), every category a static page, plus search over a prebuilt index.
- **Every site is a station.** A permanent address like `georings.net/LosAngeles/Westchester/1042`, GeoCities-style: its own page, nearby stations in its neighborhood, and the lines through it.
- **The map is one view of it.** A ring is a **line**, a site is a **station**, and *next* is the next stop.

Everything is static. The repo is the database: one JSON file per site in `sites/`. GitHub Actions turn issue-form submissions into PRs, build hop pages, take thumbnails and prune dead links. GitHub Pages serves `dist/`.

## Layout

```
sites/<slug>.json        one entry per site (filename = slug)
rings.json               type lines: id, name, colour, blurb
metros.json              curated metros (name, code, path, centre, radius) + loop threshold
directory.json           continents, tag labels, "Built With" tags, listing thresholds
fixtures/sites/          fake demo data (scripts/demo-sites.mjs), only built with --demo
georings.config.json     domain, repo, dormancy threshold
data/health.json         written by the weekly link check
thumbs/<slug>.jpg        written by the thumbnail action
thumbs/<slug>.custom.jpg hand-made thumbnail (16:9); wins, never overwritten
web/                     map (map/ + map.js, plain SVG), dir.css, search.js, join page, badge, 404
scripts/build.mjs        validate + build dist/
scripts/lib/pages.mjs    every directory page: front, categories, cities, neighborhoods, stations, lines, search
worker/                  the Worker that opens, edits and closes stations (commits to this repo)
scripts/check-links.mjs  weekly health check
scripts/thumbs.mjs       Playwright screenshots
schema/site.schema.json  editor hints for entries
```

## Local

```sh
npm run dev        # build + serve on http://localhost:4321
npm run demo       # same, with ~170 fake sites (~100 in LA) to see real density
npm run check      # validate sites/ only
npm install && npx playwright install chromium && npm run thumbs   # optional thumbnails
```

Building needs only Node 20+. The map has no runtime dependencies; fonts (Overpass, Fraunces) come from Google Fonts.

## Stations, neighborhoods and spots

- **Address.** `<Metro>/<Neighborhood>/<station number>`, written into the site's JSON as `address` when the station opens and never recomputed, so the URL survives moves and re-clustering. Station numbers start at 1001 and are unique across the whole directory.
- **Neighborhood.** It comes from the form's *Neighborhood* field, else from whoever already built that spot, else from the place name.
- **Spot.** Many people build the same place (an airport, a city). Sites in one metro with the same place name, or within 350 m, share a spot: one station on the map (labelled with a count, with a "who else built here" list on the postcard), grouped on the street page, and an "Also built at …" section on each station page.

## Size, era and homes

- **`scale`**: `room` · `building` · `grounds` (park, campus, airport, theme park) · `neighborhood` · `city` · `region`. Filed under `Top › By Size`.
- **`era`**: `live` (real-time data), `present`, a year (`1980`) or a range (`1975-1985`). Filed under `Top › By Era` by decade (centuries before 1900). Past eras show on the postcard ("Greetings from Echo Park, 1980"), and a spot built in several eras gets a "through time" timeline on its station pages and map postcard.
- **Homes**: sites on the Home line keep coordinates to 2 decimals (about 1 km). Intake rounds them and the validator rejects anything finer. House rule: only your own home, or a public or historic one.

## Pages

```
/                                   front page: search, Topics, Regional, What's New, cities
/dir/Regional/North_America/…/      regional categories, down to the city
/dir/Topics/Aviation/Spotting/      topic categories (lines and their tags) and Built With
/dir/Size/Rooms/  /dir/Era/1980s/   by size, by era
/LosAngeles/                        a city: neighborhoods, lines through it
/LosAngeles/Westchester/            a neighborhood: every station, in the order they opened
/LosAngeles/Westchester/1001/       a station: postcard, details, rides on each line, nearby stations
/lines/aviation/                    a line's timetable, city by city
/new/  /search/?q=  /map/           What's New, search, the transit map
```

Categories list every site up to `listAllUpTo` (40); bigger ones show the newest and lean on their subcategories, so pages stay small as the directory grows.

## How the map works

- **Metros:** each site joins the nearest curated metro in `metros.json`; anything else clusters automatically (sites within 60 km).
- **Two levels:** the world view shows one hub per metro, with the type lines running between them. Click a hub to open the metro: one station per site.
- **Loops:** a metro with 8 or more sites gets its own local line, e.g. `loop-los-angeles` ("LA Loop"). It's drawn as a hairline until it's selected.
- **Line order:** each type line visits metros in a route order (nearest neighbour + 2-opt). Inside each metro it makes one tidy run, entering from the previous metro and leaving toward the next. So *next* is usually nearby, and a line tours a city before moving on. Where a line leaves town, the metro view shows a dashed stub labelled "to Chicago".
- **Schematic layout** (in the browser): real positions, spread out by rank so dense areas open up, snapped to a grid and drawn at 0/45/90°. Labels are placed greedily; the rest appear as you zoom in.
- **Hop pages:** `/r/<line>/<slug>/next/` and `/prev/` are static redirects that follow the same order, plus `/r/<line>/random/` and `/random/`. They need no server.
- **Badge:** `badge.js` is a small station sign made of plain links to those pages. Each line's colour is baked in at build time:
  ```html
  <script type="module" src="https://georings.net/badge.js"></script>
  <georing-badge ring="aviation" site="skyarium-msp"></georing-badge>
  ```
  It accepts `position` (`bottom-right` by default; also `bottom-left`, `top-right`, `top-left`, `inline`) and `theme` (`dark` or `light`). Loop ids work as `ring` too.
- **Unknown slugs:** `404.html` sends an unmerged badge's hop to a random stop on that line.
- **Dormancy:** after 3 consecutive weekly link-check failures, a site is skipped in rides and drawn dashed. It comes back once it answers again.
- **Member numbers** (#001…) follow the `added` date and appear on the postcard's postmark.

## Submissions: no accounts, no emails

People open, edit and close stations from the site itself: `/join/`, `/edit/` and `/how-it-works/`. Behind them is a small Cloudflare Worker (`worker/`) that uses this git repo as its database.

- **Open:** the Worker checks the site loads, picks a permanent address and number, and commits `sites/<slug>.json` to `main`. The deploy workflow then publishes it, usually within about a minute. Home stations and changes of domain instead open a PR on `review/<slug>`, so a person checks them first.
- **The edit link** `/edit/#s=<slug>&k=<key>` is shown once. Only `sha256(key)` is stored, as `editKey` in the site file. The key sits after the `#`, so it never reaches a server, and `editKey` is never published in `dist/`.
- **Lost link:** the owner puts `<meta name="georings-verify" content="…">` on their site, the Worker sees it, and issues a fresh link. The same flow lets owners claim seeded stations.
- **Closing** deletes the file and retires the number in `data/closed.json`. When a station moves, its old address goes in there too, with `to`, so the old address redirects.
- **Reports** become issues labeled `report`.
- **Concurrency:** one Durable Object takes every write in turn and commits with a compare-and-swap on the branch. Its tests push to the branch mid-commit to cover that case. Workflows that also push (thumbnails, health) run `git pull --rebase` first.
- **Privacy:** IP addresses are used only for rate limits, as a salted hash held in memory for at most an hour. There are no cookies or analytics, and the fonts are self-hosted. The only third party is Cloudflare Turnstile on the three forms.

Seeding by hand: add `sites/<slug>.json` with `"claimed": false` and `"source": "seed"`. Owners claim it through `/edit/`.

## Local development

Run each of these in its own terminal:

```sh
node scripts/dev/fake-github.mjs --reset             # an in-memory GitHub on :4322, backed by .dev/repo/; rebuilds dist/ on every commit
(cd worker && npm install && cp -n .dev.vars.example .dev.vars && npx wrangler dev --port 8787)
API_URL=http://127.0.0.1:8787 node scripts/serve.mjs # the site on :4321, with /api/* passed to the Worker
```

Then open http://localhost:4321/join/. Turnstile uses Cloudflare's always-pass test key, and the Worker skips the check when `TURNSTILE_SECRET=disabled`. Run the tests with `node --test worker/test/`.

## Going live

1. **GitHub:** push the repo (to `majonesmax/georings`, or change `repo` in `georings.config.json` and `GITHUB_REPO` in `worker/wrangler.toml`). Create a fine-grained token for this repo only, with *Contents* and *Pull requests* read/write and *Issues* read/write. Create a `report` label.
2. **Turnstile:** add a widget for the domain. Put its site key in `georings.config.json` as `turnstileSiteKey`.
3. **Worker:** `cd worker && npx wrangler secret put GITHUB_TOKEN && npx wrangler secret put TURNSTILE_SECRET && npx wrangler deploy`. Set `SITE_URL` and `ALLOWED_ORIGINS`, then enable the `route` for `<domain>/api/*`.
4. **Site:** Cloudflare Pages building from `main` (`node scripts/build.mjs`, output `dist`), or keep the `deploy.yml` workflow. Both rebuild on every commit the Worker makes.
