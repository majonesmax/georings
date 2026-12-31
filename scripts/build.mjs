// Builds the static site into dist/.
//   node scripts/build.mjs          build
//   node scripts/build.mjs --check  validate sites/*.json only
//   node scripts/build.mjs --demo   also include fixtures/sites (fake data from scripts/demo-sites.mjs)
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, THUMBS_DIR, readJSON, loadConfig, loadRings, loadMetros, loadSites, loadHealth,
  validateAll, isDormant, tour, assignMetros, routeLine, assignAddresses, metroPath, stationNumber, assignSpots, loadClosed, latOf, lonOf } from './lib/core.mjs';
import { buildPages, topbar } from './lib/pages.mjs';

const demo = process.argv.includes('--demo');
const config = loadConfig();
const typeRings = loadRings().map((r) => ({ ...r, kind: 'type' }));
const metroCfg = readJSON(path.join(ROOT, 'metros.json'));
const sites = [...loadSites(), ...(demo ? loadSites(path.join(ROOT, 'fixtures', 'sites')) : [])];
const health = loadHealth();
const closed = loadClosed();

const problems = validateAll(sites, typeRings, closed);
if (problems.length) {
  for (const p of problems) console.error(`${p.slug}.json\n  - ${p.errors.join('\n  - ')}`);
  process.exit(1);
}
console.log(`✓ ${sites.length} sites valid across ${typeRings.length} rings${demo ? ' (demo data included)' : ''}`);
if (process.argv.includes('--check')) process.exit(0);

// Build into a fresh folder and swap it in at the end, so dist/ is never half-written.
const FINAL = path.join(ROOT, 'dist');
const DIST = path.join(ROOT, `.dist-${process.pid}`);
fs.rmSync(DIST, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'web'), DIST, { recursive: true });
if (fs.existsSync(THUMBS_DIR)) fs.cpSync(THUMBS_DIR, path.join(DIST, 'thumbs'), { recursive: true });

// ---- metros and lines -------------------------------------------------------
const bySlug = Object.fromEntries(sites.map((s) => [s.slug, s]));
const dormant = (slug) => isDormant(health, slug, config.dormantAfterFailures);

const metros = assignMetros(sites, loadMetros()).map((m) => {
  const members = m.sites.map((s) => bySlug[s]);
  // Auto metros sit at their centroid; curated ones keep their configured centre.
  if (m.auto) {
    m.lat = members.reduce((a, s) => a + latOf(s.place), 0) / members.length;
    m.lon = members.reduce((a, s) => a + lonOf(s.place), 0) / members.length;
  }
  return { id: m.id, name: m.name, code: m.code, path: metroPath(m), lat: m.lat, lon: m.lon, ...(m.body && { body: m.body }), ...(m.country && { country: m.country }), ...(m.region && { region: m.region }), ...(m.imagined && { imagined: true }), ...(m.world && { world: m.world }), sites: m.sites, loop: null };
});
const metrosById = Object.fromEntries(metros.map((m) => [m.id, m]));
const metroOf = {};
for (const m of metros) for (const s of m.sites) metroOf[s] = m.id;

// Station addresses. Real sites get their address when they open; anything without one (demo data) gets one here.
const assigned = assignAddresses(sites, (slug) => metrosById[metroOf[slug]].path, closed);
for (const slug of assigned) if (bySlug[slug].source !== 'demo') console.warn(`! ${slug} has no address; using ${bySlug[slug].address} (add it to sites/${slug}.json)`);

// Busy metros get their own local loop line.
const loopRings = metros
  .filter((m) => m.sites.length >= metroCfg.loopThreshold)
  .map((m) => {
    m.loop = `loop-${m.id}`;
    return { id: m.loop, name: `${m.name} Loop`, short: `${m.code} Loop`, color: metroCfg.loopColor, kind: 'loop', metro: m.id, blurb: `Every site in ${m.name}, as one local loop.` };
  });

const spots = assignSpots(sites, metroOf);
const spotOf = {};
for (const sp of Object.values(spots)) for (const s of sp.sites) spotOf[s] = sp.id;

const outRings = [...typeRings, ...loopRings].map((r) => {
  const ordered = r.kind === 'loop'
    ? tour(metros.find((m) => m.id === r.metro).sites.map((s) => bySlug[s]))
    : routeLine(sites.filter((s) => s.rings.includes(r.id)), metroOf, metrosById);
  const all = ordered.map((s) => s.slug);
  return { ...r, all, members: all.filter((s) => !dormant(s)) };
});

const outSites = sites.map((s) => {
  const thumb = [`${s.slug}.custom.jpg`, `${s.slug}.jpg`].find((f) => fs.existsSync(path.join(THUMBS_DIR, f)));
  const loop = metros.find((m) => m.id === metroOf[s.slug]).loop;
  return {
    slug: s.slug,
    address: s.address,
    number: stationNumber(s),
    spot: spotOf[s.slug],
    url: s.url,
    title: s.title,
    description: s.description,
    place: s.place,
    metro: metroOf[s.slug],
    rings: s.rings,
    scale: s.scale || null,
    era: s.era || 'present',
    ...(s.fidelity === 'imagined' && { fidelity: 'imagined' }),
    lines: loop ? [...s.rings, loop] : s.rings,
    tags: s.tags || [],
    author: s.author,
    claimed: s.claimed,
    added: s.added,
    thumb: thumb ? `/thumbs/${thumb}` : s.image || null,
    status: dormant(s.slug) ? 'dormant' : 'ok',
    demo: s.source === 'demo' || undefined,
  };
});

