// The data model: validation, slugs, addresses, metros, spots, eras and line routing.
// Pure functions with no Node imports, shared by the build (scripts/) and the Worker (worker/).

// An edit key is never stored, only its SHA-256: "sha256:<64 hex>". Safe to publish; the key is 256 random bits.
export const EDIT_KEY_RE = /^sha256:[0-9a-f]{64}$/;
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TAG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function slugify(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
}

/** Canonical form of a site URL: https only, lowercase host, no hash, no bare trailing slash. */
export function normalizeUrl(u) {
  const x = new URL(String(u).trim());
  if (x.protocol !== 'https:') throw new Error('URL must start with https://');
  if (x.username || x.password) throw new Error('URL must not contain credentials');
  x.hash = '';
  let s = x.toString();
  if (x.pathname === '/' && !x.search) s = s.replace(/\/$/, '');
  return s;
}

const SITE_KEYS = new Set([
  '$schema', 'slug', 'url', 'title', 'description', 'place', 'rings', 'tags',
  'author', 'claimed', 'badge', 'source', 'added', 'image', 'address', 'scale', 'era', 'editKey', 'fidelity',
]);

// How much of the world a site models, smallest first.
export const SCALES = ['room', 'building', 'grounds', 'neighborhood', 'city', 'region'];
// When it is: "live" (real-time data), "present" (today, not live), a year "1980" or a range "1975-1985".
// Years before year 1 end in BC: "48BC", "300BC-48BC", "27BC-14".
export const ERA_RE = /^(live|present|\d{1,4}(?:BC)?(?:-\d{1,4}(?:BC)?)?)$/;
/** A year token as a number on one timeline: "48BC" is -48, "1980" is 1980. */
export const yearOf = (t) => (/BC$/.test(t) ? -parseInt(t, 10) : parseInt(t, 10));
// How true to life it is. "real" (the default): a real place, placed where it is. "imagined": a place someone
// invented, with its own name. Either set in a real region (Vice City, set in Florida), placed loosely at about
// 10 km and never folded into a real city; or in a world of its own (place.world), with no spot on Earth at all.
export const FIDELITIES = ['real', 'imagined'];
export const isImagined = (site) => site.fidelity === 'imagined';
// Real places that aren't on Earth. Coordinates are on that body; they never share a map, metro or spot with Earth.
export const BODIES = { moon: 'The Moon', mars: 'Mars' };
// Which world a place is on: Earth, a real body, or an imagined world. Places on different worlds are never near.
export const bodyOf = (p) => p?.body || (p?.world ? `world:${p.world.toLowerCase()}` : 'earth');
// Places in an imagined world may have no coordinates; they sit at 0, 0 of their own world.
export const latOf = (p) => p.lat ?? 0;
export const lonOf = (p) => p.lon ?? 0;
// Sites on these lines are someone's home: coordinates are kept to 2 decimals (about 1 km).
export const PRIVATE_RINGS = ['home'];
export const isPrivate = (site) => (site.rings || []).some((r) => PRIVATE_RINGS.includes(r));
const decimals = (n) => (String(n).split('.')[1] || '').length;
const PLACE_KEYS = new Set(['name', 'region', 'country', 'lat', 'lon', 'body', 'world']);

const str = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.length <= max;

