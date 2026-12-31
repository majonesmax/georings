// The registry: every write to the directory goes through here, one at a time.
//
// The git repo is the database. Each operation reads the branch, works out the change, and
// commits it with a compare-and-swap on the branch ref; if anything else committed in between
// (another write, a thumbnail run, a maintainer), it re-reads and tries again. Station numbers
// come from a counter that only goes up, so they're never handed out twice or reused.
//
// What we keep about people: nothing. No accounts, no emails, no IP addresses. An edit key
// is 256 random bits shown once; only its SHA-256 is stored, in the station's own file.
import {
  validateSite, normalizeUrl, slugify, SCALES, ERA_RE, BODIES, isPrivate, addressPrefix, nextStationNumber,
  stationNumber, ADDRESS_RE,
} from '../../scripts/lib/model.mjs';
import { randomKey, keyHash, sameString, sha256hex } from './crypto.mjs';
import { Conflict } from './github.mjs';

export class UserError extends Error {
  constructor(errors, status = 400) {
    super(Array.isArray(errors) ? errors.join('; ') : errors);
    this.errors = Array.isArray(errors) ? errors : [errors];
    this.status = status;
  }
}

const SITE_RE = /^sites\/([a-z0-9-]+)\.json$/;
const CLOSED_PATH = 'data/closed.json';
const VERIFY_TTL = 60 * 60 * 1000;
const LIMITS = { submit: [6, 3600e3], edit: [40, 3600e3], verify: [12, 3600e3], report: [6, 3600e3] };
const FIELD_ORDER = ['$schema', 'url', 'title', 'description', 'place', 'fidelity', 'rings', 'scale', 'era', 'tags', 'author',
  'claimed', 'badge', 'source', 'image', 'address', 'added', 'editKey'];

const today = (now) => now.toISOString().slice(0, 10);
const domainOf = (u) => new URL(u).hostname.replace(/^www\./, '');
const ordered = (site) => Object.fromEntries(FIELD_ORDER.filter((k) => site[k] !== undefined).map((k) => [k, site[k]]));
const fileOf = (site) => JSON.stringify({ $schema: '../schema/site.schema.json', ...ordered(site) }, null, 2) + '\n';

export class Registry {
  /**
   * storage: { get, put, delete } (a Durable Object's storage, or a Map-backed fake)
   * github: a GitHub instance; rings, metros: the repo's rings.json and metros.json
   * fetchSite(url) -> Response-like; now() -> Date
   */
  constructor({ storage, github, rings, metros, siteUrl, fetchSite, now = () => new Date() }) {
    Object.assign(this, { storage, github, rings, metros, siteUrl: siteUrl.replace(/\/$/, ''), fetchSite, now });
    this.ringIds = rings.map((r) => r.id);
    this.snap = { head: null, tree: null, sites: new Map(), closed: { sha: null, list: [] }, paths: new Set() };
    this.queue = Promise.resolve();
    this.hits = new Map();
    this.salt = randomKey(16); // in memory only: rate limits can't be linked to anyone later
  }

