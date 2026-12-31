// Generates fake sites into fixtures/sites/ to see the map at realistic density.
// Deterministic. Build with: node scripts/build.mjs --demo
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, slugify, writeJSON } from './lib/core.mjs';

const OUT = path.join(ROOT, 'fixtures', 'sites');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let seed = 20261227;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (a) => a[Math.floor(rnd() * a.length)];

// [place, lat, lon, likely rings]
const LA = [
  ['Santa Monica', 34.0195, -118.4912, ['walking', 'maritime', 'aviation']],
  ['Venice', 33.985, -118.4695, ['walking', 'city']],
  ['Marina del Rey', 33.9803, -118.4517, ['maritime']],
  ['Playa Vista', 33.9759, -118.4265, ['aviation', 'city']],
  ['Westchester', 33.9597, -118.418, ['aviation']],
  ['El Segundo', 33.9192, -118.4165, ['aviation', 'rail']],
  ['Manhattan Beach', 33.8847, -118.4109, ['walking', 'maritime']],
  ['Hermosa Beach', 33.8622, -118.3995, ['walking']],
  ['Redondo Beach', 33.8492, -118.3884, ['maritime']],
  ['Torrance', 33.8358, -118.3406, ['aviation', 'driving']],
  ['San Pedro', 33.7361, -118.2923, ['maritime', 'rail']],
  ['Wilmington', 33.7803, -118.2626, ['maritime', 'rail']],
  ['Long Beach', 33.7701, -118.1937, ['maritime', 'aviation', 'transit']],
  ['Inglewood', 33.9617, -118.3531, ['aviation', 'transit']],
  ['Culver City', 34.0211, -118.3965, ['transit', 'city']],
  ['Westwood', 34.0635, -118.4455, ['transit', 'walking']],
  ['Pacific Palisades', 34.0459, -118.5265, ['walking', 'driving']],
  ['Malibu', 34.0259, -118.7798, ['driving', 'maritime']],
  ['Beverly Hills', 34.0736, -118.4004, ['driving']],
  ['West Hollywood', 34.09, -118.3617, ['walking', 'city']],
  ['Hollywood', 34.0928, -118.3287, ['city', 'transit']],
  ['Griffith Park', 34.1366, -118.2942, ['walking', 'aviation']],
  ['Los Feliz', 34.1074, -118.2879, ['walking']],
  ['Silver Lake', 34.0869, -118.2702, ['walking', 'city']],
  ['Echo Park', 34.0782, -118.2606, ['walking', 'transit']],
  ['Downtown LA', 34.0407, -118.2468, ['city', 'transit', 'driving']],
  ['Union Station', 34.0562, -118.2365, ['rail', 'transit']],
  ['Little Tokyo', 34.0505, -118.2406, ['transit', 'walking']],
  ['Arts District', 34.0403, -118.2331, ['rail', 'city']],
  ['Boyle Heights', 34.0336, -118.205, ['transit', 'rail']],
  ['Highland Park', 34.1115, -118.1923, ['transit', 'walking']],
  ['Pasadena', 34.1478, -118.1445, ['rail', 'walking', 'transit']],
  ['Glendale', 34.1425, -118.2551, ['rail', 'driving']],
  ['Burbank', 34.1808, -118.309, ['aviation', 'rail']],
  ['North Hollywood', 34.187, -118.3813, ['transit']],
  ['Van Nuys', 34.1899, -118.4514, ['aviation']],
  ['Sepulveda Basin', 34.175, -118.487, ['aviation', 'walking']],
  ['Sherman Oaks', 34.1508, -118.449, ['driving']],
  ['Studio City', 34.1396, -118.387, ['city']],
  ['Mulholland Drive', 34.129, -118.433, ['driving']],
  ['Topanga', 34.0934, -118.6015, ['walking', 'driving']],
  ['Koreatown', 34.0618, -118.3004, ['transit', 'city']],
  ['Mid-City', 34.048, -118.342, ['transit', 'driving']],
  ['Baldwin Hills', 34.009, -118.362, ['walking', 'aviation']],
  ['Watts', 33.9416, -118.2434, ['transit', 'rail']],
  ['Compton', 33.8958, -118.2201, ['aviation', 'rail']],
  ['Downey', 33.9401, -118.1332, ['aviation', 'driving']],
  ['Alhambra', 34.0953, -118.127, ['driving']],
  ['Mount Wilson', 34.2242, -118.0573, ['walking', 'aviation']],
  ['Hawthorne', 33.9164, -118.3526, ['aviation']],
  ['Palos Verdes', 33.7445, -118.387, ['walking', 'maritime']],
  ['Avalon, Catalina', 33.3428, -118.3278, ['maritime']],
  ['Anaheim', 33.8366, -117.9143, ['rail', 'city']],
];

