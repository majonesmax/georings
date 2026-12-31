// The station form, shared by /join/ and /edit/. Renders the fields, reads them back as the
// API's input, and talks to /api/*.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const SIZES = [
  ['room', 'A room', 'a bedroom, a kitchen, a classroom'],
  ['building', 'A building', 'a house, a station, a museum'],
  ['grounds', 'Grounds', 'a park, campus, airport or theme park'],
  ['neighborhood', 'A neighborhood', 'a few blocks to a whole district'],
  ['city', 'A city', 'the whole place, or how it moves'],
  ['region', 'A region', 'a coastline, a valley, a state'],
];

/** Fills `root` with the fields. `rings` are the type lines; `v` an existing station (for edits). */
export function renderFields(root, rings, v = {}) {
  const coords = v.place ? `${v.place.lat}, ${v.place.lon}` : '';
  const hood = v.address ? v.address.split('/')[1].replace(/([a-z])([A-Z0-9])/g, '$1 $2') : '';
  root.innerHTML = `
  <fieldset>
    <legend><span>1</span>Your site</legend>
    <label class="wide">Site URL <input name="url" type="url" required placeholder="https://msp.skyarium.app" value="${esc(v.url)}" spellcheck="false" autocomplete="url"></label>
    <label class="wide">Title <small data-count="60"></small><input name="title" required maxlength="60" placeholder="Skyarium – MSP" value="${esc(v.title)}"></label>
    <label class="wide">Short description <small data-count="200"></small><textarea name="description" required maxlength="200" rows="2" placeholder="One or two sentences. What will someone see?">${esc(v.description)}</textarea></label>
  </fieldset>

  <fieldset>
    <legend><span>2</span>Where</legend>
    <div class="wide"><p class="label">This place is</p><div class="size-picks two">
      <label class="size-pick"><input type="radio" name="fidelity" value="real"${v.fidelity !== 'imagined' ? ' checked' : ''}><b>A real place</b><small>somewhere you could go, now or in its time</small></label>
      <label class="size-pick"><input type="radio" name="fidelity" value="imagined"${v.fidelity === 'imagined' ? ' checked' : ''}><b>Imagined</b><small>a place you invented, like a city for your racing game</small></label>
    </div></div>
    <div class="wide" data-show="imagined"><p class="label">Set in</p><div class="size-picks two">
      <label class="size-pick"><input type="radio" name="setting" value="region"${!v.place?.world ? ' checked' : ''}><b>A real region</b><small>Vice City, set in Florida. It gets its own spot on the map.</small></label>
      <label class="size-pick"><input type="radio" name="setting" value="world"${v.place?.world ? ' checked' : ''}><b>A world of its own</b><small>no spot on Earth. Filed under Other Worlds.</small></label>
    </div></div>
    <label class="wide" data-show="world">World name <input name="world" maxlength="40" placeholder="Aetheria" value="${esc(v.place?.world)}">
      <small class="hint">Places in the same world share it, like neighborhoods in a city. Please only list worlds you invented, not ones from an existing game.</small></label>
    <label><span data-show="real">Place name</span><span data-show="imagined">Its name</span> <input name="place" required maxlength="80" placeholder="Fort Snelling, LAX, Echo Park…" value="${esc(v.place?.name)}"></label>
    <label data-show="pinned">Coordinates <input name="coords" placeholder="44.885, -93.222" value="${esc(coords)}" inputmode="decimal" spellcheck="false">
      <small class="hint" data-show="real">In Google Maps, right-click a spot and click the numbers to copy them. A landmark or the airport you watch is perfect. Kept to about 100 m, or about 1 km for homes.</small>
      <small class="hint" data-show="imagined">Anywhere in the region it's set in. Kept to about 10 km, so it never points at a real street.</small></label>
    <label>Neighborhood <em>optional</em> <input name="neighborhood" maxlength="40" placeholder="${esc(hood || 'Westchester')}">
      <small class="hint">The part of your address after the city: ${location.host}/LosAngeles/<b>Westchester</b>/1042. ${v.address ? 'Leave blank to keep it.' : 'We pick one if you leave it blank.'}</small></label>
    <label data-show="pinned">On <select name="body">${[['', 'Earth'], ['moon', 'The Moon'], ['mars', 'Mars']].map(([id, name]) => `<option value="${id}"${(v.place?.body || '') === id ? ' selected' : ''}>${name}</option>`).join('')}</select>
      <small class="hint">Off Earth, use that world's latitude and longitude. Those stations are filed under Off-world.</small></label>
    <div class="pair" data-show="pinned">
      <label>Region <em>optional</em> <input name="region" maxlength="60" placeholder="Minnesota" value="${esc(v.place?.region)}"></label>
      <label>Country <em>optional</em> <input name="country" maxlength="2" placeholder="US" value="${esc(v.place?.country)}" style="text-transform:uppercase"></label>
    </div>
  </fieldset>

  <fieldset>
    <legend><span>3</span>What and when</legend>
    <div class="wide"><p class="label">Lines <em>pick 1 to 3</em></p><div class="line-picks">${rings.map((r) =>
      `<label class="line-pick" style="--c:${r.color}"><input type="checkbox" name="rings" value="${r.id}"${v.rings?.includes(r.id) ? ' checked' : ''}><i></i>${esc(r.name)}</label>`).join('')}</div>
      <small class="hint">Home stations are held for a quick human check before they go live, and only ever shown at neighborhood level.</small></div>
    <div class="wide"><p class="label">Size</p><div class="size-picks">${SIZES.map(([id, name, hint]) =>
      `<label class="size-pick"><input type="radio" name="scale" value="${id}" required${v.scale === id ? ' checked' : ''}><b>${name}</b><small>${hint}</small></label>`).join('')}</div></div>
    <label>Era <em>optional</em> <input name="era" maxlength="20" placeholder="live, 1980, 48 BC or 1975-1985" value="${esc(v.era && v.era !== 'present' ? v.era : '')}">
      <small class="hint">Blank means the present day. <b>live</b> if it shows real-time data.</small></label>
    <label>Tags <em>optional</em> <input name="tags" maxlength="200" placeholder="threejs, spotting, night" value="${esc((v.tags || []).join(', '))}"></label>
  </fieldset>

  <fieldset>
    <legend><span>4</span>Who</legend>
    <label>Built by <input name="author" required maxlength="60" placeholder="How you'd like to be credited" value="${esc(v.author?.name)}"></label>
    <label>Your link <em>optional</em> <input name="authorUrl" type="url" placeholder="https://… your site, Bluesky, Mastodon" value="${esc(v.author?.url)}"></label>
  </fieldset>`;

  for (const small of root.querySelectorAll('[data-count]')) {
    const field = small.parentElement.querySelector('input, textarea');
    const max = Number(small.dataset.count);
    const upd = () => (small.textContent = `${field.value.length}/${max}`);
    field.addEventListener('input', upd);
    upd();
  }
  root.addEventListener('change', (e) => {
    if (e.target.name !== 'rings') return;
    const picked = root.querySelectorAll('input[name="rings"]:checked');
    for (const b of root.querySelectorAll('input[name="rings"]')) b.disabled = !b.checked && picked.length >= 3;
  });
  root.dispatchEvent(new Event('change'));
  // Real or imagined; an imagined place set in a real region, or in a world of its own (no coordinates).
  const kinds = () => {
    const imagined = root.querySelector('input[name="fidelity"][value="imagined"]').checked;
    const world = imagined && root.querySelector('input[name="setting"][value="world"]').checked;
    const on = { real: !imagined, imagined, world, pinned: !world };
    for (const el of root.querySelectorAll('[data-show]')) el.hidden = !on[el.dataset.show];
    root.querySelector('[name="coords"]').required = !world;
    root.querySelector('[name="world"]').required = world;
    root.querySelector('[name="place"]').placeholder = world ? 'Skyport' : imagined ? 'Vice City' : 'Fort Snelling, LAX, Echo Park…';
  };
  root.addEventListener('change', kinds);
  kinds();
}