/** Returns a list of human-readable problems with one site entry. */
export function validateSite(site, ringIds) {
  const e = [];
  for (const k of Object.keys(site)) if (!SITE_KEYS.has(k)) e.push(`unknown field "${k}"`);

  if (!SLUG_RE.test(site.slug || '') || site.slug.length > 48) e.push('slug must be lowercase words joined by dashes');

  try {
    if (normalizeUrl(site.url) !== site.url) e.push(`url should be written as ${normalizeUrl(site.url)}`);
  } catch (err) {
    e.push(`url: ${err.message}`);
  }
  if (!str(site.title, 1, 60)) e.push('title is required, at most 60 characters');
  if (!str(site.description, 1, 200)) e.push('description is required, at most 200 characters');

  const p = site.place;
  if (!p || typeof p !== 'object') e.push('place is required');
  else {
    for (const k of Object.keys(p)) if (!PLACE_KEYS.has(k)) e.push(`unknown place field "${k}"`);
    if (!str(p.name, 1, 80)) e.push('place.name is required, at most 80 characters');
    if (p.region !== undefined && !str(p.region, 1, 60)) e.push('place.region must be at most 60 characters');
    if (p.country !== undefined && !/^[A-Z]{2}$/.test(p.country)) e.push('place.country must be a 2-letter code like US');
    const unpinned = p.world !== undefined && p.lat === undefined && p.lon === undefined; // an imagined world needs no coordinates
    if (!unpinned && (typeof p.lat !== 'number' || p.lat < -90 || p.lat > 90)) e.push('place.lat must be a number between -90 and 90');
    if (!unpinned && (typeof p.lon !== 'number' || p.lon < -180 || p.lon > 180)) e.push('place.lon must be a number between -180 and 180');
    if (p.world !== undefined) {
      if (!str(p.world, 1, 40)) e.push('place.world must be a name, at most 40 characters');
      if (site.fidelity !== 'imagined') e.push('place.world is only for imagined places');
      if (p.body !== undefined || p.country !== undefined) e.push('a place in an imagined world has no body or country');
    }
    if (p.body !== undefined && !BODIES[p.body]) e.push(`place.body must be one of ${Object.keys(BODIES).join(', ')} (leave it out for Earth)`);
    if (p.body !== undefined && p.country !== undefined) e.push('place.country is only for places on Earth');
  }

  if (!Array.isArray(site.rings) || site.rings.length < 1 || site.rings.length > 3) e.push('rings must list 1 to 3 rings');
  else {
    for (const r of site.rings) if (!ringIds.includes(r)) e.push(`unknown ring "${r}"`);
    if (new Set(site.rings).size !== site.rings.length) e.push('rings contains duplicates');
  }

  if (site.tags !== undefined) {
    if (!Array.isArray(site.tags) || site.tags.length > 8) e.push('tags must be a list of at most 8');
    else for (const t of site.tags) if (!TAG_RE.test(t)) e.push(`tag "${t}" must be lowercase letters, digits or dashes`);
  }

  if (!site.author || !str(site.author.name, 1, 60)) e.push('author.name is required, at most 60 characters');
  else if (site.author.url !== undefined) {
    try {
      normalizeUrl(site.author.url);
    } catch (err) {
      e.push(`author.url: ${err.message}`);
    }
  }

  if (typeof site.claimed !== 'boolean') e.push('claimed must be true or false');
  if (site.badge !== undefined && typeof site.badge !== 'boolean') e.push('badge must be true or false');
  if (site.source !== undefined && !str(site.source, 1, 60)) e.push('source must be at most 60 characters');
  if (!DATE_RE.test(site.added || '')) e.push('added must be a date like 2026-12-27');
  if (site.scale !== undefined && !SCALES.includes(site.scale)) e.push(`scale must be one of ${SCALES.join(', ')}`);
  if (site.era !== undefined) {
    if (!ERA_RE.test(site.era)) e.push('era must be live, present, a year like 1980 or a range like 1975-1985');
    else if (/-/.test(site.era) && yearOf(site.era.split('-')[0]) > yearOf(site.era.split('-')[1])) e.push('era range must run from earlier to later');
  }
  if (site.fidelity !== undefined && !FIDELITIES.includes(site.fidelity)) e.push(`fidelity must be one of ${FIDELITIES.join(', ')}`);
  if (p && isImagined(site) && p.lat !== undefined && (decimals(p.lat) > 1 || decimals(p.lon) > 1)) e.push('imagined places keep coordinates to 1 decimal (about 10 km): they are set in a region, not at a spot');
  if (p && isPrivate(site) && (decimals(p.lat) > 2 || decimals(p.lon) > 2)) e.push('home sites keep coordinates to 2 decimals (about 1 km), for privacy');
  if (site.address !== undefined && !ADDRESS_RE.test(site.address)) e.push('address must look like LosAngeles/Westchester/1042');
  if (site.editKey !== undefined && !EDIT_KEY_RE.test(site.editKey)) e.push('editKey must be sha256: followed by 64 hex digits');
  if (site.image !== undefined) {
    try {
      normalizeUrl(site.image);
    } catch (err) {
      e.push(`image: ${err.message}`);
    }
  }
  return e;
}

