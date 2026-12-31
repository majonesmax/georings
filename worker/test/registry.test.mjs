// node --test worker/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createFakeGitHub } from '../../scripts/dev/fake-github.mjs';
import { GitHub } from '../src/github.mjs';
import { Registry } from '../src/registry.mjs';

const rings = JSON.parse(fs.readFileSync(new URL('../../rings.json', import.meta.url))).rings;
const metros = JSON.parse(fs.readFileSync(new URL('../../metros.json', import.meta.url))).metros;
const seedLax = fs.readFileSync(new URL('../../sites/skyarium-lax.json', import.meta.url), 'utf8');

class MemStorage {
  m = new Map();
  async get(k) { return structuredClone(this.m.get(k)); }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
  async delete(k) { this.m.delete(k); }
}

function setup({ pages = {} } = {}) {
  const fake = createFakeGitHub({ files: { 'sites/skyarium-lax.json': seedLax } });
  const github = new GitHub({ api: 'https://api.test', repo: 'owner/repo', fetch: fake.fetch });
  const fetchSite = async (url) => {
    if (url in pages) return new Response(pages[url], { status: 200 });
    if (url.includes('down.example')) return new Response('nope', { status: 503 });
    return new Response('<html><head><title>ok</title></head></html>', { status: 200 });
  };
  let clock = new Date('2026-12-28T12:00:00Z');
  const reg = new Registry({ storage: new MemStorage(), github, rings, metros, siteUrl: 'https://georings.net', fetchSite, now: () => clock });
  return { fake, reg, tick: (ms) => (clock = new Date(clock.getTime() + ms)) };
}

const input = (over = {}) => ({
  url: 'https://example.org/venice',
  title: 'Venice at Dawn',
  description: 'A walk along the boardwalk.',
  place: { name: 'Venice', region: 'California', country: 'us', lat: 33.98512, lon: -118.46955 },
  rings: ['walking'],
  scale: 'neighborhood',
  era: '',
  tags: 'threejs, photo walk',
  author: { name: 'Sam' },
  ...over,
});
const keyOf = (editUrl) => new URL(editUrl).hash.match(/k=([^&]+)/)[1];