const EXTRA_LA = [
  ['Echo Park', 34.078, -118.261, ['home', 'parks']],
  ['Silver Lake', 34.087, -118.27, ['home']],
  ['Highland Park', 34.112, -118.192, ['home']],
  ['Torrance', 33.836, -118.341, ['home']],
  ['Downey', 33.94, -118.133, ['home']],
  ['Glendale', 34.143, -118.255, ['home']],
  ['Griffith Park', 34.1366, -118.2942, ['parks']],
  ['Elysian Park', 34.081, -118.238, ['parks']],
  ['Kenneth Hahn Park', 34.008, -118.367, ['parks']],
  ['Santa Monica Pier', 34.0094, -118.4973, ['attractions', 'maritime']],
  ['Anaheim Resort', 33.8121, -117.919, ['attractions']],
  ['Anaheim Resort', 33.8121, -117.919, ['attractions']],
  ['Anaheim Resort', 33.8121, -117.919, ['attractions']],
  ['Anaheim Resort', 33.8121, -117.919, ['attractions']],
  ['Buena Park', 33.8443, -117.9981, ['attractions']],
  ['Valencia', 34.4254, -118.5973, ['attractions']],
  ['LA Zoo', 34.1484, -118.2845, ['attractions', 'parks']],
];
const EXTRA_ELSEWHERE = [
  ['Coney Island', 40.5749, -73.9859, ['attractions', 'maritime'], 'New York', 'US'],
  ['Coney Island', 40.5749, -73.9859, ['attractions'], 'New York', 'US'],
  ['Central Park', 40.7829, -73.9654, ['parks', 'walking'], 'New York', 'US'],
  ['Golden Gate Park', 37.7694, -122.4862, ['parks'], 'California', 'US'],
  ['Navy Pier', 41.8917, -87.6086, ['attractions', 'maritime'], 'Illinois', 'US'],
  ['Hyde Park', 51.5073, -0.1657, ['parks'], 'England', 'GB'],
  ['Tivoli Gardens', 55.6737, 12.5681, ['attractions', 'parks'], 'Capital Region', 'DK'],
  ['Tivoli Gardens', 55.6737, 12.5681, ['attractions'], 'Capital Region', 'DK'],
  ['Minnehaha Falls', 44.9153, -93.2111, ['parks'], 'Minnesota', 'US'],
  ['Valleyfair', 44.7986, -93.4553, ['attractions'], 'Minnesota', 'US'],
  ['Minneapolis', 44.9778, -93.265, ['home'], 'Minnesota', 'US'],
  ['Brooklyn', 40.6782, -73.9442, ['home'], 'New York', 'US'],
];