/** Validates every site plus cross-site rules. Returns [{slug, errors}] for sites with problems. */
export function validateAll(sites, rings, closed = []) {
  const ringIds = rings.map((r) => r.id);
  const out = [];
  const seen = new Map();
  for (const c of closed) if (!c.to) seen.set('#' + c.number, `closed station ${c.address}`);
  for (const s of sites) {
    const errors = validateSite(s, ringIds);
    const prior = seen.get(s.url);
    if (prior) errors.push(`same url as ${prior}`);
    else seen.set(s.url, s.slug);
    const num = s.address && ADDRESS_RE.test(s.address) ? s.address.split('/')[2] : null;
    if (num) {
      if (seen.has('#' + num)) errors.push(`station number ${num} is already taken by ${seen.get('#' + num)}`);
      else seen.set('#' + num, s.slug);
    }
    if (errors.length) out.push({ slug: s.slug, errors });
  }
  return out;
}

export const isDormant = (health, slug, threshold) => (health[slug]?.failures || 0) >= threshold;

export function haversine(a, b) {
  // Different worlds are never near each other. Big but finite, so tours and sorts stay well-behaved.
  if (bodyOf(a) !== bodyOf(b)) return 1e6;
  a = { lat: latOf(a), lon: lonOf(a) };
  b = { lat: latOf(b), lon: lonOf(b) };
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Orders places into a closed route (nearest neighbour, then 2-opt), so "next" is usually
 * somewhere nearby and a line tours a region before moving on. Starts at the westernmost
 * place and heads toward its closer neighbour. Deterministic for a given input.
 */
export function tour(items, pos = (s) => s.place) {
  const sorted = [...items].sort((a, b) => (a.slug || a.id).localeCompare(b.slug || b.id));
  const n = sorted.length;
  if (n <= 2) return sorted.sort((a, b) => pos(a).lon - pos(b).lon);
  const P = sorted.map(pos);
  const D = P.map((a) => P.map((b) => haversine(a, b)));
  let start = 0;
  for (let i = 1; i < n; i++) if (P[i].lon < P[start].lon) start = i;
  const used = new Array(n).fill(false);
  const t = [start];
  used[start] = true;
  for (let k = 1; k < n; k++) {
    const last = t[t.length - 1];
    let best = -1;
    for (let j = 0; j < n; j++) if (!used[j] && (best < 0 || D[last][j] < D[last][best])) best = j;
    t.push(best);
    used[best] = true;
  }
  for (let pass = 0, improved = true; improved && pass < 60; pass++) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const a = t[i], b = t[i + 1], c = t[j], d = t[(j + 1) % n];
        if (D[a][c] + D[b][d] < D[a][b] + D[c][d] - 1e-9) {
          for (let x = i + 1, y = j; x < y; x++, y--) [t[x], t[y]] = [t[y], t[x]];
          improved = true;
        }
      }
    }
  }
  const at = t.indexOf(start);
  let r = [...t.slice(at), ...t.slice(0, at)];
  if (D[r[0]][r[n - 1]] < D[r[0]][r[1]]) r = [r[0], ...r.slice(1).reverse()];
  return r.map((i) => sorted[i]);
}

/**
 * Puts every site in a metro: the nearest curated metro (metros.json) within its radius,
 * otherwise an automatic cluster of sites within 60 km, named after its first site's place.
 */
