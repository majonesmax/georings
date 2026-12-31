import { renderFields, readFields, api, showErrors, humanToken, keyBlock } from '/station-form.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hash = new URLSearchParams(location.hash.slice(1));
const slug = hash.get('s');
let key = hash.get('k');

const data = await (await fetch('/data/georings.json')).json();
const TYPE = data.rings.filter((r) => r.kind === 'type');

// ---- with a key: edit ------------------------------------------------------------------------------
if (slug && key) {
  const s = data.sites.find((x) => x.slug === slug);
  $('locked').hidden = true;
  $('editing').hidden = false;
  if (!s) {
    $('e-title').textContent = 'Station not found';
    $('edit').hidden = true;
    showErrors($('e-errors'), ['No station by that name is live right now. If you just opened it, give it a minute and reload.']);
    $('e-errors').hidden = false;
  } else {
    $('e-addr').textContent = `Station No. ${s.number} · ${location.host}/${s.address}`;
    $('e-title').textContent = s.title;
    $('e-view').href = `/${s.address}/`;
    renderFields($('fields'), TYPE, s);
  }

  $('edit').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const { input, errors } = readFields(form);
    if (errors) return showErrors($('e-errors'), errors);
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    const r = await api('edit', { slug, key, changes: input });
    btn.disabled = false; btn.textContent = 'Save changes';
    if (!r.ok) return showErrors($('e-errors'), r.errors);
    showErrors($('e-errors'), []);
    const done = $('e-done');
    done.hidden = false;
    done.innerHTML = r.unchanged ? '<p><b>Nothing to change.</b> Everything already matches.</p>'
      : r.status === 'review' ? `<p><b>Saved, and waiting for a quick check.</b> We'll look at it soon; the station stays as it was until then.</p>`
      : `<p><b>Saved.</b> Live in about a minute${r.moved ? `, at its new address <a href="${esc(r.url)}">${esc(r.url.replace(/^https?:\/\//, ''))}</a>. The old one forwards there` : ''}.</p>`;
  });

  $('rekey').addEventListener('click', async () => {
    const r = await api('rekey', { slug, key });
    if (!r.ok) return showErrors($('d-errors'), r.errors);
    $('rekey-out').hidden = false;
    // Carry on with the new key on this page, and put it in the address bar so a bookmark here is the new link.
    key = new URLSearchParams(new URL(r.editUrl).hash.slice(1)).get('k');
    history.replaceState(null, '', new URL(r.editUrl).pathname + new URL(r.editUrl).hash);
    $('rekey-out').innerHTML = keyBlock(r.editUrl, s?.title || slug) + '<p class="fine">The old link has stopped working. This page has switched to the new one.</p>';
  });
  $('close').addEventListener('click', () => { $('close-confirm').hidden = false; });
  $('close-no').addEventListener('click', () => { $('close-confirm').hidden = true; });
  $('close-yes').addEventListener('click', async () => {
    const r = await api('close', { slug, key });
    if (!r.ok) return showErrors($('d-errors'), r.errors);
    $('editing').innerHTML = `<h1>Station closed.</h1><p class="lede">It'll be gone from the directory and the map in about a minute. Thanks for being part of it.</p><p><a class="btn" href="/">Back to the directory</a></p>`;
  });
}

// ---- without a key: prove the site is yours ---------------------------------------------------------
const claim = new URLSearchParams(location.search).get('claim');
if (claim) $('verify').station.value = claim;

$('verify').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  if (!form.checkValidity()) { form.reportValidity(); return; }
  let station = form.station.value.trim().replace(/^https?:\/\/[^/]+\/(?=[A-Z])/, '').replace(/\/$/, '');
  const byAddress = data.sites.find((x) => x.address === station);
  if (byAddress) station = byAddress.slug;
  const r = await api('verify-start', { station, turnstile: humanToken(form) });
  if (!r.ok) return showErrors($('v-errors'), r.errors);
  showErrors($('v-errors'), []);
  form.hidden = true;
  const box = $('v-code');
  box.hidden = false;
  box.innerHTML = `
    <h2>Add this line to ${esc(r.url.replace(/^https:\/\//, ''))}</h2>
    <p>Put it inside the <code>&lt;head&gt;</code> of the page at that address, publish, then press Check. You can remove it again afterwards. The code works for one hour.</p>
    <pre class="snippet"><code>${esc(r.meta)}</code></pre>
    <p><button class="btn" type="button" data-copy="${esc(r.meta)}">Copy link</button></p>
    <p class="fine">Using the badge? Adding <code>verify="${esc(r.code)}"</code> to it works too, as long as it's in the HTML we load rather than added later by JavaScript.</p>
    <div class="errors" id="c-errors" role="alert" hidden></div>
    <p><button class="btn primary big" type="button" id="check">Check my site</button></p>`;
  box.querySelector('[data-copy]').textContent = 'Copy the line';
  $('check').addEventListener('click', async () => {
    $('check').disabled = true; $('check').textContent = 'Checking…';
    const c = await api('verify-check', { slug: r.slug });
    $('check').disabled = false; $('check').textContent = 'Check my site';
    if (!c.ok) return showErrors($('c-errors'), c.errors);
    box.innerHTML = `<h2>It's yours.</h2><p class="lede">${c.claimed ? 'The station is now yours to edit. ' : ''}Here's a fresh edit link; any older one has stopped working.</p>${keyBlock(c.editUrl, r.title)}
      <p><a class="btn primary" href="${esc(c.editUrl)}" id="go-edit">Edit the station now</a></p>`;
    $('go-edit').addEventListener('click', () => setTimeout(() => location.reload(), 50));
  });
});

$('report-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const r = await api('report', { station: form.station.value, reason: form.reason.value, turnstile: humanToken(form) });
  if (!r.ok) return showErrors($('r-errors'), r.errors);
  form.hidden = true;
  $('r-done').hidden = false;
});