  // ---- entry point --------------------------------------------------------------------------
  /** Runs one operation. Operations are queued, so only one write is ever in flight. */
  call(op, args = {}, ip = '') {
    const handlers = {
      submit: () => this.submit(args),
      edit: () => this.edit(args),
      close: () => this.close(args),
      rekey: () => this.rekey(args),
      'verify-start': () => this.verifyStart(args),
      'verify-check': () => this.verifyCheck(args),
      report: () => this.report(args),
    };
    if (!handlers[op]) return Promise.reject(new UserError('Unknown operation', 404));
    const limitKey = { submit: 'submit', report: 'report', 'verify-start': 'verify', 'verify-check': 'verify' }[op] || 'edit';
    const run = async () => {
      await this.limit(limitKey, ip);
      return handlers[op]();
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async limit(kind, ip) {
    if (!ip) return;
    const [max, windowMs] = LIMITS[kind];
    const id = `${kind}:${await sha256hex(this.salt + ip)}`;
    const t = this.now().getTime();
    const recent = (this.hits.get(id) || []).filter((x) => t - x < windowMs);
    if (recent.length >= max) throw new UserError('Too many requests from here. Please try again in a little while.', 429);
    recent.push(t);
    this.hits.set(id, recent);
    // Forget everything older than the longest window, so nothing lingers past the hour.
    for (const [k, times] of this.hits) if (t - times[times.length - 1] >= 3600e3) this.hits.delete(k);
  }

  // ---- reading the repo ------------------------------------------------------------------------
  /** Brings the in-memory copy of sites/ and data/closed.json up to the branch head. */
  async refresh() {
    const { commit, tree } = await this.github.head();
    if (commit === this.snap.head) return;
    const entries = await this.github.tree(tree);
    const wanted = entries.filter((e) => e.type === 'blob' && (SITE_RE.test(e.path) || e.path === CLOSED_PATH));
    const known = (e) => (e.path === CLOSED_PATH ? this.snap.closed.sha : this.snap.sites.get(e.path.match(SITE_RE)[1])?.sha);
    const changed = wanted.filter((e) => known(e) !== e.sha);

    let read;
    if (changed.length > 25) {
      // Cold start or a big merge: one tarball instead of hundreds of blob requests.
      const files = await this.github.tarball(commit);
      const td = new TextDecoder();
      read = async (e) => td.decode(files.get(e.path));
    } else {
      read = (e) => this.github.blob(e.sha);
    }
    const sites = new Map();
    for (const e of wanted) {
      if (e.path === CLOSED_PATH) continue;
      const slug = e.path.match(SITE_RE)[1];
      const prev = this.snap.sites.get(slug);
      sites.set(slug, prev && prev.sha === e.sha ? prev : { sha: e.sha, site: { ...JSON.parse(await read(e)), slug } });
    }
    const closedEntry = wanted.find((e) => e.path === CLOSED_PATH);
    let closed = { sha: null, list: [] };
    if (closedEntry) closed = closedEntry.sha === this.snap.closed.sha ? this.snap.closed : { sha: closedEntry.sha, list: JSON.parse(await read(closedEntry)).closed || [] };
    this.snap = { head: commit, tree, sites, closed, paths: new Set(entries.map((e) => e.path)) };
  }

  sites() {
    return [...this.snap.sites.values()].map((x) => x.site);
  }

  /**
   * Reads, plans and commits, retrying from a fresh read if the branch moved underneath.
   * plan(sites, closed) returns { changes, message, result, review?, after? }.
   */
  async transact(plan) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.refresh();
      const p = await plan(this.sites(), this.snap.closed.list);
      if (!p.changes.length) return p.result;
      const sha = await this.github.makeCommit({ base: this.snap.head, baseTree: this.snap.tree, changes: p.changes, message: p.message });
      if (p.review) {
        const pr = await this.github.openPull({ branch: p.review.branch, sha, title: p.message, body: p.review.body });
        if (p.after) await p.after();
        return { ...p.result, status: 'review', review: pr.url };
      }
      try {
        await this.github.advance(sha);
      } catch (e) {
        if (e instanceof Conflict) continue;
        throw e;
      }
      this.snap.head = null; // re-read next time; only the changed files are fetched
      if (p.after) await p.after();
      return { ...p.result, status: 'published' };
    }
    throw new Error('the repo kept changing underneath; gave up after 5 tries');
  }