export function assignMetros(sites, curated) {
  const metros = curated.map((m) => ({ ...m, sites: [] }));
  const auto = [];
  for (const s of [...sites].sort((a, b) => a.slug.localeCompare(b.slug))) {
    let best = null;
    let bd = Infinity;
    for (const m of isImagined(s) ? [] : metros) {
      const d = haversine(s.place, m);
      if (d <= m.radiusKm && d < bd) { best = m; bd = d; }
    }
    if (isImagined(s)) {
      // An imagined place is its own city, never folded into a real one: Vice City stays Vice City, even beside Miami.
      // In a world of its own, the world is the city: Aetheria/Skyport/1050.
      const name = s.place.world || s.place.name;
      const id = `${s.place.world ? 'world' : 'imagined'}-${slugify(name)}`;
      best = auto.find((m) => m.id === id);
      if (!best) {
        let path = camel(name);
        while (metros.some((m) => metroPath(m) === path) || auto.some((m) => m.path === path)) path += 'Imagined';
        auto.push((best = { id, name, path, code: (name.match(/\b[A-Z]/g) || [name[0]]).join('').slice(0, 3).toUpperCase(), lat: latOf(s.place), lon: lonOf(s.place), sites: [], auto: true, imagined: true, ...(s.place.world && { world: s.place.world }) }));
      }
    }
    if (!best && s.place.body) {
      // Off Earth, the whole body is one metro: Mars/JezeroCrater/1042.
      const id = s.place.body;
      best = auto.find((m) => m.id === id);
      if (!best) auto.push((best = { id, name: BODIES[id], path: camel(id), code: id.slice(0, 3).toUpperCase(), lat: s.place.lat, lon: s.place.lon, body: id, sites: [], auto: true }));
    }
    if (!best) {
      best = auto.find((m) => !m.body && !m.imagined && haversine(s.place, m) <= 60);
      if (!best) {
        const name = s.place.name;
        best = { id: slugify(name), name, code: (name.match(/\b[A-Z]/g) || [name[0]]).join('').slice(0, 3).toUpperCase(), lat: s.place.lat, lon: s.place.lon, sites: [], auto: true };
        while (metros.some((m) => m.id === best.id) || auto.some((m) => m.id === best.id)) best.id += '-x';
        auto.push(best);
      }
    }
    best.sites.push(s.slug);
  }
  return [...metros, ...auto].filter((m) => m.sites.length);
}

/** Member numbers (#001, #002…) by date added, then slug. Stable as long as entries aren't backdated. */
export function memberNumbers(sites) {
  const sorted = [...sites].sort((a, b) => a.added.localeCompare(b.added) || a.slug.localeCompare(b.slug));
  return Object.fromEntries(sorted.map((s, i) => [s.slug, i + 1]));
}

/**
 * An open path through items: starts at the item nearest `from`, then nearest neighbour,
 * then 2-opt with the far end pulled toward `to`. Used for a line's run through one metro.
 */
export function openPath(items, from, to) {
  const sorted = [...items].sort((a, b) => a.slug.localeCompare(b.slug));
  const n = sorted.length;
  if (n <= 1) return sorted;
  const P = sorted.map((s) => s.place);
  const d = (i, j) => (j === n ? (to ? haversine(P[i], to) : 0) : haversine(P[i], P[j]));
  let start = 0;
  for (let i = 1; i < n; i++) if (haversine(P[i], from) < haversine(P[start], from)) start = i;
  const used = new Array(n).fill(false);
  const t = [start];
  used[start] = true;
  for (let k = 1; k < n; k++) {
    const last = t[t.length - 1];
    let best = -1;
    for (let j = 0; j < n; j++) if (!used[j] && (best < 0 || d(last, j) < d(last, best))) best = j;
    t.push(best);
    used[best] = true;
  }
  t.push(n); // virtual end point
  for (let pass = 0, improved = true; improved && pass < 60; pass++) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 2; j < n; j++) {
        const a = t[i], b = t[i + 1], c = t[j], e = t[j + 1];
        const dd = (x, y) => (y === n ? d(x, n) : x === n ? d(y, n) : d(x, y));
        if (dd(a, c) + dd(b, e) < dd(a, b) + dd(c, e) - 1e-9) {
          for (let x = i + 1, y = j; x < y; x++, y--) [t[x], t[y]] = [t[y], t[x]];
          improved = true;
        }
      }
    }
  }
  return t.slice(0, n).map((i) => sorted[i]);
}