const ELSEWHERE = [
  ['Minneapolis', 44.9778, -93.265, ['transit', 'walking'], 'Minnesota', 'US'],
  ['Saint Paul', 44.9537, -93.09, ['rail', 'transit'], 'Minnesota', 'US'],
  ['Lake Minnetonka', 44.93, -93.55, ['maritime', 'walking'], 'Minnesota', 'US'],
  ['Embarcadero', 37.7955, -122.3937, ['maritime', 'transit'], 'California', 'US'],
  ['SFO', 37.6213, -122.379, ['aviation'], 'California', 'US'],
  ['Oakland', 37.8044, -122.2712, ['rail', 'maritime'], 'California', 'US'],
  ['Mission District', 37.7599, -122.4148, ['walking', 'city'], 'California', 'US'],
  ['Golden Gate', 37.8199, -122.4783, ['maritime', 'driving'], 'California', 'US'],
  ['Berkeley', 37.8715, -122.273, ['transit', 'walking'], 'California', 'US'],
  ['San Jose', 37.3382, -121.8863, ['aviation', 'city'], 'California', 'US'],
  ['Twin Peaks', 37.7544, -122.4477, ['walking'], 'California', 'US'],
  ['Seattle Waterfront', 47.6062, -122.3421, ['maritime'], 'Washington', 'US'],
  ['Boeing Field', 47.53, -122.3019, ['aviation'], 'Washington', 'US'],
  ['Capitol Hill', 47.6253, -122.3222, ['transit', 'walking'], 'Washington', 'US'],
  ['The Loop', 41.8837, -87.6289, ['rail', 'transit', 'city'], 'Illinois', 'US'],
  ["O'Hare", 41.9742, -87.9073, ['aviation'], 'Illinois', 'US'],
  ['Lake Shore Drive', 41.91, -87.62, ['driving', 'maritime'], 'Illinois', 'US'],
  ['Midway', 41.7868, -87.7522, ['aviation'], 'Illinois', 'US'],
  ['Lower Manhattan', 40.7075, -74.0113, ['walking', 'city', 'maritime'], 'New York', 'US'],
  ['JFK', 40.6413, -73.7781, ['aviation'], 'New York', 'US'],
  ['LaGuardia', 40.7769, -73.874, ['aviation'], 'New York', 'US'],
  ['Brooklyn', 40.6782, -73.9442, ['transit', 'walking'], 'New York', 'US'],
  ['Grand Central', 40.7527, -73.9772, ['rail', 'transit'], 'New York', 'US'],
  ['Staten Island Ferry', 40.6437, -74.0736, ['maritime'], 'New York', 'US'],
  ['Queens', 40.7282, -73.7949, ['transit'], 'New York', 'US'],
  ['Hoboken', 40.7359, -74.0303, ['rail'], 'New Jersey', 'US'],
  ['Thames', 51.5072, -0.1276, ['maritime', 'walking'], 'England', 'GB'],
  ['Heathrow', 51.47, -0.4543, ['aviation'], 'England', 'GB'],
  ["King's Cross", 51.5308, -0.1238, ['rail'], 'England', 'GB'],
  ['Hackney', 51.545, -0.0553, ['walking', 'city'], 'England', 'GB'],
  ['Tempelhof', 52.4733, 13.4039, ['aviation', 'walking'], 'Berlin', 'DE'],
  ['Kreuzberg', 52.4986, 13.4033, ['transit', 'city'], 'Berlin', 'DE'],
  ['Shibuya', 35.658, 139.7016, ['walking', 'transit', 'city'], 'Tokyo', 'JP'],
  ['Haneda', 35.5494, 139.7798, ['aviation'], 'Tokyo', 'JP'],
  ['Yamanote', 35.681, 139.767, ['rail'], 'Tokyo', 'JP'],
  ['Shinjuku', 35.6938, 139.7034, ['transit', 'city'], 'Tokyo', 'JP'],
  ['Sydney Harbour', -33.8568, 151.2153, ['maritime'], 'New South Wales', 'AU'],
  ['Mascot', -33.9399, 151.1753, ['aviation'], 'New South Wales', 'AU'],
  ['Roma Norte', 19.4194, -99.1617, ['walking', 'city'], 'CDMX', 'MX'],
  ['Phoenix Sky Harbor', 33.4342, -112.0116, ['aviation'], 'Arizona', 'US'],
  ['Denver Union Station', 39.7527, -105.0001, ['rail', 'transit'], 'Colorado', 'US'],
  ['Anchorage', 61.2181, -149.9003, ['aviation', 'maritime'], 'Alaska', 'US'],
  ['Reykjavík', 64.1466, -21.9426, ['walking', 'maritime'], 'Capital Region', 'IS'],
  ['Honolulu', 21.3069, -157.8583, ['maritime', 'aviation'], 'Hawaii', 'US'],
  ['Duluth', 46.7867, -92.1005, ['maritime', 'rail'], 'Minnesota', 'US'],
  ['Portland', 45.5152, -122.6784, ['transit', 'walking'], 'Oregon', 'US'],
];

