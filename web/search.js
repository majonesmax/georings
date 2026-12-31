// Directory search. Static: one prebuilt index, matched in the browser.
// Every word must match somewhere (word-prefix match); title and place matches rank highest.
const box = document.getElementById('results');
const q = (new URLSearchParams(location.search).get('q') || '').trim().slice(0, 100);
for (const input of document.querySelectorAll('.search input')) input.value = q;
document.title = q ? `${q} · Search · georings` : 'Search · georings';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fold = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
const terms = [...new Set(words(q))].filter((t) => !['the', 'a', 'an', 'in', 'of', 'and', 'at'].includes(t) || words(q).length === 1);

function mark(text) {
  if (!terms.length) return esc(text);
  // Highlight word prefixes that match a term, working on the original string.
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu');
  let out = '', last = 0;
  const folded = fold(text);
  if (folded.length !== text.length) return esc(text);
  for (const m of folded.matchAll(re)) {
    const start = m.index + m[1].length, end = start + m[2].length;
    out += esc(text.slice(last, start)) + `<mark>${esc(text.slice(start, end))}</mark>`;
    last = end;
  }
  return out + esc(text.slice(last));
}

function score(fields) {
  let total = 0;
  for (const t of terms) {
    let best = 0;
    for (const [text, w] of fields) {
      for (const word of words(text)) {
        if (word === t) best = Math.max(best, w * 1.5);
        else if (word.startsWith(t)) best = Math.max(best, w);
      }
    }
    if (!best) return 0;
    total += best;
  }
  return total;
}

async function run() {
  if (!terms.length) {
    box.innerHTML = '<p class="empty">Type a place, a line or a subject above. Or <a href="/">browse from the top</a>.</p>';
    return;
  }
  const idx = await (await fetch('/data/search.json')).json();
  const R = idx.rings;
  const cats = idx.cats
    .map(([name, path, href, n]) => ({ name, path, href, n, s: score([[name, 5], [path, 1]]) }))
    .filter((c) => c.s)
    .sort((a, b) => b.s - a.s || b.n - a.n)
    .slice(0, 12);
  const sites = idx.sites
    .map((x) => ({ x, s: score([
      [x.t, 6], [x.p, 5], [x.h, 4], [idx.metros[x.m], 4], [x.l.map((l) => R[l][0]).join(' '), 3], [x.g.join(' '), 3],
      [x.e, 4], [x.z, 3], [x.by, 2], [x.r, 2], [x.a, 2], [x.d, 1],
    ]) - (x.x ? 0.5 : 0) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.x.t.localeCompare(b.x.t));

  const dots = (x) => `<span class="dots">${x.l.map((l) => `<i class="${R[l][2] === 'loop' ? 'loop' : ''}" style="--c:${R[l][1]}" title="${esc(R[l][0])}"></i>`).join('')}</span>`;
  const yr = (y) => (/BC$/.test(y) ? y.replace(/BC$/, ' BC') : +y < 1000 ? `AD ${y}` : y);
  const eraText = (e) => e.split('-').map(yr).join('–');
  const entry = (x) => `<li class="entry${x.x ? ' dormant' : ''}">
    <div class="e-head"><a class="e-title" href="${esc(x.u)}">${mark(x.t)}</a>${x.y === 'live' ? '<span class="era live">Live</span>' : /^\d/.test(x.y) ? `<span class="era">${esc(eraText(x.y))}</span>` : ''}${x.f ? '<span class="era imagined">Imagined</span>' : ''}${x.n ? '<span class="new">New!</span>' : ''}${dots(x)}</div>
    <p class="e-desc">${mark(x.d)}</p>
    <p class="e-meta"><a class="e-addr" href="/${esc(x.a)}/">${location.host}/${esc(x.a)}</a><span>${mark(x.p)}, ${esc(idx.metros[x.m])}</span><span>by ${mark(x.by)}</span></p>
  </li>`;

  box.innerHTML = `<nav class="trail"><a href="/">Top</a><span class="sep">›</span><b>Search</b></nav>
<header class="cat-head"><h1>“${esc(q)}”</h1><span class="count">${cats.length} categories · ${sites.length} sites</span></header>
${cats.length ? `<section><h2>Category matches <span>${cats.length}</span></h2><ul class="cat-hits">${cats.map((c) =>
    `<li>${c.path ? `<span class="path">${esc(c.path)} › </span>` : ''}<a href="${c.href}">${mark(c.name)}</a> <span class="n">(${c.n})</span></li>`).join('')}</ul></section>` : ''}
${sites.length ? `<section class="listing"><h2>Site matches <span>${sites.length}${sites.length > 100 ? ', showing the first 100' : ''}</span></h2><ol class="entries">${sites.slice(0, 100).map((r) => entry(r.x)).join('')}</ol></section>` : ''}
${!cats.length && !sites.length ? `<p class="empty">Nothing matches “${esc(q)}”. Try a city, a neighborhood or a line like “rail”, or <a href="/">browse from the top</a>.</p>` : ''}`;
}
run().catch(() => { box.innerHTML = '<p class="empty">Search couldn’t load. <a href="/">Browse the directory</a> instead.</p>'; });