/** Reads the form into the API's input shape, or returns { errors }. */
export function readFields(form) {
  const f = new FormData(form);
  const g = (k) => String(f.get(k) || '').trim();
  const imagined = g('fidelity') === 'imagined';
  const world = imagined && g('setting') === 'world' ? g('world') : '';
  const m = g('coords').match(/@?(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
  const errors = [];
  if (!m && !world) errors.push('Coordinates: paste them as lat, lon, for example 44.885, -93.222');
  const rings = f.getAll('rings');
  if (!rings.length) errors.push('Lines: pick at least one');
  if (errors.length) return { errors };
  return {
    input: {
      url: g('url'),
      title: g('title'),
      description: g('description'),
      place: world
        ? { name: g('place'), world }
        : { name: g('place'), region: g('region'), country: g('country').toUpperCase(), lat: Number(m[1]), lon: Number(m[2]), body: g('body') },
      fidelity: imagined ? 'imagined' : 'real',
      neighborhood: g('neighborhood'),
      rings,
      scale: g('scale'),
      era: g('era'),
      tags: g('tags'),
      author: { name: g('author'), url: g('authorUrl') },
    },
  };
}

/** POST /api/<op>. Always resolves to { ok, ...} or { ok: false, errors }. */
export async function api(op, body) {
  try {
    const res = await fetch(`/api/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    return data || { ok: false, errors: [`The server answered ${res.status}.`] };
  } catch {
    return { ok: false, errors: ["Couldn't reach georings. Check your connection and try again."] };
  }
}

export function showErrors(box, errors) {
  box.hidden = !errors?.length;
  box.innerHTML = errors?.length ? `<b>That didn't go through.</b><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '';
  if (errors?.length) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** The Turnstile token, if the widget is on the page. Resets it for the next try. */
export function humanToken(form) {
  const t = form.querySelector('[name="cf-turnstile-response"]')?.value || '';
  try { window.turnstile?.reset(); } catch {}
  return t;
}

/** The "keep this link" block: copy, email it to yourself (your mail app, not ours), or save a file. */
export function keyBlock(editUrl, title) {
  const subject = encodeURIComponent(`georings edit link: ${title}`);
  const body = encodeURIComponent(`My georings edit link for "${title}". Anyone with it can edit or close the station, so keep it private.\n\n${editUrl}\n`);
  const file = `data:text/plain;charset=utf-8,${encodeURIComponent(`georings edit link for "${title}"\n\n${editUrl}\n\nAnyone with this link can edit or close the station. Keep it private.\nLost it? You can prove the site is yours at /edit/ instead.\n`)}`;
  return `<div class="key-block">
    <p class="key-head"><b>Your edit link.</b> Save it now: we show it once and can't send it to you, because we don't know your email.</p>
    <code class="key-url">${esc(editUrl)}</code>
    <p class="key-actions"><button type="button" class="btn primary" data-copy="${esc(editUrl)}">Copy link</button>
      <a class="btn" href="mailto:?subject=${subject}&body=${body}">Email it to myself</a>
      <a class="btn" download="georings-edit-link.txt" href="${file}">Save as a file</a></p>
    <p class="fine">Anyone with this link can edit or close your station, so keep it private. Lose it and you can still get back in by proving the site is yours.</p>
  </div>`;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy it above'; }
  setTimeout(() => (b.textContent = 'Copy link'), 1800);
});