  // ---- input --------------------------------------------------------------------------------
  /** Turns form input into a site entry (without slug, address, dates or key). Throws on bad input. */
  normalize(input) {
    const errors = [];
    const s = (v) => (typeof v === 'string' ? v.trim() : '');
    let url = '';
    try { url = normalizeUrl(s(input.url)); } catch (e) { errors.push(`Site URL: ${e.message}`); }
    const rings = [...new Set((Array.isArray(input.rings) ? input.rings : []).filter((r) => this.ringIds.includes(r)))];
    const priv = rings.some((r) => r === 'home');
    const imagined = input.fidelity === 'imagined';
    // An imagined place in a world of its own has a world name and no coordinates, body or country.
    const world = imagined ? s(input.place?.world).replace(/\s+/g, ' ').slice(0, 40) : '';
    const body = !world && BODIES[input.place?.body] ? input.place.body : '';
    // Homes to ~1 km; imagined places to ~10 km (they're set in a region, not at a spot); everything else to ~100 m.
    const places = imagined ? 10 : priv ? 100 : 1000;
    const round = (n) => Math.round(n * places) / places;
    const lat = Number(input.place?.lat), lon = Number(input.place?.lon);
    if (!world && (!Number.isFinite(lat) || !Number.isFinite(lon))) errors.push('Coordinates: paste them as lat, lon, e.g. 44.885, -93.222');
    const tagsIn = Array.isArray(input.tags) ? input.tags : s(input.tags).split(/[,\n]+/);
    const tags = [...new Set(tagsIn.map((t) => slugify(t).slice(0, 24)).filter(Boolean))].slice(0, 8);
    const era = s(input.era).toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/\.|ad/g, '')
      .replace(/(\d)bce?/g, '$1BC').replace(/(\d)ce/g, '$1').replace(/(\d)s$/, '$1') || 'present';
    if (!ERA_RE.test(era)) errors.push('Era: write live, a year like 1980 or 48 BC, or a range like 1975-1985 (or leave it blank)');
    if (!SCALES.includes(input.scale)) errors.push('Size: pick one from the list');
    const authorUrl = s(input.author?.url);
    if (errors.length) throw new UserError(errors);
    const region = s(input.place?.region), country = s(input.place?.country).toUpperCase();
    return {
      url,
      title: s(input.title),
      description: s(input.description).replace(/\s+/g, ' '),
      place: world
        ? { name: s(input.place?.name), ...(region && { region }), world }
        : { name: s(input.place?.name), ...(region && { region }), ...(country && !body && { country }), lat: round(lat), lon: round(lon), ...(body && { body }) },
      ...(imagined && { fidelity: 'imagined' }),
      rings,
      scale: input.scale,
      era,
      ...(tags.length && { tags }),
      author: { name: s(input.author?.name), ...(authorUrl && { url: authorUrl }) },
    };
  }

  check(site) {
    const errors = validateSite(site, this.ringIds);
    if (errors.length) throw new UserError(errors);
  }

  async reachable(url) {
    let res;
    try {
      res = await this.fetchSite(url);
    } catch {
      throw new UserError(`We couldn't load ${url}. Is it online, and public?`);
    }
    if (!res.ok) throw new UserError(`${url} answered with an error (${res.status}). Is it online, and public?`);
    return res;
  }

  findStation(sites, ref) {
    const r = String(ref || '').trim();
    let found = sites.find((x) => x.slug === r);
    if (!found) try { found = sites.find((x) => x.url === normalizeUrl(r)); } catch {}
    if (!found) throw new UserError("We couldn't find that station.", 404);
    return found;
  }

  async authorize(site, key) {
    if (!site.editKey || !key || !sameString(site.editKey, await keyHash(String(key)))) {
      throw new UserError("That edit link doesn't match this station. If you've lost it, you can prove the site is yours instead.", 403);
    }
  }

  async takeNumber(sites, closed) {
    const stored = (await this.storage.get('nextNumber')) || 0;
    return Math.max(stored, nextStationNumber(sites, closed));
  }

  editUrl(slug, key) {
    return `${this.siteUrl}/edit/#s=${encodeURIComponent(slug)}&k=${key}`;
  }

  // ---- operations -------------------------------------------------------------------------------
  async submit(input) {
    const base = this.normalize(input);
    await this.reachable(base.url);
    const key = randomKey();
    const hash = await keyHash(key);
    return this.transact(async (sites, closed) => {
      // Submissions waiting for review reserve their URL for two weeks, or until they're merged.
      const live = new Set(sites.map((x) => x.url));
      const pending = Object.fromEntries(Object.entries((await this.storage.get('pending')) || {})
        .filter(([u, p]) => !live.has(u) && this.now().getTime() - p.at < 14 * 864e5));
      const dupe = sites.find((x) => x.url === base.url);
      if (dupe) {
        throw new UserError(dupe.editKey
          ? `That site already has a station: ${this.siteUrl}/${dupe.address}/`
          : `That site is already listed (${this.siteUrl}/${dupe.address}/). If it's yours, claim it: ${this.siteUrl}/edit/?claim=${dupe.slug}`, 409);
      }
      if (pending[base.url]) throw new UserError('That site is already waiting for a quick review. It should be live soon.', 409);

      const taken = new Set([...sites.map((x) => x.slug), ...closed.map((c) => c.slug), ...Object.values(pending).map((p) => p.slug)]);
      const candidates = [slugify(base.title), slugify(`${base.title} ${base.place.name}`)].filter(Boolean);
      let slug = candidates.find((c) => !taken.has(c));
      for (let n = 2; !slug; n++) if (!taken.has(`${candidates[0] || 'station'}-${n}`)) slug = `${candidates[0] || 'station'}-${n}`;

      const number = await this.takeNumber(sites, closed);
      const address = `${addressPrefix({ ...base, slug, added: today(this.now()) }, sites, this.metros, s(input.neighborhood))}/${number}`;
      const site = { ...base, claimed: true, badge: false, source: 'web', address, added: today(this.now()), editKey: hash };
      this.check({ ...site, slug });

      const review = isPrivate(site);
      return {
        changes: [{ path: `sites/${slug}.json`, content: fileOf(site) }],
        message: `${review ? 'Review' : 'Open'} station ${address} (${slug})`,
        review: review && { branch: `review/${slug}`, body: `A new **Home** station, held for a quick check before it goes live.\n\n- ${site.title}\n- ${site.url}\n- ${site.place.name}\n\nMerge to publish, close to decline.` },
        result: { ok: true, slug, number, address, url: `${this.siteUrl}/${address}/`, editUrl: this.editUrl(slug, key) },
        after: async () => {
          await this.storage.put('nextNumber', number + 1);
          await this.storage.put('pending', review ? { ...pending, [site.url]: { slug, number, at: this.now().getTime() } } : pending);
        },
      };
    });
  }

  async edit({ slug, key, changes = {} }) {
    return this.transact(async (sites, closed) => {
      const cur = this.findStation(sites, slug);
      await this.authorize(cur, key);
      const asInput = { ...cur, ...changes, place: { ...cur.place, ...(changes.place || {}) }, author: { ...cur.author, ...(changes.author || {}) } };
      const base = this.normalize(asInput);
      if (base.url !== cur.url) await this.reachable(base.url);

      // A new place (or a new neighborhood) can mean a new address. The number never changes,
      // and the old address forwards to the new one.
      let address = cur.address;
      const placeMoved = base.place.lat !== cur.place.lat || base.place.lon !== cur.place.lon || base.place.name !== cur.place.name
        || base.place.world !== cur.place.world || base.place.body !== cur.place.body || base.fidelity !== cur.fidelity;
      if (placeMoved || s(changes.neighborhood)) {
        const others = sites.filter((x) => x.slug !== cur.slug);
        const prefix = addressPrefix({ ...base, slug: cur.slug, added: cur.added }, others, this.metros, s(changes.neighborhood));
        address = `${prefix}/${stationNumber(cur)}`;
      }
      const site = { ...base, claimed: true, badge: cur.badge, source: cur.source, image: cur.image, address, added: cur.added, editKey: cur.editKey };
      this.check({ ...site, slug: cur.slug });

      const out = [{ path: `sites/${cur.slug}.json`, content: fileOf(site) }];
      if (address !== cur.address) {
        const list = closed.map((c) => (c.to === cur.address ? { ...c, to: address } : c));
        list.push({ number: stationNumber(cur), address: cur.address, slug: cur.slug, closed: today(this.now()), to: address });
        out.push({ path: CLOSED_PATH, content: JSON.stringify({ closed: list }, null, 2) + '\n' });
      }
      const sameFile = out.length === 1 && fileOf({ ...cur, slug: undefined }) === out[0].content;
      if (sameFile) return { changes: [], result: { ok: true, slug: cur.slug, address, unchanged: true } };

      // Held for a human: pointing the station at another domain, or making it a home.
      const review = domainOf(site.url) !== domainOf(cur.url) || (isPrivate(site) && !isPrivate(cur));
      return {
        changes: out,
        message: `${review ? 'Review' : 'Update'} station ${address} (${cur.slug})`,
        review: review && { branch: `review/${cur.slug}-${Date.now().toString(36)}`, body: `An edit held for a quick check: ${domainOf(site.url) !== domainOf(cur.url) ? `the site moves from **${domainOf(cur.url)}** to **${domainOf(site.url)}**` : 'the station joins the **Home** line'}.\n\nMerge to publish, close to decline.` },
        result: { ok: true, slug: cur.slug, address, url: `${this.siteUrl}/${address}/`, moved: address !== cur.address || undefined },
      };
    });
  }

  async close({ slug, key }) {
    return this.transact(async (sites, closed) => {
      const cur = this.findStation(sites, slug);
      await this.authorize(cur, key);
      const changes = [{ path: `sites/${cur.slug}.json`, content: null }];
      for (const p of [`thumbs/${cur.slug}.jpg`, `thumbs/${cur.slug}.custom.jpg`]) if (this.snap.paths.has(p)) changes.push({ path: p, content: null });
      const list = [...closed, { number: stationNumber(cur), address: cur.address, slug: cur.slug, closed: today(this.now()) }];
      changes.push({ path: CLOSED_PATH, content: JSON.stringify({ closed: list }, null, 2) + '\n' });
      return { changes, message: `Close station ${cur.address} (${cur.slug})`, result: { ok: true, slug: cur.slug, address: cur.address, closed: true } };
    });
  }

  async rekey({ slug, key }) {
    const fresh = randomKey();
    const hash = await keyHash(fresh);
    return this.transact(async (sites) => {
      const cur = this.findStation(sites, slug);
      await this.authorize(cur, key);
      return {
        changes: [{ path: `sites/${cur.slug}.json`, content: fileOf({ ...cur, slug: undefined, editKey: hash }) }],
        message: `New edit link for ${cur.address}`,
        result: { ok: true, slug: cur.slug, editUrl: this.editUrl(cur.slug, fresh) },
      };
    });
  }

  // ---- proving a site is yours (lost link, or a station we listed for you) ------------------------------
  async verifyStart({ station }) {
    await this.refresh();
    const cur = this.findStation(this.sites(), station);
    const code = `georings-${randomKey(9)}`;
    await this.storage.put(`verify:${cur.slug}`, { code, url: cur.url, exp: this.now().getTime() + VERIFY_TTL });
    return {
      ok: true, slug: cur.slug, url: cur.url, title: cur.title, code,
      meta: `<meta name="georings-verify" content="${code}">`,
      expires: new Date(this.now().getTime() + VERIFY_TTL).toISOString(),
    };
  }

  async verifyCheck({ slug }) {
    const rec = await this.storage.get(`verify:${slug}`);
    if (!rec || rec.exp < this.now().getTime()) throw new UserError('That check has expired. Start again to get a new code.', 410);
    const res = await this.reachable(rec.url);
    const html = (await res.text()).slice(0, 3_000_000);
    if (!html.includes(rec.code)) {
      throw new UserError(`We loaded ${rec.url} but didn't find the code. Make sure the page we load (not just a page your app shows later) includes it, then try again.`, 409);
    }
    await this.storage.delete(`verify:${slug}`);
    const fresh = randomKey();
    const hash = await keyHash(fresh);
    return this.transact(async (sites) => {
      const cur = this.findStation(sites, slug);
      return {
        changes: [{ path: `sites/${cur.slug}.json`, content: fileOf({ ...cur, slug: undefined, claimed: true, editKey: hash }) }],
        message: `Verified owner for ${cur.address}`,
        result: { ok: true, slug: cur.slug, address: cur.address, editUrl: this.editUrl(cur.slug, fresh), claimed: !cur.claimed || undefined },
      };
    });
  }

  // ---- anyone can flag a station -----------------------------------------------------------------
  async report({ station, reason }) {
    const why = String(reason || '').trim().slice(0, 2000);
    if (why.length < 3) throw new UserError('Tell us briefly what is wrong.');
    await this.refresh();
    let target = null;
    try { target = this.findStation(this.sites(), station); } catch {}
    const issue = await this.github.openIssue({
      title: `Report: ${target ? target.address : String(station).slice(0, 80)}`,
      body: `${target ? `Station: ${this.siteUrl}/${target.address}/ (${target.url})` : `Named: ${String(station).slice(0, 200)}`}\n\n> ${why.replace(/\n/g, '\n> ')}`,
      labels: ['report'],
    });
    return { ok: true, received: true, issue: issue.number };
  }
}

const s = (v) => (typeof v === 'string' ? v.trim() : '');
export { ADDRESS_RE };