test('submit publishes a station with an address, a number and an edit link', async () => {
  const { reg, fake } = setup();
  const r = await reg.call('submit', input());
  assert.equal(r.status, 'published');
  assert.equal(r.address, 'LosAngeles/Venice/1002');
  assert.match(r.editUrl, /^https:\/\/georings\.net\/edit\/#s=venice-at-dawn&k=[A-Za-z0-9_-]{43}$/);
  const file = JSON.parse(fake.fileAt('sites/venice-at-dawn.json'));
  assert.equal(file.place.lat, 33.985); // ~100 m
  assert.equal(file.place.country, 'US');
  assert.deepEqual(file.tags, ['threejs', 'photo-walk']);
  assert.equal(file.era, 'present');
  assert.match(file.editKey, /^sha256:[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(file).includes(keyOf(r.editUrl)), 'the key itself is never stored');
});

test('concurrent submissions get distinct station numbers', async () => {
  const { reg, fake } = setup();
  const all = await Promise.all([0, 1, 2, 3, 4].map((i) =>
    reg.call('submit', input({ url: `https://example.org/s${i}`, title: `Station ${i}` }))));
  const numbers = all.map((r) => r.number).sort();
  assert.deepEqual(numbers, [1002, 1003, 1004, 1005, 1006]);
  assert.equal(fake.mainFiles().filter((p) => p.startsWith('sites/')).length, 6);
});

test('a push from elsewhere mid-commit is retried, not overwritten', async () => {
  const { reg, fake } = setup();
  fake.hooks.beforeAdvance = () => fake.pushOutside('sites/someone-else.json', JSON.stringify({
    url: 'https://example.org/else', title: 'Else', description: 'x', place: { name: 'Venice', lat: 33.98, lon: -118.47 },
    rings: ['walking'], author: { name: 'x' }, claimed: true, address: 'LosAngeles/Venice/1002', added: '2026-12-28',
  }));
  const r = await reg.call('submit', input());
  assert.equal(r.status, 'published');
  assert.equal(r.number, 1003, 're-read after the conflict and took the next number');
  assert.ok(fake.fileAt('sites/someone-else.json'), 'the outside push survived');
  assert.ok(fake.fileAt('sites/venice-at-dawn.json'));
});

test('duplicates and unreachable sites are turned away', async () => {
  const { reg } = setup();
  await assert.rejects(reg.call('submit', input({ url: 'https://lax.skyarium.app' })), /already listed.*claim it/);
  await assert.rejects(reg.call('submit', input({ url: 'https://down.example/x' })), /answered with an error \(503\)/);
  await assert.rejects(reg.call('submit', input({ url: 'http://insecure.example' })), /https/);
  await reg.call('submit', input());
  await assert.rejects(reg.call('submit', input({ title: 'Again' })), /already has a station/);
});

test('edit needs the key; changes publish; a new place moves the address and forwards the old one', async () => {
  const { reg, fake } = setup();
  const r = await reg.call('submit', input());
  const key = keyOf(r.editUrl);
  await assert.rejects(reg.call('edit', { slug: r.slug, key: 'wrong', changes: { title: 'Hacked' } }), /doesn't match/);

  const e1 = await reg.call('edit', { slug: r.slug, key, changes: { title: 'Venice at Dusk', era: '1984' } });
  assert.equal(e1.status, 'published');
  const f1 = JSON.parse(fake.fileAt('sites/venice-at-dawn.json'));
  assert.equal(f1.title, 'Venice at Dusk');
  assert.equal(f1.era, '1984');

  const e2 = await reg.call('edit', { slug: r.slug, key, changes: { place: { name: 'Santa Monica', lat: 34.0195, lon: -118.4912 } } });
  assert.equal(e2.address, 'LosAngeles/SantaMonica/1002');
  const closed = JSON.parse(fake.fileAt('data/closed.json')).closed;
  assert.deepEqual(closed.map((c) => [c.address, c.to]), [['LosAngeles/Venice/1002', 'LosAngeles/SantaMonica/1002']]);

  const same = await reg.call('edit', { slug: r.slug, key, changes: {} });
  assert.equal(same.unchanged, true);
});

test('closing retires the number for good', async () => {
  const { reg, fake } = setup();
  const r = await reg.call('submit', input());
  await reg.call('close', { slug: r.slug, key: keyOf(r.editUrl) });
  assert.equal(fake.fileAt('sites/venice-at-dawn.json'), null);
  assert.deepEqual(JSON.parse(fake.fileAt('data/closed.json')).closed.map((c) => c.number), [1002]);
  const next = await reg.call('submit', input({ url: 'https://example.org/new', title: 'New One' }));
  assert.equal(next.number, 1003, '1002 is never handed out again');
});

test('a new link kills the old one', async () => {
  const { reg } = setup();
  const r = await reg.call('submit', input());
  const old = keyOf(r.editUrl);
  const k = await reg.call('rekey', { slug: r.slug, key: old });
  await assert.rejects(reg.call('edit', { slug: r.slug, key: old, changes: { title: 'x' } }), /doesn't match/);
  const ok = await reg.call('edit', { slug: r.slug, key: keyOf(k.editUrl), changes: { title: 'Still mine' } });
  assert.equal(ok.status, 'published');
});

test('homes are rounded to ~1 km and held for review; so is moving to another domain', async () => {
  const { reg, fake } = setup();
  const h = await reg.call('submit', input({ url: 'https://example.org/room', title: 'My Room', rings: ['home'], scale: 'room', place: { name: 'Echo Park', lat: 34.07812, lon: -118.26093 } }));
  assert.equal(h.status, 'review');
  assert.equal(fake.fileAt('sites/my-room.json'), null, 'not on main');
  const pr = JSON.parse(fake.fileAt('sites/my-room.json', 'heads/review/my-room'));
  assert.deepEqual([pr.place.lat, pr.place.lon], [34.08, -118.26]);
  await assert.rejects(reg.call('submit', input({ url: 'https://example.org/room', title: 'Room again', rings: ['home'], scale: 'room' })), /waiting for a quick review/);

  const r = await reg.call('submit', input());
  const moved = await reg.call('edit', { slug: r.slug, key: keyOf(r.editUrl), changes: { url: 'https://other.example/venice' } });
  assert.equal(moved.status, 'review');
  assert.equal(JSON.parse(fake.fileAt('sites/venice-at-dawn.json')).url, 'https://example.org/venice', 'main untouched until reviewed');
  assert.equal(fake.pulls.length, 2);
});

test('lost link: proving the site is yours issues a new one, and claims a seeded station', async () => {
  const pages = {};
  const { reg, fake } = setup({ pages });
  const start = await reg.call('verify-start', { station: 'https://lax.skyarium.app' });
  assert.equal(start.slug, 'skyarium-lax');
  await assert.rejects(reg.call('verify-check', { slug: 'skyarium-lax' }), /didn't find the code/);
  pages['https://lax.skyarium.app'] = `<html><head>${start.meta}</head></html>`;
  const ok = await reg.call('verify-check', { slug: 'skyarium-lax' });
  assert.match(ok.editUrl, /#s=skyarium-lax&k=/);
  assert.match(JSON.parse(fake.fileAt('sites/skyarium-lax.json')).editKey, /^sha256:/);
  const e = await reg.call('edit', { slug: 'skyarium-lax', key: keyOf(ok.editUrl), changes: { title: 'Skyarium – LAX (mine)' } });
  assert.equal(e.status, 'published');
});

test('reports open an issue; rate limits apply per address without storing it', async () => {
  const { reg, fake } = setup();
  await reg.call('report', { station: 'skyarium-lax', reason: 'This is my house!' }, '203.0.113.9');
  assert.equal(fake.issues.length, 1);
  assert.match(fake.issues[0].title, /LosAngeles\/Westchester\/1001/);
  for (let i = 0; i < 5; i++) await reg.call('report', { station: 'x', reason: 'spam spam' }, '203.0.113.9');
  await assert.rejects(reg.call('report', { station: 'x', reason: 'spam spam' }, '203.0.113.9'), /Too many/);
  await reg.call('report', { station: 'x', reason: 'different person' }, '198.51.100.7');
  assert.ok(![...reg.hits.keys()].some((k) => k.includes('203.0.113.9')));
});

test('a cold start with many sites reads one tarball', async () => {
  const files = { 'sites/skyarium-lax.json': seedLax };
  for (let i = 0; i < 40; i++) files[`sites/s-${i}.json`] = seedLax.replace('lax.skyarium.app', `s${i}.example`).replace('1001', String(2000 + i));
  const fake = createFakeGitHub({ files });
  let calls = 0;
  const github = new GitHub({ api: 'https://api.test', repo: 'owner/repo', fetch: (u, i) => { calls++; return fake.fetch(u, i); } });
  const reg = new Registry({ storage: new MemStorage(), github, rings, metros, siteUrl: 'https://georings.net', fetchSite: async () => new Response('ok') });
  await reg.refresh();
  assert.equal(reg.sites().length, 41);
  assert.ok(calls <= 4, `expected ref + commit + tree + tarball, got ${calls} requests`);
});

test('imagined places, off-world places and BC eras', async () => {
  const { reg, fake } = setup();
  // Set in a real region: its own city, never folded into a real one, placed to ~10 km.
  const v = await reg.call('submit', input({ url: 'https://example.org/vice', title: 'Vice City Racer', fidelity: 'imagined',
    place: { name: 'Vice City', region: 'Florida', country: 'US', lat: 25.77612, lon: -80.19123 }, neighborhood: 'Ocean Beach', rings: ['driving'], scale: 'city' }));
  const vice = JSON.parse(fake.fileAt('sites/vice-city-racer.json'));
  assert.equal(vice.fidelity, 'imagined');
  assert.deepEqual([vice.place.lat, vice.place.lon], [25.8, -80.2]);
  assert.equal(v.address.split('/').slice(0, 2).join('/'), 'ViceCity/OceanBeach');

  // A world of its own: no coordinates, the world is the city.
  const w = await reg.call('submit', input({ url: 'https://example.org/sky', title: 'Skyport', fidelity: 'imagined',
    place: { name: 'Skyport', world: 'Aetheria', country: 'US', lat: '', lon: '' }, scale: 'city' }));
  const sky = JSON.parse(fake.fileAt('sites/skyport.json'));
  assert.deepEqual(sky.place, { name: 'Skyport', world: 'Aetheria' });
  assert.equal(w.address.split('/').slice(0, 2).join('/'), 'Aetheria/Skyport');
  // A second place in the same world shares its city, and doesn't merge into the first one's spot.
  const w2 = await reg.call('submit', input({ url: 'https://example.org/sky2', title: 'The Low Docks', fidelity: 'imagined',
    place: { name: 'Low Docks', world: 'aetheria' }, scale: 'neighborhood' }));
  assert.equal(w2.address.split('/').slice(0, 2).join('/'), 'Aetheria/LowDocks');

  // A world without being imagined is refused.
  const plain = reg.normalize(input({ place: { name: 'X', world: 'Aetheria', lat: 1, lon: 1 } }));
  assert.equal(plain.place.world, undefined);

  const m = await reg.call('submit', input({ url: 'https://example.org/jezero', title: 'Jezero Crater', rings: ['walking'],
    place: { name: 'Jezero Crater', country: 'US', lat: 18.4447, lon: 77.4508, body: 'mars' }, scale: 'grounds' }));
  const mars = JSON.parse(fake.fileAt('sites/jezero-crater.json'));
  assert.equal(mars.place.body, 'mars');
  assert.equal(mars.place.country, undefined); // countries are an Earth thing
  assert.equal(m.address.split('/').slice(0, 2).join('/'), 'Mars/JezeroCrater');

  await reg.call('submit', input({ url: 'https://example.org/alexandria', title: 'Library of Alexandria', era: '48 B.C.',
    place: { name: 'Alexandria', country: 'EG', lat: 31.2089, lon: 29.9092 } }));
  assert.equal(JSON.parse(fake.fileAt('sites/library-of-alexandria.json')).era, '48BC');
  await assert.rejects(reg.call('submit', input({ url: 'https://example.org/backwards', title: 'Backwards', era: '48BC-300BC' })), /earlier to later/);
});
