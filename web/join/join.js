import { renderFields, readFields, api, showErrors, humanToken, keyBlock } from '/station-form.js';

const DATA = JSON.parse(document.getElementById('georings-data').textContent);
const $ = (id) => document.getElementById(id);
const TYPE = DATA.rings.filter((r) => r.kind === 'type');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

renderFields($('fields'), TYPE);

// The home rule only applies, and is only asked, when the Home line is picked.
const form = $('join');
function homeRule() {
  const home = !!form.querySelector('input[name="rings"][value="home"]:checked');
  $('rule-home').hidden = !home;
  form.elements['rule-home'].required = home;
  const imagined = !!form.querySelector('input[name="fidelity"][value="imagined"]:checked');
  $('rule-imagined').hidden = !imagined;
  form.elements['rule-imagined'].required = imagined;
}
form.addEventListener('change', homeRule);
homeRule();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const { input, errors } = readFields(form);
  if (errors) return showErrors($('errors'), errors);
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = 'Opening…';
  const r = await api('submit', { ...input, turnstile: humanToken(form) });
  btn.disabled = false;
  btn.textContent = 'Open my station';
  if (!r.ok) return showErrors($('errors'), r.errors);
  showErrors($('errors'), []);

  const done = $('done');
  done.innerHTML = `
    <p class="station-addr">Station No. ${r.number}</p>
    <h2>${r.status === 'review' ? 'Your station is waiting for a quick check.' : 'Your station is open.'}</h2>
    <p class="lede">${r.status === 'review'
      ? `Home stations get a human look before they go live, usually within a day. Its address is reserved: <a href="${esc(r.url)}">${esc(r.url.replace(/^https?:\/\//, ''))}</a>.`
      : `It'll be live at <a href="${esc(r.url)}">${esc(r.url.replace(/^https?:\/\//, ''))}</a> in about a minute.`}</p>
    ${keyBlock(r.editUrl, input.title)}`;
  form.hidden = true;
  done.hidden = false;
  done.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('b-site').value = r.slug;
  $('b-ring').value = input.rings[0];
  update();
});

// ---- badge builder -----------------------------------------------------------------------------
$('b-ring').innerHTML = DATA.rings.map((r) => `<option value="${r.id}">${r.kind === 'loop' ? r.short : r.name + ' Line'}</option>`).join('');
const clean = (v) => v.toLowerCase().replace(/[^a-z0-9-]/g, '');
function update() {
  const ring = $('b-ring').value, site = clean($('b-site').value) || 'your-slug';
  const pos = $('b-pos').value, theme = $('b-theme').value;
  const attrs = [`ring="${ring}"`, `site="${site}"`];
  if (pos !== 'bottom-right') attrs.push(`position="${pos}"`);
  if (theme !== 'dark') attrs.push(`theme="${theme}"`);
  $('b-code').textContent = `<script type="module" src="${DATA.siteUrl}/badge.js"></script>\n<georing-badge ${attrs.join(' ')}></georing-badge>`;
  const p = $('b-preview');
  p.setAttribute('ring', ring); p.setAttribute('site', site); p.setAttribute('theme', theme);
}
for (const id of ['b-ring', 'b-site', 'b-pos', 'b-theme']) $(id).addEventListener('input', update);
$('b-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('b-code').textContent);
  $('b-copy').textContent = 'Copied'; setTimeout(() => ($('b-copy').textContent = 'Copy snippet'), 1500);
});
update();