const TITLES = {
  aviation: ['{p} Approach', 'Final over {p}', '{p} Spotter Deck', 'Night Arrivals: {p}', '{p} Pattern Work', 'Rotors over {p}', '{p} Departures'],
  rail: ['{p} Rail Yard', 'Through {p} by Rail', '{p} Freight at Night', 'The {p} Local', 'Signal Box {p}', '{p} Junction'],
  transit: ['{p} Bus Pulse', 'Last Train to {p}', '{p} Transit Clock', 'Every Stop in {p}', '{p} Headways'],
  driving: ['{p} at Rush Hour', 'Cruising {p}', '{p} Freeway Flow', 'Parking {p}', '{p} After Dark'],
  walking: ['Stairs of {p}', 'A Walk in {p}', '{p} on Foot', '{p} at Dawn', 'Lost in {p}'],
  maritime: ['{p} Harbor Watch', 'Ships off {p}', '{p} Tides', 'Cranes of {p}', '{p} Marine Layer'],
  home: ['My Room in {p}', 'The House on the Hill, {p}', 'Our Apartment, {p}', 'Grandma\'s Kitchen, {p}', 'Bedroom Window, {p}'],
  parks: ['{p} Park Walk', 'A Day in {p}', '{p} Gardens', 'Picnic at {p}', 'Trails of {p}'],
  attractions: ['{p} Midway', 'Rides of {p}', 'A Day at {p}', '{p} After Hours', 'Coaster Ride: {p}'],
  city: ['{p} in Miniature', 'Tiny {p}', '{p} Sim', 'Block by Block: {p}', '{p} Dollhouse'],
};
const DESCS = {
  aviation: ['Live arrivals and departures, rendered in the browser.', 'Real ADS-B traffic over a hand-built model of the field.', 'Sit at the fence and watch the heavies come in.'],
  rail: ['Real-time trains threading through a model of the yard.', 'Every freight move, live, with the horns.', 'A slow, live diorama of the line at night.'],
  transit: ['Live vehicle positions from the GTFS feed, as a tiny city.', 'Watch the whole network breathe through a day.', 'Buses as fireflies, updated every 30 seconds.'],
  driving: ['Live traffic speeds as rivers of light.', 'A lo-fi drive with the windows down.', 'A cozy little sim of the worst intersection in town.'],
  walking: ['A first-person stroll, built from photos and memory.', 'Every public stairway, mapped and walkable.', 'A walking tour that changes with the weather.'],
  maritime: ['Live AIS ship traffic in a hand-modeled harbor.', 'Container cranes, tugs and tankers, in real time.', 'The tide, the fog and the boats, live.'],
  home: ['The room I grew up in, rebuilt from memory.', 'Our first apartment, every shelf and plant.', 'A cozy walkthrough of the house, rain on the windows.'],
  parks: ['The whole park as a little diorama, with the ducks.', 'Walk the loop trail at golden hour.', 'Every bench, tree and fountain, hand-placed.'],
  attractions: ['Ride the coaster, first person, in the browser.', 'The midway at night, with every light on.', 'A day at the park, from the gates to the fireworks.'],
  city: ['A whole neighborhood as a toy you can poke.', 'A love letter to the block, one building at a time.', 'A cozy city builder of the place I grew up.'],
};
const TAGS = {
  aviation: ['spotting', 'adsb', 'atc-audio', 'helicopters', 'airport-model', 'night'],
  rail: ['freight', 'live-trains', 'signals', 'model-railway', 'night'],
  transit: ['gtfs', 'buses', 'subway', 'live-data'],
  driving: ['traffic', 'freeways', 'night-drive', 'lo-fi'],
  walking: ['stairs', 'photo-walk', 'first-person', 'history'],
  maritime: ['ais', 'harbor', 'ferries', 'tides'],
  city: ['city-builder', 'diorama', 'toy', 'history'],
  home: ['bedroom', 'kitchen', 'apartment', 'memory'],
  parks: ['gardens', 'trails', 'picnic', 'fountains'],
  attractions: ['roller-coasters', 'pier', 'carousel', 'fireworks', 'zoo'],
};
const SCALE = {
  aviation: ['grounds', 'neighborhood'], rail: ['neighborhood', 'city'], transit: ['city'], driving: ['neighborhood', 'city'],
  walking: ['neighborhood'], maritime: ['grounds', 'neighborhood'], city: ['neighborhood', 'city'],
  home: ['room', 'room', 'building'], parks: ['grounds'], attractions: ['grounds', 'building'],
};
const LIVE = new Set(['aviation', 'rail', 'transit', 'maritime', 'driving']);
const PAST_TITLES = ['{p}, {y}', '{p} in {y}', 'Remembering {p} ({y})', '{p}, Summer of {y}'];
const PAST_DESCS = ['My hometown as I remember it in {y}.', 'Rebuilt from old photos and maps of {y}.', 'The way it looked in {y}, before everything changed.', 'Walk around {y}, from the storefronts to the cars.'];
const YEARS = [1925, 1939, 1948, 1955, 1962, 1968, 1974, 1980, 1984, 1987, 1991, 1996, 1999, 2004];
const TECH = ['threejs', 'threejs', 'threejs', 'webgpu', 'maplibre', 'gaussian-splats', 'babylonjs'];
const AUTHORS = ['Marisol K.', 'devon builds', 'Priya N.', 'Tomás R.', 'quiet_pixel', 'Hana S.', 'Jules W.', 'Bea Ortiz', 'nightshift.dev', 'Kofi A.',
  'Ines M.', 'Sam Lindqvist', 'Rafa G.', 'lowpoly_lu', 'Mei Chen', 'Oskar B.', 'Ana P.', 'grid & grain', 'Theo V.', 'Noor H.'];