/**
 * A type line's full route: metros in tour order, and one tidy run through each metro that
 * enters from the previous metro and leaves toward the next. One entry and one exit per city.
 */
export function routeLine(members, metroOf, metrosById) {
  const groups = new Map();
  for (const s of members) {
    const id = metroOf[s.slug];
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(s);
  }
  if (groups.size === 1) return tour(members);
  const order = tour([...groups.keys()].map((id) => ({ slug: id, place: metrosById[id] })));
  return order.flatMap((m, i) => {
    const prev = order[(i - 1 + order.length) % order.length].place;
    const next = order[(i + 1) % order.length].place;
    return openPath(groups.get(m.slug), prev, next);
  });
}

// ---- addresses: georings.net/<Metro>/<Neighborhood>/<station number> -------------------------------
// Every site is a station with a permanent address, GeoCities-style. The address is written into the site's
// JSON when it joins and never recomputed, so the URL survives moves and re-clustering.
export const ADDRESS_RE = /^([A-Z][A-Za-z0-9]{1,39})\/([A-Z][A-Za-z0-9]{1,39})\/([1-9]\d{3,5})$/;
export const FIRST_STATION = 1001;

/** "Marina del Rey" -> "MarinaDelRey", "O'Hare" -> "OHare". */
export function camel(s) {
  const c = String(s)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('')
    .slice(0, 40);
  return /^[A-Z]/.test(c) ? c : c ? `No${c}`.slice(0, 40) : '';
}
/** "FortSnelling" -> "Fort Snelling" */
export const decamel = (s) => s.replace(/([a-z])([A-Z0-9])/g, '$1 $2');

export const metroPath = (m) => m.path || camel(m.name);
export function hoodPath(name, mpath) {
  const h = camel(name);
  return !h || h === mpath ? 'Central' : h;
}
export const stationNumber = (s) => Number(s.address.split('/')[2]);
/** The next unused station number. Closed stations keep theirs forever, so it's never reused. */
export function nextStationNumber(sites, closed = []) {
  return Math.max(FIRST_STATION - 1, ...sites.filter((s) => s.address).map(stationNumber), ...closed.map((c) => c.number)) + 1;
}

/**
 * Where a station goes: "<Metro>/<Neighborhood>". The metro comes from clustering; the
 * neighborhood from what the owner typed, else from whoever already built that spot, else
 * from the place name. `site` must have a slug and a place; `sites` are all the others.
 */
export function addressPrefix(site, sites, metros, hoodName = '') {
  const all = [...sites.filter((s) => s.slug !== site.slug), site];
  const clustered = assignMetros(all, metros);
  const metroOf = {};
  for (const m of clustered) for (const s of m.sites) metroOf[s] = m;
  const mp = metroPath(metroOf[site.slug]);
  const spot = Object.values(assignSpots(all, Object.fromEntries(Object.entries(metroOf).map(([k, v]) => [k, v.id])))).find((sp) => sp.sites.includes(site.slug));
  const neighbor = spot && all.find((s) => s.slug !== site.slug && spot.sites.includes(s.slug) && s.address && s.address.startsWith(mp + '/'));
  const hood = hoodName ? hoodPath(hoodName, mp) : neighbor ? neighbor.address.split('/')[1] : hoodPath(site.place.name, mp);
  return `${mp}/${hood}`;
}

/**
 * Gives sites without an address one (in join order, after the highest station number in use).
 * Returns the slugs it assigned. Real sites get theirs when they open; this covers demo data.
 */
