// Static directory pages: the front page, Regional and Topics trees, a page for every city,
// neighborhood and station, line timetables, What's New and the search index.
import { haversine, decamel, SCALES, eraLabel, eraBucket, eraStart, BODIES, latOf, lonOf } from './core.mjs';

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const seg = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const day = (d) => new Date(d + 'T12:00:00Z');
const fmtDate = (d) => day(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtMonth = (d) => day(d).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
const mode = (xs) => {
  const c = new Map();
  for (const x of xs) c.set(x, (c.get(x) || 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1])[0]?.[0];
};

let DOMAIN = 'georings.net'; // set from config in buildPages
const FONTS = '/fonts/fonts.css'; // self-hosted: no visitor's browser talks to a font service
const LOGO = '<svg viewBox="0 0 40 40" width="30" height="30" aria-hidden="true"><circle cx="20" cy="20" r="14" fill="none" stroke="currentColor" stroke-width="5"/><circle cx="20" cy="6" r="5.5" fill="#fff" stroke="currentColor" stroke-width="3.5"/></svg>';

export function topbar({ q = '', count = 0, current = '' } = {}) {
  const nav = [['/', 'Directory'], ['/map/', 'Map'], ['/new/', "What's New"], ['/random/', 'Random']];
  return `<header class="topbar">
  <a class="brand" href="/" aria-label="georings home">${LOGO}<span>georings</span></a>
  <form class="search" action="/search/" role="search">
    <input name="q" type="search" value="${esc(q)}" placeholder="Search ${count ? count.toLocaleString('en-US') + ' ' : ''}places, cities, lines…" aria-label="Search the directory" autocomplete="off">
    <button type="submit">Search</button>
  </form>
  <nav class="topnav">${nav.map(([h, l]) => `<a href="${h}"${h === current ? ' aria-current="page"' : ''}>${l}</a>`).join('')}<a class="pill solid" href="/join/">Open a station</a></nav>
</header>`;
}

export function buildPages({ sites, metros, spots, rings, closed = [], dirCfg, config, demo, generated, dormant, write }) {
  DOMAIN = config.domain;
  const S = Object.fromEntries(sites.map((s) => [s.slug, s]));
  const M = Object.fromEntries(metros.map((m) => [m.id, m]));
  const R = Object.fromEntries(rings.map((r) => [r.id, r]));
  const typeRings = rings.filter((r) => r.kind === 'type');
  const tagLabel = (t) => dirCfg.tagLabels[t] || t.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const builtWith = new Set(dirCfg.builtWith);
  const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const countryName = (c) => (c ? countryNames.of(c) || c : 'Somewhere');
  const continentOf = (c) => Object.entries(dirCfg.continents).find(([, cs]) => cs.includes(c))?.[0] || 'Elsewhere';
  const nowDay = generated.slice(0, 10);
  const isNew = (s) => (day(nowDay) - day(s.added)) / 864e5 <= 14;
  const total = sites.length;
  const nowYear = Number(nowDay.slice(0, 4));
  const SCALE_NAMES = { room: 'Rooms', building: 'Buildings', grounds: 'Grounds', neighborhood: 'Neighborhoods', city: 'Cities', region: 'Regions' };
  const SCALE_BLURBS = {
    room: 'A single room: a bedroom, a kitchen, a classroom.',
    building: 'One building, inside and out: a house, a station, a museum.',
    grounds: 'A whole site: a park, a campus, an airport, a theme park.',
    neighborhood: 'A few blocks to a whole neighborhood.',
    city: 'An entire city, or the way it moves.',
    region: 'A coastline, a valley, a whole region.',
  };
  const SCALE_ONE = { room: 'A room', building: 'A building', grounds: 'The grounds', neighborhood: 'The neighborhood', city: 'The whole city', region: 'The region' };
  const historical = (s) => eraStart(s.era) !== null;
  // "Echo Park, 1980" for a past (or future) era; just the place for live and present day.
  const greeting = (s) => (historical(s) ? `${s.place.name}, ${eraLabel(s.era)}` : s.place.name);
  const placeLine = (s) => {
    if (s.place.world) return `${s.place.name}, in the imagined world of ${s.place.world}`;
    const where = [s.place.region, s.place.country && countryName(s.place.country), s.place.body && BODIES[s.place.body]].filter(Boolean).join(', ');
    if (s.fidelity === 'imagined') return `${s.place.name}, an imagined place${where ? ` set in ${where}` : ''}`;
    return [s.place.name, where].filter(Boolean).join(', ');
  };
  const eraTag = (s) => (s.era === 'live' ? '<span class="era live">Live</span>' : historical(s) ? `<span class="era">${esc(eraLabel(s.era))}</span>` : '')
    + (s.fidelity === 'imagined' ? '<span class="era imagined" title="An invented place, not a real one">Imagined</span>' : '');

  // ---- the category tree ------------------------------------------------------------
  const nodes = [];
  const node = (name, href, parent = null, extra = {}) => {
    const n = { name, href, parent, children: [], xrefs: [], sites: new Set(), ...extra };
    if (parent) parent.children.push(n);
    nodes.push(n);
    return n;
  };
  const child = (parent, name, extra) => parent.children.find((c) => c.name === name) || node(name, `${parent.href}${seg(name)}/`, parent, extra);
  const addSites = (n, slugs) => { for (let x = n; x; x = x.parent) for (const s of slugs) x.sites.add(s); };

  const top = node('Top', '/');
  const regional = node('Regional', '/dir/Regional/', top, { blurb: 'Every station, filed by where it is.' });
  const topics = node('Topics', '/dir/Topics/', top, { blurb: 'Every station, filed by what it is about.' });
  const bySize = node('By Size', '/dir/Size/', top, { blurb: 'From a single room to a whole region. Every station, filed by how much of the world it builds.' });
  const byEra = node('By Era', '/dir/Era/', top, { blurb: 'Live, today, or the way a place used to be. Every station, filed by when.' });

  // Regional › Continent › Country › Region › City › Neighborhood
  for (const m of metros) {
    const members = m.sites.map((s) => S[s]);
    // From the stations themselves; for a curated city, its own country and region when they don't say.
    m.country = mode(members.map((s) => s.place.country).filter(Boolean)) || m.country || '';
    m.region = mode(members.filter((s) => s.place.country === m.country).map((s) => s.place.region).filter(Boolean)) || m.region || '';
    // Off Earth: Regional › Off-world › Mars, and the body is its own metro.
    let at = m.world ? child(regional, 'Other Worlds', { order: 2, blurb: 'Imagined places in worlds of their own, with no spot on Earth.' })
      : m.body ? child(regional, 'Off-world', { order: 1, blurb: 'Real places that aren\'t on Earth: the Moon, Mars and beyond.' }) : child(child(regional, continentOf(m.country)), countryName(m.country));
    if (!m.body && !m.world && m.region && m.region !== m.name) at = child(at, m.region);
    m.node = node(m.name, `/${m.path}/`, at, { kind: 'metro', metro: m });
    addSites(m.node, m.sites);
    const hoods = new Map();
    for (const s of members) {
      const key = s.address.split('/').slice(0, 2).join('/');
      if (!hoods.has(key)) hoods.set(key, []);
      hoods.get(key).push(s);
    }
    for (const [key, list] of hoods) {
      const hp = key.split('/')[1];
      const name = mode(list.map((s) => s.place.name).filter((n) => n.replace(/[^A-Za-z0-9]/g, '').toLowerCase() === hp.toLowerCase())) || decamel(hp);
      const h = node(name, `/${key}/`, m.node, { kind: 'hood', metro: m });
      h.lat = list.reduce((a, s) => a + latOf(s.place), 0) / list.length;
      h.lon = list.reduce((a, s) => a + lonOf(s.place), 0) / list.length;
      addSites(h, list.map((s) => s.slug));
      for (const s of list) s.hood = h;
    }
  }

  // Topics › Line › Tag, plus Topics › Built With › Tech
  for (const r of typeRings) {
    const n = child(topics, r.name, { kind: 'ring', ring: r, blurb: r.blurb });
    addSites(n, r.all);
    const tagCount = new Map();
    for (const slug of r.all) for (const t of S[slug].tags) if (!builtWith.has(t)) tagCount.set(t, (tagCount.get(t) || 0) + 1);
    for (const [t, c] of tagCount) {
      if (c < dirCfg.subcategoryMin) continue;
      const tn = child(n, tagLabel(t), { kind: 'tag', tag: t, ring: r });
      addSites(tn, r.all.filter((slug) => S[slug].tags.includes(t)));
    }
    n.xrefs = metros
      .map((m) => ({ m, c: r.all.filter((s) => S[s].metro === m.id).length }))
      .filter((x) => x.c)
      .map(({ m, c }) => ({ name: m.name, href: `/lines/${r.id}/#${m.id}`, count: c }));
  }
  const bw = child(topics, 'Built With', { blurb: 'Filed by what it was made with.' });
  for (const t of dirCfg.builtWith) {
    const using = sites.filter((s) => s.tags.includes(t)).map((s) => s.slug);
    if (using.length) addSites(child(bw, tagLabel(t), { kind: 'tag', tag: t }), using);
  }
  SCALES.forEach((sc, i) => {
    const using = sites.filter((s) => s.scale === sc).map((s) => s.slug);
    if (using.length) addSites(child(bySize, SCALE_NAMES[sc], { kind: 'scale', order: i, blurb: SCALE_BLURBS[sc] }), using);
  });
  for (const s of sites) {
    const b = eraBucket(s.era, nowYear);
    addSites(child(byEra, b.name, { kind: 'era', order: b.order, blurb: b.order === 0 ? 'Real-time data: flights, trains and ships where they are right now.' : b.order === 1 ? 'The place as it is today.' : '' }), [s.slug]);
  }
  for (const n of nodes) n.children.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.name === 'Built With') - (b.name === 'Built With') || b.sites.size - a.sites.size || a.name.localeCompare(b.name));

  // ---- shared bits --------------------------------------------------------------------
  const crumbsOf = (n) => { const c = []; for (let x = n; x; x = x.parent) c.unshift(x); return c; };
  const trail = (n, tail) => {
    const cs = crumbsOf(n);
    const parts = cs.map((c, i) => (i === cs.length - 1 && !tail ? `<b>${esc(c.name)}</b>` : `<a href="${c.href}">${esc(c.name)}</a>`));
    if (tail) parts.push(`<b>${esc(tail)}</b>`);
    return `<nav class="trail" aria-label="You are here">${parts.join('<span class="sep">›</span>')}</nav>`;
  };
  const lineName = (r) => (r.kind === 'loop' ? r.short : `${r.name} Line`);
  const dots = (s) => `<span class="dots">${s.lines.map((id) => `<i class="${R[id].kind === 'loop' ? 'loop' : ''}" style="--c:${R[id].color}" title="${esc(lineName(R[id]))}"></i>`).join('')}</span>`;
  const stationHref = (s) => `/${s.address}/`;

  const entry = (s, { extra = '' } = {}) => `<li class="entry${s.status === 'dormant' ? ' dormant' : ''}">
  <div class="e-head"><a class="e-title" href="${esc(s.url)}">${esc(s.title)}</a>${eraTag(s)}${isNew(s) ? '<span class="new">New!</span>' : ''}${dots(s)}</div>
  <p class="e-desc">${esc(s.description)}${s.status === 'dormant' ? ' <em>(offline lately)</em>' : ''}</p>
  <p class="e-meta"><a class="e-addr" href="${stationHref(s)}">${DOMAIN}/${esc(s.address)}</a><span>${s.scale ? `${SCALE_ONE[s.scale]} · ` : ''}${esc(s.place.name)}, ${esc(M[s.metro].name)}</span><span>by ${esc(s.author.name)}</span>${extra}</p>
</li>`;
  const entries = (list, opts) => `<ol class="entries">${list.map((s) => entry(s, opts)).join('\n')}</ol>`;
  const alpha = (list) => [...list].sort((a, b) => a.title.localeCompare(b.title));
  const newest = (list) => [...list].sort((a, b) => b.added.localeCompare(a.added) || b.number - a.number);

  const cols = (items) => `<ul class="cols">${items.map((c) =>
    `<li${c.xref ? ' class="xref"' : ''}><a href="${c.href}">${esc(c.name)}</a>${c.xref ? '<span class="at">@</span>' : ''} <span class="n">(${c.count})</span></li>`).join('')}</ul>`;
  const subcats = (n) => n.children.map((c) => ({ name: c.name, href: c.href, count: c.sites.size }));

  const page = ({ title, description, body, current, robots, head = '' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${robots ? `<meta name="robots" content="${robots}">` : ''}
<meta name="theme-color" content="#f3efe6">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/dir.css">
${head}
</head>
<body class="page">
${topbar({ count: total, current })}
${demo ? '<p class="demo-banner">Demo directory: sample places, not real sites.</p>' : ''}
<main class="wrap">
${body}
</main>
<footer class="foot wrap">
  <p><b>georings</b> is a static directory built from a public git repo. No accounts, no emails, no cookies, no analytics. Every listing is open data: <a href="/data/georings.json">/data/georings.json</a>.</p>
  <p><a href="/">Directory</a> · <a href="/map/">Map</a> · <a href="/new/">What's New</a> · <a href="/join/">Open a station</a> · <a href="/how-it-works/">How it works</a> · <a href="https://github.com/${esc(config.repo)}">Source</a> · Updated ${fmtDate(nowDay)}</p>
</footer>
</body>
</html>\n`;

  // ---- category pages -----------------------------------------------------------------
  function listing(n, list, label) {
    if (!list.length) return '';
    if (list.length <= dirCfg.listAllUpTo) {
      return `<section class="listing"><h2>${label || 'Sites'} <span>${list.length}, A to Z</span></h2>${entries(alpha(list))}</section>`;
    }
    return `<section class="listing"><h2>Newest in ${esc(n.name)} <span>${list.length} in all, browse the categories above</span></h2>${entries(newest(list).slice(0, 12))}</section>`;
  }

  function categoryPage(n) {
    const list = [...n.sites].map((s) => S[s]);
    let body = `${trail(n)}
<header class="cat-head"><h1>${esc(n.name)}</h1><span class="count">${plural(list.length, 'station')}</span></header>
${n.blurb ? `<p class="blurb">${esc(n.blurb)}</p>` : ''}`;

    if (n.kind === 'ring') {
      const r = n.ring;
      body += `<p class="line-actions"><a class="line-chip" style="--c:${r.color}" href="/lines/${r.id}/"><i></i>${esc(r.name)} Line timetable</a><a href="/map/?line=${r.id}">Ride it on the map →</a></p>`;
    }
    const sub = subcats(n);
    if (sub.length) body += `<section class="subcats"><h2>${n.kind === 'ring' ? 'Subjects' : 'Categories'}</h2>${cols(sub)}</section>`;
    if (n.xrefs.length) body += `<section class="subcats"><h2>By city</h2>${cols(n.xrefs.map((x) => ({ ...x, xref: true })))}</section>`;
    if (n.kind === 'tag' && n.ring) {
      body += `<p class="also">Also: <a href="${n.parent.href}">all of ${esc(n.ring.name)}</a></p>`;
    }
    body += listing(n, list);
    write(`${n.href.slice(1)}index.html`, page({ title: `${n.name} · georings`, description: `${n.name}: ${plural(list.length, 'place')} people built, in the georings directory.`, body }));
  }

  // ---- city pages: /LosAngeles/ -------------------------------------------------------
  function metroPage(n) {
    const m = n.metro;
    const list = m.sites.map((s) => S[s]);
    const lines = rings.filter((r) => r.all.some((s) => S[s].metro === m.id));
    const body = `${trail(n)}
<header class="cat-head"><h1>${esc(m.name)}</h1><span class="count">${plural(list.length, 'station')} in ${plural(n.children.length, 'neighborhood')}</span></header>
${m.world ? `<p class="blurb">An imagined world. Everything here was invented by the people who built it.</p>` : m.imagined ? `<p class="blurb">An imagined place${m.region || m.country ? ` set in ${esc([m.region, m.country && countryName(m.country)].filter(Boolean).join(', '))}` : ''}. It doesn't exist; people built it anyway.</p>` : ''}
<p class="line-actions">${lines.map((r) => `<a class="line-chip${r.kind === 'loop' ? ' loop' : ''}" style="--c:${r.color}" href="/lines/${r.id}/#${m.id}"><i></i>${esc(lineName(r))} <span>${r.all.filter((s) => S[s].metro === m.id).length}</span></a>`).join('')}${m.body || m.world ? '' : `<a href="/map/?m=${m.id}">See ${esc(m.name)} on the map →</a>`}</p>
<section class="subcats"><h2>Neighborhoods</h2>${cols(subcats(n).sort((a, b) => a.name.localeCompare(b.name)))}</section>
${listing(n, list)}`;
    write(`${m.path}/index.html`, page({ title: `${m.name} · georings`, description: `${plural(list.length, 'place')} people built in ${m.name}.`, body }));
  }

  // ---- neighborhood pages: /LosAngeles/Westchester/ -------------------------------------
  const hoods = nodes.filter((n) => n.kind === 'hood');
  function hoodListing(list) {
    const groups = [];
    for (const s of list) {
      const key = s.spot || s.slug;
      let g = groups.find((x) => x.key === key);
      if (!g) groups.push((g = { key, spot: s.spot && spots[s.spot], list: [] }));
      g.list.push(s);
    }
    const shared = groups.filter((g) => g.spot);
    if (!shared.length || (groups.length === 1)) {
      const label = groups.length === 1 && groups[0].spot ? `Everyone at ${esc(groups[0].spot.name)}` : `Stations in ${esc(list[0].hood.name)}`;
      return `<section class="listing hood"><h2>${label}</h2>${entries(list)}</section>`;
    }
    return groups.map((g) => g.spot
      ? `<section class="listing hood"><h2>At ${esc(g.spot.name)} <span>${plural(g.list.length, 'site')} at one spot</span></h2>${entries(g.list)}</section>`
      : '').join('') + (() => {
      const rest = groups.filter((g) => !g.spot).flatMap((g) => g.list);
      return rest.length ? `<section class="listing hood"><h2>Elsewhere in ${esc(list[0].hood.name)}</h2>${entries(rest)}</section>` : '';
    })();
  }

  function hoodPage(h) {
    const list = [...h.sites].map((s) => S[s]).sort((a, b) => a.number - b.number);
    const near = hoods
      .filter((o) => o !== h && o.metro === h.metro)
      .map((o) => ({ o, d: haversine(h, o) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 8)
      .map(({ o }) => ({ name: o.name, href: o.href, count: o.sites.size }));
    const body = `${trail(h)}
<header class="cat-head"><h1>${esc(h.name)}</h1><span class="count">${plural(list.length, 'station')} · ${list.length > 1 ? `Nos. ${list[0].number}–${list[list.length - 1].number}` : `No. ${list[0].number}`}</span></header>
<p class="blurb">A neighborhood of ${esc(h.metro.name)}. Stations are listed in the order they opened.</p>
${hoodListing(list)}
${near.length ? `<section class="subcats"><h2>Nearby neighborhoods</h2>${cols(near)}</section>` : ''}`;
    write(`${h.href.slice(1)}index.html`, page({ title: `${h.name}, ${h.metro.name} · georings`, body }));
  }

  // ---- station pages: /LosAngeles/Westchester/1042/ ---------------------------------------
  function stepOnLine(r, slug, dir) {
    const n = r.all.length;
    const i = r.all.indexOf(slug);
    for (let k = 1; k < n; k++) {
      const cand = r.all[(i + dir * k + n * k) % n];
      if (!dormant(cand)) return S[cand];
    }
    return null;
  }
  const stamp = (s, m) => `<svg class="pc-stamp" viewBox="0 0 120 120" aria-hidden="true">
    <defs><path id="stamp-arc" d="M60 60 m-42 0 a42 42 0 1 1 84 0 a42 42 0 1 1 -84 0"/></defs>
    <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" stroke-width="2.5"/>
    <circle cx="60" cy="60" r="33" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text font-size="10.5" letter-spacing="2.2"><textPath href="#stamp-arc">${esc(`GEORINGS · ${m.name.toUpperCase()} · `.repeat(3).slice(0, 52))}</textPath></text>
    <text x="60" y="58" text-anchor="middle" class="stamp-num">No. ${s.number}</text>
    <text x="60" y="74" text-anchor="middle" class="stamp-date">${fmtMonth(s.added)}</text>
  </svg>`;

  // A spot built in more than one era reads as a timeline: the same place, year by year.
  const eraSort = (a, b) => (eraStart(a.era) ?? (a.era === 'live' ? 1e5 : 9e4)) - (eraStart(b.era) ?? (b.era === 'live' ? 1e5 : 9e4)) || a.number - b.number;
  function spotTimeline(sp, cur) {
    const list = sp.sites.map((x) => S[x]).sort(eraSort);
    return `<section class="listing shared"><h2>${esc(sp.name)} through time <span>${plural(list.length, 'site')} built here, oldest era first</span></h2>
<ol class="through-time">${list.map((x) => `<li${x === cur ? ' class="here"' : ''}><span class="tt-year">${esc(eraLabel(x.era))}</span><div>${x === cur
      ? `<b>${esc(x.title)}</b> <span class="you">you are here</span>`
      : `<a href="${stationHref(x)}">${esc(x.title)}</a>`}<small>by ${esc(x.author.name)}${x.scale ? ` · ${SCALE_ONE[x.scale].toLowerCase()}` : ''}</small></div></li>`).join('')}</ol></section>`;
  }

  function stationPage(s) {
    const m = M[s.metro];
    const h = s.hood;
    const color = R[s.rings[0]].color;
    const rides = s.lines.map((id) => {
      const r = R[id];
      const p = stepOnLine(r, s.slug, -1);
      const nx = stepOnLine(r, s.slug, 1);
      const where = (x) => (x && x.metro !== s.metro ? ` · ${esc(M[x.metro].name)}` : '');
      const hop = (x, cls, dir) => x && x !== s
        ? `<a class="ride-hop ${cls}" href="${stationHref(x)}"><span class="dir">${dir}${where(x)}</span><span class="stop">${esc(x.title)}</span></a>`
        : `<span class="ride-hop ${cls} off"><span class="dir">${dir}</span><span class="stop">End of the line</span></span>`;
      return `<li class="ride" style="--c:${r.color}">${hop(p, 'prev', '◀ Previous')}<a class="ride-line${r.kind === 'loop' ? ' loop' : ''}" href="/lines/${r.id}/#${s.slug}"><i></i>${esc(lineName(r))}</a>${hop(nx, 'next', 'Next stop ▶')}</li>`;
    }).join('');
    const sp = s.spot && spots[s.spot];
    const here = sp ? sp.sites.filter((x) => x !== s.slug).map((x) => S[x]) : [];
    const timeline = sp && new Set(sp.sites.map((x) => S[x].era)).size > 1;
    const nextDoor = m.sites.filter((x) => x !== s.slug && !here.includes(S[x])).map((x) => S[x])
      .map((x) => ({ x, d: haversine(s.place, x.place) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6);
    const filed = [
      ...crumbsOf(h).slice(1),
      ...s.rings.map((id) => nodes.find((n) => n.kind === 'ring' && n.ring.id === id)),
      ...nodes.filter((n) => (n.kind === 'tag' || n.kind === 'scale' || n.kind === 'era') && n.sites.has(s.slug)),
    ].filter(Boolean);
    const filedLinks = [];
    for (const n of filed) if (['hood', 'ring', 'tag', 'scale', 'era'].includes(n.kind)) filedLinks.push(crumbsOf(n).slice(1).map((c) => `<a href="${c.href}">${esc(c.name)}</a>`).join(' › '));
    const author = s.author.url ? `<a href="${esc(s.author.url)}" rel="noopener">${esc(s.author.name)}</a>` : esc(s.author.name);

    const body = `${trail(h, `No. ${s.number}`)}
<article class="station-page">
  <figure class="station-card" style="--c:${color}">
    <a class="pc-front" href="${esc(s.url)}">${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : ''}<div class="pc-greet"><small>Greetings from</small><strong>${esc(greeting(s))}</strong></div></a>
    ${stamp(s, m)}
  </figure>
  <div class="station-info">
    <p class="station-addr">Station No. ${s.number} · ${esc(h.name)} · ${esc(m.name)}${sp ? ` <span class="shared-tag">1 of ${sp.sites.length} at ${esc(sp.name)}</span>` : ''}</p>
    <h1>${esc(s.title)}</h1>
    <p class="station-desc">${esc(s.description)}</p>
    ${s.status === 'dormant' ? '<p class="warn">This site has looked offline lately, so the lines skip it until it comes back.</p>' : ''}
    <p class="station-actions"><a class="pill solid" href="${esc(s.url)}">Visit the site ↗</a>${s.place.body || s.place.world ? '' : `<a class="pill" href="/map/#${s.slug}">See it on the map</a>`}</p>
    <dl class="station-facts">
      <dt>Built by</dt><dd>${author}${s.claimed ? '' : ' <span class="unclaimed">listed by georings · <a href="/join/">is this yours?</a></span>'}</dd>
      <dt>Place</dt><dd>${esc(placeLine(s))}${s.rings.includes('home') ? ' <span class="unclaimed">· a home, shown at neighborhood level</span>' : ''}${s.fidelity === 'imagined' && !s.place.world ? ' <span class="unclaimed">· placed loosely, about 10 km</span>' : ''}</dd>
      ${s.scale ? `<dt>Size</dt><dd><a href="${bySize.href}${seg(SCALE_NAMES[s.scale])}/">${SCALE_ONE[s.scale]}</a></dd>` : ''}
      <dt>When</dt><dd><a href="${byEra.href}${seg(eraBucket(s.era, nowYear).name)}/">${esc(eraLabel(s.era))}</a>${s.era === 'live' ? ' <span class="unclaimed">· real-time data</span>' : ''}</dd>
      <dt>Opened</dt><dd>${fmtDate(s.added)}</dd>
      <dt>Filed under</dt><dd><ul class="filed">${filedLinks.map((l) => `<li>${l}</li>`).join('')}</ul></dd>
      ${s.tags.length ? `<dt>Tags</dt><dd class="tags">${s.tags.map((t) => `<a href="/search/?q=${encodeURIComponent(t)}">${esc(tagLabel(t))}</a>`).join('')}</dd>` : ''}
    </dl>
  </div>
</article>
${timeline ? spotTimeline(sp, s) : here.length ? `<section class="listing shared"><h2>Also built at ${esc(sp.name)} <span>${plural(sp.sites.length, 'site')} share this spot</span></h2>${entries(here)}</section>` : ''}
<section class="rides-wrap"><h2>Ride the lines from here</h2><ul class="rides">${rides}</ul></section>
${nextDoor.length ? `<section class="listing"><h2>Nearby stations <span>closest in ${esc(m.name)}</span></h2>${entries(nextDoor.map((n) => n.x), {})}</section>` : ''}`;
    write(`${s.address}/index.html`, page({
      title: `${s.title} · No. ${s.number} ${h.name} · georings`,
      description: s.description,
      body,
      head: `<link rel="canonical" href="${esc(config.siteUrl)}/${esc(s.address)}/">`,
    }));
  }

  // ---- line timetables: /lines/aviation/ -------------------------------------------------
  function linePage(r) {
    const groups = [];
    for (const slug of r.all) {
      const s = S[slug];
      if (!groups.length || groups[groups.length - 1].m !== s.metro) groups.push({ m: s.metro, list: [] });
      groups[groups.length - 1].list.push(s);
    }
    const n = r.kind === 'type' ? nodes.find((x) => x.kind === 'ring' && x.ring === r) : M[r.metro].node;
    const body = `${trail(n, lineName(r))}
<header class="cat-head"><h1><span class="line-bullet${r.kind === 'loop' ? ' loop' : ''}" style="--c:${r.color}"></span>${esc(lineName(r))}</h1><span class="count">${plural(r.all.length, 'stop')}${r.kind === 'type' ? ` in ${plural(new Set(groups.map((g) => g.m)).size, 'city', 'cities')}` : ''}</span></header>
<p class="blurb">${esc(r.blurb || '')} The line runs as a loop: after the last stop it starts again at the top.</p>
<p class="line-actions"><a href="/map/?line=${r.id}">Ride it on the map →</a><a href="/r/${r.id}/random/">Random stop on this line</a></p>
<ol class="timetable${r.kind === 'loop' ? ' loop' : ''}" style="--c:${r.color}">
${groups.map((g) => `<li class="tt-city" id="${g.m}"><h2><a href="${M[g.m].node.href}">${esc(M[g.m].name)}</a> <span>${plural(g.list.length, 'stop')}</span></h2>
<ol>${g.list.map((s) => `<li id="${s.slug}" class="${s.rings.length > 1 ? 'xfer' : ''}${s.status === 'dormant' ? ' dormant' : ''}"><a href="${stationHref(s)}">${esc(s.title)}</a><span>${esc(s.place.name)}</span>${s.rings.length > 1 ? dots(s) : ''}</li>`).join('')}</ol></li>`).join('\n')}
</ol>`;
    write(`lines/${r.id}/index.html`, page({ title: `${lineName(r)} · georings`, body }));
  }

  // ---- What's New ------------------------------------------------------------------------
  function newPage() {
    const list = newest(sites).slice(0, 120);
    const byDay = [];
    for (const s of list) {
      if (!byDay.length || byDay[byDay.length - 1].d !== s.added) byDay.push({ d: s.added, list: [] });
      byDay[byDay.length - 1].list.push(s);
    }
    const body = `${trail(top, "What's New")}
<header class="cat-head"><h1>What's New</h1><span class="count">the latest ${list.length} stations</span></header>
${byDay.map((g) => `<section class="listing"><h2>${fmtDate(g.d)} <span>${plural(g.list.length, 'new station')}</span></h2>${entries(g.list)}</section>`).join('\n')}`;
    write('new/index.html', page({ title: "What's New · georings", body, current: '/new/' }));
  }

  // ---- front page ------------------------------------------------------------------------
  function homePage() {
    const block = (n, subs) => `<li><h3><a href="${n.href}">${esc(n.name)}</a> <span class="n">(${n.sites.size})</span></h3><p>${subs
      .slice(0, 5).map((c) => `<a href="${c.href}">${esc(c.name)}</a>`).join(', ')}${subs.length > 5 ? ', <a class="more" href="' + n.href + '">more…</a>' : ''}</p></li>`;
    const ringBlocks = topics.children.map((n) => {
      const subs = n.children.length ? n.children : [];
      const swatch = n.ring ? `<i class="sw" style="--c:${n.ring.color}"></i>` : '<i class="sw bw"></i>';
      return block(n, subs).replace('<h3>', `<h3>${swatch}`);
    }).join('');
    // Continents tease their countries, then their biggest cities.
    const metroNodes = (n) => (n.kind === 'metro' ? [n] : n.children.flatMap(metroNodes));
    const regionBlocks = regional.children.map((cont) => block(cont, [
      ...cont.children,
      ...metroNodes(cont).sort((a, b) => b.sites.size - a.sites.size),
    ])).join('');
    const cities = [...metros].sort((a, b) => b.sites.length - a.sites.length || a.name.localeCompare(b.name));
    const fresh = newest(sites).slice(0, 8);
    const body = `<section class="hero">
  <h1>The directory of places people build.</h1>
  <p>Flight trackers over the airport. Your childhood bedroom. The park down the street, or your hometown in 1980, rebuilt in the browser. <b>${plural(total, 'station')}</b> in <b>${plural(metros.length, 'city', 'cities')}</b> on <b>${typeRings.length} lines</b>, filed by where and what. Every site is a station, with its own address, its lines and its neighbors.</p>
  <form class="search big" action="/search/" role="search"><input name="q" type="search" placeholder="Try “aviation”, “Westchester” or “harbor”" aria-label="Search the directory"><button type="submit">Search</button></form>
</section>
<div class="front">
  <div class="front-main">
    <section class="front-cats"><h2><a href="${topics.href}">Topics</a></h2><ul>${ringBlocks}</ul></section>
    <section class="front-cats"><h2><a href="${regional.href}">Regional</a></h2><ul>${regionBlocks}</ul></section>
    <div class="front-pair">
      <section class="front-strip"><h2><a href="${bySize.href}">By Size</a></h2><ol class="size-steps">${bySize.children.map((c) => `<li><a href="${c.href}">${esc(c.name)}</a><span>${c.sites.size}</span></li>`).join('')}</ol></section>
      <section class="front-strip"><h2><a href="${byEra.href}">By Era</a></h2><ol class="era-steps">${byEra.children.map((c) => `<li><a href="${c.href}">${esc(c.name)}</a><span>${c.sites.size}</span></li>`).join('')}</ol></section>
    </div>
  </div>
  <aside class="front-side">
    <a class="map-card" href="/map/"><span class="stripes">${typeRings.map((r) => `<i style="--c:${r.color}"></i>`).join('')}</span><b>Open the transit map</b><small>Every site is a station. Pick a line and ride it, stop to stop.</small></a>
    <section class="side-list"><h2>What's New <a href="/new/">all</a></h2><ol>${fresh.map((s) => `<li><a href="${stationHref(s)}">${esc(s.title)}</a><span>${esc(s.place.name)} · ${fmtDate(s.added)}</span></li>`).join('')}</ol></section>
    <section class="side-list"><h2>Cities</h2><ol class="cities">${cities.map((m) => `<li><a href="${m.node.href}">${esc(m.name)}</a><span>${m.sites.length}</span></li>`).join('')}</ol></section>
    <a class="pill random" href="/random/">Take me somewhere random ↗</a>
  </aside>
</div>`;
    write('index.html', page({
      title: 'georings: the directory of places people build',
      description: 'A web directory and transit map of the little worlds people build about the places they live.',
      body, current: '/',
    }));
  }

  // ---- search ------------------------------------------------------------------------------
  function searchPage() {
    const body = `<div id="results" class="results"><p class="blurb">Searching…</p></div>
<noscript><p>Search needs JavaScript. You can <a href="/">browse the directory</a> instead.</p></noscript>`;
    write('search/index.html', page({ title: 'Search · georings', body, robots: 'noindex', head: '<script type="module" src="/search.js"></script>' }));
    const index = {
      rings: Object.fromEntries(rings.map((r) => [r.id, [lineName(r), r.color, r.kind]])),
      metros: Object.fromEntries(metros.map((m) => [m.id, m.name])),
      cats: nodes.filter((n) => n.parent && n.sites.size).map((n) => [n.name, crumbsOf(n).slice(1, -1).map((c) => c.name).join(' › '), n.href, n.sites.size]),
      sites: sites.map((s) => ({
        t: s.title, d: s.description, a: s.address, p: s.place.name, h: s.hood.name, m: s.metro, r: s.region || [s.place.region, s.place.country].filter(Boolean).join(' '),
        l: s.lines, g: s.tags.map(tagLabel), e: historical(s) ? `${eraLabel(s.era)} ${eraBucket(s.era, nowYear).name}` : eraLabel(s.era), z: s.scale ? `${SCALE_ONE[s.scale]} ${SCALE_NAMES[s.scale]}` : '', y: s.era, by: s.author.name, u: s.url, n: isNew(s) ? 1 : 0, x: s.status === 'dormant' ? 1 : 0, f: s.fidelity === 'imagined' ? 1 : 0,
      })),
    };
    write('data/search.json', JSON.stringify(index));
  }

  // ---- closed and moved stations ------------------------------------------------------------
  // A closed station's address never goes to anyone else. A moved one forwards to its new home.
  function closedPages() {
    const live = new Set(sites.map((s) => s.address));
    for (const c of closed) {
      if (live.has(c.address)) continue;
      if (c.to) {
        const url = `/${c.to}/`;
        write(`${c.address}/index.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<title>Station moved · georings</title><link rel="canonical" href="${esc(url)}"><meta http-equiv="refresh" content="0; url=${esc(url)}">
<script>location.replace(${JSON.stringify(url)} + location.search + location.hash)</script></head>
<body><p>This station has moved to <a href="${esc(url)}">${DOMAIN}/${esc(c.to)}</a>.</p></body></html>\n`);
        continue;
      }
      const [mp, hp] = c.address.split('/');
      const metro = metros.find((m) => m.path === mp);
      const hood = hoods.find((h) => h.href === `/${mp}/${hp}/`);
      const body = `<nav class="trail" aria-label="You are here"><a href="/">Top</a><span class="sep">›</span>${metro ? `<a href="${metro.node.href}">${esc(metro.name)}</a><span class="sep">›</span>` : ''}${hood ? `<a href="${hood.href}">${esc(hood.name)}</a><span class="sep">›</span>` : ''}<b>No. ${c.number}</b></nav>
<section class="closed-station">
  <p class="station-addr">Station No. ${c.number}</p>
  <h1>This station has closed.</h1>
  <p class="blurb">Its owner closed it${c.closed ? ` on ${fmtDate(c.closed)}` : ''}. The number stays retired, so this address will never point anywhere else.</p>
  <p class="station-actions">${hood ? `<a class="pill solid" href="${hood.href}">Other stations in ${esc(hood.name)}</a>` : metro ? `<a class="pill solid" href="${metro.node.href}">Other stations in ${esc(metro.name)}</a>` : ''}<a class="pill" href="/random/">Somewhere random ↗</a></p>
</section>`;
      write(`${c.address}/index.html`, page({ title: `Station No. ${c.number} has closed · georings`, body, robots: 'noindex' }));
    }
  }

  // ---- write everything --------------------------------------------------------------------
  for (const n of nodes) {
    if (n === top) continue;
    if (n.kind === 'metro') metroPage(n);
    else if (n.kind === 'hood') hoodPage(n);
    else categoryPage(n);
  }
  for (const s of sites) stationPage(s);
  for (const r of rings) linePage(r);
  closedPages();
  newPage();
  homePage();
  searchPage();
  return { categories: nodes.length - 1, stations: sites.length };
}