const used = new Set(['skyarium-msp', 'skyarium-lax']);
let n = 0;
function make([place, lat, lon, rings], region, country) {
  const ring = pick(rings);
  const extra = rings.filter((r) => r !== ring);
  const siteRings = extra.length && rnd() < 0.28 ? [ring, pick(extra)] : [ring];
  const past = rnd() < (ring === 'home' ? 0.6 : ring === 'attractions' ? 0.45 : 0.18);
  const year = past ? pick(YEARS) : null;
  const era = past ? (rnd() < 0.2 ? `${year}-${year + 4 + Math.floor(rnd() * 8)}` : String(year)) : LIVE.has(ring) && rnd() < 0.7 ? 'live' : 'present';
  let title;
  for (let i = 0; i < 20; i++) {
    title = (past && rnd() < 0.6 ? pick(PAST_TITLES) : pick(TITLES[ring])).replace('{p}', place).replace('{y}', year);
    if (title.length <= 60 && !used.has(slugify(title))) break;
  }
  const slug = slugify(title);
  if (used.has(slug)) return;
  used.add(slug);
  const day = new Date(Date.UTC(2026, 5, 1) + Math.floor(rnd() * 205) * 864e5).toISOString().slice(0, 10);
  const jitter = () => (rnd() - 0.5) * 0.012;
  const priv = siteRings.includes('home');
  const fix = (v) => +v.toFixed(priv ? 2 : 3);
  writeJSON(path.join(OUT, `${slug}.json`), {
    url: `https://example.com/demo/${slug}`,
    title,
    description: (past && rnd() < 0.6 ? pick(PAST_DESCS) : pick(DESCS[ring])).replace('{y}', year),
    place: { name: place, ...(region && { region }), ...(country && { country }), lat: fix(lat + (priv ? 0 : jitter())), lon: fix(lon + (priv ? 0 : jitter())) },
    rings: siteRings,
    scale: pick(SCALE[ring]),
    era,
    tags: [...new Set([pick(TECH), pick(TAGS[ring]), ...(rnd() < 0.5 ? [pick(TAGS[ring])] : [])])],
    author: { name: pick(AUTHORS) },
    claimed: rnd() < 0.6,
    source: 'demo',
    added: day,
  });
  n++;
}

// ~100 in LA: every place once, then fill by weighted repeats.
for (const p of LA) make(p, 'California', 'US');
while (n < 100) make(pick(LA), 'California', 'US');
for (const p of EXTRA_LA) make(p, 'California', 'US');
for (const p of EXTRA_ELSEWHERE) make(p.slice(0, 4), p[4], p[5]);
for (const p of ELSEWHERE) {
  make(p.slice(0, 4), p[4], p[5]);
  if (rnd() < 0.35) make(p.slice(0, 4), p[4], p[5]);
}
console.log(`✓ wrote ${n} demo sites to fixtures/sites/`);