const data = {
  generated: new Date().toISOString(),
  siteUrl: config.siteUrl,
  repo: config.repo,
  demo,
  metros,
  spots,
  rings: outRings,
  sites: outSites,
};
fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'data', 'georings.json'), JSON.stringify(data, null, 2));

// ---- helpers ----------------------------------------------------------------
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeJSON = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const write = (rel, html) => {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
};

function redirectPage(url, label) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="referrer" content="origin">
<title>georings → ${esc(label)}</title>
<meta http-equiv="refresh" content="0; url=${esc(url)}">
<script>location.replace(${safeJSON(url)})</script>
<style>body{background:#f3efe6;color:#5b5f68;font:15px system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}a{color:#1b1d22}</style>
</head><body><p>Next stop: <a href="${esc(url)}">${esc(label)}</a></p></body></html>\n`;
}

function randomPage(urls, fallback) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<title>georings → random</title>
<script>
const u=${safeJSON(urls)};const from=new URLSearchParams(location.search).get('from');
const pool=u.filter(x=>x[0]!==from);const pick=pool.length?pool[Math.floor(Math.random()*pool.length)][1]:${safeJSON(fallback)};
location.replace(pick);
</script></head><body></body></html>\n`;
}

// ---- hop pages: /r/<line>/<slug>/{next,prev}/ --------------------------------
// Lines are routes, so next/prev are the neighbouring stops. Dormant stops are skipped,
// but a dormant site's own badge still works: it hops to the nearest active stop.
let hops = 0;
for (const r of outRings) {
  const hub = `/map/?line=${r.id}`;
  const n = r.all.length;
  for (let i = 0; i < n; i++) {
    const slug = r.all[i];
    const step = (dir) => {
      for (let k = 1; k < n; k++) {
        const cand = r.all[(i + dir * k + n * k) % n];
        if (!dormant(cand)) return bySlug[cand];
      }
      return null;
    };
    const next = step(1);
    const prev = step(-1);
    write(`r/${r.id}/${slug}/next/index.html`, next ? redirectPage(next.url, next.title) : redirectPage(hub, r.name));
    write(`r/${r.id}/${slug}/prev/index.html`, prev ? redirectPage(prev.url, prev.title) : redirectPage(hub, r.name));
    write(`r/${r.id}/${slug}/index.html`, redirectPage(`/${bySlug[slug].address}/`, bySlug[slug].title));
    hops += 2;
  }
  write(`r/${r.id}/index.html`, redirectPage(hub, r.name));
  write(`r/${r.id}/random/index.html`, randomPage(r.members.map((s) => [s, bySlug[s].url]), hub));
}
const active = sites.filter((s) => !dormant(s.slug));
write('random/index.html', randomPage(active.map((a) => [a.slug, a.url]), '/'));

// Serialize before buildPages, which hangs tree nodes off metros and sites.
const dataTag = `<script id="georings-data" type="application/json">${safeJSON(data)}</script>`;

// ---- directory pages ----------------------------------------------------------------
const pages = buildPages({
  sites: outSites, metros, spots, rings: outRings, closed, dirCfg: readJSON(path.join(ROOT, 'directory.json')),
  config, demo, generated: data.generated, dormant, write,
});

// ---- inject data into the hand-written pages ----------------------------------------------
for (const rel of ['map/index.html', 'join/index.html', 'edit/index.html', 'how-it-works/index.html', '404.html']) {
  const file = path.join(DIST, rel);
  if (!fs.existsSync(file)) continue;
  const html = fs
    .readFileSync(file, 'utf8')
    .replace('<!--DATA-->', dataTag)
    .replace('<!--TOPBAR-->', topbar({ count: outSites.length }))
    .replaceAll('{{REPO}}', esc(config.repo))
    .replaceAll('{{TURNSTILE_SITEKEY}}', esc(config.turnstileSiteKey))
    .replaceAll('{{SITE_URL}}', esc(config.siteUrl))
    .replaceAll('{{DOMAIN}}', esc(config.domain));
  fs.writeFileSync(file, html);
}

// The badge knows each line's colour without fetching anything.
const badge = path.join(DIST, 'badge.js');
fs.writeFileSync(badge, fs.readFileSync(badge, 'utf8').replace('/*LINES*/{}', JSON.stringify(Object.fromEntries(outRings.map((r) => [r.id, [r.short || r.name, r.color]])))));

// No CNAME: GitHub Pages serves the project site and the Worker in front of it owns the domain.
fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
const OLD = path.join(ROOT, `.dist-old-${process.pid}`);
if (fs.existsSync(FINAL)) fs.renameSync(FINAL, OLD);
fs.renameSync(DIST, FINAL);
fs.rmSync(OLD, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
console.log(`✓ built dist/: ${pages.categories} directory pages, ${pages.stations} stations, ${metros.length} metros, ${loopRings.length} loops, ${hops} hop pages, ${active.length} active sites`);