export function assignAddresses(sites, metroPathOf, closed = []) {
  let n = nextStationNumber(sites, closed);
  const missing = sites.filter((s) => !s.address).sort((a, b) => a.added.localeCompare(b.added) || a.slug.localeCompare(b.slug));
  for (const s of missing) {
    const mp = metroPathOf(s.slug);
    s.address = `${mp}/${hoodPath(s.place.name, mp)}/${n++}`;
  }
  return missing.map((s) => s.slug);
}

// ---- spots: several sites about the same place -------------------------------------------
// LAX, "Los Angeles", the Embarcadero: lots of people build the same place. Sites in one metro
// that name the same place, or sit within SPOT_KM of each other, share a spot. The map draws a
// spot as one station; the directory lists everyone who built there.
export const SPOT_KM = 0.35;
const placeKey = (s) => s.place.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

export function assignSpots(sites, metroOf) {
  const parent = new Map(sites.map((s) => [s.slug, s.slug]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const byMetro = new Map();
  for (const s of sites) {
    const m = metroOf[s.slug];
    if (!byMetro.has(m)) byMetro.set(m, []);
    byMetro.get(m).push(s);
  }
  for (const list of byMetro.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      // Without coordinates (an imagined world), only the same place name makes a spot.
      const pinned = a.place.lat !== undefined && b.place.lat !== undefined;
      if (placeKey(a) === placeKey(b) || (pinned && haversine(a.place, b.place) <= SPOT_KM)) parent.set(find(a.slug), find(b.slug));
    }
  }
  const groups = new Map();
  for (const s of [...sites].sort((a, b) => a.added.localeCompare(b.added) || a.slug.localeCompare(b.slug))) {
    const r = find(s.slug);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(s);
  }
  const spots = {};
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const counts = new Map();
    for (const s of list) counts.set(s.place.name, (counts.get(s.place.name) || 0) + 1);
    const name = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    let id = `spot-${metroOf[list[0].slug]}-${slugify(name) || 'x'}`;
    while (spots[id]) id += '-x';
    spots[id] = {
      id, name, metro: metroOf[list[0].slug],
      lat: list.reduce((a, s) => a + latOf(s.place), 0) / list.length,
      lon: list.reduce((a, s) => a + lonOf(s.place), 0) / list.length,
      sites: list.map((s) => s.slug),
    };
  }
  return spots;
}

// ---- eras --------------------------------------------------------------------------------
export const eraStart = (era) => (/^\d/.test(era || '') ? yearOf(era.split('-')[0]) : null);
export function eraLabel(era) {
  if (!era || era === 'present') return 'Present day';
  if (era === 'live') return 'Live';
  // Small AD years get their AD ("AD 79"); big ones don't need it ("1448").
  const [a, b] = era.split('-').map((t) => (/BC$/.test(t) ? t.replace(/BC$/, ' BC') : +t < 1000 ? `AD ${t}` : t));
  // "300 BC–48 BC" reads better as "300–48 BC"; "27 BC–14" needs its AD to be clear.
  if (b === undefined) return a;
  if (a.endsWith(' BC') && b.endsWith(' BC')) return `${a.slice(0, -3)}–${b}`;
  if (a.endsWith(' BC')) return `${a}–${b.startsWith('AD') ? b : `AD ${b}`}`;
  return `${a}–${b}`;
}
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/** The directory bucket an era is filed under, with a sort key (live first, then newest to oldest). */
export function eraBucket(era, nowYear) {
  const y = eraStart(era);
  if (y === null) return era === 'live' ? { name: 'Live', order: 0 } : { name: 'Present Day', order: 1 };
  if (y > nowYear) return { name: 'The Future', order: 2 };
  if (y >= 1900) { const d = Math.floor(y / 10) * 10; return { name: `${d}s`, order: 10 + (3000 - d) }; }
  if (y > 0) {
    const c = Math.floor((y - 1) / 100) + 1;
    return { name: `${ordinal(c)} Century`, order: 5000 + (100 - c) };
  }
  if (y < -1000) return { name: 'Before 1000 BC', order: 7000 };
  const c = Math.floor((-y - 1) / 100) + 1;
  return { name: `${ordinal(c)} Century BC`, order: 6000 + c };
}
